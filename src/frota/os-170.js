// ---------------------------------------------------------------------------
// FRENTE 170 — ORDEM DE SERVIÇO: campos e ações do LOCAVIA que faltavam (manual "18 - Ordem de Serviço") e cadastros
// de serviços e materiais. Estende src/frota/ordens.js sem mudar o fluxo dele (aberta → orçamento → aprovada → em
// execução → concluída/cancelada, aprovação humana).
//  - OS: tipo de manutenção Interna/Externa (interna não gera pagamento), nº do documento, nº/ligação do sinistro,
//    aprovação do cliente (em análise / aprovada / reprovada), responsável, RC de origem, empresa (CNPJ do grupo),
//    contrato/locação ligado, km atual, nº do documento fiscal e data de referência no fechamento.
//  - Itens: corretiva/preventiva, material/serviço do catálogo, grupo de despesa, desconto unitário, REEMBOLSÁVEL e
//    valor do reembolso, observações, item do plano preventivo. Reembolsáveis ficam MARCADOS e expostos; quem fatura
//    é o 🧾 Faturamento (frente 168) — aqui só "liberar para faturamento" (manutencao.aprovar, pessoa).
//  - Financeiro da OS (externa): data de referência, 1º vencimento, formas de pagamento com parcelas, intervalo e regra
//    de fim de semana → RASCUNHOS de contas a pagar (aprovação humana no Financeiro, src/frota/p170-base.js).
//  - OS → Requisição/Ordem de compra com os itens da OS (ligada à OS e ao carro).
//  - Replicar OS, adicionar itens do plano preventivo, autorização de saída do veículo, relatório CSV.
//  - Catálogo de serviços (referência, descrição, classificação, grupo de despesas, classe de avaliação, ativo, chave de
//    integração), unidades de medida (abreviação, fracionável) e campos extras do material do estoque (referência,
//    classificação, grupo de materiais/despesas, marca, categoria padrão de cobrança, estoque máximo, vida útil km/período).
// Permissões: manutencao.ver / manutencao.editar / manutencao.aprovar; materiais: estoque.movimentar.
// Documentação: docs/PATRIMONIO-FROTA-170.md
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { requirePerm, can, PermissionError } from '../core/permissions.js';
import { scopeOf, vehicleInScope, vehicleRecordScopeSql } from '../core/escopo.js';
import { comTeto, levarTeto } from '../core/lista-teto.js'; // 222 (P-221a)
import { docOf } from '../financeiro.js';
import * as os from './ordens.js';
import * as compras from '../compras.js';
import '../ligacoes.js'; // purchases.work_order_id / vehicle_id (107)
import '../compras-170.js'; // purchase_items.expense_group_id (170_compras)
import './plano-170.js'; // fleet_pm_items.qty_milli/avg_cents/... (170_plano)
import * as B from './p170-base.js';

const { fail, txt, longTxt, flag, now, uid, who, cents, date, enumOf, milli } = B;

migration('170_os', (d) => {
  const add = (t, c, type) => { if (!hasColumn(t, c)) d.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${type}`); };
  for (const [c, t] of [['maint_type', "TEXT NOT NULL DEFAULT 'externa'"], ['doc_number', 'TEXT'], ['claim_id', 'INTEGER'], ['claim_number', 'TEXT'], ['customer_approval', 'TEXT'],
    ['responsible_user_id', 'INTEGER'], ['origin_purchase_id', 'INTEGER'], ['entity_id', 'INTEGER'], ['contract_ref', 'TEXT'], ['contract_id', 'INTEGER'], ['km_current', 'INTEGER'],
    ['fiscal_doc_number', 'TEXT'], ['reference_date', 'TEXT'], ['fin_ref_date', 'TEXT'], ['fin_first_due', 'TEXT'], ['billing_released_at', 'INTEGER'], ['billing_released_by', 'INTEGER'], ['replicated_from', 'INTEGER']]) add('fleet_work_orders', c, t);
  for (const [c, t] of [['service_kind', "TEXT NOT NULL DEFAULT 'corretiva'"], ['product_type', 'TEXT'], ['catalog_id', 'INTEGER'], ['stock_item_id', 'INTEGER'], ['expense_group_id', 'INTEGER'],
    ['discount_cents', 'INTEGER NOT NULL DEFAULT 0'], ['reimbursable', 'INTEGER NOT NULL DEFAULT 0'], ['reimburse_cents', 'INTEGER'], ['item_notes', 'TEXT'], ['pm_item_id', 'INTEGER']]) add('fleet_work_order_items', c, t);
  for (const [c, t] of [['reference', 'TEXT'], ['classification', 'TEXT'], ['material_group', 'TEXT'], ['expense_group_id', 'INTEGER'], ['brand', 'TEXT'], ['charge_category', 'TEXT'],
    ['max_milli', 'INTEGER'], ['life_km', 'INTEGER'], ['life_months', 'INTEGER'], ['eval_class', 'TEXT'], ['unit_measure_id', 'INTEGER']]) add('stock_items', c, t);
  d.exec(`CREATE TABLE IF NOT EXISTS p170_services (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    reference TEXT, name TEXT NOT NULL,
    classification TEXT NOT NULL DEFAULT 'manutencao', -- consumo | manutencao | imobilizado | outros
    expense_group_id INTEGER NOT NULL,
    eval_class TEXT, integration_key TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_p170_services ON p170_services(company_id, name);
  CREATE TABLE IF NOT EXISTS p170_units (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    name TEXT NOT NULL, abbr TEXT NOT NULL, fractional INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_p170_units ON p170_units(company_id, abbr);
  CREATE TABLE IF NOT EXISTS p170_os_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    work_order_id INTEGER NOT NULL REFERENCES fleet_work_orders(id),
    method TEXT NOT NULL, amount_cents INTEGER NOT NULL, installments INTEGER NOT NULL DEFAULT 1, interval_days INTEGER NOT NULL DEFAULT 0,
    weekend TEXT NOT NULL DEFAULT 'manter', note TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, removed_at INTEGER, removed_by INTEGER
  );
  CREATE TABLE IF NOT EXISTS p170_exit_authorizations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    vehicle_id INTEGER NOT NULL REFERENCES fleet_vehicles(id), plate TEXT NOT NULL,
    work_order_id INTEGER, disposal_id INTEGER,
    motive TEXT NOT NULL,                    -- manutencao | preparacao_venda | sinistro | outro
    authorized_by_name TEXT NOT NULL, supplier_name TEXT, supplier_doc TEXT,
    exit_date TEXT NOT NULL, exit_time TEXT, km INTEGER, fuel_eighths INTEGER, note TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, canceled_at INTEGER, canceled_by INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_p170_exit ON p170_exit_authorizations(company_id, vehicle_id);`);
});

export const MAINT_TYPES = { interna: 'Interna (mão de obra e material próprios — não gera pagamento)', externa: 'Externa (oficina/fornecedor)' };
export const APPROVAL = { em_analise: 'Em análise', aprovada: 'Aprovada', reprovada: 'Reprovada' };
export const SERVICE_KINDS = { corretiva: 'Corretiva', preventiva: 'Preventiva' };
export const PRODUCT_TYPES = { material: 'Material', servico: 'Serviço' };
export const SERVICE_CLASSES = { consumo: 'Consumo', manutencao: 'Manutenção de frota', imobilizado: 'Imobilizado', outros: 'Outros' };
export const EXIT_MOTIVES = { manutencao: 'Manutenção', preparacao_venda: 'Preparação para venda', sinistro: 'Sinistro', outro: 'Outro' };

const viewer = (a) => requirePerm(a, 'manutencao.ver');
const editor = (a) => requirePerm(a, 'manutencao.editar');
const woOf = (cid, actor, id) => {
  const w = db.prepare('SELECT * FROM fleet_work_orders WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!w || !vehicleInScope(cid, scopeOf(actor, cid), w.vehicle_id)) throw fail('NAO_ENCONTRADO', 'Ordem de serviço não encontrada', 404);
  return w;
};
const logWo = (id, actor, body) => db.prepare('INSERT INTO fleet_work_order_events (work_order_id, user_id, body, at) VALUES (?, ?, ?, ?)').run(id, uid(actor), body, now());
const itemsOf = (woId) => db.prepare(`SELECT i.*, s.name AS catalog_name, g.name AS expense_group_name FROM fleet_work_order_items i LEFT JOIN p170_services s ON s.id = i.catalog_id
  LEFT JOIN p170_expense_groups g ON g.id = i.expense_group_id WHERE i.work_order_id = ? AND i.removed_at IS NULL ORDER BY i.position, i.id`).all(woId);
const paymentsOf = (woId) => db.prepare('SELECT * FROM p170_os_payments WHERE work_order_id = ? AND removed_at IS NULL ORDER BY id').all(woId);
function totals(w, items) {
  const bruto = items.reduce((a, i) => a + i.total_cents, 0);
  const desconto = items.reduce((a, i) => a + Math.round(i.qty_milli * (i.discount_cents || 0) / 1000), 0);
  const reemb = items.filter((i) => i.reimbursable).reduce((a, i) => a + (i.reimburse_cents ?? i.total_cents), 0);
  return { bruto_cents: bruto, desconto_cents: desconto, liquido_cents: bruto - desconto, reembolsavel_cents: reemb };
}

// ---------- catálogo de serviços / unidades / material ----------
const catPerm = (a) => { if (!can(a, 'manutencao.editar') && !can(a, 'estoque.movimentar')) throw new PermissionError('Sem permissão para o cadastro de serviços e materiais'); };
const catView = (a) => { if (!['manutencao.ver', 'estoque.ver', 'compras.solicitar', 'compras.gerenciar'].some((p) => can(a, p))) throw new PermissionError('Sem permissão'); };
export function listServices(cid, actor) {
  catView(actor);
  return db.prepare('SELECT s.*, g.name AS expense_group_name FROM p170_services s LEFT JOIN p170_expense_groups g ON g.id = s.expense_group_id WHERE s.company_id = ? ORDER BY s.active DESC, s.name').all(cid)
    .map((s) => ({ ...s, classification_label: SERVICE_CLASSES[s.classification] }));
}
export function saveService(cid, actor, id, b = {}) {
  catPerm(actor);
  const name = txt(b.name, 160); if (!name) throw fail('SEM_DESCRICAO', 'Informe a descrição (ex.: Mão de obra funilaria)');
  const eg = B.auxId('p170_expense_groups', cid, b.expense_group_id, 'Grupo de despesas'); if (!eg) throw fail('SEM_GRUPO', 'Escolha o grupo de despesas');
  const vals = { reference: txt(b.reference, 60), name, classification: enumOf(SERVICE_CLASSES, b.classification, 'Classificação', 'manutencao'), expense_group_id: eg, eval_class: txt(b.eval_class, 60), integration_key: txt(b.integration_key, 120), active: b.active === undefined ? 1 : flag(b.active) };
  const t = now();
  try {
    if (id) {
      const cur = db.prepare('SELECT id FROM p170_services WHERE id = ? AND company_id = ?').get(Number(id), cid);
      if (!cur) throw fail('NAO_ENCONTRADO', 'Serviço não encontrado', 404);
      db.prepare(`UPDATE p170_services SET ${Object.keys(vals).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(vals), t, cur.id);
      audit(cid, who(actor), 'manutencao.servico_editado', 'p170_services', cur.id, { name });
      return db.prepare('SELECT * FROM p170_services WHERE id = ?').get(cur.id);
    }
    const nid = Number(db.prepare(`INSERT INTO p170_services (company_id, ${Object.keys(vals).join(', ')}, created_at, updated_at) VALUES (?, ${Object.keys(vals).map(() => '?').join(', ')}, ?, ?)`).run(cid, ...Object.values(vals), t, t).lastInsertRowid);
    audit(cid, who(actor), 'manutencao.servico_criado', 'p170_services', nid, { name });
    return db.prepare('SELECT * FROM p170_services WHERE id = ?').get(nid);
  } catch (e) { if (/UNIQUE/.test(e.message)) throw fail('DUPLICADO', 'Já existe um serviço com essa descrição', 409); throw e; }
}
export function listUnits(cid, actor) { catView(actor); return db.prepare('SELECT * FROM p170_units WHERE company_id = ? ORDER BY active DESC, name').all(cid); }
export function saveUnit(cid, actor, id, b = {}) {
  catPerm(actor);
  const name = txt(b.name, 60); const abbr = txt(b.abbr, 10);
  if (!name || !abbr) throw fail('SEM_DESCRICAO', 'Informe a descrição e a abreviação');
  const vals = { name, abbr, fractional: flag(b.fractional), active: b.active === undefined ? 1 : flag(b.active) };
  const t = now();
  try {
    if (id) {
      const cur = db.prepare('SELECT id FROM p170_units WHERE id = ? AND company_id = ?').get(Number(id), cid);
      if (!cur) throw fail('NAO_ENCONTRADO', 'Unidade não encontrada', 404);
      db.prepare('UPDATE p170_units SET name = ?, abbr = ?, fractional = ?, active = ?, updated_at = ? WHERE id = ?').run(name, abbr, vals.fractional, vals.active, t, cur.id);
      audit(cid, who(actor), 'estoque.unidade_editada', 'p170_units', cur.id, vals);
      return db.prepare('SELECT * FROM p170_units WHERE id = ?').get(cur.id);
    }
    const nid = Number(db.prepare('INSERT INTO p170_units (company_id, name, abbr, fractional, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(cid, name, abbr, vals.fractional, vals.active, t, t).lastInsertRowid);
    audit(cid, who(actor), 'estoque.unidade_criada', 'p170_units', nid, vals);
    return db.prepare('SELECT * FROM p170_units WHERE id = ?').get(nid);
  } catch (e) { if (/UNIQUE/.test(e.message)) throw fail('DUPLICADO', 'Já existe essa abreviação', 409); throw e; }
}
const MAT_FIELDS = ['reference', 'classification', 'material_group', 'expense_group_id', 'brand', 'charge_category', 'max_milli', 'life_km', 'life_months', 'eval_class', 'unit_measure_id'];
export function materialExtra(cid, actor, itemId) {
  catView(actor);
  const it = db.prepare(`SELECT id, code, description, unit, min_milli, ${MAT_FIELDS.join(', ')} FROM stock_items WHERE id = ? AND company_id = ?`).get(Number(itemId), cid);
  if (!it) throw fail('NAO_ENCONTRADO', 'Material não encontrado', 404);
  return it;
}
export function setMaterialExtra(cid, actor, itemId, b = {}) {
  requirePerm(actor, 'estoque.movimentar', 'Sem permissão: cadastro de materiais (estoque)');
  const it = materialExtra(cid, actor, itemId);
  const v = {};
  for (const k of ['reference', 'classification', 'material_group', 'brand', 'charge_category', 'eval_class']) if (b[k] !== undefined) v[k] = txt(b[k], 80);
  if (b.expense_group_id !== undefined) v.expense_group_id = B.auxId('p170_expense_groups', cid, b.expense_group_id, 'Grupo de despesas');
  if (b.unit_measure_id !== undefined) v.unit_measure_id = B.auxId('p170_units', cid, b.unit_measure_id, 'Unidade de medida');
  if (b.max !== undefined) v.max_milli = b.max === '' || b.max == null ? null : milli(b.max, 'Estoque máximo');
  for (const [k, l] of [['life_km', 'Vida útil (km)'], ['life_months', 'Vida útil (meses)']]) if (b[k] !== undefined) { const n = b[k] === '' || b[k] == null ? null : Math.round(Number(b[k])); if (n != null && !(n >= 0)) throw fail('VALOR_INVALIDO', `${l}: inválido`); v[k] = n; }
  if (v.max_milli != null && v.max_milli < it.min_milli) throw fail('VALOR_INVALIDO', 'O estoque máximo é menor que o mínimo');
  if (Object.keys(v).length) db.prepare(`UPDATE stock_items SET ${Object.keys(v).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(v), now(), it.id);
  audit(cid, who(actor), 'estoque.material_extra', 'stock_item', it.id, { campos: Object.keys(v) });
  return materialExtra(cid, actor, it.id);
}

// ---------- OS: dados extras ----------
export function osExtra(cid, actor, id) {
  viewer(actor);
  const w = woOf(cid, actor, id);
  const items = itemsOf(w.id);
  return {
    id: w.id, code: os.osNumber(w.number), status: w.status, plate: w.plate, vehicle_id: w.vehicle_id,
    maint_type: w.maint_type, maint_type_label: MAINT_TYPES[w.maint_type], doc_number: w.doc_number, claim_id: w.claim_id, claim_number: w.claim_number,
    customer_approval: w.customer_approval, responsible_user_id: w.responsible_user_id, origin_purchase_id: w.origin_purchase_id, entity_id: w.entity_id,
    contract_ref: w.contract_ref, contract_id: w.contract_id, km_current: w.km_current, fiscal_doc_number: w.fiscal_doc_number, reference_date: w.reference_date,
    fin_ref_date: w.fin_ref_date, fin_first_due: w.fin_first_due, billing_released_at: w.billing_released_at, billing_released_by: w.billing_released_by,
    items: items.map((i) => ({ ...i, qty: i.qty_milli / 1000, net_cents: i.total_cents - Math.round(i.qty_milli * (i.discount_cents || 0) / 1000) })),
    totals: totals(w, items), payments: paymentsOf(w.id), drafts: B.draftsOf(cid, 'os', w.id),
    purchases: db.prepare('SELECT id, number, po_number, status, total_cents FROM purchases WHERE company_id = ? AND work_order_id = ? ORDER BY id').all(cid, w.id),
  };
}
export function updateOsExtra(cid, actor, id, b = {}) {
  editor(actor);
  const w = woOf(cid, actor, id);
  if (w.status === 'cancelada') throw fail('SITUACAO_INVALIDA', 'OS cancelada não se altera', 409);
  const v = {};
  if (b.maint_type !== undefined) {
    v.maint_type = enumOf(MAINT_TYPES, b.maint_type, 'Tipo de manutenção', 'externa');
    if (v.maint_type === 'interna' && paymentsOf(w.id).length) throw fail('TEM_PAGAMENTO', 'OS interna não tem pagamento: retire as formas de pagamento antes', 409);
  }
  if (b.doc_number !== undefined) v.doc_number = txt(b.doc_number, 60);
  if (b.claim_id !== undefined) {
    if (b.claim_id) { const c = db.prepare('SELECT id, number FROM fleet_claims WHERE id = ? AND company_id = ?').get(Number(b.claim_id), cid); if (!c) throw fail('SINISTRO_INVALIDO', 'Sinistro não encontrado'); v.claim_id = c.id; v.claim_number = `SIN-${String(c.number).padStart(5, '0')}`; } else { v.claim_id = null; }
  }
  if (b.claim_number !== undefined && b.claim_id === undefined) v.claim_number = txt(b.claim_number, 40);
  if (b.customer_approval !== undefined) v.customer_approval = enumOf(APPROVAL, b.customer_approval, 'Aprovação do cliente', null);
  if (b.responsible_user_id !== undefined) v.responsible_user_id = b.responsible_user_id ? (db.prepare('SELECT id FROM users WHERE id = ? AND company_id = ?').pluck().get(Number(b.responsible_user_id), cid) ?? (() => { throw fail('USUARIO_INVALIDO', 'Responsável inválido'); })()) : null;
  if (b.origin_purchase_id !== undefined) v.origin_purchase_id = b.origin_purchase_id ? (db.prepare('SELECT id FROM purchases WHERE id = ? AND company_id = ?').pluck().get(Number(b.origin_purchase_id), cid) ?? (() => { throw fail('RC_INVALIDA', 'Requisição de origem não encontrada'); })()) : null;
  if (b.entity_id !== undefined) v.entity_id = b.entity_id ? (db.prepare('SELECT id FROM legal_entities WHERE id = ? AND company_id = ?').pluck().get(Number(b.entity_id), cid) ?? (() => { throw fail('EMPRESA_INVALIDA', 'Empresa inválida'); })()) : null;
  if (b.contract_ref !== undefined) v.contract_ref = txt(b.contract_ref, 60);
  if (b.contract_id !== undefined) v.contract_id = b.contract_id ? Number(b.contract_id) || null : null;
  if (b.km_current !== undefined) { const k = b.km_current === '' || b.km_current == null ? null : Math.round(Number(String(b.km_current).replace(/\D/g, ''))); if (k != null && !(k >= 0)) throw fail('KM_INVALIDO', 'Km atual inválido'); v.km_current = k; }
  if (b.fin_ref_date !== undefined) v.fin_ref_date = date(b.fin_ref_date, 'Data de referência');
  if (b.fin_first_due !== undefined) v.fin_first_due = date(b.fin_first_due, '1º vencimento');
  if (b.fiscal_doc_number !== undefined || b.reference_date !== undefined) {
    if (w.status !== 'concluida') throw fail('SITUACAO_INVALIDA', 'Nº do documento fiscal e data de referência são do fechamento (OS concluída)', 409);
    if (b.fiscal_doc_number !== undefined) v.fiscal_doc_number = txt(b.fiscal_doc_number, 60);
    if (b.reference_date !== undefined) v.reference_date = date(b.reference_date, 'Data de referência');
  }
  if (!Object.keys(v).length) return osExtra(cid, actor, w.id);
  db.prepare(`UPDATE fleet_work_orders SET ${Object.keys(v).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(v), now(), w.id);
  logWo(w.id, actor, `Dados da OS (LOCAVIA) alterados: ${Object.keys(v).join(', ')}`);
  audit(cid, who(actor), 'manutencao.os_extra', 'fleet_work_order', w.id, { campos: Object.keys(v) });
  return osExtra(cid, actor, w.id);
}
function cleanItemExtra(cid, it, i) {
  const v = {};
  if (it.service_kind !== undefined) v.service_kind = enumOf(SERVICE_KINDS, it.service_kind, `Item ${i + 1}: tipo de serviço`, 'corretiva');
  if (it.product_type !== undefined) v.product_type = enumOf(PRODUCT_TYPES, it.product_type, `Item ${i + 1}: material/serviço`, null);
  if (it.catalog_id !== undefined) v.catalog_id = B.auxId('p170_services', cid, it.catalog_id, `Item ${i + 1}: serviço`);
  if (it.stock_item_id !== undefined) v.stock_item_id = it.stock_item_id ? (db.prepare('SELECT id FROM stock_items WHERE id = ? AND company_id = ?').pluck().get(Number(it.stock_item_id), cid) ?? (() => { throw fail('ITEM_INVALIDO', `Item ${i + 1}: material não encontrado`); })()) : null;
  if (it.expense_group_id !== undefined) v.expense_group_id = B.auxId('p170_expense_groups', cid, it.expense_group_id, `Item ${i + 1}: grupo de despesa`);
  if (it.discount !== undefined) v.discount_cents = cents(it.discount, `Item ${i + 1}: desconto unitário`) ?? 0;
  if (it.reimbursable !== undefined) v.reimbursable = flag(it.reimbursable);
  if (it.reimburse !== undefined) v.reimburse_cents = cents(it.reimburse, `Item ${i + 1}: valor do reembolso`);
  if (it.notes !== undefined) v.item_notes = longTxt(it.notes, 1000);
  if (it.pm_item_id !== undefined) v.pm_item_id = it.pm_item_id ? Number(it.pm_item_id) || null : null;
  return v;
}
/** Campos extras por item já lançado (id). Bloqueado depois de liberada para faturamento. */
export function setItemExtras(cid, actor, id, items = []) {
  editor(actor);
  const w = woOf(cid, actor, id);
  if (w.status === 'cancelada') throw fail('SITUACAO_INVALIDA', 'OS cancelada não se altera', 409);
  if (w.billing_released_at) throw fail('JA_LIBERADA', 'OS já liberada para faturamento: os itens não mudam', 409);
  if (!Array.isArray(items)) throw fail('ITENS_INVALIDOS', 'Envie a lista de itens');
  db.transaction(() => {
    for (const [i, it] of items.entries()) {
      const row = db.prepare('SELECT * FROM fleet_work_order_items WHERE id = ? AND work_order_id = ? AND removed_at IS NULL').get(Number(it.id), w.id);
      if (!row) throw fail('ITEM_INVALIDO', `Item ${i + 1}: não está na OS`);
      const v = cleanItemExtra(cid, it, i);
      if ((v.discount_cents ?? row.discount_cents) > row.unit_cents) throw fail('VALOR_INVALIDO', `Item ${i + 1}: desconto maior que o valor unitário`);
      if (Object.keys(v).length) db.prepare(`UPDATE fleet_work_order_items SET ${Object.keys(v).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(v), row.id);
    }
  })();
  logWo(w.id, actor, `Itens: tipo/grupo/desconto/reembolsável atualizados (${items.length})`);
  audit(cid, who(actor), 'manutencao.os_itens_extra', 'fleet_work_order', w.id, { itens: items.length });
  return osExtra(cid, actor, w.id);
}
/** Itens completos: grava o orçamento pelo fluxo normal (ordens.setItems) e aplica os campos LOCAVIA por posição. */
export function setItemsFull(cid, actor, id, items = []) {
  editor(actor);
  const w = woOf(cid, actor, id);
  const base = items.map((it, i) => {
    let description = txt(it.description, 200);
    if (!description && it.catalog_id) description = db.prepare('SELECT name FROM p170_services WHERE id = ? AND company_id = ?').pluck().get(Number(it.catalog_id), cid);
    if (!description && it.stock_item_id) description = db.prepare("SELECT code || ' — ' || description FROM stock_items WHERE id = ? AND company_id = ?").pluck().get(Number(it.stock_item_id), cid);
    if (!description) throw fail('ITEM_INVALIDO', `Item ${i + 1}: escolha o serviço/material ou descreva`);
    return { kind: it.product_type === 'servico' ? 'servico' : 'peca', description, qty: it.qty, unit: it.unit };
  });
  os.setItems(cid, actor, w.id, base);
  const rows = db.prepare('SELECT id FROM fleet_work_order_items WHERE work_order_id = ? AND removed_at IS NULL ORDER BY position, id').pluck().all(w.id);
  setItemExtras(cid, actor, w.id, items.map((it, i) => ({ ...it, id: rows[i] })));
  return osExtra(cid, actor, w.id);
}
/** Itens do plano preventivo do carro adicionados à OS (Adicionar Item Manutenção Preventiva). */
export function addPmItems(cid, actor, id, pmItemIds = []) {
  editor(actor);
  const w = woOf(cid, actor, id);
  const cur = itemsOf(w.id);
  const ids = (Array.isArray(pmItemIds) ? pmItemIds : [pmItemIds]).map(Number).filter(Boolean);
  if (!ids.length) throw fail('SEM_SELECAO', 'Escolha os itens do plano');
  const pm = ids.map((pid) => { const r = db.prepare('SELECT * FROM fleet_pm_items WHERE id = ? AND company_id = ?').get(pid, cid); if (!r) throw fail('ITEM_INVALIDO', 'Item do plano não encontrado'); return r; });
  const all = [
    ...cur.map((i) => ({ product_type: i.kind === 'servico' ? 'servico' : 'material', description: i.description, qty: i.qty_milli / 1000, unit: i.unit_cents / 100, service_kind: i.service_kind, catalog_id: i.catalog_id ?? '', stock_item_id: i.stock_item_id ?? '', expense_group_id: i.expense_group_id ?? '', discount: (i.discount_cents || 0) / 100, reimbursable: i.reimbursable, reimburse: i.reimburse_cents == null ? '' : i.reimburse_cents / 100, notes: i.item_notes ?? '', pm_item_id: i.pm_item_id ?? '' })),
    ...pm.map((p) => ({ product_type: p.catalog_id ? 'servico' : 'material', description: p.name, qty: p.qty_milli ? p.qty_milli / 1000 : 1, unit: (p.avg_cents || 0) / 100, service_kind: 'preventiva', catalog_id: p.catalog_id ?? '', stock_item_id: p.stock_item_id ?? '', expense_group_id: p.expense_group_id ?? '', pm_item_id: p.id })),
  ];
  return setItemsFull(cid, actor, w.id, all);
}

// ---------- financeiro da OS ----------
export function setPayments(cid, actor, id, b = {}) {
  editor(actor);
  const w = woOf(cid, actor, id);
  if (w.maint_type === 'interna') throw fail('OS_INTERNA', 'OS interna não gera pagamento');
  if (w.status === 'cancelada') throw fail('SITUACAO_INVALIDA', 'OS cancelada', 409);
  if (B.liveDrafts(cid, 'os', w.id).length) throw fail('JA_GERADO', 'Pagamentos já gerados: descarte os rascunhos antes de mudar as formas de pagamento', 409);
  const list = (Array.isArray(b.payments) ? b.payments : []).slice(0, 20).map((p, i) => {
    const method = enumOf(B.METHODS, p.method, `Forma ${i + 1}`, null); if (!method) throw fail('SEM_FORMA', `Forma ${i + 1}: escolha a forma de pagamento`);
    const amt = cents(p.value, `Forma ${i + 1}: valor`, { allowZero: false }); if (amt == null) throw fail('VALOR_INVALIDO', `Forma ${i + 1}: informe o valor`);
    const n = Math.round(Number(p.installments || 1)); if (!(n >= 1 && n <= 60)) throw fail('PARCELAS_INVALIDAS', `Forma ${i + 1}: parcelas de 1 a 60`);
    const iv = Math.round(Number(p.interval_days || 0)); if (!(iv >= 0 && iv <= 365)) throw fail('INTERVALO_INVALIDO', `Forma ${i + 1}: intervalo inválido`);
    return { method, amt, n, iv, wk: enumOf(B.WEEKEND, p.weekend, `Forma ${i + 1}: fim de semana`, 'manter'), note: txt(p.note, 300) };
  });
  const t = now();
  db.transaction(() => {
    db.prepare('UPDATE p170_os_payments SET removed_at = ?, removed_by = ? WHERE work_order_id = ? AND removed_at IS NULL').run(t, uid(actor), w.id);
    for (const p of list) db.prepare('INSERT INTO p170_os_payments (work_order_id, method, amount_cents, installments, interval_days, weekend, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(w.id, p.method, p.amt, p.n, p.iv, p.wk, p.note, uid(actor), t);
    const v = {};
    if (b.fin_ref_date !== undefined) v.fin_ref_date = date(b.fin_ref_date, 'Data de referência');
    if (b.fin_first_due !== undefined) v.fin_first_due = date(b.fin_first_due, '1º vencimento');
    if (Object.keys(v).length) db.prepare(`UPDATE fleet_work_orders SET ${Object.keys(v).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(v), w.id);
  })();
  logWo(w.id, actor, `Financeiro da OS: ${list.length} forma(s) de pagamento, total ${B.brl(list.reduce((a, p) => a + p.amt, 0))}`);
  audit(cid, who(actor), 'manutencao.os_pagamentos', 'fleet_work_order', w.id, { formas: list.length });
  return osExtra(cid, actor, w.id);
}
/** Rascunhos de contas a pagar da OS externa (somente aprovada, em execução ou concluída). */
export function generatePayables(cid, actor, id) {
  editor(actor);
  const w = woOf(cid, actor, id);
  if (w.maint_type === 'interna') throw fail('OS_INTERNA', 'OS interna não gera pagamento');
  if (!['aprovada', 'em_execucao', 'concluida'].includes(w.status)) throw fail('SITUACAO_INVALIDA', 'Gere os pagamentos depois de aprovar o orçamento', 409);
  if (w.fin_entry_id) throw fail('JA_LANCADA', 'Esta OS já tem conta a pagar lançada na conclusão', 409);
  if (B.liveDrafts(cid, 'os', w.id).length) throw fail('JA_GERADO', 'Pagamentos já gerados (veja os rascunhos)', 409);
  const pays = paymentsOf(w.id); if (!pays.length) throw fail('SEM_FORMA', 'Inclua as formas de pagamento');
  const doc = docOf(w.supplier_doc); if (!doc) throw fail('SEM_CNPJ', 'A oficina precisa de CNPJ/CPF para gerar a conta a pagar');
  const first = w.fin_first_due || w.fin_ref_date; if (!first) throw fail('SEM_VENCIMENTO', 'Informe a data de referência ou o 1º vencimento');
  const list = []; let seq = 0;
  for (const p of pays) for (const x of B.installments({ total: p.amount_cents, n: p.installments, first_due: first, interval_days: p.interval_days, weekend: p.weekend })) {
    seq += 1;
    list.push({ seq, label: `${B.METHODS[p.method]} ${x.seq}/${p.installments}`, audience: 'fornecedor', doc, name: w.supplier_name, description: `Manutenção ${os.osNumber(w.number)} · ${w.plate} — ${x.seq}/${p.installments}`, amount_cents: x.amount_cents, due_date: x.due_date, method: p.method, plate: w.plate });
  }
  B.createDrafts(cid, actor, 'os', w.id, list);
  logWo(w.id, actor, `Pagamentos gerados como RASCUNHO (${list.length}) — aguardam aprovação no Financeiro`);
  return osExtra(cid, actor, w.id);
}

// ---------- OS → compra, liberar faturamento, replicar, saída ----------
export function generatePurchase(cid, actor, id, b = {}) {
  editor(actor);
  const w = woOf(cid, actor, id);
  if (!['aberta', 'orcamento', 'aprovada', 'em_execucao'].includes(w.status)) throw fail('SITUACAO_INVALIDA', 'OS encerrada', 409);
  if (w.maint_type === 'interna' && !flag(b.force)) throw fail('OS_INTERNA', 'OS interna usa material próprio. Para comprar mesmo assim, confirme (force).');
  const items = itemsOf(w.id); if (!items.length) throw fail('SEM_ITENS', 'A OS não tem itens');
  const open = db.prepare("SELECT id FROM purchases WHERE company_id = ? AND work_order_id = ? AND status NOT IN ('cancelada','encerrada','recebida')").get(cid, w.id);
  if (open && !flag(b.force)) throw fail('JA_TEM_COMPRA', 'Já existe requisição em andamento para esta OS', 409);
  const p = compras.createPurchase(cid, actor, {
    title: `${os.osNumber(w.number)} · ${w.plate} — ${String(w.problem).slice(0, 120)}`, notes: `Gerada da ordem de serviço ${os.osNumber(w.number)}.`, unit_id: b.unit_id,
    items: items.map((i) => ({ item_id: i.stock_item_id || undefined, description: i.stock_item_id ? undefined : i.description, qty: i.qty_milli / 1000, unit: (i.unit_cents - (i.discount_cents || 0)) / 100 })),
  });
  db.prepare('UPDATE purchases SET work_order_id = ?, vehicle_id = ? WHERE id = ?').run(w.id, w.vehicle_id, p.id);
  for (const [k, i] of items.entries()) if (i.expense_group_id) db.prepare('UPDATE purchase_items SET expense_group_id = ? WHERE purchase_id = ? AND removed_at IS NULL AND position = ?').run(i.expense_group_id, p.id, k);
  logWo(w.id, actor, `Requisição de compra RQ-${String(p.number).padStart(5, '0')} gerada com ${items.length} item(ns)`);
  audit(cid, who(actor), 'manutencao.os_compra', 'fleet_work_order', w.id, { purchase_id: p.id });
  return { purchase_id: p.id, number: p.number, ...osExtra(cid, actor, w.id) };
}
export function releaseBilling(cid, actor, id) {
  requirePerm(actor, 'manutencao.aprovar', 'Só quem aprova manutenção (pessoa) libera a OS para faturamento');
  const w = woOf(cid, actor, id);
  if (w.status !== 'concluida') throw fail('SITUACAO_INVALIDA', 'Feche (conclua) a OS antes de liberar para faturamento', 409);
  if (w.billing_released_at) throw fail('JA_LIBERADA', 'OS já liberada', 409);
  const t = totals(w, itemsOf(w.id));
  if (!(t.reembolsavel_cents > 0)) throw fail('SEM_REEMBOLSAVEL', 'Só se libera para faturamento OS com item reembolsável');
  db.prepare('UPDATE fleet_work_orders SET billing_released_at = ?, billing_released_by = ?, updated_at = ? WHERE id = ?').run(now(), uid(actor), now(), w.id);
  logWo(w.id, actor, `Liberada para faturamento (reembolsável ${B.brl(t.reembolsavel_cents)})`);
  audit(cid, who(actor), 'manutencao.os_liberada_faturamento', 'fleet_work_order', w.id, { reembolsavel_cents: t.reembolsavel_cents });
  return osExtra(cid, actor, w.id);
}
/** Itens reembolsáveis (para o Faturamento — frente 168 — faturar). Só lê. */
export function reimbursables(cid, actor, { released = '1' } = {}) {
  viewer(actor);
  const scope = scopeOf(actor, cid);
  return db.prepare(`SELECT w.id AS work_order_id, w.number, w.plate, w.vehicle_id, w.contract_id, w.contract_ref, w.billing_released_at, i.id AS item_id, i.description, i.qty_milli, i.total_cents, i.reimburse_cents
    FROM fleet_work_order_items i JOIN fleet_work_orders w ON w.id = i.work_order_id
    WHERE w.company_id = ? AND i.removed_at IS NULL AND i.reimbursable = 1 AND w.status != 'cancelada' ${released === '1' ? 'AND w.billing_released_at IS NOT NULL' : ''} ORDER BY w.id, i.position`).all(cid)
    .filter((r) => vehicleInScope(cid, scope, r.vehicle_id))
    .map((r) => ({ ...r, code: os.osNumber(r.number), valor_reembolso_cents: r.reimburse_cents ?? r.total_cents }));
}
export function replicate(cid, actor, id) {
  editor(actor);
  const w = woOf(cid, actor, id);
  const nw = os.createOrder(cid, actor, { vehicle_id: w.vehicle_id, kind: w.kind, problem: w.problem, supplier_id: w.supplier_id || undefined, supplier_name: w.supplier_id ? undefined : w.supplier_name, supplier_doc: w.supplier_id ? undefined : w.supplier_doc, notes: w.notes });
  const items = itemsOf(w.id);
  if (items.length) setItemsFull(cid, actor, nw.id, items.map((i) => ({ product_type: i.kind === 'servico' ? 'servico' : 'material', description: i.description, qty: i.qty_milli / 1000, unit: i.unit_cents / 100, service_kind: i.service_kind, catalog_id: i.catalog_id ?? '', stock_item_id: i.stock_item_id ?? '', expense_group_id: i.expense_group_id ?? '', discount: (i.discount_cents || 0) / 100, reimbursable: i.reimbursable, reimburse: i.reimburse_cents == null ? '' : i.reimburse_cents / 100, notes: i.item_notes ?? '' })));
  db.prepare('UPDATE fleet_work_orders SET maint_type = ?, entity_id = ?, responsible_user_id = ?, replicated_from = ? WHERE id = ?').run(w.maint_type, w.entity_id, w.responsible_user_id, w.id, nw.id);
  logWo(nw.id, actor, `Replicada da ${os.osNumber(w.number)}`);
  audit(cid, who(actor), 'manutencao.os_replicada', 'fleet_work_order', nw.id, { de: w.id });
  return osExtra(cid, actor, nw.id);
}
export function createExitAuth(cid, actor, b = {}) {
  if (!can(actor, 'manutencao.editar') && !can(actor, 'frota.editar')) throw new PermissionError('Sem permissão para autorizar a saída do veículo');
  const v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(b.vehicle_id), cid);
  if (!v || !vehicleInScope(cid, scopeOf(actor, cid), v.id)) throw fail('VEICULO_INVALIDO', 'Escolha o veículo', 404);
  const motive = enumOf(EXIT_MOTIVES, b.motive, 'Motivo', null); if (!motive) throw fail('SEM_MOTIVO', 'Escolha o motivo da saída');
  const by = txt(b.authorized_by_name, 120) || actor?.user?.name; if (!by) throw fail('SEM_AUTORIZADOR', 'Informe quem autorizou');
  const sdoc = b.supplier_doc ? docOf(b.supplier_doc) : null; if (b.supplier_doc && !sdoc) throw fail('DOC_INVALIDO', 'CNPJ/CPF do fornecedor inválido');
  const wo = b.work_order_id ? woOf(cid, actor, b.work_order_id).id : null;
  const fuel = b.fuel_eighths === '' || b.fuel_eighths == null ? null : Math.round(Number(b.fuel_eighths));
  if (fuel != null && !(fuel >= 0 && fuel <= 8)) throw fail('COMBUSTIVEL_INVALIDO', 'Combustível em oitavos (0 a 8)');
  const km = b.km === '' || b.km == null ? null : Math.round(Number(String(b.km).replace(/\D/g, '')));
  const time = b.exit_time ? String(b.exit_time).slice(0, 5) : null; if (time && !/^\d{2}:\d{2}$/.test(time)) throw fail('HORA_INVALIDA', 'Hora inválida (HH:MM)');
  const id = Number(db.prepare(`INSERT INTO p170_exit_authorizations (company_id, vehicle_id, plate, work_order_id, disposal_id, motive, authorized_by_name, supplier_name, supplier_doc, exit_date, exit_time, km, fuel_eighths, note, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, v.id, v.plate, wo, b.disposal_id ? Number(b.disposal_id) : null, motive, by, txt(b.supplier_name, 160), sdoc, date(b.exit_date, 'Data da saída') || B.today(), time, km, fuel, txt(b.note, 500), uid(actor), now()).lastInsertRowid);
  audit(cid, who(actor), 'frota.autorizacao_saida', 'fleet_vehicle', v.id, { id, motive });
  return db.prepare('SELECT * FROM p170_exit_authorizations WHERE id = ?').get(id);
}
export function listExitAuths(cid, actor, { vehicle_id = '' } = {}) {
  if (!can(actor, 'manutencao.ver') && !can(actor, 'frota.ver')) throw new PermissionError('Sem permissão');
  const scope = scopeOf(actor, cid);
  // 222 (P-221a): escopo de unidade na consulta (antes do corte de 500); a contagem viaja com a lista
  const rows = comTeto(`SELECT * FROM p170_exit_authorizations WHERE company_id = ? ${vehicle_id ? 'AND vehicle_id = ?' : ''}${vehicleRecordScopeSql(scope, 'p170_exit_authorizations')} ORDER BY id DESC`, vehicle_id ? [cid, Number(vehicle_id)] : [cid], 500);
  return levarTeto(rows, rows.filter((x) => vehicleInScope(cid, scope, x.vehicle_id)).map((x) => ({ ...x, motive_label: EXIT_MOTIVES[x.motive] })));
}
/**
 * 195 (P-192e): busca da OS pelo que a pessoa conhece — o NÚMERO da OS ("OS-00012", "os 12" ou "12") ou a PLACA do carro
 * ("ABC1D23", com ou sem traço). A tela de Patrimônio da frota › OS pedia o número interno (id) do registro.
 * Devolve até 20 OS (as mais novas primeiro), só dos carros que a pessoa pode ver (escopo de unidade).
 */
export function searchOs(cid, actor, q = '') {
  viewer(actor);
  const raw = String(q || '').trim();
  if (!raw) throw fail('BUSCA_VAZIA', 'Informe o número da OS (ex.: OS-00012) ou a placa do carro');
  const scope = scopeOf(actor, cid);
  const shape = (w) => ({ id: w.id, code: os.osNumber(w.number), number: w.number, plate: w.plate, status: w.status, status_label: os.STATUS[w.status] || w.status, kind_label: os.KINDS[w.kind] || w.kind, opened_date: w.opened_date, supplier_name: w.supplier_name || null });
  const visiveis = (rows) => rows.filter((w) => vehicleInScope(cid, scope, w.vehicle_id)).slice(0, 20).map(shape);
  const mNum = raw.match(/^(?:os)?[\s\-nº°.#]*0*(\d{1,9})$/i);
  if (mNum) return { por: 'numero', list: visiveis(db.prepare('SELECT * FROM fleet_work_orders WHERE company_id = ? AND number = ?').all(cid, Number(mNum[1]))) };
  const placa = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (placa.length < 3) throw fail('BUSCA_CURTA', 'Informe o número da OS (ex.: OS-00012) ou pelo menos 3 letras/números da placa');
  return { por: 'placa', list: visiveis(db.prepare("SELECT * FROM fleet_work_orders WHERE company_id = ? AND replace(upper(plate), '-', '') LIKE ? ORDER BY number DESC LIMIT 200").all(cid, `%${placa}%`)) };
}
const csvCell = (v) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s)) s = `'${s}`; /* 180: sem fórmula no Excel */ return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function reportCsv(cid, actor, { from = '', to = '' } = {}) {
  viewer(actor);
  const f = date(from, 'De') || '0000-01-01'; const t = date(to, 'Até') || '9999-12-31';
  const scope = scopeOf(actor, cid);
  const rows = db.prepare(`SELECT w.*, (SELECT COALESCE(SUM(CASE WHEN reimbursable = 1 THEN COALESCE(reimburse_cents, total_cents) END), 0) FROM fleet_work_order_items i WHERE i.work_order_id = w.id AND i.removed_at IS NULL) AS reemb
    FROM fleet_work_orders w WHERE w.company_id = ? AND w.opened_date BETWEEN ? AND ? ORDER BY w.number`).all(cid, f, t).filter((w) => vehicleInScope(cid, scope, w.vehicle_id));
  const head = ['OS', 'Abertura', 'Placa', 'Tipo', 'Interna/Externa', 'Situação', 'Oficina', 'Nº documento', 'Nº doc. fiscal', 'Total orçamento', 'Custo final', 'Reembolsável', 'Liberada p/ faturamento'];
  const lines = rows.map((w) => [os.osNumber(w.number), String(w.opened_date || '').slice(0, 10).split('-').reverse().join('/') /* 200 (P-199c): dd/mm/aaaa */, w.plate, os.KINDS[w.kind], w.maint_type, os.STATUS[w.status], w.supplier_name, w.doc_number, w.fiscal_doc_number,
    (w.total_cents / 100).toFixed(2).replace('.', ','), w.final_cost_cents == null ? '' : (w.final_cost_cents / 100).toFixed(2).replace('.', ','), (w.reemb / 100).toFixed(2).replace('.', ','), w.billing_released_at ? 'sim' : 'não'].map(csvCell).join(';'));
  return `\ufeff${head.join(';')}\n${lines.join('\n')}\n`;
}
