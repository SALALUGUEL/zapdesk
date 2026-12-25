import express from 'express';
import { db } from './db.js';
import { preparada as pq } from './core/preparada.js'; // 225: consulta preparada uma vez
import { migration, hasColumn } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { ValidationError, NotFoundError, isoDate } from './core/validate.js';
import { PermissionError, requirePerm, can } from './core/permissions.js';
import { entityById, defaultEntity } from './empresas.js';
import { createEntry, updateEntry, docOf, whoIs, cents, METHODS, addEntryHook } from './financeiro.js';
import { issueInvoice, setInvoiceExtension, EXT_KEY, brl, today, listInvoices } from './faturamento.js';
import { nationalFixedHolidays, companyHolidays, addDaysIso } from './core/horas-uteis.js';
import { createCompanyHoliday, archiveCompanyHoliday } from './horas-uteis.js'; // feriados: a MESMA tabela do calendário da empresa (legal_holidays)
import { scopeOf, unitInScope, unitOfPlate } from './core/escopo.js';
import { customerDoc, plateOf as plateOfReservation } from './rent/locacoes.js';
import { situacaoInadimplencia, motivoTexto, toleranciaDias, setToleranciaDias } from './core/inadimplencia.js'; // 171: conceito único de inadimplente
import { comTotal, comTeto, levarTeto, tetoDe, comLista } from './core/lista-teto.js'; // 215 (P-212c): total do filtro nas listas com teto; 221 (P-219a): A faturar e demais listas
import { assertDesconto, baseDescontoBp, setBaseDescontoBp } from './desconto-alcada.js'; // 171: tipo comum de alçada de desconto

// ---------------------------------------------------------------------------
// FATURAMENTO COMPLETO (frente 168) — paridade com o LOCAVIA (manuais 10, 11, 23, 08 e 18).
// O que este arquivo acrescenta ao src/faturamento.js (que continua emitindo, numerando e congelando a fatura):
//  - RASCUNHO de fatura (invoice_drafts) com itens por origem: contrato RAC, multa (+ taxa administrativa),
//    OS reembolsável, sinistro/franquia/avaria/diversos. Gerado por pessoa ou por rotina (actor system):
//    rotina SÓ cria rascunho; emitir é sempre de uma pessoa com faturamento.emitir. O Lion nunca.
//  - MEDIÇÃO (demonstrativo para o cliente aprovar) quando o cliente exige.
//  - PARCELAS/duplicatas com vencimentos e REGRA DE DIA ÚTIL (fim de semana e feriados nacionais fixos +
//    feriados da empresa em Ajustes › Horas úteis): manter, antecipar ou postergar.
//  - FATURAMENTO EM LOTE e AGRUPADO por cliente.
//  - NOTA DE DÉBITO (mesma sequência numérica do CNPJ, título próprio).
//  - Abatimento no RAC do que já foi pago/faturado (adiantamento/caução): sem cobrança em dobro.
//  - Cancelamento devolve as origens para "a faturar" e reabre as cobranças substituídas.
//  - Campos fiscais preparados para NFS-e (NÃO emite: P-11), formas de pagamento, consolidação.
//  - Multa → conta a pagar ao órgão em RASCUNHO (confirmada por pessoa com financeiro.editar).
//  - Parâmetros financeiros por cliente e por empresa. Taxas e descontos começam DESLIGADOS
//    (definidos pelo dono; o sistema não inventa percentual).
// ---------------------------------------------------------------------------

migration('168_faturamento_completo', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS billing_company_params (
    company_id INTEGER PRIMARY KEY,
    default_weekend_rule TEXT NOT NULL DEFAULT 'manter',   -- manter | antecipar | postergar
    use_company_holidays INTEGER NOT NULL DEFAULT 1,       -- soma os feriados de Ajustes › Horas úteis
    fine_admin_fee_mode TEXT NOT NULL DEFAULT 'percentual', -- nenhuma | percentual | valor (dono 21/12/2026: 20% padrão)
    fine_admin_fee_bp INTEGER NOT NULL DEFAULT 2000,       -- percentual × 100 (20% = 2000)
    fine_admin_fee_cents INTEGER NOT NULL DEFAULT 0,
    fine_receive_discount_mode TEXT NOT NULL DEFAULT 'nenhum', -- nenhum | percentual (desconto ao cliente no recebimento)
    fine_receive_discount_bp INTEGER NOT NULL DEFAULT 0,
    fine_payment_discount_bp INTEGER NOT NULL DEFAULT 0,   -- desconto no pagamento ao órgão (ex.: 20% SNE / 40%)
    fine_generate_payable INTEGER NOT NULL DEFAULT 0,      -- gerar conta a pagar ao órgão (rascunho)
    fine_expense_category TEXT, fine_revenue_category TEXT, fine_payable_doc_type TEXT, fine_organ_category TEXT,
    fine_driver_id_days INTEGER,
    fine_doc_type TEXT NOT NULL DEFAULT 'nota_debito',     -- documento da cobrança da multa ao cliente
    os_revenue_category TEXT, os_doc_type TEXT NOT NULL DEFAULT 'nota_debito', os_purchase_doc_type TEXT,
    charge_doc_type TEXT NOT NULL DEFAULT 'nota_debito',   -- sinistro/franquia/avaria/diversos
    pass_admin_fee_mode TEXT NOT NULL DEFAULT 'percentual', -- taxa adm. nos repasses de custo (OS, avaria, combustível, diversos, encerramento)
    pass_admin_fee_bp INTEGER NOT NULL DEFAULT 2000, pass_admin_fee_cents INTEGER NOT NULL DEFAULT 0,
    discount_max_bp INTEGER NOT NULL DEFAULT 1000,         -- desconto acima disto exige a alçada superior (administrador)
    delinquency_days INTEGER NOT NULL DEFAULT 3,           -- dias de atraso que tornam o cliente inadimplente (bloqueio)
    updated_by INTEGER, updated_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS billing_customer_releases (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, doc TEXT NOT NULL, reason TEXT NOT NULL,
    overdue_cents INTEGER, valid_until TEXT NOT NULL, released_by INTEGER NOT NULL, released_at INTEGER NOT NULL,
    revoked_by INTEGER, revoked_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_billing_releases ON billing_customer_releases(company_id, doc);
  CREATE TABLE IF NOT EXISTS billing_customer_params (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL, doc TEXT NOT NULL, name TEXT,
    invoice_type TEXT, invoice_type_misc TEXT, invoice_type_fuel TEXT, invoice_type_fine TEXT,
    expense_invoice_mode TEXT NOT NULL DEFAULT 'separada',  -- junto | separada (fatura de despesa junto da locação)
    generate_measurement INTEGER NOT NULL DEFAULT 0,        -- exige medição aprovada antes de emitir
    os_requires_approval INTEGER NOT NULL DEFAULT 0,        -- OS reembolsável só libera com aprovação do cliente
    itemize_additional INTEGER NOT NULL DEFAULT 1,          -- discriminar serviços adicionais nas faturas
    admin_fee_mode TEXT, admin_fee_bp INTEGER, admin_fee_cents INTEGER,       -- NULL = usa o da empresa
    receive_discount_mode TEXT, receive_discount_bp INTEGER,                  -- NULL = usa o da empresa
    payment_method TEXT, installments INTEGER, interval_days INTEGER, due_day INTEGER, payment_term_days INTEGER,
    weekend_rule TEXT, billing_email TEXT, notes TEXT,
    created_by INTEGER, updated_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE(company_id, doc)
  );
  CREATE TABLE IF NOT EXISTS invoice_ext (
    invoice_id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL,
    doc_type TEXT NOT NULL DEFAULT 'fatura',    -- fatura | nota_debito
    meio TEXT NOT NULL DEFAULT 'normal',        -- normal | antecipada | rac_final | medicao
    invoice_type TEXT, payment_method TEXT,
    installments_count INTEGER NOT NULL DEFAULT 1, interval_days INTEGER, weekend_rule TEXT,
    base_due_date TEXT, first_installment_due TEXT, rescission_fine INTEGER NOT NULL DEFAULT 0,
    contract_master_number TEXT, contract_group TEXT, reservation_code TEXT, reference TEXT,
    customer_address_json TEXT, draft_id INTEGER, origin TEXT, deductions_json TEXT,
    consolidated_at INTEGER, consolidated_by INTEGER, printed_at INTEGER, printed_by INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_invoice_ext_company ON invoice_ext(company_id, doc_type, meio);
  CREATE TABLE IF NOT EXISTS invoice_installments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, invoice_id INTEGER NOT NULL,
    number INTEGER NOT NULL, due_date TEXT NOT NULL, amount_cents INTEGER NOT NULL,
    fin_entry_id INTEGER, status TEXT NOT NULL DEFAULT 'aberta', -- aberta | paga | cancelada
    paid_at TEXT, created_at INTEGER NOT NULL, UNIQUE(invoice_id, number)
  );
  CREATE INDEX IF NOT EXISTS idx_invoice_installments_fin ON invoice_installments(fin_entry_id);
  CREATE TABLE IF NOT EXISTS invoice_payment_forms (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, invoice_id INTEGER NOT NULL,
    method TEXT NOT NULL, card_brand TEXT, card_last4 TEXT, preauth_code TEXT,
    installments INTEGER NOT NULL DEFAULT 1, interval_days INTEGER, amount_cents INTEGER NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS invoice_fiscal (
    invoice_id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL,
    identify_nfse INTEGER NOT NULL DEFAULT 0, service_code TEXT, cnae TEXT, city_ibge TEXT,
    iss_rate_bp INTEGER, iss_withheld INTEGER NOT NULL DEFAULT 0, deductions_cents INTEGER,
    pis_cents INTEGER, cofins_cents INTEGER, csll_cents INTEGER, irrf_cents INTEGER, inss_cents INTEGER,
    taker_im TEXT, taker_ie TEXT, service_description TEXT,
    nfse_status TEXT NOT NULL DEFAULT 'nao_emitida',   -- a emissão depende de P-11 (certificado + prefeitura)
    updated_by INTEGER, updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS invoice_substitutions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, invoice_id INTEGER NOT NULL,
    fin_entry_id INTEGER NOT NULL, amount_cents INTEGER, previous_status TEXT NOT NULL,
    restored_at INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_invoice_subst ON invoice_substitutions(invoice_id);
  CREATE TABLE IF NOT EXISTS invoice_drafts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, entity_id INTEGER,
    status TEXT NOT NULL DEFAULT 'rascunho',    -- rascunho | emitida | cancelada | descartada
    origin TEXT NOT NULL DEFAULT 'manual',      -- manual | rac | multa | os | cobranca | contrato_master | lote
    doc_type TEXT NOT NULL DEFAULT 'fatura', meio TEXT NOT NULL DEFAULT 'normal', invoice_type TEXT,
    customer_doc TEXT NOT NULL, customer_name TEXT NOT NULL, customer_email TEXT, customer_phone TEXT, customer_address_json TEXT,
    issue_date TEXT, due_date TEXT, competence TEXT, plate TEXT, contract_number TEXT, reservation_id INTEGER,
    contract_master_number TEXT, contract_group TEXT, payment_method TEXT, installments INTEGER NOT NULL DEFAULT 1,
    interval_days INTEGER, weekend_rule TEXT, rescission_fine INTEGER NOT NULL DEFAULT 0,
    notes TEXT, internal_notes TEXT, fiscal_json TEXT, payment_forms_json TEXT, use_credit INTEGER NOT NULL DEFAULT 0,
    measurement_number INTEGER, measurement_status TEXT, measurement_at INTEGER, measurement_by INTEGER, measurement_reason TEXT,
    invoice_id INTEGER, source_ref TEXT,
    created_by_type TEXT NOT NULL DEFAULT 'user', created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    closed_at INTEGER, closed_by INTEGER, close_reason TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_invoice_drafts ON invoice_drafts(company_id, status);
  CREATE UNIQUE INDEX IF NOT EXISTS ux_invoice_drafts_ref ON invoice_drafts(company_id, source_ref) WHERE source_ref IS NOT NULL AND status IN ('rascunho','emitida');
  CREATE TABLE IF NOT EXISTS invoice_draft_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, draft_id INTEGER NOT NULL,
    position INTEGER NOT NULL, kind TEXT NOT NULL,   -- cobranca | desconto | deducao
    category TEXT NOT NULL, description TEXT NOT NULL,
    qty_milli INTEGER NOT NULL DEFAULT 1000, unit_cents INTEGER NOT NULL, total_cents INTEGER NOT NULL,
    discount_origin TEXT, reason TEXT, origin_type TEXT, origin_id INTEGER,
    substitute_fin_entry_id INTEGER, created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_invoice_draft_items ON invoice_draft_items(draft_id);
  CREATE TABLE IF NOT EXISTS billing_origin_locks (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL,
    origin_type TEXT NOT NULL, origin_id INTEGER NOT NULL, draft_id INTEGER NOT NULL, invoice_id INTEGER,
    status TEXT NOT NULL DEFAULT 'ativa', created_at INTEGER NOT NULL, released_at INTEGER
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ux_billing_origin_active ON billing_origin_locks(company_id, origin_type, origin_id) WHERE status = 'ativa';
  CREATE TABLE IF NOT EXISTS billing_charges (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL,
    kind TEXT NOT NULL,                          -- sinistro | franquia | avaria | combustivel | diversos
    claim_id INTEGER, payer TEXT NOT NULL DEFAULT 'cliente',  -- cliente | terceiro
    customer_doc TEXT NOT NULL, customer_name TEXT NOT NULL, plate TEXT, contract_number TEXT,
    description TEXT NOT NULL, amount_cents INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pendente',     -- pendente | faturada | cancelada
    invoice_id INTEGER, created_by INTEGER, created_at INTEGER NOT NULL,
    cancelled_by INTEGER, cancelled_at INTEGER, cancel_reason TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_billing_charges ON billing_charges(company_id, status);
  CREATE TABLE IF NOT EXISTS fine_billing (
    fine_id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL,
    paid_by_customer INTEGER NOT NULL DEFAULT 0, customer_paid_at TEXT,
    infraction_cents INTEGER, payment_discount_bp INTEGER, payment_charged_cents INTEGER, payment_due TEXT,
    barcode TEXT, sne_available INTEGER NOT NULL DEFAULT 0,
    receive_discount_cents INTEGER, receive_due TEXT,
    admin_fee_mode TEXT, admin_fee_bp INTEGER, admin_fee_cents INTEGER,
    organ_doc TEXT, notes TEXT, updated_by INTEGER, updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS fine_payable_drafts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, fine_id INTEGER NOT NULL,
    organ_name TEXT, organ_doc TEXT, amount_cents INTEGER NOT NULL, due_date TEXT, barcode TEXT,
    status TEXT NOT NULL DEFAULT 'rascunho',     -- rascunho | confirmada | descartada
    fin_entry_id INTEGER, created_by_type TEXT NOT NULL DEFAULT 'user', created_by INTEGER, created_at INTEGER NOT NULL,
    decided_by INTEGER, decided_at INTEGER, reason TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ux_fine_payable_active ON fine_payable_drafts(company_id, fine_id) WHERE status <> 'descartada';
  CREATE TABLE IF NOT EXISTS os_billing (
    work_order_id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL,
    customer_doc TEXT, customer_name TEXT, contract_number TEXT,
    client_approval TEXT NOT NULL DEFAULT 'em_analise',   -- em_analise | aprovada | reprovada
    approval_responsible TEXT, released_at INTEGER, released_by INTEGER, release_note TEXT,
    updated_by INTEGER, updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS os_item_billing (
    item_id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL, work_order_id INTEGER NOT NULL,
    reimbursable INTEGER NOT NULL DEFAULT 0, reimb_cents INTEGER, updated_by INTEGER, updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS billing_measurement_numbering (company_id INTEGER PRIMARY KEY, next_number INTEGER NOT NULL DEFAULT 1);
  `);
});

// ---------- constantes ----------
export const DOC_TYPES = { fatura: 'Fatura', nota_debito: 'Nota de débito' };
export const MEIOS = { normal: 'Normal', antecipada: 'Antecipada (adiantamento/caução)', rac_final: 'Encerramento do contrato (RAC)', medicao: 'Por medição' };
export const WEEKEND_RULES = { manter: 'Manter a data', antecipar: 'Antecipar para o dia útil anterior (sexta)', postergar: 'Postergar para o próximo dia útil (segunda)' };
export const ORIGINS = { manual: 'Manual', rac: 'Contrato RAC', multa: 'Multa', os: 'Ordem de serviço', cobranca: 'Sinistro/avaria/diversos', contrato_master: 'Contrato master', lote: 'Lote' };
export const CHARGE_KINDS = { sinistro: 'Sinistro', franquia: 'Franquia', avaria: 'Avaria', combustivel: 'Combustível', diversos: 'Diversos' };
export const CATEGORIES = {
  locacao: 'Locação', locacao_extra: 'Diárias/horas extras', adicionais: 'Serviços adicionais', protecao: 'Proteções', multa_rescisoria: 'Multa rescisória',
  taxas: 'Taxas', combustivel: 'Combustível', km_excedente: 'Km excedente', avarias: 'Avarias', multa: 'Multa de trânsito', taxa_adm: 'Taxa administrativa',
  os: 'Ordem de serviço (reembolso)', sinistro: 'Sinistro', franquia: 'Franquia', diversos: 'Diversos',
  credito: 'Crédito ao cliente', desconto: 'Desconto', adiantamento: 'Adiantamento/caução já faturado', pagamento: 'Pagamento já recebido', recebido: 'Já recebido no Financeiro',
};
const DISCOUNT_CATEGORIES = ['locacao', 'combustivel', 'km_excedente', 'protecao', 'adicionais', 'taxas', 'multa', 'taxa_adm', 'os', 'avarias', 'diversos', 'desconto'];
const FEE_MODES = { nenhuma: 'Sem taxa', percentual: 'Percentual', valor: 'Valor fixo' };
const CLIENT_APPROVAL = { em_analise: 'Em análise', aprovada: 'Aprovada', reprovada: 'Reprovada' };
const PAID = ['pago', 'pago_a_conciliar', 'conciliado']; // pagamentos do pedido (mesma regra do fechamento)
const MAX_INSTALLMENTS = 60;

// ---------- utilitários ----------
const now = () => Math.floor(Date.now() / 1000);
const onlyDigits = (v) => String(v ?? '').replace(/\D/g, '');
const txt = (v, n = 200) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const opt = (v, n = 200) => txt(v, n) || null;
const longTxt = (v, n = 2000) => { const s = String(v ?? '').trim(); return s ? s.slice(0, n) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const notFound = (msg) => Object.assign(new NotFoundError('NAO_ENCONTRADO', msg), { status: 404 });
const money = (v, label) => { try { return cents(v, label); } catch (err) { throw fail('VALOR', err.message); } };
const parseJson = (s, d = null) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
const tableExists = (name) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
function intIn(v, min, max, label) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw fail('NUMERO', `${label}: use um número inteiro de ${min} a ${max}`);
  return n;
}
function bp(v, label) { // percentual (aceita "2,5") → pontos-base
  if (v === undefined || v === null || v === '') return null;
  const n = Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > 100) throw fail('PERCENTUAL', `${label}: percentual de 0 a 100`);
  return Math.round(n * 100);
}
function dateOr(v, label) {
  if (v === undefined || v === null || v === '') return null;
  const d = isoDate(v);
  if (!d) throw fail('DATA', `${label} inválida (use AAAA-MM-DD)`);
  return d;
}

// ---------- permissões ----------
function humanUser(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários fazem isto no faturamento. O Lion não emite, não aprova nem altera cobrança.');
  return actor.user;
}
function viewer(actor) { const u = humanUser(actor); requirePerm(actor, 'faturamento.ver', 'Sem permissão: ver o faturamento'); return u; }
function emitter(actor) { const u = humanUser(actor); requirePerm(actor, 'faturamento.emitir', 'Sem permissão: preparar e emitir faturas'); return u; }
function paramsEditor(actor) { const u = humanUser(actor); requirePerm(actor, 'faturamento.parametros', 'Sem permissão: alterar os parâmetros financeiros do faturamento (taxas, vencimentos, feriados)'); return u; }
/** Quem pode CRIAR rascunho: pessoa com faturamento.emitir ou rotina do sistema ({ type: 'system' }). Lion nunca. */
function drafter(actor) {
  if (actor?.type === 'system') return { type: 'system', id: String(actor.id || 'sistema').slice(0, 40), uid: null };
  const u = emitter(actor);
  return { type: 'user', id: u.id, uid: u.id };
}
const who = (u) => ({ type: 'user', id: u.id });
const scoped = (actor, cid) => (actor?.type === 'user' ? scopeOf(actor, cid) : null);
const plateVisible = (cid, scope, plate) => !scope || unitInScope(scope, plate ? unitOfPlate(cid, plate) : null);

// ---------- parâmetros ----------
const COMPANY_DEFAULTS = {
  // taxa adm. 20%, desconto até 10% sem alçada superior e bloqueio do inadimplente: decididos pelo dono em 21/12/2026
  default_weekend_rule: 'manter', use_company_holidays: 1, fine_admin_fee_mode: 'percentual', fine_admin_fee_bp: 2000, fine_admin_fee_cents: 0,
  fine_receive_discount_mode: 'nenhum', fine_receive_discount_bp: 0, fine_payment_discount_bp: 0, fine_generate_payable: 0,
  fine_expense_category: null, fine_revenue_category: null, fine_payable_doc_type: null, fine_organ_category: null, fine_driver_id_days: null,
  fine_doc_type: 'nota_debito', os_revenue_category: null, os_doc_type: 'nota_debito', os_purchase_doc_type: null, charge_doc_type: 'nota_debito',
  pass_admin_fee_mode: 'percentual', pass_admin_fee_bp: 2000, pass_admin_fee_cents: 0, discount_max_bp: 1000, delinquency_days: 3,
};
export function companyParams(cid) {
  const r = db.prepare('SELECT * FROM billing_company_params WHERE company_id = ?').get(cid);
  return { ...COMPANY_DEFAULTS, ...(r || {}), delinquency_days: toleranciaDias(cid), discount_max_bp: baseDescontoBp(cid), company_id: cid, configured: !!r }; // 171: tolerância e desconto base num lugar só
}
export function saveCompanyParams(cid, actor, b = {}) {
  const u = paramsEditor(actor);
  const cur = companyParams(cid);
  const v = { ...cur };
  if (b.default_weekend_rule !== undefined) { if (!WEEKEND_RULES[b.default_weekend_rule]) throw fail('REGRA', 'Regra de fim de semana inválida'); v.default_weekend_rule = b.default_weekend_rule; }
  if (b.use_company_holidays !== undefined) v.use_company_holidays = truthy(b.use_company_holidays) ? 1 : 0;
  if (b.fine_admin_fee_mode !== undefined) { if (!FEE_MODES[b.fine_admin_fee_mode]) throw fail('TAXA', 'Modo da taxa administrativa inválido'); v.fine_admin_fee_mode = b.fine_admin_fee_mode; }
  if (b.fine_admin_fee_percent !== undefined) v.fine_admin_fee_bp = bp(b.fine_admin_fee_percent, 'Taxa administrativa') ?? 0;
  if (b.fine_admin_fee_value !== undefined) v.fine_admin_fee_cents = money(b.fine_admin_fee_value, 'Taxa administrativa') ?? 0;
  if (b.fine_receive_discount_mode !== undefined) { if (!['nenhum', 'percentual'].includes(b.fine_receive_discount_mode)) throw fail('DESCONTO', 'Modo do desconto inválido'); v.fine_receive_discount_mode = b.fine_receive_discount_mode; }
  if (b.fine_receive_discount_percent !== undefined) v.fine_receive_discount_bp = bp(b.fine_receive_discount_percent, 'Desconto no recebimento') ?? 0;
  if (b.pass_admin_fee_mode !== undefined) { if (!FEE_MODES[b.pass_admin_fee_mode]) throw fail('TAXA', 'Modo da taxa administrativa dos repasses inválido'); v.pass_admin_fee_mode = b.pass_admin_fee_mode; }
  if (b.pass_admin_fee_percent !== undefined) v.pass_admin_fee_bp = bp(b.pass_admin_fee_percent, 'Taxa administrativa dos repasses') ?? 0;
  if (b.pass_admin_fee_value !== undefined) v.pass_admin_fee_cents = money(b.pass_admin_fee_value, 'Taxa administrativa dos repasses') ?? 0;
  if (b.discount_max_percent !== undefined) { v.discount_max_bp = bp(b.discount_max_percent, 'Desconto máximo sem alçada superior') ?? 0; setBaseDescontoBp(cid, v.discount_max_bp); } // 171: base única da alçada de desconto
  if (b.delinquency_days !== undefined) { v.delinquency_days = intIn(b.delinquency_days, 0, 365, 'Dias de atraso para inadimplência') ?? 3; setToleranciaDias(cid, v.delinquency_days); } // 171: um lugar só
  if (b.fine_payment_discount_percent !== undefined) v.fine_payment_discount_bp = bp(b.fine_payment_discount_percent, 'Desconto no pagamento') ?? 0;
  if (b.fine_generate_payable !== undefined) v.fine_generate_payable = truthy(b.fine_generate_payable) ? 1 : 0;
  for (const k of ['fine_expense_category', 'fine_revenue_category', 'fine_payable_doc_type', 'fine_organ_category', 'os_revenue_category', 'os_purchase_doc_type']) if (b[k] !== undefined) v[k] = opt(b[k], 80);
  if (b.fine_driver_id_days !== undefined) v.fine_driver_id_days = intIn(b.fine_driver_id_days, 1, 90, 'Dias para identificar o condutor');
  for (const k of ['fine_doc_type', 'os_doc_type', 'charge_doc_type']) if (b[k] !== undefined) { if (!DOC_TYPES[b[k]]) throw fail('TIPO_DOC', 'Tipo de documento inválido'); v[k] = b[k]; }
  const cols = Object.keys(COMPANY_DEFAULTS);
  db.prepare(`INSERT INTO billing_company_params (company_id, ${cols.join(', ')}, updated_by, updated_at) VALUES (?, ${cols.map(() => '?').join(', ')}, ?, ?)
    ON CONFLICT(company_id) DO UPDATE SET ${cols.map((c) => `${c} = excluded.${c}`).join(', ')}, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(cid, ...cols.map((c) => v[c]), u.id, now());
  const changed = Object.fromEntries(cols.filter((c) => cur[c] !== v[c]).map((c) => [c, { de: cur[c], para: v[c] }]));
  audit(cid, who(u), 'faturamento.parametros_empresa', 'company', cid, changed);
  return companyParams(cid);
}

export function customerParams(cid, doc) {
  const d = onlyDigits(doc);
  return d ? pq('SELECT * FROM billing_customer_params WHERE company_id = ? AND doc = ?').get(cid, d) || null : null; // 225: preparada uma vez
}
export function listCustomerParams(cid, actor) {
  viewer(actor);
  return comTeto('SELECT * FROM billing_customer_params WHERE company_id = ? ORDER BY name, doc', [cid], 1000); // 221 (P-219a)
}
export function saveCustomerParams(cid, actor, b = {}) {
  const u = paramsEditor(actor);
  const doc = docOf(b.doc);
  if (!doc) throw fail('DOCUMENTO', 'Informe o CPF/CNPJ do cliente');
  const cur = customerParams(cid, doc);
  const v = {
    name: opt(b.name, 160) || cur?.name || whoIs(cid, 'cliente', doc)?.name || null,
    invoice_type: opt(b.invoice_type, 60), invoice_type_misc: opt(b.invoice_type_misc, 60), invoice_type_fuel: opt(b.invoice_type_fuel, 60), invoice_type_fine: opt(b.invoice_type_fine, 60),
    expense_invoice_mode: b.expense_invoice_mode === 'junto' ? 'junto' : 'separada',
    generate_measurement: truthy(b.generate_measurement) ? 1 : 0, os_requires_approval: truthy(b.os_requires_approval) ? 1 : 0,
    itemize_additional: b.itemize_additional === undefined ? 1 : truthy(b.itemize_additional) ? 1 : 0,
    admin_fee_mode: b.admin_fee_mode ? (FEE_MODES[b.admin_fee_mode] ? b.admin_fee_mode : (() => { throw fail('TAXA', 'Modo da taxa administrativa inválido'); })()) : null,
    admin_fee_bp: bp(b.admin_fee_percent, 'Taxa administrativa'), admin_fee_cents: money(b.admin_fee_value, 'Taxa administrativa'),
    receive_discount_mode: b.receive_discount_mode ? (['nenhum', 'percentual'].includes(b.receive_discount_mode) ? b.receive_discount_mode : (() => { throw fail('DESCONTO', 'Modo do desconto inválido'); })()) : null,
    receive_discount_bp: bp(b.receive_discount_percent, 'Desconto no recebimento'),
    payment_method: b.payment_method ? (METHODS[b.payment_method] ? b.payment_method : (() => { throw fail('FORMA', 'Forma de pagamento inválida'); })()) : null,
    installments: intIn(b.installments, 1, MAX_INSTALLMENTS, 'Parcelas'), interval_days: intIn(b.interval_days, 1, 365, 'Intervalo entre parcelas'),
    due_day: intIn(b.due_day, 1, 31, 'Dia de vencimento'), payment_term_days: intIn(b.payment_term_days, 0, 365, 'Prazo de pagamento (dias)'),
    weekend_rule: b.weekend_rule ? (WEEKEND_RULES[b.weekend_rule] ? b.weekend_rule : (() => { throw fail('REGRA', 'Regra de fim de semana inválida'); })()) : null,
    billing_email: opt(b.billing_email, 200), notes: longTxt(b.notes, 1000),
  };
  const cols = Object.keys(v);
  const t = now();
  if (cur) db.prepare(`UPDATE billing_customer_params SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_by = ?, updated_at = ? WHERE id = ?`).run(...cols.map((c) => v[c]), u.id, t, cur.id);
  else db.prepare(`INSERT INTO billing_customer_params (company_id, doc, ${cols.join(', ')}, created_by, updated_by, created_at, updated_at) VALUES (?, ?, ${cols.map(() => '?').join(', ')}, ?, ?, ?, ?)`).run(cid, doc, ...cols.map((c) => v[c]), u.id, u.id, t, t);
  const changed = cur ? Object.fromEntries(cols.filter((c) => cur[c] !== v[c]).map((c) => [c, { de: cur[c], para: v[c] }])) : { novo: true };
  audit(cid, who(u), 'faturamento.parametros_cliente', 'customer_doc', doc, changed);
  return customerParams(cid, doc);
}

// ---------- taxa administrativa (dono 21/12/2026: 20% padrão, editável por empresa e por cliente) ----------
/** scope 'multa' (multas) ou 'repasse' (OS, avaria, combustível, diversos, encerramento). Ordem: a do registro > a do cliente > a da empresa. */
export function adminFee(cid, doc, base, scope = 'repasse', own = null) {
  const co = companyParams(cid), cp = customerParams(cid, doc);
  const src = own?.admin_fee_mode ? own : cp?.admin_fee_mode ? cp : null;
  const pre = scope === 'multa' ? 'fine_admin_fee' : 'pass_admin_fee';
  const mode = src ? src.admin_fee_mode : co[`${pre}_mode`];
  const rate = src ? src.admin_fee_bp || 0 : co[`${pre}_bp`] || 0;
  const value = src ? src.admin_fee_cents || 0 : co[`${pre}_cents`] || 0;
  const fee = !(base > 0) ? 0 : mode === 'percentual' ? Math.round(base * rate / 10000) : mode === 'valor' ? value : 0;
  return { mode, bp: rate, fee, label: mode === 'percentual' ? `${(rate / 100).toString().replace('.', ',')}%` : mode === 'valor' ? brl(value) : '' };
}
const feeItem = (cid, doc, base, scope, what, origin, own = null) => {
  const f = adminFee(cid, doc, base, scope, own);
  return f.fee > 0 ? item('cobranca', 'taxa_adm', `Taxa administrativa${f.mode === 'percentual' ? ` (${f.label})` : ''} — ${what}`, f.fee, origin) : null;
};

// ---------- inadimplência (dono 21/12/2026: cliente inadimplente BLOQUEADO; só o administrador desbloqueia) ----------
/** Inadimplente = conceito ÚNICO (171, src/core/inadimplencia.js): cobrança vencida além da tolerância da empresa
 *  (um lugar só, padrão 3) ou situação "em débito"/"bloqueado" do CRM; desbloqueio do administrador (aqui ou no Fleet). */
export function customerBlock(cid, doc) {
  const d = onlyDigits(doc);
  if (!d) return { blocked: false, overdue_cents: 0, overdue_count: 0, release: null };
  const s = situacaoInadimplencia(cid, d);
  const release = s.desbloqueio?.origem === 'faturamento' ? { ...s.desbloqueio.row, released_by_name: s.desbloqueio.por } : s.desbloqueio ? { origem: s.desbloqueio.origem, id: s.desbloqueio.id, valid_until: s.desbloqueio.ate, reason: s.desbloqueio.motivo, released_by_name: s.desbloqueio.por } : null;
  return { blocked: s.blocked, overdue: s.vencidos.count > 0, overdue_cents: s.vencidos.cents, overdue_count: s.vencidos.count, oldest_due: s.vencidos.oldest_due, tolerance_days: s.vencidos.tolerance_days,
    release, motivos: s.motivos_ativos, motivo: motivoTexto(s), crm_situacao: s.crm?.situation || null };
}
/** Para nova locação/contrato (frente 167, contratos): recusa cliente inadimplente sem desbloqueio do administrador. */
export function assertCustomerCanRent(cid, doc) {
  const b = customerBlock(cid, doc);
  if (b.blocked) throw Object.assign(fail('CLIENTE_INADIMPLENTE', `Cliente inadimplente (${b.motivo || `${b.overdue_count} cobrança(s) vencida(s)`}, ${brl(b.overdue_cents)} vencido): bloqueado para nova locação/faturamento antecipado. Só o administrador desbloqueia, com motivo.`, 409), { block: b });
  return b;
}
export function releaseCustomer(cid, actor, b = {}) {
  const u = humanUser(actor);
  if (!(u.role === 'admin' || u.is_superadmin)) throw new PermissionError('Só o administrador desbloqueia cliente inadimplente.');
  const doc = docOf(b.doc);
  if (!doc) throw fail('DOCUMENTO', 'Informe o CPF/CNPJ do cliente');
  const why = txt(b.reason, 500);
  if (why.length < 10) throw fail('MOTIVO', 'Informe o motivo do desbloqueio (pelo menos 10 letras)');
  const until = dateOr(b.valid_until, 'Validade') || addDaysIso(today(), 7);
  if (until < today() || until > addDaysIso(today(), 90)) throw fail('VALIDADE', 'Validade do desbloqueio: de hoje até 90 dias');
  const st = customerBlock(cid, doc);
  const id = Number(db.prepare('INSERT INTO billing_customer_releases (company_id, doc, reason, overdue_cents, valid_until, released_by, released_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(cid, doc, why, st.overdue_cents, until, u.id, now()).lastInsertRowid);
  audit(cid, who(u), 'faturamento.inadimplente_desbloqueado', 'customer_doc', doc, { desbloqueio: id, motivo: why, ate: until, vencido_cents: st.overdue_cents });
  return customerBlock(cid, doc);
}
export function revokeRelease(cid, actor, id) {
  const u = humanUser(actor);
  if (!(u.role === 'admin' || u.is_superadmin)) throw new PermissionError('Só o administrador mexe no desbloqueio.');
  const r = db.prepare('SELECT * FROM billing_customer_releases WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!r) throw notFound('Desbloqueio não encontrado');
  db.prepare('UPDATE billing_customer_releases SET revoked_by = ?, revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(u.id, now(), r.id);
  audit(cid, who(u), 'faturamento.inadimplente_desbloqueio_revogado', 'customer_doc', r.doc, { desbloqueio: r.id });
  return customerBlock(cid, r.doc);
}
// 215 (P-212c): a tela recebe até 500 inadimplentes (os de atraso mais antigo primeiro); `listDelinquentsInfo` diz também
// quantos existem ({ list, total, limite, cortada }).
export const INADIMPLENTES_MAX = 500;
export const listDelinquents = (cid, actor) => listDelinquentsInfo(cid, actor).list;
export function listDelinquentsInfo(cid, actor) {
  viewer(actor);
  const days = companyParams(cid).delinquency_days ?? 3;
  const de = "FROM fin_entries WHERE company_id = ? AND audience = 'cliente' AND status = 'aberto' AND due_date IS NOT NULL AND due_date < ?";
  const args = [cid, addDaysIso(today(), -days)];
  const docs = db.prepare(`SELECT doc, MAX(name) AS name ${de} GROUP BY doc ORDER BY MIN(due_date) LIMIT ${INADIMPLENTES_MAX}`).all(...args);
  return comTotal({ brutas: docs.length, visiveis: docs.map((r) => ({ doc: r.doc, name: r.name, ...customerBlock(cid, r.doc) })), teto: INADIMPLENTES_MAX,
    contar: () => db.prepare(`SELECT COUNT(*) FROM (SELECT 1 ${de} GROUP BY doc)`).pluck().get(...args) });
}

// ---------- alçada de desconto (dono 21/12/2026: até 10% quem emite; acima, a alçada superior = administrador) ----------
const isAdminUser = (actor) => actor?.type === 'user' && (actor.user?.role === 'admin' || !!actor.user?.is_superadmin);
function checkDiscountAlcada(cid, actor, discount, base) {
  if (!(discount > 0) || !(base > 0)) return;
  // 171: tipo comum de alçada de desconto (src/desconto-alcada.js); sem regra cadastrada, a alçada superior é o administrador
  assertDesconto(cid, actor, { pct: (discount * 100) / base, valorCents: discount, origem: 'faturamento', rotulo: 'Desconto na fatura', superior: isAdminUser,
    onRefuse: (lim, pct) => { throw Object.assign(new PermissionError(`Desconto de ${pct.toFixed(1).replace('.', ',')}% passa do limite da sua alçada (${String(lim).replace('.', ',')}%): peça ao administrador (alçada superior)`), { code: 'ALCADA' }); } });
}

// ---------- feriados e dia útil ----------
// Feriados do vencimento = os do calendário da empresa (Ajustes › Horas úteis, tabela legal_holidays, "vale para
// expediente"): não há outra tabela de feriados. Cadastrar/arquivar aqui usa as funções (e a permissão) de Horas úteis.
export function listHolidays(cid, actor) {
  viewer(actor);
  const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'legal_holidays'").get();
  return has ? db.prepare('SELECT id, date, end_date, description AS name, archived_at FROM legal_holidays WHERE company_id = ? AND expediente IN (1, 2) AND archived_at IS NULL ORDER BY date').all(cid) : [];
}
export function addHoliday(cid, actor, b = {}) {
  humanUser(actor);
  createCompanyHoliday(cid, actor, { date: b.date, end_date: b.end_date, description: b.name ?? b.description });
  return listHolidays(cid, actor);
}
export function archiveHoliday(cid, actor, id) {
  humanUser(actor);
  archiveCompanyHoliday(cid, actor, id, { reason: 'Arquivado pelo Faturamento' });
  return listHolidays(cid, actor);
}
/** Feriados (nacionais fixos + os da empresa em Horas úteis) entre duas datas. */
export function holidaysBetween(cid, from, to) {
  const out = new Map();
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) for (const [d, n] of nationalFixedHolidays(y)) if (d >= from && d <= to) out.set(d, n);
  if (companyParams(cid).use_company_holidays) { try { for (const [d, n] of companyHolidays(cid, from, to)) if (!out.has(d)) out.set(d, n); } catch { /* sem a tabela de feriados da empresa */ } }
  return out;
}
const weekday = (iso) => new Date(`${iso}T12:00:00Z`).getUTCDay();
/** Aplica a regra (manter | antecipar | postergar) ao vencimento. Antecipar nunca fica antes de `floor` (emissão): aí posterga. */
export function adjustDueDate(cid, iso, rule = 'manter', floor = null) {
  if (!iso || !rule || rule === 'manter') return iso;
  const hol = holidaysBetween(cid, addDaysIso(iso, -20), addDaysIso(iso, 20));
  const isOff = (d) => weekday(d) === 0 || weekday(d) === 6 || hol.has(d);
  const walk = (step) => { let d = iso; for (let i = 0; i < 20 && isOff(d); i++) d = addDaysIso(d, step); return d; };
  let d = walk(rule === 'antecipar' ? -1 : 1);
  if (floor && d < floor) d = walk(1);
  return d;
}
export function businessDayInfo(cid, actor, q = {}) {
  viewer(actor);
  const d = dateOr(q.data || q.date, 'Data') || today();
  const rule = WEEKEND_RULES[q.regra] ? q.regra : companyParams(cid).default_weekend_rule;
  const hol = holidaysBetween(cid, d, d);
  return { data: d, regra: rule, fim_de_semana: weekday(d) === 0 || weekday(d) === 6, feriado: hol.get(d) || null, ajustada: adjustDueDate(cid, d, rule, q.piso ? dateOr(q.piso, 'Piso') : null) };
}
/** Próxima data com o dia de vencimento do cliente (dia 31 em mês curto = último dia), a partir da emissão. */
function nextDueDay(issue, day) {
  const [y, m] = issue.split('-').map(Number);
  const make = (yy, mm) => { const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate(); return `${yy}-${String(mm).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`; };
  const c = make(y, m);
  return c >= issue ? c : make(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1);
}
/** Parcelas: valores (resto dos centavos na 1ª) e vencimentos com a regra de dia útil. */
export function installmentPlan(cid, { total, n, base, interval, rule, floor }) {
  const count = Math.max(1, n || 1);
  const unit = Math.floor(total / count), rest = total - unit * count;
  const out = [];
  for (let i = 0; i < count; i++) {
    const raw = addDaysIso(base, (interval || 0) * i);
    out.push({ numero: i + 1, vencimento: adjustDueDate(cid, raw, rule, floor), valor_cents: unit + (i === 0 ? rest : 0) });
  }
  return out;
}

// ---------- extensão da emissão (ganchos do src/faturamento.js) ----------
function readEmission(cid, b, ctx) {
  const d = b[EXT_KEY] || null;            // rascunho (por código)
  const src = d?.draft || null;
  const cp = customerParams(cid, ctx.doc);
  const co = companyParams(cid);
  const pick = (draftVal, bodyVal) => (src ? draftVal : bodyVal);
  const docType = pick(src?.doc_type, b.doc_type) || 'fatura';
  if (!DOC_TYPES[docType]) throw fail('TIPO_DOC', 'Tipo de documento inválido (fatura ou nota de débito)');
  const meio = pick(src?.meio, b.meio) || 'normal';
  if (!MEIOS[meio]) throw fail('MEIO', 'Meio de faturamento inválido');
  if (!src && meio === 'rac_final') throw fail('MEIO', 'A fatura de encerramento do contrato sai pela aba "A faturar" (com o abatimento do que já foi pago e faturado)');
  const method = pick(src?.payment_method, b.forma_pagamento ?? b.payment_method) || cp?.payment_method || null;
  if (method && !METHODS[method]) throw fail('FORMA', 'Forma de pagamento inválida');
  const n = intIn(pick(src?.installments, b.parcelas ?? b.installments), 1, MAX_INSTALLMENTS, 'Parcelas') || cp?.installments || 1;
  const interval = intIn(pick(src?.interval_days, b.intervalo_dias ?? b.interval_days), 1, 365, 'Intervalo entre parcelas') || cp?.interval_days || null;
  if (n > 1 && !interval) throw fail('INTERVALO', 'Informe o intervalo entre as parcelas (dias)');
  const rule = pick(src?.weekend_rule, b.regra_fim_semana ?? b.weekend_rule) || cp?.weekend_rule || co.default_weekend_rule || 'manter';
  if (!WEEKEND_RULES[rule]) throw fail('REGRA', 'Regra de fim de semana inválida');
  // vencimento base: o informado; sem ele, dia de vencimento ou prazo do cliente; senão a emissão
  const givenDue = src ? src.due_date : b.due_date;
  let base = ctx.due;
  if (!givenDue && cp?.due_day) base = nextDueDay(ctx.issue, cp.due_day);
  else if (!givenDue && cp?.payment_term_days) base = addDaysIso(ctx.issue, cp.payment_term_days);
  const forms = (pick(parseJson(src?.payment_forms_json, []), b.formas_pagamento ?? b.payment_forms) || []);
  const fiscal = pick(parseJson(src?.fiscal_json, null), b.fiscal) || null;
  const address = pick(parseJson(src?.customer_address_json, null), b.customer_address) || null;
  return {
    d, src, cp, docType, meio, method, n, interval, rule, base, forms, fiscal, address,
    invoiceType: opt(pick(src?.invoice_type, b.invoice_type ?? b.tipo_fatura), 60),
    master: opt(pick(src?.contract_master_number, b.contract_master_number), 40), group: opt(pick(src?.contract_group, b.contract_group), 60),
    rescission: truthy(pick(src?.rescission_fine, b.rescission_fine)) ? 1 : 0, reference: opt(b.reference, 60),
  };
}
function cleanForms(list, total) {
  if (!Array.isArray(list) || !list.length) return [];
  if (list.length > 10) throw fail('FORMAS', 'No máximo 10 formas de pagamento');
  const out = list.map((f, i) => {
    if (!METHODS[f?.method]) throw fail('FORMAS', `Forma de pagamento ${i + 1} inválida`);
    const amount = money(f.amount ?? (f.amount_cents != null ? f.amount_cents / 100 : null), `Valor da forma ${i + 1}`);
    if (!(amount > 0)) throw fail('FORMAS', `Informe o valor da forma de pagamento ${i + 1}`);
    const digits = onlyDigits(f.card_last4 ?? f.card_number);
    // nunca se guarda o número inteiro do cartão: só os 4 últimos
    return { method: f.method, card_brand: opt(f.card_brand, 40), card_last4: digits ? digits.slice(-4) : null, preauth_code: opt(f.preauth_code, 40),
      installments: intIn(f.installments, 1, 48, 'Parcelas do cartão') || 1, interval_days: intIn(f.interval_days, 1, 365, 'Intervalo'), amount_cents: amount };
  });
  const sum = out.reduce((s, f) => s + f.amount_cents, 0);
  if (sum !== total) throw fail('FORMAS', `A soma das formas de pagamento (${brl(sum)}) precisa ser igual ao total (${brl(total)})`);
  return out;
}
function cleanFiscal(f) {
  if (!f || typeof f !== 'object') return null;
  return {
    identify_nfse: truthy(f.identify_nfse) ? 1 : 0, service_code: opt(f.service_code, 20), cnae: opt(onlyDigits(f.cnae), 10), city_ibge: opt(onlyDigits(f.city_ibge), 7),
    iss_rate_bp: bp(f.iss_rate, 'Alíquota do ISS'), iss_withheld: truthy(f.iss_withheld) ? 1 : 0, deductions_cents: money(f.deductions, 'Deduções'),
    pis_cents: money(f.pis, 'PIS'), cofins_cents: money(f.cofins, 'COFINS'), csll_cents: money(f.csll, 'CSLL'), irrf_cents: money(f.irrf, 'IRRF'), inss_cents: money(f.inss, 'INSS'),
    taker_im: opt(f.taker_im, 30), taker_ie: opt(f.taker_ie, 30), service_description: longTxt(f.service_description, 1000),
  };
}
function cleanAddress(a) {
  if (!a || typeof a !== 'object') return null;
  const v = { cep: opt(onlyDigits(a.cep), 8), logradouro: opt(a.logradouro, 160), numero: opt(a.numero, 20), complemento: opt(a.complemento, 80), bairro: opt(a.bairro, 80), cidade: opt(a.cidade, 80), uf: opt(String(a.uf || '').toUpperCase(), 2) };
  return Object.values(v).some(Boolean) ? v : null;
}
function saveFiscal(cid, invoiceId, f, uid) {
  const cols = Object.keys(f);
  db.prepare(`INSERT INTO invoice_fiscal (invoice_id, company_id, ${cols.join(', ')}, updated_by, updated_at) VALUES (?, ?, ${cols.map(() => '?').join(', ')}, ?, ?)
    ON CONFLICT(invoice_id) DO UPDATE SET ${cols.map((c) => `${c} = excluded.${c}`).join(', ')}, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(invoiceId, cid, ...cols.map((c) => f[c]), uid, now());
}

const extension = {
  prepare(cid, actor, b, ctx) {
    const e = readEmission(cid, b, ctx);
    if (!e.d) checkDiscountAlcada(cid, actor, ctx.manualDiscount || 0, ctx.subtotal); // no rascunho, conferido ao conceder
    if (e.meio === 'antecipada') assertCustomerCanRent(cid, ctx.doc); // faturar antecipado = nova locação
    if (e.n > 1 && ctx.linkFin) throw fail('PARCELAS', 'Fatura de uma cobrança que já existe no Financeiro não se parcela aqui');
    const plan = installmentPlan(cid, { total: ctx.total, n: e.n, base: e.base, interval: e.interval, rule: e.rule, floor: ctx.issue });
    const forms = cleanForms(e.forms, ctx.total);
    const fiscal = cleanFiscal(e.fiscal);
    const address = cleanAddress(e.address);
    const label = DOC_TYPES[e.docType];
    const deductions = e.d?.deductions || [];
    const resv = e.src?.reservation_id ? db.prepare('SELECT code FROM reservation_requests WHERE id = ? AND company_id = ?').get(e.src.reservation_id, cid) : null;
    // cobranças que esta fatura substitui (RAC): conferidas de novo agora (podem ter mudado depois do rascunho)
    const subs = (e.d?.substitutions || []).map((s) => {
      const f = db.prepare('SELECT id, status, received_cents, amount_cents FROM fin_entries WHERE id = ? AND company_id = ?').get(s.fin_entry_id, cid);
      if (!f || f.status !== 'aberto' || Number(f.received_cents || 0) > 0) throw fail('RECALCULAR', 'Uma cobrança da locação mudou no Financeiro depois do rascunho (paga, cancelada ou com recebimento parcial): descarte e gere o rascunho de novo');
      if (db.prepare("SELECT 1 FROM invoices WHERE company_id = ? AND fin_entry_id = ? AND status <> 'cancelada'").get(cid, f.id)) throw fail('RECALCULAR', 'Uma cobrança da locação ganhou fatura depois do rascunho: descarte e gere o rascunho de novo');
      return f;
    });
    return {
      due: plan[0].vencimento, skipFin: e.n > 1, label,
      data: {
        titulo: label.toUpperCase(), parcelas: e.n > 1 ? plan : null, abatimentos: deductions.map((x) => ({ descricao: x.description, valor_cents: x.total_cents })),
        formas: forms.map((f) => ({ forma: METHODS[f.method], parcelas: f.installments, cartao_final: f.card_last4, valor_cents: f.amount_cents })),
      },
      fatura_extra: { contrato_master: e.master, reserva: resv?.code || null, tipo_fatura: e.invoiceType, referencia: e.reference },
      cliente_extra: address ? { endereco: address } : null,
      after(nid, number, info) {
        const t = now();
        const uid = actor?.user?.id ?? null;
        db.prepare(`INSERT INTO invoice_ext (invoice_id, company_id, doc_type, meio, invoice_type, payment_method, installments_count, interval_days, weekend_rule, base_due_date,
            first_installment_due, rescission_fine, contract_master_number, contract_group, reservation_code, reference, customer_address_json, draft_id, origin, deductions_json, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(nid, cid, e.docType, e.meio, e.invoiceType, e.method, e.n, e.interval, e.rule, e.base, plan[0].vencimento, e.rescission, e.master, e.group, resv?.code || null, e.reference,
            address ? JSON.stringify(address) : null, e.src?.id ?? null, e.src?.origin || 'manual', deductions.length ? JSON.stringify(deductions.map((x) => ({ category: x.category, description: x.description, total_cents: x.total_cents, origin_type: x.origin_type, origin_id: x.origin_id }))) : null, t);
        if (e.n > 1) {
          const ins = db.prepare('INSERT INTO invoice_installments (company_id, invoice_id, number, due_date, amount_cents, fin_entry_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
          const ent = ctx.entity;
          for (const p of plan) {
            let finId = null;
            if (info.withFin) {
              const fin = createEntry(cid, actor, {
                audience: 'cliente', doc: ctx.doc, name: ctx.customerName, description: `${label} nº ${number} — parcela ${p.numero}/${plan.length} — ${ent.fantasia || ent.razao}`.slice(0, 300),
                ref: `${label} ${number}/${p.numero}`, amount: (p.valor_cents / 100).toFixed(2), due_date: p.vencimento, plate: info.plate || '', visible: 1,
                source: 'faturamento', source_ref: `fatura:${nid}:p${p.numero}`, ...(info.unit != null ? { unit_id: info.unit } : {}),
              });
              finId = fin.id;
            }
            ins.run(cid, nid, p.numero, p.vencimento, p.valor_cents, finId, 'aberta', t);
          }
        }
        const fins = forms.length ? db.prepare('INSERT INTO invoice_payment_forms (company_id, invoice_id, method, card_brand, card_last4, preauth_code, installments, interval_days, amount_cents, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)') : null;
        for (const f of forms) fins.run(cid, nid, f.method, f.card_brand, f.card_last4, f.preauth_code, f.installments, f.interval_days, f.amount_cents, t);
        if (fiscal) saveFiscal(cid, nid, fiscal, uid);
        // cobranças substituídas (fechamento, prorrogação, troca): canceladas com o motivo; voltam se a fatura for cancelada
        for (const f of subs) {
          updateEntry(cid, actor, f.id, { status: 'cancelado', notes: `Substituída pela ${label} nº ${number} (encerramento do contrato, sem cobrança em dobro)` });
          db.prepare('INSERT INTO invoice_substitutions (company_id, invoice_id, fin_entry_id, amount_cents, previous_status, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(cid, nid, f.id, f.amount_cents, 'aberto', t);
        }
        if (e.src) afterDraftEmitted(cid, actor, e.src, nid, number, info);
      },
    };
  },

  detail(cid, x) {
    const xe = db.prepare('SELECT * FROM invoice_ext WHERE invoice_id = ?').get(x.id) || null;
    const inst = db.prepare(`SELECT i.id, i.number, i.due_date, i.amount_cents, i.status, i.paid_at, i.fin_entry_id, f.status AS fin_status FROM invoice_installments i
      LEFT JOIN fin_entries f ON f.id = i.fin_entry_id WHERE i.invoice_id = ? ORDER BY i.number`).all(x.id);
    const draft = xe?.draft_id ? db.prepare('SELECT id, origin, measurement_number, measurement_status FROM invoice_drafts WHERE id = ?').get(xe.draft_id) : null;
    return {
      doc_type: xe?.doc_type || 'fatura', doc_type_label: DOC_TYPES[xe?.doc_type || 'fatura'], meio: xe?.meio || 'normal', meio_label: MEIOS[xe?.meio || 'normal'],
      ext: xe ? { ...xe, customer_address: parseJson(xe.customer_address_json), deductions: parseJson(xe.deductions_json, []), customer_address_json: undefined, deductions_json: undefined } : null,
      installments: inst,
      payment_forms: db.prepare('SELECT method, card_brand, card_last4, preauth_code, installments, interval_days, amount_cents FROM invoice_payment_forms WHERE invoice_id = ? ORDER BY id').all(x.id),
      fiscal: db.prepare('SELECT * FROM invoice_fiscal WHERE invoice_id = ?').get(x.id) || null,
      substitutions: db.prepare('SELECT s.fin_entry_id, s.amount_cents, s.restored_at, f.description, f.status FROM invoice_substitutions s LEFT JOIN fin_entries f ON f.id = s.fin_entry_id WHERE s.invoice_id = ? ORDER BY s.id').all(x.id),
      draft, consolidated: !!xe?.consolidated_at,
      origins: db.prepare('SELECT origin_type, origin_id, status FROM billing_origin_locks WHERE invoice_id = ? ORDER BY id').all(x.id),
    };
  },

  title(row) {
    const t = db.prepare('SELECT doc_type FROM invoice_ext WHERE invoice_id = ?').pluck().get(row.id);
    return DOC_TYPES[t] || 'Fatura';
  },

  listFilter(f, where, args) {
    const X = (col) => `COALESCE((SELECT xe.${col} FROM invoice_ext xe WHERE xe.invoice_id = i.id), '${col === 'doc_type' ? 'fatura' : 'normal'}')`;
    if (DOC_TYPES[f.doc_type]) { where.push(`${X('doc_type')} = ?`); args.push(f.doc_type); }
    if (MEIOS[f.meio]) { where.push(`${X('meio')} = ?`); args.push(f.meio); }
    if (f.tipo_fatura) { where.push('EXISTS (SELECT 1 FROM invoice_ext xe WHERE xe.invoice_id = i.id AND xe.invoice_type = ?)'); args.push(txt(f.tipo_fatura, 60)); }
    if (f.consolidada === '1') where.push('EXISTS (SELECT 1 FROM invoice_ext xe WHERE xe.invoice_id = i.id AND xe.consolidated_at IS NOT NULL)');
    if (f.consolidada === '0') where.push('NOT EXISTS (SELECT 1 FROM invoice_ext xe WHERE xe.invoice_id = i.id AND xe.consolidated_at IS NOT NULL)');
    if (f.contrato_master) { where.push('EXISTS (SELECT 1 FROM invoice_ext xe WHERE xe.invoice_id = i.id AND xe.contract_master_number = ?)'); args.push(txt(f.contrato_master, 40)); }
    if (f.usuario) { where.push('i.created_by = ?'); args.push(Number(f.usuario)); }
    if (f.vencimento_de) { const d = isoDate(f.vencimento_de); if (d) { where.push('i.due_date >= ?'); args.push(d); } }
    if (f.vencimento_ate) { const d = isoDate(f.vencimento_ate); if (d) { where.push('i.due_date <= ?'); args.push(d); } }
  },

  beforeCancel(cid, actor, x) {
    const xe = db.prepare('SELECT consolidated_at FROM invoice_ext WHERE invoice_id = ?').get(x.id);
    if (xe?.consolidated_at) throw fail('CONSOLIDADA', 'Fatura consolidada não se cancela: desconsolide antes');
    const paid = db.prepare("SELECT number FROM invoice_installments WHERE invoice_id = ? AND status = 'paga' ORDER BY number").pluck().all(x.id);
    if (paid.length) throw fail('PARCELA_PAGA', `Parcela já paga (${paid.join(', ')}): estorne a baixa da parcela no Financeiro antes de cancelar`);
  },

  onCancel(cid, actor, x, why) {
    const t = now();
    for (const p of db.prepare("SELECT * FROM invoice_installments WHERE invoice_id = ? AND status = 'aberta'").all(x.id)) {
      if (p.fin_entry_id) {
        const f = db.prepare('SELECT status FROM fin_entries WHERE id = ?').get(p.fin_entry_id);
        if (f?.status === 'aberto') updateEntry(cid, actor, p.fin_entry_id, { status: 'cancelado' });
      }
      db.prepare("UPDATE invoice_installments SET status = 'cancelada' WHERE id = ?").run(p.id);
    }
    // cobranças substituídas voltam a ficar em aberto (não há cobrança em dobro nem cobrança perdida)
    for (const s of db.prepare('SELECT * FROM invoice_substitutions WHERE invoice_id = ? AND restored_at IS NULL').all(x.id)) {
      const f = db.prepare('SELECT status FROM fin_entries WHERE id = ? AND company_id = ?').get(s.fin_entry_id, cid);
      if (f?.status === 'cancelado') {
        db.prepare("UPDATE fin_entries SET status = 'aberto', paid_at = NULL, paid_cents = NULL, updated_at = ? WHERE id = ?").run(t, s.fin_entry_id);
        audit(cid, actorWho(actor), 'financeiro.alterado', 'fin_entry', s.fin_entry_id, { fields: ['status'], status: 'aberto', motivo: `Fatura nº ${x.number} cancelada: cobrança substituída volta a valer` });
      }
      db.prepare('UPDATE invoice_substitutions SET restored_at = ? WHERE id = ?').run(t, s.id);
    }
    releaseInvoiceOrigins(cid, actor, x, why);
  },

  onPaid(cid, actor, x, { paidAt, method }) {
    for (const p of db.prepare("SELECT * FROM invoice_installments WHERE invoice_id = ? AND status = 'aberta'").all(x.id)) {
      if (p.fin_entry_id) {
        const f = db.prepare('SELECT status FROM fin_entries WHERE id = ?').get(p.fin_entry_id);
        if (f?.status === 'aberto') {
          if (actor?.type === 'user') updateEntry(cid, actor, p.fin_entry_id, { status: 'pago', paid_at: paidAt, paid: (p.amount_cents / 100).toFixed(2), method: method || undefined });
          else {
            db.prepare("UPDATE fin_entries SET status = 'pago', paid_at = ?, paid_cents = ?, method = COALESCE(?, method), updated_at = ? WHERE id = ? AND status = 'aberto'").run(paidAt, p.amount_cents, method || null, now(), p.fin_entry_id);
            audit(cid, actor, 'financeiro.alterado', 'fin_entry', p.fin_entry_id, { fields: ['status'], status: 'pago', origem: 'fatura_parcelada' });
          }
        }
      }
      db.prepare("UPDATE invoice_installments SET status = 'paga', paid_at = ? WHERE id = ?").run(paidAt, p.id);
    }
  },

  beforeReverse(cid, actor, x) {
    if (!tableExists('fin_movements')) return;
    for (const p of db.prepare("SELECT number, fin_entry_id FROM invoice_installments WHERE invoice_id = ? AND status = 'paga' AND fin_entry_id IS NOT NULL").all(x.id)) {
      if (db.prepare("SELECT 1 FROM fin_movements WHERE company_id = ? AND fin_entry_id = ? AND kind <> 'estorno' AND reversed_at IS NULL").get(cid, p.fin_entry_id)) {
        throw fail('PARCELA_NO_CAIXA', `A parcela ${p.number} foi baixada numa conta do Caixa: estorne a movimentação dela no Caixa (a fatura volta a "a receber" sozinha)`);
      }
    }
  },

  onReverse(cid, actor, x) {
    let n = 0;
    for (const p of db.prepare("SELECT * FROM invoice_installments WHERE invoice_id = ? AND status = 'paga'").all(x.id)) {
      if (p.fin_entry_id) {
        const f = db.prepare('SELECT status FROM fin_entries WHERE id = ?').get(p.fin_entry_id);
        if (f?.status === 'pago') updateEntry(cid, actor, p.fin_entry_id, { status: 'aberto' });
      }
      db.prepare("UPDATE invoice_installments SET status = 'aberta', paid_at = NULL WHERE id = ?").run(p.id);
      n++;
    }
    return n ? 'parcelas_reabertas' : null;
  },

  onPrint(cid, x, u) {
    const r = db.prepare('UPDATE invoice_ext SET printed_at = COALESCE(printed_at, ?), printed_by = COALESCE(printed_by, ?) WHERE invoice_id = ?').run(now(), u.id, x.id);
    if (!r.changes) db.prepare('INSERT OR IGNORE INTO invoice_ext (invoice_id, company_id, printed_at, printed_by, created_at) VALUES (?, ?, ?, ?, ?)').run(x.id, cid, now(), u.id, now());
  },
};
setInvoiceExtension(extension);
const actorWho = (actor) => (actor?.type === 'user' && actor.user?.id ? { type: 'user', id: actor.user.id } : { type: actor?.type || 'system', id: actor?.id || 'faturamento' });

// Parcela baixada / estornada / alterada fora do faturamento (Financeiro, Caixa, conciliação) reflete na fatura.
addEntryHook({
  before(cid, actor, cur, set) {
    const p = db.prepare('SELECT p.*, i.status AS inv_status, i.number AS inv_number FROM invoice_installments p JOIN invoices i ON i.id = p.invoice_id WHERE p.fin_entry_id = ? AND p.company_id = ?').get(cur.id, cid);
    if (!p) return;
    if (set.status === 'pago' && cur.status !== 'pago' && Number(set.paid_cents || 0) < p.amount_cents) {
      throw Object.assign(new Error(`Esta cobrança é a parcela ${p.number} da fatura nº ${p.inv_number}: receba o valor inteiro da parcela (${brl(p.amount_cents)})`), { code: 'E_DE_FATURA', status: 409 });
    }
    if (set.status === 'cancelado' && cur.status !== 'cancelado' && p.inv_status !== 'cancelada') {
      throw Object.assign(new Error(`Esta cobrança é a parcela ${p.number} da fatura nº ${p.inv_number}: cancele a fatura no 🧾 Faturamento`), { code: 'E_DE_FATURA', status: 409 });
    }
    if ('amount_cents' in set && set.amount_cents !== cur.amount_cents) {
      throw Object.assign(new Error(`Esta cobrança é a parcela ${p.number} da fatura nº ${p.inv_number}: o valor não muda pelo Financeiro`), { code: 'E_DE_FATURA', status: 409 });
    }
  },
  after(cid, actor, cur, set) {
    const p = db.prepare('SELECT * FROM invoice_installments WHERE fin_entry_id = ? AND company_id = ?').get(cur.id, cid);
    if (!p) return;
    const a = actorWho(actor);
    if (set.status === 'pago' && cur.status !== 'pago' && p.status === 'aberta') {
      db.prepare("UPDATE invoice_installments SET status = 'paga', paid_at = ? WHERE id = ?").run(set.paid_at || today(), p.id);
      const x = db.prepare('SELECT * FROM invoices WHERE id = ?').get(p.invoice_id);
      const open = db.prepare("SELECT COUNT(*) FROM invoice_installments WHERE invoice_id = ? AND status = 'aberta'").pluck().get(p.invoice_id);
      if (x?.status === 'emitida' && !open) {
        const m = METHODS[set.method] ? set.method : METHODS[cur.method] ? cur.method : null;
        db.prepare("UPDATE invoices SET status = 'paga', paid_at = ?, paid_method = ?, paid_by = ?, paid_receipt_id = NULL, updated_at = ? WHERE id = ? AND status = 'emitida'").run(set.paid_at || today(), m, a.type === 'user' ? a.id : null, now(), x.id);
        audit(cid, a, 'faturamento.fatura_paga', 'invoice', x.id, { numero: x.number, pago_em: set.paid_at || today(), forma: m, origem: 'parcelas_no_financeiro', parcela: p.number });
      }
    } else if (cur.status === 'pago' && set.status === 'aberto' && p.status === 'paga') {
      db.prepare("UPDATE invoice_installments SET status = 'aberta', paid_at = NULL WHERE id = ?").run(p.id);
      const x = db.prepare('SELECT * FROM invoices WHERE id = ?').get(p.invoice_id);
      if (x?.status === 'paga') {
        const t = now();
        db.prepare(`INSERT INTO invoice_reversals (company_id, invoice_id, paid_at, paid_method, paid_by, reason, receipts_json, fin_entry_id, fin_action, movements_json, user_id, created_at)
          VALUES (?, ?, ?, ?, ?, ?, '[]', ?, 'parcela_reaberta', '[]', ?, ?)`).run(cid, x.id, x.paid_at, x.paid_method, x.paid_by, `Baixa da parcela ${p.number} desfeita no Financeiro/Caixa`, cur.id, a.type === 'user' ? a.id : null, t);
        db.prepare("UPDATE invoices SET status = 'emitida', paid_at = NULL, paid_method = NULL, paid_by = NULL, paid_receipt_id = NULL, updated_at = ? WHERE id = ?").run(t, x.id);
        audit(cid, a, 'faturamento.baixa_estornada', 'invoice', x.id, { numero: x.number, motivo: `Baixa da parcela ${p.number} desfeita no Financeiro/Caixa`, origem: 'financeiro' });
      }
    }
  },
});

// ---------- travas de origem ----------
const ORIGIN_LABEL = { rac: 'Locação (RAC)', multa: 'Multa', os: 'OS', cobranca: 'Cobrança avulsa' };
function lockOrigins(cid, draftId, origins) {
  const t = now();
  for (const o of origins) {
    const held = db.prepare("SELECT l.draft_id, d.status, i.number FROM billing_origin_locks l JOIN invoice_drafts d ON d.id = l.draft_id LEFT JOIN invoices i ON i.id = l.invoice_id WHERE l.company_id = ? AND l.origin_type = ? AND l.origin_id = ? AND l.status = 'ativa'").get(cid, o.type, o.id);
    if (held) throw fail('JA_FATURADO', `${ORIGIN_LABEL[o.type] || o.type} ${o.label || o.id} já está ${held.number ? `na fatura nº ${held.number}` : `no rascunho #${held.draft_id}`}: não se fatura duas vezes`, 409);
    db.prepare('INSERT INTO billing_origin_locks (company_id, origin_type, origin_id, draft_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(cid, o.type, o.id, draftId, 'ativa', t);
  }
}
function releaseDraftLocks(cid, draftId) {
  db.prepare("UPDATE billing_origin_locks SET status = 'liberada', released_at = ? WHERE company_id = ? AND draft_id = ? AND status = 'ativa'").run(now(), cid, draftId);
}
/** Fatura emitida a partir de um rascunho: trava com o nº da fatura e marca as origens como faturadas. */
function afterDraftEmitted(cid, actor, draft, invoiceId, number, info) {
  const t = now();
  db.prepare("UPDATE invoice_drafts SET status = 'emitida', invoice_id = ?, closed_at = ?, closed_by = ?, updated_at = ? WHERE id = ?").run(invoiceId, t, actor?.user?.id ?? null, t, draft.id);
  db.prepare("UPDATE billing_origin_locks SET invoice_id = ? WHERE draft_id = ? AND status = 'ativa'").run(invoiceId, draft.id);
  const inv = db.prepare('SELECT fin_entry_id, total_cents FROM invoices WHERE id = ?').get(invoiceId);
  const firstFin = inv.fin_entry_id || db.prepare('SELECT fin_entry_id FROM invoice_installments WHERE invoice_id = ? ORDER BY number LIMIT 1').pluck().get(invoiceId) || null;
  for (const l of db.prepare("SELECT origin_type, origin_id FROM billing_origin_locks WHERE draft_id = ? AND status = 'ativa'").all(draft.id)) {
    if (l.origin_type === 'multa') {
      const charged = db.prepare("SELECT COALESCE(SUM(CASE WHEN kind = 'cobranca' THEN total_cents ELSE -total_cents END), 0) FROM invoice_draft_items WHERE draft_id = ? AND origin_type = 'multa' AND origin_id = ?").pluck().get(draft.id, l.origin_id);
      db.prepare("UPDATE fleet_fines SET charge = 'cobrada', charged_cents = ?, updated_at = ? WHERE id = ? AND company_id = ?").run(charged, t, l.origin_id, cid);
    } else if (l.origin_type === 'cobranca') {
      db.prepare("UPDATE billing_charges SET status = 'faturada', invoice_id = ? WHERE id = ? AND company_id = ?").run(invoiceId, l.origin_id, cid);
      const c = db.prepare('SELECT claim_id, kind, amount_cents FROM billing_charges WHERE id = ?').get(l.origin_id);
      // sinistro/franquia: o módulo Sinistros passa a ver a cobrança (não lança outra conta a receber)
      if (c?.claim_id && firstFin) db.prepare("UPDATE fleet_claims SET charged_cents = COALESCE(charged_cents, ?), charged_at = COALESCE(charged_at, ?), charge_note = COALESCE(charge_note, ?), charge_fin_entry_id = COALESCE(charge_fin_entry_id, ?) WHERE id = ? AND company_id = ?")
        .run(c.amount_cents, t, `Faturado na ${DOC_TYPES[draft.doc_type]} nº ${number}`, firstFin, c.claim_id, cid);
    }
  }
  audit(cid, actorWho(actor), 'faturamento.rascunho_emitido', 'invoice_draft', draft.id, { fatura: invoiceId, numero: number, origem: draft.origin });
}
/** Cancelamento da fatura: origens voltam para "a faturar" (multa a cobrar, cobrança pendente). */
function releaseInvoiceOrigins(cid, actor, x, why) {
  const t = now();
  for (const l of db.prepare("SELECT origin_type, origin_id, draft_id FROM billing_origin_locks WHERE company_id = ? AND invoice_id = ? AND status = 'ativa'").all(cid, x.id)) {
    if (l.origin_type === 'multa') db.prepare("UPDATE fleet_fines SET charge = 'cobrar', charged_cents = NULL, updated_at = ? WHERE id = ? AND company_id = ? AND charge = 'cobrada'").run(t, l.origin_id, cid);
    if (l.origin_type === 'cobranca') db.prepare("UPDATE billing_charges SET status = 'pendente', invoice_id = NULL WHERE id = ? AND company_id = ? AND status = 'faturada'").run(l.origin_id, cid);
  }
  db.prepare("UPDATE billing_origin_locks SET status = 'liberada', released_at = ? WHERE company_id = ? AND invoice_id = ? AND status = 'ativa'").run(t, cid, x.id);
  db.prepare("UPDATE invoice_drafts SET status = 'cancelada', close_reason = ?, updated_at = ? WHERE company_id = ? AND invoice_id = ? AND status = 'emitida'").run(`Fatura nº ${x.number} cancelada: ${why}`.slice(0, 500), t, cid, x.id);
}

// ---------- composição por origem ----------
const closingCategory = (key = '', label = '') => {
  const k = `${key} ${label}`.toLowerCase();
  if (/km/.test(k)) return 'km_excedente';
  if (/combust/.test(k)) return 'combustivel';
  if (/avaria|dano/.test(k)) return 'avarias';
  if (/diaria|diária|atraso|hora/.test(k)) return 'locacao_extra';
  if (/prote/.test(k)) return 'protecao';
  if (/taxa|limpeza/.test(k)) return 'taxas';
  if (/rescis/.test(k)) return 'multa_rescisoria';
  return 'adicionais';
};
const item = (kind, category, description, cents, extra = {}) => ({ kind, category, description: String(description).slice(0, 300), qty_milli: 1000, unit_cents: cents, total_cents: cents, ...extra });

/**
 * RAC (encerramento): o que falta faturar da locação, SEM cobrança em dobro.
 *  (+) locação contratada, prorrogações e trocas aprovadas, cobranças do fechamento
 *  (−) créditos do fechamento, pagamentos do pedido, faturas anteriores ativas da mesma locação (adiantamento/caução)
 *      e cobranças da locação já recebidas no Financeiro (sem fatura)
 *  As cobranças da locação ainda EM ABERTO no Financeiro (fechamento, prorrogação, troca) e sem fatura são
 *  SUBSTITUÍDAS pela fatura (canceladas na emissão; voltam se a fatura for cancelada).
 */
export function racComposition(cid, reservationId) {
  const r = db.prepare('SELECT * FROM reservation_requests WHERE id = ? AND company_id = ?').get(Number(reservationId), cid);
  if (!r) throw notFound('Pedido/locação não encontrado');
  const blocking = [], warnings = [], items = [], substitutions = [];
  const closing = tableExists('rent_closings') ? db.prepare("SELECT * FROM rent_closings WHERE reservation_id = ? AND company_id = ? AND status = 'fechado'").get(r.id, cid) : null;
  if (!closing) blocking.push('A locação ainda não foi encerrada (Locações › Fechar): o faturamento do RAC sai depois do fechamento.');
  const k = db.prepare("SELECT id, number FROM contracts WHERE company_id = ? AND reservation_id = ? AND status <> 'cancelado' ORDER BY id DESC LIMIT 1").get(cid, r.id) || null;
  const finState = (id) => (id ? db.prepare('SELECT id, status, amount_cents, paid_cents, received_cents, description FROM fin_entries WHERE id = ? AND company_id = ?').get(id, cid) : null);
  const invoiceOfFin = (id) => db.prepare("SELECT id, number FROM invoices WHERE company_id = ? AND fin_entry_id = ? AND status <> 'cancelada'").get(cid, id);
  const consider = (finId, label) => { // cobrança já lançada no Financeiro para esta parte da locação
    const f = finState(finId);
    if (!f) return;
    if (invoiceOfFin(f.id)) return; // já faturada: entra no abatimento das faturas anteriores
    if (f.status === 'pago') items.push(item('deducao', 'recebido', `Já recebido no Financeiro: ${label}`, f.paid_cents ?? f.amount_cents, { origin_type: 'fin_entry', origin_id: f.id }));
    else if (f.status === 'aberto') {
      if (Number(f.received_cents || 0) > 0) blocking.push(`A cobrança "${label}" tem recebimento parcial no Financeiro: termine de receber ou estorne antes de faturar o RAC.`);
      else substitutions.push({ fin_entry_id: f.id, amount_cents: f.amount_cents, description: f.description });
    } else if (f.status === 'cancelado') warnings.push(`A cobrança "${label}" está cancelada no Financeiro: confira se o valor deve mesmo entrar na fatura.`);
  };
  const base = r.approved_total_cents ?? r.total_cents ?? 0;
  if (base > 0) items.push(item('cobranca', 'locacao', `Locação contratada — pedido ${r.code}${k ? ` (contrato ${k.number})` : ''}`, base, { origin_type: 'rac', origin_id: r.id }));
  if (tableExists('rent_extensions')) {
    for (const e of db.prepare("SELECT id, amount_cents, old_days, new_days, fin_entry_id FROM rent_extensions WHERE reservation_id = ? AND status = 'aprovada'").all(r.id)) {
      if (e.amount_cents > 0) { items.push(item('cobranca', 'locacao_extra', `Prorrogação (+${e.new_days - e.old_days} diária(s))`, e.amount_cents, { origin_type: 'rac', origin_id: r.id })); consider(e.fin_entry_id, 'prorrogação'); }
    }
  }
  if (tableExists('rent_category_changes')) {
    for (const c of db.prepare("SELECT id, kind, agreed_cents, fin_entry_id FROM rent_category_changes WHERE reservation_id = ? AND status = 'aprovada'").all(r.id)) {
      if (!c.agreed_cents) continue;
      if (c.kind === 'downgrade') items.push(item('desconto', 'credito', 'Troca de categoria (crédito)', c.agreed_cents, { origin_type: 'rac', origin_id: r.id, discount_origin: 'troca_categoria' }));
      else { items.push(item('cobranca', 'adicionais', 'Troca de categoria (acréscimo)', c.agreed_cents, { origin_type: 'rac', origin_id: r.id })); consider(c.fin_entry_id, 'troca de categoria'); }
    }
  }
  if (closing) {
    for (const l of parseJson(closing.lines_json, [])) {
      if (!l.amount_cents) continue;
      if (l.kind === 'credito') items.push(item('desconto', 'credito', `Encerramento: ${l.label}`, l.amount_cents, { origin_type: 'rac', origin_id: r.id, discount_origin: 'fechamento' }));
      else items.push(item('cobranca', closingCategory(l.key, l.label), `Encerramento: ${l.label}${l.qty ? ` (${l.qty})` : ''}`, l.amount_cents, { origin_type: 'rac', origin_id: r.id }));
    }
    consider(closing.fin_entry_id, 'fechamento da locação');
    // repasse de custo no encerramento (combustível e avarias) leva a taxa administrativa (dono 21/12/2026) — UMA vez.
    // 207: o fechamento do RAC (169) já traz a linha "Taxa administrativa" sobre as cobranças dele; quando ela veio com
    // valor, a fatura não soma outra (antes combustível e avaria saíam com 20% + 20% = 40%). Sem essa linha (taxa do
    // fechamento desligada/zerada ou fechamento antigo), vale a taxa de repasse daqui, como sempre.
    const jaCobrada = parseJson(closing.lines_json, []).some((l) => l.key === 'taxa_administrativa' && l.kind !== 'credito' && l.amount_cents > 0);
    const pass = jaCobrada ? 0 : items.filter((i) => i.kind === 'cobranca' && ['combustivel', 'avarias'].includes(i.category)).reduce((s, i) => s + i.total_cents, 0);
    const fi = feeItem(cid, (() => { try { return customerDoc(cid, r); } catch { return null; } })(), pass, 'repasse', 'combustível/avarias do encerramento', { origin_type: 'rac', origin_id: r.id });
    if (fi) items.push(fi);
  }
  // pagamentos do pedido (gateway/registro manual na reserva)
  if (tableExists('payments')) {
    for (const p of db.prepare(`SELECT id, provider, amount_cents, status FROM payments WHERE request_id = ? AND company_id = ? AND status IN (${PAID.map(() => '?').join(',')})`).all(r.id, cid, ...PAID)) {
      if (p.amount_cents > 0) items.push(item('deducao', 'pagamento', `Pagamento recebido no pedido (${p.provider || 'pagamento'} #${p.id})`, p.amount_cents, { origin_type: 'payment', origin_id: p.id }));
    }
  }
  // faturas anteriores ativas da mesma locação (adiantamento, caução, faturas de prorrogação/fechamento): abatidas
  // 212: parte das faturas DESTA locação/contrato (cada uma achada pelo próprio índice — idx212_invoices_*) e só então lê a
  // fatura; CROSS JOIN fixa essa ordem. Antes a consulta varria todas as faturas da empresa para cada locação.
  const prev = db.prepare(`SELECT i.id, i.number, i.total_cents, i.status, COALESCE(x.meio, 'normal') AS meio, COALESCE(x.doc_type, 'fatura') AS doc_type
    FROM (SELECT id FROM invoices WHERE reservation_id = ? ${k ? 'UNION SELECT id FROM invoices WHERE contract_id = ? UNION SELECT id FROM invoices WHERE contract_number = ?' : ''}) s
    CROSS JOIN invoices i ON i.id = s.id LEFT JOIN invoice_ext x ON x.invoice_id = i.id
    WHERE i.company_id = ? AND i.status <> 'cancelada' ORDER BY i.id`).all(r.id, ...(k ? [k.id, k.number] : []), cid);
  for (const p of prev) {
    if (p.meio === 'rac_final') { blocking.push(`Esta locação já tem a fatura de encerramento nº ${p.number}: cancele-a para refazer.`); continue; }
    items.push(item('deducao', 'adiantamento', `${DOC_TYPES[p.doc_type]} nº ${p.number} já emitida${p.meio === 'antecipada' ? ' (antecipada)' : ''}`, p.total_cents, { origin_type: 'invoice', origin_id: p.id }));
  }
  const held = db.prepare("SELECT l.draft_id, i.number FROM billing_origin_locks l LEFT JOIN invoices i ON i.id = l.invoice_id WHERE l.company_id = ? AND l.origin_type = 'rac' AND l.origin_id = ? AND l.status = 'ativa'").get(cid, r.id);
  if (held) blocking.push(held.number ? `Esta locação já está na fatura nº ${held.number}.` : `Esta locação já está no rascunho #${held.draft_id}.`);
  const charges = items.filter((i) => i.kind === 'cobranca').reduce((s, i) => s + i.total_cents, 0);
  const minus = items.filter((i) => i.kind !== 'cobranca').reduce((s, i) => s + i.total_cents, 0);
  const total = charges - minus;
  if (closing && total <= 0) blocking.push(total < 0 ? `Saldo a favor do cliente de ${brl(-total)}: não há o que faturar (devolva/abata pelo Financeiro).` : 'Nada a faturar: a locação já foi paga/faturada por inteiro.');
  const doc = (() => { try { return customerDoc(cid, r) || null; } catch { return null; } })();
  if (!doc) blocking.push('O pedido não tem CPF/CNPJ do cliente: ligue o pedido ao cadastro do CRM.');
  return {
    reservation: { id: r.id, code: r.code, customer_name: r.customer_name, start_at: r.start_at ?? null, end_at: r.end_at ?? null },
    contract: k, closing: closing ? { id: closing.id, net_cents: closing.net_cents, fin_entry_id: closing.fin_entry_id, closed_at: closing.closed_at } : null,
    customer_doc: doc, customer_name: r.customer_name, items, substitutions, charges_cents: charges, deductions_cents: minus, total_cents: total, blocking, warnings,
    plate: (() => { try { return plateOfReservation(cid, r.id) || null; } catch { return null; } })(),
  };
}

/** Multa: valor da infração − desconto ao cliente + taxa administrativa (cliente > empresa; sem parâmetro = sem taxa). */
export function fineComposition(cid, fineId) {
  const f = db.prepare('SELECT * FROM fleet_fines WHERE id = ? AND company_id = ?').get(Number(fineId), cid);
  if (!f) throw notFound('Multa não encontrada');
  const fb = db.prepare('SELECT * FROM fine_billing WHERE fine_id = ?').get(f.id) || {};
  const co = companyParams(cid), cp = customerParams(cid, f.doc);
  const blocking = [];
  if (f.charge !== 'cobrar') blocking.push(f.charge === 'cobrada' ? 'Multa já cobrada do cliente.' : 'Marque a multa como "cobrar do cliente" na Frota › Multas antes de faturar.');
  if (fb.paid_by_customer) blocking.push('O próprio cliente pagou a multa ao órgão: não há o que faturar.');
  const doc = onlyDigits(f.doc);
  if (!doc) blocking.push('A multa não tem o CPF/CNPJ do cliente responsável (identifique a locação na Frota › Multas).');
  const infraction = fb.infraction_cents ?? f.amount_cents ?? 0;
  if (!(infraction > 0)) blocking.push('Informe o valor da infração.');
  const discMode = cp?.receive_discount_mode || co.fine_receive_discount_mode;
  const discBp = cp?.receive_discount_mode ? cp.receive_discount_bp || 0 : co.fine_receive_discount_bp || 0;
  const discount = fb.receive_discount_cents ?? (discMode === 'percentual' ? Math.round(infraction * discBp / 10000) : 0);
  const af = adminFee(cid, f.doc, infraction, 'multa', fb);
  const feeMode = af.mode, feeBp = af.bp, fee = af.fee;
  const label = `Multa${f.ait ? ` AIT ${f.ait}` : ''} — ${f.plate} — ${brDate(f.infraction_date)}${f.organ ? ` (${f.organ})` : ''}`;
  const items = [item('cobranca', 'multa', label, infraction, { origin_type: 'multa', origin_id: f.id })];
  if (discount > 0) items.push(item('desconto', 'multa', `Desconto no recebimento da multa${discMode === 'percentual' && fb.receive_discount_cents == null ? ` (${(discBp / 100).toString().replace('.', ',')}%)` : ''}`, discount, { origin_type: 'multa', origin_id: f.id, discount_origin: 'parametro' }));
  if (fee > 0) items.push(item('cobranca', 'taxa_adm', `Taxa administrativa da multa${feeMode === 'percentual' ? ` (${(feeBp / 100).toString().replace('.', ',')}%)` : ''}`, fee, { origin_type: 'multa', origin_id: f.id }));
  return {
    fine: { id: f.id, ait: f.ait, plate: f.plate, organ: f.organ, infraction_date: f.infraction_date, payment_due: f.payment_due, charge: f.charge, customer_name: f.customer_name },
    billing: fb.fine_id ? fb : null, customer_doc: doc, customer_name: f.customer_name, plate: f.plate,
    infraction_cents: infraction, discount_cents: discount, admin_fee_mode: feeMode, admin_fee_cents: fee, total_cents: infraction - discount + fee,
    due_date: fb.receive_due || null, items, blocking,
  };
}
export function saveFineBilling(cid, actor, fineId, b = {}) {
  const u = emitter(actor);
  const f = db.prepare('SELECT id, plate FROM fleet_fines WHERE id = ? AND company_id = ?').get(Number(fineId), cid);
  if (!f || !plateVisible(cid, scoped(actor, cid), f.plate)) throw notFound('Multa não encontrada');
  const v = {
    paid_by_customer: truthy(b.paid_by_customer) ? 1 : 0, customer_paid_at: dateOr(b.customer_paid_at, 'Data do pagamento pelo cliente'),
    infraction_cents: money(b.infraction, 'Valor da infração'), payment_discount_bp: bp(b.payment_discount_percent, 'Desconto no pagamento'),
    payment_charged_cents: money(b.payment_charged, 'Valor cobrado pelo órgão'), payment_due: dateOr(b.payment_due, 'Vencimento do pagamento'),
    barcode: opt(onlyDigits(b.barcode), 60), sne_available: truthy(b.sne_available) ? 1 : 0,
    receive_discount_cents: money(b.receive_discount, 'Desconto no recebimento'), receive_due: dateOr(b.receive_due, 'Vencimento do recebimento'),
    admin_fee_mode: b.admin_fee_mode ? (FEE_MODES[b.admin_fee_mode] ? b.admin_fee_mode : (() => { throw fail('TAXA', 'Modo da taxa inválido'); })()) : null,
    admin_fee_bp: bp(b.admin_fee_percent, 'Taxa administrativa'), admin_fee_cents: money(b.admin_fee_value, 'Taxa administrativa'),
    organ_doc: b.organ_doc ? (onlyDigits(b.organ_doc).length === 14 ? onlyDigits(b.organ_doc) : (() => { throw fail('CNPJ', 'CNPJ do órgão autuador inválido'); })()) : null,
    notes: longTxt(b.notes, 1000),
  };
  const cols = Object.keys(v);
  db.prepare(`INSERT INTO fine_billing (fine_id, company_id, ${cols.join(', ')}, updated_by, updated_at) VALUES (?, ?, ${cols.map(() => '?').join(', ')}, ?, ?)
    ON CONFLICT(fine_id) DO UPDATE SET ${cols.map((c) => `${c} = excluded.${c}`).join(', ')}, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).run(f.id, cid, ...cols.map((c) => v[c]), u.id, now());
  audit(cid, who(u), 'faturamento.multa_financeiro', 'fleet_fine', f.id, { campos: cols.filter((c) => v[c] != null) });
  return fineComposition(cid, f.id);
}

// ---------- multa → conta a pagar ao órgão (rascunho) ----------
export function createFinePayable(cid, actor, fineId, b = {}) {
  const a = drafter(actor);
  const f = db.prepare('SELECT * FROM fleet_fines WHERE id = ? AND company_id = ?').get(Number(fineId), cid);
  if (!f) throw notFound('Multa não encontrada');
  if (actor?.type === 'user' && !plateVisible(cid, scopeOf(actor, cid), f.plate)) throw notFound('Multa não encontrada');
  if (db.prepare("SELECT 1 FROM fine_payable_drafts WHERE company_id = ? AND fine_id = ? AND status <> 'descartada'").get(cid, f.id)) throw fail('JA_EXISTE', 'Esta multa já tem conta a pagar (rascunho ou confirmada)', 409);
  const fb = db.prepare('SELECT * FROM fine_billing WHERE fine_id = ?').get(f.id) || {};
  if (fb.paid_by_customer) throw fail('PAGA_PELO_CLIENTE', 'O cliente pagou a multa ao órgão: não há conta a pagar');
  const co = companyParams(cid);
  const infraction = fb.infraction_cents ?? f.amount_cents ?? 0;
  const disc = fb.payment_discount_bp ?? co.fine_payment_discount_bp ?? 0;
  const amount = money(b.amount, 'Valor') ?? fb.payment_charged_cents ?? Math.round(infraction * (10000 - disc) / 10000);
  if (!(amount > 0)) throw fail('VALOR', 'Informe o valor da multa a pagar ao órgão');
  const organDoc = onlyDigits(b.organ_doc || fb.organ_doc || '') || null;
  const id = Number(db.prepare(`INSERT INTO fine_payable_drafts (company_id, fine_id, organ_name, organ_doc, amount_cents, due_date, barcode, status, created_by_type, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'rascunho', ?, ?, ?)`).run(cid, f.id, f.organ || null, organDoc, amount, dateOr(b.due_date, 'Vencimento') || fb.payment_due || f.payment_due || null, fb.barcode || null, a.type, a.uid, now()).lastInsertRowid);
  audit(cid, a, 'faturamento.multa_pagar_rascunho', 'fine_payable_draft', id, { multa: f.id, valor_cents: amount });
  return finePayableRow(cid, id);
}
const finePayableRow = (cid, id) => db.prepare(`SELECT p.*, f.ait, f.plate, f.infraction_date FROM fine_payable_drafts p JOIN fleet_fines f ON f.id = p.fine_id WHERE p.id = ? AND p.company_id = ?`).get(Number(id), cid);
export function listFinePayables(cid, actor, q = {}) {
  viewer(actor);
  const st = ['rascunho', 'confirmada', 'descartada'].includes(q.status) ? q.status : 'rascunho';
  const sc = scopeOf(actor, cid);
  const rows = comTeto('SELECT p.*, f.ait, f.plate, f.infraction_date FROM fine_payable_drafts p JOIN fleet_fines f ON f.id = p.fine_id WHERE p.company_id = ? AND p.status = ? ORDER BY p.id DESC', [cid, st], 500); // 221 (P-219a)
  return levarTeto(rows, rows.filter((p) => plateVisible(cid, sc, p.plate)));
}
/**
 * 214 (P-211a): multas JÁ COBRADAS do cliente (ou recebidas) que ainda não têm a conta a pagar ao órgão lançada — a mesma
 * conta do alerta de integridade "multa cobrada do cliente sem a conta a pagar" (src/core/integridade.js). A multa cobrada
 * sai de "A faturar › Multas"; esta lista é o caminho de tela para gerar o rascunho depois. Só LEITURA: quem gera o
 * rascunho é a pessoa (createFinePayable) e quem lança no Financeiro é outra confirmação (confirmFinePayable).
 * `rascunho_id` preenchido = já há rascunho esperando a confirmação. `q.multa` filtra uma multa (ficha da Frota).
 */
export function listFinesWithoutPayable(cid, actor, q = {}) {
  viewer(actor);
  const sc = scopeOf(actor, cid);
  const uma = Number(q.multa) > 0 ? Number(q.multa) : null;
  const brutas = comTeto(`SELECT f.id, f.ait, f.plate, f.organ, f.infraction_date, f.amount_cents, f.charged_cents, f.charge, f.payment_due, f.customer_name,
      (SELECT p.id FROM fine_payable_drafts p WHERE p.fine_id = f.id AND p.company_id = f.company_id AND p.status = 'rascunho') AS rascunho_id
    FROM fleet_fines f WHERE f.company_id = ? AND f.charge IN ('cobrada','recebida') AND (? IS NULL OR f.id = ?)
      AND NOT EXISTS (SELECT 1 FROM fine_billing b WHERE b.fine_id = f.id AND b.paid_by_customer = 1)
      AND NOT EXISTS (SELECT 1 FROM fine_payable_drafts p WHERE p.fine_id = f.id AND p.company_id = f.company_id AND p.status = 'confirmada')
    ORDER BY f.infraction_date DESC, f.id DESC`, [cid, uma, uma], 500); // 221 (P-219a)
  const list = levarTeto(brutas, brutas.filter((f) => plateVisible(cid, sc, f.plate)));
  return { list, ...tetoDe(list), can_draft: can(actor, 'faturamento.emitir'), can_fin: can(actor, 'financeiro.editar') };
}
/** Confirmar = lançar a conta a pagar no Financeiro (pessoa com financeiro.editar; CNPJ do órgão obrigatório). */
export function confirmFinePayable(cid, actor, id, b = {}) {
  const u = humanUser(actor);
  requirePerm(actor, 'financeiro.editar', 'Sem permissão: lançar contas a pagar no Financeiro');
  const p = finePayableRow(cid, id);
  if (!p || !plateVisible(cid, scopeOf(actor, cid), p.plate)) throw notFound('Conta a pagar não encontrada');
  if (p.status !== 'rascunho') throw fail('SITUACAO', 'Só um rascunho é confirmado');
  const organDoc = onlyDigits(b.organ_doc || p.organ_doc || '');
  if (organDoc.length !== 14) throw fail('CNPJ', 'Informe o CNPJ do órgão autuador (DETRAN, PRF, prefeitura…) para lançar a conta a pagar');
  const due = dateOr(b.due_date, 'Vencimento') || p.due_date || today();
  let finId;
  db.transaction(() => {
    const fe = createEntry(cid, actor, { audience: 'fornecedor', doc: organDoc, name: p.organ_name || 'Órgão autuador', description: `Multa de trânsito${p.ait ? ` AIT ${p.ait}` : ''} — ${p.plate}`.slice(0, 300),
      ref: p.ait || `Multa ${p.fine_id}`, amount: (p.amount_cents / 100).toFixed(2), due_date: due, plate: p.plate, visible: 0, notes: p.barcode ? `Código de barras: ${p.barcode}` : null, source: 'multa_orgao', source_ref: `multa:${p.fine_id}` });
    finId = fe.id;
    db.prepare("UPDATE fine_payable_drafts SET status = 'confirmada', organ_doc = ?, due_date = ?, fin_entry_id = ?, decided_by = ?, decided_at = ? WHERE id = ?").run(organDoc, due, finId, u.id, now(), p.id);
    audit(cid, who(u), 'faturamento.multa_pagar_confirmada', 'fine_payable_draft', p.id, { multa: p.fine_id, conta: finId, valor_cents: p.amount_cents });
  })();
  return finePayableRow(cid, p.id);
}
export function discardFinePayable(cid, actor, id, reason) {
  const u = emitter(actor);
  const p = finePayableRow(cid, id);
  if (!p || !plateVisible(cid, scopeOf(actor, cid), p.plate)) throw notFound('Conta a pagar não encontrada');
  if (p.status !== 'rascunho') throw fail('SITUACAO', 'Só um rascunho é descartado');
  const why = txt(reason, 300);
  if (why.length < 5) throw fail('MOTIVO', 'Informe o motivo (pelo menos 5 letras)');
  db.prepare("UPDATE fine_payable_drafts SET status = 'descartada', reason = ?, decided_by = ?, decided_at = ? WHERE id = ?").run(why, u.id, now(), p.id);
  audit(cid, who(u), 'faturamento.multa_pagar_descartada', 'fine_payable_draft', p.id, { motivo: why });
  return finePayableRow(cid, p.id);
}

// ---------- OS reembolsável ----------
function osRow(cid, actor, id) {
  const o = db.prepare('SELECT * FROM fleet_work_orders WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!o || !plateVisible(cid, scoped(actor, cid), o.plate)) throw notFound('Ordem de serviço não encontrada');
  return o;
}
export function osBilling(cid, actor, id) {
  viewer(actor);
  const o = osRow(cid, actor, id);
  const ob = db.prepare('SELECT * FROM os_billing WHERE work_order_id = ?').get(o.id) || null;
  const items = db.prepare(`SELECT it.id, it.kind, it.description, it.qty_milli, it.unit_cents, it.total_cents, ${OS170.reimb('b', 'it')} AS reimbursable, ${OS170.value('b', 'it', 'NULL')} AS reimb_cents
    FROM fleet_work_order_items it LEFT JOIN os_item_billing b ON b.item_id = it.id WHERE it.work_order_id = ? AND it.removed_at IS NULL ORDER BY it.position, it.id`).all(o.id); // 171: reembolsável marcado na OS (170) também vale
  const reimb = items.filter((i) => i.reimbursable).reduce((s, i) => s + (i.reimb_cents ?? i.total_cents), 0);
  const lock = db.prepare("SELECT l.draft_id, i.number, i.id AS invoice_id FROM billing_origin_locks l LEFT JOIN invoices i ON i.id = l.invoice_id WHERE l.company_id = ? AND l.origin_type = 'os' AND l.origin_id = ? AND l.status = 'ativa'").get(cid, o.id) || null;
  const invoices = db.prepare(`SELECT i.id, i.number, i.issue_date, i.total_cents, i.status, COALESCE(x.doc_type, 'fatura') AS doc_type, ob.released_at, u.name AS released_by_name
    FROM billing_origin_locks l JOIN invoices i ON i.id = l.invoice_id LEFT JOIN invoice_ext x ON x.invoice_id = i.id LEFT JOIN os_billing ob ON ob.work_order_id = l.origin_id LEFT JOIN users u ON u.id = ob.released_by
    WHERE l.company_id = ? AND l.origin_type = 'os' AND l.origin_id = ? ORDER BY i.id`).all(cid, o.id);
  return { os: { id: o.id, number: o.number, plate: o.plate, status: o.status, kind: o.kind, total_cents: o.total_cents, finished_date: o.finished_date, supplier_name: o.supplier_name },
    billing: ob, items, reimb_cents: reimb, lock, invoices, client_approvals: CLIENT_APPROVAL };
}
export function saveOsBilling(cid, actor, id, b = {}) {
  const u = emitter(actor);
  const o = osRow(cid, actor, id);
  if (db.prepare("SELECT 1 FROM billing_origin_locks WHERE company_id = ? AND origin_type = 'os' AND origin_id = ? AND status = 'ativa'").get(cid, o.id)) throw fail('JA_FATURADO', 'Esta OS já está em faturamento (rascunho ou fatura): não se altera', 409);
  const cur = db.prepare('SELECT * FROM os_billing WHERE work_order_id = ?').get(o.id);
  if (cur?.released_at) throw fail('LIBERADA', 'OS já liberada para faturamento: desfaça a liberação para alterar');
  const doc = b.customer_doc ? docOf(b.customer_doc) : cur?.customer_doc || null;
  if (b.customer_doc && !doc) throw fail('DOCUMENTO', 'CPF/CNPJ do cliente inválido');
  const approval = b.client_approval ? (CLIENT_APPROVAL[b.client_approval] ? b.client_approval : (() => { throw fail('APROVACAO', 'Aprovação do cliente inválida'); })()) : cur?.client_approval || 'em_analise';
  const t = now();
  db.transaction(() => {
    db.prepare(`INSERT INTO os_billing (work_order_id, company_id, customer_doc, customer_name, contract_number, client_approval, approval_responsible, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(work_order_id) DO UPDATE SET customer_doc = excluded.customer_doc, customer_name = excluded.customer_name, contract_number = excluded.contract_number, client_approval = excluded.client_approval,
      approval_responsible = excluded.approval_responsible, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .run(o.id, cid, doc, opt(b.customer_name, 160) || cur?.customer_name || (doc ? whoIs(cid, 'cliente', doc)?.name : null) || null, opt(b.contract_number, 40) ?? cur?.contract_number ?? null, approval, opt(b.approval_responsible, 120) ?? cur?.approval_responsible ?? null, u.id, t);
    for (const it of Array.isArray(b.items) ? b.items : []) {
      const row = db.prepare('SELECT id, total_cents FROM fleet_work_order_items WHERE id = ? AND work_order_id = ? AND removed_at IS NULL').get(Number(it.item_id), o.id);
      if (!row) throw fail('ITEM', 'Item da OS não encontrado');
      const reimb = truthy(it.reimbursable) ? 1 : 0;
      const val = reimb ? (money(it.reimb, 'Valor do reembolso') ?? row.total_cents) : null;
      if (reimb && !(val > 0)) throw fail('VALOR', 'Informe o valor do reembolso do item');
      db.prepare(`INSERT INTO os_item_billing (item_id, company_id, work_order_id, reimbursable, reimb_cents, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(item_id) DO UPDATE SET reimbursable = excluded.reimbursable, reimb_cents = excluded.reimb_cents, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).run(row.id, cid, o.id, reimb, val, u.id, t);
    }
    audit(cid, who(u), 'faturamento.os_reembolso', 'work_order', o.id, { cliente: doc, aprovacao: approval });
  })();
  return osBilling(cid, actor, o.id);
}
export function releaseOs(cid, actor, id, b = {}) {
  const u = emitter(actor);
  const o = osRow(cid, actor, id);
  const s = osBilling(cid, actor, o.id);
  if (o.status !== 'concluida') throw fail('SITUACAO', 'Só OS concluída é liberada para faturamento');
  if (s.billing?.released_at) throw fail('LIBERADA', 'OS já liberada para faturamento');
  if (!s.billing?.customer_doc) throw fail('CLIENTE', 'Informe o cliente (CPF/CNPJ) que vai reembolsar a OS');
  if (!(s.reimb_cents > 0)) throw fail('SEM_REEMBOLSO', 'Marque ao menos um item reembolsável com valor');
  const cp = customerParams(cid, s.billing.customer_doc);
  if (cp?.os_requires_approval && s.billing.client_approval !== 'aprovada') throw fail('APROVACAO_CLIENTE', 'Este cliente exige aprovação prévia da OS: registre a aprovação do cliente antes de liberar');
  if (s.billing.client_approval === 'reprovada') throw fail('APROVACAO_CLIENTE', 'O cliente reprovou esta OS');
  db.prepare('UPDATE os_billing SET released_at = ?, released_by = ?, release_note = ?, updated_at = ? WHERE work_order_id = ?').run(now(), u.id, longTxt(b.note, 500), now(), o.id);
  audit(cid, who(u), 'faturamento.os_liberada', 'work_order', o.id, { reembolso_cents: s.reimb_cents });
  return osBilling(cid, actor, o.id);
}
export function unreleaseOs(cid, actor, id, reason) {
  const u = emitter(actor);
  const o = osRow(cid, actor, id);
  if (db.prepare("SELECT 1 FROM billing_origin_locks WHERE company_id = ? AND origin_type = 'os' AND origin_id = ? AND status = 'ativa'").get(cid, o.id)) throw fail('JA_FATURADO', 'OS em faturamento: cancele a fatura/descarte o rascunho antes', 409);
  const why = txt(reason, 300);
  if (why.length < 5) throw fail('MOTIVO', 'Informe o motivo (pelo menos 5 letras)');
  db.prepare('UPDATE os_billing SET released_at = NULL, released_by = NULL, release_note = ?, updated_at = ? WHERE work_order_id = ?').run(why, now(), o.id);
  audit(cid, who(u), 'faturamento.os_liberacao_desfeita', 'work_order', o.id, { motivo: why });
  return osBilling(cid, actor, o.id);
}
/** OS concluídas ainda não liberadas nem em faturamento (para marcar reembolsáveis e liberar). */
export function listOsToPrepare(cid, actor) {
  viewer(actor);
  const sc = scopeOf(actor, cid);
  const rows = comTeto(`SELECT o.id, o.number, o.plate, o.kind, o.total_cents, o.finished_date, b.customer_name, b.client_approval
    FROM fleet_work_orders o LEFT JOIN os_billing b ON b.work_order_id = o.id
    WHERE o.company_id = ? AND o.status = 'concluida' AND b.released_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM billing_origin_locks l WHERE l.company_id = o.company_id AND l.origin_type = 'os' AND l.origin_id = o.id AND l.status = 'ativa')
    ORDER BY o.finished_date DESC, o.id DESC`, [cid], 300); // 221 (P-219a)
  return levarTeto(rows, rows.filter((o) => plateVisible(cid, sc, o.plate)));
}
// 171: a OS da frente 170 marca o item como reembolsável (fleet_work_order_items.reimbursable/reimburse_cents) e libera
// para faturamento (fleet_work_orders.billing_released_at). Isso também vale aqui ("a faturar"), sem marcar de novo; a
// marcação feita no Faturamento (os_item_billing) continua tendo prioridade quando existe.
const OS170 = {
  on: () => hasColumn('fleet_work_order_items', 'reimbursable') && hasColumn('fleet_work_orders', 'billing_released_at'),
  reimb: (b, it) => (OS170.on() ? `COALESCE(${b}.reimbursable, ${it}.reimbursable, 0)` : `COALESCE(${b}.reimbursable, 0)`),
  value: (b, it, fallback) => (OS170.on() ? `COALESCE(${b}.reimb_cents, CASE WHEN ${b}.item_id IS NULL THEN ${it}.reimburse_cents END, ${fallback})` : `COALESCE(${b}.reimb_cents, ${fallback})`),
};
/** Cliente da OS sem cadastro no Faturamento: o do contrato ligado na OS (170: contract_id → contracts → customers). */
function osCustomer(cid, o) {
  if (!o.contract_id) return null;
  const c = db.prepare('SELECT c.number, cu.doc, cu.name FROM contracts c LEFT JOIN customers cu ON cu.id = c.customer_id WHERE c.id = ? AND c.company_id = ?').get(o.contract_id, cid);
  return c?.doc ? { doc: c.doc, name: c.name, contract_number: c.number } : null;
}
function osComposition(cid, osId) {
  const o = db.prepare('SELECT * FROM fleet_work_orders WHERE id = ? AND company_id = ?').get(Number(osId), cid);
  if (!o) throw notFound('Ordem de serviço não encontrada');
  const ob = db.prepare('SELECT * FROM os_billing WHERE work_order_id = ?').get(o.id);
  const blocking = [];
  if (!ob?.released_at && !o.billing_released_at) blocking.push('OS não liberada para faturamento.');
  const rows = db.prepare(`SELECT it.id, it.description, it.total_cents, ${OS170.value('b', 'it', 'it.total_cents')} AS reimb_cents FROM fleet_work_order_items it LEFT JOIN os_item_billing b ON b.item_id = it.id
    WHERE it.work_order_id = ? AND it.removed_at IS NULL AND ${OS170.reimb('b', 'it')} = 1 ORDER BY it.position, it.id`).all(o.id);
  const oc = ob?.customer_doc ? null : osCustomer(cid, o);
  if (!ob?.customer_doc && !oc) blocking.push('Informe o cliente que reembolsa a OS (Faturamento › OS).');
  const num = `OS-${String(o.number).padStart(5, '0')}`;
  const items = rows.map((r) => item('cobranca', 'os', `${num} (${o.plate}) — ${r.description}`, r.reimb_cents ?? r.total_cents, { origin_type: 'os', origin_id: o.id }));
  if (!items.length) blocking.push('Sem item reembolsável.');
  const fi = feeItem(cid, ob?.customer_doc || oc?.doc, items.reduce((s, i) => s + i.total_cents, 0), 'repasse', num, { origin_type: 'os', origin_id: o.id }); // 180: cliente do contrato também tem taxa própria
  if (fi) items.push(fi);
  return { os: { id: o.id, number: num, plate: o.plate }, customer_doc: ob?.customer_doc || oc?.doc || null, customer_name: ob?.customer_name || oc?.name || null, contract_number: ob?.contract_number || oc?.contract_number || o.contract_ref || null, plate: o.plate, items, blocking,
    total_cents: items.reduce((s, i) => s + i.total_cents, 0) };
}

// ---------- cobranças avulsas: sinistro, franquia, avaria, combustível, diversos ----------
export function createCharge(cid, actor, b = {}) {
  const u = emitter(actor);
  const kind = CHARGE_KINDS[b.kind] ? b.kind : null;
  if (!kind) throw fail('TIPO', 'Tipo de cobrança inválido (sinistro, franquia, avaria, combustível, diversos)');
  let claim = null;
  if (b.claim_id) {
    claim = db.prepare('SELECT * FROM fleet_claims WHERE id = ? AND company_id = ?').get(Number(b.claim_id), cid);
    if (!claim || !plateVisible(cid, scopeOf(actor, cid), claim.plate)) throw notFound('Sinistro não encontrado');
    if (claim.charge_fin_entry_id && db.prepare("SELECT 1 FROM fin_entries WHERE id = ? AND status <> 'cancelado'").get(claim.charge_fin_entry_id)) {
      throw fail('JA_COBRADO', `O sinistro já tem conta a receber do cliente no Financeiro (nº ${claim.charge_fin_entry_id}): fature essa cobrança (Nova fatura › cobrança existente) em vez de criar outra`, 409);
    }
  }
  const payer = b.payer === 'terceiro' ? 'terceiro' : 'cliente';
  const doc = docOf(b.customer_doc);
  if (!doc) throw fail('DOCUMENTO', `Informe o CPF/CNPJ de quem paga (${payer})`);
  const name = txt(b.customer_name, 160) || whoIs(cid, 'cliente', doc)?.name || (payer === 'cliente' ? claim?.customer_name : null);
  if (!name) throw fail('NOME', 'Informe o nome de quem paga');
  const amount = money(b.amount, 'Valor') ?? (kind === 'franquia' ? claim?.franchise_cents : null);
  if (!(amount > 0)) throw fail('VALOR', 'Informe o valor');
  const plate = opt(String(b.plate || claim?.plate || '').toUpperCase().replace(/[^A-Z0-9]/g, ''), 8);
  if (plate && !plateVisible(cid, scopeOf(actor, cid), plate)) throw notFound('Carro não encontrado');
  const description = txt(b.description, 300) || `${CHARGE_KINDS[kind]}${claim ? ` — sinistro #${claim.number ?? claim.id}` : ''}${plate ? ` — ${plate}` : ''}`;
  const id = Number(db.prepare(`INSERT INTO billing_charges (company_id, kind, claim_id, payer, customer_doc, customer_name, plate, contract_number, description, amount_cents, status, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pendente', ?, ?)`).run(cid, kind, claim?.id ?? null, payer, doc, name, plate, opt(b.contract_number, 40), description, amount, u.id, now()).lastInsertRowid);
  audit(cid, who(u), 'faturamento.cobranca_avulsa', 'billing_charge', id, { tipo: kind, valor_cents: amount, sinistro: claim?.id ?? null, pagador: payer });
  return db.prepare('SELECT * FROM billing_charges WHERE id = ?').get(id);
}
export function listCharges(cid, actor, q = {}) {
  viewer(actor);
  const st = ['pendente', 'faturada', 'cancelada'].includes(q.status) ? q.status : 'pendente';
  const sc = scopeOf(actor, cid);
  const rows = comTeto('SELECT * FROM billing_charges WHERE company_id = ? AND status = ? ORDER BY id DESC', [cid, st], 500); // 221 (P-219a)
  return levarTeto(rows, rows.filter((c) => plateVisible(cid, sc, c.plate)));
}
export function cancelCharge(cid, actor, id, reason) {
  const u = emitter(actor);
  const c = db.prepare('SELECT * FROM billing_charges WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!c || !plateVisible(cid, scopeOf(actor, cid), c.plate)) throw notFound('Cobrança não encontrada');
  if (c.status !== 'pendente') throw fail('SITUACAO', 'Só cobrança pendente (ainda não faturada) se cancela aqui');
  if (db.prepare("SELECT 1 FROM billing_origin_locks WHERE company_id = ? AND origin_type = 'cobranca' AND origin_id = ? AND status = 'ativa'").get(cid, c.id)) throw fail('EM_RASCUNHO', 'Descarte antes o rascunho desta cobrança', 409);
  const why = txt(reason, 300);
  if (why.length < 5) throw fail('MOTIVO', 'Informe o motivo (pelo menos 5 letras)');
  db.prepare("UPDATE billing_charges SET status = 'cancelada', cancelled_by = ?, cancelled_at = ?, cancel_reason = ? WHERE id = ?").run(u.id, now(), why, c.id);
  audit(cid, who(u), 'faturamento.cobranca_avulsa_cancelada', 'billing_charge', c.id, { motivo: why });
  return db.prepare('SELECT * FROM billing_charges WHERE id = ?').get(c.id);
}
function chargeComposition(cid, id) {
  const c = db.prepare('SELECT * FROM billing_charges WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!c) throw notFound('Cobrança não encontrada');
  const blocking = c.status === 'pendente' ? [] : [`Cobrança ${c.status}.`];
  const items = [item('cobranca', c.kind === 'combustivel' ? 'combustivel' : c.kind === 'avaria' ? 'avarias' : c.kind, c.description, c.amount_cents, { origin_type: 'cobranca', origin_id: c.id })];
  // repasse de custo (avaria, combustível, diversos) leva a taxa administrativa; franquia e sinistro são valores do contrato/apólice: sem taxa
  if (['avaria', 'combustivel', 'diversos'].includes(c.kind)) { const fi = feeItem(cid, c.customer_doc, c.amount_cents, 'repasse', CHARGE_KINDS[c.kind].toLowerCase(), { origin_type: 'cobranca', origin_id: c.id }); if (fi) items.push(fi); }
  return { charge: c, customer_doc: c.customer_doc, customer_name: c.customer_name, plate: c.plate, contract_number: c.contract_number,
    items, blocking, total_cents: items.reduce((s, i) => s + i.total_cents, 0) };
}

// ---------- a faturar ----------
export function pendingToBill(cid, actor, q = {}) {
  viewer(actor);
  const sc = scopeOf(actor, cid);
  const origem = ['rac', 'multa', 'os', 'cobranca'].includes(q.origem) ? q.origem : 'rac';
  const locked = (type, id) => !!db.prepare("SELECT 1 FROM billing_origin_locks WHERE company_id = ? AND origin_type = ? AND origin_id = ? AND status = 'ativa'").get(cid, type, id);
  const out = [];
  // 221 (P-219a): o que já está em rascunho ou fatura sai NA CONSULTA (antes saía depois do corte: com 300 locações fechadas
  // e já faturadas mais novas, a locação antiga ainda por faturar sumia da lista). As conferências em JavaScript continuam.
  const livre = (tipo, col) => ` AND NOT EXISTS (SELECT 1 FROM billing_origin_locks bl WHERE bl.company_id = ${Number(cid)} AND bl.origin_type = '${tipo}' AND bl.origin_id = ${col} AND bl.status = 'ativa')`;
  let rows = [];
  if (origem === 'rac' && tableExists('rent_closings')) {
    rows = comTeto(`SELECT c.reservation_id FROM rent_closings c WHERE c.company_id = ? AND c.status = 'fechado'${livre('rac', 'c.reservation_id')}
      AND NOT EXISTS (SELECT 1 FROM invoices i JOIN invoice_ext x ON x.invoice_id = i.id WHERE i.company_id = c.company_id AND i.reservation_id = c.reservation_id AND i.status <> 'cancelada' AND x.meio = 'rac_final')
      ORDER BY c.closed_at DESC`, [cid], 300);
    for (const c of rows) {
      if (locked('rac', c.reservation_id)) continue;
      let p; try { p = racComposition(cid, c.reservation_id); } catch { continue; }
      if (p.blocking.some((m) => /já tem a fatura de encerramento|já está na fatura/.test(m))) continue;
      if (!plateVisible(cid, sc, p.plate)) continue;
      out.push({ origem, id: p.reservation.id, ref: p.reservation.code, contrato: p.contract?.number || null, cliente: p.customer_name, doc: p.customer_doc, placa: p.plate,
        inicio: p.reservation.start_at, fim: p.reservation.end_at, total_cents: p.total_cents, deducoes_cents: p.deductions_cents, bloqueios: p.blocking, avisos: p.warnings });
    }
  } else if (origem === 'multa') {
    rows = comTeto(`SELECT f.id, f.plate FROM fleet_fines f WHERE f.company_id = ? AND f.charge = 'cobrar'${livre('multa', 'f.id')} ORDER BY f.payment_due, f.id`, [cid], 500);
    for (const f of rows) {
      if (locked('multa', f.id) || !plateVisible(cid, sc, f.plate)) continue;
      const p = fineComposition(cid, f.id);
      out.push({ origem, id: f.id, ref: p.fine.ait || `#${f.id}`, cliente: p.customer_name, doc: p.customer_doc, placa: f.plate, data: p.fine.infraction_date, vencimento: p.due_date || p.fine.payment_due,
        valor_infracao_cents: p.infraction_cents, desconto_cents: p.discount_cents, taxa_adm_cents: p.admin_fee_cents, total_cents: p.total_cents, bloqueios: p.blocking });
    }
  } else if (origem === 'os') {
    const released = OS170.on() // 171: OS liberada na própria OS (170) também aparece no "a faturar"
      ? comTeto(`SELECT work_order_id FROM (SELECT work_order_id, released_at AS at FROM os_billing WHERE company_id = ? AND released_at IS NOT NULL UNION SELECT id, billing_released_at FROM fleet_work_orders WHERE company_id = ? AND billing_released_at IS NOT NULL AND status = 'concluida') s WHERE 1${livre('os', 's.work_order_id')} GROUP BY work_order_id ORDER BY MAX(at) DESC`, [cid, cid], 500)
      : comTeto(`SELECT ob.work_order_id FROM os_billing ob WHERE ob.company_id = ? AND ob.released_at IS NOT NULL${livre('os', 'ob.work_order_id')} ORDER BY ob.released_at DESC`, [cid], 500);
    rows = released;
    for (const ob of released) {
      if (locked('os', ob.work_order_id)) continue;
      const p = osComposition(cid, ob.work_order_id);
      if (!plateVisible(cid, sc, p.plate)) continue;
      out.push({ origem, id: p.os.id, ref: p.os.number, cliente: p.customer_name, doc: p.customer_doc, placa: p.plate, contrato: p.contract_number, total_cents: p.total_cents, bloqueios: p.blocking });
    }
  } else {
    rows = comTeto(`SELECT c.id, c.plate FROM billing_charges c WHERE c.company_id = ? AND c.status = 'pendente'${livre('cobranca', 'c.id')} ORDER BY c.id DESC`, [cid], 500);
    for (const c of rows) {
      if (locked('cobranca', c.id) || !plateVisible(cid, sc, c.plate)) continue;
      const p = chargeComposition(cid, c.id);
      out.push({ origem, id: c.id, ref: `${CHARGE_KINDS[p.charge.kind]} #${c.id}`, cliente: p.customer_name, doc: p.customer_doc, placa: c.plate, contrato: p.contract_number, total_cents: p.total_cents, bloqueios: p.blocking });
    }
  }
  // total do filtro quando nada saiu depois do banco; lista cortada e ainda filtrada em JavaScript (unidade, conferências): sem total
  return { origem, list: out, ...tetoDe(levarTeto(rows, out)) };
}
function compose(cid, origem, id) {
  if (origem === 'rac') { const p = racComposition(cid, id); return { ...p, origins: [{ type: 'rac', id: p.reservation.id, label: p.reservation.code }], reservation_id: p.reservation.id, contract_number: p.contract?.number || null, meio: 'rac_final' }; }
  if (origem === 'multa') { const p = fineComposition(cid, id); return { ...p, origins: [{ type: 'multa', id: p.fine.id, label: p.fine.ait || `#${p.fine.id}` }], substitutions: [], docTypeKey: 'fine_doc_type' }; }
  if (origem === 'os') { const p = osComposition(cid, id); return { ...p, origins: [{ type: 'os', id: p.os.id, label: p.os.number }], substitutions: [], docTypeKey: 'os_doc_type' }; }
  if (origem === 'cobranca') { const p = chargeComposition(cid, id); return { ...p, origins: [{ type: 'cobranca', id: p.charge.id, label: `#${p.charge.id}` }], substitutions: [], docTypeKey: 'charge_doc_type' }; }
  throw fail('ORIGEM', 'Origem inválida');
}

// ---------- rascunhos ----------
function cleanDraftItems(list) {
  if (!Array.isArray(list) || !list.length) throw fail('ITENS', 'Inclua pelo menos um item');
  if (list.length > 200) throw fail('ITENS', 'No máximo 200 itens');
  return list.map((it, i) => {
    const kind = ['cobranca', 'desconto', 'deducao'].includes(it?.kind) ? it.kind : 'cobranca';
    const category = CATEGORIES[it?.category] ? it.category : kind === 'cobranca' ? 'diversos' : 'desconto';
    const description = txt(it?.description, 300);
    if (!description) throw fail('ITEM_DESCRICAO', `Descreva o item ${i + 1}`);
    let qty = 1000;
    if (it.qty !== undefined && it.qty !== null && it.qty !== '') { const n = Number(String(it.qty).replace(',', '.')); if (!Number.isFinite(n) || n <= 0 || n > 1000000) throw fail('QUANTIDADE', `Quantidade do item ${i + 1} inválida`); qty = Math.round(n * 1000); }
    const unit = it.unit_cents != null ? Number(it.unit_cents) : money(it.unit, `Valor do item ${i + 1}`);
    if (!Number.isInteger(unit) || unit <= 0) throw fail('ITEM_VALOR', `Informe o valor do item ${i + 1}`);
    return { kind, category, description, qty_milli: qty, unit_cents: unit, total_cents: Math.round(qty * unit / 1000),
      discount_origin: opt(it.discount_origin, 60), reason: opt(it.reason, 300), origin_type: opt(it.origin_type, 20), origin_id: it.origin_id != null ? Number(it.origin_id) : null };
  });
}
const KNOWN_ORIGINS = new Set(['rac', 'multa', 'os', 'cobranca']);
/**
 * API para outras frentes (ex.: 167, contrato master): cria uma FATURA EM RASCUNHO com itens e parcelas.
 * Quem pode: pessoa com faturamento.emitir ou rotina ({ type: 'system', id }). O Lion não. Nada é emitido aqui:
 * a emissão (número, Financeiro) é sempre de uma pessoa, em emitDraft. Itens com origin_type rac|multa|os|cobranca
 * travam a origem (não se fatura duas vezes). source_ref (opcional) torna a chamada idempotente.
 * b = { entity_id, customer_doc, customer_name, customer_email, customer_phone, customer_address, items:[{ kind: cobranca|desconto|deducao,
 *   category, description, qty, unit (reais) | unit_cents, discount_origin, reason, origin_type, origin_id }], parcelas, intervalo_dias,
 *   regra_fim_semana, forma_pagamento, doc_type: fatura|nota_debito, meio, tipo_fatura, issue_date, due_date, competence, plate, contract_number,
 *   reservation_id, contract_master_number, contract_group, rescission_fine, notes, internal_notes, fiscal, formas_pagamento, origin, source_ref }
 */
export function createDraft(cid, actor, b = {}, opts = {}) {
  const a = drafter(actor);
  const sourceRef = opt(b.source_ref, 80);
  if (sourceRef) {
    const ex = db.prepare("SELECT id FROM invoice_drafts WHERE company_id = ? AND source_ref = ? AND status IN ('rascunho','emitida')").get(cid, sourceRef);
    if (ex) return draftDetail(cid, ex.id);
  }
  const doc = docOf(b.customer_doc);
  if (!doc) throw fail('DOCUMENTO', 'Informe um CPF ou CNPJ válido do cliente');
  const name = txt(b.customer_name, 160) || whoIs(cid, 'cliente', doc)?.name;
  if (!name) throw fail('CLIENTE', 'Informe o nome do cliente');
  const ent = b.entity_id ? entityById(cid, b.entity_id) : defaultEntity(cid);
  if (!ent) throw fail('SEM_EMPRESA', 'Cadastre a empresa do grupo (CNPJ) em Ajustes › Empresas e unidades antes de faturar');
  const items = cleanDraftItems(b.items);
  const charges = items.filter((i) => i.kind === 'cobranca').reduce((s, i) => s + i.total_cents, 0);
  const minus = items.filter((i) => i.kind !== 'cobranca').reduce((s, i) => s + i.total_cents, 0);
  if (charges - minus <= 0) throw fail('VALOR', 'O total do rascunho precisa ser maior que zero');
  const docType = DOC_TYPES[b.doc_type] ? b.doc_type : 'fatura';
  const meio = MEIOS[b.meio] ? b.meio : 'normal';
  if (meio === 'antecipada') assertCustomerCanRent(cid, doc);
  if (meio === 'rac_final' && !opts.rac) throw fail('MEIO', 'O rascunho de encerramento do RAC sai pela composição da locação (A faturar › RAC)');
  const cp = customerParams(cid, doc); // sem valor informado, valem os parâmetros do cliente
  const method = (b.forma_pagamento ?? b.payment_method) || cp?.payment_method || null;
  if (method && !METHODS[method]) throw fail('FORMA', 'Forma de pagamento inválida');
  const n = intIn(b.parcelas ?? b.installments, 1, MAX_INSTALLMENTS, 'Parcelas') || cp?.installments || 1;
  const interval = intIn(b.intervalo_dias ?? b.interval_days, 1, 365, 'Intervalo entre parcelas') || cp?.interval_days || null;
  if (n > 1 && !interval) throw fail('INTERVALO', 'Informe o intervalo entre as parcelas (dias)');
  const rule = b.regra_fim_semana ?? b.weekend_rule;
  if (rule && !WEEKEND_RULES[rule]) throw fail('REGRA', 'Regra de fim de semana inválida');
  const issue = dateOr(b.issue_date, 'Data de emissão');
  const due = dateOr(b.due_date, 'Vencimento');
  const competence = opt(b.competence, 7);
  if (competence && !/^\d{4}-(0[1-9]|1[0-2])$/.test(competence)) throw fail('COMPETENCIA', 'Competência inválida (use AAAA-MM)');
  const plate = opt(String(b.plate || '').toUpperCase().replace(/[^A-Z0-9]/g, ''), 8);
  if (actor?.type === 'user' && plate && !plateVisible(cid, scopeOf(actor, cid), plate)) throw notFound('Carro não encontrado');
  const resv = b.reservation_id ? db.prepare('SELECT id FROM reservation_requests WHERE id = ? AND company_id = ?').get(Number(b.reservation_id), cid) : null;
  if (b.reservation_id && !resv) throw fail('RESERVA', 'Reserva não encontrada');
  const origin = ORIGINS[b.origin] ? b.origin : 'manual';
  const origins = opts.origins || [...new Map(items.filter((i) => KNOWN_ORIGINS.has(i.origin_type) && i.origin_id).map((i) => [`${i.origin_type}:${i.origin_id}`, { type: i.origin_type, id: i.origin_id }])).values()];
  const t = now();
  const id = db.transaction(() => {
    const did = Number(db.prepare(`INSERT INTO invoice_drafts (company_id, entity_id, status, origin, doc_type, meio, invoice_type, customer_doc, customer_name, customer_email, customer_phone, customer_address_json,
        issue_date, due_date, competence, plate, contract_number, reservation_id, contract_master_number, contract_group, payment_method, installments, interval_days, weekend_rule, rescission_fine,
        notes, internal_notes, fiscal_json, payment_forms_json, use_credit, source_ref, created_by_type, created_by, created_at, updated_at)
      VALUES (?, ?, 'rascunho', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(cid, ent.id, origin, docType, meio, opt(b.tipo_fatura ?? b.invoice_type, 60), doc, name, opt(b.customer_email, 200), opt(b.customer_phone, 40),
        cleanAddress(b.customer_address) ? JSON.stringify(cleanAddress(b.customer_address)) : null, issue, due, competence, plate, opt(b.contract_number, 40), resv?.id ?? null,
        opt(b.contract_master_number, 40), opt(b.contract_group, 60), method || null, n, interval, rule || null, truthy(b.rescission_fine) ? 1 : 0,
        longTxt(b.notes, 2000), longTxt(b.internal_notes, 1800), b.fiscal ? JSON.stringify(cleanFiscal(b.fiscal)) : null,
        Array.isArray(b.formas_pagamento) && b.formas_pagamento.length ? JSON.stringify(b.formas_pagamento) : null, truthy(b.use_credit) ? 1 : 0, sourceRef, a.type, a.uid, t, t).lastInsertRowid);
    insertDraftItems(cid, did, items, a.uid, opts.substitutions || []);
    lockOrigins(cid, did, origins);
    audit(cid, a, 'faturamento.rascunho_criado', 'invoice_draft', did, { origem: origin, cliente: doc, total_cents: charges - minus, itens: items.length, ref: sourceRef });
    return did;
  })();
  return draftDetail(cid, id);
}
function insertDraftItems(cid, draftId, items, uid, substitutions = []) {
  const ins = db.prepare(`INSERT INTO invoice_draft_items (company_id, draft_id, position, kind, category, description, qty_milli, unit_cents, total_cents, discount_origin, reason, origin_type, origin_id, substitute_fin_entry_id, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const start = db.prepare('SELECT COALESCE(MAX(position), 0) FROM invoice_draft_items WHERE draft_id = ?').pluck().get(draftId);
  items.forEach((it, i) => ins.run(cid, draftId, start + i + 1, it.kind, it.category, it.description, it.qty_milli, it.unit_cents, it.total_cents, it.discount_origin || null, it.reason || null, it.origin_type || null, it.origin_id ?? null, null, uid, now()));
  // cobranças a substituir (RAC): guardadas como linha informativa (kind 'substitui', fora do total)
  for (const s of substitutions) ins.run(cid, draftId, 0, 'substitui', 'recebido', `Substitui a cobrança em aberto do Financeiro nº ${s.fin_entry_id}: ${s.description || ''}`.slice(0, 300), 1000, s.amount_cents, s.amount_cents, null, null, 'fin_entry', s.fin_entry_id, s.fin_entry_id, uid, now());
}
function draftRow(cid, id) {
  const d = pq('SELECT * FROM invoice_drafts WHERE id = ? AND company_id = ?').get(Number(id), cid); // 225 (P-224a): preparada uma vez
  if (!d) throw notFound('Rascunho não encontrado');
  return d;
}
// 225: o relatório de medições chama draftDetail com o autor para cada linha (30 mil no arquivo). A conferência de permissão
// é refeita só quando o autor muda — outro objeto, ou o mesmo com outro perfil/permissões; nunca vale de um pedido para outro
// (cada pedido traz o seu req.user).
const jaConferido225 = new WeakMap();
function viewerUmaVez(actor) {
  const u = actor?.user; const marca = u && typeof u === 'object' ? `${actor.type}|${u.id}|${u.role}|${u.is_superadmin ? 1 : 0}|${u.permissions}` : null;
  if (marca && jaConferido225.get(u) === marca) return;
  viewer(actor);
  if (marca) jaConferido225.set(u, marca);
}
/**
 * Rascunho completo. 225 (P-224a): as consultas são preparadas uma vez — o relatório de medições e a lista de rascunhos
 * chamam isto para cada linha (2.000 medições = 8.700 consultas preparadas de novo; o arquivo com 30.000, 130.000).
 * 225 (P-210d): quando recebe o autor (chamada que vem de uma rota), confere por dentro que é uma pessoa com a permissão
 * de ver o faturamento — as rotas já exigiam; chamada interna, sem autor, continua como antes.
 */
export function draftDetail(cid, id, actor = null) {
  if (actor) viewerUmaVez(actor);
  const d = draftRow(cid, id);
  if (actor?.type === 'user' && d.plate && !plateVisible(cid, scopeOf(actor, cid), d.plate)) throw notFound('Rascunho não encontrado');
  const items = pq('SELECT * FROM invoice_draft_items WHERE draft_id = ? ORDER BY position, id').all(d.id);
  const valid = items.filter((i) => i.kind !== 'substitui');
  const charges = valid.filter((i) => i.kind === 'cobranca').reduce((s, i) => s + i.total_cents, 0);
  const discounts = valid.filter((i) => i.kind === 'desconto').reduce((s, i) => s + i.total_cents, 0);
  const deductions = valid.filter((i) => i.kind === 'deducao').reduce((s, i) => s + i.total_cents, 0);
  // resumo por categoria (como a aba Detalhamento/Descontos do LOCAVIA)
  const byCat = {};
  for (const i of valid) { const c = byCat[i.category] ||= { category: i.category, label: CATEGORIES[i.category] || i.category, charges_cents: 0, discounts_cents: 0 }; if (i.kind === 'cobranca') c.charges_cents += i.total_cents; else c.discounts_cents += i.total_cents; }
  const cp = customerParams(cid, d.customer_doc);
  const inv = d.invoice_id ? pq('SELECT id, number, status, total_cents FROM invoices WHERE id = ?').get(d.invoice_id) : null;
  return {
    ...d, customer_address: parseJson(d.customer_address_json), fiscal: parseJson(d.fiscal_json), payment_forms: parseJson(d.payment_forms_json, []),
    customer_address_json: undefined, fiscal_json: undefined, payment_forms_json: undefined,
    status_label: { rascunho: 'Rascunho', emitida: 'Emitida', cancelada: 'Fatura cancelada', descartada: 'Descartado' }[d.status], origin_label: ORIGINS[d.origin], doc_type_label: DOC_TYPES[d.doc_type], meio_label: MEIOS[d.meio],
    items: items.map((i) => ({ ...i, category_label: CATEGORIES[i.category] || i.category })), summary: Object.values(byCat),
    charges_cents: charges, discounts_cents: discounts, deductions_cents: deductions, total_cents: charges - discounts - deductions,
    requires_measurement: !!cp?.generate_measurement, invoice: inv,
    origins: pq('SELECT origin_type, origin_id, status FROM billing_origin_locks WHERE draft_id = ? ORDER BY id').all(d.id),
  };
}
const STATUS_RASCUNHO = { rascunho: 'Rascunho', emitida: 'Emitida', cancelada: 'Fatura cancelada', descartada: 'Descartado' };
/**
 * 227 (P-225b): o que o RELATÓRIO DE MEDIÇÕES usa da ficha do rascunho, para muitos rascunhos de uma vez. O relatório abria
 * a ficha completa (draftDetail) de cada medição — 6 leituras por medição, 180 mil para o arquivo com 30.000 (2,3 s). Aqui os
 * rascunhos, os itens e as faturas vêm em blocos de 500 (três leituras por bloco) e só se calcula o que o relatório mostra.
 * As MESMAS regras de draftDetail(cid, id, actor), na mesma ordem dos ids recebidos:
 *   - quem não vê o faturamento não recebe nenhum; rascunho de placa fora das unidades de quem consulta fica de fora;
 *   - total = cobranças − descontos − deduções (as linhas "substitui" não entram);
 *   - fatura = { number, status } da fatura ligada, ou null.
 * O `+` em company_id só muda o caminho: sem ele o banco entrava pelo índice da empresa e relia todos os rascunhos a cada
 * bloco (0,25 s com 30.000); com ele entra pela chave do rascunho (0,08 s). As condições são as mesmas.
 * test/227-b-desempenho.test.js compara este caminho com draftDetail, rascunho a rascunho.
 */
export function draftsParaMedicoes(cid, ids, actor) {
  viewerUmaVez(actor); // recusa quem não é pessoa com a permissão de ver o faturamento, como a ficha (quem chama decide o que fazer)
  const sc = actor?.type === 'user' ? scopeOf(actor, cid) : null;
  const visivel = new Map(); // placa → a pessoa vê? (uma leitura por placa, não por medição)
  const ve = (plate) => { let v = visivel.get(plate); if (v === undefined) { v = plateVisible(cid, sc, plate); visivel.set(plate, v); } return v; };
  const out = [];
  for (let i = 0; i < ids.length; i += 500) {
    const bloco = ids.slice(i, i + 500).map(Number); const lista = JSON.stringify(bloco);
    const linhas = new Map(pq('SELECT * FROM invoice_drafts WHERE +company_id = ? AND id IN (SELECT value FROM json_each(?))').all(cid, lista).map((d) => [d.id, d]));
    const total = new Map();
    for (const it of pq('SELECT draft_id, kind, total_cents FROM invoice_draft_items WHERE draft_id IN (SELECT value FROM json_each(?)) ORDER BY draft_id, position, id').all(lista)) {
      const sinal = it.kind === 'cobranca' ? 1 : it.kind === 'desconto' || it.kind === 'deducao' ? -1 : 0;
      if (sinal) total.set(it.draft_id, (total.get(it.draft_id) || 0) + sinal * it.total_cents);
    }
    const comFatura = [...new Set([...linhas.values()].map((d) => d.invoice_id).filter(Boolean))];
    const faturas = new Map(comFatura.length ? pq('SELECT id, number, status FROM invoices WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(comFatura)).map((f) => [f.id, f]) : []);
    for (const id of bloco) {
      const d = linhas.get(id);
      if (!d || (sc && d.plate && !ve(d.plate))) continue;
      out.push({ ...d, status_label: STATUS_RASCUNHO[d.status], total_cents: total.get(d.id) || 0, invoice: d.invoice_id ? faturas.get(d.invoice_id) || null : null });
    }
  }
  return out;
}
export function listDrafts(cid, actor, q = {}) {
  viewer(actor);
  const sc = scopeOf(actor, cid);
  const st = ['rascunho', 'emitida', 'cancelada', 'descartada'].includes(q.status) ? q.status : 'rascunho';
  const rows = comTeto('SELECT id FROM invoice_drafts WHERE company_id = ? AND status = ? ORDER BY id DESC', [cid, st], 300); // 221 (P-219a)
  return levarTeto(rows, rows.map((r) => draftDetail(cid, r.id)).filter((d) => !sc || plateVisible(cid, sc, d.plate))
    .map((d) => ({ ...d, items: undefined, summary: undefined, item_count: d.items.length })));
}
function editableDraft(cid, actor, id) {
  const d = draftRow(cid, id);
  if (d.plate && !plateVisible(cid, scopeOf(actor, cid), d.plate)) throw notFound('Rascunho não encontrado');
  if (d.status !== 'rascunho') throw fail('SITUACAO', 'Só um rascunho em aberto se altera');
  return d;
}
export function updateDraft(cid, actor, id, b = {}) {
  const u = emitter(actor);
  const d = editableDraft(cid, actor, id);
  if (d.measurement_status === 'aprovada') throw fail('MEDICAO_APROVADA', 'A medição já foi aprovada pelo cliente: reprove/gere outra para alterar');
  const set = {};
  if (b.entity_id !== undefined) { const e = entityById(cid, b.entity_id); if (!e) throw fail('EMPRESA', 'Empresa do grupo inválida'); set.entity_id = e.id; }
  if (b.doc_type !== undefined) { if (!DOC_TYPES[b.doc_type]) throw fail('TIPO_DOC', 'Tipo de documento inválido'); set.doc_type = b.doc_type; }
  if (b.meio !== undefined) { if (!MEIOS[b.meio] || (b.meio === 'rac_final') !== (d.meio === 'rac_final')) throw fail('MEIO', 'Meio de faturamento inválido'); set.meio = b.meio; }
  if (b.tipo_fatura !== undefined) set.invoice_type = opt(b.tipo_fatura, 60);
  if (b.issue_date !== undefined) set.issue_date = dateOr(b.issue_date, 'Data de emissão');
  if (b.due_date !== undefined) set.due_date = dateOr(b.due_date, 'Vencimento');
  if (b.competence !== undefined) { const c = opt(b.competence, 7); if (c && !/^\d{4}-(0[1-9]|1[0-2])$/.test(c)) throw fail('COMPETENCIA', 'Competência inválida'); set.competence = c; }
  if (b.forma_pagamento !== undefined) { if (b.forma_pagamento && !METHODS[b.forma_pagamento]) throw fail('FORMA', 'Forma de pagamento inválida'); set.payment_method = b.forma_pagamento || null; }
  if (b.parcelas !== undefined) set.installments = intIn(b.parcelas, 1, MAX_INSTALLMENTS, 'Parcelas') || 1;
  if (b.intervalo_dias !== undefined) set.interval_days = intIn(b.intervalo_dias, 1, 365, 'Intervalo entre parcelas');
  if (b.regra_fim_semana !== undefined) { if (b.regra_fim_semana && !WEEKEND_RULES[b.regra_fim_semana]) throw fail('REGRA', 'Regra inválida'); set.weekend_rule = b.regra_fim_semana || null; }
  if (b.contract_master_number !== undefined) set.contract_master_number = opt(b.contract_master_number, 40);
  if (b.contract_group !== undefined) set.contract_group = opt(b.contract_group, 60);
  if (b.rescission_fine !== undefined) set.rescission_fine = truthy(b.rescission_fine) ? 1 : 0;
  if (b.notes !== undefined) set.notes = longTxt(b.notes, 2000);
  if (b.internal_notes !== undefined) set.internal_notes = longTxt(b.internal_notes, 1800);
  if (b.customer_email !== undefined) set.customer_email = opt(b.customer_email, 200);
  if (b.customer_phone !== undefined) set.customer_phone = opt(b.customer_phone, 40);
  if (b.customer_address !== undefined) { const a = cleanAddress(b.customer_address); set.customer_address_json = a ? JSON.stringify(a) : null; }
  if (b.fiscal !== undefined) set.fiscal_json = b.fiscal ? JSON.stringify(cleanFiscal(b.fiscal)) : null;
  if (b.formas_pagamento !== undefined) set.payment_forms_json = Array.isArray(b.formas_pagamento) && b.formas_pagamento.length ? JSON.stringify(b.formas_pagamento) : null;
  if (b.use_credit !== undefined) set.use_credit = truthy(b.use_credit) ? 1 : 0;
  const keys = Object.keys(set);
  if (keys.length) {
    if (d.measurement_status === 'gerada') set.measurement_status = null; // medição gerada antes da mudança deixa de valer
    db.prepare(`UPDATE invoice_drafts SET ${Object.keys(set).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(set), now(), d.id);
    audit(cid, who(u), 'faturamento.rascunho_alterado', 'invoice_draft', d.id, { campos: keys });
  }
  return draftDetail(cid, d.id);
}
/** Conceder desconto por categoria (valor ou percentual sobre a categoria), com origem e motivo. */
export function addDraftDiscount(cid, actor, id, b = {}) {
  const u = emitter(actor);
  const d = editableDraft(cid, actor, id);
  if (d.measurement_status === 'aprovada') throw fail('MEDICAO_APROVADA', 'Medição aprovada: não se concede desconto depois');
  const category = DISCOUNT_CATEGORIES.includes(b.category) ? b.category : null;
  if (!category) throw fail('CATEGORIA', 'Escolha a categoria do desconto');
  const reason = txt(b.reason, 300);
  if (reason.length < 5) throw fail('MOTIVO', 'Informe o motivo do desconto (pelo menos 5 letras)');
  const base = db.prepare("SELECT COALESCE(SUM(total_cents), 0) FROM invoice_draft_items WHERE draft_id = ? AND kind = 'cobranca' AND (? = 'desconto' OR category = ?)").pluck().get(d.id, category, category);
  const already = db.prepare("SELECT COALESCE(SUM(total_cents), 0) FROM invoice_draft_items WHERE draft_id = ? AND kind = 'desconto' AND (? = 'desconto' OR category = ?)").pluck().get(d.id, category, category);
  let amount = money(b.amount, 'Valor do desconto');
  if (amount == null && b.percent != null && b.percent !== '') amount = Math.round(base * bp(b.percent, 'Percentual') / 10000);
  if (!(amount > 0)) throw fail('VALOR', 'Informe o valor ou o percentual do desconto');
  if (amount + already > base) throw fail('DESCONTO', `O desconto passa do valor da categoria (${brl(base - already)} disponível)`);
  const det = draftDetail(cid, d.id);
  if (det.total_cents - amount <= 0) throw fail('VALOR', 'O total precisa continuar maior que zero');
  const granted = det.items.filter((i) => i.kind === 'desconto' && !['fechamento', 'troca_categoria', 'parametro'].includes(i.discount_origin)).reduce((s, i) => s + i.total_cents, 0);
  checkDiscountAlcada(cid, actor, granted + amount, det.charges_cents);
  insertDraftItems(cid, d.id, [{ kind: 'desconto', category, description: `Desconto — ${CATEGORIES[category]}${b.percent ? ` (${String(b.percent).replace('.', ',')}%)` : ''}`, qty_milli: 1000, unit_cents: amount, total_cents: amount, discount_origin: opt(b.origin, 60) || 'concedido', reason }], u.id);
  if (d.measurement_status === 'gerada') db.prepare('UPDATE invoice_drafts SET measurement_status = NULL WHERE id = ?').run(d.id);
  db.prepare('UPDATE invoice_drafts SET updated_at = ? WHERE id = ?').run(now(), d.id);
  audit(cid, who(u), 'faturamento.desconto_concedido', 'invoice_draft', d.id, { categoria: category, valor_cents: amount, origem: opt(b.origin, 60) || 'concedido', motivo: reason });
  return draftDetail(cid, d.id);
}
export function removeDraftItem(cid, actor, id, itemId) {
  const u = emitter(actor);
  const d = editableDraft(cid, actor, id);
  if (d.measurement_status === 'aprovada') throw fail('MEDICAO_APROVADA', 'Medição aprovada: não se altera');
  const it = db.prepare('SELECT * FROM invoice_draft_items WHERE id = ? AND draft_id = ?').get(Number(itemId), d.id);
  if (!it) throw notFound('Item não encontrado');
  // só descontos concedidos saem; itens da origem (contrato, multa, OS) e abatimentos ficam (sem cobrança em dobro)
  if (it.kind !== 'desconto' || it.discount_origin === 'fechamento' || it.discount_origin === 'troca_categoria' || it.discount_origin === 'parametro') throw fail('ITEM_FIXO', 'Este item vem da origem e não sai do rascunho (descarte o rascunho para refazer)');
  db.prepare('DELETE FROM invoice_draft_items WHERE id = ?').run(it.id);
  audit(cid, who(u), 'faturamento.desconto_removido', 'invoice_draft', d.id, { item: it.id, valor_cents: it.total_cents });
  return draftDetail(cid, d.id);
}
export function discardDraft(cid, actor, id, reason) {
  const u = emitter(actor);
  const d = editableDraft(cid, actor, id);
  const why = txt(reason, 300);
  if (why.length < 5) throw fail('MOTIVO', 'Informe o motivo (pelo menos 5 letras)');
  db.transaction(() => {
    db.prepare("UPDATE invoice_drafts SET status = 'descartada', closed_at = ?, closed_by = ?, close_reason = ?, updated_at = ? WHERE id = ?").run(now(), u.id, why, now(), d.id);
    releaseDraftLocks(cid, d.id);
    for (const h of draftDiscardHooks) h(cid, actor, d); // 171
    audit(cid, who(u), 'faturamento.rascunho_descartado', 'invoice_draft', d.id, { motivo: why });
  })();
  return draftDetail(cid, d.id);
}

// ---------- medição ----------
export function generateMeasurement(cid, actor, id) {
  const u = emitter(actor);
  const d = editableDraft(cid, actor, id);
  if (d.measurement_status === 'aprovada') throw fail('MEDICAO_APROVADA', 'Medição já aprovada');
  const n = db.transaction(() => {
    db.prepare('INSERT OR IGNORE INTO billing_measurement_numbering (company_id, next_number) VALUES (?, 1)').run(cid);
    const num = db.prepare('SELECT next_number FROM billing_measurement_numbering WHERE company_id = ?').pluck().get(cid);
    db.prepare('UPDATE billing_measurement_numbering SET next_number = ? WHERE company_id = ?').run(num + 1, cid);
    db.prepare("UPDATE invoice_drafts SET measurement_number = ?, measurement_status = 'gerada', measurement_at = ?, measurement_by = ?, measurement_reason = NULL, updated_at = ? WHERE id = ?").run(num, now(), u.id, now(), d.id);
    audit(cid, who(u), 'faturamento.medicao_gerada', 'invoice_draft', d.id, { medicao: num });
    return num;
  })();
  return { ...draftDetail(cid, d.id), measurement_number: n };
}
export function decideMeasurement(cid, actor, id, approve, reason) {
  const u = emitter(actor);
  const d = editableDraft(cid, actor, id);
  if (d.measurement_status !== 'gerada') throw fail('MEDICAO', 'Gere a medição antes de registrar a decisão do cliente');
  const why = txt(reason, 300);
  if (!approve && why.length < 5) throw fail('MOTIVO', 'Informe o motivo da reprovação (pelo menos 5 letras)');
  db.prepare('UPDATE invoice_drafts SET measurement_status = ?, measurement_at = ?, measurement_by = ?, measurement_reason = ?, updated_at = ? WHERE id = ?').run(approve ? 'aprovada' : 'reprovada', now(), u.id, why || null, now(), d.id);
  audit(cid, who(u), approve ? 'faturamento.medicao_aprovada' : 'faturamento.medicao_reprovada', 'invoice_draft', d.id, { medicao: d.measurement_number, motivo: why || null });
  return draftDetail(cid, d.id);
}
export function measurementPage(cid, actor, id) {
  viewer(actor);
  const d = draftDetail(cid, id, actor);
  if (!d.measurement_number) throw notFound('Medição não gerada');
  const ent = entityById(cid, d.entity_id) || {};
  const rows = d.items.filter((i) => i.kind !== 'substitui').map((i) => `<tr><td>${esc(i.category_label)}</td><td>${esc(i.description)}</td><td class="n">${i.kind === 'cobranca' ? '' : '− '}${esc(brl(i.total_cents))}</td></tr>`).join('');
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Medição nº ${esc(d.measurement_number)}</title>
<style>body{font-family:Georgia,serif;color:#111;max-width:820px;margin:20px auto;padding:0 16px}table{width:100%;border-collapse:collapse;font-size:14px}th,td{border:1px solid #bbb;padding:6px 8px;text-align:left}.n{text-align:right;white-space:nowrap}h1{font-size:20px}p{font-size:14px}.big{font-weight:bold;font-size:16px}</style></head><body>
<h1>MEDIÇÃO / DEMONSTRATIVO Nº ${esc(d.measurement_number)}</h1>
<p>${esc(ent.razao || '')}${ent.cnpj ? ` — CNPJ ${esc(ent.cnpj)}` : ''}</p>
<p><b>Cliente:</b> ${esc(d.customer_name)} — ${esc(d.customer_doc)}${d.contract_number ? ` · <b>Contrato:</b> ${esc(d.contract_number)}` : ''}${d.contract_master_number ? ` · <b>Contrato master:</b> ${esc(d.contract_master_number)}` : ''}${d.plate ? ` · <b>Placa:</b> ${esc(d.plate)}` : ''}</p>
<table><tr><th>Categoria</th><th>Descrição</th><th class="n">Valor</th></tr>${rows}<tr><td colspan="2" class="big">Total</td><td class="n big">${esc(brl(d.total_cents))}</td></tr></table>
<p>Situação: <b>${esc({ gerada: 'aguardando aprovação do cliente', aprovada: 'aprovada', reprovada: 'reprovada' }[d.measurement_status] || '')}</b>. Documento para conferência do cliente; não é fatura nem nota fiscal.</p></body></html>`;
}

// ---------- emissão ----------
/** Emite a fatura de um rascunho (pessoa com faturamento.emitir). */
export function emitDraft(cid, actor, id, b = {}) {
  emitter(actor);
  const d = editableDraft(cid, actor, id);
  const det = draftDetail(cid, d.id);
  if (d.measurement_status === 'reprovada') throw fail('MEDICAO_REPROVADA', 'A medição foi reprovada: ajuste e gere outra medição');
  if (d.measurement_status === 'gerada') throw fail('MEDICAO_PENDENTE', 'A medição está aguardando a aprovação do cliente');
  if (det.requires_measurement && d.measurement_status !== 'aprovada') throw fail('MEDICAO_PENDENTE', 'Este cliente exige medição aprovada antes da fatura: gere a medição e registre a aprovação');
  const items = det.items.filter((i) => i.kind !== 'substitui');
  const charges = items.filter((i) => i.kind === 'cobranca');
  const minus = items.filter((i) => i.kind !== 'cobranca');
  const subs = det.items.filter((i) => i.kind === 'substitui').map((i) => ({ fin_entry_id: i.substitute_fin_entry_id, amount_cents: i.total_cents }));
  const draft = { ...d, issue_date: b.issue_date || d.issue_date, due_date: b.due_date || d.due_date };
  const payload = {
    entity_id: b.entity_id || d.entity_id, customer_doc: d.customer_doc, customer_name: d.customer_name, customer_email: d.customer_email, customer_phone: d.customer_phone,
    items: charges.map((i) => ({ description: `${i.category !== 'diversos' && !i.description.startsWith(CATEGORIES[i.category]) ? `${CATEGORIES[i.category]}: ` : ''}${i.description}`.slice(0, 300), qty: i.qty_milli / 1000, unit: (i.unit_cents / 100).toFixed(2) })),
    discount: (minus.reduce((s, i) => s + i.total_cents, 0) / 100).toFixed(2),
    issue_date: draft.issue_date || undefined, due_date: draft.due_date || undefined, competence: d.competence || undefined, plate: d.plate || undefined,
    contract_number: d.contract_number || undefined, reservation_id: d.reservation_id || undefined, notes: d.notes || undefined,
    internal_notes: [d.internal_notes, `Rascunho #${d.id} (${ORIGINS[d.origin]})${d.measurement_number ? ` · medição nº ${d.measurement_number}` : ''}`].filter(Boolean).join('\n'),
    create_fin: true,
  };
  payload[EXT_KEY] = { draft, deductions: minus.map((i) => ({ category: i.category, description: `${CATEGORIES[i.category] || i.category}: ${i.description}`.slice(0, 300), total_cents: i.total_cents, origin_type: i.origin_type, origin_id: i.origin_id })), substitutions: subs };
  if (!draftEmitHooks.length) return issueInvoice(cid, actor, payload);
  // 171: quem criou o rascunho por outra frente (ex.: Fleet master, source_ref "fm_billing:N") fecha o seu lado na mesma transação
  return db.transaction(() => { const inv = issueInvoice(cid, actor, payload); for (const h of draftEmitHooks) h(cid, actor, d, inv); return inv; })();
}
/** 171: ganchos chamados quando um rascunho é emitido/descartado: (cid, actor, draft, invoice?) — ex.: Fleet master. */
export const draftEmitHooks = [];
export const draftDiscardHooks = [];

/** Composição → rascunho (uma origem). */
export function draftFromOrigin(cid, actor, origem, id, b = {}) {
  const a = drafter(actor);
  const p = compose(cid, origem, id);
  if (actor?.type === 'user' && !plateVisible(cid, scopeOf(actor, cid), p.plate)) throw notFound('Não encontrado');
  if (p.blocking.length) throw Object.assign(fail('NAO_PODE_FATURAR', p.blocking.join(' ')), { blocking: p.blocking });
  return createGroupDraft(cid, actor, a, origem, [p], b);
}
function createGroupDraft(cid, actor, a, origem, parts, b) {
  const first = parts[0];
  const co = companyParams(cid);
  const cp = customerParams(cid, first.customer_doc);
  const docType = DOC_TYPES[b.doc_type] ? b.doc_type : first.docTypeKey ? co[first.docTypeKey] : 'fatura';
  const items = parts.flatMap((p) => p.items);
  const substitutions = parts.flatMap((p) => p.substitutions || []);
  const origins = parts.flatMap((p) => p.origins);
  const invType = b.tipo_fatura || (origem === 'multa' ? cp?.invoice_type_fine : origem === 'cobranca' ? cp?.invoice_type_misc : cp?.invoice_type) || null;
  const draft = createDraft(cid, actor, {
    entity_id: b.entity_id, customer_doc: first.customer_doc, customer_name: first.customer_name, items, doc_type: docType, meio: first.meio || (cp?.generate_measurement ? 'medicao' : 'normal'),
    tipo_fatura: invType, issue_date: b.issue_date, due_date: b.due_date || (parts.length === 1 ? first.due_date : null) || null,
    parcelas: b.parcelas, intervalo_dias: b.intervalo_dias, regra_fim_semana: b.regra_fim_semana, forma_pagamento: b.forma_pagamento,
    plate: parts.length === 1 ? first.plate : null, contract_number: parts.length === 1 ? first.contract_number || null : null, reservation_id: parts.length === 1 ? first.reservation_id || null : null,
    contract_master_number: b.contract_master_number, notes: b.notes, internal_notes: b.internal_notes, origin: parts.length > 1 ? 'lote' : origem, use_credit: b.use_credit,
  }, { rac: origem === 'rac', origins, substitutions });
  // multa: conta a pagar ao órgão em rascunho, se a empresa marcou "gerar pagamento"
  if (origem === 'multa' && co.fine_generate_payable) {
    for (const o of origins) if (!db.prepare("SELECT 1 FROM fine_payable_drafts WHERE company_id = ? AND fine_id = ? AND status <> 'descartada'").get(cid, o.id)) {
      try { createFinePayable(cid, actor?.type === 'user' ? actor : { type: 'system', id: a.id }, o.id, {}); } catch { /* sem valor: fica para a pessoa lançar */ }
    }
  }
  return draft;
}

/** Faturamento em lote (Confirmar Faturamento): um rascunho por item ou agrupado por cliente; opcionalmente emite. */
export function billBatch(cid, actor, b = {}) {
  const a = drafter(actor);
  const origem = ['rac', 'multa', 'os', 'cobranca'].includes(b.origem) ? b.origem : null;
  if (!origem) throw fail('ORIGEM', 'Escolha a origem (rac, multa, os, cobranca)');
  const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) throw fail('SELECAO', 'Selecione ao menos um registro');
  if (ids.length > 200) throw fail('SELECAO', 'No máximo 200 registros por lote');
  if (truthy(b.emitir) && a.type !== 'user') throw new PermissionError('Rotina automática só cria rascunho: a emissão é de uma pessoa.');
  const errors = [], parts = [];
  for (const id of ids) {
    try {
      const p = compose(cid, origem, id);
      if (actor?.type === 'user' && !plateVisible(cid, scopeOf(actor, cid), p.plate)) throw notFound('Não encontrado');
      if (p.blocking.length) throw fail('NAO_PODE_FATURAR', p.blocking.join(' '));
      parts.push(p);
    } catch (err) { errors.push({ id, error: err.message }); }
  }
  const groups = new Map();
  for (const p of parts) {
    const key = truthy(b.agrupar) ? p.customer_doc : `${p.origins[0].type}:${p.origins[0].id}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  const drafts = [], emitted = [];
  for (const g of groups.values()) {
    try {
      const d = createGroupDraft(cid, actor, a, origem, g, b);
      drafts.push({ id: d.id, customer_name: d.customer_name, total_cents: d.total_cents, items: g.length });
      if (truthy(b.emitir)) {
        try { const x = emitDraft(cid, actor, d.id, b); emitted.push({ draft_id: d.id, invoice_id: x.id, number: x.number, total_cents: x.total_cents }); } catch (err) { errors.push({ draft_id: d.id, error: err.message }); }
      }
    } catch (err) { errors.push({ ids: g.map((p) => p.origins[0].id), error: err.message }); }
  }
  audit(cid, a, 'faturamento.lote', 'invoice_draft', drafts[0]?.id ?? 0, { origem, selecionados: ids.length, rascunhos: drafts.length, emitidas: emitted.length, erros: errors.length, agrupado: truthy(b.agrupar) });
  return { drafts, emitted, errors };
}

// ---------- fatura: consolidação, fiscal, exportação ----------
function invoiceOf(cid, actor, id) {
  const x = db.prepare('SELECT * FROM invoices WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!x) throw notFound('Fatura não encontrada');
  const sc = scopeOf(actor, cid);
  if (sc) { const unit = x.unit_id ?? (x.plate ? unitOfPlate(cid, x.plate) : null); if (!unitInScope(sc, unit)) throw notFound('Fatura não encontrada'); }
  return x;
}
function ensureExt(cid, invoiceId) { db.prepare('INSERT OR IGNORE INTO invoice_ext (invoice_id, company_id, created_at) VALUES (?, ?, ?)').run(invoiceId, cid, now()); }
export function consolidate(cid, actor, id, on = true) {
  const u = emitter(actor);
  const x = invoiceOf(cid, actor, id);
  if (on && x.status !== 'paga') throw fail('NAO_RECEBIDA', 'Só fatura recebida (paga) é consolidada');
  ensureExt(cid, x.id);
  const xe = db.prepare('SELECT consolidated_at FROM invoice_ext WHERE invoice_id = ?').get(x.id);
  if (on && xe.consolidated_at) throw fail('JA_CONSOLIDADA', 'Fatura já consolidada');
  if (!on && !xe.consolidated_at) throw fail('NAO_CONSOLIDADA', 'Fatura não está consolidada');
  db.prepare('UPDATE invoice_ext SET consolidated_at = ?, consolidated_by = ? WHERE invoice_id = ?').run(on ? now() : null, on ? u.id : null, x.id);
  audit(cid, who(u), on ? 'faturamento.fatura_consolidada' : 'faturamento.fatura_desconsolidada', 'invoice', x.id, { numero: x.number });
  return { ok: true, consolidated: on };
}
export function saveInvoiceFiscal(cid, actor, id, b = {}) {
  const u = emitter(actor);
  const x = invoiceOf(cid, actor, id);
  if (x.status === 'cancelada') throw fail('CANCELADA', 'Fatura cancelada');
  const f = cleanFiscal(b);
  saveFiscal(cid, x.id, f, u.id);
  audit(cid, who(u), 'faturamento.fiscal_preparado', 'invoice', x.id, { numero: x.number, identificar_nfse: f.identify_nfse });
  return db.prepare('SELECT * FROM invoice_fiscal WHERE invoice_id = ?').get(x.id);
}
export function exportCsv(cid, actor, q = {}) {
  const list = listInvoices(cid, actor, q, { limite: 0 }); // 215 (P-212c): a planilha leva TODAS as faturas do filtro (antes parava em 500, sem avisar)
  const csvCell = (v) => { const s = String(v ?? ''); const safe = /^[=+\-@]/.test(s) ? `'${s}` : s; return /[;"\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe; };
  const head = ['Número', 'Tipo', 'CNPJ emissor', 'Cliente', 'CPF/CNPJ', 'Emissão', 'Vencimento', 'Situação', 'Total', 'Recebido', 'Saldo', 'Contrato', 'Placa'];
  const qTipo = db.prepare('SELECT doc_type FROM invoice_ext WHERE invoice_id = ?').pluck(); // 225 (P-219e): preparada uma vez (antes: uma por fatura da planilha — 19.841 preparos)
  const lines = list.map((x) => {
    const t = qTipo.get(x.id) || 'fatura';
    return [x.number, DOC_TYPES[t], x.entity_cnpj, x.customer_name, x.customer_doc, brDate(x.issue_date), brDate(x.due_date), x.status_label /* 200 (P-199c): datas em dd/mm/aaaa na planilha, como na tela */, (x.total_cents / 100).toFixed(2).replace('.', ','),
      (x.received_cents / 100).toFixed(2).replace('.', ','), (x.balance_cents / 100).toFixed(2).replace('.', ','), x.contract_number, x.plate].map(csvCell).join(';');
  });
  return `\ufeff${head.join(';')}\n${lines.join('\n')}\n`;
}

export function completoMeta(cid, actor) {
  viewer(actor);
  return {
    doc_types: DOC_TYPES, meios: MEIOS, weekend_rules: WEEKEND_RULES, origins: ORIGINS, charge_kinds: CHARGE_KINDS, categories: CATEGORIES, discount_categories: DISCOUNT_CATEGORIES,
    fee_modes: FEE_MODES, client_approvals: CLIENT_APPROVAL, methods: METHODS, company: companyParams(cid), is_admin: isAdminUser(actor),
    can_emit: can(actor, 'faturamento.emitir'), can_params: can(actor, 'faturamento.parametros'), can_fin: can(actor, 'financeiro.editar'),
    nfse: { status: 'nao_disponivel', motivo: 'A emissão da NFS-e depende do certificado digital e do acesso à prefeitura, ainda não disponíveis. Os campos fiscais já ficam guardados na fatura.' },
  };
}

// ---------- rotas (montadas em /api/faturamento, ao lado das do src/faturamento.js) ----------
export function faturamentoCompletoRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Faturamento completo:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null, ...(err.blocking ? { blocking: err.blocking } : {}) });
    }
  };
  const B = (req) => req.body || {};
  r.get('/completo/meta', auth, wrap((req) => completoMeta(cid(req), actor(req))));
  r.get('/a-faturar', auth, wrap((req) => pendingToBill(cid(req), actor(req), req.query || {})));
  r.get('/composicao/:origem/:id', auth, wrap((req) => {
    viewer(actor(req));
    const p = compose(cid(req), req.params.origem, req.params.id);
    if (!plateVisible(cid(req), scopeOf(actor(req), cid(req)), p.plate)) throw notFound('Não encontrado');
    return p;
  }));
  r.post('/lote', auth, wrap((req) => billBatch(cid(req), actor(req), B(req))));
  r.get('/rascunhos', auth, wrap((req) => comLista(listDrafts(cid(req), actor(req), req.query || {}))));
  r.post('/rascunhos', auth, wrap((req) => { const b = { ...B(req) }; if (b.meio === 'rac_final') delete b.meio; delete b.source_ref; /* 180: source_ref é só de código (liga a outra frente) */ return createDraft(cid(req), actor(req), b); }));
  r.post('/rascunhos/origem/:origem/:id', auth, wrap((req) => draftFromOrigin(cid(req), actor(req), req.params.origem, req.params.id, B(req))));
  r.get('/rascunhos/:id', auth, wrap((req) => { viewer(actor(req)); return draftDetail(cid(req), req.params.id, actor(req)); }));
  r.put('/rascunhos/:id', auth, wrap((req) => updateDraft(cid(req), actor(req), req.params.id, B(req))));
  r.post('/rascunhos/:id/desconto', auth, wrap((req) => addDraftDiscount(cid(req), actor(req), req.params.id, B(req))));
  r.post('/rascunhos/:id/itens/:itemId/remover', auth, wrap((req) => removeDraftItem(cid(req), actor(req), req.params.id, req.params.itemId)));
  r.post('/rascunhos/:id/descartar', auth, wrap((req) => discardDraft(cid(req), actor(req), req.params.id, B(req).reason)));
  r.post('/rascunhos/:id/emitir', auth, wrap((req) => emitDraft(cid(req), actor(req), req.params.id, B(req))));
  r.post('/rascunhos/:id/medicao', auth, wrap((req) => generateMeasurement(cid(req), actor(req), req.params.id)));
  r.post('/rascunhos/:id/medicao/aprovar', auth, wrap((req) => decideMeasurement(cid(req), actor(req), req.params.id, true, B(req).reason)));
  r.post('/rascunhos/:id/medicao/reprovar', auth, wrap((req) => decideMeasurement(cid(req), actor(req), req.params.id, false, B(req).reason)));
  r.get('/rascunhos/:id/medicao/imprimir', auth, (req, res) => {
    try { res.setHeader('Cache-Control', 'private, no-store'); res.type('html').send(measurementPage(cid(req), actor(req), req.params.id)); } catch (err) { res.status(err.status || 404).type('text').send(err.message); }
  });
  r.get('/parametros/empresa', auth, wrap((req) => { viewer(actor(req)); return companyParams(cid(req)); }));
  r.put('/parametros/empresa', auth, wrap((req) => saveCompanyParams(cid(req), actor(req), B(req))));
  r.get('/parametros/clientes', auth, wrap((req) => comLista(listCustomerParams(cid(req), actor(req)))));
  r.get('/parametros/clientes/:doc', auth, wrap((req) => { viewer(actor(req)); return customerParams(cid(req), req.params.doc) || {}; }));
  r.put('/parametros/clientes', auth, wrap((req) => saveCustomerParams(cid(req), actor(req), B(req))));
  r.get('/feriados', auth, wrap((req) => ({ list: listHolidays(cid(req), actor(req)) })));
  r.post('/feriados', auth, wrap((req) => ({ list: addHoliday(cid(req), actor(req), B(req)) })));
  r.post('/feriados/:id/arquivar', auth, wrap((req) => ({ list: archiveHoliday(cid(req), actor(req), req.params.id) })));
  r.get('/inadimplentes', auth, wrap((req) => listDelinquentsInfo(cid(req), actor(req)))); // 215: { list, total, limite, cortada }
  r.get('/inadimplencia/:doc', auth, wrap((req) => { viewer(actor(req)); return customerBlock(cid(req), req.params.doc); }));
  r.post('/inadimplencia/desbloquear', auth, wrap((req) => releaseCustomer(cid(req), actor(req), B(req))));
  r.post('/inadimplencia/desbloqueios/:id/revogar', auth, wrap((req) => revokeRelease(cid(req), actor(req), req.params.id)));
  r.get('/dia-util', auth, wrap((req) => businessDayInfo(cid(req), actor(req), req.query || {})));
  r.get('/os-a-preparar', auth, wrap((req) => comLista(listOsToPrepare(cid(req), actor(req)))));
  r.get('/os/:id/faturamento', auth, wrap((req) => osBilling(cid(req), actor(req), req.params.id)));
  r.put('/os/:id/faturamento', auth, wrap((req) => saveOsBilling(cid(req), actor(req), req.params.id, B(req))));
  r.post('/os/:id/liberar', auth, wrap((req) => releaseOs(cid(req), actor(req), req.params.id, B(req))));
  r.post('/os/:id/desfazer-liberacao', auth, wrap((req) => unreleaseOs(cid(req), actor(req), req.params.id, B(req).reason)));
  r.get('/multas/:id/faturamento', auth, wrap((req) => {
    viewer(actor(req));
    const p = fineComposition(cid(req), req.params.id);
    if (!plateVisible(cid(req), scopeOf(actor(req), cid(req)), p.plate)) throw notFound('Multa não encontrada');
    return p;
  }));
  r.put('/multas/:id/faturamento', auth, wrap((req) => saveFineBilling(cid(req), actor(req), req.params.id, B(req))));
  r.post('/multas/:id/conta-pagar', auth, wrap((req) => createFinePayable(cid(req), actor(req), req.params.id, B(req))));
  r.get('/multas-sem-conta-pagar', auth, wrap((req) => listFinesWithoutPayable(cid(req), actor(req), req.query || {}))); // 214 (P-211a)
  r.get('/contas-pagar-multas', auth, wrap((req) => comLista(listFinePayables(cid(req), actor(req), req.query || {}))));
  r.post('/contas-pagar-multas/:id/confirmar', auth, wrap((req) => confirmFinePayable(cid(req), actor(req), req.params.id, B(req))));
  r.post('/contas-pagar-multas/:id/descartar', auth, wrap((req) => discardFinePayable(cid(req), actor(req), req.params.id, B(req).reason)));
  r.get('/cobrancas-avulsas', auth, wrap((req) => comLista(listCharges(cid(req), actor(req), req.query || {}))));
  r.post('/cobrancas-avulsas', auth, wrap((req) => createCharge(cid(req), actor(req), B(req))));
  r.post('/cobrancas-avulsas/:id/cancelar', auth, wrap((req) => cancelCharge(cid(req), actor(req), req.params.id, B(req).reason)));
  r.post('/faturas/:id/consolidar', auth, wrap((req) => consolidate(cid(req), actor(req), req.params.id, true)));
  r.post('/faturas/:id/desconsolidar', auth, wrap((req) => consolidate(cid(req), actor(req), req.params.id, false)));
  r.put('/faturas/:id/fiscal', auth, wrap((req) => saveInvoiceFiscal(cid(req), actor(req), req.params.id, B(req))));
  r.get('/exportar.csv', auth, (req, res) => {
    try {
      const csv = exportCsv(cid(req), actor(req), req.query || {});
      audit(cid(req), { type: 'user', id: req.user.id }, 'faturamento.exportado', 'invoice', 0, { filtros: Object.keys(req.query || {}) });
      res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="faturas.csv"', 'Cache-Control': 'private, no-store' }).send(csv);
    } catch (err) { res.status(err.status || 400).json({ error: err.message, code: err.code || null }); }
  });
  return r;
}
