// ---------------------------------------------------------------------------
// FRENTE 170 — GESTÃO DE ENDIVIDAMENTO DA FROTA (contratos de alienação / financiamento). Paridade com o manual LOCAVIA
// "25 - Contrato de Alienação":
//  - Tipos de alienação (CDC, leasing, empréstimo… — a empresa cadastra): natureza de gastos principal e de juros,
//    "antecipa vencimento de fim de semana para sexta" e "não exigir placa".
//  - Contrato: CNPJ do grupo (legal_entities), tipo, nº, situação, amortização Price/SAC; entrada (fornecedor, tipo de
//    documento, valor); residual (tipo de documento, valor, vencimento); parcelas balão; parcelas (instituição, nº,
//    início, término, 1º vencimento, forma de pagamento, tipo de documento, valor da parcela); totalizadores (IOF,
//    outras despesas, garantia, financiado líquido/bruto, juros, taxa mensal); objetos do contrato (um ou vários
//    veículos, em lote, com valor e tipo financiado/garantia); naturezas principal/juros/IOF/outras; observações; anexos.
//  - Simulação (Price ou SAC) com parcela, juros, amortização, balão e saldo. Taxa mensal informada, ou calculada a
//    partir do valor da parcela (Price).
//  - "Gerar pagamentos": cria RASCUNHOS de contas a pagar (entrada, parcelas, balões, residual) — só viram contas a pagar
//    quando uma pessoa com financeiro.aprovar_rascunhos aprova (src/frota/p170-base.js). Reabrir descarta os rascunhos
//    pendentes; se já houver parcela aprovada, recusa até ela ser cancelada no Financeiro. Quitação antecipada gera o
//    rascunho do valor de quitação. Nada é apagado.
//  - Aba "Alienação" do veículo: GET /veiculos/:id/alienacao. Relatório de endividamento por instituição.
// Permissões: frota.alienacao (HUMAN_ONLY) para ver e cadastrar; financeiro.aprovar_rascunhos para aprovar.
// Documentação: docs/PATRIMONIO-FROTA-170.md
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from '../db.js';
import { preparada as pq } from '../core/preparada.js'; // 225: consulta preparada uma vez
import { migration } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { requirePerm, PermissionError } from '../core/permissions.js';
import { encrypt, decrypt, sniffMime } from '../crm/documents.js';
import { scopeOf, vehicleInScope } from '../core/escopo.js';
import { comTeto, levarTeto } from '../core/lista-teto.js'; // 222 (P-221a): a lista de contratos informa o total do filtro
import { docOf, updateEntry } from '../financeiro.js';
import './store.js';
import './rentabilidade.js'; // purchase_cents / purchase_date (037)
import * as B from './p170-base.js';

const { fail, txt, longTxt, flag, now, uid, who, cents, date, enumOf } = B;

migration('170_alienacao', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS p170_alien_types (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    nature_principal TEXT NOT NULL,        -- natureza de gastos (plano de contas / grupo) do principal
    nature_interest TEXT NOT NULL,         -- natureza de gastos dos juros
    weekend_friday INTEGER NOT NULL DEFAULT 0, -- antecipa vencimento de fim de semana para sexta-feira
    plate_optional INTEGER NOT NULL DEFAULT 0, -- não exigir placa ao cadastrar alienação
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_p170_alien_types ON p170_alien_types(company_id, name);
  CREATE TABLE IF NOT EXISTS p170_alien_contracts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entity_id INTEGER,                     -- CNPJ do grupo (legal_entities) — "Empresa"
    type_id INTEGER NOT NULL,
    number TEXT NOT NULL,                  -- nº do contrato na instituição
    status TEXT NOT NULL DEFAULT 'aberto', -- aberto | pagamento_gerado | quitado | encerrado | cancelado
    amortization TEXT NOT NULL DEFAULT 'price', -- price | sac
    has_down INTEGER NOT NULL DEFAULT 0, down_supplier_doc TEXT, down_supplier_name TEXT, down_doc_type_id INTEGER, down_cents INTEGER, down_due TEXT,
    has_residual INTEGER NOT NULL DEFAULT 0, residual_doc_type_id INTEGER, residual_cents INTEGER, residual_due TEXT,
    supplier_doc TEXT, supplier_name TEXT, -- instituição financeira (credor)
    n_installments INTEGER, start_date TEXT, end_date TEXT, first_due TEXT,
    payment_method TEXT, doc_type_id INTEGER, installment_cents INTEGER,
    rate_ppm INTEGER,                      -- taxa mensal (1% = 10000)
    iof_cents INTEGER NOT NULL DEFAULT 0, other_cents INTEGER NOT NULL DEFAULT 0, guarantee_cents INTEGER NOT NULL DEFAULT 0,
    nature_principal TEXT, nature_interest TEXT, nature_iof TEXT, nature_other TEXT,
    notes TEXT,
    generated_at INTEGER, generated_by INTEGER,
    payoff_date TEXT, payoff_cents INTEGER, payoff_note TEXT, payoff_by INTEGER, payoff_at INTEGER,
    cancel_reason TEXT, canceled_by INTEGER, canceled_at INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_p170_alien_c ON p170_alien_contracts(company_id, status);
  CREATE TABLE IF NOT EXISTS p170_alien_balloons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contract_id INTEGER NOT NULL REFERENCES p170_alien_contracts(id),
    n INTEGER NOT NULL,                    -- nº da parcela balão (em qual mês do contrato)
    due_date TEXT NOT NULL, amount_cents INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS p170_alien_vehicles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contract_id INTEGER NOT NULL REFERENCES p170_alien_contracts(id),
    vehicle_id INTEGER, plate TEXT, model TEXT,
    role TEXT NOT NULL DEFAULT 'financiado', -- financiado | garantia (garantia adicional)
    value_cents INTEGER NOT NULL DEFAULT 0,
    added_by INTEGER, added_at INTEGER NOT NULL,
    removed_at INTEGER, removed_by INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_p170_alien_v ON p170_alien_vehicles(vehicle_id);
  CREATE TABLE IF NOT EXISTS p170_alien_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contract_id INTEGER NOT NULL REFERENCES p170_alien_contracts(id),
    file TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
    user_id INTEGER, at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS p170_alien_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contract_id INTEGER NOT NULL, user_id INTEGER, body TEXT NOT NULL, at INTEGER NOT NULL
  );`);
});

export const STATUS = { aberto: 'Aberto', pagamento_gerado: 'Pagamento gerado', quitado: 'Quitado', encerrado: 'Encerrado', cancelado: 'Cancelado' };
export const AMORT = { price: 'Price (parcelas fixas)', sac: 'SAC (parcelas decrescentes)' };
export const ROLES = { financiado: 'Financiado', garantia: 'Garantia adicional' };
const DIR = path.join(DATA_DIR, 'alienacao');
const MAX_FILE = 10 * 1024 * 1024;
const FILE_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

const manager = (actor) => requirePerm(actor, 'frota.alienacao', 'Só quem gerencia contratos de alienação (pessoa) mexe nesta tela');
const log = (id, actor, body) => db.prepare('INSERT INTO p170_alien_log (contract_id, user_id, body, at) VALUES (?, ?, ?, ?)').run(id, uid(actor), body, now());
const restrictedBlock = (actor, cid) => { if (scopeOf(actor, cid)) throw new PermissionError('Funcionário restrito às suas unidades não usa a gestão de endividamento'); };

// ---------- tipos ----------
export function listTypes(cid, actor) { manager(actor); return db.prepare('SELECT * FROM p170_alien_types WHERE company_id = ? ORDER BY active DESC, name').all(cid); }
export function saveType(cid, actor, id, b = {}) {
  manager(actor);
  const name = txt(b.name, 80); if (!name) throw fail('SEM_DESCRICAO', 'Descrição do tipo (ex.: CDC, Leasing, Empréstimo)');
  const np = txt(b.nature_principal, 120); const ni = txt(b.nature_interest, 120);
  if (!np || !ni) throw fail('SEM_NATUREZA', 'Informe a natureza de gastos do principal e a dos juros');
  const vals = { name, nature_principal: np, nature_interest: ni, weekend_friday: flag(b.weekend_friday), plate_optional: flag(b.plate_optional), active: b.active === undefined ? 1 : flag(b.active) };
  const t = now();
  try {
    if (id) {
      const cur = db.prepare('SELECT id FROM p170_alien_types WHERE id = ? AND company_id = ?').get(Number(id), cid);
      if (!cur) throw fail('NAO_ENCONTRADO', 'Tipo não encontrado', 404);
      db.prepare(`UPDATE p170_alien_types SET ${Object.keys(vals).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(vals), t, cur.id);
      audit(cid, who(actor), 'alienacao.tipo_editado', 'p170_alien_types', cur.id, vals);
      return db.prepare('SELECT * FROM p170_alien_types WHERE id = ?').get(cur.id);
    }
    const nid = Number(db.prepare(`INSERT INTO p170_alien_types (company_id, ${Object.keys(vals).join(', ')}, created_at, updated_at) VALUES (?, ${Object.keys(vals).map(() => '?').join(', ')}, ?, ?)`).run(cid, ...Object.values(vals), t, t).lastInsertRowid);
    audit(cid, who(actor), 'alienacao.tipo_criado', 'p170_alien_types', nid, vals);
    return db.prepare('SELECT * FROM p170_alien_types WHERE id = ?').get(nid);
  } catch (e) { if (/UNIQUE/.test(e.message)) throw fail('DUPLICADO', 'Já existe um tipo com essa descrição', 409); throw e; }
}

// ---------- contrato ----------
const rowOf = (cid, id) => { const c = db.prepare('SELECT * FROM p170_alien_contracts WHERE id = ? AND company_id = ?').get(Number(id), cid); if (!c) throw fail('NAO_ENCONTRADO', 'Contrato não encontrado', 404); return c; };
const typeOf = (cid, id) => { const t = db.prepare('SELECT * FROM p170_alien_types WHERE id = ? AND company_id = ?').get(Number(id), cid); if (!t) throw fail('TIPO_INVALIDO', 'Escolha o tipo de alienação (cadastre em Tipos)'); return t; };
const vehiclesOf = (id) => pq('SELECT * FROM p170_alien_vehicles WHERE contract_id = ? AND removed_at IS NULL ORDER BY id').all(id); // 225 (P-224a): preparada uma vez (a lista do restrito chama por contrato); entra pelo índice idx225_alien_v_contract
const balloonsOf = (id) => db.prepare('SELECT * FROM p170_alien_balloons WHERE contract_id = ? ORDER BY n').all(id);
/** 181: funcionário restrito às suas unidades só alcança contrato cujos veículos são todos das unidades dele (a mesma regra de contractDetail): fora disso, 404. */
function scopedRowOf(cid, actor, id) {
  const c = rowOf(cid, id);
  const scope = scopeOf(actor, cid);
  if (scope && vehiclesOf(c.id).some((v) => v.vehicle_id && !vehicleInScope(cid, scope, v.vehicle_id))) throw fail('NAO_ENCONTRADO', 'Contrato não encontrado', 404);
  return c;
}

function cleanContract(cid, b, cur = null) {
  const v = {};
  const has = (k) => b[k] !== undefined;
  if (has('entity_id')) v.entity_id = b.entity_id ? (db.prepare('SELECT id FROM legal_entities WHERE id = ? AND company_id = ?').pluck().get(Number(b.entity_id), cid) ?? (() => { throw fail('EMPRESA_INVALIDA', 'Empresa (CNPJ) inválida'); })()) : null;
  if (has('type_id')) v.type_id = typeOf(cid, b.type_id).id;
  if (has('number')) { v.number = txt(b.number, 60); if (!v.number) throw fail('SEM_NUMERO', 'Informe o nº do contrato'); }
  if (has('amortization')) v.amortization = enumOf(AMORT, b.amortization, 'Tipo de amortização', 'price');
  if (has('has_down')) v.has_down = flag(b.has_down);
  if (has('down_supplier_doc')) v.down_supplier_doc = b.down_supplier_doc ? (docOf(b.down_supplier_doc) || (() => { throw fail('DOC_INVALIDO', 'Fornecedor da entrada: CNPJ/CPF inválido'); })()) : null;
  if (has('down_supplier_name')) v.down_supplier_name = txt(b.down_supplier_name, 160);
  if (has('down_doc_type_id')) v.down_doc_type_id = B.auxId('p170_doc_types', cid, b.down_doc_type_id, 'Tipo de documento da entrada');
  if (has('down_value')) v.down_cents = cents(b.down_value, 'Valor da entrada');
  if (has('down_due')) v.down_due = date(b.down_due, 'Vencimento da entrada');
  if (has('has_residual')) v.has_residual = flag(b.has_residual);
  if (has('residual_doc_type_id')) v.residual_doc_type_id = B.auxId('p170_doc_types', cid, b.residual_doc_type_id, 'Tipo de documento do residual');
  if (has('residual_value')) v.residual_cents = cents(b.residual_value, 'Valor residual');
  if (has('residual_due')) v.residual_due = date(b.residual_due, 'Vencimento do residual');
  if (has('supplier_doc')) v.supplier_doc = b.supplier_doc ? (docOf(b.supplier_doc) || (() => { throw fail('DOC_INVALIDO', 'Instituição financeira: CNPJ inválido'); })()) : null;
  if (has('supplier_name')) v.supplier_name = txt(b.supplier_name, 160);
  if (has('n_installments')) { const n = Math.round(Number(b.n_installments)); if (b.n_installments !== '' && b.n_installments != null && (!(n >= 1) || n > 360)) throw fail('PARCELAS_INVALIDAS', 'Número de parcelas: de 1 a 360'); v.n_installments = b.n_installments === '' || b.n_installments == null ? null : n; }
  for (const [k, l] of [['start_date', 'Início'], ['end_date', 'Término'], ['first_due', '1º vencimento']]) if (has(k)) v[k] = date(b[k], l);
  if (has('payment_method')) v.payment_method = enumOf(B.METHODS, b.payment_method, 'Forma de pagamento', null);
  if (has('doc_type_id')) v.doc_type_id = B.auxId('p170_doc_types', cid, b.doc_type_id, 'Tipo de documento das parcelas');
  if (has('installment_value')) v.installment_cents = cents(b.installment_value, 'Valor da parcela');
  if (has('rate')) v.rate_ppm = B.ratePpm(b.rate, 'Taxa mensal');
  for (const [k, l] of [['iof_value', 'IOF'], ['other_value', 'Outras despesas'], ['guarantee_value', 'Valor da garantia']]) if (has(k)) v[k.replace('_value', '_cents')] = cents(b[k], l) ?? 0;
  for (const k of ['nature_principal', 'nature_interest', 'nature_iof', 'nature_other']) if (has(k)) v[k] = txt(b[k], 120);
  if (has('notes')) v.notes = longTxt(b.notes, 4000);
  const m = { ...(cur || {}), ...v };
  if (m.start_date && m.end_date && m.end_date < m.start_date) throw fail('DATA_INVALIDA', 'O término é antes do início');
  return v;
}

export function createContract(cid, actor, b = {}) {
  manager(actor); restrictedBlock(actor, cid);
  if (!b.type_id) throw fail('TIPO_INVALIDO', 'Escolha o tipo de alienação');
  if (!txt(b.number)) throw fail('SEM_NUMERO', 'Informe o nº do contrato');
  const v = cleanContract(cid, b);
  const t = now();
  const cols = { company_id: cid, ...v, created_by: uid(actor), created_at: t, updated_at: t };
  // 181: tudo ou nada — balão ou veículo inválido não deixa um contrato pela metade (a pessoa corrige, reenvia e não nasce contrato em dobro)
  const id = db.transaction(() => {
    const nid = Number(db.prepare(`INSERT INTO p170_alien_contracts (${Object.keys(cols).join(', ')}) VALUES (${Object.keys(cols).map(() => '?').join(', ')})`).run(...Object.values(cols)).lastInsertRowid);
    if (Array.isArray(b.balloons)) setBalloons(cid, actor, nid, b.balloons, { silent: true });
    if (Array.isArray(b.vehicles)) addVehicles(cid, actor, nid, { vehicles: b.vehicles }, { silent: true });
    log(nid, actor, `Contrato ${v.number} cadastrado`);
    audit(cid, who(actor), 'alienacao.contrato_criado', 'p170_alien_contracts', nid, { number: v.number });
    return nid;
  })();
  return contractDetail(cid, actor, id);
}
const editable = (c) => { if (c.status !== 'aberto') throw fail('SITUACAO_INVALIDA', c.status === 'pagamento_gerado' ? 'Pagamentos já gerados: reabra o contrato para alterar' : `Contrato ${STATUS[c.status].toLowerCase()} não se altera`, 409); };
export function updateContract(cid, actor, id, b = {}) {
  manager(actor); restrictedBlock(actor, cid);
  const c = rowOf(cid, id); editable(c);
  const v = cleanContract(cid, b, c);
  if (Object.keys(v).length) db.prepare(`UPDATE p170_alien_contracts SET ${Object.keys(v).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(v), now(), c.id);
  if (Array.isArray(b.balloons)) setBalloons(cid, actor, c.id, b.balloons, { silent: true });
  log(c.id, actor, `Contrato alterado (${Object.keys(v).join(', ') || 'balões'})`);
  audit(cid, who(actor), 'alienacao.contrato_editado', 'p170_alien_contracts', c.id, { campos: Object.keys(v) });
  return contractDetail(cid, actor, c.id);
}
export function setBalloons(cid, actor, id, list, { silent = false } = {}) {
  manager(actor);
  const c = scopedRowOf(cid, actor, id); editable(c);
  // 181: lista malformada (não é lista, item vazio) responde 400 em português, não o erro interno
  if (list != null && !Array.isArray(list)) throw fail('BALAO_INVALIDO', 'Parcelas balão: envie a lista de parcelas');
  const rows = (list || []).slice(0, 60).map((x, i) => {
    if (!x || typeof x !== 'object') throw fail('BALAO_INVALIDO', `Parcela balão ${i + 1}: informe o nº da parcela, o vencimento e o valor`);
    const n = Math.round(Number(x.n)); if (!(n >= 1)) throw fail('BALAO_INVALIDO', `Parcela balão ${i + 1}: informe o nº da parcela`);
    const due = date(x.due_date, `Parcela balão ${i + 1}: vencimento`, { required: true });
    const amt = cents(x.value ?? (x.amount_cents != null ? x.amount_cents / 100 : null), `Parcela balão ${i + 1}: valor`, { allowZero: false });
    if (amt == null) throw fail('VALOR_INVALIDO', `Parcela balão ${i + 1}: informe o valor`);
    return { n, due, amt };
  });
  db.transaction(() => {
    db.prepare('DELETE FROM p170_alien_balloons WHERE contract_id = ?').run(c.id); // contrato ainda aberto: a lista é rascunho do próprio contrato
    for (const r of rows) db.prepare('INSERT INTO p170_alien_balloons (contract_id, n, due_date, amount_cents) VALUES (?, ?, ?, ?)').run(c.id, r.n, r.due, r.amt);
  })();
  if (!silent) { log(c.id, actor, `Parcelas balão: ${rows.length}`); audit(cid, who(actor), 'alienacao.baloes', 'p170_alien_contracts', c.id, { qtd: rows.length }); }
  return balloonsOf(c.id);
}
/** Objetos do contrato: um ou vários veículos (em lote: vehicle_ids ou placas). Valor padrão = valor de compra do carro. */
export function addVehicles(cid, actor, id, b = {}, { silent = false } = {}) {
  manager(actor);
  const c = scopedRowOf(cid, actor, id); editable(c);
  const type = typeOf(cid, c.type_id);
  const list = Array.isArray(b.vehicles) ? b.vehicles : [b];
  const scope = scopeOf(actor, cid);
  const t = now(); const added = [];
  for (const [i, x] of list.slice(0, 500).entries()) {
    if (!x || typeof x !== 'object') throw fail('VEICULO_INVALIDO', `Linha ${i + 1}: informe o veículo`); // 181: item vazio na lista = 400 em português
    let veh = null;
    if (x.vehicle_id) veh = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(x.vehicle_id), cid);
    else if (x.plate) veh = db.prepare("SELECT * FROM fleet_vehicles WHERE company_id = ? AND plate = upper(replace(replace(?, '-', ''), ' ', ''))").get(cid, String(x.plate));
    if ((x.vehicle_id || x.plate) && !veh) throw fail('VEICULO_INVALIDO', `Linha ${i + 1}: veículo não encontrado`);
    if (veh && !vehicleInScope(cid, scope, veh.id)) throw fail('VEICULO_INVALIDO', `Linha ${i + 1}: veículo não encontrado`);
    if (!veh && !type.plate_optional) throw fail('SEM_PLACA', `Linha ${i + 1}: informe o veículo (o tipo de alienação exige placa)`);
    if (veh && db.prepare(`SELECT 1 FROM p170_alien_vehicles av JOIN p170_alien_contracts ac ON ac.id = av.contract_id
        WHERE av.vehicle_id = ? AND av.removed_at IS NULL AND ac.status IN ('aberto','pagamento_gerado') AND ac.id != ?`).get(veh.id, c.id)) throw fail('JA_ALIENADO', `${veh.plate}: já está em outro contrato de alienação ativo`, 409);
    if (veh && db.prepare('SELECT 1 FROM p170_alien_vehicles WHERE contract_id = ? AND vehicle_id = ? AND removed_at IS NULL').get(c.id, veh.id)) continue;
    const value = x.value !== undefined && x.value !== '' ? cents(x.value, `Linha ${i + 1}: valor`) : (veh?.purchase_cents ?? 0);
    const role = enumOf(ROLES, x.role, 'Tipo', 'financiado');
    const model = txt(x.model, 120) || (veh ? [veh.brand, veh.model, veh.version].filter(Boolean).join(' ') : null);
    added.push(Number(db.prepare('INSERT INTO p170_alien_vehicles (contract_id, vehicle_id, plate, model, role, value_cents, added_by, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(c.id, veh?.id ?? null, veh?.plate ?? txt(x.plate, 10), model, role, value || 0, uid(actor), t).lastInsertRowid));
  }
  if (!silent) { log(c.id, actor, `${added.length} veículo(s) incluído(s)`); audit(cid, who(actor), 'alienacao.veiculos', 'p170_alien_contracts', c.id, { qtd: added.length }); }
  return vehiclesOf(c.id);
}
export function removeVehicle(cid, actor, id, rowId) {
  manager(actor);
  const c = scopedRowOf(cid, actor, id); editable(c);
  const r = db.prepare('UPDATE p170_alien_vehicles SET removed_at = ?, removed_by = ? WHERE id = ? AND contract_id = ? AND removed_at IS NULL').run(now(), uid(actor), Number(rowId), c.id);
  if (!r.changes) throw fail('NAO_ENCONTRADO', 'Veículo não está no contrato', 404);
  log(c.id, actor, 'Veículo retirado do contrato'); audit(cid, who(actor), 'alienacao.veiculo_retirado', 'p170_alien_contracts', c.id, { row: Number(rowId) });
  return vehiclesOf(c.id);
}

/** Totalizadores e simulação (não grava nada). */
export function simulate(c, vehicles, balloons) {
  const financedVehicles = vehicles.filter((v) => v.role === 'financiado').reduce((a, v) => a + v.value_cents, 0);
  const guaranteeVehicles = vehicles.filter((v) => v.role === 'garantia').reduce((a, v) => a + v.value_cents, 0);
  const down = c.has_down ? (c.down_cents || 0) : 0;
  const residual = c.has_residual ? (c.residual_cents || 0) : 0;
  const net = Math.max(0, financedVehicles - down);
  const gross = net + (c.iof_cents || 0) + (c.other_cents || 0);
  const n = Math.min(B.MAX_N, c.n_installments || 0);
  const bl = balloons.map((x) => ({ n: x.n, cents: x.amount_cents }));
  const warnings = [];
  let rate = c.rate_ppm != null ? c.rate_ppm / 1e6 : null;
  if (rate == null && c.installment_cents && n && c.amortization === 'price') rate = B.impliedRate({ principal: gross, n, pmt: c.installment_cents, balloons: bl, residual });
  let rows = [];
  if (n && gross > 0 && rate != null) rows = B.schedule({ principal: gross, rate, n, system: c.amortization, balloons: bl, residual });
  else if (n && gross > 0) warnings.push('Informe a taxa mensal (ou o valor da parcela, no Price) para simular');
  if (rate === 0 && n) warnings.push('Taxa mensal zero: confira (o LOCAVIA exige taxa maior que zero)');
  const first = c.first_due || c.start_date;
  const type = c.type_id ? db.prepare('SELECT weekend_friday FROM p170_alien_types WHERE id = ?').get(c.type_id) : null;
  const wk = type?.weekend_friday ? 'antecipar' : 'manter';
  rows = rows.map((r) => ({ ...r, vencimento: first ? B.weekend(B.addMonths(first, r.n - 1), wk) : null }));
  // parcela informada × calculada (SAC informa a 1ª)
  if (c.installment_cents && rows.length && Math.abs(rows[0].parcela - c.installment_cents) > Math.max(100, c.installment_cents * 0.005)) warnings.push(`A parcela calculada (${B.brl(rows[0].parcela)}) difere da informada (${B.brl(c.installment_cents)}): confira taxa e valores`);
  const totalParcelas = rows.reduce((a, r) => a + r.parcela, 0);
  const juros = rows.reduce((a, r) => a + r.juros, 0);
  return {
    totals: { total_parcelas_cents: totalParcelas, iof_cents: c.iof_cents || 0, outras_cents: c.other_cents || 0, residual_cents: residual, entrada_cents: down,
      garantia_cents: (c.guarantee_cents || 0) + guaranteeVehicles, financiado_liquido_cents: net, financiado_bruto_cents: gross, juros_cents: juros,
      taxa_mensal_pct: rate == null ? null : Math.round(rate * 1e8) / 1e6, total_veiculos: vehicles.length, total_financiado_veiculos_cents: financedVehicles, total_garantia_adicional_cents: guaranteeVehicles },
    rows, warnings,
  };
}

export function contractDetail(cid, actor, id) {
  manager(actor);
  const c = rowOf(cid, id);
  const vehicles = vehiclesOf(c.id); const balloons = balloonsOf(c.id);
  const scope = scopeOf(actor, cid);
  if (scope && vehicles.some((v) => v.vehicle_id && !vehicleInScope(cid, scope, v.vehicle_id))) throw fail('NAO_ENCONTRADO', 'Contrato não encontrado', 404);
  const type = db.prepare('SELECT * FROM p170_alien_types WHERE id = ?').get(c.type_id);
  return {
    ...c, status_label: STATUS[c.status], amortization_label: AMORT[c.amortization], type, rate_pct: B.pct(c.rate_ppm),
    entity: c.entity_id ? db.prepare('SELECT id, razao, cnpj FROM legal_entities WHERE id = ?').get(c.entity_id) : null,
    vehicles, balloons, simulation: simulate(c, vehicles, balloons),
    drafts: B.draftsOf(cid, 'alienacao', c.id),
    files: db.prepare('SELECT id, name, mime, size, at FROM p170_alien_files WHERE contract_id = ? ORDER BY id').all(c.id),
    log: db.prepare('SELECT * FROM p170_alien_log WHERE contract_id = ? ORDER BY id DESC LIMIT 100').all(c.id),
  };
}
export function listContracts(cid, actor, { status = '', q = '' } = {}) {
  manager(actor);
  const where = ['c.company_id = ?']; const args = [cid];
  if (status && STATUS[status]) { where.push('c.status = ?'); args.push(status); }
  if (q) { where.push("(c.number LIKE ? OR c.supplier_name LIKE ? OR EXISTS (SELECT 1 FROM p170_alien_vehicles v WHERE v.contract_id = c.id AND v.removed_at IS NULL AND v.plate LIKE ?))"); args.push(`%${q}%`, `%${q}%`, `%${String(q).toUpperCase().replace(/[^A-Z0-9]/g, '')}%`); }
  const scope = scopeOf(actor, cid);
  // 222 (P-221a): a regra do restrito (todos os veículos do contrato são das unidades dele) entra na consulta, antes do corte de 500
  if (scope) {
    const ids = scope.map(Number).filter((n) => Number.isInteger(n) && n > 0);
    where.push(`NOT EXISTS (SELECT 1 FROM p170_alien_vehicles ev WHERE ev.contract_id = c.id AND ev.removed_at IS NULL AND ev.vehicle_id IS NOT NULL AND ev.vehicle_id <> 0
      AND ev.vehicle_id NOT IN (SELECT sv.id FROM fleet_vehicles sv WHERE sv.company_id = c.company_id AND sv.unit_id IN (${ids.length ? ids.join(',') : 'NULL'})))`);
  }
  const rows = comTeto(`SELECT c.*, t.name AS type_name, (SELECT GROUP_CONCAT(plate, ', ') FROM p170_alien_vehicles v WHERE v.contract_id = c.id AND v.removed_at IS NULL) AS plates
    FROM p170_alien_contracts c JOIN p170_alien_types t ON t.id = c.type_id WHERE ${where.join(' AND ')} ORDER BY c.id DESC`, args, 500);
  return levarTeto(rows, rows.filter((c) => !scope || vehiclesOf(c.id).every((v) => !v.vehicle_id || vehicleInScope(cid, scope, v.vehicle_id)))
    .map((c) => ({ ...c, status_label: STATUS[c.status] })));
}

/** Gerar pagamentos: RASCUNHOS de contas a pagar (entrada, parcelas, balões, residual). */
export function generatePayments(cid, actor, id) {
  manager(actor); restrictedBlock(actor, cid);
  const c = rowOf(cid, id);
  if (c.status !== 'aberto') throw fail('SITUACAO_INVALIDA', 'Só se geram pagamentos de contrato aberto', 409);
  const vehicles = vehiclesOf(c.id);
  const type = typeOf(cid, c.type_id);
  if (!vehicles.length && !type.plate_optional) throw fail('SEM_VEICULO', 'Inclua ao menos um veículo nos objetos do contrato');
  if (!c.supplier_doc) throw fail('SEM_FORNECEDOR', 'Informe a instituição financeira (CNPJ) nas parcelas');
  if (!c.n_installments || !c.first_due) throw fail('SEM_PARCELAS', 'Informe o número de parcelas e o 1º vencimento');
  if (!c.payment_method) throw fail('SEM_FORMA', 'Informe a forma de pagamento das parcelas');
  const sim = simulate(c, vehicles, balloonsOf(c.id));
  if (!sim.rows.length) throw fail('SEM_SIMULACAO', sim.warnings[0] || 'Não foi possível simular as parcelas');
  const wk = type.weekend_friday ? 'antecipar' : 'manter';
  const plate = vehicles.length === 1 ? vehicles[0].plate : null;
  const base = { audience: 'fornecedor', method: c.payment_method, plate };
  const list = [];
  if (c.has_down && c.down_cents > 0) {
    if (!c.down_supplier_doc && !c.supplier_doc) throw fail('SEM_FORNECEDOR', 'Informe o fornecedor da entrada');
    list.push({ ...base, seq: 0, label: 'Entrada', doc: c.down_supplier_doc || c.supplier_doc, name: c.down_supplier_name || c.supplier_name, description: `Alienação ${c.number} — entrada`, amount_cents: c.down_cents, due_date: B.weekend(c.down_due || c.start_date || c.first_due, wk) });
  }
  for (const r of sim.rows) {
    list.push({ ...base, seq: r.n, label: `Parcela ${r.n}/${sim.rows.length}`, doc: c.supplier_doc, name: c.supplier_name, description: `Alienação ${c.number} — parcela ${r.n}/${sim.rows.length} (juros ${B.brl(r.juros)}, amortização ${B.brl(r.amortizacao)})`, amount_cents: r.parcela, due_date: r.vencimento });
    if (r.balao > 0) {
      const bl = balloonsOf(c.id).find((x) => x.n === r.n);
      list.push({ ...base, seq: 1000 + r.n, label: `Parcela balão ${r.n}`, doc: c.supplier_doc, name: c.supplier_name, description: `Alienação ${c.number} — parcela balão ${r.n}`, amount_cents: r.balao, due_date: B.weekend(bl?.due_date || r.vencimento, wk) });
    }
  }
  if (c.has_residual && c.residual_cents > 0) list.push({ ...base, seq: 9999, label: 'Residual', doc: c.supplier_doc, name: c.supplier_name, description: `Alienação ${c.number} — valor residual`, amount_cents: c.residual_cents, due_date: B.weekend(c.residual_due || B.addMonths(c.first_due, c.n_installments - 1), wk) });
  db.transaction(() => {
    B.createDrafts(cid, actor, 'alienacao', c.id, list);
    db.prepare("UPDATE p170_alien_contracts SET status = 'pagamento_gerado', generated_at = ?, generated_by = ?, updated_at = ? WHERE id = ?").run(now(), uid(actor), now(), c.id);
  })();
  log(c.id, actor, `Pagamentos gerados como rascunho: ${list.length} lançamento(s), total ${B.brl(list.reduce((a, x) => a + x.amount_cents, 0))} — aguardam aprovação no Financeiro`);
  audit(cid, who(actor), 'alienacao.pagamentos_gerados', 'p170_alien_contracts', c.id, { qtd: list.length });
  return contractDetail(cid, actor, c.id);
}
/** Reabrir: descarta os rascunhos pendentes; recusa se houver parcela já aprovada e não cancelada no Financeiro. */
export function reopen(cid, actor, id, b = {}) {
  manager(actor); restrictedBlock(actor, cid);
  const c = rowOf(cid, id);
  if (c.status !== 'pagamento_gerado') throw fail('SITUACAO_INVALIDA', 'Só se reabre contrato com pagamento gerado', 409);
  const reason = txt(b.reason, 300); if (!reason) throw fail('SEM_MOTIVO', 'Diga por que está reabrindo');
  B.discardOrigin(cid, actor, 'alienacao', c.id, `Contrato reaberto: ${reason}`);
  db.prepare("UPDATE p170_alien_contracts SET status = 'aberto', updated_at = ? WHERE id = ?").run(now(), c.id);
  log(c.id, actor, `Contrato reaberto: ${reason}`); audit(cid, who(actor), 'alienacao.reaberto', 'p170_alien_contracts', c.id, { motivo: reason });
  return contractDetail(cid, actor, c.id);
}
/** Quitação antecipada: valor e data informados pela pessoa; rascunhos pendentes são descartados e o valor vira rascunho. */
export function payoff(cid, actor, id, b = {}) {
  manager(actor); restrictedBlock(actor, cid);
  const c = rowOf(cid, id);
  if (!['aberto', 'pagamento_gerado'].includes(c.status)) throw fail('SITUACAO_INVALIDA', 'Contrato já encerrado', 409);
  const d = date(b.date, 'Data da quitação', { required: true });
  // 182 (decisão delegada de 22/12/2026, P-181e): valor vazio é recusado (antes quitava a R$ 0); "0" digitado continua valendo
  if (b.value === '' || b.value == null || !String(b.value).trim()) throw fail('VALOR_OBRIGATORIO', 'Informe o valor de quitação (digite 0 se nada foi pago)');
  const amt = cents(b.value, 'Valor de quitação', { allowZero: true }) ?? 0;
  const note = txt(b.note, 300);
  db.transaction(() => {
    B.discardOrigin(cid, actor, 'alienacao', c.id, 'Quitação antecipada', { allowApproved: true });
    if (amt > 0) {
      if (!c.supplier_doc) throw fail('SEM_FORNECEDOR', 'Informe a instituição financeira (CNPJ)');
      const seq = 20000 + db.prepare("SELECT COUNT(*) FROM p170_fin_drafts WHERE company_id = ? AND origin = 'alienacao' AND origin_id = ?").pluck().get(cid, c.id);
      B.createDrafts(cid, actor, 'alienacao', c.id, [{ seq, label: 'Quitação', audience: 'fornecedor', doc: c.supplier_doc, name: c.supplier_name, description: `Alienação ${c.number} — quitação antecipada`, amount_cents: amt, due_date: d, method: c.payment_method }]);
    }
    db.prepare("UPDATE p170_alien_contracts SET status = 'quitado', payoff_date = ?, payoff_cents = ?, payoff_note = ?, payoff_by = ?, payoff_at = ?, updated_at = ? WHERE id = ?").run(d, amt, note, uid(actor), now(), now(), c.id);
  })();
  const pendentes = db.prepare(`SELECT d.fin_entry_id FROM p170_fin_drafts d JOIN fin_entries e ON e.id = d.fin_entry_id
    WHERE d.company_id = ? AND d.origin = 'alienacao' AND d.origin_id = ? AND d.status = 'aprovado' AND e.status = 'aberto' AND d.label != 'Quitação'`).all(cid, c.id);
  log(c.id, actor, `Quitado em ${d} por ${B.brl(amt)}${pendentes.length ? ` — atenção: ${pendentes.length} parcela(s) já lançada(s) continuam em aberto no Financeiro; cancele-as lá se foram quitadas` : ''}`);
  audit(cid, who(actor), 'alienacao.quitado', 'p170_alien_contracts', c.id, { date: d, cents: amt });
  return { ...contractDetail(cid, actor, c.id), parcelas_em_aberto_no_financeiro: pendentes.map((p) => p.fin_entry_id) };
}
/**
 * 182 (decisão delegada de 22/12/2026, P-181e): DESFAZER A QUITAÇÃO — só o ADMINISTRADOR (pessoa), com motivo, e só
 * enquanto a conta gerada pela quitação NÃO estiver paga. O rascunho da quitação é descartado (ou, se já aprovado e em
 * aberto no Financeiro, a conta é cancelada); os rascunhos que a quitação tinha descartado voltam a ser rascunho; o
 * contrato volta a "pagamento gerado" (se tem parcelas) ou "aberto". Nada é apagado; fica no histórico e na auditoria.
 */
export function undoPayoff(cid, actor, id, b = {}) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só uma pessoa desfaz quitação (o Lion nunca).');
  if (!(actor.user.role === 'admin' || actor.user.is_superadmin)) throw new PermissionError('Só o administrador desfaz a quitação de um contrato de alienação.');
  manager(actor); restrictedBlock(actor, cid);
  const c = rowOf(cid, id);
  if (c.status !== 'quitado') throw fail('SITUACAO_INVALIDA', 'Só se desfaz a quitação de contrato quitado', 409);
  const reason = txt(b.reason, 300);
  if (!reason || reason.length < 5) throw fail('SEM_MOTIVO', 'Diga o motivo de desfazer a quitação (mín. 5 letras)');
  const contas = db.prepare(`SELECT d.id, d.status, d.fin_entry_id, e.status AS fin_status, e.received_cents FROM p170_fin_drafts d LEFT JOIN fin_entries e ON e.id = d.fin_entry_id
    WHERE d.company_id = ? AND d.origin = 'alienacao' AND d.origin_id = ? AND d.label = 'Quitação' AND d.status != 'descartado'`).all(cid, c.id);
  const paga = contas.find((x) => x.status === 'aprovado' && x.fin_status !== 'cancelado' && (x.fin_status !== 'aberto' || x.received_cents > 0));
  if (paga) throw fail('QUITACAO_PAGA', `A conta da quitação (lançamento #${paga.fin_entry_id}) já foi paga no Financeiro: a quitação não pode mais ser desfeita por aqui.`, 409);
  let canceladas = 0; let voltaram = 0;
  db.transaction(() => {
    for (const x of contas) {
      if (x.status === 'rascunho') db.prepare("UPDATE p170_fin_drafts SET status = 'descartado', note = ?, decided_by = ?, decided_at = ? WHERE id = ?").run(`Quitação desfeita: ${reason}`.slice(0, 300), uid(actor), now(), x.id);
      else if (x.fin_status === 'aberto') { updateEntry(cid, actor, x.fin_entry_id, { status: 'cancelado' }); canceladas += 1; }
    }
    // os rascunhos que a quitação descartou voltam a aguardar aprovação (como estavam antes dela)
    if (c.payoff_at) voltaram = db.prepare(`UPDATE p170_fin_drafts SET status = 'rascunho', note = NULL, decided_by = NULL, decided_at = NULL
      WHERE company_id = ? AND origin = 'alienacao' AND origin_id = ? AND status = 'descartado' AND note = 'Quitação antecipada' AND label != 'Quitação' AND decided_at BETWEEN ? AND ?`).run(cid, c.id, c.payoff_at - 5, c.payoff_at).changes;
    const vivos = db.prepare(`SELECT COUNT(*) FROM p170_fin_drafts d LEFT JOIN fin_entries e ON e.id = d.fin_entry_id
      WHERE d.company_id = ? AND d.origin = 'alienacao' AND d.origin_id = ? AND d.label != 'Quitação' AND (d.status = 'rascunho' OR (d.status = 'aprovado' AND COALESCE(e.status, '') != 'cancelado'))`).pluck().get(cid, c.id);
    db.prepare('UPDATE p170_alien_contracts SET status = ?, payoff_date = NULL, payoff_cents = NULL, payoff_note = NULL, payoff_by = NULL, payoff_at = NULL, updated_at = ? WHERE id = ?').run(vivos ? 'pagamento_gerado' : 'aberto', now(), c.id);
  })();
  log(c.id, actor, `Quitação desfeita (era de ${B.brDate(c.payoff_date)} por ${B.brl(c.payoff_cents)}): ${reason}${canceladas ? ` — conta da quitação cancelada no Financeiro` : ''}${voltaram ? ` — ${voltaram} rascunho(s) de parcela voltaram a aguardar aprovação` : ''}`);
  audit(cid, who(actor), 'alienacao.quitacao_desfeita', 'p170_alien_contracts', c.id, { motivo: reason, payoff_date: c.payoff_date, payoff_cents: c.payoff_cents, contas_canceladas: canceladas, rascunhos_restaurados: voltaram });
  return contractDetail(cid, actor, c.id);
}
export function cancelContract(cid, actor, id, b = {}) {
  manager(actor); restrictedBlock(actor, cid);
  const c = rowOf(cid, id);
  if (c.status !== 'aberto') throw fail('SITUACAO_INVALIDA', 'Só se cancela contrato aberto (reabra antes)', 409);
  const reason = txt(b.reason, 300); if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo');
  db.prepare("UPDATE p170_alien_contracts SET status = 'cancelado', cancel_reason = ?, canceled_by = ?, canceled_at = ?, updated_at = ? WHERE id = ?").run(reason, uid(actor), now(), now(), c.id);
  log(c.id, actor, `Cancelado: ${reason}`); audit(cid, who(actor), 'alienacao.cancelado', 'p170_alien_contracts', c.id, { motivo: reason });
  return contractDetail(cid, actor, c.id);
}
export function closeContract(cid, actor, id) {
  manager(actor);
  const c = scopedRowOf(cid, actor, id);
  if (c.status !== 'pagamento_gerado') throw fail('SITUACAO_INVALIDA', 'Só se encerra contrato com pagamentos gerados', 409);
  const pend = db.prepare("SELECT COUNT(*) FROM p170_fin_drafts WHERE company_id = ? AND origin = 'alienacao' AND origin_id = ? AND status = 'rascunho'").pluck().get(cid, c.id);
  if (pend) throw fail('RASCUNHOS_PENDENTES', `Há ${pend} rascunho(s) aguardando aprovação no Financeiro`, 409);
  db.prepare("UPDATE p170_alien_contracts SET status = 'encerrado', updated_at = ? WHERE id = ?").run(now(), c.id);
  log(c.id, actor, 'Contrato encerrado'); audit(cid, who(actor), 'alienacao.encerrado', 'p170_alien_contracts', c.id, {});
  return contractDetail(cid, actor, c.id);
}

// ---------- anexos ----------
export function addFile(cid, actor, id, file) {
  manager(actor);
  const c = scopedRowOf(cid, actor, id);
  if (!file?.buffer?.length) throw fail('SEM_ARQUIVO', 'Escolha o arquivo');
  if (file.buffer.length > MAX_FILE) throw fail('ARQUIVO_GRANDE', 'Arquivo acima de 10 MB');
  const mime = sniffMime(file.buffer);
  if (!FILE_MIMES.includes(mime)) throw fail('TIPO_ARQUIVO', 'Envie PDF ou imagem (JPG, PNG, WEBP)');
  fs.mkdirSync(DIR, { recursive: true });
  const name = `${c.id}-${crypto.randomBytes(8).toString('hex')}`;
  fs.writeFileSync(path.join(DIR, name), encrypt(file.buffer, `alienacao:${name}`));
  const fid = Number(db.prepare('INSERT INTO p170_alien_files (contract_id, file, name, mime, size, user_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(c.id, name, txt(file.originalname, 160) || 'contrato.pdf', mime, file.buffer.length, uid(actor), now()).lastInsertRowid);
  log(c.id, actor, 'Anexo incluído'); audit(cid, who(actor), 'alienacao.anexo', 'p170_alien_contracts', c.id, { file_id: fid });
  return { id: fid };
}
export function readFile(cid, actor, id, fileId) {
  manager(actor);
  const c = scopedRowOf(cid, actor, id);
  const f = db.prepare('SELECT * FROM p170_alien_files WHERE id = ? AND contract_id = ?').get(Number(fileId), c.id);
  if (!f) throw fail('NAO_ENCONTRADO', 'Anexo não encontrado', 404);
  return { buffer: decrypt(fs.readFileSync(path.join(DIR, path.basename(f.file))), `alienacao:${f.file}`), name: f.name, mime: f.mime };
}

// ---------- veículo e relatório ----------
/** Aba "Alienação" do veículo: contratos (ativos e históricos) em que o carro aparece. */
export function vehicleAlienation(cid, actor, vehicleId) {
  manager(actor);
  const v = db.prepare('SELECT id, plate FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(vehicleId), cid);
  if (!v || !vehicleInScope(cid, scopeOf(actor, cid), v.id)) throw fail('NAO_ENCONTRADO', 'Veículo não encontrado', 404);
  return db.prepare(`SELECT c.id, c.number, c.status, c.supplier_name, c.amortization, c.n_installments, c.first_due, c.installment_cents, av.role, av.value_cents, t.name AS type_name
    FROM p170_alien_vehicles av JOIN p170_alien_contracts c ON c.id = av.contract_id JOIN p170_alien_types t ON t.id = c.type_id
    WHERE av.vehicle_id = ? AND av.removed_at IS NULL AND c.company_id = ? ORDER BY c.id DESC`).all(v.id, cid).map((c) => ({ ...c, status_label: STATUS[c.status] }));
}
/** Endividamento: por contrato ativo, saldo a pagar = rascunhos pendentes + lançamentos em aberto no Financeiro. */
export function debtReport(cid, actor) {
  manager(actor); restrictedBlock(actor, cid);
  const rows = db.prepare(`SELECT c.id, c.number, c.supplier_name, c.supplier_doc, c.status, t.name AS type_name,
      COALESCE(SUM(CASE WHEN d.status = 'rascunho' THEN d.amount_cents END), 0) AS rascunho_cents,
      COALESCE(SUM(CASE WHEN d.status = 'aprovado' AND e.status = 'aberto' THEN d.amount_cents END), 0) AS em_aberto_cents,
      COALESCE(SUM(CASE WHEN d.status = 'aprovado' AND e.status = 'pago' THEN d.amount_cents END), 0) AS pago_cents,
      MIN(CASE WHEN (d.status = 'rascunho' OR (d.status = 'aprovado' AND e.status = 'aberto')) THEN d.due_date END) AS proximo_vencimento
    FROM p170_alien_contracts c JOIN p170_alien_types t ON t.id = c.type_id
    LEFT JOIN p170_fin_drafts d ON d.company_id = c.company_id AND d.origin = 'alienacao' AND d.origin_id = c.id
    LEFT JOIN fin_entries e ON e.id = d.fin_entry_id
    WHERE c.company_id = ? AND c.status IN ('aberto','pagamento_gerado','quitado') GROUP BY c.id
    HAVING c.status != 'quitado' OR em_aberto_cents > 0 -- 182 (P-181e): quitado com parcela ainda aberta no Financeiro continua no endividamento
    ORDER BY c.supplier_name, c.number`).all(cid);
  const byInst = {};
  for (const r of rows) { const k = r.supplier_name || '—'; byInst[k] = (byInst[k] || 0) + r.rascunho_cents + r.em_aberto_cents; }
  return { rows, por_instituicao: Object.entries(byInst).map(([name, cents_]) => ({ name, saldo_cents: cents_ })), total_cents: rows.reduce((a, r) => a + r.rascunho_cents + r.em_aberto_cents, 0) };
}
