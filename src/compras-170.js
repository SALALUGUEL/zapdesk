// ---------------------------------------------------------------------------
// FRENTE 170 — COMPRAS e NOTA FISCAL DE ENTRADA com os campos do LOCAVIA (manuais "02 - Ordem de Compra",
// "03 - Requisição de Compra" e "14 - Nota Fiscal de Entrada"), estendendo src/compras.js (requisição → cotação →
// aprovação → pedido → recebimento continuam lá).
//  REQUISIÇÃO/OC: tipo de compra, grupo de despesa e categoria de cobrança por item; cotação com contato, telefone,
//    formas de pagamento, valor à vista, valor a prazo, frete (valor e modalidade); OC com tipo de documento e formas
//    de pagamento (parcelas) → CONTAS A PAGAR EM RASCUNHO (aprovação humana no Financeiro); replicar; imprimir.
//  NF DE ENTRADA: empresa (CNPJ do grupo), datas de entrada/emissão/escrituração/vencimento, nº, série, fornecedor,
//    tipo/modelo/espécie de documento, valor do documento, total de impostos, desconto, acréscimo, chave de acesso
//    (44 dígitos com DV conferido), tipo produto/serviço, modalidade de frete, ratear desconto nos itens, cancelamento
//    (por quem, quando, motivo). Itens avulsos ou da ordem de compra (nº OC, nº OS), quantidade, valor, desconto, CFOP,
//    natureza da operação (tabela da empresa) e impostos POR ITEM (ICMS, IPI, PIS, COFINS, CSLL, IR, ISS — incidência ou
//    retenção, base, alíquota, valor) somados no cabeçalho. Formas de pagamento → contas a pagar EM RASCUNHO; estorno.
//    IMPORTAÇÃO DO XML DA NF-e: leitura local (sem serviço externo, sem entidades XML), cria a NF "em conferência".
//  O sistema NÃO calcula imposto, não escritura (SPED) e não valida CFOP × operação: os valores vêm do documento e a
//  regra fiscal é do contador (pendências P-170-01/02). O CFOP só é conferido no formato (4 dígitos); a tabela oficial não foi consultada (portal fora do ar, P-170-02).
// Permissões: compras.* (já existentes) e compras.nf_entrada (HUMAN_ONLY). Documentação: docs/PATRIMONIO-FROTA-170.md
// ---------------------------------------------------------------------------
import { db } from './db.js';
import { comTeto, levarTeto, comLista, tetoDe } from './core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { migration, hasColumn } from './core/migrate.js';
import { audit } from './core/tenancy.js';
import { can, requirePerm, PermissionError } from './core/permissions.js';
import { docOf } from './financeiro.js';
import * as C from './compras.js';
import './ligacoes.js'; // purchases.work_order_id / vehicle_id
import * as B from './frota/p170-base.js';
import { contemSemAcento } from './core/sem-acento.js'; // 220 (P-219d): procura sem acento (função crm_norm)

const { fail, txt, longTxt, flag, now, uid, who, cents, date, enumOf, brl, esc, brDate, milli, ratePpm } = B;

export const PURCHASE_TYPES = { estoque: 'Reposição de estoque', manutencao: 'Manutenção de frota', imobilizado: 'Imobilizado / ativo', consumo: 'Uso e consumo', servico: 'Serviço', outro: 'Outro' };
export const FREIGHT = { cif: 'CIF (por conta do fornecedor)', fob: 'FOB (por conta do comprador)', terceiros: 'Por conta de terceiros', sem_frete: 'Sem frete' };
export const NF_STATUS = { conferencia: 'Em conferência (importada)', lancada: 'Lançada', cancelada: 'Cancelada' };
export const PRODUCT_TYPES = { produto: 'Produto', servico: 'Serviço', produto_servico: 'Produto/Serviço' };
export const NF_MODELS = { '55': 'NF-e (55)', '65': 'NFC-e (65)', '01': 'Nota fiscal modelo 1/1A', nfse: 'NFS-e (serviço)', recibo: 'Recibo', outro: 'Outro' };
export const TAXES = { icms: 'ICMS', ipi: 'IPI', pis: 'PIS', cofins: 'COFINS', csll: 'CSLL', ir: 'IR', iss: 'ISS' };
export const TAX_MODES = { incidencia: 'Incidência', retencao: 'Retenção' };

migration('170_compras', (d) => {
  const add = (t, c, type) => { if (!hasColumn(t, c)) d.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${type}`); };
  for (const [c, t] of [['purchase_type', 'TEXT'], ['doc_type_id', 'INTEGER'], ['replicated_from', 'INTEGER']]) add('purchases', c, t);
  for (const [c, t] of [['expense_group_id', 'INTEGER'], ['charge_category', 'TEXT'], ['catalog_id', 'INTEGER']]) add('purchase_items', c, t);
  for (const [c, t] of [['contact', 'TEXT'], ['phone', 'TEXT'], ['payment_methods', 'TEXT'], ['cash_cents', 'INTEGER'], ['term_cents', 'INTEGER'], ['freight_cents', 'INTEGER'], ['freight_mode', 'TEXT']]) add('purchase_quotes', c, t);
  const taxCols = Object.keys(TAXES).map((t) => `${t}_base_cents INTEGER NOT NULL DEFAULT 0, ${t}_value_cents INTEGER NOT NULL DEFAULT 0, ${t}_withheld_cents INTEGER NOT NULL DEFAULT 0`).join(',\n    ');
  d.exec(`CREATE TABLE IF NOT EXISTS p170_po_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, purchase_id INTEGER NOT NULL REFERENCES purchases(id), method TEXT NOT NULL, value_cents INTEGER NOT NULL,
    installments INTEGER NOT NULL DEFAULT 1, first_due TEXT NOT NULL, interval_days INTEGER, weekend TEXT NOT NULL DEFAULT 'manter', notes TEXT, removed_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS p170_op_natures (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, name TEXT NOT NULL, cfop TEXT, active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_p170_natures ON p170_op_natures(company_id, name);
  CREATE TABLE IF NOT EXISTS p170_nf_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'lancada', entity_id INTEGER,
    entry_date TEXT NOT NULL, issue_date TEXT NOT NULL, bookkeeping_date TEXT NOT NULL, due_date TEXT,
    number TEXT NOT NULL, series TEXT NOT NULL, supplier_doc TEXT NOT NULL, supplier_name TEXT NOT NULL, supplier_id INTEGER,
    doc_type_id INTEGER, model TEXT, species TEXT, nature_text TEXT,
    doc_cents INTEGER NOT NULL, taxes_cents INTEGER NOT NULL DEFAULT 0, discount_cents INTEGER NOT NULL DEFAULT 0, addition_cents INTEGER NOT NULL DEFAULT 0,
    freight_value_cents INTEGER NOT NULL DEFAULT 0, items_cents INTEGER NOT NULL DEFAULT 0,
    access_key TEXT, product_type TEXT NOT NULL DEFAULT 'produto', freight_mode TEXT, split_discount INTEGER NOT NULL DEFAULT 0,
    ${taxCols},
    purchase_id INTEGER, work_order_id INTEGER, xml_file_id INTEGER, notes TEXT, warnings TEXT,
    canceled_by INTEGER, canceled_at INTEGER, cancel_reason TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_p170_nf ON p170_nf_entries(company_id, status, entry_date);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_p170_nf_key ON p170_nf_entries(company_id, access_key) WHERE access_key IS NOT NULL AND status <> 'cancelada';
  CREATE TABLE IF NOT EXISTS p170_nf_entry_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT, nf_id INTEGER NOT NULL REFERENCES p170_nf_entries(id), position INTEGER NOT NULL DEFAULT 0,
    kind TEXT NOT NULL DEFAULT 'produto', stock_item_id INTEGER, catalog_id INTEGER, code TEXT, description TEXT NOT NULL, ncm TEXT, cfop TEXT, nature_id INTEGER, unit TEXT,
    qty_milli INTEGER NOT NULL, unit_cents INTEGER NOT NULL, discount_cents INTEGER NOT NULL DEFAULT 0, total_cents INTEGER NOT NULL,
    purchase_id INTEGER, purchase_item_id INTEGER, work_order_id INTEGER, expense_group_id INTEGER, removed_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_p170_nf_items ON p170_nf_entry_items(nf_id);
  CREATE TABLE IF NOT EXISTS p170_nf_item_taxes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL REFERENCES p170_nf_entry_items(id), tax TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'incidencia',
    base_cents INTEGER NOT NULL DEFAULT 0, rate_ppm INTEGER, value_cents INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_p170_nf_taxes ON p170_nf_item_taxes(item_id);
  CREATE TABLE IF NOT EXISTS p170_nf_entry_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, nf_id INTEGER NOT NULL REFERENCES p170_nf_entries(id), method TEXT NOT NULL, value_cents INTEGER NOT NULL,
    installments INTEGER NOT NULL DEFAULT 1, first_due TEXT NOT NULL, interval_days INTEGER, weekend TEXT NOT NULL DEFAULT 'manter', notes TEXT, removed_at INTEGER
  );`);
});

const human = (a) => { if (a?.type !== 'user' || !a.user?.id) throw new PermissionError('Somente funcionários mexem em compras e notas fiscais (o Lion apenas consulta)'); return a.user; };
const buyer = (a) => { human(a); requirePerm(a, 'compras.gerenciar', 'Sem permissão: cotar e emitir pedidos de compra'); };
const nfWriter = (a) => { human(a); requirePerm(a, 'compras.nf_entrada', 'Sem permissão: lançar nota fiscal de entrada'); };
const nfViewer = (a) => { human(a); if (!['compras.nf_entrada', 'compras.gerenciar', 'financeiro.ver'].some((p) => can(a, p))) throw new PermissionError('Sem permissão: ver notas fiscais de entrada'); };
const logP = (pid, actor, body) => db.prepare('INSERT INTO purchase_events (purchase_id, user_id, body, at) VALUES (?, ?, ?, ?)').run(pid, uid(actor), body, now());
const has = (b, k) => Object.prototype.hasOwnProperty.call(b, k);

function paymentRows(list, label = 'Forma') {
  return (Array.isArray(list) ? list : []).slice(0, 20).map((p, i) => {
    const method = enumOf(B.METHODS, p.method, `${label} ${i + 1}`, null); if (!method) throw fail('SEM_FORMA', `${label} ${i + 1}: escolha a forma de pagamento`);
    const value = cents(p.value, `${label} ${i + 1}: valor`, { allowZero: false }); if (value == null) throw fail('VALOR_INVALIDO', `${label} ${i + 1}: informe o valor`);
    const n = Math.round(Number(p.installments || 1)); if (!(n >= 1 && n <= 120)) throw fail('PARCELAS_INVALIDAS', `${label} ${i + 1}: parcelas de 1 a 120`);
    return { method, value, n, first: date(p.first_due, `${label} ${i + 1}: 1º vencimento`, { required: true }), interval: Number(p.interval_days) > 0 ? Math.min(365, Math.round(Number(p.interval_days))) : null, weekend: enumOf(B.WEEKEND, p.weekend, 'Fim de semana', 'manter'), notes: txt(p.notes, 300) };
  });
}
const draftList = (pays, base) => {
  const out = []; let seq = 0;
  for (const p of pays) for (const x of B.installments({ total: p.value_cents, n: p.installments, first_due: p.first_due, interval_days: p.interval_days, weekend: p.weekend })) {
    seq += 1; out.push({ ...base, seq, label: `${base.label}/${seq}`, amount_cents: x.amount_cents, due_date: x.due_date, method: p.method });
  }
  return out;
};

// =========================================================================== requisição / OC (campos LOCAVIA)
export function purchaseExtra(cid, actor, id) {
  const p = C.purchaseDetail(cid, actor, id); // confere permissão e escopo
  const row = db.prepare('SELECT purchase_type, doc_type_id, replicated_from, work_order_id, vehicle_id FROM purchases WHERE id = ?').get(p.id);
  const items = db.prepare(`SELECT i.id, i.description, i.expense_group_id, i.charge_category, i.catalog_id, g.name AS expense_group_name FROM purchase_items i LEFT JOIN p170_expense_groups g ON g.id = i.expense_group_id
    WHERE i.purchase_id = ? AND i.removed_at IS NULL ORDER BY i.position, i.id`).all(p.id);
  const quotes = db.prepare('SELECT id, supplier_name, contact, phone, payment_methods, cash_cents, term_cents, freight_cents, freight_mode FROM purchase_quotes WHERE purchase_id = ? AND removed_at IS NULL ORDER BY id').all(p.id);
  return {
    id: p.id, code: p.code, po_code: p.po_code, status: p.status, ...row, purchase_type_label: PURCHASE_TYPES[row.purchase_type] || null, doc_type_name: B.auxName('p170_doc_types', cid, row.doc_type_id),
    items, quotes, payments: db.prepare('SELECT * FROM p170_po_payments WHERE purchase_id = ? AND removed_at IS NULL ORDER BY id').all(p.id),
    drafts: B.draftsOf(cid, 'ordem_compra', p.id), files: B.filesOf(cid, 'ordem_compra', p.id),
  };
}
/** Tipo de compra, tipo de documento e, por item (na ordem), grupo de despesa / categoria de cobrança / serviço do catálogo. */
export function updatePurchaseExtra(cid, actor, id, b = {}) {
  const p = C.purchaseDetail(cid, actor, id);
  if (!p.can_edit && !can(actor, 'compras.gerenciar')) throw new PermissionError('Sem permissão para alterar esta requisição');
  if (['cancelada', 'recebida', 'encerrada'].includes(p.status)) throw fail('SITUACAO_INVALIDA', 'Requisição encerrada', 409);
  const v = {};
  if (has(b, 'purchase_type')) v.purchase_type = enumOf(PURCHASE_TYPES, b.purchase_type, 'Tipo de compra', null);
  if (has(b, 'doc_type_id')) v.doc_type_id = B.auxId('p170_doc_types', cid, b.doc_type_id, 'Tipo de documento');
  const ids = db.prepare('SELECT id FROM purchase_items WHERE purchase_id = ? AND removed_at IS NULL ORDER BY position, id').pluck().all(p.id);
  const items = Array.isArray(b.items) ? b.items.map((it, i) => ({
    id: Number(it.id) || ids[i],
    expense_group_id: B.auxId('p170_expense_groups', cid, it.expense_group_id, `Item ${i + 1}: grupo de despesa`),
    charge_category: txt(it.charge_category, 60),
    catalog_id: B.auxId('p170_services', cid, it.catalog_id, `Item ${i + 1}: serviço`),
  })) : [];
  db.transaction(() => {
    if (Object.keys(v).length) db.prepare(`UPDATE purchases SET ${Object.keys(v).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(v), now(), p.id);
    for (const it of items) {
      if (!ids.includes(it.id)) throw fail('ITEM_INVALIDO', 'Item não pertence à requisição');
      db.prepare('UPDATE purchase_items SET expense_group_id = ?, charge_category = ?, catalog_id = ? WHERE id = ?').run(it.expense_group_id, it.charge_category, it.catalog_id, it.id);
    }
  })();
  logP(p.id, actor, `Dados complementares (tipo de compra, documento, grupos de despesa) atualizados`);
  audit(cid, who(actor), 'compras.dados_locavia', 'purchase', p.id, { ...v, itens: items.length });
  return purchaseExtra(cid, actor, p.id);
}
/** Dados da cotação que o LOCAVIA pede além do preço. */
export function updateQuoteExtra(cid, actor, id, qid, b = {}) {
  buyer(actor);
  const p = C.purchaseDetail(cid, actor, id);
  const q = db.prepare('SELECT id FROM purchase_quotes WHERE id = ? AND purchase_id = ? AND removed_at IS NULL').get(Number(qid), p.id);
  if (!q) throw fail('NAO_ENCONTRADO', 'Cotação não encontrada', 404);
  const v = {
    contact: txt(b.contact, 120), phone: txt(b.phone, 30), payment_methods: txt(b.payment_methods, 200),
    cash_cents: cents(b.cash_value, 'Valor à vista'), term_cents: cents(b.term_value, 'Valor a prazo'), freight_cents: cents(b.freight_value, 'Valor do frete'),
    freight_mode: enumOf(FREIGHT, b.freight_mode, 'Frete', null),
  };
  db.prepare(`UPDATE purchase_quotes SET ${Object.keys(v).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(v), q.id);
  logP(p.id, actor, `Cotação #${q.id}: contato, condições e frete atualizados`);
  audit(cid, who(actor), 'compras.cotacao_dados', 'purchase', p.id, { quote_id: q.id });
  return purchaseExtra(cid, actor, p.id);
}
export function setPoPayments(cid, actor, id, b = {}) {
  buyer(actor);
  const p = C.purchaseDetail(cid, actor, id);
  if (!['aprovada', 'pedido', 'parcial', 'recebida'].includes(p.status)) throw fail('SITUACAO_INVALIDA', 'Formas de pagamento da OC só depois da aprovação', 409);
  if (B.liveDrafts(cid, 'ordem_compra', p.id).length) throw fail('JA_GERADO', 'Pagamentos já gerados: estorne antes de mudar', 409);
  const rows = paymentRows(b.payments);
  const t = now();
  db.transaction(() => {
    db.prepare('UPDATE p170_po_payments SET removed_at = ? WHERE purchase_id = ? AND removed_at IS NULL').run(t, p.id);
    for (const r of rows) db.prepare('INSERT INTO p170_po_payments (purchase_id, method, value_cents, installments, first_due, interval_days, weekend, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(p.id, r.method, r.value, r.n, r.first, r.interval, r.weekend, r.notes);
  })();
  audit(cid, who(actor), 'compras.oc_pagamentos', 'purchase', p.id, { formas: rows.length });
  return purchaseExtra(cid, actor, p.id);
}
/** Gerar Pagamento da OC: contas a pagar EM RASCUNHO (o Financeiro aprova). Recusa se o recebimento já lançou conta. */
export function generatePoPayables(cid, actor, id) {
  buyer(actor);
  const p = C.purchaseDetail(cid, actor, id);
  if (!['pedido', 'parcial', 'recebida'].includes(p.status)) throw fail('SITUACAO_INVALIDA', 'Gere os pagamentos depois de emitir o pedido de compra', 409);
  if (B.liveDrafts(cid, 'ordem_compra', p.id).length) throw fail('JA_GERADO', 'Pagamentos já gerados', 409);
  if (p.receipts.some((r) => r.fin_entry_id && r.fin_status !== 'cancelado')) throw fail('JA_LANCADO', 'O recebimento desta compra já lançou conta a pagar no Financeiro', 409);
  if (db.prepare("SELECT 1 FROM p170_nf_entries WHERE purchase_id = ? AND company_id = ? AND status = 'lancada'").get(p.id, cid) && db.prepare("SELECT 1 FROM p170_fin_drafts d JOIN p170_nf_entries n ON n.id = d.origin_id WHERE d.origin = 'nf_entrada' AND n.purchase_id = ? AND d.status <> 'descartado'").get(p.id)) throw fail('JA_GERADO_NF', 'A NF de entrada desta compra já gerou os pagamentos', 409);
  if (!p.supplier_doc) throw fail('SEM_FORNECEDOR', 'O pedido não tem CNPJ/CPF do fornecedor');
  const pays = db.prepare('SELECT * FROM p170_po_payments WHERE purchase_id = ? AND removed_at IS NULL ORDER BY id').all(p.id);
  const list = pays.length ? pays : [{ method: 'a_definir', value_cents: p.total_cents, installments: 1, first_due: p.expected_date || B.today(), interval_days: null, weekend: 'manter' }];
  const sum = list.reduce((a, x) => a + x.value_cents, 0);
  if (sum !== p.total_cents) throw fail('FORMAS_DIFEREM', `As formas de pagamento somam ${brl(sum)} e o pedido é ${brl(p.total_cents)}`);
  B.createDrafts(cid, actor, 'ordem_compra', p.id, draftList(list, { label: p.po_code || p.code, audience: 'fornecedor', doc: p.supplier_doc, name: p.supplier_name, description: `Pedido de compra ${p.po_code || p.code} — ${p.title}`.slice(0, 200) }));
  logP(p.id, actor, '💳 Pagamentos gerados em rascunho (aguardam aprovação no Financeiro)');
  return purchaseExtra(cid, actor, p.id);
}
export function reversePoPayables(cid, actor, id, b = {}) {
  buyer(actor);
  const p = C.purchaseDetail(cid, actor, id);
  const reason = txt(b.reason, 300); if (!reason) throw fail('SEM_MOTIVO', 'Informe o motivo do estorno');
  const r = B.discardOrigin(cid, actor, 'ordem_compra', p.id, `Estorno: ${reason}`);
  logP(p.id, actor, `Estorno dos pagamentos: ${reason} (${r.discarded} rascunho(s) descartado(s))`);
  return purchaseExtra(cid, actor, p.id);
}
/** Replicar: nova requisição com os mesmos itens (valores estimados) e dados complementares. */
export function replicatePurchase(cid, actor, id) {
  const p = C.purchaseDetail(cid, actor, id);
  const ex = purchaseExtra(cid, actor, p.id);
  const nw = C.createPurchase(cid, actor, { title: `Cópia de ${p.code}: ${p.title}`.slice(0, 200), needed_by: '', location_id: p.location_id || '', notes: p.notes || '',
    items: p.items.map((i) => ({ item_id: i.item_id || '', description: i.item_id ? '' : i.description, qty: i.qty, unit: i.unit_cents / 100, unit_measure: i.unit })) });
  db.transaction(() => {
    db.prepare('UPDATE purchases SET purchase_type = ?, doc_type_id = ?, replicated_from = ? WHERE id = ?').run(ex.purchase_type, ex.doc_type_id, p.id, nw.id);
    const ids = db.prepare('SELECT id FROM purchase_items WHERE purchase_id = ? AND removed_at IS NULL ORDER BY position, id').pluck().all(nw.id);
    ex.items.forEach((it, i) => { if (ids[i]) db.prepare('UPDATE purchase_items SET expense_group_id = ?, charge_category = ?, catalog_id = ? WHERE id = ?').run(it.expense_group_id, it.charge_category, it.catalog_id, ids[i]); });
  })();
  audit(cid, who(actor), 'compras.replicada', 'purchase', nw.id, { origem: p.id });
  return purchaseExtra(cid, actor, nw.id);
}
export function purchaseHtml(cid, actor, id) {
  const p = C.purchaseDetail(cid, actor, id); const ex = purchaseExtra(cid, actor, p.id);
  const rows = p.items.map((i, k) => `<tr><td>${k + 1}</td><td>${esc(i.description)}</td><td>${esc(ex.items[k]?.expense_group_name || '')}</td><td>${esc(ex.items[k]?.charge_category || '')}</td><td style="text-align:right">${esc(String(i.qty).replace('.', ','))} ${esc(i.unit)}</td><td style="text-align:right">${esc(brl(i.unit_cents))}</td><td style="text-align:right">${esc(brl(i.total_cents))}</td></tr>`).join('');
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(p.po_code || p.code)}</title>
<style>body{font-family:system-ui,sans-serif;margin:24px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:5px;font-size:12px}h1{font-size:18px}</style></head><body>
<h1>${p.po_code ? `Ordem de compra ${esc(p.po_code)}` : `Requisição de compra ${esc(p.code)}`}</h1>
<p><b>Descrição:</b> ${esc(p.title)}<br><b>Situação:</b> ${esc(p.status_label)} · <b>Tipo de compra:</b> ${esc(ex.purchase_type_label || '—')} · <b>Fornecedor:</b> ${esc(p.supplier_name || '—')} ${esc(p.supplier_doc || '')}<br>
<b>Preciso até:</b> ${esc(brDate(p.needed_by))} · <b>Entrega prevista:</b> ${esc(brDate(p.expected_date))}</p>
<table><tr><th>#</th><th>Item</th><th>Grupo de despesa</th><th>Categoria de cobrança</th><th>Qtde</th><th>Unitário</th><th>Total</th></tr>${rows}</table>
<p><b>Total:</b> ${esc(brl(p.total_cents))}</p>${p.notes ? `<p><b>Observações:</b> ${esc(p.notes)}</p>` : ''}
<p style="margin-top:40px">______________________________<br>Solicitante</p><p style="margin-top:28px">______________________________<br>Aprovação</p></body></html>`;
}

// =========================================================================== natureza da operação
export function listNatures(cid) { return db.prepare('SELECT * FROM p170_op_natures WHERE company_id = ? ORDER BY active DESC, name').all(cid); }
export function saveNature(cid, actor, id, b = {}) {
  nfWriter(actor);
  const name = txt(b.name, 160); if (!name) throw fail('SEM_DESCRICAO', 'Informe a descrição da natureza da operação');
  const v = { name, cfop: b.cfop ? B.cfop(b.cfop) : null, active: b.active === undefined ? 1 : flag(b.active) };
  const t = now();
  try {
    if (id) { const r = db.prepare('UPDATE p170_op_natures SET name = ?, cfop = ?, active = ?, updated_at = ? WHERE id = ? AND company_id = ?').run(v.name, v.cfop, v.active, t, Number(id), cid); if (!r.changes) throw fail('NAO_ENCONTRADO', 'Natureza não encontrada', 404); }
    else id = Number(db.prepare('INSERT INTO p170_op_natures (company_id, name, cfop, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(cid, v.name, v.cfop, v.active, t, t).lastInsertRowid);
  } catch (e) { if (/UNIQUE/.test(e.message)) throw fail('DUPLICADO', 'Já existe essa natureza', 409); throw e; }
  audit(cid, who(actor), 'nf_entrada.natureza', 'p170_op_natures', Number(id), v);
  return db.prepare('SELECT * FROM p170_op_natures WHERE id = ?').get(Number(id));
}

// =========================================================================== NF de entrada
const nfOf = (cid, id) => { const n = db.prepare('SELECT * FROM p170_nf_entries WHERE id = ? AND company_id = ?').get(Number(id), cid); if (!n) throw fail('NAO_ENCONTRADO', 'Nota fiscal não encontrada', 404); return n; };
export function nfDetail(cid, actor, id) {
  nfViewer(actor);
  const n = nfOf(cid, id);
  const items = db.prepare(`SELECT i.*, p.number AS oc_rq_number, p.po_number AS oc_number, w.number AS os_number, na.name AS nature_name FROM p170_nf_entry_items i
    LEFT JOIN purchases p ON p.id = i.purchase_id LEFT JOIN fleet_work_orders w ON w.id = i.work_order_id LEFT JOIN p170_op_natures na ON na.id = i.nature_id
    WHERE i.nf_id = ? AND i.removed_at IS NULL ORDER BY i.position, i.id`).all(n.id)
    .map((i) => ({ ...i, qty: i.qty_milli / 1000, taxes: db.prepare('SELECT * FROM p170_nf_item_taxes WHERE item_id = ? ORDER BY id').all(i.id).map((t) => ({ ...t, rate: B.pct(t.rate_ppm) })) }));
  return {
    ...n, status_label: NF_STATUS[n.status], warnings: n.warnings ? JSON.parse(n.warnings) : [],
    taxes: Object.fromEntries(Object.keys(TAXES).map((t) => [t, { label: TAXES[t], base_cents: n[`${t}_base_cents`], value_cents: n[`${t}_value_cents`], withheld_cents: n[`${t}_withheld_cents`] }])),
    items, payments: db.prepare('SELECT * FROM p170_nf_entry_payments WHERE nf_id = ? AND removed_at IS NULL ORDER BY id').all(n.id),
    drafts: B.draftsOf(cid, 'nf_entrada', n.id), files: B.filesOf(cid, 'nf_entrada', n.id),
    entity: n.entity_id ? db.prepare('SELECT id, razao, cnpj FROM legal_entities WHERE id = ?').get(n.entity_id) : null,
    doc_type_name: B.auxName('p170_doc_types', cid, n.doc_type_id),
    can_edit: can(actor, 'compras.nf_entrada'),
  };
}
/** 221 (P-219a): `teto` = máximo de notas (0 = todas, para o arquivo exportado); a lista leva a contagem (tetoDe). */
export function listNf(cid, actor, { status = '', q = '', from = '', to = '', teto = 1000 } = {}) {
  nfViewer(actor);
  const where = ['company_id = ?']; const args = [cid];
  if (NF_STATUS[status]) { where.push('status = ?'); args.push(status); }
  if (q) { const sa = contemSemAcento(['supplier_name'], String(q).slice(0, 60)); where.push(`(number LIKE ? OR supplier_name LIKE ? OR supplier_doc LIKE ? OR access_key LIKE ? OR ${sa.sql})`); const s = `%${String(q).slice(0, 60)}%`; args.push(s, s, s, s, ...sa.args); } // 220 (P-219d): sem acento
  if (from) { where.push('entry_date >= ?'); args.push(date(from, 'De')); }
  if (to) { where.push('entry_date <= ?'); args.push(date(to, 'Até')); }
  return ((brutas) => levarTeto(brutas, brutas
    .map((n) => ({ ...n, status_label: NF_STATUS[n.status] }))))(comTeto(`SELECT id, status, number, series, supplier_name, supplier_doc, entry_date, issue_date, doc_cents, taxes_cents, access_key, purchase_id FROM p170_nf_entries WHERE ${where.join(' AND ')} ORDER BY entry_date DESC, id DESC`, args, teto));
}
function cleanItems(cid, list, splitDiscount, headerDiscount) {
  if (!Array.isArray(list) || !list.length) throw fail('SEM_ITENS', 'Inclua ao menos um item na nota');
  if (list.length > 300) throw fail('MUITOS_ITENS', 'No máximo 300 itens por nota');
  const rows = list.map((it, i) => {
    const L = `Item ${i + 1}`;
    let pi = null;
    if (it.purchase_item_id) {
      pi = db.prepare('SELECT i.*, p.company_id, p.work_order_id FROM purchase_items i JOIN purchases p ON p.id = i.purchase_id WHERE i.id = ? AND p.company_id = ?').get(Number(it.purchase_item_id), cid);
      if (!pi) throw fail('ITEM_INVALIDO', `${L}: item da ordem de compra não encontrado`);
    }
    const description = txt(it.description, 200) || pi?.description; if (!description) throw fail('ITEM_INVALIDO', `${L}: descreva o produto/serviço`);
    const qty = milli(it.qty, `${L}: quantidade`, pi ? pi.qty_milli - pi.received_milli || pi.qty_milli : 1000);
    const unit = cents(it.unit ?? it.unit_value, `${L}: valor unitário`) ?? pi?.unit_cents ?? 0;
    const discount = cents(it.discount, `${L}: desconto`) ?? 0;
    const gross = Math.round((qty * unit) / 1000);
    if (discount > gross) throw fail('DESCONTO_INVALIDO', `${L}: desconto maior que o valor`);
    const stock = it.stock_item_id ? (db.prepare('SELECT id FROM stock_items WHERE id = ? AND company_id = ?').pluck().get(Number(it.stock_item_id), cid) ?? (() => { throw fail('ITEM_INVALIDO', `${L}: material não encontrado`); })()) : (pi?.item_id ?? null);
    const wo = it.work_order_id ? (db.prepare('SELECT id FROM fleet_work_orders WHERE id = ? AND company_id = ?').pluck().get(Number(it.work_order_id), cid) ?? (() => { throw fail('ITEM_INVALIDO', `${L}: OS não encontrada`); })()) : (pi?.work_order_id ?? null);
    const taxes = (Array.isArray(it.taxes) ? it.taxes : []).slice(0, 14).map((t, k) => {
      const tax = enumOf(TAXES, t.tax, `${L}: imposto ${k + 1}`, null); if (!tax) throw fail('SEM_IMPOSTO', `${L}: escolha o imposto`);
      const value = cents(t.value, `${L}: valor do ${TAXES[tax]}`); const rate = ratePpm(t.rate, `${L}: alíquota do ${TAXES[tax]}`);
      if (value == null) throw fail('SEM_VALOR', `${L}: informe o valor do ${TAXES[tax]}`);
      if (rate == null) throw fail('SEM_ALIQUOTA', `${L}: informe a alíquota do ${TAXES[tax]}`);
      return { tax, mode: enumOf(TAX_MODES, t.mode, `${L}: incidência/retenção`, 'incidencia'), base: cents(t.base, `${L}: base do ${TAXES[tax]}`) ?? 0, rate, value };
    });
    return {
      position: i, kind: enumOf({ produto: 1, servico: 1 }, it.kind, `${L}: tipo`, 'produto'), stock_item_id: stock, catalog_id: B.auxId('p170_services', cid, it.catalog_id, `${L}: serviço`),
      code: txt(it.code, 60), description, ncm: B.onlyDigits(it.ncm).slice(0, 8) || null, cfop: it.cfop ? B.cfop(it.cfop) : null,
      nature_id: B.auxId('p170_op_natures', cid, it.nature_id, `${L}: natureza da operação`), unit: txt(it.unit_measure ?? it.unit_label, 10) || pi?.unit || 'un',
      qty_milli: qty, unit_cents: unit, discount_cents: discount, total_cents: gross - discount,
      purchase_id: pi?.purchase_id ?? null, purchase_item_id: pi?.id ?? null, work_order_id: wo, expense_group_id: B.auxId('p170_expense_groups', cid, it.expense_group_id ?? pi?.expense_group_id, `${L}: grupo de despesa`), taxes,
    };
  });
  // Ratear desconto do cabeçalho nos itens, proporcional ao valor (diferença de centavos no maior item).
  if (splitDiscount && headerDiscount > 0) {
    const base = rows.reduce((a, r) => a + r.total_cents, 0);
    if (base > 0) {
      let left = headerDiscount;
      rows.forEach((r) => { const part = Math.floor((headerDiscount * r.total_cents) / base); r.discount_cents += part; r.total_cents -= part; left -= part; });
      const big = rows.reduce((m, r) => (r.total_cents > m.total_cents ? r : m), rows[0]); big.discount_cents += left; big.total_cents -= left;
    }
  }
  return rows;
}
function cleanHeader(cid, b, cur = {}) {
  const v = {};
  if (has(b, 'entity_id')) v.entity_id = b.entity_id ? (db.prepare('SELECT id FROM legal_entities WHERE id = ? AND company_id = ?').pluck().get(Number(b.entity_id), cid) ?? (() => { throw fail('OPCAO_INVALIDA', 'Empresa: escolha um CNPJ do grupo'); })()) : null;
  for (const [k, label] of [['entry_date', 'Data de entrada'], ['issue_date', 'Data de emissão'], ['bookkeeping_date', 'Data de escrituração'], ['due_date', 'Data de vencimento']]) if (has(b, k)) v[k] = date(b[k], label);
  if (has(b, 'number')) v.number = B.onlyDigits(b.number).replace(/^0+(?=\d)/, '').slice(0, 9) || txt(b.number, 20);
  if (has(b, 'series')) v.series = txt(b.series, 5);
  if (has(b, 'supplier_doc')) { v.supplier_doc = docOf(b.supplier_doc); if (!v.supplier_doc) throw fail('DOC_INVALIDO', 'CNPJ/CPF do fornecedor inválido'); }
  if (has(b, 'supplier_name')) v.supplier_name = txt(b.supplier_name, 160);
  if (has(b, 'doc_type_id')) v.doc_type_id = B.auxId('p170_doc_types', cid, b.doc_type_id, 'Tipo de documento');
  if (has(b, 'model')) v.model = enumOf(NF_MODELS, b.model, 'Modelo do documento', null);
  if (has(b, 'species')) v.species = txt(b.species, 40);
  if (has(b, 'nature_text')) v.nature_text = txt(b.nature_text, 160);
  if (has(b, 'doc_value')) v.doc_cents = cents(b.doc_value, 'Valor do documento');
  if (has(b, 'discount_value')) v.discount_cents = cents(b.discount_value, 'Valor do desconto') ?? 0;
  if (has(b, 'addition_value')) v.addition_cents = cents(b.addition_value, 'Valor do acréscimo') ?? 0;
  if (has(b, 'freight_value')) v.freight_value_cents = cents(b.freight_value, 'Valor do frete') ?? 0;
  if (has(b, 'access_key')) v.access_key = B.parseNfeKey(b.access_key)?.chave ?? null;
  if (has(b, 'product_type')) v.product_type = enumOf(PRODUCT_TYPES, b.product_type, 'Tipo', 'produto');
  if (has(b, 'freight_mode')) v.freight_mode = enumOf(FREIGHT, b.freight_mode, 'Modalidade de frete', null);
  if (has(b, 'split_discount')) v.split_discount = flag(b.split_discount);
  if (has(b, 'purchase_id')) v.purchase_id = b.purchase_id ? (db.prepare('SELECT id FROM purchases WHERE id = ? AND company_id = ?').pluck().get(Number(b.purchase_id), cid) ?? (() => { throw fail('OPCAO_INVALIDA', 'Ordem de compra não encontrada'); })()) : null;
  if (has(b, 'work_order_id')) v.work_order_id = b.work_order_id ? (db.prepare('SELECT id FROM fleet_work_orders WHERE id = ? AND company_id = ?').pluck().get(Number(b.work_order_id), cid) ?? (() => { throw fail('OPCAO_INVALIDA', 'OS não encontrada'); })()) : null;
  if (has(b, 'notes')) v.notes = longTxt(b.notes, 4000);
  const m = { ...cur, ...v };
  for (const [k, label] of [['entry_date', 'a data de entrada'], ['issue_date', 'a data de emissão'], ['bookkeeping_date', 'a data de escrituração'], ['number', 'o número'], ['series', 'a série'], ['supplier_doc', 'o CNPJ/CPF do fornecedor'], ['supplier_name', 'o fornecedor']]) if (!m[k]) throw fail('CAMPO_OBRIGATORIO', `Informe ${label}`);
  if (m.doc_cents == null) throw fail('CAMPO_OBRIGATORIO', 'Informe o valor do documento');
  if (m.issue_date > m.entry_date) throw fail('DATA_INVALIDA', 'A emissão é depois da entrada');
  return v;
}
function keyWarnings(n) {
  const w = [];
  if (!n.access_key) return w;
  const k = B.parseNfeKey(n.access_key);
  if (k.emitente !== String(n.supplier_doc).padStart(14, '0')) w.push('O CNPJ/CPF do emitente na chave de acesso é diferente do fornecedor');
  if (String(Number(k.numero)) !== String(Number(n.number))) w.push('O número na chave de acesso é diferente do número da nota');
  if (n.series && String(Number(k.serie)) !== String(Number(n.series))) w.push('A série na chave de acesso é diferente da série da nota');
  if (n.model && /^\d{2}$/.test(n.model) && k.modelo !== n.model) w.push(`O modelo na chave (${k.modelo}) é diferente do informado`);
  return w;
}
function writeChildren(nfId, rows, pays, t) {
  const old = db.prepare('SELECT id FROM p170_nf_entry_items WHERE nf_id = ? AND removed_at IS NULL').pluck().all(nfId);
  if (rows) {
    for (const id of old) db.prepare('UPDATE p170_nf_entry_items SET removed_at = ? WHERE id = ?').run(t, id);
    for (const r of rows) {
      const iid = Number(db.prepare(`INSERT INTO p170_nf_entry_items (nf_id, position, kind, stock_item_id, catalog_id, code, description, ncm, cfop, nature_id, unit, qty_milli, unit_cents, discount_cents, total_cents, purchase_id, purchase_item_id, work_order_id, expense_group_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(nfId, r.position, r.kind, r.stock_item_id, r.catalog_id, r.code, r.description, r.ncm, r.cfop, r.nature_id, r.unit, r.qty_milli, r.unit_cents, r.discount_cents, r.total_cents, r.purchase_id, r.purchase_item_id, r.work_order_id, r.expense_group_id).lastInsertRowid);
      for (const x of r.taxes) db.prepare('INSERT INTO p170_nf_item_taxes (item_id, tax, mode, base_cents, rate_ppm, value_cents) VALUES (?, ?, ?, ?, ?, ?)').run(iid, x.tax, x.mode, x.base, x.rate, x.value);
    }
  }
  if (pays) {
    db.prepare('UPDATE p170_nf_entry_payments SET removed_at = ? WHERE nf_id = ? AND removed_at IS NULL').run(t, nfId);
    for (const p of pays) db.prepare('INSERT INTO p170_nf_entry_payments (nf_id, method, value_cents, installments, first_due, interval_days, weekend, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(nfId, p.method, p.value, p.n, p.first, p.interval, p.weekend, p.notes);
  }
  // totais do cabeçalho (impostos somados dos itens: incidência → valor; retenção → total retido)
  const set = { items_cents: db.prepare('SELECT COALESCE(SUM(total_cents), 0) FROM p170_nf_entry_items WHERE nf_id = ? AND removed_at IS NULL').pluck().get(nfId) };
  let taxes = 0;
  for (const tx of Object.keys(TAXES)) {
    const s = db.prepare(`SELECT COALESCE(SUM(CASE WHEN t.mode = 'incidencia' THEN t.base_cents END), 0) AS base, COALESCE(SUM(CASE WHEN t.mode = 'incidencia' THEN t.value_cents END), 0) AS val,
      COALESCE(SUM(CASE WHEN t.mode = 'retencao' THEN t.value_cents END), 0) AS ret FROM p170_nf_item_taxes t JOIN p170_nf_entry_items i ON i.id = t.item_id WHERE i.nf_id = ? AND i.removed_at IS NULL AND t.tax = ?`).get(nfId, tx);
    set[`${tx}_base_cents`] = s.base; set[`${tx}_value_cents`] = s.val; set[`${tx}_withheld_cents`] = s.ret; taxes += s.val;
  }
  set.taxes_cents = taxes;
  db.prepare(`UPDATE p170_nf_entries SET ${Object.keys(set).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(set), nfId);
}
export function createNf(cid, actor, b = {}, { status = 'lancada', xmlFileId = null, warnings = [] } = {}) {
  nfWriter(actor);
  const today = B.today();
  const v = cleanHeader(cid, { entry_date: today, bookkeeping_date: b.entry_date || today, ...b });
  const rows = cleanItems(cid, b.items, v.split_discount, v.discount_cents || 0);
  const pays = Array.isArray(b.payments) ? paymentRows(b.payments) : null;
  const t = now();
  let id;
  try {
    id = db.transaction(() => {
      const w = [...warnings, ...keyWarnings(v)];
      const cols = { company_id: cid, status, ...v, xml_file_id: xmlFileId, warnings: w.length ? JSON.stringify(w) : null, created_by: uid(actor), created_at: t, updated_at: t };
      const nid = Number(db.prepare(`INSERT INTO p170_nf_entries (${Object.keys(cols).join(', ')}) VALUES (${Object.keys(cols).map(() => '?').join(', ')})`).run(...Object.values(cols)).lastInsertRowid);
      writeChildren(nid, rows, pays, t);
      return nid;
    })();
  } catch (e) { if (/UNIQUE/.test(e.message) && /access_key/.test(e.message)) throw fail('CHAVE_DUPLICADA', 'Já existe nota lançada com essa chave de acesso', 409); throw e; }
  audit(cid, who(actor), 'nf_entrada.criada', 'p170_nf_entries', id, { numero: v.number, fornecedor: v.supplier_doc, valor_cents: v.doc_cents, status });
  return nfDetail(cid, actor, id);
}
export function updateNf(cid, actor, id, b = {}) {
  nfWriter(actor);
  const n = nfOf(cid, id);
  if (n.status === 'cancelada') throw fail('SITUACAO_INVALIDA', 'Nota cancelada', 409);
  if (B.liveDrafts(cid, 'nf_entrada', n.id).length) throw fail('JA_GERADO', 'Pagamentos já gerados: estorne antes de alterar a nota', 409);
  const v = cleanHeader(cid, b, n);
  const m = { ...n, ...v };
  const rows = Array.isArray(b.items) ? cleanItems(cid, b.items, m.split_discount, m.discount_cents || 0) : null;
  const pays = Array.isArray(b.payments) ? paymentRows(b.payments) : null;
  const t = now();
  try {
    db.transaction(() => {
      const w = keyWarnings(m);
      const set = { ...v, warnings: w.length ? JSON.stringify(w) : null, updated_at: t };
      if (b.confirm === true || b.confirm === '1') set.status = 'lancada'; // conferência da nota importada
      db.prepare(`UPDATE p170_nf_entries SET ${Object.keys(set).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(set), n.id);
      writeChildren(n.id, rows, pays, t);
    })();
  } catch (e) { if (/UNIQUE/.test(e.message)) throw fail('CHAVE_DUPLICADA', 'Já existe nota lançada com essa chave de acesso', 409); throw e; }
  audit(cid, who(actor), 'nf_entrada.editada', 'p170_nf_entries', n.id, { campos: Object.keys(v), itens: rows?.length, confirmada: b.confirm === true || b.confirm === '1' });
  return nfDetail(cid, actor, n.id);
}
/** Itens da ordem de compra na nota (Adicionar Item Ordem de Compra): o que falta receber, ao preço do pedido. */
export function addItemsFromPurchase(cid, actor, id, b = {}) {
  nfWriter(actor);
  const n = nfDetail(cid, actor, id);
  const p = C.purchaseDetail(cid, actor, b.purchase_id);
  if (!['pedido', 'parcial', 'recebida'].includes(p.status)) throw fail('SITUACAO_INVALIDA', 'A requisição ainda não virou ordem de compra', 409);
  const keep = n.items.map((i) => ({ ...i, qty: i.qty_milli / 1000, unit: i.unit_cents / 100, discount: i.discount_cents / 100, unit_measure: i.unit, taxes: i.taxes.map((t) => ({ tax: t.tax, mode: t.mode, base: t.base_cents / 100, rate: B.pct(t.rate_ppm), value: t.value_cents / 100 })) }));
  const add = p.items.filter((i) => !n.items.some((x) => x.purchase_item_id === i.id)).map((i) => ({ purchase_item_id: i.id, qty: Math.max(i.pending, 0) || i.qty, unit: i.unit_cents / 100 }));
  if (!add.length) throw fail('NADA_A_INCLUIR', 'Todos os itens dessa ordem de compra já estão na nota');
  return updateNf(cid, actor, n.id, { purchase_id: n.purchase_id || p.id, items: [...keep, ...add] });
}
/** Gerar Pagamento: contas a pagar EM RASCUNHO pelas formas de pagamento (ou uma parcela no vencimento). */
export function generateNfPayables(cid, actor, id) {
  nfWriter(actor);
  const n = nfDetail(cid, actor, id);
  if (n.status !== 'lancada') throw fail('SITUACAO_INVALIDA', n.status === 'conferencia' ? 'Confira e confirme a nota importada antes' : 'Nota cancelada', 409);
  if (B.liveDrafts(cid, 'nf_entrada', n.id).length) throw fail('JA_GERADO', 'Pagamentos já gerados', 409);
  if (n.purchase_id && B.liveDrafts(cid, 'ordem_compra', n.purchase_id).length) throw fail('JA_GERADO_OC', 'A ordem de compra desta nota já gerou os pagamentos', 409);
  const payable = n.doc_cents - Object.keys(TAXES).reduce((a, t) => a + (n[`${t}_withheld_cents`] || 0), 0);
  const list = n.payments.length ? n.payments : [{ method: 'a_definir', value_cents: payable, installments: 1, first_due: n.due_date || n.entry_date, interval_days: null, weekend: 'manter' }];
  const sum = list.reduce((a, x) => a + x.value_cents, 0);
  if (sum !== payable) throw fail('FORMAS_DIFEREM', `As formas de pagamento somam ${brl(sum)} e o valor a pagar é ${brl(payable)}${payable !== n.doc_cents ? ' (valor do documento menos impostos retidos)' : ''}`);
  if (!(payable > 0)) throw fail('SEM_VALOR', 'Nada a pagar');
  B.createDrafts(cid, actor, 'nf_entrada', n.id, draftList(list, { label: `NF ${n.number}-${n.series}`, audience: 'fornecedor', doc: n.supplier_doc, name: n.supplier_name, description: `NF de entrada ${n.number} série ${n.series} — ${n.supplier_name}`.slice(0, 200) }));
  audit(cid, who(actor), 'nf_entrada.pagamentos', 'p170_nf_entries', n.id, { total_cents: payable });
  return nfDetail(cid, actor, n.id);
}
export function reverseNfPayables(cid, actor, id, b = {}) {
  nfWriter(actor);
  const n = nfOf(cid, id);
  const reason = txt(b.reason, 300); if (!reason) throw fail('SEM_MOTIVO', 'Informe o motivo do estorno');
  B.discardOrigin(cid, actor, 'nf_entrada', n.id, `Estorno: ${reason}`);
  audit(cid, who(actor), 'nf_entrada.estorno', 'p170_nf_entries', n.id, { motivo: reason });
  return nfDetail(cid, actor, n.id);
}
export function cancelNf(cid, actor, id, b = {}) {
  nfWriter(actor);
  const n = nfOf(cid, id);
  if (n.status === 'cancelada') throw fail('SITUACAO_INVALIDA', 'Nota já cancelada', 409);
  const reason = txt(b.reason, 300); if (!reason) throw fail('SEM_MOTIVO', 'Informe o motivo do cancelamento');
  db.transaction(() => {
    B.discardOrigin(cid, actor, 'nf_entrada', n.id, `Nota cancelada: ${reason}`);
    db.prepare("UPDATE p170_nf_entries SET status = 'cancelada', canceled_by = ?, canceled_at = ?, cancel_reason = ?, updated_at = ? WHERE id = ?").run(uid(actor), now(), reason, now(), n.id);
  })();
  audit(cid, who(actor), 'nf_entrada.cancelada', 'p170_nf_entries', n.id, { motivo: reason });
  return nfDetail(cid, actor, n.id);
}

// ---------- XML da NF-e (leitura local; sem DTD/entidades: só expressões sobre o texto) ----------
const tagOf = (src, name) => { const m = src.match(new RegExp(`<${name}>([^<]*)</${name}>`)); return m ? m[1].trim() : null; };
const blockOf = (src, name) => { const m = src.match(new RegExp(`<${name}[\\s>][\\s\\S]*?</${name}>`)); return m ? m[0] : ''; };
const c100 = (v) => (v == null || v === '' ? 0 : Math.round(Number(v) * 100));
const unesc = (s) => (s == null ? s : s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'));
/** Lê o XML da NF-e (nfeProc ou NFe): cabeçalho, itens com impostos, totais e duplicatas. */
export function parseNfeFull(buf) {
  const s = (Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf || '')).replace(/^\uFEFF/, '');
  if (s.length > 5 * 1024 * 1024) throw fail('XML_GRANDE', 'XML acima de 5 MB');
  if (/<!DOCTYPE|<!ENTITY/i.test(s)) throw fail('XML_INVALIDO', 'XML com DTD/entidades não é aceito');
  const inf = s.match(/<infNFe\b[^>]*\bId="NFe(\d{44})"/);
  if (!/<infNFe[\s>]/.test(s)) throw fail('XML_INVALIDO', 'Este arquivo não parece o XML de uma NF-e');
  const ide = blockOf(s, 'ide'); const emit = blockOf(s, 'emit'); const dest = blockOf(s, 'dest'); const tot = blockOf(s, 'ICMSTot'); const transp = blockOf(s, 'transp'); const cobr = blockOf(s, 'cobr');
  const items = [...s.matchAll(/<det\s[^>]*>([\s\S]*?)<\/det>/g)].slice(0, 300).map((m) => {
    const prod = blockOf(m[1], 'prod'); const imp = blockOf(m[1], 'imposto');
    const taxes = [];
    const icms = imp.match(/<ICMS>\s*<ICMS[A-Z0-9]+>([\s\S]*?)<\/ICMS[A-Z0-9]+>/);
    if (icms && tagOf(icms[1], 'vICMS') != null) taxes.push({ tax: 'icms', mode: 'incidencia', base: c100(tagOf(icms[1], 'vBC')), rate: Number(tagOf(icms[1], 'pICMS') || 0), value: c100(tagOf(icms[1], 'vICMS')) });
    const ipi = blockOf(imp, 'IPITrib'); if (ipi && tagOf(ipi, 'vIPI') != null) taxes.push({ tax: 'ipi', mode: 'incidencia', base: c100(tagOf(ipi, 'vBC')), rate: Number(tagOf(ipi, 'pIPI') || 0), value: c100(tagOf(ipi, 'vIPI')) });
    const pis = blockOf(imp, 'PIS'); if (pis && tagOf(pis, 'vPIS') != null) taxes.push({ tax: 'pis', mode: 'incidencia', base: c100(tagOf(pis, 'vBC')), rate: Number(tagOf(pis, 'pPIS') || 0), value: c100(tagOf(pis, 'vPIS')) });
    const cof = blockOf(imp, 'COFINS'); if (cof && tagOf(cof, 'vCOFINS') != null) taxes.push({ tax: 'cofins', mode: 'incidencia', base: c100(tagOf(cof, 'vBC')), rate: Number(tagOf(cof, 'pCOFINS') || 0), value: c100(tagOf(cof, 'vCOFINS')) });
    const iss = blockOf(imp, 'ISSQN'); if (iss && tagOf(iss, 'vISSQN') != null) taxes.push({ tax: 'iss', mode: 'incidencia', base: c100(tagOf(iss, 'vBC')), rate: Number(tagOf(iss, 'vAliq') || 0), value: c100(tagOf(iss, 'vISSQN')) });
    return { code: unesc(tagOf(prod, 'cProd')), description: unesc(tagOf(prod, 'xProd')), ncm: tagOf(prod, 'NCM'), cfop: tagOf(prod, 'CFOP'), unit: unesc(tagOf(prod, 'uCom')), qty: Number(tagOf(prod, 'qCom') || 0),
      unit_cents: c100(tagOf(prod, 'vUnCom')), total_cents: c100(tagOf(prod, 'vProd')), discount_cents: c100(tagOf(prod, 'vDesc')), taxes };
  });
  const mod = { 0: 'cif', 1: 'fob', 2: 'terceiros', 3: 'cif', 4: 'fob', 9: 'sem_frete' }[tagOf(transp, 'modFrete')] ?? null;
  return {
    chave: inf ? inf[1] : null, numero: tagOf(ide, 'nNF'), serie: tagOf(ide, 'serie'), modelo: tagOf(ide, 'mod'), natureza: unesc(tagOf(ide, 'natOp')),
    emissao: (tagOf(ide, 'dhEmi') || tagOf(ide, 'dEmi') || '').slice(0, 10) || null, entrada: (tagOf(ide, 'dhSaiEnt') || tagOf(ide, 'dSaiEnt') || '').slice(0, 10) || null,
    emitente_doc: tagOf(emit, 'CNPJ') || tagOf(emit, 'CPF'), emitente_nome: unesc(tagOf(emit, 'xNome')), destinatario_doc: tagOf(dest, 'CNPJ') || tagOf(dest, 'CPF'),
    total_cents: c100(tagOf(tot, 'vNF')), desconto_cents: c100(tagOf(tot, 'vDesc')), frete_cents: c100(tagOf(tot, 'vFrete')), outros_cents: c100(tagOf(tot, 'vOutro')), seguro_cents: c100(tagOf(tot, 'vSeg')),
    modalidade_frete: mod,
    duplicatas: [...cobr.matchAll(/<dup>([\s\S]*?)<\/dup>/g)].slice(0, 120).map((m) => ({ numero: tagOf(m[1], 'nDup'), vencimento: tagOf(m[1], 'dVenc'), valor_cents: c100(tagOf(m[1], 'vDup')) })),
    itens: items,
  };
}
/** Importa o XML: guarda o arquivo (cifrado) e cria a NF "em conferência" com itens, impostos e parcelas. */
export function importXml(cid, actor, file, b = {}) {
  nfWriter(actor);
  if (!file?.buffer?.length) throw fail('SEM_ARQUIVO', 'Escolha o XML da NF-e');
  const x = parseNfeFull(file.buffer);
  const warnings = [];
  if (!x.chave) warnings.push('O XML não traz a chave de acesso');
  if (x.destinatario_doc) {
    const ours = db.prepare('SELECT id FROM legal_entities WHERE company_id = ? AND cnpj = ?').pluck().get(cid, x.destinatario_doc);
    if (!ours) warnings.push(`O destinatário da nota (${x.destinatario_doc}) não é um CNPJ cadastrado no grupo`);
    else b.entity_id = b.entity_id || ours;
  }
  if (x.chave && db.prepare("SELECT 1 FROM p170_nf_entries WHERE company_id = ? AND access_key = ? AND status <> 'cancelada'").get(cid, x.chave)) throw fail('CHAVE_DUPLICADA', 'Esta nota já foi lançada', 409);
  const today = B.today();
  const body = {
    entity_id: b.entity_id || '', entry_date: date(b.entry_date, 'Data de entrada') || x.entrada || today, issue_date: x.emissao || today, bookkeeping_date: date(b.bookkeeping_date, 'Data de escrituração') || today,
    number: x.numero, series: x.serie || '1', supplier_doc: x.emitente_doc, supplier_name: x.emitente_nome || 'Fornecedor', model: NF_MODELS[x.modelo] ? x.modelo : null, species: 'NF-e', nature_text: x.natureza,
    doc_value: x.total_cents / 100, discount_value: 0, addition_value: (x.outros_cents + x.seguro_cents) / 100, freight_value: x.frete_cents / 100, access_key: x.chave || '', product_type: 'produto', freight_mode: x.modalidade_frete,
    purchase_id: b.purchase_id || '',
    items: x.itens.map((i) => ({ code: i.code, description: i.description, ncm: i.ncm, cfop: i.cfop, unit_measure: i.unit, qty: i.qty || 1, unit: i.unit_cents / 100, discount: i.discount_cents / 100,
      taxes: i.taxes.map((t) => ({ tax: t.tax, mode: t.mode, base: t.base / 100, rate: t.rate, value: t.value / 100 })) })),
    payments: x.duplicatas.filter((d) => d.vencimento && d.valor_cents > 0).map((d) => ({ method: 'boleto', value: d.valor_cents / 100, installments: 1, first_due: d.vencimento, notes: d.numero ? `Duplicata ${d.numero}` : null })),
  };
  if (body.issue_date > body.entry_date) body.entry_date = body.issue_date;
  const n = createNf(cid, actor, body, { status: 'conferencia', warnings });
  const f = B.addFile(cid, actor, 'nf_entrada', n.id, { buffer: file.buffer, originalname: file.originalname || `NFe${x.chave || x.numero}.xml` });
  db.prepare('UPDATE p170_nf_entries SET xml_file_id = ? WHERE id = ?').run(f.id, n.id);
  audit(cid, who(actor), 'nf_entrada.xml_importado', 'p170_nf_entries', n.id, { chave: x.chave, itens: x.itens.length });
  return nfDetail(cid, actor, n.id);
}
