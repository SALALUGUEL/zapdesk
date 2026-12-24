// ---------------------------------------------------------------------------
// SAL SUPPLY + SAL STOCK (094) — extensões de 📦 Compras e estoque (src/compras.js). Migração 094_suprimentos fica
// em src/compras.js (roda junto com a 049); aqui só a lógica, a API (montada também em /api/compras) e a impressão.
//  1. INVENTÁRIO COM APROVAÇÃO (INV-00001 por empresa): abre-se a contagem de um local (opcionalmente só uma
//     categoria; "às cegas" esconde o saldo do sistema de quem conta), lança-se a contagem física item a item,
//     envia-se para aprovação (o saldo do sistema é refeito nesse momento e as sobras/faltas valoradas pelo custo
//     médio) e uma PESSOA com estoque.ajustar aprova. A aprovação passa pela alçada (src/alcadas.js, tipo
//     "inventario", valor = sobras + faltas): sem regra, segue a segregação de funções (quem contou/enviou não aprova
//     o próprio, salvo administrador, marcado "autoaprovada"). Só na aprovação os ajustes entram no estoque
//     (movimentos "ajuste" ligados ao inventário, count_id). Se o saldo mudou depois do envio, a aprovação é recusada
//     (reprovar volta para contagem). Nada se apaga: cancelar pede motivo. O Lion nunca conta nem aprova.
//  2. DIVERGÊNCIAS NO RECEBIMENTO: falta, avaria, item errado, preço, qualidade, atraso — registradas por quem recebe
//     (ligadas ao pedido, ao recebimento e ao item) e resolvidas pelo comprador (reposto, abatimento, devolvido,
//     aceito, saldo cancelado). Ficam no histórico do pedido; contagem por fornecedor (ajuda na avaliação).
//     Não mexem no estoque nem no Financeiro sozinhas: devolução física = saída do estoque; abatimento = ajuste
//     da conta a pagar no Financeiro, por quem tem a permissão.
//  3. SUGESTÃO DE REPOSIÇÃO: consumo médio diário (saídas − devoluções dos últimos N dias), prazo de reposição do
//     item (lead_days), estoque mínimo e o que já está em compra → ponto de pedido e quantidade sugerida para
//     cobrir C dias. É só sugestão: a pessoa escolhe e gera UMA requisição (fluxo normal de cotação e aprovação).
//  4. MAPA COMPARATIVO DAS COTAÇÕES e PEDIDO DE COMPRA IMPRIMÍVEIS: menor preço por item, total, prazo, pagamento,
//     validade, média de avaliação do fornecedor, alertas (menos de 3 cotações; escolhida não é a de menor total;
//     sem justificativa) e a justificativa da escolha. A decisão é sempre humana; o sistema não escolhe.
// Documentação: docs/COMPRAS-ESTOQUE.md (seções 📋 Inventário, ⚠️ Divergências, 🔄 Reposição, 🖨️ Impressão).
// ---------------------------------------------------------------------------
import express from 'express';
import { botaoImprimir } from './core/csp.js'; // 147: botão Imprimir sem handler inline (CSP rígida)
import { db } from './db.js';
import { comTeto, levarTeto, comLista, tetoDe } from './core/lista-teto.js'; // 221 (P-219a): inventários e divergências informam o total do filtro
import { audit, companyOf } from './core/tenancy.js';
import { PermissionError, can } from './core/permissions.js';
import { unitInScope, unitClause } from './core/escopo.js';
import { checkAlcada, registrarReprovacao, alcadaStatus } from './alcadas.js';
import { costAt } from './estoque-rastreio.js'; // 110: custo médio por local (opção desligada = custo médio do item)
import { _interno as K, CATEGORIES, UNITS, STATUS, rqNumber, pcNumber, purchaseDetail, createPurchase, supplierSummary } from './compras.js';
import { ehMarcaSal, marcaHtml, MARCA_CSS, marcaOuLogo } from './core/marca.js'; // 163: logo oficial SAL no pedido de compra
import { fmtTel } from './core/formato-tela.js'; // 202 (P-201c): telefone com máscara no impresso

const { need, human, move, itemOf, locationOf, purchaseOf, purchaseUnitId, balanceOf, log, sc, OPEN, fail, txt, longTxt, truthy, parseQty, parseCents, qtyTxt, lineTotal, brl, brDate, today, now, who } = K;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDoc = (d) => { const s = String(d || '').replace(/\D/g, ''); return s.length === 14 ? s.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : s.length === 11 ? s.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : s; };
const userName = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(id) || `usuário ${id}` : null);

const viewer = (a) => need(a, 'estoque.ver', 'Sem permissão: ver o estoque');
const mover = (a) => need(a, 'estoque.movimentar', 'Sem permissão: contar o estoque (precisa de "Estoque")');
const adjuster = (a) => need(a, 'estoque.ajustar', 'Sem permissão: aprovar o inventário (só quem tem "Ajusta estoque")');
const buyer = (a) => need(a, 'compras.gerenciar', 'Sem permissão: resolver divergências de compra (precisa de "Comprador")');
function purchaseViewer(a) {
  const u = human(a);
  if (!['compras.solicitar', 'compras.gerenciar', 'compras.aprovar', 'estoque.ver'].some((p) => can(a, p))) throw new PermissionError('Sem permissão: ver as compras');
  return u;
}
function receiver(a) {
  const u = human(a);
  if (!can(a, 'estoque.movimentar') && !can(a, 'compras.gerenciar')) throw new PermissionError('Sem permissão: registrar divergência no recebimento (precisa de "Estoque" ou "Comprador")');
  return u;
}

// ========================================================================== 1. INVENTÁRIO
export const COUNT_STATUS = { contando: 'Em contagem', aguardando_aprovacao: 'Aguardando aprovação', aprovado: 'Aprovado (ajustes lançados)', cancelado: 'Cancelado' };
export const invCode = (n) => `INV-${String(n).padStart(5, '0')}`;
const OPEN_COUNT = ['contando', 'aguardando_aprovacao'];

function countOf(cid, id, scope = null) {
  const c = db.prepare('SELECT c.*, l.unit_id, l.name AS location_name FROM stock_counts c JOIN stock_locations l ON l.id = c.location_id WHERE c.id = ? AND c.company_id = ?').get(Number(id), cid);
  if (!c || (scope && !unitInScope(scope, c.unit_id))) throw fail('NAO_ENCONTRADO', 'Inventário não encontrado', 404);
  return c;
}
const needCount = (c, list, msg) => { if (!list.includes(c.status)) throw fail('SITUACAO_INVALIDA', msg || `Não é possível nesta situação (${COUNT_STATUS[c.status]})`, 409); };
const linesOf = (countId) => db.prepare(`SELECT l.*, i.code, i.description, i.unit, i.category, i.avg_cost_cents AS item_avg, u.name AS counted_by_name
  FROM stock_count_lines l JOIN stock_items i ON i.id = l.item_id LEFT JOIN users u ON u.id = l.counted_by WHERE l.count_id = ? ORDER BY i.description, i.id`).all(countId);
const bumpCount = (id, extra = {}) => {
  const keys = Object.keys(extra);
  db.prepare(`UPDATE stock_counts SET rev = rev + 1, updated_at = ?${keys.map((k) => `, ${k} = ?`).join('')} WHERE id = ?`).run(now(), ...Object.values(extra), id);
};

export function listCounts(cid, actor, { status = '' } = {}) {
  viewer(actor);
  const where = ['c.company_id = ?']; const args = [cid];
  const uc = unitClause(sc(actor, cid), 'l.unit_id');
  if (uc.sql) { where.push(uc.sql.replace(/^ AND /, '')); args.push(...uc.args); }
  if (status === 'abertos') { where.push("c.status IN ('contando','aguardando_aprovacao')"); }
  else if (COUNT_STATUS[status]) { where.push('c.status = ?'); args.push(status); }
  const rows = comTeto(`SELECT c.*, l.name AS location_name, uc.name AS created_by_name,
      (SELECT COUNT(*) FROM stock_count_lines x WHERE x.count_id = c.id) AS lines,
      (SELECT COUNT(*) FROM stock_count_lines x WHERE x.count_id = c.id AND x.counted_milli IS NOT NULL) AS counted
    FROM stock_counts c JOIN stock_locations l ON l.id = c.location_id LEFT JOIN users uc ON uc.id = c.created_by
    WHERE ${where.join(' AND ')} ORDER BY CASE c.status WHEN 'aguardando_aprovacao' THEN 0 WHEN 'contando' THEN 1 ELSE 2 END, c.number DESC`, args, 300);
  return levarTeto(rows, rows.map((c) => ({ ...c, code: invCode(c.number), status_label: COUNT_STATUS[c.status] || c.status })));
}

export function countDetail(cid, actor, id) {
  viewer(actor);
  const c = countOf(cid, id, sc(actor, cid));
  const hide = !!c.blind && c.status === 'contando' && !can(actor, 'estoque.ajustar');
  const lines = linesOf(c.id).map((l) => {
    const diff = l.counted_milli == null ? null : l.counted_milli - l.system_milli;
    const cost = c.status === 'contando' ? l.item_avg : l.avg_cost_cents;
    return {
      id: l.id, item_id: l.item_id, code: l.code, description: l.description, unit: l.unit, category_label: CATEGORIES[l.category] || l.category,
      counted: l.counted_milli == null ? null : l.counted_milli / 1000, note: l.note, counted_by_name: l.counted_by_name, counted_at: l.counted_at, movement_id: l.movement_id,
      ...(hide ? { system: null, diff: null, diff_cents: null } : { system: l.system_milli / 1000, diff: diff == null ? null : diff / 1000, diff_cents: diff == null ? null : lineTotal(diff, cost), avg_cost_cents: cost }),
    };
  });
  const valor = c.gain_cents + c.loss_cents;
  return {
    ...c, code: invCode(c.number), status_label: COUNT_STATUS[c.status] || c.status, category_label: c.category ? CATEGORIES[c.category] : null, lines, hidden_system: hide,
    created_by_name: userName(c.created_by), submitted_by_name: userName(c.submitted_by), approved_by_name: userName(c.approved_by), rejected_by_name: userName(c.rejected_by), canceled_by_name: userName(c.canceled_by),
    pending: lines.filter((l) => l.counted == null).length,
    alcada: c.status === 'aguardando_aprovacao' ? alcadaStatus(cid, 'inventario', c.id, valor, String(c.rev)) : null,
    can_count: c.status === 'contando' && can(actor, 'estoque.movimentar'),
    can_approve: c.status === 'aguardando_aprovacao' && can(actor, 'estoque.ajustar'),
    can_cancel: OPEN_COUNT.includes(c.status) && can(actor, 'estoque.movimentar'),
  };
}

/** Abre o inventário de um local: itens com saldo no local e os que têm o local como padrão (ativos). */
export function createCount(cid, actor, b = {}) {
  const u = mover(actor);
  const scope = sc(actor, cid);
  const loc = locationOf(cid, b.location_id || (() => { throw fail('LOCAL_INVALIDO', 'Escolha o local de estoque a contar'); })(), { scope });
  if (b.category && !CATEGORIES[b.category]) throw fail('CATEGORIA_INVALIDA', 'Categoria inválida');
  // 110: inventário cíclico (curva ABC) — só os itens escolhidos pela agenda (src/estoque-avancado.js)
  const only = Array.isArray(b.item_ids) ? [...new Set(b.item_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : null;
  if (only && !only.length) throw fail('SEM_ITENS', 'Escolha ao menos um item para contar');
  const cycle = b.abc_class && ['A', 'B', 'C'].includes(String(b.abc_class)) ? String(b.abc_class) : null;
  const open = db.prepare("SELECT number FROM stock_counts WHERE company_id = ? AND location_id = ? AND status IN ('contando','aguardando_aprovacao')").get(cid, loc.id);
  if (open) throw fail('INVENTARIO_ABERTO', `Já existe o inventário ${invCode(open.number)} aberto para ${loc.name}: conclua ou cancele antes`, 409);
  const items = db.prepare(`SELECT i.id, i.avg_cost_cents FROM stock_items i WHERE i.company_id = ? AND i.archived_at IS NULL${b.category ? ' AND i.category = ?' : ''}
    AND (i.location_id = ? OR EXISTS (SELECT 1 FROM stock_balances x WHERE x.item_id = i.id AND x.location_id = ? AND x.qty_milli <> 0)) ORDER BY i.description`)
    .all(...[cid, ...(b.category ? [b.category] : []), loc.id, loc.id]).filter((i) => !only || only.includes(i.id));
  if (only) { // item escolhido que não está no local entra assim mesmo (contar zero também é contar)
    for (const iid of only) if (!items.some((i) => i.id === iid)) { const it = itemOf(cid, iid); if (!it.archived_at) items.push({ id: it.id, avg_cost_cents: it.avg_cost_cents }); }
    if (!items.length) throw fail('SEM_ITENS', 'Nenhum dos itens escolhidos pode ser contado (arquivados?)');
  }
  const t = now();
  const id = db.transaction(() => {
    const number = (db.prepare('SELECT MAX(number) FROM stock_counts WHERE company_id = ?').pluck().get(cid) || 0) + 1;
    const cId = Number(db.prepare(`INSERT INTO stock_counts (company_id, number, location_id, category, blind, notes, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(cid, number, loc.id, b.category || null, truthy(b.blind) ? 1 : 0, longTxt(b.notes, 1000), u.id, t, t).lastInsertRowid);
    const ins = db.prepare('INSERT INTO stock_count_lines (count_id, item_id, system_milli, avg_cost_cents) VALUES (?, ?, ?, ?)');
    for (const i of items) ins.run(cId, i.id, balanceOf(i.id, loc.id), i.avg_cost_cents);
    if (only) db.prepare('UPDATE stock_counts SET cycle_class = ? WHERE id = ?').run(cycle || '-', cId); // 110
    return cId;
  })();
  audit(cid, who(u), 'estoque.inventario_aberto', 'stock_count', id, { location_id: loc.id, itens: items.length, cego: truthy(b.blind), ...(only ? { ciclico: cycle || true } : {}) });
  return countDetail(cid, actor, id);
}

/** Item achado no local que não estava na lista. */
export function addCountItem(cid, actor, id, b = {}) {
  const u = mover(actor);
  const c = countOf(cid, id, sc(actor, cid));
  needCount(c, ['contando'], 'Só se inclui item enquanto o inventário está em contagem');
  const item = itemOf(cid, b.item_id);
  if (item.archived_at) throw fail('ITEM_ARQUIVADO', 'Item arquivado: reative antes de contar');
  if (db.prepare('SELECT 1 FROM stock_count_lines WHERE count_id = ? AND item_id = ?').get(c.id, item.id)) throw fail('ITEM_REPETIDO', 'O item já está na contagem', 409);
  db.prepare('INSERT INTO stock_count_lines (count_id, item_id, system_milli, avg_cost_cents) VALUES (?, ?, ?, ?)').run(c.id, item.id, balanceOf(item.id, c.location_id), item.avg_cost_cents);
  bumpCount(c.id);
  audit(cid, who(u), 'estoque.inventario_item', 'stock_count', c.id, { item_id: item.id });
  return countDetail(cid, actor, c.id);
}

/** Lança a contagem física: lines [{item_id, counted, note}] (counted vazio = ainda não contado). */
export function saveCounts(cid, actor, id, b = {}) {
  const u = mover(actor);
  const c = countOf(cid, id, sc(actor, cid));
  needCount(c, ['contando'], 'A contagem só muda enquanto o inventário está em contagem');
  const list = Array.isArray(b.lines) ? b.lines : [];
  if (!list.length) throw fail('SEM_ITENS', 'Informe a contagem de ao menos um item');
  const t = now();
  const upd = db.prepare('UPDATE stock_count_lines SET counted_milli = ?, note = ?, counted_by = ?, counted_at = ? WHERE count_id = ? AND item_id = ?');
  let n = 0;
  db.transaction(() => {
    for (const x of list) {
      const line = db.prepare('SELECT id FROM stock_count_lines WHERE count_id = ? AND item_id = ?').get(c.id, Number(x.item_id));
      if (!line) throw fail('ITEM_INVALIDO', 'Item que não está nesta contagem (inclua antes)');
      const counted = x.counted === '' || x.counted == null ? null : parseQty(x.counted, 'Contagem', { allowZero: true });
      upd.run(counted, longTxt(x.note, 300), counted == null ? null : u.id, counted == null ? null : t, c.id, Number(x.item_id));
      n += 1;
    }
    bumpCount(c.id);
  })();
  audit(cid, who(u), 'estoque.inventario_contagem', 'stock_count', c.id, { itens: n });
  return countDetail(cid, actor, c.id);
}

/** Envia para aprovação: tudo contado; refaz o saldo do sistema agora e valoriza sobras/faltas pelo custo médio. */
export function submitCount(cid, actor, id) {
  const u = mover(actor);
  const c = countOf(cid, id, sc(actor, cid));
  needCount(c, ['contando'], 'Só um inventário em contagem vai para aprovação');
  const lines = linesOf(c.id);
  if (!lines.length) throw fail('SEM_ITENS', 'Inventário sem itens: inclua os itens contados');
  const missing = lines.filter((l) => l.counted_milli == null);
  if (missing.length) throw fail('FALTA_CONTAR', `Faltam contar ${missing.length} item(ns): ${missing.slice(0, 5).map((l) => l.code).join(', ')}${missing.length > 5 ? '…' : ''} (contou zero? informe 0)`, 409);
  let gain = 0; let loss = 0; const changed = [];
  db.transaction(() => {
    const upd = db.prepare('UPDATE stock_count_lines SET system_milli = ?, avg_cost_cents = ? WHERE id = ?');
    for (const l of lines) {
      const sys = balanceOf(l.item_id, c.location_id);
      if (sys !== l.system_milli) changed.push(l.code);
      const avg = costAt(cid, l.item_id, c.location_id);
      upd.run(sys, avg, l.id);
      const v = lineTotal(l.counted_milli - sys, avg);
      if (v > 0) gain += v; else loss -= v;
    }
    const t = now();
    bumpCount(c.id, { status: 'aguardando_aprovacao', submitted_by: u.id, submitted_at: t, gain_cents: gain, loss_cents: loss });
  })();
  audit(cid, who(u), 'estoque.inventario_enviado', 'stock_count', c.id, { sobras_cents: gain, faltas_cents: loss, saldo_mudou: changed });
  return { ...countDetail(cid, actor, c.id), saldo_mudou_durante: changed };
}

/**
 * Aprovação (estoque.ajustar; nunca o Lion). Confere a versão vista; passa pela alçada "inventario"; recusa se o
 * saldo do local mudou depois do envio. Concluída a alçada, lança os ajustes (movimento "ajuste", count_id).
 */
export function approveCount(cid, actor, id, b = {}) {
  const u = adjuster(actor);
  const c = countOf(cid, id, sc(actor, cid));
  needCount(c, ['aguardando_aprovacao'], 'Só um inventário aguardando aprovação pode ser aprovado');
  if (b.rev === undefined || b.rev === null || b.rev === '') throw fail('CONFIRMACAO', 'Abra o inventário e confira antes de aprovar (versão não informada)');
  if (Number(b.rev) !== c.rev) throw fail('INVENTARIO_MUDOU', 'O inventário mudou depois que você abriu: confira e aprove de novo', 409);
  const lines = linesOf(c.id);
  const moved = lines.filter((l) => balanceOf(l.item_id, c.location_id) !== l.system_milli);
  if (moved.length) throw fail('SALDO_MUDOU', `Houve movimentação depois do envio em: ${moved.slice(0, 5).map((l) => l.code).join(', ')}. Reprove (volta para contagem), confira e envie de novo.`, 409);
  const valor = c.gain_cents + c.loss_cents;
  const alc = checkAlcada(cid, 'inventario', valor, actor, { requesterId: [c.created_by, c.submitted_by], refId: c.id, versao: String(c.rev), comentario: b.note });
  if (!alc.concluida) {
    audit(cid, who(u), 'estoque.inventario_etapa', 'stock_count', c.id, { etapa: alc.etapa, de: alc.etapas });
    return { ...countDetail(cid, actor, c.id), alcada_resultado: alc };
  }
  const loc = locationOf(cid, c.location_id, { active: false });
  const code = invCode(c.number);
  const t = now();
  const n = db.transaction(() => {
    let k = 0;
    const setMov = db.prepare('UPDATE stock_count_lines SET movement_id = ? WHERE id = ?');
    for (const l of lines) {
      const delta = l.counted_milli - l.system_milli;
      if (!delta) continue;
      const item = itemOf(cid, l.item_id);
      const mid = move(cid, u, item, loc, 'ajuste', delta, { date: today(), reason: `Inventário ${code}${l.note ? ` · ${l.note}` : ''}`.slice(0, 300), count_id: c.id });
      setMov.run(mid, l.id); k += 1;
    }
    db.prepare("UPDATE stock_counts SET status = 'aprovado', approved_by = ?, approved_at = ?, rev = rev + 1, updated_at = ? WHERE id = ?").run(u.id, t, t, c.id);
    return k;
  })();
  audit(cid, who(u), 'estoque.inventario_aprovado', 'stock_count', c.id, { ajustes: n, sobras_cents: c.gain_cents, faltas_cents: c.loss_cents, ...(alc.autoaprovada ? { autoaprovada: true } : {}) });
  return { ...countDetail(cid, actor, c.id), ajustes: n, alcada_resultado: alc.regra || alc.autoaprovada ? alc : null };
}

export function rejectCount(cid, actor, id, b = {}) {
  const u = adjuster(actor);
  const c = countOf(cid, id, sc(actor, cid));
  needCount(c, ['aguardando_aprovacao'], 'Só um inventário aguardando aprovação pode ser reprovado');
  const reason = txt(b.reason, 500);
  if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo (ex.: recontar o item X)');
  const t = now();
  bumpCount(c.id, { status: 'contando', rejected_by: u.id, rejected_at: t, reject_reason: reason });
  registrarReprovacao(cid, 'inventario', c.id, actor, { valorCents: c.gain_cents + c.loss_cents, comentario: reason });
  audit(cid, who(u), 'estoque.inventario_reprovado', 'stock_count', c.id, { reason });
  return countDetail(cid, actor, c.id);
}

export function cancelCount(cid, actor, id, b = {}) {
  const u = mover(actor);
  const c = countOf(cid, id, sc(actor, cid));
  needCount(c, OPEN_COUNT, 'Este inventário já foi encerrado');
  const reason = txt(b.reason, 500);
  if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo do cancelamento');
  const t = now();
  bumpCount(c.id, { status: 'cancelado', canceled_by: u.id, canceled_at: t, cancel_reason: reason });
  audit(cid, who(u), 'estoque.inventario_cancelado', 'stock_count', c.id, { reason });
  return countDetail(cid, actor, c.id);
}

// ========================================================================== 2. DIVERGÊNCIAS NO RECEBIMENTO
export const DIV_KINDS = { falta: 'Falta (veio menos)', avaria: 'Avaria / defeito', item_errado: 'Item errado', preco: 'Preço diferente do pedido', qualidade: 'Qualidade abaixo do combinado', atraso: 'Atraso na entrega', outro: 'Outro' };
export const DIV_RESOLUTIONS = { reposto: 'Fornecedor repôs / vai entregar', abatimento: 'Abatimento / desconto', devolvido: 'Devolvido ao fornecedor', aceito: 'Aceito como está', saldo_cancelado: 'Saldo do pedido cancelado', outro: 'Outro' };
const DIV_STATUS = ['pedido', 'parcial', 'recebida', 'encerrada'];

const DIV_SELECT = `SELECT d.*, p.number, p.po_number, p.supplier_id, p.supplier_name, p.supplier_doc, pi.description AS item_description, pi.unit AS item_unit,
    uc.name AS created_by_name, ur.name AS resolved_by_name
  FROM purchase_divergences d JOIN purchases p ON p.id = d.purchase_id LEFT JOIN purchase_items pi ON pi.id = d.purchase_item_id
  LEFT JOIN users uc ON uc.id = d.created_by LEFT JOIN users ur ON ur.id = d.resolved_by`;
const decorateDiv = (d) => ({
  ...d, code: rqNumber(d.number), po_code: pcNumber(d.po_number), kind_label: DIV_KINDS[d.kind] || d.kind, resolution_label: d.resolution ? DIV_RESOLUTIONS[d.resolution] || d.resolution : null,
  qty: d.qty_milli == null ? null : d.qty_milli / 1000,
});

export function addDivergence(cid, actor, pid, b = {}) {
  const u = receiver(actor);
  const p = purchaseOf(cid, pid, sc(actor, cid));
  if (!DIV_STATUS.includes(p.status)) throw fail('SITUACAO_INVALIDA', 'Divergência só em pedido de compra emitido (antes de emitir, ajuste a requisição)', 409);
  if (!DIV_KINDS[b.kind]) throw fail('TIPO_INVALIDO', 'Escolha o tipo da divergência');
  const description = longTxt(b.description, 1000);
  if (!description) throw fail('SEM_DESCRICAO', 'Descreva a divergência (o que veio, o que faltou, o estado)');
  let lineId = null;
  if (b.purchase_item_id) {
    const l = db.prepare('SELECT id FROM purchase_items WHERE id = ? AND purchase_id = ? AND removed_at IS NULL').get(Number(b.purchase_item_id), p.id);
    if (!l) throw fail('ITEM_INVALIDO', 'Item que não é deste pedido');
    lineId = l.id;
  }
  let receiptId = null;
  if (b.receipt_id) {
    const r = db.prepare('SELECT id FROM purchase_receipts WHERE id = ? AND purchase_id = ?').get(Number(b.receipt_id), p.id);
    if (!r) throw fail('RECEBIMENTO_INVALIDO', 'Recebimento que não é deste pedido');
    receiptId = r.id;
  }
  const qty = b.qty === '' || b.qty == null ? null : parseQty(b.qty, 'Quantidade');
  const amount = parseCents(b.amount, 'Valor');
  const t = now();
  const id = db.transaction(() => {
    const did = Number(db.prepare(`INSERT INTO purchase_divergences (company_id, purchase_id, receipt_id, purchase_item_id, kind, qty_milli, amount_cents, description, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, p.id, receiptId, lineId, b.kind, qty, amount, description, u.id, t).lastInsertRowid);
    log(p.id, u.id, `⚠️ Divergência no recebimento: ${DIV_KINDS[b.kind]}${qty != null ? ` · ${qtyTxt(qty)}` : ''}${amount != null ? ` · ${brl(amount)}` : ''} — ${description}`);
    return did;
  })();
  audit(cid, who(u), 'compras.divergencia', 'purchase', p.id, { divergencia: id, tipo: b.kind });
  return divergencesOf(cid, actor, p.id);
}

export function resolveDivergence(cid, actor, id, b = {}) {
  const u = buyer(actor);
  const d = db.prepare('SELECT * FROM purchase_divergences WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!d) throw fail('NAO_ENCONTRADO', 'Divergência não encontrada', 404);
  purchaseOf(cid, d.purchase_id, sc(actor, cid)); // escopo de unidade
  if (d.status !== 'aberta') throw fail('SITUACAO_INVALIDA', 'Esta divergência já foi resolvida', 409);
  if (!DIV_RESOLUTIONS[b.resolution]) throw fail('RESOLUCAO_INVALIDA', 'Escolha como foi resolvida');
  const note = longTxt(b.note, 1000);
  if (b.resolution === 'outro' && !note) throw fail('SEM_DESCRICAO', 'Descreva como foi resolvida');
  const t = now();
  db.transaction(() => {
    db.prepare("UPDATE purchase_divergences SET status = 'resolvida', resolution = ?, resolution_note = ?, resolved_by = ?, resolved_at = ? WHERE id = ?").run(b.resolution, note, u.id, t, d.id);
    log(d.purchase_id, u.id, `✅ Divergência resolvida (${DIV_KINDS[d.kind]}): ${DIV_RESOLUTIONS[b.resolution]}${note ? ` — ${note}` : ''}`);
  })();
  audit(cid, who(u), 'compras.divergencia_resolvida', 'purchase', d.purchase_id, { divergencia: d.id, resolucao: b.resolution });
  return divergencesOf(cid, actor, d.purchase_id);
}

export function divergencesOf(cid, actor, pid) {
  purchaseViewer(actor);
  const p = purchaseOf(cid, pid, sc(actor, cid));
  return {
    purchase_id: p.id, list: db.prepare(`${DIV_SELECT} WHERE d.company_id = ? AND d.purchase_id = ? ORDER BY d.id`).all(cid, p.id).map(decorateDiv),
    can_add: DIV_STATUS.includes(p.status) && (can(actor, 'estoque.movimentar') || can(actor, 'compras.gerenciar')), can_resolve: can(actor, 'compras.gerenciar'),
  };
}

/** Lista geral (aba ⚠️ Divergências) e contagem por fornecedor. */
export function listDivergences(cid, actor, { status = 'aberta' } = {}) {
  purchaseViewer(actor);
  const where = ['d.company_id = ?']; const args = [cid];
  const uc = unitClause(sc(actor, cid), 'COALESCE(p.unit_id, (SELECT unit_id FROM stock_locations WHERE id = p.location_id))');
  if (uc.sql) { where.push(uc.sql.replace(/^ AND /, '')); args.push(...uc.args); }
  const byStatus = ['aberta', 'resolvida'].includes(status) ? { sql: ' AND d.status = ?', args: [status] } : { sql: '', args: [] };
  const brutas = comTeto(`${DIV_SELECT} WHERE ${where.join(' AND ')}${byStatus.sql} ORDER BY d.status = 'resolvida', d.id DESC`, [...args, ...byStatus.args], 500);
  const list = brutas.map(decorateDiv);
  const all = db.prepare(`SELECT p.supplier_id, p.supplier_name, p.supplier_doc, COUNT(*) AS total, SUM(d.status = 'aberta') AS abertas FROM purchase_divergences d JOIN purchases p ON p.id = d.purchase_id
    WHERE ${where.join(' AND ')} GROUP BY COALESCE('s' || p.supplier_id, 'd' || p.supplier_doc, 'n' || p.supplier_name) ORDER BY total DESC`).all(...args);
  return { list, ...tetoDe(brutas), por_fornecedor: all, kinds: DIV_KINDS, resolutions: DIV_RESOLUTIONS, can_resolve: can(actor, 'compras.gerenciar') };
}

// ========================================================================== 3. SUGESTÃO DE REPOSIÇÃO
const DISCRETE = new Set(['un', 'par', 'jogo', 'cx', 'pct']);
/** Arredonda para cima: inteiro para unidades contáveis; 0,1 para litro/quilo/metro. (milésimos) */
export const roundUpQty = (milli, unit) => (milli <= 0 ? 0 : DISCRETE.has(unit) ? Math.ceil(milli / 1000) * 1000 : Math.ceil(milli / 100) * 100);

/**
 * Cálculo puro: consumo diário = consumo do período ÷ dias; ponto de pedido = mínimo + consumo diário × prazo de
 * reposição; alvo = ponto de pedido + consumo diário × cobertura. Sugere quando saldo + em compra ≤ ponto de pedido
 * (e há mínimo ou consumo): quantidade = alvo − saldo − em compra, arredondada para cima.
 */
export function suggestFor({ qty_milli, min_milli, consumed_milli, in_purchase_milli, lead_days, unit }, { dias = 90, cobertura = 30 } = {}) {
  const daily = Math.max(0, consumed_milli) / dias;
  const lead = lead_days ?? 0;
  const reorder = Math.round(min_milli + daily * lead);
  const target = Math.round(reorder + daily * cobertura);
  const position = qty_milli + in_purchase_milli;
  const need = (min_milli > 0 || daily > 0) && position <= reorder && target > position;
  return { daily_milli: Math.round(daily), reorder_milli: reorder, target_milli: target, suggested_milli: need ? roundUpQty(target - position, unit) : 0 };
}

export function replenishment(cid, actor, { dias = 90, cobertura = 30 } = {}) {
  viewer(actor);
  const d = Math.min(365, Math.max(7, Number(dias) || 90));
  const cob = Math.min(180, Math.max(0, Number(cobertura) === 0 ? 0 : Number(cobertura) || 30));
  const since = today(now() - d * 86400);
  const rows = db.prepare(`SELECT i.id, i.code, i.description, i.unit, i.category, i.min_milli, i.lead_days, i.avg_cost_cents,
      COALESCE((SELECT SUM(b.qty_milli) FROM stock_balances b WHERE b.item_id = i.id), 0) AS qty_milli,
      COALESCE((SELECT -SUM(m.qty_milli) FROM stock_movements m WHERE m.item_id = i.id AND m.kind IN ('saida','devolucao') AND m.date > ?), 0) AS consumed_milli,
      COALESCE((SELECT SUM(pi.qty_milli - pi.received_milli) FROM purchase_items pi JOIN purchases p ON p.id = pi.purchase_id
        WHERE pi.item_id = i.id AND pi.removed_at IS NULL AND p.company_id = i.company_id AND p.status IN (${OPEN.map(() => '?').join(',')})), 0) AS in_purchase_milli,
      (SELECT m.supplier_name FROM stock_movements m WHERE m.item_id = i.id AND m.kind = 'entrada' AND m.supplier_name IS NOT NULL ORDER BY m.id DESC LIMIT 1) AS last_supplier
    FROM stock_items i WHERE i.company_id = ? AND i.archived_at IS NULL ORDER BY i.description`).all(since, ...OPEN, cid);
  const list = rows.map((r) => {
    const s = suggestFor(r, { dias: d, cobertura: cob });
    return {
      ...r, ...s, qty: r.qty_milli / 1000, min: r.min_milli / 1000, consumed: r.consumed_milli / 1000, in_purchase: r.in_purchase_milli / 1000, daily: s.daily_milli / 1000,
      monthly: Math.round(s.daily_milli * 30) / 1000, reorder: s.reorder_milli / 1000, suggested: s.suggested_milli / 1000, estimated_cents: lineTotal(s.suggested_milli, r.avg_cost_cents),
      unit_label: UNITS[r.unit] || r.unit, category_label: CATEGORIES[r.category] || r.category,
    };
  }).filter((r) => r.suggested_milli > 0);
  return { dias: d, cobertura: cob, desde: since, list, total_estimado_cents: list.reduce((s, r) => s + r.estimated_cents, 0), can_request: can(actor, 'compras.solicitar') };
}

/** Gera UMA requisição com os itens escolhidos (segue o fluxo normal: cotação, aprovação humana, pedido). */
export function requestFromSuggestion(cid, actor, b = {}) {
  viewer(actor);
  const items = (Array.isArray(b.items) ? b.items : []).filter((x) => x && x.item_id && String(x.qty ?? '') !== '' && Number(String(x.qty).replace(',', '.')) > 0);
  if (!items.length) throw fail('SEM_ITENS', 'Escolha ao menos um item com quantidade');
  const p = createPurchase(cid, actor, {
    title: txt(b.title, 200) || 'Reposição de estoque (sugestão pelo consumo)', location_id: b.location_id || '', needed_by: b.needed_by || '',
    notes: longTxt(b.notes, 2000) || 'Gerada pela sugestão de reposição (consumo médio, prazo de reposição e estoque mínimo). Confira as quantidades e cote com os fornecedores.',
    items: items.map((x) => ({ item_id: x.item_id, qty: x.qty })),
  });
  audit(cid, who(actor.user), 'compras.requisicao_reposicao', 'purchase', p.id, { itens: items.length });
  return p;
}

// ========================================================================== 4. MAPA COMPARATIVO E IMPRESSÃO
/** Mapa comparativo (dados): menor preço por item, menor total, alertas. Não escolhe nada. */
export function comparativeMap(cid, actor, pid) {
  const p = purchaseDetail(cid, actor, pid);
  const quotes = p.quotes.map((q) => ({ ...q, rating: q.supplier_id ? supplierSummary(cid, q.supplier_id) : null }));
  const best = {};
  for (const it of p.items) {
    const prices = quotes.map((q) => q.prices[it.id]).filter((v) => v != null);
    best[it.id] = prices.length ? Math.min(...prices) : null;
  }
  const complete = quotes.filter((q) => p.items.every((it) => q.prices[it.id] != null));
  const cheapest = complete.length ? complete.reduce((a, q) => (q.total_cents < a.total_cents ? q : a)) : null;
  const chosen = quotes.find((q) => q.chosen) || null;
  const alerts = [];
  if (quotes.length < 3) alerts.push(`Só ${quotes.length} cotação(ões): o recomendado são 3.`);
  if (chosen && cheapest && chosen.id !== cheapest.id && chosen.total_cents > cheapest.total_cents) {
    alerts.push(`A cotação escolhida (${chosen.supplier_name}, ${brl(chosen.total_cents)}) não é a de menor total (${cheapest.supplier_name}, ${brl(cheapest.total_cents)}): diferença de ${brl(chosen.total_cents - cheapest.total_cents)}.`);
    if (!p.choice_reason) alerts.push('Sem justificativa registrada para não escolher a de menor total.');
  }
  return {
    purchase: { id: p.id, code: p.code, po_code: p.po_code, title: p.title, status: p.status, status_label: p.status_label, choice_reason: p.quote_id ? p.choice_reason : null, approved_by_name: p.approved_by_name, approved_at: p.approved_at },
    items: p.items.map((it) => ({ id: it.id, description: it.description, qty: it.qty, unit: it.unit, best_cents: best[it.id] })),
    quotes: quotes.map((q) => ({ id: q.id, supplier_id: q.supplier_id, supplier_name: q.supplier_name, supplier_doc: q.supplier_doc, prices: q.prices, total_cents: q.total_cents, delivery_days: q.delivery_days,
      payment_terms: q.payment_terms, valid_until: q.valid_until, notes: q.notes, chosen: q.chosen, complete: complete.includes(q), cheapest: cheapest?.id === q.id, rating: q.rating })),
    cheapest_id: cheapest?.id ?? null, chosen_id: chosen?.id ?? null, alerts,
  };
}

const PRINT_CSS = `body{font:12.5px/1.45 system-ui,Arial,sans-serif;margin:24px;color:#111}h1{font-size:18px;margin:0 0 4px}h2{font-size:14px;margin:14px 0 4px}p{margin:3px 0}
table{border-collapse:collapse;width:100%;margin:6px 0}th,td{border:1px solid #bbb;padding:4px 6px;text-align:left;vertical-align:top}th{background:#f3f3f3}td.n,th.n{text-align:right}
.best{background:#e3f6e8;font-weight:600}.chosen{outline:2px solid #2ea043}.alert{background:#fff4e5;border:1px solid #f0b357;padding:6px 8px;margin:6px 0}
.grid{display:flex;gap:16px}.grid>div{flex:1;border:1px solid #ccc;padding:6px 8px}.sig{display:flex;gap:40px;margin-top:48px}.sig div{flex:1;border-top:1px solid #333;padding-top:4px;text-align:center}
@media print{button{display:none}body{margin:8mm}}`;
// 163: `sal` = documento que vai ao fornecedor com o logo oficial SAL no alto (docs/MARCA-SAL.md)
const page = (title, body, sal = false) => `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${PRINT_CSS}${sal ? MARCA_CSS : ''}</style></head><body>
${botaoImprimir('🖨️ Imprimir / salvar em PDF')}${sal === true ? marcaHtml({ faixa: true }) : sal || ''}${body}</body></html>`; // 176: `sal` também aceita o HTML do logo próprio
const qtyBr = (q) => String(q).replace('.', ',');
const stamp = () => new Date().toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', dateStyle: 'short', timeStyle: 'short' });

export function mapHtml(cid, actor, pid) {
  const m = comparativeMap(cid, actor, pid);
  const p = m.purchase;
  const head = m.quotes.map((q) => `<th class="${q.chosen ? 'chosen' : ''}">${esc(q.supplier_name)}${q.supplier_doc ? `<br><small>${esc(fmtDoc(q.supplier_doc))}</small>` : ''}${q.chosen ? '<br><small>✅ escolhida</small>' : ''}</th>`).join('');
  const rows = m.items.map((it) => `<tr><td>${esc(it.description)}</td><td class="n">${esc(qtyBr(it.qty))} ${esc(it.unit)}</td>${m.quotes.map((q) => {
    const v = q.prices[it.id];
    return `<td class="n${v != null && v === it.best_cents ? ' best' : ''}">${v != null ? `${esc(brl(v))}<br><small>${esc(brl(lineTotal(Math.round(it.qty * 1000), v)))}</small>` : '—'}</td>`;
  }).join('')}</tr>`).join('');
  const foot = [
    ['Total', (q) => `<b>${esc(brl(q.total_cents))}</b>${q.cheapest ? ' <small>(menor)</small>' : ''}${q.complete ? '' : '<br><small>incompleta</small>'}`],
    ['Prazo de entrega', (q) => (q.delivery_days != null ? `${q.delivery_days} dia(s)` : '—')],
    ['Pagamento', (q) => esc(q.payment_terms || '—')],
    ['Validade', (q) => esc(q.valid_until ? brDate(q.valid_until) : '—')],
    ['Avaliação do fornecedor', (q) => (q.rating?.media != null ? `${String(q.rating.media).replace('.', ',')} (${q.rating.avaliacoes})` : 'sem avaliação')],
    ['Observação', (q) => esc(q.notes || '')],
  ].map(([l, f]) => `<tr><th colspan="2">${l}</th>${m.quotes.map((q) => `<td class="n">${f(q)}</td>`).join('')}</tr>`).join('');
  const body = `<h1>Mapa comparativo de cotações — ${esc(p.code)}${p.po_code ? ` · ${esc(p.po_code)}` : ''}</h1>
<p>${esc(p.title)} · situação: ${esc(p.status_label)}</p>
${m.alerts.map((a) => `<div class="alert">⚠️ ${esc(a)}</div>`).join('')}
${m.quotes.length ? `<table><tr><th>Item</th><th class="n">Qtd</th>${head}</tr>${rows}${foot}</table>` : '<p>Nenhuma cotação lançada.</p>'}
<p><small>Em verde, o menor preço de cada item. O sistema não escolhe: a escolha e a aprovação são de pessoas.</small></p>
<h2>Justificativa da escolha</h2><p>${esc(p.choice_reason || '—')}</p>
${p.approved_at ? `<p>Aprovada por ${esc(p.approved_by_name || '?')} em ${esc(new Date(p.approved_at * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', dateStyle: 'short', timeStyle: 'short' }))}.</p>` : ''}
<p style="margin-top:16px;color:#555">Emitido em ${esc(stamp())}.</p>`;
  return { mime: 'text/html; charset=utf-8', name: `mapa-${p.code}.html`, body: page(`Mapa ${p.code}`, body) };
}

/** Empresa compradora: CNPJ da unidade da requisição; sem ele, o CNPJ padrão. */
function buyerEntity(cid, p) {
  const unitId = purchaseUnitId(p);
  const unit = unitId ? db.prepare('SELECT * FROM units WHERE id = ? AND company_id = ?').get(unitId, cid) : null;
  const ent = (unit?.entity_id ? db.prepare('SELECT * FROM legal_entities WHERE id = ? AND company_id = ?').get(unit.entity_id, cid) : null)
    || db.prepare('SELECT * FROM legal_entities WHERE company_id = ? AND is_default = 1').get(cid) || null;
  return { unit, ent };
}

export function purchaseOrderHtml(cid, actor, pid) {
  const u = purchaseViewer(actor);
  const p = purchaseDetail(cid, actor, pid);
  if (!p.po_number) throw fail('SEM_PEDIDO', 'O pedido de compra ainda não foi emitido (aprove e emita antes de imprimir)', 409);
  const { unit, ent } = buyerEntity(cid, p);
  const sup = p.supplier_id ? db.prepare('SELECT * FROM suppliers WHERE id = ? AND company_id = ?').get(p.supplier_id, cid) : null;
  const q = p.quotes.find((x) => x.chosen) || null;
  const loc = p.location_id ? db.prepare('SELECT l.name, un.endereco, un.cidade, un.uf FROM stock_locations l LEFT JOIN units un ON un.id = l.unit_id WHERE l.id = ?').get(p.location_id) : null;
  audit(cid, who(u), 'compras.pedido_impresso', 'purchase', p.id, { po_number: p.po_number });
  const body = `<h1>Pedido de compra ${esc(p.po_code)}</h1>
<p>Requisição ${esc(p.code)} · emitido em ${esc(brDate(p.po_date))}${p.expected_date ? ` · entrega prevista ${esc(brDate(p.expected_date))}` : ''}</p>
<div class="grid">
<div><b>Comprador</b><br>${ent ? `${esc(ent.razao)}${ent.fantasia ? ` (${esc(ent.fantasia)})` : ''}<br>CNPJ ${esc(fmtDoc(ent.cnpj))}${ent.ie ? ` · IE ${esc(ent.ie)}` : ''}<br>${esc([ent.endereco, ent.cidade, ent.uf].filter(Boolean).join(' · '))}${ent.telefone ? `<br>${esc(ent.telefone)}` : ''}${ent.email ? ` · ${esc(ent.email)}` : ''}` : 'Empresa do grupo não cadastrada (Ajustes › Empresas e unidades)'}${unit ? `<br>Unidade: ${esc(unit.name)}` : ''}</div>
<div><b>Fornecedor</b><br>${esc(p.supplier_name || '—')}${p.supplier_doc ? `<br>CNPJ/CPF ${esc(fmtDoc(p.supplier_doc))}` : ''}${sup ? `${sup.address ? `<br>${esc(sup.address)}` : ''}${sup.contact_name ? `<br>Contato: ${esc(sup.contact_name)}` : ''}${sup.phone ? ` · ${esc(fmtTel(sup.phone))}` : ''}${sup.email ? ` · ${esc(sup.email)}` : ''}` : ''}</div>
</div>
<h2>Itens</h2>
<table><tr><th>#</th><th>Descrição</th><th class="n">Qtd</th><th>Un.</th><th class="n">Valor unit.</th><th class="n">Total</th></tr>
${p.items.map((it, i) => `<tr><td>${i + 1}</td><td>${esc(it.description)}</td><td class="n">${esc(qtyBr(it.qty))}</td><td>${esc(it.unit)}</td><td class="n">${esc(brl(it.unit_cents))}</td><td class="n">${esc(brl(it.total_cents))}</td></tr>`).join('')}
<tr><th colspan="5" class="n">Total do pedido</th><th class="n">${esc(brl(p.total_cents))}</th></tr></table>
<h2>Condições</h2>
<table><tr><th>Pagamento</th><td>${esc(q?.payment_terms || '—')}</td></tr>
<tr><th>Prazo de entrega</th><td>${q?.delivery_days != null ? `${q.delivery_days} dia(s)` : '—'}${p.expected_date ? ` (previsto ${esc(brDate(p.expected_date))})` : ''}</td></tr>
<tr><th>Local de entrega</th><td>${esc(loc ? [loc.name, loc.endereco, loc.cidade, loc.uf].filter(Boolean).join(' · ') : '—')}</td></tr>
<tr><th>Nota fiscal</th><td>Emitir em nome do comprador acima, citando o número ${esc(p.po_code)}.</td></tr></table>
${p.notes ? `<p><b>Observações:</b> ${esc(p.notes)}</p>` : ''}
<p>Aprovado por ${esc(p.approved_by_name || '—')}${p.approved_at ? ` em ${esc(new Date(p.approved_at * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', dateStyle: 'short', timeStyle: 'short' }))}` : ''} · valor aprovado ${esc(brl(p.approved_total_cents))}.</p>
<div class="sig"><div>${esc(userName(p.po_issued_by) || '')}<br><small>Comprador</small></div><div><br><small>Fornecedor (de acordo)</small></div></div>
<p style="margin-top:16px;color:#555">Emitido em ${esc(stamp())}.</p>`;
  return { mime: 'text/html; charset=utf-8', name: `pedido-${p.po_code}.html`, body: page(`Pedido ${p.po_code}`, body, ehMarcaSal(cid, ent?.razao, ent?.fantasia) || marcaOuLogo(cid, [ent?.razao, ent?.fantasia])) };
}

/** Folha de contagem para levar ao almoxarifado (sem o saldo do sistema quando é às cegas). */
export function countSheetHtml(cid, actor, id) {
  const c = countDetail(cid, actor, id);
  const showSys = !c.blind && c.lines.every((l) => l.system != null);
  const body = `<h1>Folha de contagem — ${esc(c.code)}</h1>
<p>Local: ${esc(c.location_name)}${c.category_label ? ` · categoria ${esc(c.category_label)}` : ''}${c.blind ? ' · contagem às cegas' : ''} · aberto em ${esc(new Date(c.created_at * 1000).toLocaleDateString('pt-BR', { timeZone: 'America/Cuiaba' }))}</p>
<table><tr><th>Código</th><th>Descrição</th><th>Un.</th>${showSys ? '<th class="n">Sistema</th>' : ''}<th style="width:110px">Contado</th><th style="width:200px">Observação</th></tr>
${c.lines.map((l) => `<tr><td>${esc(l.code)}</td><td>${esc(l.description)}</td><td>${esc(l.unit)}</td>${showSys ? `<td class="n">${esc(qtyBr(l.system))}</td>` : ''}<td></td><td></td></tr>`).join('')}
${Array.from({ length: 5 }, () => `<tr><td>&nbsp;</td><td></td><td></td>${showSys ? '<td></td>' : ''}<td></td><td></td></tr>`).join('')}</table>
<div class="sig"><div><br><small>Quem contou</small></div><div><br><small>Conferente</small></div></div>`;
  return { mime: 'text/html; charset=utf-8', name: `contagem-${c.code}.html`, body: page(`Contagem ${c.code}`, body) };
}

export const meta = () => ({ count_status: COUNT_STATUS, div_kinds: DIV_KINDS, div_resolutions: DIV_RESOLUTIONS, status: STATUS });

// ========================================================================== API (/api/compras, equipe logada)
export function suprimentosRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Suprimentos:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const doc = (fn) => (req, res) => {
    try {
      const d = fn(req);
      res.set({ 'Content-Type': d.mime, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; script-src-attr 'none'; img-src data:", 'X-Content-Type-Options': 'nosniff' });
      res.send(d.body);
    } catch (err) { res.status(err.status || 400).json({ error: err.message, code: err.code || null }); }
  };
  const b = (req) => req.body || {};
  r.get('/suprimentos/meta', auth, wrap(() => meta()));
  // inventário
  r.get('/inventarios', auth, wrap((req) => comLista(listCounts(cid(req), actor(req), { status: String(req.query.status || '') }))));
  r.post('/inventarios', auth, wrap((req) => createCount(cid(req), actor(req), b(req))));
  r.get('/inventarios/:id', auth, wrap((req) => countDetail(cid(req), actor(req), req.params.id)));
  r.get('/inventarios/:id/folha', auth, doc((req) => countSheetHtml(cid(req), actor(req), req.params.id)));
  r.post('/inventarios/:id/itens', auth, wrap((req) => addCountItem(cid(req), actor(req), req.params.id, b(req))));
  r.put('/inventarios/:id/contagem', auth, wrap((req) => saveCounts(cid(req), actor(req), req.params.id, b(req))));
  r.post('/inventarios/:id/enviar', auth, wrap((req) => submitCount(cid(req), actor(req), req.params.id)));
  r.post('/inventarios/:id/aprovar', auth, wrap((req) => approveCount(cid(req), actor(req), req.params.id, b(req))));
  r.post('/inventarios/:id/reprovar', auth, wrap((req) => rejectCount(cid(req), actor(req), req.params.id, b(req))));
  r.post('/inventarios/:id/cancelar', auth, wrap((req) => cancelCount(cid(req), actor(req), req.params.id, b(req))));
  // divergências
  r.get('/divergencias', auth, wrap((req) => listDivergences(cid(req), actor(req), { status: String(req.query.status ?? 'aberta') })));
  r.get('/pedidos/:id/divergencias', auth, wrap((req) => divergencesOf(cid(req), actor(req), req.params.id)));
  r.post('/pedidos/:id/divergencias', auth, wrap((req) => addDivergence(cid(req), actor(req), req.params.id, b(req))));
  r.post('/divergencias/:id/resolver', auth, wrap((req) => resolveDivergence(cid(req), actor(req), req.params.id, b(req))));
  // reposição
  r.get('/reposicao', auth, wrap((req) => replenishment(cid(req), actor(req), { dias: req.query.dias, cobertura: req.query.cobertura })));
  r.post('/reposicao/requisicao', auth, wrap((req) => requestFromSuggestion(cid(req), actor(req), b(req))));
  // mapa comparativo e pedido imprimível
  r.get('/pedidos/:id/mapa', auth, wrap((req) => comparativeMap(cid(req), actor(req), req.params.id)));
  r.get('/pedidos/:id/mapa.html', auth, doc((req) => mapHtml(cid(req), actor(req), req.params.id)));
  r.get('/pedidos/:id/impressao', auth, doc((req) => purchaseOrderHtml(cid(req), actor(req), req.params.id)));
  return r;
}
