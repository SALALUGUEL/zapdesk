// ---------------------------------------------------------------------------
// LIGAÇÕES ENTRE MÓDULOS — rodada 2 (frente de integrações internas, migração 107).
// Cada ligação é ADITIVA: nada muda no fluxo de quem não usa, cada uma confere as permissões dos DOIS módulos,
// respeita o escopo de unidade (src/core/escopo.js) e o isolamento por empresa, grava audit() e nunca duplica.
// Todas são feitas por PESSOAS (o Lion nunca: todas as permissões envolvidas estão em HUMAN_ONLY).
//
//  1) Licitações → Frota: carros ligados ao contrato público (titular ou reserva), com início/fim, substituição
//     (o carro que sai e o que entra ficam ligados) e histórico. Aparece na 🕒 linha do tempo do carro
//     (src/frota/gestao.js, tipo "licitacao"). Um carro só fica num contrato público por vez.
//  2) Licitações → Faturamento/Financeiro: a nota do contrato público (gov_invoices, inclusive a que veio da
//     medição atestada) pode virar a FATURA no 🧾 Faturamento, por escolha da pessoa, com a cobrança no 💰 Financeiro
//     (opção). Uma fatura viva por nota (gov_invoices.billing_invoice_id); a fatura mostra a origem.
//  3) Compras → OS: requisição de compra aberta da própria OS quando falta a peça (purchases.work_order_id e
//     vehicle_id). Não abre duas requisições em andamento para a mesma peça da mesma OS.
//     Pneus: a linha recebida de um item do estoque da categoria "pneu" pode virar pneus na 🛞 aba Pneus (um por
//     unidade recebida, nunca mais que o recebido). Ao montar um pneu que veio do estoque, a saída do estoque para o
//     carro é feita junto (estoque.movimentar), e o custo do pneu entra na 📈 Rentabilidade SÓ por essa saída.
//     O cadastro manual de pneus continua igual (o custo do pneu manual entra pela própria aba Pneus).
//  4) Frota → Financeiro: conta a RECEBER da venda do carro (desmobilização concluída), só por pessoa com
//     financeiro.editar, confirmando o valor. Fica sem placa (venda de carro não é receita de locação) e a
//     Contabilidade não a propõe como receita (a baixa do carro já reconhece a venda).
//  5) Jurídico ← Multas: defesa/recurso montado a partir da multa da frota com um MODELO do Jurídico cadastrado pela
//     empresa (campos {{multa.*}}). O sistema não tem texto jurídico pronto: sem modelo, não gera. Reaproveita o
//     processo do Jurídico já ligado à multa (um só por multa).
// Documentação: docs/LIGACOES.md
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { migration, hasColumn } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { isoDate } from './core/validate.js';
import { can, requirePerm, PermissionError } from './core/permissions.js';
import { scopeOf, assertVehicleInScope, vehicleInScope, visibleVehicleIds, unitInScope } from './core/escopo.js';
import './licitacoes/store.js';                 // 034, 095
import './frota/store.js';                      // 030
import './frota/multas.js';                     // 032
import { issueInvoice } from './faturamento.js'; // 043
import { createEntry, docOf } from './financeiro.js'; // 035
import * as compras from './compras.js';         // 049
import { osNumber } from './frota/ordens.js';    // 047
import * as pneus from './frota/pneus.js';       // 101
import './frota/desmobilizacao.js';              // 087
import * as jur from './juridico.js';            // 051


migration('107_lig_licitacoes', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS gov_contract_vehicles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    contract_id INTEGER NOT NULL REFERENCES gov_contracts(id),
    vehicle_id INTEGER NOT NULL REFERENCES fleet_vehicles(id),
    plate TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'titular',      -- titular | reserva
    start_date TEXT NOT NULL, end_date TEXT, end_reason TEXT,
    replaces_id INTEGER, replaced_by_id INTEGER, -- substituição: a alocação que saiu / a que entrou
    notes TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, ended_by INTEGER, ended_at INTEGER, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_gcv_contract ON gov_contract_vehicles(contract_id, end_date);
  CREATE INDEX IF NOT EXISTS idx_gcv_vehicle ON gov_contract_vehicles(vehicle_id, end_date);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_gcv_active ON gov_contract_vehicles(vehicle_id) WHERE end_date IS NULL;`);
  if (!hasColumn('gov_invoices', 'billing_invoice_id')) d.exec('ALTER TABLE gov_invoices ADD COLUMN billing_invoice_id INTEGER');
  if (!hasColumn('gov_contracts', 'organ_doc')) d.exec('ALTER TABLE gov_contracts ADD COLUMN organ_doc TEXT'); // CNPJ do órgão (para faturar)
});
migration('107_lig_compras', (d) => {
  if (!hasColumn('purchases', 'work_order_id')) d.exec('ALTER TABLE purchases ADD COLUMN work_order_id INTEGER');
  if (!hasColumn('purchases', 'vehicle_id')) d.exec('ALTER TABLE purchases ADD COLUMN vehicle_id INTEGER');
  d.exec('CREATE INDEX IF NOT EXISTS idx_purchases_wo ON purchases(work_order_id)');
  for (const [c, t] of [['stock_item_id', 'INTEGER'], ['stock_location_id', 'INTEGER'], ['receipt_line_id', 'INTEGER'], ['stock_movement_id', 'INTEGER']]) {
    if (!hasColumn('fleet_tires', c)) d.exec(`ALTER TABLE fleet_tires ADD COLUMN ${c} ${t}`);
  }
  d.exec('CREATE INDEX IF NOT EXISTS idx_tires_receipt_line ON fleet_tires(receipt_line_id)');
});
migration('107_lig_venda_multa', (d) => {
  if (!hasColumn('fleet_disposals', 'fin_entry_id')) d.exec('ALTER TABLE fleet_disposals ADD COLUMN fin_entry_id INTEGER');
  d.exec(`CREATE TABLE IF NOT EXISTS fleet_fine_legal_docs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    fine_id INTEGER NOT NULL REFERENCES fleet_fines(id),
    case_id INTEGER NOT NULL, generated_id INTEGER NOT NULL, template_id INTEGER,
    stage TEXT NOT NULL,                        -- defesa_previa | recurso_jari | recurso_cetran | outro
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ffld_fine ON fleet_fine_legal_docs(fine_id);`);
});

export const ROLES = { titular: 'Titular (do contrato)', reserva: 'Reserva' };
export const STAGES = { defesa_previa: 'Defesa prévia (autuação)', recurso_jari: 'Recurso à JARI (1ª instância)', recurso_cetran: 'Recurso ao CETRAN (2ª instância)', outro: 'Outro documento' };
const OPEN_PURCHASE = ['aberta', 'aguardando_aprovacao', 'aprovada', 'pedido', 'parcial'];
const OPEN_OS = ['aberta', 'orcamento', 'aprovada', 'em_execucao'];

const now = () => Math.floor(Date.now() / 1000);
const today = (t = now()) => new Date((t - 4 * 3600) * 1000).toISOString().slice(0, 10);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const br = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const dateOr = (v, label, fb = null) => { if (v === '' || v == null) return fb; const x = isoDate(v); if (!x) throw fail('DATA_INVALIDA', `${label}: data inválida`); return x; };
const who = (u) => ({ type: 'user', id: u.id });
const norm = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function person(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe fazem esta ligação entre módulos (o Lion nunca)');
  return actor.user;
}
function needAll(actor, perms, msg) {
  const u = person(actor);
  for (const p of perms) requirePerm(actor, p, msg);
  return u;
}
function needAny(actor, perms, msg) {
  const u = person(actor);
  if (!perms.some((p) => can(actor, p))) throw new PermissionError(msg);
  return u;
}

// =========================================================================== 1) LICITAÇÕES → FROTA

function contractOf(cid, id) {
  const c = db.prepare('SELECT * FROM gov_contracts WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!c) throw fail('NAO_ENCONTRADO', 'Contrato público não encontrado', 404);
  return c;
}
function vehicleOf(cid, actor, id) {
  const v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!v) throw fail('NAO_ENCONTRADO', 'Veículo não encontrado', 404);
  assertVehicleInScope(cid, scopeOf(actor, cid), v.id);
  return v;
}
function allocationOf(cid, actor, id) {
  const a = db.prepare('SELECT * FROM gov_contract_vehicles WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!a) throw fail('NAO_ENCONTRADO', 'Alocação não encontrada', 404);
  assertVehicleInScope(cid, scopeOf(actor, cid), a.vehicle_id);
  return a;
}
const allocRow = (a) => ({ ...a, role_label: ROLES[a.role] || a.role, active: !a.end_date });

/** Carros do contrato (ativos e histórico) e contagem × quantidade contratada. */
export function contractVehicles(cid, actor, contractId) {
  needAny(actor, ['licitacoes.ver', 'licitacoes.editar'], 'Sem permissão: ver licitações e contratos públicos');
  const c = contractOf(cid, contractId);
  const vis = visibleVehicleIds(cid, scopeOf(actor, cid));
  const list = db.prepare(`SELECT a.*, v.brand, v.model, v.year, v.status AS vehicle_status, u.name AS created_by_name
      FROM gov_contract_vehicles a JOIN fleet_vehicles v ON v.id = a.vehicle_id LEFT JOIN users u ON u.id = a.created_by
      WHERE a.contract_id = ? AND a.company_id = ? ORDER BY a.end_date IS NOT NULL, a.role, a.start_date DESC, a.id DESC`).all(c.id, cid)
    .filter((a) => !vis || vis.has(a.vehicle_id)).map(allocRow);
  const titular = list.filter((a) => a.active && a.role === 'titular').length;
  const reserva = list.filter((a) => a.active && a.role === 'reserva').length;
  const warnings = [];
  if (c.vehicles != null && titular > c.vehicles) warnings.push(`Há ${titular} carros titulares e o contrato prevê ${c.vehicles}`);
  if (c.vehicles != null && c.status === 'vigente' && titular < c.vehicles) warnings.push(`Faltam ${c.vehicles - titular} carro(s) titular(es) para a quantidade do contrato (${c.vehicles})`);
  return { contract: { id: c.id, organ: c.organ, number: c.number, vehicles: c.vehicles, status: c.status }, list, titular, reserva, warnings, roles: ROLES, can_edit: can(actor, 'licitacoes.editar') };
}

function assertFree(cid, v, exceptAlloc = 0) {
  const busy = db.prepare(`SELECT a.id, c.number, c.organ FROM gov_contract_vehicles a JOIN gov_contracts c ON c.id = a.contract_id
    WHERE a.vehicle_id = ? AND a.end_date IS NULL AND a.id <> ?`).get(v.id, exceptAlloc);
  if (busy) throw fail('CARRO_EM_CONTRATO', `O carro ${v.plate} já está no ${busy.number ? `contrato ${busy.number}` : 'contrato'} — ${busy.organ}: encerre ou substitua lá antes`, 409);
}
function insertAllocation(cid, u, c, v, { role, start, notes = null, replaces = null }) {
  const t = now();
  return Number(db.prepare(`INSERT INTO gov_contract_vehicles (company_id, contract_id, vehicle_id, plate, role, start_date, replaces_id, notes, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, c.id, v.id, v.plate, role, start, replaces, notes, u.id, t, t).lastInsertRowid);
}

/** Liga um carro ao contrato público (titular ou reserva). */
export function addContractVehicle(cid, actor, contractId, b = {}) {
  const u = needAll(actor, ['licitacoes.editar'], 'Sem permissão: alterar contratos públicos (precisa de "Licitações: editar")');
  const c = contractOf(cid, contractId);
  if (c.status !== 'vigente') throw fail('CONTRATO_INATIVO', 'Só contrato vigente recebe carros');
  const v = vehicleOf(cid, actor, b.vehicle_id);
  if (['vendido', 'inativo'].includes(v.status)) throw fail('VEICULO_INVALIDO', 'Este carro não está ativo na frota');
  const role = ROLES[b.role] ? b.role : 'titular';
  const start = dateOr(b.start_date, 'Início', today());
  if (c.start_date && start < c.start_date) throw fail('DATA_INVALIDA', 'O início é antes da vigência do contrato');
  assertFree(cid, v);
  const id = insertAllocation(cid, u, c, v, { role, start, notes: txt(b.notes, 500) });
  audit(cid, who(u), 'licitacao.veiculo_alocado', 'gov_contract', c.id, { alocacao: id, vehicle_id: v.id, plate: v.plate, role, inicio: start });
  return contractVehicles(cid, actor, c.id);
}

/** Tira o carro do contrato (com motivo). */
export function endAllocation(cid, actor, allocId, b = {}) {
  const u = needAll(actor, ['licitacoes.editar'], 'Sem permissão: alterar contratos públicos (precisa de "Licitações: editar")');
  const a = allocationOf(cid, actor, allocId);
  if (a.end_date) throw fail('JA_ENCERRADA', 'Este carro já saiu do contrato', 409);
  const reason = txt(b.reason, 300);
  if (!reason) throw fail('MOTIVO_OBRIGATORIO', 'Diga o motivo (fim do contrato, devolução ao órgão, manutenção…)');
  const end = dateOr(b.end_date, 'Fim', today());
  if (end < a.start_date) throw fail('DATA_INVALIDA', 'O fim é antes do início');
  const t = now();
  db.prepare('UPDATE gov_contract_vehicles SET end_date = ?, end_reason = ?, ended_by = ?, ended_at = ?, updated_at = ? WHERE id = ?').run(end, reason, u.id, t, t, a.id);
  audit(cid, who(u), 'licitacao.veiculo_retirado', 'gov_contract', a.contract_id, { alocacao: a.id, vehicle_id: a.vehicle_id, plate: a.plate, fim: end, motivo: reason });
  return contractVehicles(cid, actor, a.contract_id);
}

/** Substituição: o carro atual sai (com motivo) e o novo entra no mesmo papel, na mesma data; as duas ficam ligadas. */
export function replaceAllocation(cid, actor, allocId, b = {}) {
  const u = needAll(actor, ['licitacoes.editar'], 'Sem permissão: alterar contratos públicos (precisa de "Licitações: editar")');
  const a = allocationOf(cid, actor, allocId);
  if (a.end_date) throw fail('JA_ENCERRADA', 'Este carro já saiu do contrato', 409);
  const c = contractOf(cid, a.contract_id);
  const v = vehicleOf(cid, actor, b.vehicle_id);
  if (v.id === a.vehicle_id) throw fail('MESMO_CARRO', 'Escolha outro carro para a substituição');
  if (['vendido', 'inativo'].includes(v.status)) throw fail('VEICULO_INVALIDO', 'Este carro não está ativo na frota');
  const reason = txt(b.reason, 300);
  if (!reason) throw fail('MOTIVO_OBRIGATORIO', 'Diga o motivo da substituição (manutenção, sinistro, pedido do órgão…)');
  const date = dateOr(b.date, 'Data', today());
  if (date < a.start_date) throw fail('DATA_INVALIDA', 'A data é antes do início do carro atual');
  assertFree(cid, v);
  const t = now();
  const nid = db.transaction(() => {
    db.prepare('UPDATE gov_contract_vehicles SET end_date = ?, end_reason = ?, ended_by = ?, ended_at = ?, updated_at = ? WHERE id = ?').run(date, `Substituído por ${v.plate}: ${reason}`, u.id, t, t, a.id);
    const id = insertAllocation(cid, u, c, v, { role: a.role, start: date, notes: `Substitui ${a.plate}: ${reason}`.slice(0, 500), replaces: a.id });
    db.prepare('UPDATE gov_contract_vehicles SET replaced_by_id = ? WHERE id = ?').run(id, a.id);
    return id;
  })();
  audit(cid, who(u), 'licitacao.veiculo_substituido', 'gov_contract', c.id, { saiu: a.plate, entrou: v.plate, alocacao_nova: nid, motivo: reason, data: date });
  return contractVehicles(cid, actor, c.id);
}

/** Carros que a pessoa de Licitações pode escolher (ativos, das unidades dela), com o contrato atual de cada um. */
export function pickableVehicles(cid, actor) {
  needAll(actor, ['licitacoes.editar'], 'Sem permissão: alterar contratos públicos');
  const vis = visibleVehicleIds(cid, scopeOf(actor, cid));
  return {
    list: db.prepare(`SELECT v.id, v.plate, v.brand, v.model, v.year, v.status,
        (SELECT c.organ || COALESCE(' · contrato ' || c.number, '') FROM gov_contract_vehicles a JOIN gov_contracts c ON c.id = a.contract_id WHERE a.vehicle_id = v.id AND a.end_date IS NULL) AS in_contract
      FROM fleet_vehicles v WHERE v.company_id = ? AND v.status NOT IN ('vendido','inativo') ORDER BY v.plate`).all(cid).filter((v) => !vis || vis.has(v.id)),
  };
}

/** Contratos públicos do carro (para a ficha do carro): quem vê a frota vê o órgão e o período, sem valores. */
export function vehicleContracts(cid, actor, vehicleId) {
  needAll(actor, ['frota.ver'], 'Sem permissão: ver a frota');
  const v = vehicleOf(cid, actor, vehicleId);
  return {
    list: db.prepare(`SELECT a.id, a.role, a.start_date, a.end_date, a.end_reason, c.id AS contract_id, c.organ, c.number FROM gov_contract_vehicles a
      JOIN gov_contracts c ON c.id = a.contract_id WHERE a.vehicle_id = ? AND a.company_id = ? ORDER BY a.end_date IS NOT NULL, a.start_date DESC`).all(v.id, cid).map(allocRow),
  };
}

// =========================================================================== 2) LICITAÇÕES → FATURAMENTO/FINANCEIRO

function govInvoiceOf(cid, id) {
  const i = db.prepare('SELECT i.*, c.organ, c.number AS contract_number, c.payment_days, c.organ_doc, c.bid_id, c.id AS gov_contract_id FROM gov_invoices i JOIN gov_contracts c ON c.id = i.contract_id WHERE i.id = ? AND c.company_id = ?').get(Number(id), cid);
  if (!i) throw fail('NAO_ENCONTRADA', 'Nota do contrato público não encontrada', 404);
  return i;
}
const billingOf = (cid, id) => (id ? db.prepare('SELECT id, number, status, total_cents, due_date, paid_at, entity_id, fin_entry_id FROM invoices WHERE id = ? AND company_id = ?').get(id, cid) || null : null);

/** Notas do contrato com a fatura ligada (para o bloco do contrato). */
export function contractBilling(cid, actor, contractId) {
  needAny(actor, ['licitacoes.ver', 'licitacoes.editar'], 'Sem permissão: ver licitações e contratos públicos');
  const c = contractOf(cid, contractId);
  const list = db.prepare('SELECT * FROM gov_invoices WHERE contract_id = ? ORDER BY period DESC, id DESC').all(c.id).map((i) => {
    const f = billingOf(cid, i.billing_invoice_id);
    const warn = [];
    if (f && f.status === 'paga' && !i.paid_at) warn.push('A fatura foi paga no Faturamento e a nota ainda está em aberto aqui');
    if (f && f.status !== 'paga' && f.status !== 'cancelada' && i.paid_at) warn.push('A nota foi recebida aqui e a fatura continua em aberto no Faturamento');
    return { id: i.id, period: i.period, number: i.number, amount_cents: i.amount_cents, issued_at: i.issued_at, paid_at: i.paid_at, measurement_id: i.measurement_id, billing: f, warnings: warn };
  });
  const bidEntity = c.bid_id ? db.prepare('SELECT entity_id FROM gov_bids WHERE id = ?').pluck().get(c.bid_id) : null;
  return {
    list, organ_doc: c.organ_doc || null, entity_id: bidEntity || null,
    entities: db.prepare('SELECT id, razao, fantasia, cnpj, is_default FROM legal_entities WHERE company_id = ? AND active = 1 ORDER BY is_default DESC, razao').all(cid),
    can_bill: can(actor, 'licitacoes.editar') && can(actor, 'faturamento.emitir'), can_fin: can(actor, 'financeiro.editar'),
  };
}

/**
 * Gera a fatura no Faturamento a partir da nota do contrato público. Uma fatura viva por nota: se já existe uma
 * (não cancelada), devolve 409. Precisa de "Licitações: editar" e "Faturamento: emitir"; a cobrança no Financeiro
 * (padrão sim) é criada pelo próprio Faturamento.
 */
export function billGovInvoice(cid, actor, govInvoiceId, b = {}) {
  const u = needAll(actor, ['licitacoes.editar', 'faturamento.emitir'], 'Sem permissão: gerar a fatura precisa de "Licitações: editar" e "Faturamento: emitir"');
  const i = govInvoiceOf(cid, govInvoiceId);
  const cur = billingOf(cid, i.billing_invoice_id);
  if (cur && cur.status !== 'cancelada') throw fail('JA_FATURADA', `Esta nota já tem a fatura nº ${cur.number} no Faturamento`, 409);
  const withFin = b.create_fin === undefined ? true : truthy(b.create_fin);
  if (withFin && i.paid_at) throw fail('NOTA_RECEBIDA', 'A nota já está recebida: gere a fatura sem a cobrança no Financeiro (desmarque a opção)');
  const doc = docOf(b.customer_doc || i.organ_doc);
  if (!doc) throw fail('DOC_INVALIDO', 'Informe o CNPJ do órgão (fica guardado no contrato para as próximas)');
  const bidEntity = i.bid_id ? db.prepare('SELECT entity_id FROM gov_bids WHERE id = ?').pluck().get(i.bid_id) : null;
  const issue = dateOr(b.issue_date, 'Emissão', today());
  const due = dateOr(b.due_date, 'Vencimento', addDays(issue, i.payment_days ?? 30));
  const comp = i.period;
  const desc = txt(b.description, 300) || `Locação de veículos — ${i.contract_number ? `contrato ${i.contract_number}` : 'contrato público'} — competência ${comp.split('-').reverse().join('/')}${i.number ? ` — NF ${i.number}` : ''}`;
  const inv = db.transaction(() => {
    const x = issueInvoice(cid, actor, {
      entity_id: b.entity_id || bidEntity || undefined, customer_doc: doc, customer_name: txt(b.customer_name, 160) || i.organ,
      items: [{ description: desc, qty: 1, unit: (i.amount_cents / 100).toFixed(2) }], competence: comp, issue_date: issue, due_date: due,
      notes: txt(b.notes, 2000) || undefined, internal_notes: `Gerada do contrato público ${i.contract_number || `#${i.gov_contract_id}`} (${i.organ}), nota da competência ${comp}${i.measurement_id ? `, medição #${i.measurement_id}` : ''}.`,
      create_fin: withFin,
    });
    db.prepare('UPDATE gov_invoices SET billing_invoice_id = ?, updated_at = ? WHERE id = ?').run(x.id, now(), i.id);
    if (!i.organ_doc || doc !== i.organ_doc) db.prepare('UPDATE gov_contracts SET organ_doc = ?, updated_at = ? WHERE id = ?').run(doc, now(), i.gov_contract_id);
    return x;
  })();
  audit(cid, who(u), 'licitacao.nota_faturada', 'gov_contract', i.gov_contract_id, { nota: i.id, fatura: inv.id, numero: inv.number, total_cents: inv.total_cents, cobranca: withFin });
  return { invoice: { id: inv.id, number: inv.number, total_cents: inv.total_cents, fin_entry_id: inv.fin_entry_id ?? null }, billing: contractBilling(cid, actor, i.gov_contract_id) };
}

// =========================================================================== 3) COMPRAS → OS e PNEUS

function orderOf(cid, actor, id) {
  const w = db.prepare('SELECT * FROM fleet_work_orders WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!w || !vehicleInScope(cid, scopeOf(actor, cid), w.vehicle_id)) throw fail('OS_INVALIDA', 'Ordem de serviço não encontrada', 404);
  return w;
}
const purchaseRow = (p) => ({ id: p.id, code: compras.rqNumber(p.number), po_code: compras.pcNumber(p.po_number), status: p.status, status_label: compras.STATUS[p.status] || p.status, title: p.title, total_cents: p.total_cents, open: OPEN_PURCHASE.includes(p.status) });

/** Requisições de compra ligadas à OS. */
export function orderPurchases(cid, actor, osId) {
  needAny(actor, ['manutencao.ver', 'compras.solicitar', 'compras.gerenciar', 'compras.aprovar', 'estoque.ver'], 'Sem permissão: ver a OS ou as compras');
  const w = orderOf(cid, actor, osId);
  const list = db.prepare('SELECT * FROM purchases WHERE company_id = ? AND work_order_id = ? ORDER BY id DESC').all(cid, w.id).map((p) => ({
    ...purchaseRow(p), items: db.prepare('SELECT item_id, description, qty_milli, received_milli FROM purchase_items WHERE purchase_id = ? AND removed_at IS NULL ORDER BY position, id').all(p.id).map((x) => ({ ...x, qty: x.qty_milli / 1000, received: x.received_milli / 1000 })),
  }));
  return {
    work_order: { id: w.id, code: osNumber(w.number), status: w.status, plate: w.plate, vehicle_id: w.vehicle_id }, list,
    can_request: OPEN_OS.includes(w.status) && can(actor, 'compras.solicitar') && can(actor, 'manutencao.ver'),
    items: can(actor, 'estoque.ver') ? db.prepare('SELECT id, code, description, unit, category FROM stock_items WHERE company_id = ? AND archived_at IS NULL ORDER BY description LIMIT 2000').all(cid) : [],
  };
}

/**
 * Abre a requisição de compra direto da OS (peça que falta no estoque). Liga à OS e ao carro; registra nas duas
 * pontas. Não abre outra requisição em andamento com a mesma peça para a mesma OS.
 */
export function requestFromOrder(cid, actor, osId, b = {}) {
  const u = needAll(actor, ['compras.solicitar', 'manutencao.ver'], 'Sem permissão: abrir requisição da OS precisa de "Compras: solicitar" e "Manutenção: ver"');
  const w = orderOf(cid, actor, osId);
  if (!OPEN_OS.includes(w.status)) throw fail('SITUACAO_INVALIDA', 'A OS já foi concluída ou cancelada', 409);
  const items = Array.isArray(b.items) ? b.items : [];
  if (!items.length) throw fail('SEM_ITENS', 'Diga qual peça falta (item do estoque ou descrição) e a quantidade');
  // não duplica: mesma peça (item do estoque ou mesma descrição) numa requisição em andamento desta OS
  const open = db.prepare(`SELECT p.number, pi.item_id, pi.description FROM purchases p JOIN purchase_items pi ON pi.purchase_id = p.id AND pi.removed_at IS NULL
    WHERE p.company_id = ? AND p.work_order_id = ? AND p.status IN (${OPEN_PURCHASE.map(() => '?').join(',')})`).all(cid, w.id, ...OPEN_PURCHASE);
  for (const it of items) {
    const dup = open.find((o) => (it.item_id && o.item_id === Number(it.item_id)) || (!it.item_id && it.description && norm(o.description) === norm(it.description)));
    if (dup) throw fail('JA_REQUISITADO', `Esta peça já está na requisição ${compras.rqNumber(dup.number)} desta OS (ainda em andamento)`, 409);
  }
  const v = db.prepare('SELECT id, plate, unit_id FROM fleet_vehicles WHERE id = ?').get(w.vehicle_id);
  const title = txt(b.title, 200) || `Peça para a ${osNumber(w.number)} · ${w.plate}`;
  const notes = [txt(b.notes, 1500), `Aberta pela ${osNumber(w.number)} (carro ${w.plate}): peça em falta no estoque.`].filter(Boolean).join('\n');
  const p = db.transaction(() => {
    const x = compras.createPurchase(cid, actor, { title, items, needed_by: b.needed_by, location_id: b.location_id || undefined, notes, ...(v?.unit_id != null && b.unit_id === undefined ? { unit_id: v.unit_id } : { unit_id: b.unit_id }) });
    db.prepare('UPDATE purchases SET work_order_id = ?, vehicle_id = ? WHERE id = ?').run(w.id, w.vehicle_id, x.id);
    db.prepare('INSERT INTO fleet_work_order_events (work_order_id, user_id, body, at) VALUES (?, ?, ?, ?)').run(w.id, u.id, `🛒 Requisição ${x.code} aberta para peça em falta: ${x.items.map((i) => i.description).join('; ').slice(0, 300)}`, now());
    db.prepare('INSERT INTO purchase_events (purchase_id, user_id, body, at) VALUES (?, ?, ?, ?)').run(x.id, u.id, `🔧 Ligada à ${osNumber(w.number)} · carro ${w.plate}`, now());
    return x;
  })();
  audit(cid, who(u), 'compras.requisicao_da_os', 'purchase', p.id, { work_order_id: w.id, vehicle_id: w.vehicle_id, itens: items.length });
  return { purchase: { id: p.id, code: p.code }, ...orderPurchases(cid, actor, w.id) };
}

/** Origem da requisição (OS e carro) e as linhas recebidas de pneu que ainda podem virar pneus na aba 🛞. */
export function purchaseLinks(cid, actor, purchaseId) {
  needAny(actor, ['compras.solicitar', 'compras.gerenciar', 'compras.aprovar', 'estoque.ver'], 'Sem permissão: ver as compras');
  const p = db.prepare('SELECT * FROM purchases WHERE id = ? AND company_id = ?').get(Number(purchaseId), cid);
  // 138: restrito às suas unidades só vê a requisição da unidade dele (mesma regra de src/compras.js purchaseOf)
  const pUnit = p ? (p.unit_id ?? (p.location_id ? db.prepare('SELECT unit_id FROM stock_locations WHERE id = ?').pluck().get(p.location_id) ?? null : null)) : null;
  if (!p || !unitInScope(scopeOf(actor, cid), pUnit)) throw fail('NAO_ENCONTRADO', 'Requisição de compra não encontrada', 404);
  const w = p.work_order_id ? db.prepare('SELECT id, number, status, plate, vehicle_id FROM fleet_work_orders WHERE id = ? AND company_id = ?').get(p.work_order_id, cid) : null;
  const tireLines = db.prepare(`SELECT rl.id, rl.qty_milli, rl.unit_cents, r.date, r.location_id, pi.description, si.id AS item_id, si.code AS item_code,
      (SELECT COUNT(*) FROM fleet_tires t WHERE t.receipt_line_id = rl.id) AS tires
    FROM purchase_receipt_lines rl JOIN purchase_receipts r ON r.id = rl.receipt_id JOIN purchase_items pi ON pi.id = rl.purchase_item_id
    JOIN stock_items si ON si.id = pi.item_id WHERE r.purchase_id = ? AND si.category = 'pneu' ORDER BY rl.id`).all(p.id)
    .map((l) => ({ ...l, units: Math.floor(l.qty_milli / 1000), left: Math.max(0, Math.floor(l.qty_milli / 1000) - l.tires) }));
  return {
    work_order: w ? { id: w.id, code: osNumber(w.number), status: w.status, plate: w.plate, vehicle_id: w.vehicle_id } : null,
    tire_lines: tireLines, can_tires: can(actor, 'frota.editar') && (can(actor, 'estoque.movimentar') || can(actor, 'compras.gerenciar')),
  };
}

/**
 * Pneus a partir da linha recebida (item do estoque da categoria "pneu"): um pneu por unidade, com a identificação
 * de cada um. Nunca passa do recebido. O pneu fica "no estoque" da aba 🛞 com o custo da compra e a ligação ao
 * item/local do estoque (a saída do estoque acontece quando ele for montado num carro).
 */
export function tiresFromReceiptLine(cid, actor, lineId, b = {}) {
  const u = needAll(actor, ['frota.editar'], 'Sem permissão: cadastrar pneus precisa de "Frota: editar"');
  if (!can(actor, 'estoque.movimentar') && !can(actor, 'compras.gerenciar')) throw new PermissionError('Sem permissão: precisa também de "Estoque" ou "Compras"');
  const l = db.prepare(`SELECT rl.*, r.date, r.location_id, r.purchase_id, p.company_id, p.supplier_name, pi.item_id, si.category, si.description AS item_desc
    FROM purchase_receipt_lines rl JOIN purchase_receipts r ON r.id = rl.receipt_id JOIN purchases p ON p.id = r.purchase_id
    JOIN purchase_items pi ON pi.id = rl.purchase_item_id LEFT JOIN stock_items si ON si.id = pi.item_id WHERE rl.id = ? AND p.company_id = ?`).get(Number(lineId), cid);
  if (!l) throw fail('NAO_ENCONTRADO', 'Linha do recebimento não encontrada', 404);
  if (l.category !== 'pneu') throw fail('NAO_E_PNEU', 'Só item do estoque da categoria "pneu" vira pneu na aba Pneus');
  const tires = Array.isArray(b.tires) ? b.tires : [];
  if (!tires.length) throw fail('SEM_PNEUS', 'Informe a identificação (número de fogo) de cada pneu');
  const units = Math.floor(l.qty_milli / 1000);
  const done = db.prepare('SELECT COUNT(*) FROM fleet_tires WHERE receipt_line_id = ?').pluck().get(l.id);
  if (done + tires.length > units) throw fail('PASSA_DO_RECEBIDO', `Esta linha recebeu ${units} pneu(s) e ${done} já foram cadastrados: faltam ${Math.max(0, units - done)}`, 409);
  const codes = tires.map((t) => txt(t.code, 40));
  if (codes.some((c) => !c)) throw fail('CODIGO_OBRIGATORIO', 'Informe a identificação de cada pneu');
  if (new Set(codes.map((c) => c.toUpperCase())).size !== codes.length) throw fail('CODIGO_REPETIDO', 'Há identificações repetidas na lista');
  const ids = db.transaction(() => tires.map((t) => {
    const x = pneus.createTire(cid, actor, {
      code: t.code, brand: t.brand, model: t.model, size: t.size, dot: t.dot, tread_new_mm: t.tread_new_mm, tread_min_mm: t.tread_min_mm, expected_km: t.expected_km,
      purchase_date: l.date, purchase: (l.unit_cents / 100).toFixed(2), supplier_name: l.supplier_name || undefined, notes: `Entrada pelo Compras (${l.item_desc || 'item do estoque'})`,
    });
    db.prepare('UPDATE fleet_tires SET stock_item_id = ?, stock_location_id = ?, receipt_line_id = ? WHERE id = ?').run(l.item_id, l.location_id, l.id, x.id);
    return x.id;
  }))();
  db.prepare('INSERT INTO purchase_events (purchase_id, user_id, body, at) VALUES (?, ?, ?, ?)').run(l.purchase_id, u.id, `🛞 ${ids.length} pneu(s) cadastrados na aba Pneus: ${codes.join(', ')}`, now());
  audit(cid, who(u), 'frota.pneus_do_compras', 'purchase', l.purchase_id, { linha: l.id, pneus: ids });
  return { ids, ...purchaseLinks(cid, actor, l.purchase_id) };
}

/**
 * Gancho da montagem (src/frota/pneus.js › mountHooks): pneu que veio do estoque sai do estoque para o carro na
 * montagem (uma vez só). Sem permissão de estoque ou sem saldo, não faz nada (a equipe lança a saída à mão).
 */
export function onTireMounted(cid, actor, tireId, v, date) {
  const t = db.prepare('SELECT * FROM fleet_tires WHERE id = ? AND company_id = ?').get(tireId, cid);
  if (!t?.stock_item_id || t.stock_movement_id || !t.stock_location_id) return null;
  if (!can(actor, 'estoque.movimentar')) return null;
  const m = compras.exit(cid, actor, { item_id: t.stock_item_id, location_id: t.stock_location_id, qty: 1, vehicle_id: v.id, date, reason: `Pneu ${t.code} montado no carro ${v.plate} (aba Pneus)` });
  db.prepare('UPDATE fleet_tires SET stock_movement_id = ?, updated_at = ? WHERE id = ?').run(m.id, now(), t.id);
  return m.id;
}
pneus.mountHooks.push((cid, actor, tireId, v, date) => onTireMounted(cid, actor, tireId, v, date));

// =========================================================================== 4) FROTA → FINANCEIRO (venda do carro)

function disposalOf(cid, actor, id) {
  const d = db.prepare('SELECT * FROM fleet_disposals WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!d) throw fail('NAO_ENCONTRADO', 'Desmobilização não encontrada', 404);
  assertVehicleInScope(cid, scopeOf(actor, cid), d.vehicle_id);
  return d;
}
/** 180: venda de veículo da 170 (src/frota/desmob-170.js) com recebíveis em rascunho/aprovados para esta desmobilização — a conta antiga duplicaria. */
function saleDrafts170(cid, disposalId) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'p170_vehicle_sale_items'").get() || !db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'p170_fin_drafts'").get()) return false;
  return !!db.prepare(`SELECT 1 FROM p170_vehicle_sale_items i JOIN p170_vehicle_sales s ON s.id = i.sale_id AND s.company_id = ? AND s.status = 'aprovada'
    JOIN p170_fin_drafts d ON d.company_id = s.company_id AND d.origin = 'venda_veiculo' AND d.origin_id = s.id AND d.status <> 'descartado'
    WHERE i.disposal_id = ? AND i.removed_at IS NULL`).get(cid, Number(disposalId));
}
/** Situação da conta a receber da venda (para o bloco da desmobilização). */
export function saleReceivable(cid, actor, disposalId) {
  needAll(actor, ['frota.ver'], 'Sem permissão: ver a frota');
  const d = disposalOf(cid, actor, disposalId);
  const fin = d.fin_entry_id ? db.prepare('SELECT id, status, amount_cents, due_date, paid_at, doc, name FROM fin_entries WHERE id = ? AND company_id = ?').get(d.fin_entry_id, cid) : null;
  return {
    disposal: { id: d.id, status: d.status, reason: d.reason, done_cents: d.done_cents, buyer_name: d.buyer_name, buyer_doc: d.buyer_doc, done_date: d.done_date, plate: d.plate },
    fin_entry: fin && can(actor, 'financeiro.ver') ? fin : fin ? { id: fin.id, status: fin.status } : null,
    can_create: !fin && d.status === 'concluida' && (d.done_cents || 0) > 0 && can(actor, 'financeiro.editar') && !saleDrafts170(cid, d.id),
  };
}
/** Lança a conta a receber da venda no Financeiro (financeiro.editar, confirmando o valor). Uma por venda. */
export function createSaleReceivable(cid, actor, disposalId, b = {}) {
  const u = needAll(actor, ['financeiro.editar', 'frota.ver'], 'Sem permissão: lançar a conta a receber precisa de "Financeiro: editar"');
  const d = disposalOf(cid, actor, disposalId);
  if (d.status !== 'concluida') throw fail('SITUACAO', 'Só a desmobilização concluída (venda registrada) gera a conta a receber');
  if (!(d.done_cents > 0)) throw fail('SEM_VALOR', 'A baixa não tem valor de venda');
  const existing = db.prepare("SELECT id, status FROM fin_entries WHERE company_id = ? AND source = 'frota_venda' AND source_ref = ?").get(cid, `desmobilizacao:${d.id}`);
  if (d.fin_entry_id || existing) throw fail('JA_LANCADA', `A conta a receber desta venda já existe no Financeiro (lançamento #${d.fin_entry_id || existing.id}${existing?.status === 'cancelado' ? ', cancelado: reabra lá' : ''})`, 409);
  if (saleDrafts170(cid, d.id)) throw fail('JA_GERADO', 'Os recebíveis desta venda já foram gerados em rascunho (Patrimônio › Venda de veículos): aprove-os no Financeiro em vez de lançar outra conta', 409);
  if (Number(b.confirm_cents) !== d.done_cents) throw fail('CONFIRMAR_VALOR', `Confirme o valor da venda (${brl(d.done_cents)})`);
  const doc = docOf(b.doc || d.buyer_doc);
  if (!doc) throw fail('DOC_INVALIDO', 'Informe o CPF ou CNPJ do comprador');
  const due = dateOr(b.due_date, 'Vencimento', d.done_date || today());
  const v = db.prepare('SELECT plate, brand, model, year, unit_id FROM fleet_vehicles WHERE id = ?').get(d.vehicle_id);
  const e = db.transaction(() => {
    const x = createEntry(cid, actor, {
      audience: 'cliente', doc, name: d.buyer_name || '', description: `Venda do carro ${v.plate}${v.brand ? ` (${[v.brand, v.model, v.year].filter(Boolean).join(' ')})` : ''}`.slice(0, 200),
      ref: `Venda ${v.plate}`, amount: (d.done_cents / 100).toFixed(2), due_date: due, visible: truthy(b.visible) ? 1 : 0,
      source: 'frota_venda', source_ref: `desmobilizacao:${d.id}`, notes: `Gerada da desmobilização #${d.id} (Frota › Renovação e venda). Sem placa: a venda do carro não entra como receita de locação na Rentabilidade.`,
      ...(v.unit_id != null ? { unit_id: v.unit_id } : {}),
    });
    db.prepare('UPDATE fleet_disposals SET fin_entry_id = ?, updated_at = ? WHERE id = ?').run(x.id, now(), d.id);
    db.prepare('INSERT INTO fleet_disposal_log (disposal_id, user_id, text, at) VALUES (?, ?, ?, ?)').run(d.id, u.id, `💰 Conta a receber lançada no Financeiro: ${brl(d.done_cents)}, vence ${br(due)}`, now());
    return x;
  })();
  audit(cid, who(u), 'frota.venda_conta_receber', 'fleet_vehicle', d.vehicle_id, { disposal: d.id, fin_entry: e.id, amount: d.done_cents });
  return saleReceivable(cid, actor, d.id);
}

// =========================================================================== 5) JURÍDICO ← MULTAS

function fineOf(cid, actor, id) {
  const f = db.prepare('SELECT * FROM fleet_fines WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!f) throw fail('NAO_ENCONTRADO', 'Multa não encontrada', 404);
  const vid = f.vehicle_id || db.prepare('SELECT id FROM fleet_vehicles WHERE company_id = ? AND plate = ?').pluck().get(cid, f.plate);
  if (vid) assertVehicleInScope(cid, scopeOf(actor, cid), vid);
  return f;
}
const usesFine = (body) => /\{\{\s*multa\.[a-z_]+\s*\}\}/.test(String(body || ''));

/** Processo do Jurídico ligado à multa, documentos gerados e os modelos que usam campos da multa. */
export function fineLegal(cid, actor, fineId) {
  needAny(actor, ['juridico.ver', 'juridico.gerenciar'], 'Sem permissão: ver o Jurídico');
  const f = fineOf(cid, actor, fineId);
  const kase = db.prepare("SELECT id, number, status, subject FROM legal_cases WHERE company_id = ? AND fine_id = ? ORDER BY status IN ('ativo','suspenso') DESC, id DESC LIMIT 1").get(cid, f.id);
  const docs = db.prepare(`SELECT d.id, d.stage, d.case_id, d.generated_id, d.created_at, g.template_name, g.sha256, g.archived_at, u.name AS user_name FROM fleet_fine_legal_docs d
    JOIN legal_generated g ON g.id = d.generated_id LEFT JOIN users u ON u.id = d.created_by WHERE d.fine_id = ? AND d.company_id = ? ORDER BY d.id DESC`).all(f.id, cid)
    .map((x) => ({ ...x, stage_label: STAGES[x.stage] || x.stage }));
  const templates = db.prepare('SELECT id, name, category, body FROM legal_templates WHERE company_id = ? AND archived_at IS NULL ORDER BY name').all(cid)
    .filter((t) => usesFine(t.body)).map(({ body, ...t }) => t);
  return {
    fine: { id: f.id, ait: f.ait, plate: f.plate, organ: f.organ, infraction_date: f.infraction_date, status: f.status },
    case: kase ? { ...kase, code: jur.code(kase.number) } : null, docs, templates, stages: STAGES, can_generate: can(actor, 'juridico.gerenciar'),
    note: templates.length ? null : `Nenhum modelo do Jurídico usa campos da multa. Cadastre em Jurídico › Modelos um modelo com os campos da multa (copie o que está entre chaves, como está): ${['multa.ait', 'multa.placa', 'multa.orgao'].map(campoMulta220).join(' · ')}. O sistema não tem texto de defesa pronto.`,
  };
}

// 220 (P-218b): o campo do modelo aparece com o nome comum ao lado ("AIT da multa ligada — {{multa.ait}}"), no padrão da
// frente 211 para identificadores: o que está entre chaves não muda, é o que a pessoa copia para o modelo.
const campoMulta220 = (k) => `${jur.TEMPLATE_FIELDS[k] || 'Campo'} — {{${k}}}`;

/**
 * Monta a defesa/recurso com o modelo escolhido (precisa usar campos {{multa.*}}). Reaproveita o processo do
 * Jurídico ligado à multa; sem ele, abre um processo "Multa / recurso de trânsito" ligado à multa. Nada é enviado.
 */
export function generateFineDefense(cid, actor, fineId, b = {}) {
  const u = needAll(actor, ['juridico.gerenciar'], 'Sem permissão: gerar documento precisa de "Jurídico: gerenciar"');
  const f = fineOf(cid, actor, fineId);
  const stage = STAGES[b.stage] ? b.stage : null;
  if (!stage) throw fail('ETAPA_INVALIDA', 'Escolha a etapa (defesa prévia, recurso à JARI, recurso ao CETRAN ou outro)');
  const t = db.prepare('SELECT * FROM legal_templates WHERE id = ? AND company_id = ?').get(Number(b.template_id), cid);
  if (!t) throw fail('MODELO_OBRIGATORIO', 'Escolha um modelo do Jurídico (Jurídico › Modelos)', 404);
  if (t.archived_at) throw fail('ARQUIVADO', 'Modelo arquivado', 409);
  if (!usesFine(t.body)) throw fail('MODELO_SEM_MULTA', `O modelo escolhido não usa nenhum campo da multa (${['multa.ait', 'multa.placa'].map(campoMulta220).join(' · ')}…): escolha um modelo de defesa/recurso`);
  const out = db.transaction(() => {
    let kase = db.prepare("SELECT id FROM legal_cases WHERE company_id = ? AND fine_id = ? AND status IN ('ativo','suspenso') ORDER BY id DESC LIMIT 1").get(cid, f.id);
    let created = false;
    if (!kase) {
      const c = jur.createCase(cid, actor, { kind: 'transito', side: 'autor', subject: `Defesa/recurso da multa${f.ait ? ` AIT ${f.ait}` : ''} — placa ${f.plate}`, other_number: f.ait || '', fine_id: f.id, court: f.organ || '' });
      kase = { id: c.id };
      created = true;
    }
    const g = jur.generateDocument(cid, actor, kase.id, { template_id: t.id });
    db.prepare('INSERT INTO fleet_fine_legal_docs (company_id, fine_id, case_id, generated_id, template_id, stage, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(cid, f.id, kase.id, g.id, t.id, stage, u.id, now());
    return { case_id: kase.id, created, generated_id: g.id };
  })();
  audit(cid, who(u), 'frota.multa_defesa_gerada', 'fleet_fine', f.id, { processo: out.case_id, documento: out.generated_id, etapa: stage, processo_novo: out.created });
  return { ...out, ...fineLegal(cid, actor, f.id) };
}

// =========================================================================== rotas (/api/ligacoes)

export function ligacoesRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || (err.code === 'SEM_PERMISSAO' ? 403 : 400);
      if (status >= 500 || !err.code) console.error('Ligações:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const B = (req) => req.body || {};
  // 1) licitações → frota
  r.get('/licitacoes/contratos/:id/veiculos', auth, wrap((req) => contractVehicles(cid(req), actor(req), req.params.id)));
  r.post('/licitacoes/contratos/:id/veiculos', auth, wrap((req) => addContractVehicle(cid(req), actor(req), req.params.id, B(req))));
  r.post('/licitacoes/alocacoes/:id/encerrar', auth, wrap((req) => endAllocation(cid(req), actor(req), req.params.id, B(req))));
  r.post('/licitacoes/alocacoes/:id/substituir', auth, wrap((req) => replaceAllocation(cid(req), actor(req), req.params.id, B(req))));
  r.get('/licitacoes/veiculos', auth, wrap((req) => pickableVehicles(cid(req), actor(req))));
  r.get('/frota/veiculos/:id/contratos-publicos', auth, wrap((req) => vehicleContracts(cid(req), actor(req), req.params.id)));
  // 2) licitações → faturamento
  r.get('/licitacoes/contratos/:id/faturas', auth, wrap((req) => contractBilling(cid(req), actor(req), req.params.id)));
  r.post('/licitacoes/notas/:id/faturar', auth, wrap((req) => billGovInvoice(cid(req), actor(req), req.params.id, B(req))));
  // 3) compras → OS e pneus
  r.get('/os/:id/requisicoes', auth, wrap((req) => orderPurchases(cid(req), actor(req), req.params.id)));
  r.post('/os/:id/requisicao', auth, wrap((req) => requestFromOrder(cid(req), actor(req), req.params.id, B(req))));
  r.get('/compras/pedidos/:id', auth, wrap((req) => purchaseLinks(cid(req), actor(req), req.params.id)));
  r.post('/compras/recebimentos/linhas/:id/pneus', auth, wrap((req) => tiresFromReceiptLine(cid(req), actor(req), req.params.id, B(req))));
  // 4) frota → financeiro
  r.get('/desmobilizacao/:id/conta-receber', auth, wrap((req) => saleReceivable(cid(req), actor(req), req.params.id)));
  r.post('/desmobilizacao/:id/conta-receber', auth, wrap((req) => createSaleReceivable(cid(req), actor(req), req.params.id, B(req))));
  // 5) jurídico ← multas
  r.get('/multas/:id/juridico', auth, wrap((req) => fineLegal(cid(req), actor(req), req.params.id)));
  r.post('/multas/:id/defesa', auth, wrap((req) => generateFineDefense(cid(req), actor(req), req.params.id, B(req))));
  return r;
}
