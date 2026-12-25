// ---------------------------------------------------------------------------
// Frente 186 — lacunas das telas do LOCAVIA fechadas depois da reauditoria linha a linha
// (docs/COMPARATIVO-LOCAVIA-SAL.md). Tudo aqui é CADASTRO, REGISTRO e RELATÓRIO: nenhuma função gera cobrança,
// conta a pagar, fatura ou mensagem ao cliente, e nenhuma muda preço ou regra comercial.
//
//  RESERVAS (manual 07)
//   - Origem comercial da reserva (tabela da empresa: balcão, central, redes, loja…) e voucher, por pedido.
//   - Aviso de feriado ao operador quando a retirada ou a devolução cai em feriado (calendário de Horas úteis).
//   - Ocorrências negativas: motivos cadastrados, registro (cancelamento, desistência, sem carro…) e relatório.
//  PESSOAS (manuais 07, 09, 17)
//   - Condutor principal entre os condutores do cliente (um por cliente).
//   - Fornecedor cadastrado pela equipe, pessoa física ou jurídica, com dados fiscais de REGISTRO (o sistema não
//     aplica regra fiscal) e "gerar cliente" a partir do fornecedor.
//   - Relatório de pessoas (clientes, condutores, fornecedores) com filtros, em CSV e PDF.
//  MULTAS (manual 08)
//   - Tabela de infrações (código → descrição, pontos, valor de referência), órgão autuador ligado ao fornecedor
//     e recurso da multa com datas, protocolo e resultado (em julgamento, deferido, indeferido).
//  FROTA (manual 06)
//   - Histórico de km por carro e atualização de km em lote (só carros disponíveis; o km nunca desce).
//   - Restrição em vários carros de uma vez (aplicar ou remover), com motivo.
//  COMPRAS / FINANCEIRO (manuais 02 e 04)
//   - Itens do contrato com fornecedor (material/serviço, unidade, quantidade, valor unitário).
//   - Relatório "pagamentos abertos por fornecedor" em CSV e PDF.
//
// Quem pode: só PESSOAS escrevem (o Lion não cadastra nada aqui). Permissões já existentes: reservas.ver/criar,
// locacoes.gerenciar (tabelas de origem e de motivo), crm.ver/editar, fornecedores.aprovar, frota.ver/editar,
// juridico.ver/gerenciar, financeiro.ver. Empresa (company_id) em toda consulta; unidade do usuário restrito em
// reserva, carro, multa e conta a pagar. Documentação: docs/LOCAVIA-186.md.
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { requirePerm, can, PermissionError } from './core/permissions.js';
import { digits, isCpf, isCnpj, isEmail, isoDate, fmtDoc } from './core/validate.js';
import { scopeOf, reservationVisible, vehicleInScope, visibleVehicleIds, unitClause, notFound, reservationScopeSql } from './core/escopo.js';
import { comTeto, levarTeto, tetoDe, comLista } from './core/lista-teto.js'; // 222 (P-221a): as listas das telas do LOCAVIA informam o total
import { calendarFor, localDate } from './core/horas-uteis.js';
import { createCustomer, STAGES } from './crm/customers.js';
import { SITUATIONS } from './crm/pessoas-locavia.js'; // 205: situação do cliente com nome de tela no relatório de pessoas
import { SUPPLIER_STATUSES } from './portal/store.js'; // 205: idem, fornecedor
import { carteiraDe, sqlCarteira, exigirVer, recusarOutraCarteira } from './crm/carteira-197.js'; // 197: restrito à própria carteira não vê cliente de outra
import { RESTRICTIONS } from './frota/cadastro-locavia.js';
import { STATUS as VEHICLE_STATUS } from './frota/store.js'; // 218 (P-217c): situação do carro com nome de tela ("Disponível", "Em manutenção")
import { buildPdf } from './ged/pdf.js';
import { fmtTel } from './core/formato-tela.js'; // 202 (P-201c): telefone com máscara também na exportação
import { marcaPdf } from './core/marca.js';
import { closingDetail } from './rent/fechamento.js';
import { orderDetail, listOrders } from './frota/ordens.js';
import { listNf } from './compras-170.js';
import { pmAgenda, listPlans } from './frota/gestao.js';

migration('186_locavia_complementos', (d) => {
  const has = (t, c) => d.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c);
  d.exec(`
  CREATE TABLE IF NOT EXISTS lv186_lookups (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL,
    kind TEXT NOT NULL,                   -- origem_reserva | ocorrencia_negativa
    name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE(company_id, kind, name)
  );
  CREATE TABLE IF NOT EXISTS lv186_reservation_ext (
    request_id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL,
    origin_id INTEGER, voucher TEXT, updated_by INTEGER, updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS lv186_occurrences (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL,
    kind TEXT NOT NULL, reason_id INTEGER NOT NULL, occurred_on TEXT NOT NULL,
    request_id INTEGER, customer_id INTEGER, customer_name TEXT, notes TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lv186_occ ON lv186_occurrences(company_id, occurred_on);
  CREATE TABLE IF NOT EXISTS lv186_infractions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL,
    code TEXT NOT NULL, description TEXT NOT NULL, severity TEXT, points INTEGER, amount_cents INTEGER,
    active INTEGER NOT NULL DEFAULT 1, created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE(company_id, code)
  );
  CREATE TABLE IF NOT EXISTS lv186_fine_appeals (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, fine_id INTEGER NOT NULL,
    instance TEXT NOT NULL, filed_on TEXT NOT NULL, deadline_on TEXT, protocol TEXT,
    result TEXT NOT NULL DEFAULT 'em_julgamento', decided_on TEXT, notes TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lv186_appeals ON lv186_fine_appeals(company_id, fine_id);
  CREATE TABLE IF NOT EXISTS lv186_km_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, vehicle_id INTEGER NOT NULL,
    km_before INTEGER, km_after INTEGER NOT NULL, operation TEXT NOT NULL, note TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lv186_km ON lv186_km_log(company_id, vehicle_id, created_at);
  CREATE TABLE IF NOT EXISTS lv186_supplier_ext (
    supplier_id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL,
    person_type TEXT NOT NULL DEFAULT 'pj', trade_name TEXT,
    state_registration TEXT, municipal_registration TEXT, tax_regime TEXT, fiscal_notes TEXT,
    customer_id INTEGER, updated_by INTEGER, updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS lv186_supplier_contract_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, contract_id INTEGER NOT NULL,
    kind TEXT NOT NULL DEFAULT 'material', description TEXT NOT NULL, unit TEXT,
    qty_milli INTEGER NOT NULL DEFAULT 1000, unit_cents INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1, created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lv186_sci ON lv186_supplier_contract_items(company_id, contract_id);`);
  if (!has('customer_drivers', 'is_main')) d.exec('ALTER TABLE customer_drivers ADD COLUMN is_main INTEGER NOT NULL DEFAULT 0');
  if (!has('fleet_fines', 'organ_supplier_id')) d.exec('ALTER TABLE fleet_fines ADD COLUMN organ_supplier_id INTEGER');
});

// ---------------------------------------------------------------- utilitários
const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const person = (actor) => { if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só uma pessoa faz isto (o Lion e as rotinas não)'); };
const uid = (actor) => actor.user.id;
const isAdmin = (actor) => actor?.user?.role === 'admin' || !!actor?.user?.is_superadmin;
const dateOrNull = (v, label) => { if (v == null || v === '') return null; const d = isoDate(v); if (!d) throw fail('DATA_INVALIDA', `${label}: data inválida`); return d; };
const dateReq = (v, label) => dateOrNull(v, label) ?? (() => { throw fail('DATA_INVALIDA', `${label}: informe a data`); })();
const intOrNull = (v, label, max = 1e9) => { if (v == null || v === '') return null; const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > max) throw fail('VALOR_INVALIDO', `${label}: número inválido`); return n; };
/** Dinheiro em reais ("1.234,56", "1234.56" ou número) → centavos. Vazio = null. */
export function cents(v, label = 'Valor') {
  if (v == null || v === '') return null;
  let s = String(v).trim().replace(/[R$\s]/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ''); // "80.000" = oitenta mil
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0 || n > 1e10) throw fail('VALOR_INVALIDO', `${label}: valor inválido`);
  return Math.round(n * 100);
}
const brl = (c) => (c == null ? '' : (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const br = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const today = () => localDate(now());
/** Célula do CSV: separador ";", aspas, e fórmula neutralizada (=, +, -, @). */
const csvCell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csvFile = (name, cols, rows) => ({ filename: `${name}.csv`, content: `\uFEFF${[cols.map(([, l]) => l).join(';'), ...rows.map((x) => cols.map(([k]) => csvCell(x[k])).join(';'))].join('\r\n')}\r\n` });
function pdfFile(cid, name, title, sub, cols, rows) {
  const blocks = [{ kind: 'title', text: title }, { kind: 'small', text: sub }];
  for (const x of rows.slice(0, 1000)) blocks.push({ kind: 'small', text: cols.map(([k, l]) => (x[k] !== '' && x[k] != null ? `${l}: ${x[k]}` : null)).filter(Boolean).join(' · ') });
  if (rows.length > 1000) blocks.push({ kind: 'small', text: `… mais ${rows.length - 1000} linha(s): use o CSV.` });
  return { filename: `${name}.pdf`, content: buildPdf(blocks, { footer: title, ...marcaPdf(cid) }) };
}

// ---------------------------------------------------------------- tabelas da empresa (origem, motivo)
export const LOOKUP_KINDS = { origem_reserva: 'Origens da reserva', ocorrencia_negativa: 'Motivos de ocorrência negativa' };
const lookupKind = (k) => { if (!Object.hasOwn(LOOKUP_KINDS, k)) throw fail('NAO_ENCONTRADO', 'Tabela não encontrada', 404); return k; };
export function listLookups(cid, actor, kind) {
  requirePerm(actor, 'reservas.ver');
  return db.prepare('SELECT id, kind, name, active FROM lv186_lookups WHERE company_id = ? AND kind = ? ORDER BY active DESC, name').all(cid, lookupKind(kind));
}
export function saveLookup(cid, actor, kind, id, b = {}) {
  person(actor); requirePerm(actor, 'locacoes.gerenciar');
  lookupKind(kind);
  const name = txt(b.name, 80);
  if (!name) throw fail('NOME_OBRIGATORIO', 'Informe o nome');
  const active = b.active === undefined ? 1 : (truthy(b.active) ? 1 : 0);
  const dup = db.prepare('SELECT id FROM lv186_lookups WHERE company_id = ? AND kind = ? AND lower(name) = lower(?)').pluck().get(cid, kind, name);
  const t = now();
  if (id) {
    const cur = db.prepare('SELECT * FROM lv186_lookups WHERE id = ? AND company_id = ? AND kind = ?').get(Number(id), cid, kind);
    if (!cur) throw notFound();
    if (dup && dup !== cur.id) throw fail('JA_EXISTE', 'Já existe um item com este nome', 409);
    db.prepare('UPDATE lv186_lookups SET name = ?, active = ?, updated_at = ? WHERE id = ?').run(name, active, t, cur.id);
    audit(cid, actor, 'locavia186.tabela_alterada', 'lv186_lookup', cur.id, { tabela: kind, nome: name, ativo: active });
    return db.prepare('SELECT id, kind, name, active FROM lv186_lookups WHERE id = ?').get(cur.id);
  }
  if (dup) throw fail('JA_EXISTE', 'Já existe um item com este nome', 409);
  const nid = Number(db.prepare('INSERT INTO lv186_lookups (company_id, kind, name, active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(cid, kind, name, active, uid(actor), t, t).lastInsertRowid);
  audit(cid, actor, 'locavia186.tabela_criada', 'lv186_lookup', nid, { tabela: kind, nome: name });
  return db.prepare('SELECT id, kind, name, active FROM lv186_lookups WHERE id = ?').get(nid);
}
const lookupOf = (cid, kind, id, { onlyActive = true } = {}) => {
  const r = db.prepare('SELECT id, name, active FROM lv186_lookups WHERE id = ? AND company_id = ? AND kind = ?').get(Number(id), cid, kind);
  if (!r || (onlyActive && !r.active)) throw fail('OPCAO_INVALIDA', `Escolha um item ativo de "${LOOKUP_KINDS[kind]}"`);
  return r;
};

// ---------------------------------------------------------------- reserva: origem, voucher e aviso de feriado
function reservation(cid, actor, rid) {
  const byId = /^\d+$/.test(String(rid)); // aceita o id ou o código do pedido (RES-2027-00012)
  const r = db.prepare(`SELECT id, code, status, customer_id, customer_name, start_at, end_at FROM reservation_requests WHERE ${byId ? 'id' : 'upper(code)'} = ? AND company_id = ?`).get(byId ? Number(rid) : String(rid).trim().toUpperCase(), cid);
  if (!r || !reservationVisible(cid, scopeOf(actor, cid), r.id)) throw notFound();
  return r;
}
/** Feriados (nacionais/Cuiabá ligados em Horas úteis + os cadastrados pela empresa) na retirada e na devolução. */
export function holidayWarnings(cid, startAt, endAt) {
  const cal = calendarFor(cid);
  const out = [];
  for (const [when, ts] of [['retirada', startAt], ['devolucao', endAt]]) {
    if (!ts) continue;
    const date = localDate(Number(ts));
    const h = cal.isHoliday(date);
    if (h) out.push({ when, date, holiday: h, text: `A ${when === 'retirada' ? 'retirada' : 'devolução'} (${br(date)}) cai em feriado: ${h}. Confira se a unidade atende nesse dia.` });
  }
  return out;
}
export function reservationExtra(cid, actor, rid) {
  requirePerm(actor, 'reservas.ver');
  const r = reservation(cid, actor, rid);
  const x = db.prepare('SELECT e.origin_id, e.voucher, l.name AS origin_name FROM lv186_reservation_ext e LEFT JOIN lv186_lookups l ON l.id = e.origin_id WHERE e.request_id = ? AND e.company_id = ?').get(r.id, cid);
  return { request_id: r.id, code: r.code, origin_id: x?.origin_id ?? null, origin_name: x?.origin_name ?? null, voucher: x?.voucher ?? null, holidays: holidayWarnings(cid, r.start_at, r.end_at), can_edit: actor?.type === 'user' && can(actor, 'reservas.criar') };
}
export function saveReservationExtra(cid, actor, rid, b = {}) {
  person(actor); requirePerm(actor, 'reservas.criar');
  const r = reservation(cid, actor, rid);
  const cur = db.prepare('SELECT origin_id, voucher FROM lv186_reservation_ext WHERE request_id = ? AND company_id = ?').get(r.id, cid) || {};
  const origin = b.origin_id === undefined ? cur.origin_id ?? null : (b.origin_id === '' || b.origin_id == null ? null : (Number(b.origin_id) === cur.origin_id ? cur.origin_id : lookupOf(cid, 'origem_reserva', b.origin_id).id));
  const voucher = b.voucher === undefined ? cur.voucher ?? null : txt(b.voucher, 60);
  db.prepare(`INSERT INTO lv186_reservation_ext (request_id, company_id, origin_id, voucher, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(request_id) DO UPDATE SET origin_id = excluded.origin_id, voucher = excluded.voucher, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).run(r.id, cid, origin, voucher, uid(actor), now());
  audit(cid, actor, 'locavia186.reserva_origem', 'reservation', r.id, { origem: origin, voucher: voucher ? 'informado' : null });
  return reservationExtra(cid, actor, r.id);
}

// ---------------------------------------------------------------- ocorrências negativas
export const OCC_KINDS = { cancelamento: 'Cancelamento', desistencia: 'Desistência', sem_veiculo: 'Sem veículo disponível', preco: 'Preço', outro: 'Outro' };
function occQuery(cid, actor, f = {}, teto = 5000) { // 222: teto 0 = todas (arquivo)
  // 228 (P-227a): só PESSOA com a permissão de ver reservas. O Lion tem "reservas.ver" para cotar e abrir pedido, mas não lê o
  // relatório de ocorrências (nome do cliente e observações): antes só a rota, que exige sessão, o barrava.
  person(actor); requirePerm(actor, 'reservas.ver');
  const from = dateOrNull(f.from, 'De') || `${today().slice(0, 8)}01`;
  const to = dateOrNull(f.to, 'Até') || today();
  if (from > to) throw fail('PERIODO', 'O período termina antes de começar');
  const scope = scopeOf(actor, cid);
  // 222 (P-221a): o escopo de unidade entra na consulta (antes do corte de 5.000); o arquivo leva todas; "por motivo" conta todas as do filtro
  const base = `FROM lv186_occurrences o
    JOIN lv186_lookups l ON l.id = o.reason_id LEFT JOIN reservation_requests r ON r.id = o.request_id LEFT JOIN users u ON u.id = o.created_by
    WHERE o.company_id = ? AND o.occurred_on BETWEEN ? AND ? AND (? = '' OR o.kind = ?) AND (? = 0 OR o.reason_id = ?)${scope ? ` AND (o.request_id IS NULL OR o.request_id = 0 OR (1${reservationScopeSql(scope, 'r')}))` : ''}`;
  const args = [cid, from, to, f.kind || '', f.kind || '', Number(f.reason_id) || 0, Number(f.reason_id) || 0];
  const brutas = comTeto(`SELECT o.*, l.name AS reason_name, r.code AS request_code, u.name AS created_by_name ${base} ORDER BY o.occurred_on DESC, o.id DESC`, args, teto);
  let list = brutas;
  if (scope) list = list.filter((o) => !o.request_id || reservationVisible(cid, scope, o.request_id)); // restrito: só as das unidades dele (e as sem reserva)
  list = levarTeto(brutas, list.map((o) => ({ ...o, kind_label: OCC_KINDS[o.kind] || o.kind })));
  const corte = tetoDe(list);
  let by_reason;
  if (corte.cortada && corte.total != null) by_reason = db.prepare(`SELECT l.name AS name, COUNT(*) AS total ${base} GROUP BY l.name ORDER BY total DESC`).all(...args);
  else { const by = new Map(); for (const o of list) by.set(o.reason_name, (by.get(o.reason_name) || 0) + 1); by_reason = [...by].map(([name, total]) => ({ name, total })).sort((a, b) => b.total - a.total); }
  return { from, to, list, ...corte, by_reason, kinds: OCC_KINDS };
}
export const listOccurrences = occQuery;
export function createOccurrence(cid, actor, b = {}) {
  person(actor); requirePerm(actor, 'reservas.criar');
  if (!Object.hasOwn(OCC_KINDS, b.kind)) throw fail('VALOR_INVALIDO', 'Escolha o tipo da ocorrência');
  const reason = lookupOf(cid, 'ocorrencia_negativa', b.reason_id);
  const on = dateOrNull(b.occurred_on, 'Data') || today();
  if (on > today()) throw fail('DATA_INVALIDA', 'A data da ocorrência não pode ser futura');
  let r = null;
  if (b.request_id) r = reservation(cid, actor, b.request_id);
  let customer = null;
  if (b.customer_id) { customer = db.prepare('SELECT id, name FROM customers WHERE id = ? AND company_id = ?').get(Number(b.customer_id), cid); if (!customer) throw fail('NAO_ENCONTRADO', 'Cliente não encontrado', 404); exigirVer(cid, actor, customer.id); }
  const name = customer?.name || r?.customer_name || txt(b.customer_name, 120);
  const id = Number(db.prepare('INSERT INTO lv186_occurrences (company_id, kind, reason_id, occurred_on, request_id, customer_id, customer_name, notes, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(cid, b.kind, reason.id, on, r?.id ?? null, customer?.id ?? r?.customer_id ?? null, name, txt(b.notes, 500), uid(actor), now()).lastInsertRowid);
  audit(cid, actor, 'locavia186.ocorrencia_negativa', 'lv186_occurrence', id, { tipo: b.kind, motivo: reason.name, reserva: r?.id ?? null });
  return db.prepare('SELECT * FROM lv186_occurrences WHERE id = ?').get(id);
}
const OCC_COLS = [['data', 'Data'], ['kind_label', 'Tipo'], ['reason_name', 'Motivo'], ['request_code', 'Reserva'], ['customer_name', 'Cliente'], ['notes', 'Observação'], ['created_by_name', 'Registrado por']];
export function occurrencesFile(cid, actor, f = {}, fmt = 'csv') {
  person(actor);
  const r = occQuery(cid, actor, f, 0); // 222: o arquivo leva todas as do filtro (a tela mostra até 5.000)
  const rows = r.list.map((o) => ({ ...o, data: br(o.occurred_on) }));
  audit(cid, actor, 'locavia186.relatorio_exportado', 'report', null, { relatorio: 'ocorrencias_negativas', formato: fmt, linhas: rows.length });
  return fmt === 'pdf' ? pdfFile(cid, `ocorrencias-negativas-${r.from}-a-${r.to}`, 'Ocorrências negativas', `Período: ${br(r.from)} a ${br(r.to)} · ${rows.length} registro(s)`, OCC_COLS, rows)
    : csvFile(`ocorrencias-negativas-${r.from}-a-${r.to}`, OCC_COLS, rows);
}

// ---------------------------------------------------------------- condutor principal
export function setMainDriver(cid, actor, customerId, driverId) {
  person(actor); requirePerm(actor, 'crm.editar');
  exigirVer(cid, actor, customerId); // 197
  const d = db.prepare('SELECT id, customer_id, name, active FROM customer_drivers WHERE id = ? AND customer_id = ? AND company_id = ?').get(Number(driverId), Number(customerId), cid);
  if (!d) throw fail('NAO_ENCONTRADO', 'Condutor não encontrado neste cliente', 404);
  if (!d.active) throw fail('CONDUTOR_INATIVO', 'Condutor inativo não pode ser o principal', 409);
  db.transaction(() => {
    db.prepare('UPDATE customer_drivers SET is_main = 0 WHERE customer_id = ? AND company_id = ? AND is_main = 1').run(d.customer_id, cid);
    db.prepare('UPDATE customer_drivers SET is_main = 1 WHERE id = ?').run(d.id);
    audit(cid, actor, 'locavia186.condutor_principal', 'customer', d.customer_id, { condutor: d.id });
  })();
  return listDrivers(cid, actor, d.customer_id);
}
export function listDrivers(cid, actor, customerId) {
  requirePerm(actor, 'crm.ver');
  exigirVer(cid, actor, customerId); // 197
  if (!db.prepare('SELECT 1 FROM customers WHERE id = ? AND company_id = ?').get(Number(customerId), cid)) throw fail('NAO_ENCONTRADO', 'Cliente não encontrado', 404);
  return db.prepare('SELECT id, name, cpf, cnh_number, cnh_category, cnh_expires, phone, active, is_main FROM customer_drivers WHERE customer_id = ? AND company_id = ? ORDER BY is_main DESC, active DESC, name').all(Number(customerId), cid);
}

// ---------------------------------------------------------------- fornecedor pela equipe (PF/PJ) e gerar cliente
export const PERSON_TYPES = { pj: 'Pessoa jurídica', pf: 'Pessoa física' };
const supplierRow = (cid, id) => db.prepare(`SELECT s.id, s.cnpj AS doc, s.name, s.contact_name, s.phone, s.email, s.address, s.cities, s.status, s.notes,
    COALESCE(e.person_type, CASE WHEN length(s.cnpj) = 11 THEN 'pf' ELSE 'pj' END) AS person_type, e.trade_name, e.state_registration, e.municipal_registration, e.tax_regime, e.fiscal_notes, e.customer_id
  FROM suppliers s LEFT JOIN lv186_supplier_ext e ON e.supplier_id = s.id WHERE s.id = ? AND s.company_id = ?`).get(Number(id), cid);
export function getSupplier(cid, actor, id) {
  if (!can(actor, 'fornecedores.aprovar') && !can(actor, 'compras.gerenciar')) throw new PermissionError('Sem permissão para ver o cadastro de fornecedores');
  const s = supplierRow(cid, id);
  if (!s) throw notFound();
  return { ...s, person_type_label: PERSON_TYPES[s.person_type] };
}
function supplierFields(b, cur = {}) {
  const pick = (k, max) => (b[k] === undefined ? cur[k] ?? null : txt(b[k], max));
  const email = pick('email', 160);
  if (email && !isEmail(email)) throw fail('EMAIL_INVALIDO', 'E-mail inválido');
  return { name: pick('name', 160), contact_name: pick('contact_name', 120), phone: b.phone === undefined ? cur.phone ?? null : (digits(b.phone).slice(0, 15) || null), email, address: pick('address', 300), cities: pick('cities', 200), notes: pick('notes', 1000),
    ext: { trade_name: pick('trade_name', 160), state_registration: pick('state_registration', 30), municipal_registration: pick('municipal_registration', 30), tax_regime: pick('tax_regime', 80), fiscal_notes: pick('fiscal_notes', 500) } };
}
const saveExt = (cid, actor, sid, type, ext, customerId) => db.prepare(`INSERT INTO lv186_supplier_ext (supplier_id, company_id, person_type, trade_name, state_registration, municipal_registration, tax_regime, fiscal_notes, customer_id, updated_by, updated_at)
  VALUES (@sid, @cid, @type, @trade_name, @state_registration, @municipal_registration, @tax_regime, @fiscal_notes, @customer_id, @by, @t)
  ON CONFLICT(supplier_id) DO UPDATE SET person_type = excluded.person_type, trade_name = excluded.trade_name, state_registration = excluded.state_registration, municipal_registration = excluded.municipal_registration,
    tax_regime = excluded.tax_regime, fiscal_notes = excluded.fiscal_notes, customer_id = COALESCE(excluded.customer_id, lv186_supplier_ext.customer_id), updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
  .run({ sid, cid, type, ...ext, customer_id: customerId ?? null, by: uid(actor), t: now() });
/** Fornecedor novo cadastrado pela equipe (o LOCAVIA tem o botão "Novo"; na SAL só entrava pelo portal ou importação). */
export function createSupplier(cid, actor, b = {}) {
  person(actor); requirePerm(actor, 'fornecedores.aprovar');
  const type = Object.hasOwn(PERSON_TYPES, b.person_type) ? b.person_type : null;
  if (!type) throw fail('VALOR_INVALIDO', 'Escolha pessoa física ou jurídica');
  const doc = digits(b.doc);
  if (type === 'pf' ? !isCpf(doc) : !isCnpj(doc)) throw fail('DOC_INVALIDO', type === 'pf' ? 'CPF inválido' : 'CNPJ inválido');
  const f = supplierFields(b);
  if (!f.name) throw fail('NOME_OBRIGATORIO', type === 'pf' ? 'Informe o nome' : 'Informe a razão social');
  const dup = db.prepare('SELECT name FROM suppliers WHERE company_id = ? AND cnpj = ?').pluck().get(cid, doc);
  if (dup) throw fail('DOC_DUPLICADO', `Já existe um fornecedor com este ${type === 'pf' ? 'CPF' : 'CNPJ'}: ${dup}`, 409);
  const t = now();
  return db.transaction(() => {
    const id = Number(db.prepare(`INSERT INTO suppliers (company_id, cnpj, name, contact_name, phone, email, categories, cities, address, status, notes, reviewed_by, reviewed_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, '[]', ?, ?, 'aprovado', ?, ?, ?, ?, ?)`).run(cid, doc, f.name, f.contact_name, f.phone, f.email, f.cities, f.address, f.notes, uid(actor), t, t, t).lastInsertRowid);
    saveExt(cid, actor, id, type, f.ext);
    audit(cid, actor, 'locavia186.fornecedor_criado', 'supplier', id, { tipo: type });
    return getSupplier(cid, actor, id);
  })();
}
/** Dados fiscais e de contato do fornecedor. São só REGISTRO: o sistema não calcula nem retém imposto por eles. */
export function updateSupplier(cid, actor, id, b = {}) {
  person(actor); requirePerm(actor, 'fornecedores.aprovar');
  const cur = supplierRow(cid, id);
  if (!cur) throw notFound();
  const f = supplierFields(b, cur);
  if (!f.name) throw fail('NOME_OBRIGATORIO', 'Informe o nome');
  db.transaction(() => {
    db.prepare('UPDATE suppliers SET name = ?, contact_name = ?, phone = ?, email = ?, cities = ?, address = ?, notes = ?, updated_at = ? WHERE id = ?').run(f.name, f.contact_name, f.phone, f.email, f.cities, f.address, f.notes, now(), cur.id);
    saveExt(cid, actor, cur.id, cur.person_type, f.ext);
    audit(cid, actor, 'locavia186.fornecedor_alterado', 'supplier', cur.id, null);
  })();
  return getSupplier(cid, actor, cur.id);
}
/** "Gerar cliente" a partir do fornecedor: cria o cliente no CRM (ou liga ao que já existe com o mesmo documento). */
export function supplierToCustomer(cid, actor, id) {
  person(actor); requirePerm(actor, 'fornecedores.aprovar'); requirePerm(actor, 'crm.editar');
  const s = supplierRow(cid, id);
  if (!s) throw notFound();
  let customer = db.prepare('SELECT id, name FROM customers WHERE company_id = ? AND doc = ? AND anonymized_at IS NULL').get(cid, s.doc);
  const created = !customer;
  if (customer) recusarOutraCarteira(cid, actor, customer.id, 'ligar este fornecedor ao cadastro dele'); // 197
  return db.transaction(() => {
    if (!customer) customer = createCustomer(cid, actor, { type: s.person_type, name: s.name, trade_name: s.trade_name, doc: s.doc, phone: s.phone, email: s.email, source: 'fornecedor' });
    saveExt(cid, actor, s.id, s.person_type, { trade_name: s.trade_name, state_registration: s.state_registration, municipal_registration: s.municipal_registration, tax_regime: s.tax_regime, fiscal_notes: s.fiscal_notes }, customer.id);
    audit(cid, actor, 'locavia186.fornecedor_gerou_cliente', 'supplier', s.id, { cliente: customer.id, criado: created });
    return { customer_id: customer.id, customer_name: customer.name, created };
  })();
}

// ---------------------------------------------------------------- relatório de pessoas
export const PEOPLE_KINDS = { clientes: 'Clientes', condutores: 'Condutores', fornecedores: 'Fornecedores' };
const PEOPLE_COLS = {
  clientes: [['name', 'Nome'], ['tipo', 'Tipo'], ['documento', 'CPF/CNPJ'], ['phone', 'Telefone'], ['email', 'E-mail'], ['city', 'Cidade'], ['state', 'UF'], ['situacao', 'Situação'], ['cadastro', 'Cadastrado em']],
  condutores: [['name', 'Nome'], ['documento', 'CPF'], ['cnh_number', 'CNH'], ['cnh_category', 'Categoria'], ['validade', 'Validade da CNH'], ['phone', 'Telefone'], ['cliente', 'Cliente'], ['principal', 'Principal'], ['situacao', 'Situação']],
  fornecedores: [['name', 'Nome'], ['tipo', 'Tipo'], ['documento', 'CPF/CNPJ'], ['contact_name', 'Contato'], ['phone', 'Telefone'], ['email', 'E-mail'], ['cities', 'Cidades'], ['situacao', 'Situação']],
};
export function peopleReport(cid, actor, f = {}) {
  person(actor); // 228 (P-227a): o relatório de pessoas (CPF, telefone, e-mail, CNH) é só para PESSOA; o Lion tem "crm.ver" para consultar um cadastro, não a lista inteira
  const kind = Object.hasOwn(PEOPLE_KINDS, f.kind) ? f.kind : 'clientes';
  if (kind === 'fornecedores') { if (!can(actor, 'fornecedores.aprovar') && !can(actor, 'compras.gerenciar')) throw new PermissionError('Sem permissão para ver fornecedores'); } else requirePerm(actor, 'crm.ver');
  const q = `%${(txt(f.q, 80) || '').toLowerCase()}%`;
  const city = `%${(txt(f.city, 80) || '').toLowerCase()}%`;
  let rows;
  if (kind === 'clientes') {
    rows = db.prepare(`SELECT id, name, type, doc, phone, email, city, state, situation, stage, created_at FROM customers WHERE company_id = ? AND anonymized_at IS NULL
      AND (lower(name) LIKE ? OR COALESCE(doc, '') LIKE ?) AND lower(COALESCE(city, '')) LIKE ? AND (? = '' OR type = ?) AND (? = '' OR COALESCE(situation, '') = ?)${sqlCarteira(carteiraDe(cid, actor))} ORDER BY name LIMIT 20000`)
      .all(cid, q, q, city, f.type || '', f.type || '', f.situation || '', f.situation || '')
      .map((c) => ({ ...c, tipo: c.type === 'pj' ? 'PJ' : 'PF', documento: c.doc ? fmtDoc(c.doc) : '', situacao: SITUATIONS[c.situation] || STAGES[c.stage] || c.situation || c.stage || '', cadastro: br(localDate(c.created_at)) }));
  } else if (kind === 'condutores') {
    rows = db.prepare(`SELECT d.id, d.name, d.cpf, d.cnh_number, d.cnh_category, d.cnh_expires, d.phone, d.active, d.is_main, c.name AS cliente FROM customer_drivers d JOIN customers c ON c.id = d.customer_id
      WHERE d.company_id = ? AND c.anonymized_at IS NULL AND (lower(d.name) LIKE ? OR COALESCE(d.cpf, '') LIKE ?) AND (? = '' OR (? = 'vencida' AND d.cnh_expires < ?) OR (? = 'valida' AND d.cnh_expires >= ?))${sqlCarteira(carteiraDe(cid, actor), 'c.owner_id')} ORDER BY d.name LIMIT 20000`)
      .all(cid, q, q, f.cnh || '', f.cnh || '', today(), f.cnh || '', today())
      .map((d) => ({ ...d, documento: d.cpf ? fmtDoc(d.cpf) : '', validade: br(d.cnh_expires), principal: d.is_main ? 'Sim' : '', situacao: d.active ? 'Ativo' : 'Inativo' }));
  } else {
    rows = db.prepare(`SELECT s.id, s.cnpj, s.name, s.contact_name, s.phone, s.email, s.cities, s.status, COALESCE(e.person_type, CASE WHEN length(s.cnpj) = 11 THEN 'pf' ELSE 'pj' END) AS person_type
      FROM suppliers s LEFT JOIN lv186_supplier_ext e ON e.supplier_id = s.id WHERE s.company_id = ? AND (lower(s.name) LIKE ? OR s.cnpj LIKE ?) AND lower(COALESCE(s.cities, '')) LIKE ? AND (? = '' OR s.status = ?) ORDER BY s.name LIMIT 20000`)
      .all(cid, q, q, city, f.situation || '', f.situation || '')
      .filter((s) => !f.type || s.person_type === f.type)
      .map((s) => ({ ...s, tipo: s.person_type === 'pf' ? 'PF' : 'PJ', documento: fmtDoc(s.cnpj), situacao: SUPPLIER_STATUSES[s.status] || s.status })); // 205: nome da situação, não o código
  }
  return { kind, kind_label: PEOPLE_KINDS[kind], kinds: PEOPLE_KINDS, cols: PEOPLE_COLS[kind], total: rows.length, list: rows };
}
export function peopleFile(cid, actor, f = {}, fmt = 'csv') {
  person(actor);
  const r = peopleReport(cid, actor, f);
  audit(cid, actor, 'locavia186.relatorio_exportado', 'report', null, { relatorio: `pessoas_${r.kind}`, formato: fmt, linhas: r.total });
  const list = r.list.map((x) => ({ ...x, phone: fmtTel(x.phone) })); // 202 (P-201c): só o arquivo; a consulta (peopleReport) continua devolvendo o número como está gravado
  return fmt === 'pdf' ? pdfFile(cid, `pessoas-${r.kind}`, `Relatório de pessoas — ${r.kind_label}`, `${r.total} registro(s) · emitido em ${br(today())}`, r.cols, list) : csvFile(`pessoas-${r.kind}`, r.cols, list);
}

// ---------------------------------------------------------------- multas: infrações, órgão e recurso
export function listInfractions(cid, actor, { q = '' } = {}) {
  requirePerm(actor, 'frota.ver');
  const like = `%${(txt(q, 60) || '').toLowerCase()}%`;
  return comTeto('SELECT id, code, description, severity, points, amount_cents, active FROM lv186_infractions WHERE company_id = ? AND (lower(code) LIKE ? OR lower(description) LIKE ?) ORDER BY active DESC, code', [cid, like, like], 2000); // 222 (P-221a)
}
export const SEVERITIES = { leve: 'Leve', media: 'Média', grave: 'Grave', gravissima: 'Gravíssima' };
/** Tabela de infrações da empresa. Os valores são os que a empresa digita (o sistema não traz a tabela do CTB). */
export function saveInfraction(cid, actor, id, b = {}) {
  person(actor); requirePerm(actor, 'frota.editar');
  const code = txt(b.code, 20);
  const description = txt(b.description, 300);
  if (!code || !description) throw fail('CAMPO_OBRIGATORIO', 'Informe o código e a descrição da infração');
  const severity = b.severity ? (Object.hasOwn(SEVERITIES, b.severity) ? b.severity : (() => { throw fail('VALOR_INVALIDO', 'Gravidade inválida'); })()) : null;
  const v = [code, description, severity, intOrNull(b.points, 'Pontos', 40), cents(b.amount, 'Valor'), b.active === undefined ? 1 : (truthy(b.active) ? 1 : 0)];
  const dup = db.prepare('SELECT id FROM lv186_infractions WHERE company_id = ? AND lower(code) = lower(?)').pluck().get(cid, code);
  const t = now();
  let rid;
  if (id) {
    const cur = db.prepare('SELECT id FROM lv186_infractions WHERE id = ? AND company_id = ?').pluck().get(Number(id), cid);
    if (!cur) throw notFound();
    if (dup && dup !== cur) throw fail('JA_EXISTE', 'Já existe uma infração com este código', 409);
    db.prepare('UPDATE lv186_infractions SET code = ?, description = ?, severity = ?, points = ?, amount_cents = ?, active = ?, updated_at = ? WHERE id = ?').run(...v, t, cur);
    rid = cur;
  } else {
    if (dup) throw fail('JA_EXISTE', 'Já existe uma infração com este código', 409);
    rid = Number(db.prepare('INSERT INTO lv186_infractions (company_id, code, description, severity, points, amount_cents, active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(cid, ...v, uid(actor), t, t).lastInsertRowid);
  }
  audit(cid, actor, 'locavia186.infracao_salva', 'lv186_infraction', rid, { codigo: code });
  return db.prepare('SELECT id, code, description, severity, points, amount_cents, active FROM lv186_infractions WHERE id = ?').get(rid);
}
function fine(cid, actor, id) {
  const f = db.prepare('SELECT id, plate, vehicle_id, ait, organ, organ_supplier_id, status, code FROM fleet_fines WHERE id = ? AND company_id = ?').get(Number(id), cid);
  const scope = scopeOf(actor, cid);
  if (!f || (scope && !vehicleInScope(cid, scope, f.vehicle_id))) throw notFound();
  return f;
}
export const APPEAL_INSTANCES = { defesa_previa: 'Defesa prévia', jari: 'JARI (1ª instância)', cetran: 'CETRAN (2ª instância)', outro: 'Outro' };
export const APPEAL_RESULTS = { em_julgamento: 'Em julgamento', deferido: 'Deferido', indeferido: 'Indeferido' };
export function fineExtra(cid, actor, fineId) {
  requirePerm(actor, 'frota.ver');
  const f = fine(cid, actor, fineId);
  const organ = f.organ_supplier_id ? db.prepare('SELECT id, name, cnpj AS doc FROM suppliers WHERE id = ? AND company_id = ?').get(f.organ_supplier_id, cid) : null;
  const infraction = f.code ? db.prepare('SELECT code, description, severity, points, amount_cents FROM lv186_infractions WHERE company_id = ? AND lower(code) = lower(?)').get(cid, f.code) : null;
  const appeals = db.prepare('SELECT * FROM lv186_fine_appeals WHERE fine_id = ? AND company_id = ? ORDER BY filed_on, id').all(f.id, cid)
    .map((a) => ({ ...a, instance_label: APPEAL_INSTANCES[a.instance] || a.instance, result_label: APPEAL_RESULTS[a.result] || a.result, late: a.result === 'em_julgamento' && !!a.deadline_on && a.deadline_on < today() }));
  return { fine_id: f.id, plate: f.plate, ait: f.ait, organ: f.organ, organ_supplier: organ, infraction, appeals, instances: APPEAL_INSTANCES, results: APPEAL_RESULTS };
}
/** Liga o órgão autuador da multa ao cadastro do fornecedor (para a conta a pagar sair no nome certo). Vazio desliga. */
export function setFineOrgan(cid, actor, fineId, supplierId) {
  person(actor); requirePerm(actor, 'frota.editar');
  const f = fine(cid, actor, fineId);
  let s = null;
  if (supplierId) { s = db.prepare('SELECT id, name FROM suppliers WHERE id = ? AND company_id = ?').get(Number(supplierId), cid); if (!s) throw fail('NAO_ENCONTRADO', 'Fornecedor não encontrado', 404); }
  db.prepare('UPDATE fleet_fines SET organ_supplier_id = ?, updated_at = ? WHERE id = ?').run(s?.id ?? null, now(), f.id);
  audit(cid, actor, 'locavia186.multa_orgao', 'fleet_fine', f.id, { fornecedor: s?.id ?? null });
  return fineExtra(cid, actor, f.id);
}
export function saveAppeal(cid, actor, fineId, id, b = {}) {
  person(actor); requirePerm(actor, 'frota.editar');
  const f = fine(cid, actor, fineId);
  const cur = id ? db.prepare('SELECT * FROM lv186_fine_appeals WHERE id = ? AND fine_id = ? AND company_id = ?').get(Number(id), f.id, cid) : null;
  if (id && !cur) throw notFound();
  const pick = (k) => (b[k] === undefined ? cur?.[k] : b[k]);
  const instance = pick('instance');
  if (!Object.hasOwn(APPEAL_INSTANCES, instance)) throw fail('VALOR_INVALIDO', 'Escolha a instância do recurso');
  const result = pick('result') || 'em_julgamento';
  if (!Object.hasOwn(APPEAL_RESULTS, result)) throw fail('VALOR_INVALIDO', 'Resultado inválido');
  const filed = dateReq(pick('filed_on'), 'Data de entrada');
  const deadline = dateOrNull(pick('deadline_on'), 'Data limite');
  let decided = dateOrNull(pick('decided_on'), 'Data da decisão');
  if (deadline && deadline < filed) throw fail('DATA_INVALIDA', 'A data limite é anterior à entrada do recurso');
  if (result === 'em_julgamento') decided = null;
  else { decided ||= today(); if (decided < filed) throw fail('DATA_INVALIDA', 'A decisão é anterior à entrada do recurso'); }
  const v = [instance, filed, deadline, txt(pick('protocol'), 60), result, decided, txt(pick('notes'), 1000)];
  const t = now();
  const aid = cur ? (db.prepare('UPDATE lv186_fine_appeals SET instance = ?, filed_on = ?, deadline_on = ?, protocol = ?, result = ?, decided_on = ?, notes = ?, updated_at = ? WHERE id = ?').run(...v, t, cur.id), cur.id)
    : Number(db.prepare('INSERT INTO lv186_fine_appeals (company_id, fine_id, instance, filed_on, deadline_on, protocol, result, decided_on, notes, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(cid, f.id, ...v, uid(actor), t, t).lastInsertRowid);
  audit(cid, actor, cur ? 'locavia186.recurso_alterado' : 'locavia186.recurso_registrado', 'fleet_fine', f.id, { recurso: aid, instancia: instance, resultado: result });
  return fineExtra(cid, actor, f.id);
}

// ---------------------------------------------------------------- frota: histórico de km, km em lote, restrição em lote
function vehicle(cid, actor, id) {
  const v = db.prepare('SELECT id, plate, brand, model, km, status, restriction, restriction_reason FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!v || !vehicleInScope(cid, scopeOf(actor, cid), v.id)) throw notFound();
  return v;
}
/** Histórico de km do carro: entradas e saídas (169) + alterações feitas por esta tela, do mais novo para o mais antigo. */
export function kmHistory(cid, actor, vehicleId) {
  requirePerm(actor, 'frota.ver');
  const v = vehicle(cid, actor, vehicleId);
  const mov = db.prepare("SELECT m.at_date AS date, m.at_time AS time, m.kind, m.km, u.name AS by_name FROM fleet_movements m LEFT JOIN users u ON u.id = m.created_by WHERE m.vehicle_id = ? AND m.company_id = ? AND m.km IS NOT NULL").all(v.id, cid)
    .map((m) => ({ date: m.date, time: m.time || '', operation: m.kind === 'entrada' ? 'Entrada (devolução)' : 'Saída', km_before: null, km_after: m.km, note: null, by_name: m.by_name }));
  const log = db.prepare('SELECT l.*, u.name AS by_name FROM lv186_km_log l LEFT JOIN users u ON u.id = l.created_by WHERE l.vehicle_id = ? AND l.company_id = ?').all(v.id, cid)
    .map((l) => ({ date: localDate(l.created_at), time: new Date((l.created_at - 4 * 3600) * 1000).toISOString().slice(11, 16), operation: l.operation === 'lote' ? 'Atualização em lote' : 'Atualização manual', km_before: l.km_before, km_after: l.km_after, note: l.note, by_name: l.by_name }));
  const list = [...mov, ...log].sort((a, b) => (`${b.date} ${b.time}`).localeCompare(`${a.date} ${a.time}`));
  return { vehicle: { id: v.id, plate: v.plate, name: [v.brand, v.model].filter(Boolean).join(' '), km: v.km }, list };
}
/**
 * Atualiza o km de vários carros de uma vez (LOCAVIA: "Atualizar km em lote", só carros DISPONÍVEIS — carro na rua
 * recebe o km na devolução). O km nunca desce (mesma regra do resto da Frota). Tudo ou nada.
 */
export function kmBatch(cid, actor, b = {}) {
  person(actor); requirePerm(actor, 'frota.editar');
  const items = Array.isArray(b.items) ? b.items.filter((i) => i && i.km !== '' && i.km != null) : [];
  if (!items.length) throw fail('SEM_ITENS', 'Informe o km de pelo menos um carro');
  if (items.length > 500) throw fail('MUITOS_ITENS', 'No máximo 500 carros por vez');
  const note = txt(b.note, 200);
  const t = now();
  return db.transaction(() => {
    const done = [];
    for (const it of items) {
      const v = vehicle(cid, actor, it.vehicle_id);
      const km = intOrNull(it.km, `${v.plate}: km`, 3000000);
      if (v.status !== 'disponivel') throw fail('SITUACAO_INVALIDA', `${v.plate}: só carro disponível entra na atualização em lote`, 409);
      if (v.km != null && km < v.km) throw fail('KM_MENOR', `${v.plate}: o km informado (${km}) é menor que o atual (${v.km})`, 409);
      if (km === v.km) continue;
      db.prepare('UPDATE fleet_vehicles SET km = ?, km_at = ?, updated_at = ? WHERE id = ?').run(km, today(), t, v.id);
      db.prepare('INSERT INTO lv186_km_log (company_id, vehicle_id, km_before, km_after, operation, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(cid, v.id, v.km, km, items.length > 1 ? 'lote' : 'manual', note, uid(actor), t);
      done.push({ vehicle_id: v.id, plate: v.plate, km_before: v.km, km_after: km });
    }
    audit(cid, actor, 'locavia186.km_lote', 'fleet_vehicle', null, { carros: done.length });
    return { updated: done.length, list: done };
  })();
}
/** Carros disponíveis (das unidades da pessoa) para a tela de km em lote e de restrição em lote. */
export function fleetForBatch(cid, actor, { status = '' } = {}) {
  requirePerm(actor, 'frota.ver');
  const vis = visibleVehicleIds(cid, scopeOf(actor, cid));
  return db.prepare("SELECT id, plate, brand, model, km, status, restriction, restriction_reason FROM fleet_vehicles WHERE company_id = ? AND status NOT IN ('vendido', 'inativo') AND (? = '' OR status = ?) ORDER BY plate LIMIT 3000").all(cid, status, status)
    .filter((v) => !vis || vis.has(v.id)).map((v) => ({ ...v, status_label: VEHICLE_STATUS[v.status] || v.status, restriction_label: v.restriction ? (RESTRICTIONS[v.restriction] || v.restriction) : null }));
}
/** Aplica ou remove (restriction vazio) a restrição em vários carros, com motivo. Tudo ou nada. */
export function restrictBatch(cid, actor, b = {}) {
  person(actor); requirePerm(actor, 'frota.editar');
  const ids = [...new Set((Array.isArray(b.vehicle_ids) ? b.vehicle_ids : []).map(Number).filter((n) => n > 0))];
  if (!ids.length) throw fail('SEM_ITENS', 'Escolha pelo menos um carro');
  if (ids.length > 500) throw fail('MUITOS_ITENS', 'No máximo 500 carros por vez');
  const restriction = b.restriction ? (Object.hasOwn(RESTRICTIONS, b.restriction) ? b.restriction : (() => { throw fail('VALOR_INVALIDO', 'Restrição inválida'); })()) : null;
  const reason = txt(b.reason, 200);
  if (!reason || reason.length < 3) throw fail('MOTIVO', 'Informe o motivo');
  const t = now();
  return db.transaction(() => {
    const done = [];
    for (const id of ids) {
      const v = vehicle(cid, actor, id);
      db.prepare('UPDATE fleet_vehicles SET restriction = ?, restriction_reason = ?, updated_at = ? WHERE id = ?').run(restriction, restriction ? reason : null, t, v.id);
      audit(cid, actor, restriction ? 'locavia186.restricao_aplicada' : 'locavia186.restricao_removida', 'fleet_vehicle', v.id, { restricao: restriction, antes: v.restriction, motivo: reason });
      done.push(v.plate);
    }
    return { updated: done.length, plates: done, restriction, restriction_label: restriction ? RESTRICTIONS[restriction] : null };
  })();
}

// ---------------------------------------------------------------- itens do contrato com fornecedor
export const ITEM_KINDS = { material: 'Material', servico: 'Serviço' };
function thirdContract(cid, actor, id, write = false) {
  requirePerm(actor, write ? 'juridico.gerenciar' : 'juridico.ver');
  const c = db.prepare('SELECT id, number, counterparty, status FROM legal_third_contracts WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!c) throw notFound();
  return c;
}
export function contractItems(cid, actor, contractId) {
  const c = thirdContract(cid, actor, contractId);
  const list = db.prepare('SELECT id, kind, description, unit, qty_milli, unit_cents, active FROM lv186_supplier_contract_items WHERE contract_id = ? AND company_id = ? ORDER BY active DESC, id').all(c.id, cid)
    .map((i) => ({ ...i, kind_label: ITEM_KINDS[i.kind] || i.kind, total_cents: Math.round(i.qty_milli * i.unit_cents / 1000) }));
  return { contract: c, list, total_cents: list.filter((i) => i.active).reduce((s, i) => s + i.total_cents, 0), kinds: ITEM_KINDS };
}
export function saveContractItem(cid, actor, contractId, id, b = {}) {
  person(actor);
  const c = thirdContract(cid, actor, contractId, true);
  const cur = id ? db.prepare('SELECT * FROM lv186_supplier_contract_items WHERE id = ? AND contract_id = ? AND company_id = ?').get(Number(id), c.id, cid) : null;
  if (id && !cur) throw notFound();
  const kind = b.kind === undefined ? cur?.kind || 'material' : (Object.hasOwn(ITEM_KINDS, b.kind) ? b.kind : (() => { throw fail('VALOR_INVALIDO', 'Tipo inválido'); })());
  const description = b.description === undefined ? cur?.description : txt(b.description, 200);
  if (!description) throw fail('CAMPO_OBRIGATORIO', 'Informe a descrição do item');
  let qty = cur?.qty_milli ?? 1000;
  if (b.qty !== undefined) { const n = Number(String(b.qty).replace(',', '.')); if (!Number.isFinite(n) || n <= 0 || n > 1e6) throw fail('VALOR_INVALIDO', 'Quantidade inválida'); qty = Math.round(n * 1000); }
  const unitCents = b.unit_value === undefined ? cur?.unit_cents ?? 0 : (cents(b.unit_value, 'Valor unitário') ?? 0);
  const active = b.active === undefined ? cur?.active ?? 1 : (truthy(b.active) ? 1 : 0);
  const unit = b.unit === undefined ? cur?.unit ?? null : txt(b.unit, 20);
  const t = now();
  const iid = cur ? (db.prepare('UPDATE lv186_supplier_contract_items SET kind = ?, description = ?, unit = ?, qty_milli = ?, unit_cents = ?, active = ?, updated_at = ? WHERE id = ?').run(kind, description, unit, qty, unitCents, active, t, cur.id), cur.id)
    : Number(db.prepare('INSERT INTO lv186_supplier_contract_items (company_id, contract_id, kind, description, unit, qty_milli, unit_cents, active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(cid, c.id, kind, description, unit, qty, unitCents, active, uid(actor), t, t).lastInsertRowid);
  audit(cid, actor, 'locavia186.contrato_item', 'legal_third_contract', c.id, { item: iid, ativo: active });
  return contractItems(cid, actor, c.id);
}
export function listThirdContracts(cid, actor) {
  requirePerm(actor, 'juridico.ver');
  return comTeto("SELECT c.id, c.number, c.counterparty, c.object, c.status, (SELECT COUNT(*) FROM lv186_supplier_contract_items i WHERE i.contract_id = c.id AND i.active = 1) AS items FROM legal_third_contracts c WHERE c.company_id = ? ORDER BY c.id DESC", [cid], 500); // 222 (P-221a)
}

// ---------------------------------------------------------------- relatório: pagamentos abertos por fornecedor
const PAY_COLS = [['fornecedor', 'Fornecedor'], ['documento', 'CPF/CNPJ'], ['description', 'Descrição'], ['ref', 'Documento'], ['vencimento', 'Vencimento'], ['situacao', 'Situação'], ['valor', 'Valor em aberto (R$)']];
export function openPayables(cid, actor, f = {}) {
  requirePerm(actor, 'financeiro.ver');
  const from = dateOrNull(f.from, 'Vencimento de');
  const to = dateOrNull(f.to, 'Vencimento até');
  const u = unitClause(scopeOf(actor, cid), 'e.unit_id');
  const q = `%${(txt(f.q, 80) || '').toLowerCase()}%`;
  const rows = db.prepare(`SELECT e.id, e.doc, e.name, e.supplier_id, e.description, e.ref, e.due_date, e.amount_cents, COALESCE(e.paid_cents, 0) AS paid_cents, s.name AS supplier_name
    FROM fin_entries e LEFT JOIN suppliers s ON s.id = e.supplier_id AND s.company_id = e.company_id
    WHERE e.company_id = ? AND e.audience = 'fornecedor' AND e.status = 'aberto' AND (? IS NULL OR e.due_date >= ?) AND (? IS NULL OR e.due_date <= ?)
      AND (lower(COALESCE(s.name, e.name, '')) LIKE ? OR e.doc LIKE ?)${u.sql} ORDER BY lower(COALESCE(s.name, e.name, '')), e.due_date LIMIT 20000`).all(cid, from, from, to, to, q, q, ...u.args);
  const t = today();
  const list = rows.map((e) => { const open = e.amount_cents - e.paid_cents; return { ...e, open_cents: open, fornecedor: e.supplier_name || e.name || '(sem nome)', documento: e.doc ? fmtDoc(e.doc) : '', vencimento: br(e.due_date), overdue: !!e.due_date && e.due_date < t, situacao: e.due_date && e.due_date < t ? 'Vencido' : 'A vencer', valor: brl(open) }; }).filter((e) => e.open_cents > 0);
  const by = new Map();
  for (const e of list) { const k = e.doc || e.fornecedor; const g = by.get(k) || { fornecedor: e.fornecedor, documento: e.documento, entries: 0, open_cents: 0, overdue_cents: 0 }; g.entries++; g.open_cents += e.open_cents; if (e.overdue) g.overdue_cents += e.open_cents; by.set(k, g); }
  return { from, to, list, suppliers: [...by.values()].sort((a, b) => b.open_cents - a.open_cents), total_cents: list.reduce((s, e) => s + e.open_cents, 0) };
}
export function openPayablesFile(cid, actor, f = {}, fmt = 'csv') {
  person(actor);
  const r = openPayables(cid, actor, f);
  audit(cid, actor, 'locavia186.relatorio_exportado', 'report', null, { relatorio: 'pagamentos_abertos_fornecedor', formato: fmt, linhas: r.list.length });
  const sub = `${r.list.length} conta(s) em aberto · total R$ ${brl(r.total_cents)} · emitido em ${br(today())}`;
  return fmt === 'pdf' ? pdfFile(cid, 'pagamentos-abertos-por-fornecedor', 'Pagamentos abertos por fornecedor', sub, PAY_COLS, r.list) : csvFile('pagamentos-abertos-por-fornecedor', PAY_COLS, r.list);
}

// ---------------------------------------------------------------- impressos (manuais 08, 14, 18, 21, 23)
// Só leitura: cada impresso usa a consulta que a tela já usa (mesma permissão e mesma unidade) e monta o PDF/CSV.
const docPdf = (cid, name, title, blocks) => ({ filename: `${name}.pdf`, content: buildPdf([{ kind: 'title', text: title }, ...blocks.filter((b) => b && b.text)], { footer: title, ...marcaPdf(cid) }) });
const exported = (cid, actor, relatorio, formato, linhas) => audit(cid, actor, 'locavia186.relatorio_exportado', 'report', null, { relatorio, formato, linhas });
const dt = (tsec) => (tsec ? br(localDate(tsec)) : '');
/** 200 (P-199c): data que pode vir como AAAA-MM-DD ou como instante em segundos (a devolução do fechamento é um instante): sempre dd/mm/aaaa, com a hora de Cuiabá quando houver. */
const quando = (v) => {
  if (v == null || v === '') return '—';
  if (typeof v === 'number' || /^\d{9,}$/.test(String(v))) { const d = new Date((Number(v) - 4 * 3600) * 1000); const p2 = (n) => String(n).padStart(2, '0'); return `${dt(Number(v))} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`; }
  return br(v);
};

/** Resumo do fechamento da locação (RAC) para imprimir e entregar ao cliente. Os valores são os já gravados. */
/**
 * 204: a observação de cada linha do fechamento mistura o fato (o que a vistoria achou, quanto rodou) com a instrução
 * para quem fecha ("informe o valor", "mudar pede justificativa"). O resumo impresso/enviado é para o CLIENTE: ficam
 * só as frases de fato. Nada muda no fechamento gravado nem na tela de quem fecha.
 */
const INSTRUCAO_INTERNA = /informe o valor|ponha 0|pede justificativa|n[aã]o cadastrad[oa]|depende do contrato\/pol[ií]tica|^regra da empresa\/cliente/i;
export const notaParaCliente = (note) => String(note || '').split(/(?<=[.!?])\s+(?=[A-ZÀ-Ú0-9])/).map((s) => s.trim()).filter((s) => s && !INSTRUCAO_INTERNA.test(s)).join(' ');
export function closingPdf(cid, actor, id) {
  person(actor); requirePerm(actor, 'reservas.ver');
  const c = closingDetail(cid, id);
  reservation(cid, actor, c.reservation_id); // unidade do usuário restrito
  const lines = (c.lines || []).filter((l) => l.amount_cents);
  const blocks = [
    { kind: 'subtitle', text: `Reserva ${c.reservation_code} · ${c.customer_name || ''}` },
    { kind: 'p', text: `Situação: ${c.status === 'fechado' ? 'Fechado' : 'Cancelado'} · Devolução: ${quando(c.returned_at)} · Diárias contratadas: ${c.days_contracted ?? '—'} · Diárias cobradas: ${c.days_charged ?? '—'}${c.km_driven != null ? ` · Km rodado: ${c.km_driven}` : ''}${c.franchise_km != null ? ` · Franquia: ${c.franchise_km} km` : ''}` },
    { kind: 'subtitle', text: 'Cobranças e créditos do fechamento' },
    ...(lines.length ? lines.map((l) => ({ kind: 'p', text: `${l.kind === 'credito' ? '(−) ' : ''}${l.label}: R$ ${brl(l.amount_cents)}${notaParaCliente(l.note) ? ` — ${notaParaCliente(l.note)}` : ''}` })) : [{ kind: 'p', text: 'Sem cobranças nem créditos no fechamento.' }]),
    { kind: 'p', text: `Cobranças: R$ ${brl(c.charges_cents)} · Créditos: R$ ${brl(c.credits_cents)} · Saldo do fechamento: R$ ${brl(c.net_cents)}` },
    { kind: 'small', text: `Fechado por ${c.closed_by_name || '—'} em ${dt(c.closed_at)}.${c.intact ? '' : ' ATENÇÃO: o registro deste fechamento foi alterado depois de gravado.'}` },
    { kind: 'small', text: 'Este resumo não é nota fiscal nem recibo de pagamento.' },
  ];
  exported(cid, actor, 'fechamento_locacao', 'pdf', lines.length);
  return docPdf(cid, `fechamento-${c.reservation_code}`, 'Fechamento da locação', blocks);
}

/** Ordem de serviço para imprimir e levar à oficina. */
export function orderPdf(cid, actor, id) {
  person(actor);
  const o = orderDetail(cid, actor, id); // exige ver manutenção
  const scope = scopeOf(actor, cid);
  if (scope && !vehicleInScope(cid, scope, o.vehicle_id)) throw notFound();
  const blocks = [
    { kind: 'subtitle', text: `${o.code} · ${o.plate} ${o.vehicle_label}` },
    { kind: 'p', text: `Tipo: ${o.kind_label} · Situação: ${o.status_label}${o.km != null ? ` · Km: ${o.km}` : ''}${o.expected_return ? ` · Previsão de volta: ${br(o.expected_return)}` : ''}` },
    { kind: 'p', text: `Fornecedor: ${o.supplier_name || '—'}` },
    { kind: 'p', text: `Problema / serviço pedido: ${o.problem || '—'}` },
    { kind: 'subtitle', text: 'Itens' },
    ...(o.items.length ? o.items.map((i) => ({ kind: 'p', text: `${i.kind_label}: ${i.description || i.name || ''} · ${i.qty} × R$ ${brl(i.unit_cents)} = R$ ${brl(i.total_cents ?? Math.round((i.qty_milli * (i.unit_cents || 0)) / 1000))}` })) : [{ kind: 'p', text: 'Sem itens lançados.' }]),
    { kind: 'p', text: `Total: R$ ${brl(o.total_cents ?? o.items.reduce((sum, i) => sum + (i.total_cents ?? Math.round((i.qty_milli * (i.unit_cents || 0)) / 1000)), 0))}` },
    { kind: 'small', text: `Aberta por ${o.created_by_name || '—'}${o.approved_by_name ? ` · Aprovada por ${o.approved_by_name}` : ''}` },
    { kind: 'p', text: ' ' }, { kind: 'p', text: 'Recebido pela oficina: ______________________________   Data: ____/____/______' },
  ];
  exported(cid, actor, 'ordem_servico', 'pdf', o.items.length);
  return docPdf(cid, `os-${o.code}`, 'Ordem de serviço', blocks);
}
const OS_COLS = [['code', 'OS'], ['plate', 'Placa'], ['vehicle_label', 'Carro'], ['kind_label', 'Tipo'], ['status_label', 'Situação'], ['supplier_name', 'Fornecedor'], ['problem', 'Problema'], ['previsao', 'Previsão de volta'], ['total', 'Total (R$)']];
export function ordersFile(cid, actor, f = {}, fmt = 'csv') {
  person(actor);
  const rows = listOrders(cid, actor, { status: String(f.status || 'abertas'), q: String(f.q || '') }).map((o) => ({ ...o, previsao: br(o.expected_return), total: brl(o.total_cents) }));
  exported(cid, actor, 'ordens_servico', fmt, rows.length);
  return fmt === 'pdf' ? pdfFile(cid, 'ordens-de-servico', 'Ordens de serviço', `${rows.length} ordem(ns) · filtro: ${String(f.status || 'abertas')}`, OS_COLS, rows) : csvFile('ordens-de-servico', OS_COLS, rows);
}
const NF_COLS = [['number', 'Número'], ['series', 'Série'], ['fornecedor', 'Fornecedor'], ['documento', 'CPF/CNPJ'], ['entrada', 'Entrada'], ['emissao', 'Emissão'], ['status_label', 'Situação'], ['valor', 'Valor (R$)'], ['impostos', 'Impostos (R$)'], ['access_key', 'Chave de acesso']];
/** Lista de notas fiscais de entrada. NÃO é o "Excel Contábil": o layout contábil é do contador. */
export function nfFile(cid, actor, f = {}, fmt = 'csv') {
  person(actor);
  const rows = listNf(cid, actor, { status: String(f.status || ''), q: String(f.q || ''), from: String(f.from || ''), to: String(f.to || ''), teto: 0 }) // 221: o arquivo leva todas as notas do filtro
    .map((n) => ({ ...n, fornecedor: n.supplier_name, documento: fmtDoc(n.supplier_doc) || n.supplier_doc, entrada: br(n.entry_date), emissao: br(n.issue_date), valor: brl(n.doc_cents), impostos: brl(n.taxes_cents) }));
  exported(cid, actor, 'nf_entrada', fmt, rows.length);
  return fmt === 'pdf' ? pdfFile(cid, 'notas-de-entrada', 'Notas fiscais de entrada', `${rows.length} nota(s)`, NF_COLS, rows) : csvFile('notas-de-entrada', NF_COLS, rows);
}
const PM_COLS = [['plate', 'Placa'], ['carro', 'Carro'], ['plan', 'Plano'], ['name', 'Item'], ['level_label', 'Situação'], ['km', 'Km atual'], ['due_km', 'Km previsto'], ['prevista', 'Data prevista']];
/** Relatório de manutenção preventiva (agenda dos próximos dias) em PDF. */
export function pmAgendaPdf(cid, actor, f = {}) {
  person(actor);
  const a = pmAgenda(cid, actor, { days: f.days, level: String(f.level || '') });
  const rows = a.list.map((x) => ({ ...x, carro: [x.brand, x.model].filter(Boolean).join(' '), prevista: br(x.predicted_date || x.due_date) }));
  exported(cid, actor, 'preventiva_agenda', 'pdf', rows.length);
  return pdfFile(cid, 'manutencao-preventiva', 'Manutenção preventiva', `Até ${br(a.until)} · vencidos: ${a.summary.vencidos} · chegando: ${a.summary.chegando} · previstos: ${a.summary.previstos} · carros sem plano: ${a.summary.sem_plano}`, PM_COLS, rows);
}
/** Planos de manutenção preventiva (itens, intervalo e carros de cada plano) em PDF. */
export function pmPlansPdf(cid, actor) {
  person(actor);
  const plans = listPlans(cid, actor).list;
  const blocks = [];
  for (const p of plans) {
    blocks.push({ kind: 'subtitle', text: `${p.name}${p.active ? '' : ' (inativo)'}` });
    for (const i of p.items) blocks.push({ kind: 'p', text: `${i.kind_label}: ${i.name}${i.every_km ? ` · a cada ${i.every_km} km` : ''}${i.every_months ? ` · a cada ${i.every_months} mês(es)` : ''}${i.active ? '' : ' (inativo)'}` });
    if (!p.items.length) blocks.push({ kind: 'p', text: 'Plano sem itens.' });
    blocks.push({ kind: 'small', text: `Carros neste plano: ${p.vehicles.length ? p.vehicles.map((v) => v.plate).join(', ') : 'nenhum'}` });
  }
  if (!plans.length) blocks.push({ kind: 'p', text: 'Nenhum plano de manutenção cadastrado.' });
  exported(cid, actor, 'preventiva_planos', 'pdf', plans.length);
  return docPdf(cid, 'planos-de-manutencao', 'Planos de manutenção preventiva', blocks);
}
/** Multas com vencimento nos próximos dias e ainda não pagas ao órgão (cartão "pagamentos nos próximos 5 dias"). */
export function finesDueSoon(cid, actor, days = 5) {
  requirePerm(actor, 'frota.ver');
  const n = Math.min(60, Math.max(1, Number(days) || 5));
  const from = today(); const to = localDate(now() + n * 86400);
  const scope = scopeOf(actor, cid);
  const rows = db.prepare(`SELECT id, plate, vehicle_id, ait, organ, payment_due, amount_cents, status FROM fleet_fines
    WHERE company_id = ? AND paid_at IS NULL AND status NOT IN ('cancelada') AND payment_due IS NOT NULL AND payment_due <= ? ORDER BY payment_due, id LIMIT 300`).all(cid, to)
    .filter((f) => !scope || vehicleInScope(cid, scope, f.vehicle_id)).map((f) => ({ ...f, overdue: f.payment_due < from }));
  return { days: n, from, to, list: rows, total_cents: rows.reduce((sum, f) => sum + (f.amount_cents || 0), 0), overdue: rows.filter((f) => f.overdue).length };
}

// ---------------------------------------------------------------- rotas
export function meta(cid, actor) {
  const p = (k) => can(actor, k);
  return {
    can: Object.fromEntries(['reservas.ver', 'reservas.criar', 'locacoes.gerenciar', 'crm.ver', 'crm.editar', 'fornecedores.aprovar', 'compras.gerenciar', 'frota.ver', 'frota.editar', 'juridico.ver', 'juridico.gerenciar', 'financeiro.ver', 'manutencao.ver', 'compras.nf_entrada'].map((k) => [k, p(k)])),
    lookup_kinds: LOOKUP_KINDS, occ_kinds: OCC_KINDS, person_types: PERSON_TYPES, people_kinds: PEOPLE_KINDS, severities: SEVERITIES,
    appeal_instances: APPEAL_INSTANCES, appeal_results: APPEAL_RESULTS, restrictions: RESTRICTIONS, item_kinds: ITEM_KINDS,
  };
}
export function locavia186Router({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const status = (err) => err.status || (err.name === 'PermissionError' ? 403 : err.code === 'NAO_ENCONTRADO' ? 404 : 400);
  const reply = (res, err) => { if (status(err) >= 500) console.error('Frente 186:', err); res.status(status(err)).json({ error: err.message || 'Erro', code: err.code || null }); };
  const wrap = (fn) => (req, res) => { try { res.json(fn(req)); } catch (err) { reply(res, err); } };
  const file = (fn) => (req, res) => {
    try {
      const fmt = req.params.fmt === 'pdf' ? 'pdf' : req.params.fmt === 'csv' ? 'csv' : null;
      if (!fmt) throw fail('NAO_ENCONTRADO', 'Formato não disponível', 404);
      const out = fn(req, fmt);
      res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
      res.type(fmt === 'pdf' ? 'application/pdf' : 'text/csv; charset=utf-8').send(out.content);
    } catch (err) { reply(res, err); }
  };
  const A = (req) => [cid(req), actor(req)];
  r.get('/meta', auth, wrap((req) => meta(...A(req))));
  const only = (want, fn) => file((req, fmt) => { if (fmt !== want) throw fail('NAO_ENCONTRADO', 'Formato não disponível', 404); return fn(req); });
  r.get('/impressos/fechamento/:id.:fmt', auth, only('pdf', (req) => closingPdf(...A(req), req.params.id)));
  r.get('/impressos/os/:id.:fmt', auth, only('pdf', (req) => orderPdf(...A(req), req.params.id)));
  r.get('/impressos/os.:fmt', auth, file((req, fmt) => ordersFile(...A(req), req.query || {}, fmt)));
  r.get('/impressos/nf-entrada.:fmt', auth, file((req, fmt) => nfFile(...A(req), req.query || {}, fmt)));
  r.get('/impressos/preventiva.:fmt', auth, only('pdf', (req) => pmAgendaPdf(...A(req), req.query || {})));
  r.get('/impressos/planos-preventiva.:fmt', auth, only('pdf', (req) => pmPlansPdf(...A(req))));
  r.get('/multas-a-vencer', auth, wrap((req) => finesDueSoon(...A(req), req.query.days)));
  r.get('/tabelas/:kind', auth, wrap((req) => listLookups(...A(req), req.params.kind)));
  r.post('/tabelas/:kind', auth, wrap((req) => saveLookup(...A(req), req.params.kind, null, req.body || {})));
  r.put('/tabelas/:kind/:id', auth, wrap((req) => saveLookup(...A(req), req.params.kind, req.params.id, req.body || {})));
  r.get('/reservas/:id', auth, wrap((req) => reservationExtra(...A(req), req.params.id)));
  r.put('/reservas/:id', auth, wrap((req) => saveReservationExtra(...A(req), req.params.id, req.body || {})));
  r.get('/ocorrencias', auth, wrap((req) => listOccurrences(...A(req), req.query || {})));
  r.post('/ocorrencias', auth, wrap((req) => createOccurrence(...A(req), req.body || {})));
  r.get('/ocorrencias.:fmt', auth, file((req, fmt) => occurrencesFile(...A(req), req.query || {}, fmt)));
  r.get('/clientes/:id/condutores', auth, wrap((req) => listDrivers(...A(req), req.params.id)));
  r.post('/clientes/:id/condutores/:did/principal', auth, wrap((req) => setMainDriver(...A(req), req.params.id, req.params.did)));
  r.post('/fornecedores', auth, wrap((req) => createSupplier(...A(req), req.body || {})));
  r.get('/fornecedores/:id', auth, wrap((req) => getSupplier(...A(req), req.params.id)));
  r.put('/fornecedores/:id', auth, wrap((req) => updateSupplier(...A(req), req.params.id, req.body || {})));
  r.post('/fornecedores/:id/gerar-cliente', auth, wrap((req) => supplierToCustomer(...A(req), req.params.id)));
  r.get('/pessoas', auth, wrap((req) => peopleReport(...A(req), req.query || {})));
  r.get('/pessoas.:fmt', auth, file((req, fmt) => peopleFile(...A(req), req.query || {}, fmt)));
  r.get('/infracoes', auth, wrap((req) => { const list = listInfractions(...A(req), req.query || {}); return req.query.com_total === '1' ? comLista(list) : list; })); // 222 (P-221a): ?com_total=1 → { list, total, limite, cortada }
  r.post('/infracoes', auth, wrap((req) => saveInfraction(...A(req), null, req.body || {})));
  r.put('/infracoes/:id', auth, wrap((req) => saveInfraction(...A(req), req.params.id, req.body || {})));
  r.get('/multas/:id', auth, wrap((req) => fineExtra(...A(req), req.params.id)));
  r.put('/multas/:id/orgao', auth, wrap((req) => setFineOrgan(...A(req), req.params.id, (req.body || {}).supplier_id)));
  r.post('/multas/:id/recursos', auth, wrap((req) => saveAppeal(...A(req), req.params.id, null, req.body || {})));
  r.put('/multas/:id/recursos/:aid', auth, wrap((req) => saveAppeal(...A(req), req.params.id, req.params.aid, req.body || {})));
  r.get('/frota/carros', auth, wrap((req) => fleetForBatch(...A(req), req.query || {})));
  r.get('/frota/carros/:id/km', auth, wrap((req) => kmHistory(...A(req), req.params.id)));
  r.post('/frota/km-lote', auth, wrap((req) => kmBatch(...A(req), req.body || {})));
  r.post('/frota/restricao-lote', auth, wrap((req) => restrictBatch(...A(req), req.body || {})));
  r.get('/contratos-fornecedor', auth, wrap((req) => { const list = listThirdContracts(...A(req)); return req.query.com_total === '1' ? comLista(list) : list; })); // 222 (P-221a)
  r.get('/contratos-fornecedor/:id/itens', auth, wrap((req) => contractItems(...A(req), req.params.id)));
  r.post('/contratos-fornecedor/:id/itens', auth, wrap((req) => saveContractItem(...A(req), req.params.id, null, req.body || {})));
  r.put('/contratos-fornecedor/:id/itens/:iid', auth, wrap((req) => saveContractItem(...A(req), req.params.id, req.params.iid, req.body || {})));
  r.get('/pagamentos-abertos', auth, wrap((req) => openPayables(...A(req), req.query || {})));
  r.get('/pagamentos-abertos.:fmt', auth, file((req, fmt) => openPayablesFile(...A(req), req.query || {}, fmt)));
  return r;
}
