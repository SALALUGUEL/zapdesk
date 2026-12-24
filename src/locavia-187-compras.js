// ---------------------------------------------------------------------------
// Frente 187 (bloco C) — Compras:
//  9. Mapa de cotação que junta itens de VÁRIAS requisições (manual 02): o comprador importa as requisições abertas,
//     inclui os fornecedores, lança o preço de cada um por item e compara. "Aplicar" leva cada cotação para a
//     requisição de origem (a mesma cotação de sempre, src/compras.js). Daí em diante segue o fluxo normal:
//     pessoa escolhe a cotação, pessoa aprova, pessoa emite o pedido. O mapa NUNCA escolhe, aprova nem emite.
// 10. Gerenciador de ordens de compra: selecionar várias e gerar os pagamentos ou estornar de uma vez (manual 02).
//     Cada pagamento nasce em RASCUNHO (p170_fin_drafts), como na tela de uma ordem só; quem lança no Financeiro é
//     a pessoa que aprova rascunhos. Uma ordem com erro não impede as outras: o resultado vem ordem a ordem.
// 16. Requisição lançada pelo fornecedor no portal dele (manual 03): entra como SOLICITAÇÃO; só vira requisição de
//     compra quando uma pessoa aprova, e nasce "aberta" (em cotação) — nunca vira pedido nem compra sozinha.
// ---------------------------------------------------------------------------
import { db } from './db.js';
import { comTeto, levarTeto, comLista, tetoDe } from './core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { migration } from './core/migrate.js';
import { audit } from './core/tenancy.js';
import { requirePerm, can, PermissionError } from './core/permissions.js';
import { notFound } from './core/escopo.js';
import * as C from './compras.js';
import * as C170 from './compras-170.js';
import * as B from './frota/p170-base.js';
import { EXTRA, now, fail, txt, longTxt, person, uid, who, ids, cents, brl, csvFile, intOrNull } from './locavia-187.js';

migration('187_c_compras', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS lv187_quote_maps (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, number INTEGER NOT NULL,
    title TEXT NOT NULL, responsible_id INTEGER, status TEXT NOT NULL DEFAULT 'aberto',   -- aberto | aplicado | cancelado
    notes TEXT, result_json TEXT, cancel_reason TEXT,
    created_by INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, closed_by INTEGER, closed_at INTEGER,
    UNIQUE (company_id, number)
  );
  CREATE TABLE IF NOT EXISTS lv187_quote_map_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT, map_id INTEGER NOT NULL, company_id INTEGER NOT NULL,
    purchase_id INTEGER NOT NULL, purchase_item_id INTEGER NOT NULL, removed_at INTEGER,
    UNIQUE (map_id, purchase_item_id)
  );
  CREATE TABLE IF NOT EXISTS lv187_quote_map_suppliers (
    id INTEGER PRIMARY KEY AUTOINCREMENT, map_id INTEGER NOT NULL, company_id INTEGER NOT NULL,
    supplier_id INTEGER, supplier_name TEXT NOT NULL, supplier_doc TEXT, delivery_days INTEGER, payment_terms TEXT, removed_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS lv187_quote_map_prices (
    supplier_row_id INTEGER NOT NULL, item_row_id INTEGER NOT NULL, map_id INTEGER NOT NULL, unit_cents INTEGER,          -- vazio = sem preço
    PRIMARY KEY (supplier_row_id, item_row_id)
  );
  CREATE INDEX IF NOT EXISTS idx_lv187_qmi ON lv187_quote_map_items(map_id);
  CREATE INDEX IF NOT EXISTS idx_lv187_qms ON lv187_quote_map_suppliers(map_id);
  CREATE INDEX IF NOT EXISTS idx_lv187_qmp ON lv187_quote_map_prices(map_id);`);
});

const buyer = (a) => { person(a); requirePerm(a, 'compras.gerenciar', 'Sem permissão: cotar e emitir pedidos de compra'); };
const viewer = (a) => { person(a); if (!can(a, 'compras.gerenciar') && !can(a, 'compras.aprovar')) throw new PermissionError('Sem permissão: ver o mapa de cotação (precisa cotar ou aprovar compras)'); };
const mapNo = (n) => `MC-${String(n).padStart(5, '0')}`;
export const MAP_STATUS = { aberto: 'Aberto (em cotação)', aplicado: 'Aplicado nas requisições', cancelado: 'Cancelado' };
const lineTotal = (qtyMilli, unit) => Math.round((qtyMilli * unit) / 1000);

// ================================================================ 9. mapa de cotação
/** O mapa só existe para quem enxerga TODAS as requisições dele (unidade): senão é "não encontrado". */
function mapRow(cid, actor, id) {
  const m = db.prepare('SELECT * FROM lv187_quote_maps WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!m) throw notFound();
  for (const pid of db.prepare('SELECT DISTINCT purchase_id FROM lv187_quote_map_items WHERE map_id = ?').pluck().all(m.id)) {
    try { C.purchaseDetail(cid, actor, pid); } catch (e) { if (e.name === 'PermissionError') throw e; throw notFound(); }
  }
  return m;
}
const openMap = (m) => { if (m.status !== 'aberto') throw fail('SITUACAO_INVALIDA', `Este mapa está ${MAP_STATUS[m.status].toLowerCase()}: não muda mais`, 409); };
export function listMaps(cid, actor) {
  viewer(actor);
  return ((brutas) => levarTeto(brutas, brutas
    .filter((m) => { try { mapRow(cid, actor, m.id); return true; } catch { return false; } })
    .map((m) => ({ ...m, code: mapNo(m.number), status_label: MAP_STATUS[m.status] }))))(comTeto(`SELECT m.id, m.number, m.title, m.status, m.created_at, u.name AS responsible_name,
      (SELECT COUNT(*) FROM lv187_quote_map_items i WHERE i.map_id = m.id AND i.removed_at IS NULL) AS items,
      (SELECT COUNT(DISTINCT i.purchase_id) FROM lv187_quote_map_items i WHERE i.map_id = m.id AND i.removed_at IS NULL) AS requisitions,
      (SELECT COUNT(*) FROM lv187_quote_map_suppliers s WHERE s.map_id = m.id AND s.removed_at IS NULL) AS suppliers
    FROM lv187_quote_maps m LEFT JOIN users u ON u.id = m.responsible_id WHERE m.company_id = ? ORDER BY m.status = 'aberto' DESC, m.number DESC`, [cid], 200));
}
/** Requisições que podem entrar num mapa: abertas (em cotação), dentro das unidades do comprador. */
export function importable(cid, actor) {
  buyer(actor);
  return C.listPurchases(cid, actor, { status: 'aberta' }).map((p) => ({ id: p.id, code: p.code, title: p.title, total_cents: p.total_cents, created_by_name: p.created_by_name }));
}
function importItems(cid, actor, m, purchaseIds) {
  const ins = db.prepare('INSERT OR IGNORE INTO lv187_quote_map_items (map_id, company_id, purchase_id, purchase_item_id) VALUES (?, ?, ?, ?)');
  let n = 0;
  for (const pid of purchaseIds) {
    const p = C.purchaseDetail(cid, actor, pid); // empresa, unidade e permissão
    if (p.status !== 'aberta') throw fail('SITUACAO_INVALIDA', `${p.code}: só requisição aberta (em cotação) entra no mapa`, 409);
    const other = db.prepare("SELECT m.number FROM lv187_quote_map_items i JOIN lv187_quote_maps m ON m.id = i.map_id WHERE i.purchase_id = ? AND i.removed_at IS NULL AND m.status = 'aberto' AND m.id <> ? LIMIT 1").pluck().get(p.id, m.id);
    if (other) throw fail('JA_EM_MAPA', `${p.code} já está no mapa ${mapNo(other)} em aberto`, 409);
    for (const it of p.items) n += ins.run(m.id, cid, p.id, it.id).changes;
  }
  return n;
}
export function createMap(cid, actor, b = {}) {
  buyer(actor);
  const title = txt(b.title, 160); if (!title) throw fail('SEM_DESCRICAO', 'Dê um nome ao mapa de cotação');
  const pids = ids(b.purchase_ids, 30); if (!pids.length) throw fail('SEM_REQUISICOES', 'Escolha ao menos uma requisição para importar os itens');
  const resp = b.responsible_id ? db.prepare('SELECT id FROM users WHERE id = ? AND company_id = ?').pluck().get(Number(b.responsible_id), cid) : uid(actor);
  if (!resp) throw fail('OPCAO_INVALIDA', 'Responsável inválido');
  const t = now();
  const id = db.transaction(() => {
    const number = (db.prepare('SELECT MAX(number) FROM lv187_quote_maps WHERE company_id = ?').pluck().get(cid) || 0) + 1;
    const mid = Number(db.prepare('INSERT INTO lv187_quote_maps (company_id, number, title, responsible_id, notes, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(cid, number, title, resp, longTxt(b.notes, 1000), uid(actor), t, t).lastInsertRowid);
    importItems(cid, actor, { id: mid }, pids);
    audit(cid, who(actor), 'compras.mapa_cotacao', 'lv187_quote_map', mid, { requisicoes: pids });
    return mid;
  })();
  return mapDetail(cid, actor, id);
}
export function addRequisitions(cid, actor, id, b = {}) {
  buyer(actor);
  const m = mapRow(cid, actor, id); openMap(m);
  const pids = ids(b.purchase_ids, 30); if (!pids.length) throw fail('SEM_REQUISICOES', 'Escolha as requisições');
  db.transaction(() => { importItems(cid, actor, m, pids); db.prepare('UPDATE lv187_quote_maps SET updated_at = ? WHERE id = ?').run(now(), m.id); })();
  audit(cid, who(actor), 'compras.mapa_importar', 'lv187_quote_map', m.id, { requisicoes: pids });
  return mapDetail(cid, actor, m.id);
}
export function removeMapItem(cid, actor, id, itemRowId) {
  buyer(actor);
  const m = mapRow(cid, actor, id); openMap(m);
  const r = db.prepare('UPDATE lv187_quote_map_items SET removed_at = ? WHERE id = ? AND map_id = ? AND removed_at IS NULL').run(now(), Number(itemRowId), m.id);
  if (!r.changes) throw notFound();
  return mapDetail(cid, actor, m.id);
}
export function addMapSupplier(cid, actor, id, b = {}) {
  buyer(actor);
  const m = mapRow(cid, actor, id); openMap(m);
  let sup;
  if (b.supplier_id) {
    const s = db.prepare("SELECT id, name, cnpj, status FROM suppliers WHERE id = ? AND company_id = ?").get(Number(b.supplier_id), cid);
    if (!s) throw fail('FORNECEDOR_INVALIDO', 'Fornecedor não encontrado no cadastro');
    if (s.status === 'bloqueado') throw fail('FORNECEDOR_BLOQUEADO', 'Este fornecedor está bloqueado', 409);
    sup = { supplier_id: s.id, supplier_name: s.name, supplier_doc: s.cnpj };
  } else {
    const name = txt(b.supplier_name, 160); if (!name) throw fail('SEM_FORNECEDOR', 'Escolha o fornecedor ou informe o nome');
    const doc = String(b.supplier_doc ?? '').replace(/\D/g, '');
    if (doc && doc.length !== 11 && doc.length !== 14) throw fail('DOC_INVALIDO', 'CNPJ/CPF do fornecedor inválido');
    sup = { supplier_id: null, supplier_name: name, supplier_doc: doc || null };
  }
  const live = db.prepare('SELECT supplier_id, lower(supplier_name) AS n FROM lv187_quote_map_suppliers WHERE map_id = ? AND removed_at IS NULL').all(m.id);
  if (live.length >= C.MAX_QUOTES) throw fail('MUITAS_COTACOES', `Limite de ${C.MAX_QUOTES} fornecedores por mapa`);
  if (live.some((x) => (sup.supplier_id && x.supplier_id === sup.supplier_id) || x.n === sup.supplier_name.toLowerCase())) throw fail('JA_EXISTE', 'Este fornecedor já está no mapa', 409);
  db.prepare('INSERT INTO lv187_quote_map_suppliers (map_id, company_id, supplier_id, supplier_name, supplier_doc) VALUES (?, ?, ?, ?, ?)').run(m.id, cid, sup.supplier_id, sup.supplier_name, sup.supplier_doc);
  return mapDetail(cid, actor, m.id);
}
export function removeMapSupplier(cid, actor, id, rowId) {
  buyer(actor);
  const m = mapRow(cid, actor, id); openMap(m);
  const r = db.prepare('UPDATE lv187_quote_map_suppliers SET removed_at = ? WHERE id = ? AND map_id = ? AND removed_at IS NULL').run(now(), Number(rowId), m.id);
  if (!r.changes) throw notFound();
  return mapDetail(cid, actor, m.id);
}
/** Preços de um fornecedor: b.prices = { id_do_item_no_mapa: valor unitário }. Vazio apaga o preço daquele item. */
export function setMapPrices(cid, actor, id, rowId, b = {}) {
  buyer(actor);
  const m = mapRow(cid, actor, id); openMap(m);
  const s = db.prepare('SELECT * FROM lv187_quote_map_suppliers WHERE id = ? AND map_id = ? AND removed_at IS NULL').get(Number(rowId), m.id);
  if (!s) throw notFound();
  const items = new Set(db.prepare('SELECT id FROM lv187_quote_map_items WHERE map_id = ? AND removed_at IS NULL').pluck().all(m.id));
  const raw = b.prices && typeof b.prices === 'object' ? b.prices : {};
  db.transaction(() => {
    for (const [k, v] of Object.entries(raw)) {
      const iid = Number(k); if (!items.has(iid)) throw fail('ITEM_INVALIDO', 'Item que não está neste mapa');
      const c = cents(v, 'Preço unitário');
      db.prepare('INSERT INTO lv187_quote_map_prices (supplier_row_id, item_row_id, map_id, unit_cents) VALUES (?, ?, ?, ?) ON CONFLICT(supplier_row_id, item_row_id) DO UPDATE SET unit_cents = excluded.unit_cents').run(s.id, iid, m.id, c); // vazio = sem preço
    }
    const days = b.delivery_days === undefined ? s.delivery_days : intOrNull(b.delivery_days, 'Prazo de entrega', 365);
    db.prepare('UPDATE lv187_quote_map_suppliers SET delivery_days = ?, payment_terms = ? WHERE id = ?').run(days, b.payment_terms === undefined ? s.payment_terms : txt(b.payment_terms, 120), s.id);
    db.prepare('UPDATE lv187_quote_maps SET updated_at = ? WHERE id = ?').run(now(), m.id);
  })();
  return mapDetail(cid, actor, m.id);
}
export function mapDetail(cid, actor, id) {
  viewer(actor);
  const m = mapRow(cid, actor, id);
  const items = db.prepare(`SELECT i.id, i.purchase_id, i.purchase_item_id, p.number AS p_number, p.status AS p_status, p.title AS p_title, pi.description, pi.unit, pi.qty_milli, pi.unit_cents AS estimate_cents, pi.removed_at AS line_removed
    FROM lv187_quote_map_items i JOIN purchases p ON p.id = i.purchase_id JOIN purchase_items pi ON pi.id = i.purchase_item_id WHERE i.map_id = ? AND i.removed_at IS NULL ORDER BY p.number, pi.position, pi.id`).all(m.id);
  const suppliers = db.prepare('SELECT id, supplier_id, supplier_name, supplier_doc, delivery_days, payment_terms FROM lv187_quote_map_suppliers WHERE map_id = ? AND removed_at IS NULL ORDER BY id').all(m.id);
  const price = new Map(db.prepare('SELECT supplier_row_id, item_row_id, unit_cents FROM lv187_quote_map_prices WHERE map_id = ?').all(m.id).map((x) => [`${x.supplier_row_id}:${x.item_row_id}`, x.unit_cents]));
  const rows = items.map((i) => {
    const prices = Object.fromEntries(suppliers.map((s) => [s.id, price.get(`${s.id}:${i.id}`) ?? null]));
    const got = Object.entries(prices).filter(([, v]) => v != null);
    const best = got.length ? Math.min(...got.map(([, v]) => v)) : null;
    return { id: i.id, purchase_id: i.purchase_id, requisition: C.rqNumber(i.p_number), requisition_status: i.p_status, description: i.description, unit: i.unit, qty: i.qty_milli / 1000, qty_milli: i.qty_milli,
      estimate_cents: i.estimate_cents, line_removed: !!i.line_removed, prices, best_cents: best, best_supplier_rows: got.filter(([, v]) => v === best).map(([k]) => Number(k)) };
  });
  const live = rows.filter((r) => !r.line_removed);
  return {
    id: m.id, code: mapNo(m.number), title: m.title, status: m.status, status_label: MAP_STATUS[m.status], notes: m.notes, cancel_reason: m.cancel_reason,
    responsible_name: m.responsible_id ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(m.responsible_id) : null, created_at: m.created_at,
    result: m.result_json ? JSON.parse(m.result_json) : null, items: rows,
    suppliers: suppliers.map((s) => { const mine = live.filter((r) => r.prices[s.id] != null);
      return { ...s, priced: mine.length, complete: mine.length === live.length && live.length > 0, total_cents: mine.reduce((a, r) => a + lineTotal(r.qty_milli, r.prices[s.id]), 0), best_in: live.filter((r) => r.best_supplier_rows.includes(s.id)).length }; }),
    best_total_cents: live.every((r) => r.best_cents != null) && live.length ? live.reduce((a, r) => a + lineTotal(r.qty_milli, r.best_cents), 0) : null,
    can_edit: can(actor, 'compras.gerenciar') && m.status === 'aberto',
  };
}
/**
 * Leva as cotações do mapa para as requisições de origem. Para cada requisição e cada fornecedor com preço em TODOS os
 * itens ativos daquela requisição, cria a cotação normal (C.addQuote). O que não dá para aplicar vem em "pulados" com o
 * motivo. Não escolhe cotação, não envia para aprovação e não emite pedido.
 */
export function applyMap(cid, actor, id) {
  buyer(actor);
  const m = mapRow(cid, actor, id); openMap(m);
  const d = mapDetail(cid, actor, m.id);
  if (!d.suppliers.length) throw fail('SEM_FORNECEDOR', 'Inclua ao menos um fornecedor com preços');
  const applied = []; const skipped = [];
  db.transaction(() => {
    for (const pid of [...new Set(d.items.map((i) => i.purchase_id))]) {
      const p = C.purchaseDetail(cid, actor, pid);
      if (p.status !== 'aberta') { skipped.push({ requisition: p.code, reason: `não está mais aberta (${p.status_label})` }); continue; }
      const byLine = new Map(db.prepare('SELECT id, purchase_item_id FROM lv187_quote_map_items WHERE map_id = ? AND purchase_id = ? AND removed_at IS NULL').all(m.id, pid).map((x) => [x.purchase_item_id, x.id]));
      if (p.items.some((l) => !byLine.has(l.id))) { skipped.push({ requisition: p.code, reason: 'tem item que não está no mapa (a cotação precisa de preço para todos os itens da requisição)' }); continue; }
      for (const s of d.suppliers) {
        const prices = {}; let ok = true;
        for (const l of p.items) { const row = d.items.find((i) => i.id === byLine.get(l.id)); const v = row?.prices[s.id]; if (v == null) { ok = false; break; } prices[l.id] = (v / 100).toFixed(2); }
        if (!ok) { skipped.push({ requisition: p.code, supplier: s.supplier_name, reason: 'sem preço em todos os itens desta requisição' }); continue; }
        C.addQuote(cid, actor, pid, { supplier_id: s.supplier_id ?? undefined, supplier_name: s.supplier_name, supplier_doc: s.supplier_doc || undefined, prices, delivery_days: s.delivery_days ?? '', payment_terms: s.payment_terms || '', notes: `Cotação do mapa ${d.code}` });
        applied.push({ requisition: p.code, supplier: s.supplier_name });
      }
    }
    if (!applied.length) throw Object.assign(fail('NADA_APLICADO', `Nenhuma cotação pôde ser aplicada: ${skipped.map((x) => `${x.requisition}${x.supplier ? ` / ${x.supplier}` : ''}: ${x.reason}`).join('; ')}`, 409), { skipped });
    db.prepare("UPDATE lv187_quote_maps SET status = 'aplicado', result_json = ?, closed_by = ?, closed_at = ?, updated_at = ? WHERE id = ?").run(JSON.stringify({ applied, skipped }), uid(actor), now(), now(), m.id);
    audit(cid, who(actor), 'compras.mapa_aplicado', 'lv187_quote_map', m.id, { cotacoes: applied.length, pulados: skipped.length });
  })();
  return mapDetail(cid, actor, m.id);
}
export function cancelMap(cid, actor, id, b = {}) {
  buyer(actor);
  const m = mapRow(cid, actor, id); openMap(m);
  const reason = txt(b.reason, 300); if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo do cancelamento do mapa');
  db.prepare("UPDATE lv187_quote_maps SET status = 'cancelado', cancel_reason = ?, closed_by = ?, closed_at = ?, updated_at = ? WHERE id = ?").run(reason, uid(actor), now(), now(), m.id);
  audit(cid, who(actor), 'compras.mapa_cancelado', 'lv187_quote_map', m.id, { motivo: reason });
  return mapDetail(cid, actor, m.id);
}
export function mapCsv(cid, actor, id) {
  const d = mapDetail(cid, actor, id);
  const cols = [['requisition', 'Requisição'], ['description', 'Item'], ['qty', 'Qtde'], ['unit', 'Unidade'], ...d.suppliers.map((s) => [`s${s.id}`, s.supplier_name]), ['best', 'Menor preço']];
  const rows = d.items.map((i) => ({ requisition: i.requisition, description: i.description, qty: String(i.qty).replace('.', ','), unit: i.unit, best: i.best_cents == null ? '' : brl(i.best_cents), ...Object.fromEntries(d.suppliers.map((s) => [`s${s.id}`, i.prices[s.id] == null ? '' : brl(i.prices[s.id])])) }));
  rows.push({ requisition: 'TOTAL', description: '', qty: '', unit: '', best: d.best_total_cents == null ? '' : brl(d.best_total_cents), ...Object.fromEntries(d.suppliers.map((s) => [`s${s.id}`, s.complete ? brl(s.total_cents) : `${brl(s.total_cents)} (incompleto)`])) });
  return csvFile(`mapa-cotacao-${d.code.toLowerCase()}`, cols, rows);
}

// ================================================================ 10. várias ordens de compra de uma vez
/** Ordens de compra emitidas, com a situação dos pagamentos (rascunhos da frente 170). */
export function poBatchList(cid, actor) {
  buyer(actor);
  return ['pedido', 'parcial', 'recebida'].flatMap((st) => C.listPurchases(cid, actor, { status: st })).map((p) => {
    const drafts = B.draftsOf(cid, 'ordem_compra', p.id);
    const live = drafts.filter((x) => x.status !== 'descartado');
    return { id: p.id, code: p.po_code || p.code, title: p.title, status_label: p.status_label, supplier_name: p.supplier_name, total_cents: p.total_cents,
      payments: !live.length ? 'nenhum' : live.some((x) => x.status === 'aprovado') ? 'lançado no Financeiro' : 'em rascunho', drafts: live.length, drafts_cents: live.reduce((a, x) => a + x.amount_cents, 0) };
  }).sort((a, b) => b.id - a.id);
}
/**
 * b: { ids: [..], action: 'gerar' | 'estornar', reason }. "gerar" cria os RASCUNHOS de pagamento de cada ordem
 * (a mesma função da tela de uma ordem); "estornar" descarta os rascunhos (pagamento já lançado no Financeiro não é
 * estornado aqui: precisa ser cancelado lá). Resultado ordem a ordem; nada vai para o Financeiro por esta função.
 */
export function poBatch(cid, actor, b = {}) {
  buyer(actor);
  const list = ids(b.ids, 100); if (!list.length) throw fail('SEM_SELECAO', 'Marque as ordens de compra');
  const action = b.action === 'estornar' ? 'estornar' : b.action === 'gerar' ? 'gerar' : null;
  if (!action) throw fail('ACAO_INVALIDA', 'Ação inválida');
  const reason = txt(b.reason, 300);
  if (action === 'estornar' && !reason) throw fail('SEM_MOTIVO', 'Informe o motivo do estorno');
  const done = []; const failed = [];
  for (const id of list) {
    let code = `#${id}`;
    try {
      db.transaction(() => {
        const p = C.purchaseDetail(cid, actor, id); code = p.po_code || p.code;
        if (action === 'gerar') C170.generatePoPayables(cid, actor, id);
        else {
          if (!B.liveDrafts(cid, 'ordem_compra', p.id).length) throw fail('SEM_PAGAMENTOS', 'Não há pagamentos gerados para estornar');
          C170.reversePoPayables(cid, actor, id, { reason });
        }
      })();
      done.push({ id, code, drafts: B.liveDrafts(cid, 'ordem_compra', id).length });
    } catch (e) {
      if (e.name === 'PermissionError') throw e;
      failed.push({ id, code, error: e.message });
    }
  }
  audit(cid, who(actor), action === 'gerar' ? 'compras.oc_pagamentos_lote' : 'compras.oc_estorno_lote', 'purchase', list[0], { ids: list, feitas: done.length, com_erro: failed.length });
  return { action, done, failed, note: action === 'gerar' ? 'Os pagamentos nasceram em rascunho: só entram no Financeiro quando uma pessoa aprovar os rascunhos.' : 'Rascunhos descartados. Pagamento já lançado no Financeiro precisa ser cancelado lá.' };
}

EXTRA.meta.push(() => ({ map_status: MAP_STATUS }));
EXTRA.routes.push(({ r, auth, wrap, send, A, body }) => {
  r.get('/mapas', auth, wrap((req) => comLista(listMaps(...A(req)))));
  r.get('/mapas/requisicoes', auth, wrap((req) => importable(...A(req))));
  r.post('/mapas', auth, wrap((req) => createMap(...A(req), body(req))));
  r.get('/mapas/:id', auth, wrap((req) => mapDetail(...A(req), req.params.id)));
  r.get('/mapas/:id/mapa.csv', auth, send((req) => mapCsv(...A(req), req.params.id)));
  r.post('/mapas/:id/requisicoes', auth, wrap((req) => addRequisitions(...A(req), req.params.id, body(req))));
  r.post('/mapas/:id/itens/:iid/retirar', auth, wrap((req) => removeMapItem(...A(req), req.params.id, req.params.iid)));
  r.post('/mapas/:id/fornecedores', auth, wrap((req) => addMapSupplier(...A(req), req.params.id, body(req))));
  r.post('/mapas/:id/fornecedores/:sid/retirar', auth, wrap((req) => removeMapSupplier(...A(req), req.params.id, req.params.sid)));
  r.put('/mapas/:id/fornecedores/:sid/precos', auth, wrap((req) => setMapPrices(...A(req), req.params.id, req.params.sid, body(req))));
  r.post('/mapas/:id/aplicar', auth, wrap((req) => applyMap(...A(req), req.params.id)));
  r.post('/mapas/:id/cancelar', auth, wrap((req) => cancelMap(...A(req), req.params.id, body(req))));
  r.get('/ordens-compra', auth, wrap((req) => poBatchList(...A(req))));
  r.post('/ordens-compra/lote', auth, wrap((req) => poBatch(...A(req), body(req))));
});
