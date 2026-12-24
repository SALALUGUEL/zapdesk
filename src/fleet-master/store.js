// ---------------------------------------------------------------------------
// Contrato Master Fleet / CaaS (frente 167, migração 167_fleet_master). Documentação: docs/FLEET-MASTER.md
// Paridade com os manuais LOCAVIA 01 (Encerramento Fleet), 13 (Faturar Contrato Master), 19 (Terceirização de
// Frota) e 24 (Tarifa CaaS):
//  - CONTRATO MASTER (contrato-mãe): cliente, empresa (CNPJ), vigência, renovação, rescisão/reajuste (informativos),
//    vendedor, parâmetros e dados de faturamento, pessoas e papéis (avalista, fiador, responsável financeiro,
//    condutor), grupo de faturamento (faturar em nome de outro CNPJ), itens por modelo com placas, serviços adicionais
//    (inclusive "flexível": N parcelas ao longo dos ciclos), operações (utilização, lavagem, avarias), impostos
//    (informativos), formas de pagamento/garantia, observações/cancelamento, histórico e anexos.
//  - CONTRATINHOS (fm_contracts): um por placa e por ciclo. Gerar contratos → Movimentar → Calcular → Fechar →
//    Faturar (RASCUNHO) → aprovação HUMANA (emite pela fatura do Faturamento, src/faturamento.js, ou pelo
//    recibo/nota de débito próprios) → o ciclo seguinte abre sozinho ("Faturado" + novo "Aberto").
//  - Fatura antecipada (sem renovar), nota de débito, MEDIÇÃO para cliente privado (gerar, PDF com a marca SAL,
//    aprovar/reprovar, enviar por e-mail), substituição de veículo, encerramento do contratinho (devolução, km,
//    combustível, diária de preparação, avarias com taxa) e situações do master (Em vigência, Encerrado, Liquidado
//    com/sem opção de compra…).
//  - TARIFAS CaaS por modelo e prazo em meses, com exportar/importar planilha (CSV).
// Regras comerciais NÃO são inventadas: taxas, descontos e percentuais são campos do contrato ou da configuração da
// empresa, com padrão desligado/zero ("definido pelo dono", sal/PENDENCIAS.md P-167a..). Impostos são só registro
// (retenção calculada depende do contador, P-40). Boleto (P-05), NFS-e (P-11), assinatura digital (P-07) e portal
// de assinatura CarSubs não são simulados: ficam como campo/pendência.
// Permissões (todas só de pessoas — HUMAN_ONLY; o Lion nunca faz nada aqui): fleet.ver, fleet.editar,
// fleet.encerrar, fleet.faturar (calcular/fechar/rascunho/medição), fleet.aprovar (emitir a fatura do rascunho,
// aprovar/reprovar medição, configuração). Emitir FATURA exige também faturamento.emitir (regra do Faturamento).
// Escopo de unidade: o master pode ter unidade; funcionário restrito só vê os masters das suas unidades (fora = 404).
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from '../db.js';
import { comTeto, levarTeto } from '../core/lista-teto.js'; // 219 (P-215a): listas com teto informam o total
import { contemSemAcento } from '../core/sem-acento.js'; // 220 (P-219d): procura sem acento (função crm_norm)
import { migration } from '../core/migrate.js';
import { audit, companySetting, setCompanySetting } from '../core/tenancy.js';
import { can, requirePerm, PermissionError, nomeDaPermissao } from '../core/permissions.js';
import { ValidationError, NotFoundError, isEmail, digits, isCpf, isCnpj } from '../core/validate.js';
import { fmtTel } from '../core/formato-tela.js'; // 202 (P-201c): telefone com máscara no impresso
import { scopeOf, unitInScope, unitClause, recordUnitFor, vehicleIdByPlate } from '../core/escopo.js';
import { encrypt, decrypt, sniffMime } from '../crm/documents.js';
import { ehMarcaSal, marcaDoc, marcaDocOuLogo, marcaPdf } from '../core/marca.js';
import { botaoImprimir } from '../core/csp.js';
import * as C from './calc.js';
import { separadorCsv } from '../core/csv-separador.js'; // 214 (P-209e): separador pelo arquivo, não só pela primeira linha
import { carteiraDe, clientePorDoc, recusarOutraCarteira } from '../crm/carteira-197.js'; // 199 (P-197c): restrição por carteira no vínculo de cliente pelo CPF/CNPJ
import { createDraft as createDraft168, draftEmitHooks, draftDiscardHooks } from '../faturamento-completo.js'; // 171: rascunho pelo Faturamento
import { invoiceCancelHooks } from '../faturamento.js'; // 182: fatura do master cancelada reabre o ciclo
import { situacaoInadimplencia, motivoTexto } from '../core/inadimplencia.js'; // 171: conceito único de inadimplente (168 + 169)
import { assertDesconto, baseDescontoBp, setBaseDescontoBp } from '../desconto-alcada.js'; // 171: tipo comum de alçada de desconto
import { travarAvariaNoContratinho } from '../frota/avaria-trava-191.js'; // 191 (P-184d): a mesma avaria não é cobrada pela vistoria e pelo encerramento

migration('167_fleet_master', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS fm_masters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    number INTEGER NOT NULL,                       -- Nº Contrato Master (por empresa; aceita continuar o LOCAVIA)
    kind TEXT NOT NULL DEFAULT 'fleet',            -- fleet | caas
    entity_id INTEGER,                             -- empresa do grupo (CNPJ) que contrata/fatura
    unit_id INTEGER,
    status TEXT NOT NULL DEFAULT 'aberto',
    description TEXT NOT NULL, category TEXT, proposal_ref TEXT,
    start_date TEXT, term_value INTEGER, term_unit TEXT, end_date TEXT,
    validity_basis TEXT,                           -- entrega | assinatura
    segment_business TEXT, segment_product TEXT,
    customer_id INTEGER, customer_name TEXT NOT NULL, customer_doc TEXT NOT NULL, customer_phone TEXT, customer_email TEXT,
    termination_fine TEXT, return_allowed TEXT,    -- Rescisão (informativo)
    renewal_type TEXT NOT NULL DEFAULT 'mes_cheio', renewal_days INTEGER,
    seller_user_id INTEGER, seller_name TEXT,
    adjust_index TEXT, adjust_period TEXT, last_adjust_date TEXT,   -- Reajuste (informativo)
    gen_measurement INTEGER NOT NULL DEFAULT 0, charge_fuel INTEGER NOT NULL DEFAULT 0, charge_km_excess INTEGER NOT NULL DEFAULT 0,
    accumulate_km INTEGER NOT NULL DEFAULT 0, km_on_close INTEGER NOT NULL DEFAULT 0, charge_daily_diff INTEGER NOT NULL DEFAULT 0,
    advance_billing INTEGER NOT NULL DEFAULT 0, charge_daily_on_pickup INTEGER NOT NULL DEFAULT 0, auto_billing INTEGER NOT NULL DEFAULT 0,
    implement_plates INTEGER NOT NULL DEFAULT 0, discount_pct_e2 INTEGER NOT NULL DEFAULT 0,
    measurement_lead_days INTEGER, billing_day INTEGER, prorata_base TEXT NOT NULL DEFAULT '30',
    invoice_type TEXT NOT NULL DEFAULT 'fatura', expense_invoice TEXT NOT NULL DEFAULT 'junto',
    misc_invoice_type TEXT NOT NULL DEFAULT 'fatura', fuel_invoice_type TEXT NOT NULL DEFAULT 'fatura',
    invoice_per_vehicle INTEGER NOT NULL DEFAULT 0, detail_periods INTEGER NOT NULL DEFAULT 1,
    fixed_due INTEGER NOT NULL DEFAULT 0, fixed_due_day INTEGER, due_days INTEGER, first_due_date TEXT, invoice_notes TEXT,
    usage TEXT, wash_freq TEXT, wash_simple_qty INTEGER, wash_full_qty INTEGER,
    damage_auth_days INTEGER, damage_fee_kind TEXT NOT NULL DEFAULT 'padrao', damage_fee_value INTEGER NOT NULL DEFAULT 0,
    notes TEXT, cancel_notes TEXT,
    purchase_option_cents INTEGER, status_note TEXT, status_at INTEGER, status_by INTEGER,
    deleted_at INTEGER, deleted_by INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ux_fm_masters_number ON fm_masters(company_id, number);
  CREATE INDEX IF NOT EXISTS idx_fm_masters_company ON fm_masters(company_id, status);
  CREATE TABLE IF NOT EXISTS fm_people (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, master_id INTEGER NOT NULL,
    registered INTEGER NOT NULL DEFAULT 1, customer_id INTEGER, name TEXT NOT NULL, doc TEXT, phone TEXT, email TEXT, role TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS fm_billing_group (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, master_id INTEGER NOT NULL,
    customer_id INTEGER, name TEXT NOT NULL, doc TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS fm_taxes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, master_id INTEGER NOT NULL,
    tax TEXT NOT NULL, pct_e2 INTEGER NOT NULL, withhold INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS fm_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, master_id INTEGER NOT NULL,
    method TEXT NOT NULL, card_admin TEXT, card_last4 TEXT, card_valid TEXT, preauth_code TEXT,
    installments INTEGER NOT NULL DEFAULT 1, interval_days INTEGER NOT NULL DEFAULT 0, confirm_code TEXT, amount_cents INTEGER,
    kind TEXT NOT NULL DEFAULT 'pagamento', weekend_rule TEXT NOT NULL DEFAULT 'manter', principal INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS fm_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, master_id INTEGER NOT NULL,
    tariff_id INTEGER, model_id INTEGER, model_name TEXT NOT NULL, color TEXT, tone TEXT, plate_final TEXT, plate_color TEXT,
    total_period INTEGER, qty INTEGER NOT NULL DEFAULT 1, period_cents INTEGER NOT NULL DEFAULT 0,
    has_entry INTEGER NOT NULL DEFAULT 0, entry_cents INTEGER, net_period_cents INTEGER,
    km_cents INTEGER NOT NULL DEFAULT 0, franchise_km INTEGER NOT NULL DEFAULT 0, extra_hour_cents INTEGER NOT NULL DEFAULT 0,
    pickup_location TEXT, repair_location TEXT, notes TEXT, equipment TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS fm_item_services (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, item_id INTEGER NOT NULL,
    description TEXT NOT NULL, unit_cents INTEGER NOT NULL DEFAULT 0, qty INTEGER NOT NULL DEFAULT 1, pct_e2 INTEGER NOT NULL DEFAULT 0,
    per_daily INTEGER NOT NULL DEFAULT 0, included INTEGER NOT NULL DEFAULT 0, flexible INTEGER NOT NULL DEFAULT 0, times_total INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS fm_item_vehicles (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, item_id INTEGER NOT NULL,
    plate TEXT NOT NULL, vehicle_id INTEGER, driver_name TEXT, driver_doc TEXT,
    delivered_at TEXT, available_at TEXT, end_at TEXT, billing_day INTEGER, validity TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS fm_contracts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, master_id INTEGER NOT NULL, item_id INTEGER, item_vehicle_id INTEGER,
    seq INTEGER NOT NULL,                          -- Nº do contratinho dentro do master
    vehicle_id INTEGER, plate TEXT NOT NULL, model_name TEXT,
    start_at TEXT NOT NULL, end_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'aberto',          -- aberto | fechado (encerrado) | faturado | cancelado
    period_cents INTEGER NOT NULL DEFAULT 0, km_cents INTEGER NOT NULL DEFAULT 0, franchise_km INTEGER NOT NULL DEFAULT 0,
    extra_hour_cents INTEGER NOT NULL DEFAULT 0, discount_cents INTEGER NOT NULL DEFAULT 0, discount_pct_e2 INTEGER NOT NULL DEFAULT 0,
    driver_name TEXT, driver_doc TEXT, available_at TEXT, delivered_at TEXT,
    moved_out_at TEXT, start_km INTEGER, fuel_out TEXT, fleet_use_id INTEGER,
    returned_at TEXT, return_km INTEGER, return_fuel TEXT,
    km_carry_in INTEGER NOT NULL DEFAULT 0, km_carry_out INTEGER, end_km INTEGER,
    fuel_price_cents INTEGER,
    advance_cents INTEGER NOT NULL DEFAULT 0, advance_used_cents INTEGER NOT NULL DEFAULT 0,
    calc_json TEXT, calc_total_cents INTEGER, calc_at INTEGER, calc_by INTEGER,
    cycle_closed_at INTEGER, cycle_closed_by INTEGER,
    close_json TEXT, close_reason TEXT, closed_at INTEGER, closed_by INTEGER,
    billing_id INTEGER, invoiced_at INTEGER,
    renewed_from_id INTEGER, renewed_to_id INTEGER, no_renew_reason TEXT,
    cancel_reason TEXT, cancelled_at INTEGER, cancelled_by INTEGER,
    notes TEXT, created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ux_fm_contracts_seq ON fm_contracts(master_id, seq);
  CREATE INDEX IF NOT EXISTS idx_fm_contracts_company ON fm_contracts(company_id, status, end_at);
  CREATE TABLE IF NOT EXISTS fm_substitutions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, contract_id INTEGER NOT NULL,
    old_plate TEXT NOT NULL, old_vehicle_id INTEGER, old_km INTEGER, new_plate TEXT NOT NULL, new_vehicle_id INTEGER, new_km INTEGER,
    at TEXT NOT NULL, reason TEXT NOT NULL, created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS fm_billings (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, master_id INTEGER NOT NULL,
    number INTEGER NOT NULL,                        -- nº do rascunho/lote (por empresa)
    kind TEXT NOT NULL,                             -- renovacao | antecipada | pos_devolucao
    doc_type TEXT NOT NULL,                         -- fatura | recibo | nota_debito
    group_kind TEXT NOT NULL DEFAULT 'locacao',     -- locacao | despesa | combustivel
    status TEXT NOT NULL DEFAULT 'rascunho',        -- rascunho | emitida | descartada
    entity_id INTEGER, customer_name TEXT NOT NULL, customer_doc TEXT NOT NULL, customer_email TEXT, customer_phone TEXT,
    plate TEXT, issue_date TEXT NOT NULL, due_date TEXT NOT NULL, payment_method TEXT, installments INTEGER NOT NULL DEFAULT 1, interval_days INTEGER NOT NULL DEFAULT 0,
    gen_boleto INTEGER NOT NULL DEFAULT 0, nfse INTEGER NOT NULL DEFAULT 0,
    lines_json TEXT NOT NULL, subtotal_cents INTEGER NOT NULL, discount_cents INTEGER NOT NULL DEFAULT 0, total_cents INTEGER NOT NULL,
    notes TEXT, internal_notes TEXT,
    invoice_id INTEGER, doc_number INTEGER, doc_html TEXT, fin_entry_id INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL,
    approved_by INTEGER, approved_at INTEGER, discarded_by INTEGER, discarded_at INTEGER, discard_reason TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_fm_billings_company ON fm_billings(company_id, status);
  CREATE TABLE IF NOT EXISTS fm_billing_contracts (
    billing_id INTEGER NOT NULL, contract_id INTEGER NOT NULL, cents INTEGER NOT NULL, PRIMARY KEY (billing_id, contract_id)
  );
  CREATE TABLE IF NOT EXISTS fm_doc_numbers (
    company_id INTEGER NOT NULL, entity_id INTEGER NOT NULL, kind TEXT NOT NULL, next INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (company_id, entity_id, kind)
  );
  CREATE TABLE IF NOT EXISTS fm_measurements (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, master_id INTEGER NOT NULL, number INTEGER NOT NULL,
    period_from TEXT, period_to TEXT, status TEXT NOT NULL DEFAULT 'gerada',   -- gerada | aprovada | reprovada
    lines_json TEXT NOT NULL, total_cents INTEGER NOT NULL,
    decided_by INTEGER, decided_at INTEGER, decision_note TEXT, sent_at INTEGER, sent_to TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS fm_measurement_contracts (
    measurement_id INTEGER NOT NULL, contract_id INTEGER NOT NULL, calc_total_cents INTEGER NOT NULL, PRIMARY KEY (measurement_id, contract_id)
  );
  CREATE TABLE IF NOT EXISTS fm_tariffs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL,
    model_id INTEGER, model_name TEXT NOT NULL, term_months INTEGER NOT NULL,
    description TEXT NOT NULL, period_description TEXT NOT NULL, caas_description TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
    charge_type TEXT NOT NULL DEFAULT 'periodo', period_cents INTEGER NOT NULL DEFAULT 0, discount_pct_e2 INTEGER NOT NULL DEFAULT 0,
    extra_hour_cents INTEGER NOT NULL DEFAULT 0, franchise_km INTEGER NOT NULL DEFAULT 0, km_cents INTEGER NOT NULL DEFAULT 0,
    free_km INTEGER NOT NULL DEFAULT 0, portal_carsubs INTEGER NOT NULL DEFAULT 0, specific INTEGER NOT NULL DEFAULT 0, period_days INTEGER,
    colors TEXT, equipment TEXT, entity_ids TEXT, adicionais TEXT,
    deleted_at INTEGER, created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fm_tariffs_company ON fm_tariffs(company_id, active);
  CREATE TABLE IF NOT EXISTS fm_attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, master_id INTEGER NOT NULL,
    file TEXT NOT NULL, file_name TEXT NOT NULL, mime TEXT, size INTEGER, created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS fm_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, master_id INTEGER NOT NULL, contract_id INTEGER,
    action TEXT NOT NULL, detail TEXT, user_id INTEGER, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fm_history ON fm_history(master_id, at);`);
});

// Desbloqueio de cliente inadimplente (decisão do dono, 21/12/2026): só o ADMINISTRADOR libera, com motivo e prazo.
migration('167_b_fleet_desbloqueio', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS fm_unblocks (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, customer_doc TEXT NOT NULL,
    reason TEXT NOT NULL, until TEXT, overdue_cents INTEGER, created_by INTEGER, created_at INTEGER NOT NULL,
    revoked_at INTEGER, revoked_by INTEGER, revoke_reason TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_fm_unblocks ON fm_unblocks(company_id, customer_doc);`);
});

// ------------------------------------------------------------------ constantes e campos (espelham os prints)
export const MASTER_STATUS = {
  aberto: 'Aberto', em_assinatura: 'Em assinatura', em_vigencia: 'Em vigência', vencido: 'Vencido', encerrado: 'Encerrado',
  liquidado_com_compra: 'Liquidado com opção de compra', liquidado_sem_compra: 'Liquidado sem opção de compra', cancelado: 'Cancelado',
};
const TERMINAL = new Set(['encerrado', 'liquidado_com_compra', 'liquidado_sem_compra', 'cancelado']);
export const CONTRACT_STATUS = { aberto: 'Aberto', fechado: 'Fechado (encerrado, a faturar)', faturado: 'Faturado', cancelado: 'Cancelado' };
export const BILLING_KIND = { renovacao: 'Renovação do período', antecipada: 'Fatura antecipada', pos_devolucao: 'Pós-devolução (encerrado)' };
export const DOC_TYPES = { fatura: 'Fatura', recibo: 'Recibo', nota_debito: 'Nota de débito' };
export const MEAS_STATUS = { gerada: 'Gerada (aguardando aprovação)', aprovada: 'Aprovada', reprovada: 'Reprovada' };
const ROLES = { avalista: 'Avalista', fiador: 'Fiador', responsavel_financeiro: 'Responsável financeiro', condutor_1: '1º condutor', condutor: 'Condutor', outro: 'Outro' };
const PAY_METHODS = { pix: 'Pix', a_vista: 'À vista', boleto: 'Boleto', cartao_credito: 'Cartão de crédito', cartao_debito: 'Cartão de débito', dinheiro: 'Dinheiro', transferencia: 'Transferência', deposito: 'Depósito', outro: 'Outro' };
const FUEL_LEVELS = { vazio: 'Vazio', '1/8': '1/8', '1/4': '1/4', '3/8': '3/8', '1/2': '1/2', '5/8': '5/8', '3/4': '3/4', '7/8': '7/8', cheio: 'Cheio' };

const F = (col, label, type, extra = {}) => ({ col, label, type, ...extra });
const YN = 'bool';
/** Seções do master (abas do LOCAVIA). type: text|long|int|money|pct|bool|date|enum|entity|unit|doc|email|phone */
export const MASTER_SECTIONS = [
  { id: 'principal', label: 'Principal', fields: [
    F('number', 'Nº Contrato Master', 'int', { hint: 'Vazio = o próximo. Para continuar a numeração do LOCAVIA, informe o número dele.', createOnly: true }),
    F('entity_id', 'Empresa (CNPJ)', 'entity', { required: true }),
    F('kind', 'Tipo', 'enum', { options: { fleet: 'Terceirização de frota (Fleet)', caas: 'Carro por assinatura (CaaS)' }, def: 'fleet' }),
    F('description', 'Descrição', 'text', { required: true, max: 160, hint: 'Vazio = nome do cliente' }),
    F('category', 'Categoria', 'text', { max: 80 }), F('proposal_ref', 'Proposta', 'text', { max: 60 }),
    F('start_date', 'Data início contrato', 'date'), F('term_value', 'Período atual contrato', 'int'),
    F('term_unit', 'Unidade do período', 'enum', { options: { meses: 'meses', dias: 'dias' }, def: 'meses' }),
    F('end_date', 'Data término contrato', 'date', { hint: 'Vazio = calculado pelo início + período' }),
    F('validity_basis', 'Tipo vigência contrato', 'enum', { options: { entrega: 'A partir da data de entrega do veículo', assinatura: 'A partir da data de assinatura do contrato' } }),
    F('segment_business', 'Segmentação de negócio', 'text', { max: 80 }), F('segment_product', 'Segmentação de produto', 'text', { max: 80 }),
    F('unit_id', 'Unidade', 'unit'),
  ] },
  { id: 'cliente', label: 'Cliente', fields: [
    F('customer_doc', 'CPF / CNPJ', 'doc', { required: true }), F('customer_name', 'Cliente', 'text', { required: true, max: 160 }),
    F('customer_phone', 'Telefone', 'phone'), F('customer_email', 'E-mail', 'email'),
  ] },
  { id: 'rescisao', label: 'Rescisão, renovação, vendedor e reajuste', fields: [
    F('termination_fine', 'Multa rescisória (informativo)', 'text', { max: 200 }), F('return_allowed', 'Devolução permitida (informativo)', 'text', { max: 200 }),
    F('renewal_type', 'Tipo de renovação', 'enum', { options: C.RENEWAL, def: 'mes_cheio', required: true }),
    F('renewal_days', 'Período de renovação (dias) — só no Específico', 'int'),
    F('seller_name', 'Vendedor', 'text', { max: 120 }),
    F('adjust_index', 'Índice de reajuste (informativo)', 'text', { max: 40 }), F('adjust_period', 'Período de reajuste', 'text', { max: 60 }),
    F('last_adjust_date', 'Data do último reajuste', 'date'),
  ] },
  { id: 'faturamento', label: 'Faturamento — parâmetros', fields: [
    F('gen_measurement', 'Gerar medição (exige medição aprovada antes de faturar)', YN), F('charge_fuel', 'Cobrar combustível do cliente', YN),
    F('charge_km_excess', 'Cobrar km excedente', YN), F('accumulate_km', 'Acumular franquia km', YN),
    F('km_on_close', 'Cobrar km no encerramento do contrato', YN), F('charge_daily_diff', 'Cobrar diferença da diária na devolução', YN),
    F('advance_billing', 'Faturamento antecipado', YN), F('charge_daily_on_pickup', 'Cobrar diária na retirada (registro)', YN),
    F('auto_billing', 'Faturamento automático (na SAL gera RASCUNHO; emitir é sempre humano)', YN),
    F('implement_plates', 'Incluir placas dos implementos no corpo das faturas', YN),
    F('discount_pct_e2', 'Perc. desconto', 'pct'),
  ] },
  { id: 'dados_faturamento', label: 'Dados do faturamento', fields: [
    F('measurement_lead_days', 'Dias antecedência medição do ciclo', 'int'), F('billing_day', 'Dia faturamento (ciclo)', 'int'),
    F('prorata_base', 'Tipo pró-rata', 'enum', { options: C.PRORATA, def: '30' }),
    F('invoice_type', 'Tipo de fatura', 'enum', { options: DOC_TYPES, def: 'fatura' }),
    F('expense_invoice', 'Emitir fatura de despesa', 'enum', { options: { junto: 'Junto', separado: 'Separado' }, def: 'junto' }),
    F('misc_invoice_type', 'Tipo de fatura de diversos', 'enum', { options: DOC_TYPES, def: 'fatura' }),
    F('fuel_invoice_type', 'Tipo de fatura do combustível', 'enum', { options: DOC_TYPES, def: 'fatura' }),
    F('invoice_per_vehicle', 'Fatura por veículo', YN), F('detail_periods', 'Discriminar os períodos dos contratos nas faturas', YN, { def: 1 }),
    F('fixed_due', 'Fixar dia vencimento fatura', YN), F('fixed_due_day', 'Dia fixo do vencimento', 'int'),
    F('due_days', 'Nº dias para vencimento fatura', 'int'), F('first_due_date', 'Data primeiro vencimento', 'date'),
    F('invoice_notes', 'Observações da fatura', 'long', { max: 2000 }),
  ] },
  { id: 'operacoes', label: 'Operações', fields: [
    F('usage', 'Utilização da frota', 'enum', { options: { normal: 'Normal', severo: 'Severo', misto: 'Misto' } }),
    F('wash_freq', 'Lavagem — frequência', 'enum', { options: { semanal: 'Semanal', mensal: 'Mensal', vigencia: 'Vigência' } }),
    F('wash_simple_qty', 'Quantidade lavagem simples', 'int'), F('wash_full_qty', 'Quantidade lavagem completa', 'int'),
    F('damage_auth_days', 'Prazo autorização avarias contrato (dias)', 'int'),
    F('damage_fee_kind', 'Taxa administrativa (avarias, multas e repasses de custo) — tipo', 'enum', { options: { padrao: 'Padrão da empresa (20% — decidido pelo dono em 21/12/2026)', pct: 'Percentual próprio deste cliente', valor: 'Valor fixo (R$) próprio deste cliente', nenhuma: 'Isento (sem taxa)' }, def: 'padrao' }),
    F('damage_fee_value', 'Taxa administrativa — valor próprio (centavos se R$; % × 100 se percentual, ex.: 2000 = 20%)', 'int'),
  ] },
  { id: 'observacoes', label: 'Observações / cancelamento', fields: [
    F('notes', 'Observações', 'long', { max: 4000 }), F('cancel_notes', 'Cancelamento', 'long', { max: 4000 }),
  ] },
];
const MASTER_FIELDS = MASTER_SECTIONS.flatMap((s) => s.fields);

export const CHILDREN = {
  pessoas: { table: 'fm_people', parent: 'master_id', label: 'Pessoas e papéis', fields: [
    F('registered', 'Cliente cadastrado', YN, { def: 1 }), F('name', 'Nome', 'text', { required: true, max: 160 }), F('doc', 'CPF / CNPJ', 'doc'),
    F('role', 'Papel', 'enum', { options: ROLES, required: true }), F('phone', 'Telefone', 'phone'), F('email', 'E-mail', 'email'),
  ] },
  grupo: { table: 'fm_billing_group', parent: 'master_id', label: 'Grupo faturamento', fields: [
    F('name', 'Cliente', 'text', { required: true, max: 160 }), F('doc', 'CPF / CNPJ', 'doc', { required: true }),
  ] },
  impostos: { table: 'fm_taxes', parent: 'master_id', label: 'Impostos (registro; retenção depende do contador)', fields: [
    F('tax', 'Imposto', 'enum', { options: { ISS: 'ISS', PIS: 'PIS', COFINS: 'COFINS', IRRF: 'IRRF', CSLL: 'CSLL', INSS: 'INSS', outro: 'Outro' }, required: true }),
    F('pct_e2', 'Percentual', 'pct', { required: true }), F('withhold', 'Reter imposto', YN),
  ] },
  pagamentos: { table: 'fm_payments', parent: 'master_id', label: 'Formas de pagamento', fields: [
    F('method', 'Forma de pagamento', 'enum', { options: PAY_METHODS, required: true }), F('card_admin', 'Administradora do cartão', 'text', { max: 60 }),
    F('card_last4', 'Número do cartão (só os 4 últimos)', 'text', { max: 30, hint: 'Nunca guarde o número inteiro do cartão' }), F('card_valid', 'Validade do cartão (MM/AA)', 'text', { max: 5 }),
    F('preauth_code', 'Código de pré-autorização', 'text', { max: 60 }), F('installments', 'Parcelas', 'int', { def: 1, required: true }),
    F('interval_days', 'Intervalo entre parcelas (dias)', 'int', { def: 0 }), F('confirm_code', 'Código de confirmação', 'text', { max: 60 }),
    F('amount_cents', 'Valor', 'money'), F('kind', 'Tipo', 'enum', { options: { pagamento: 'Pagamento', garantia: 'Garantia (caução)' }, def: 'pagamento', required: true }),
    F('weekend_rule', 'Vencimento no fim de semana', 'enum', { options: { antecipar: 'Antecipar para sexta-feira', postergar: 'Postergar para segunda-feira', manter: 'Manter data' }, def: 'manter' }),
    F('principal', 'Forma de pagamento principal', YN),
  ] },
  itens: { table: 'fm_items', parent: 'master_id', label: 'Itens', fields: [
    F('tariff_id', 'Tarifa CaaS (preenche os valores)', 'tariff'), F('model_id', 'Modelo (cadastro)', 'model'), F('model_name', 'Modelo', 'text', { required: true, max: 120 }),
    F('color', 'Cor', 'text', { max: 40 }), F('tone', 'Tonalidade', 'text', { max: 40 }), F('plate_final', 'Final da placa', 'text', { max: 2 }), F('plate_color', 'Cor da placa', 'text', { max: 30 }),
    F('total_period', 'Período total', 'int'), F('qty', 'Quantidade', 'int', { required: true, def: 1 }), F('period_cents', 'Valor período', 'money', { required: true }),
    F('has_entry', 'Possui entrada', YN), F('entry_cents', 'Entrada', 'money'), F('net_period_cents', 'Valor período líquido', 'money'),
    F('km_cents', 'Valor por km rodado', 'money'), F('franchise_km', 'Franquia por km rodado (km)', 'int'), F('extra_hour_cents', 'Valor hora extra', 'money'),
    F('pickup_location', 'Local retirada', 'text', { required: true, max: 120 }), F('repair_location', 'Local de reparo', 'text', { max: 120 }),
    F('equipment', 'Equipamentos', 'list'), F('notes', 'Observações', 'long', { max: 2000 }),
  ] },
  servicos: { table: 'fm_item_services', parent: 'item_id', label: 'Serviços adicionais', fields: [
    F('description', 'Serviço adicional', 'text', { required: true, max: 160 }), F('unit_cents', 'Valor unitário', 'money'), F('qty', 'Quantidade', 'int', { def: 1, required: true }),
    F('pct_e2', 'Percentual (sobre o valor do período)', 'pct'), F('per_daily', 'Cálculo por diária', YN), F('included', 'Incluído na tarifa', YN),
    F('flexible', 'Flexível', YN), F('times_total', 'Qtde. vezes cobrar', 'int'),
  ] },
  veiculos: { table: 'fm_item_vehicles', parent: 'item_id', label: 'Veículos (placas e condutor)', fields: [
    F('plate', 'Placa', 'plate', { required: true }), F('driver_name', 'Condutor', 'text', { max: 160 }), F('driver_doc', 'CPF do condutor', 'doc'),
    F('delivered_at', 'Data hora entrega', 'datetime'), F('available_at', 'Data hora disponibilização', 'datetime'), F('end_at', 'Data hora término', 'datetime'),
    F('billing_day', 'Dia faturamento', 'int'), F('validity', 'Vigência', 'text', { max: 40 }),
  ] },
};

export const CONTRACT_FIELDS = [
  F('start_at', 'Data hora início', 'datetime'), F('end_at', 'Data hora término', 'datetime'),
  F('period_cents', 'Valor período', 'money'), F('km_cents', 'Valor por km rodado', 'money'), F('franchise_km', 'Franquia km', 'int'),
  F('extra_hour_cents', 'Valor hora extra', 'money'), F('discount_cents', 'Valor desconto', 'money'), F('discount_pct_e2', 'Percentual de desconto', 'pct'),
  F('driver_name', 'Condutor', 'text', { max: 160 }), F('driver_doc', 'CPF do condutor', 'doc'),
  F('available_at', 'Disponibilização', 'datetime'), F('delivered_at', 'Entrega / considerada', 'datetime'), F('notes', 'Observações', 'long', { max: 2000 }),
];

export const TARIFF_FIELDS = [
  F('model_id', 'Modelo (cadastro)', 'model'), F('model_name', 'Modelo', 'text', { required: true, max: 120 }), F('term_months', 'Prazo tarifa (meses)', 'int', { required: true }),
  F('active', 'Ativa', YN, { def: 1 }), F('description', 'Descrição tarifa', 'text', { required: true, max: 160 }),
  F('period_description', 'Descrição período tarifa', 'text', { required: true, max: 160 }), F('caas_description', 'Descrição tarifa carro por assinatura', 'long', { required: true, max: 2000 }),
  F('charge_type', 'Tipo de cobrança', 'enum', { options: { diaria: 'Diária', periodo: 'Período', extra: 'Extra (diária extra)' }, def: 'periodo' }),
  F('period_cents', 'Valor período', 'money', { required: true }), F('discount_pct_e2', 'Desconto', 'pct'), F('extra_hour_cents', 'Valor hora extra', 'money'),
  F('franchise_km', 'Franquia km', 'int'), F('km_cents', 'Valor km rodado', 'money'), F('free_km', 'Km livre', YN),
  F('portal_carsubs', 'Portal CarSubs (registro; integração pendente)', YN), F('specific', 'Específica', YN), F('period_days', 'Período (dias) — Específica', 'int'),
  F('colors', 'Cores', 'list'), F('equipment', 'Equipamentos', 'list'), F('entity_ids', 'Empresas (CNPJ) — vazio = todas', 'idlist'), F('adicionais', 'Adicionais', 'list'),
];

// ------------------------------------------------------------------ utilitários
const now = () => Math.floor(Date.now() / 1000);
export const today = (ts = Date.now()) => new Date(ts - 4 * 3600 * 1000).toISOString().slice(0, 10);
const nowLocal = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 16);
const txt = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const longTxt = (v, max) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on';
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const notFound = (msg = 'Não encontrado (ou fora das suas unidades)') => new NotFoundError('NAO_ENCONTRADO', msg);
const json = (v, def) => { try { return v ? JSON.parse(v) : def; } catch { return def; } };
export const brl = (c) => `R$ ${(Number(c || 0) / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brDt = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}${s.length > 10 ? ` ${s.slice(11, 16)}` : ''}` : '');
const plateNorm = (v) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const DIR = path.join(DATA_DIR, 'fleet-master');

function human(actor, perm, msg) {
  if (actor?.type !== 'user' || !actor.user) throw new PermissionError('Só pessoas da equipe fazem isto (o Lion nunca mexe em contratos master)');
  requirePerm(actor, perm, msg);
  return actor.user;
}
const who = (u) => ({ type: 'user', id: u.id });
const P = {
  ver: (a) => human(a, 'fleet.ver', 'Sem permissão: ver contratos master Fleet/CaaS'),
  editar: (a) => human(a, 'fleet.editar', 'Sem permissão: cadastrar e alterar contratos master, tarifas e contratinhos'),
  encerrar: (a) => human(a, 'fleet.encerrar', 'Sem permissão: encerrar/reabrir contratinhos e mudar a situação final do master'),
  faturar: (a) => human(a, 'fleet.faturar', 'Sem permissão: calcular, fechar e gerar rascunhos de fatura e medições'),
  aprovar: (a) => human(a, 'fleet.aprovar', 'Sem permissão: aprovar rascunhos de fatura e medições'),
};

/** Limpa um campo pelo tipo do spec. undefined = não informado. */
function cleanField(f, v) {
  if (v === undefined) return undefined;
  const empty = v === null || v === '';
  switch (f.type) {
    case 'bool': return truthy(v) ? 1 : 0;
    case 'int': case 'entity': case 'unit': case 'model': case 'tariff': {
      if (empty) return null;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0 || n > 1e9) throw fail('CAMPO_INVALIDO', `${f.label}: número inválido`);
      return n;
    }
    case 'money': case 'pct': {
      if (empty) return null;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > 1e12) throw fail('CAMPO_INVALIDO', `${f.label}: valor inválido`);
      return Math.round(n);
    }
    case 'date': {
      if (empty) return null;
      const d = C.normDt(v);
      if (!d) throw fail('CAMPO_INVALIDO', `${f.label}: data inválida`);
      return d.slice(0, 10);
    }
    case 'datetime': {
      if (empty) return null;
      const d = C.normDt(v);
      if (!d) throw fail('CAMPO_INVALIDO', `${f.label}: data/hora inválida`);
      return d;
    }
    case 'enum': {
      if (empty) return null;
      if (!Object.prototype.hasOwnProperty.call(f.options, String(v))) throw fail('CAMPO_INVALIDO', `${f.label}: opção inválida`);
      return String(v);
    }
    case 'doc': {
      if (empty) return null;
      const d = digits(v);
      if (!(isCpf(d) || isCnpj(d))) throw fail('DOCUMENTO', `${f.label}: CPF ou CNPJ inválido`);
      return d;
    }
    case 'email': {
      if (empty) return null;
      const s = txt(v, 200);
      if (!isEmail(s)) throw fail('EMAIL', `${f.label}: e-mail inválido`);
      return s;
    }
    case 'phone': return empty ? null : digits(v).slice(0, 15) || null;
    case 'plate': {
      const p = plateNorm(v);
      if (!/^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(p)) throw fail('PLACA', `${f.label}: placa inválida (ex.: ABC1D23)`);
      return p;
    }
    case 'list': {
      const arr = Array.isArray(v) ? v : String(v ?? '').split(/[\n;,]/);
      return JSON.stringify(arr.map((x) => txt(x, 80)).filter(Boolean).slice(0, 100));
    }
    case 'idlist': {
      const arr = Array.isArray(v) ? v : String(v ?? '').split(/[\s;,]+/);
      return JSON.stringify(arr.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 100));
    }
    case 'long': return empty ? null : longTxt(v, f.max || 2000);
    default: return empty ? null : (txt(v, f.max || 200) || null);
  }
}
function cleanAll(fields, b, { creating = false } = {}) {
  const out = {};
  for (const f of fields) {
    if (f.createOnly && !creating) continue;
    let v = cleanField(f, b?.[f.col]);
    if (v === undefined && creating && f.def !== undefined) v = cleanField(f, f.def);
    if (v !== undefined) out[f.col] = v;
    if (f.required && creating && (out[f.col] == null || out[f.col] === '') && !['description'].includes(f.col)) {
      throw fail('OBRIGATORIO', `Preencha: ${f.label}`);
    }
  }
  return out;
}
/**
 * 192: campo deixado em branco na tela chega como null. Em coluna NOT NULL com padrão (valor por km, franquia, hora
 * extra…) isso estourava "NOT NULL constraint failed" para a pessoa. Em branco passa a valer o padrão da coluna.
 */
const colsInfo = new Map();
function emBrancoViraPadrao(table, row) {
  if (!colsInfo.has(table)) colsInfo.set(table, new Map(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => [c.name, c])));
  const info = colsInfo.get(table);
  for (const [k, v] of Object.entries(row)) {
    const c = info.get(k);
    if (v !== null || !c || !c.notnull || c.dflt_value == null) continue;
    const d = String(c.dflt_value);
    row[k] = /^-?\d+(\.\d+)?$/.test(d) ? Number(d) : d.replace(/^'(.*)'$/s, '$1');
  }
  return row;
}
const decodeLists = (row, fields) => { if (!row) return row; for (const f of fields) if ((f.type === 'list' || f.type === 'idlist') && typeof row[f.col] === 'string') row[f.col] = json(row[f.col], []); return row; };

function history(cid, masterId, action, detail, userId, contractId = null) {
  db.prepare('INSERT INTO fm_history (company_id, master_id, contract_id, action, detail, user_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(cid, masterId, contractId, action, detail ? String(detail).slice(0, 1000) : null, userId || null, now());
}

function entityOf(cid, id) {
  if (id == null) return null;
  return db.prepare('SELECT id, razao, fantasia, cnpj FROM legal_entities WHERE id = ? AND company_id = ?').get(Number(id), cid) || null;
}

// ------------------------------------------------------------------ configuração da empresa
const CFG_KEY = 'fleet_master_config';
/** Padrões decididos pelo dono em 21/12/2026: taxa administrativa 20% (editável pela equipe autorizada) e desconto
 *  de até 10% sem alçada superior. Decisões delegadas de 22/12/2026 (frente 178, docs/DECISOES-2026-12-21.md seções
 *  7 e 8): atraso após o término = HORA EXTRA (P-167a, confirmado como padrão); franquia de km no período cobrado
 *  pró-rata = 'inteira' enquanto a empresa não tiver a opção gravada (comportamento de antes) — o padrão decidido,
 *  'proporcional', é gravado pela frente 178 (src/decisoes-178.js) nas empresas da SAL que ainda não escolheram. */
export const CFG_DEFAULT = { admin_fee_kind: 'pct', admin_fee_value: 2000, max_discount_pct_e2: 1000, late_hours_rule: 'hora_extra', km_franchise_partial: 'inteira' };
/** A empresa já tem a opção da franquia no mês quebrado gravada? (178: o padrão só é gravado onde não há escolha) */
export const kmFranchisePartialSet = (cid) => json(companySetting(cid, CFG_KEY, null), {}).km_franchise_partial != null;
/** 178: grava SÓ a opção da franquia (sem tocar no resto da configuração). Uso interno do aplicador de padrões. */
export function setKmFranchisePartialDefault(cid, mode) {
  if (!C.KM_FRANQUIA_QUEBRADO[mode]) throw fail('CAMPO_INVALIDO', 'Franquia no mês quebrado: inteira ou proporcional');
  setCompanySetting(cid, CFG_KEY, JSON.stringify({ ...json(companySetting(cid, CFG_KEY, null), {}), km_franchise_partial: mode }));
}
export function getConfig(cid) { return { ...CFG_DEFAULT, ...json(companySetting(cid, CFG_KEY, null), {}), max_discount_pct_e2: baseDescontoBp(cid) }; } // 171: desconto base num lugar só
export function setConfig(cid, actor, b = {}) {
  const u = P.aprovar(actor);
  const cur = getConfig(cid);
  const kind = b.admin_fee_kind ?? cur.admin_fee_kind;
  if (!['nenhuma', 'valor', 'pct'].includes(kind)) throw fail('CAMPO_INVALIDO', 'Tipo da taxa inválido');
  const int = (v, def, label, max = 1e9) => { const n = v === undefined || v === '' ? def : Number(v); if (!Number.isInteger(n) || n < 0 || n > max) throw fail('CAMPO_INVALIDO', `${label} inválido`); return n; };
  const val = int(b.admin_fee_value, cur.admin_fee_value, 'Valor da taxa');
  const maxDisc = int(b.max_discount_pct_e2, cur.max_discount_pct_e2, 'Desconto máximo sem alçada', 10000);
  const late = b.late_hours_rule ?? cur.late_hours_rule;
  if (!['hora_extra', 'diaria'].includes(late)) throw fail('CAMPO_INVALIDO', 'Regra de atraso inválida');
  const kmPart = b.km_franchise_partial ?? cur.km_franchise_partial;
  if (!C.KM_FRANQUIA_QUEBRADO[kmPart]) throw fail('CAMPO_INVALIDO', 'Franquia de km no mês quebrado: inteira ou proporcional');
  const next = { admin_fee_kind: kind, admin_fee_value: val, max_discount_pct_e2: maxDisc, late_hours_rule: late, km_franchise_partial: kmPart };
  setCompanySetting(cid, CFG_KEY, JSON.stringify(next));
  setBaseDescontoBp(cid, maxDisc); // 171: base única da alçada de desconto
  audit(cid, who(u), 'fleet.config', 'company', cid, next);
  return next;
}

/** Taxa administrativa efetiva do master: a própria do cliente ou o padrão da empresa (20%). */
export function adminFeeOf(cid, m) {
  if (!m.damage_fee_kind || m.damage_fee_kind === 'padrao') { const c = getConfig(cid); return { kind: c.admin_fee_kind, value: c.admin_fee_value, padrao: true }; }
  return { kind: m.damage_fee_kind, value: m.damage_fee_value || 0, padrao: false };
}
const isAdmin = (actor) => actor?.type === 'user' && (actor.user?.role === 'admin' || !!actor.user?.is_superadmin);
/** Desconto acima do limite da empresa (padrão 10%, decidido pelo dono em 21/12/2026) exige a alçada superior:
 *  administrador ou quem tem fleet.aprovar. Fica auditado. pctE2 = percentual × 100. */
function checkDiscount(cid, actor, pctE2, ref, valorCents = 0) {
  // 171: tipo comum de alçada de desconto (src/desconto-alcada.js). Sem regra de alçada cadastrada, a alçada superior é
  // o administrador ou quem tem fleet.aprovar (como antes).
  assertDesconto(cid, actor, { pct: (Number(pctE2) || 0) / 100, valorCents, origem: ref.entity, refId: ref.id || 0, rotulo: 'Desconto no contrato master', auditAs: 'fleet.desconto_acima_alcada',
    superior: (a) => isAdmin(a) || can(a, 'fleet.aprovar'),
    onRefuse: (lim) => { throw Object.assign(new PermissionError(`Desconto de ${(pctE2 / 100).toFixed(2).replace('.', ',')}% passa do limite de ${Number(lim).toFixed(2).replace('.', ',')}% da sua alçada: peça a quem aprova (fleet.aprovar) ou ao administrador`), { code: 'DESCONTO_ALCADA' }); } });
}

// ------------------------------------------------------------------ inadimplência (decisão do dono, 21/12/2026)
/** Cobranças do cliente vencidas além da tolerância única da empresa (171, src/core/inadimplencia.js). */
export function delinquency(cid, doc) {
  const s = situacaoInadimplencia(cid, digits(doc));
  return { overdue_cents: s.vencidos.cents, count: s.vencidos.count, oldest_due: s.vencidos.oldest_due, tolerance_days: s.vencidos.tolerance_days };
}
/** Situação de bloqueio do cliente — conceito ÚNICO de inadimplente (171): vencido além da tolerância ou "em débito"/
 *  "bloqueado" no CRM, sem desbloqueio do administrador (aqui, fm_unblocks, ou no Faturamento) = bloqueado para novo
 *  contratinho, novo ciclo e renovação. */
export function blockStatus(cid, doc) {
  const s = situacaoInadimplencia(cid, digits(doc));
  const unblock = s.desbloqueio?.origem === 'fleet' ? s.desbloqueio.row : s.desbloqueio ? { origem: s.desbloqueio.origem, id: s.desbloqueio.id, until: s.desbloqueio.ate, reason: s.desbloqueio.motivo } : null;
  return { overdue_cents: s.vencidos.cents, count: s.vencidos.count, oldest_due: s.vencidos.oldest_due, tolerance_days: s.vencidos.tolerance_days, blocked: s.blocked, unblock: s.inadimplente ? unblock : null, motivos: s.motivos_ativos, motivo: motivoTexto(s) };
}
function assertNotBlocked(cid, doc, what) {
  const b = blockStatus(cid, doc);
  if (b.blocked) throw fail('CLIENTE_BLOQUEADO', `Cliente inadimplente (${b.motivo || `${b.count} cobrança(s) vencida(s)`}${b.overdue_cents ? `, ${brl(b.overdue_cents)} desde ${brDt(b.oldest_due)}` : ''}): bloqueado para ${what}. Só o administrador desbloqueia (com motivo).`, 409);
}
export function unblockCustomer(cid, actor, b = {}) {
  const u = human(actor, 'fleet.ver', 'Sem permissão');
  if (!isAdmin(actor)) throw new PermissionError('Só o administrador desbloqueia cliente inadimplente (decisão do dono, 21/12/2026)');
  const doc = digits(b.doc);
  if (!(isCpf(doc) || isCnpj(doc))) throw fail('DOCUMENTO', 'CPF ou CNPJ inválido');
  const reason = txt(b.reason, 500);
  if (reason.length < 5) throw fail('MOTIVO', 'Informe o motivo do desbloqueio (pelo menos 5 letras)');
  const until = b.until ? C.normDt(b.until)?.slice(0, 10) : null;
  if (b.until && (!until || until < today())) throw fail('DATA', 'Validade do desbloqueio inválida');
  const dl = delinquency(cid, doc);
  const id = Number(db.prepare('INSERT INTO fm_unblocks (company_id, customer_doc, reason, until, overdue_cents, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(cid, doc, reason, until, dl.overdue_cents, u.id, now()).lastInsertRowid);
  audit(cid, who(u), 'fleet.cliente_desbloqueado', 'customer_doc', doc, { desbloqueio: id, motivo: reason, ate: until, vencido_cents: dl.overdue_cents });
  return { id, ...blockStatus(cid, doc) };
}
export function revokeUnblock(cid, actor, id, b = {}) {
  const u = human(actor, 'fleet.ver', 'Sem permissão');
  if (!isAdmin(actor)) throw new PermissionError('Só o administrador mexe em desbloqueio de inadimplente');
  const r = db.prepare('SELECT * FROM fm_unblocks WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!r) throw notFound('Desbloqueio não encontrado');
  if (r.revoked_at) throw fail('SITUACAO', 'Desbloqueio já encerrado', 409);
  db.prepare('UPDATE fm_unblocks SET revoked_at = ?, revoked_by = ?, revoke_reason = ? WHERE id = ?').run(now(), u.id, txt(b.reason, 500) || null, r.id);
  audit(cid, who(u), 'fleet.desbloqueio_encerrado', 'customer_doc', r.customer_doc, { desbloqueio: r.id });
  return { ok: true, ...blockStatus(cid, r.customer_doc) };
}
export function blockView(cid, actor, doc) {
  P.ver(actor);
  return { ...blockStatus(cid, doc), history: db.prepare('SELECT u.*, us.name AS created_by_name FROM fm_unblocks u LEFT JOIN users us ON us.id = u.created_by WHERE u.company_id = ? AND u.customer_doc = ? ORDER BY u.id DESC LIMIT 50').all(cid, digits(doc)) };
}

// ------------------------------------------------------------------ master
function masterRow(cid, actor, id) {
  const m = db.prepare('SELECT * FROM fm_masters WHERE id = ? AND company_id = ? AND deleted_at IS NULL').get(Number(id), cid);
  if (!m || !unitInScope(scopeOf(actor, cid), m.unit_id)) throw notFound('Contrato master não encontrado');
  return m;
}
function decorateMaster(cid, m) {
  const e = entityOf(cid, m.entity_id);
  return { ...m, status_label: MASTER_STATUS[m.status] || m.status, entity_name: e ? (e.fantasia || e.razao) : null, renewal_label: C.RENEWAL[m.renewal_type] };
}
function computeEnd(start, value, unit) {
  if (!start || !(value > 0)) return null;
  return (unit === 'dias' ? C.addDays(`${start}T00:00`, value) : C.addMonths(`${start}T00:00`, value)).slice(0, 10);
}

/** 199 (P-197c): com a regra ligada, quem é restrito não liga o contrato a cliente de outra carteira (403 dizendo de quem é). */
function carteiraPorDoc(cid, actor, doc, frase) {
  if (!carteiraDe(cid, actor)) return;
  const c = clientePorDoc(cid, doc);
  if (c) recusarOutraCarteira(cid, actor, c, frase);
}

export function createMaster(cid, actor, b = {}) {
  const u = P.editar(actor);
  const data = cleanAll(MASTER_FIELDS, b, { creating: true });
  if (data.entity_id != null && !entityOf(cid, data.entity_id)) throw fail('EMPRESA', 'Empresa do grupo não encontrada');
  if (data.renewal_type === 'especifico' && !(data.renewal_days > 0)) throw fail('PERIODO_DIAS', 'Na renovação Específico, informe o período (dias)');
  data.description = data.description || data.customer_name;
  checkDiscount(cid, actor, data.discount_pct_e2 || 0, { entity: 'fm_master', id: null });
  if (!data.end_date) data.end_date = computeEnd(data.start_date, data.term_value, data.term_unit);
  const unit = recordUnitFor(cid, actor, b.unit_id === undefined ? undefined : b.unit_id, { creating: true, label: 'o contrato master' });
  data.unit_id = unit === undefined ? (data.unit_id ?? null) : unit;
  if (data.number != null) {
    if (!(data.number > 0)) throw fail('NUMERO', 'Número inválido');
    if (db.prepare('SELECT 1 FROM fm_masters WHERE company_id = ? AND number = ?').get(cid, data.number)) throw fail('NUMERO_REPETIDO', `Já existe o contrato master nº ${data.number}`, 409);
  } else data.number = (db.prepare('SELECT MAX(number) FROM fm_masters WHERE company_id = ?').pluck().get(cid) || 0) + 1;
  data.customer_id = db.prepare('SELECT id FROM customers WHERE company_id = ? AND doc = ?').pluck().get(cid, data.customer_doc) || null;
  if (data.customer_id) recusarOutraCarteira(cid, actor, data.customer_id, 'abrir contrato master para ele'); // 199 (P-197c): contrato novo = pedido novo
  const t = now();
  const row = { company_id: cid, ...data, status: 'aberto', created_by: u.id, created_at: t, updated_at: t };
  const cols = Object.keys(row);
  const id = Number(db.prepare(`INSERT INTO fm_masters (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...Object.values(row)).lastInsertRowid);
  history(cid, id, 'criado', `Contrato master nº ${data.number}`, u.id);
  audit(cid, who(u), 'fleet.master_criado', 'fm_master', id, { numero: data.number, tipo: data.kind });
  return masterDetail(cid, actor, id);
}

export function updateMaster(cid, actor, id, b = {}) {
  const u = P.editar(actor);
  const m = masterRow(cid, actor, id);
  if (TERMINAL.has(m.status)) throw fail('SITUACAO', `Contrato master ${MASTER_STATUS[m.status]}: não pode ser alterado`, 409);
  const data = cleanAll(MASTER_FIELDS, b);
  delete data.number;
  if ('entity_id' in data && data.entity_id != null && !entityOf(cid, data.entity_id)) throw fail('EMPRESA', 'Empresa do grupo não encontrada');
  if ('customer_doc' in data && !data.customer_doc) throw fail('DOCUMENTO', 'Informe o CPF/CNPJ do cliente');
  if ('customer_name' in data && !data.customer_name) throw fail('OBRIGATORIO', 'Informe o cliente');
  if ('customer_doc' in data && data.customer_doc !== m.customer_doc) carteiraPorDoc(cid, actor, data.customer_doc, 'apontar este contrato master para ele'); // 199 (P-197c): troca de cliente
  if ('description' in data && !data.description) data.description = data.customer_name || m.customer_name;
  const rt = data.renewal_type ?? m.renewal_type; const rd = 'renewal_days' in data ? data.renewal_days : m.renewal_days;
  if (rt === 'especifico' && !(rd > 0)) throw fail('PERIODO_DIAS', 'Na renovação Específico, informe o período (dias)');
  if ('discount_pct_e2' in data) checkDiscount(cid, actor, data.discount_pct_e2 || 0, { entity: 'fm_master', id: m.id });
  if ('unit_id' in data || b.unit_id !== undefined) { const unit = recordUnitFor(cid, actor, b.unit_id, { label: 'o contrato master' }); if (unit !== undefined) data.unit_id = unit; else delete data.unit_id; }
  if (!Object.keys(data).length) return masterDetail(cid, actor, m.id);
  data.updated_at = now();
  db.prepare(`UPDATE fm_masters SET ${Object.keys(data).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(data), m.id);
  history(cid, m.id, 'editado', Object.keys(data).filter((k) => k !== 'updated_at').join(', '), u.id);
  audit(cid, who(u), 'fleet.master_editado', 'fm_master', m.id, { campos: Object.keys(data).filter((k) => k !== 'updated_at') });
  return masterDetail(cid, actor, m.id);
}

/** Deletar (LOCAVIA): só sem contratinhos gerados. Não apaga a linha: marca como excluído (fica no histórico). */
export function deleteMaster(cid, actor, id) {
  const u = P.editar(actor);
  const m = masterRow(cid, actor, id);
  if (db.prepare('SELECT 1 FROM fm_contracts WHERE master_id = ?').get(m.id)) throw fail('TEM_CONTRATOS', 'Este master já tem contratinhos gerados: use "Alterar situação" (Cancelado/Encerrado)', 409);
  db.prepare('UPDATE fm_masters SET deleted_at = ?, deleted_by = ? WHERE id = ?').run(now(), u.id, m.id);
  history(cid, m.id, 'excluido', null, u.id);
  audit(cid, who(u), 'fleet.master_excluido', 'fm_master', m.id, { numero: m.number });
  return { ok: true };
}

// 220 (P-219b): filtros das listas de Medições e de Rascunhos e faturas. Devolvem o trecho " AND (...)" e empilham os argumentos.
const DIA220 = /^\d{4}-\d{2}-\d{2}$/;
function procura220(valor, args, { numeros = [], doc = '', placa = '', textos = [] }) {
  const q = txt(valor, 80);
  if (!q) return '';
  const partes = [];
  if (/^\d{1,9}$/.test(q)) for (const c of numeros) { partes.push(`${c} = ?`); args.push(Number(q)); }
  const d = digits(q);
  if (doc && d.length >= 11) { partes.push(`${doc} = ?`); args.push(d); }
  const pl = plateNorm(q);
  if (placa && pl.length >= 3) { partes.push(`${placa} LIKE ?`); args.push(`%${pl}%`); }
  const sa = contemSemAcento(textos, q);
  if (sa.sql) { partes.push(sa.sql); args.push(...sa.args); }
  return partes.length ? ` AND (${partes.join(' OR ')})` : '';
}
/** `de`/`ate` (AAAA-MM-DD): o registro entra quando o seu intervalo [inicio, fim] toca o período pedido. */
function periodo220(f, args, inicio, fim) {
  let sql = '';
  if (DIA220.test(String(f.de || ''))) { sql += ` AND ${fim} >= ?`; args.push(f.de); }
  if (DIA220.test(String(f.ate || ''))) { sql += ` AND ${inicio} <= ?`; args.push(f.ate); }
  return sql;
}

export function listMasters(cid, actor, f = {}) {
  P.ver(actor);
  const sc = unitClause(scopeOf(actor, cid), 'm.unit_id');
  const args = [cid];
  let where = 'm.company_id = ? AND m.deleted_at IS NULL';
  if (f.status && MASTER_STATUS[f.status]) { where += ' AND m.status = ?'; args.push(f.status); }
  if (f.kind && ['fleet', 'caas'].includes(f.kind)) { where += ' AND m.kind = ?'; args.push(f.kind); }
  const q = txt(f.q, 80);
  if (q) { const sa = contemSemAcento(['m.customer_name', 'm.description'], q); where += ` AND (CAST(m.number AS TEXT) = ? OR m.customer_name LIKE ? OR m.description LIKE ? OR m.customer_doc = ? OR ${sa.sql})`; args.push(q, `%${q}%`, `%${q}%`, digits(q) || '-', ...sa.args); } // 220 (P-219d): sem acento
  const rows = comTeto(`SELECT m.*, (SELECT COUNT(*) FROM fm_contracts c WHERE c.master_id = m.id AND c.status IN ('aberto','fechado')) AS open_contracts
    FROM fm_masters m WHERE ${where}${sc.sql} ORDER BY m.number DESC`, [...args, ...sc.args], 500); // 219 (P-215a)
  return levarTeto(rows, rows.map((m) => decorateMaster(cid, m)));
}

export function masterDetail(cid, actor, id) {
  P.ver(actor);
  const m = decorateMaster(cid, masterRow(cid, actor, id));
  const children = {};
  for (const [k, spec] of Object.entries(CHILDREN)) {
    if (spec.parent !== 'master_id') continue;
    children[k] = db.prepare(`SELECT * FROM ${spec.table} WHERE master_id = ? ORDER BY id`).all(m.id).map((r) => decodeLists(r, spec.fields));
  }
  for (const it of children.itens) {
    it.services = db.prepare('SELECT * FROM fm_item_services WHERE item_id = ? ORDER BY id').all(it.id);
    it.vehicles = db.prepare('SELECT v.*, (SELECT COUNT(*) FROM fm_contracts c WHERE c.item_vehicle_id = v.id) AS contracts FROM fm_item_vehicles v WHERE v.item_id = ? ORDER BY v.id').all(it.id);
    it.nominal_total_cents = (it.qty || 0) * (it.period_cents || 0);
  }
  const contracts = db.prepare('SELECT * FROM fm_contracts WHERE master_id = ? ORDER BY seq').all(m.id).map(decorateContract);
  const billings = db.prepare('SELECT id, number, kind, doc_type, group_kind, status, plate, issue_date, due_date, total_cents, invoice_id, doc_number FROM fm_billings WHERE master_id = ? ORDER BY id DESC').all(m.id)
    .map((x) => ({ ...x, kind_label: BILLING_KIND[x.kind], doc_label: DOC_TYPES[x.doc_type], ...invoiceLinks175(x) }));
  const byPlate = {};
  for (const c of contracts.filter((x) => x.status !== 'cancelado')) {
    const p = byPlate[c.plate] ||= { plate: c.plate, available_at: c.available_at, delivered_at: c.delivered_at, end_at: c.end_at, contracts: 0 };
    p.contracts += 1; if (c.end_at > p.end_at) p.end_at = c.end_at;
  }
  return {
    ...m, ...children,
    contracts,
    active_contracts: contracts.filter((c) => c.status === 'aberto'),
    plates: Object.values(byPlate),
    billings,
    measurements: db.prepare('SELECT id, number, status, period_from, period_to, total_cents, sent_at FROM fm_measurements WHERE master_id = ? ORDER BY id DESC').all(m.id).map((x) => ({ ...x, status_label: MEAS_STATUS[x.status] })),
    attachments: db.prepare('SELECT id, file_name, mime, size, created_at FROM fm_attachments WHERE master_id = ? ORDER BY id').all(m.id),
    history: db.prepare('SELECT h.*, u.name AS user_name FROM fm_history h LEFT JOIN users u ON u.id = h.user_id WHERE h.master_id = ? ORDER BY h.id DESC LIMIT 300').all(m.id),
    can: { editar: can(actor, 'fleet.editar'), encerrar: can(actor, 'fleet.encerrar'), faturar: can(actor, 'fleet.faturar'), aprovar: can(actor, 'fleet.aprovar'), admin: isAdmin(actor) },
    bloqueio: blockStatus(cid, m.customer_doc),
    admin_fee: adminFeeOf(cid, m),
  };
}

/** Alterar situação do master. Encerrado/liquidado: todos os contratinhos faturados ou cancelados. */
export function setMasterStatus(cid, actor, id, b = {}) {
  const status = String(b.status || '');
  if (!MASTER_STATUS[status]) throw fail('SITUACAO', 'Situação inválida');
  const finalStatus = TERMINAL.has(status);
  const u = finalStatus ? P.encerrar(actor) : P.editar(actor);
  const m = masterRow(cid, actor, id);
  if (m.status === status) throw fail('SITUACAO', 'O contrato já está nesta situação');
  if (TERMINAL.has(m.status) && !(actor.user.role === 'admin' || actor.user.is_superadmin)) throw fail('SITUACAO', `Contrato ${MASTER_STATUS[m.status]}: só o administrador reabre`, 409);
  const pend = db.prepare("SELECT COUNT(*) FROM fm_contracts WHERE master_id = ? AND status IN ('aberto','fechado')").pluck().get(m.id);
  const drafts = db.prepare("SELECT COUNT(*) FROM fm_billings WHERE master_id = ? AND status = 'rascunho'").pluck().get(m.id);
  if (finalStatus && (pend || drafts)) throw fail('PENDENCIAS', `Há ${pend} contratinho(s) aberto(s)/fechado(s) sem faturar e ${drafts} rascunho(s) de fatura: encerre, fature ou cancele antes`, 409);
  const note = txt(b.note, 500) || null;
  if (status === 'cancelado' && (!note || note.length < 5)) throw fail('MOTIVO', 'Informe o motivo do cancelamento (pelo menos 5 letras)');
  let purchase = null;
  if (status === 'liquidado_com_compra') {
    purchase = b.purchase_option_cents === undefined || b.purchase_option_cents === '' ? null : Number(b.purchase_option_cents);
    if (purchase != null && !(Number.isInteger(purchase) && purchase >= 0)) throw fail('VALOR', 'Valor da opção de compra inválido');
  }
  db.prepare('UPDATE fm_masters SET status = ?, status_note = ?, status_at = ?, status_by = ?, purchase_option_cents = COALESCE(?, purchase_option_cents), updated_at = ? WHERE id = ?')
    .run(status, note, now(), u.id, purchase, now(), m.id);
  history(cid, m.id, 'situacao', `${MASTER_STATUS[m.status]} → ${MASTER_STATUS[status]}${note ? ` (${note})` : ''}`, u.id);
  audit(cid, who(u), 'fleet.master_situacao', 'fm_master', m.id, { de: m.status, para: status, ...(purchase != null ? { opcao_compra_cents: purchase } : {}) });
  return masterDetail(cid, actor, m.id);
}

// ------------------------------------------------------------------ filhos genéricos (pessoas, grupo, impostos, pagamentos, itens, serviços, veículos)
function parentMaster(cid, actor, spec, parentId) {
  if (spec.parent === 'master_id') return { master: masterRow(cid, actor, parentId), parentId: Number(parentId) };
  const it = db.prepare('SELECT * FROM fm_items WHERE id = ? AND company_id = ?').get(Number(parentId), cid);
  if (!it) throw notFound('Item não encontrado');
  return { master: masterRow(cid, actor, it.master_id), parentId: it.id, item: it };
}
function childPrepare(cid, kind, data, ctx, b) {
  if (kind === 'pagamentos') {
    if (data.card_last4 != null) { const d4 = digits(data.card_last4); if (d4.length !== 4) throw fail('CARTAO', 'Guarde só os 4 últimos dígitos do cartão'); data.card_last4 = d4; }
    if (data.card_valid != null && !/^(0[1-9]|1[0-2])\/\d{2}$/.test(data.card_valid)) throw fail('CARTAO', 'Validade do cartão: use MM/AA');
    if (data.installments != null && data.installments < 1) throw fail('PARCELAS', 'Parcelas: pelo menos 1');
  }
  if (kind === 'pessoas' && data.doc) data.customer_id = db.prepare('SELECT id FROM customers WHERE company_id = ? AND doc = ?').pluck().get(cid, data.doc) || null;
  if (kind === 'grupo' && data.doc) data.customer_id = db.prepare('SELECT id FROM customers WHERE company_id = ? AND doc = ?').pluck().get(cid, data.doc) || null;
  if (kind === 'itens') {
    if (data.qty != null && data.qty < 1) throw fail('QUANTIDADE', 'Quantidade: pelo menos 1');
    if (data.tariff_id) {
      const t = db.prepare('SELECT * FROM fm_tariffs WHERE id = ? AND company_id = ? AND deleted_at IS NULL').get(data.tariff_id, cid);
      if (!t) throw fail('TARIFA', 'Tarifa CaaS não encontrada');
      for (const [k, tk] of [['model_name', 'model_name'], ['model_id', 'model_id'], ['period_cents', 'period_cents'], ['km_cents', 'km_cents'], ['franchise_km', 'franchise_km'], ['extra_hour_cents', 'extra_hour_cents']]) {
        if (b[k] === undefined || b[k] === '' || b[k] === null) data[k] = tk === 'franchise_km' && t.free_km ? 0 : t[tk];
      }
      if (b.equipment === undefined && t.equipment) data.equipment = t.equipment;
    }
    if (data.model_id && !data.model_name) data.model_name = db.prepare("SELECT brand || ' ' || model FROM vehicle_models WHERE id = ? AND company_id = ?").pluck().get(data.model_id, cid) || null;
  }
  if (kind === 'veiculos') {
    data.vehicle_id = vehicleIdByPlate(cid, data.plate) || null;
    const max = ctx.item?.qty || 1;
    const n = db.prepare('SELECT COUNT(*) FROM fm_item_vehicles WHERE item_id = ?').pluck().get(ctx.parentId);
    if (n >= max) throw fail('QUANTIDADE', `O item tem quantidade ${max}: aumente a quantidade para incluir mais placas`, 409);
    if (db.prepare("SELECT 1 FROM fm_item_vehicles v JOIN fm_items i ON i.id = v.item_id JOIN fm_masters m ON m.id = i.master_id WHERE v.company_id = ? AND v.plate = ? AND m.status NOT IN ('encerrado','cancelado','liquidado_com_compra','liquidado_sem_compra') AND m.deleted_at IS NULL").get(cid, data.plate)) {
      throw fail('PLACA_EM_USO', `A placa ${data.plate} já está em outro contrato master ativo`, 409);
    }
  }
  return data;
}

export function addChild(cid, actor, kind, parentId, b = {}) {
  const spec = CHILDREN[kind];
  if (!spec) throw notFound();
  const u = P.editar(actor);
  const ctx = parentMaster(cid, actor, spec, parentId);
  if (TERMINAL.has(ctx.master.status)) throw fail('SITUACAO', 'Contrato master finalizado: não pode ser alterado', 409);
  if (kind === 'itens' && b.tariff_id) { // a tarifa CaaS preenche o que veio em branco antes da conferência dos obrigatórios
    const t = db.prepare('SELECT * FROM fm_tariffs WHERE id = ? AND company_id = ? AND deleted_at IS NULL').get(Number(b.tariff_id), cid);
    if (t) b = { ...b, model_name: b.model_name || t.model_name, period_cents: b.period_cents === undefined || b.period_cents === '' || b.period_cents === null ? t.period_cents : b.period_cents };
  }
  const data = childPrepare(cid, kind, cleanAll(spec.fields, b, { creating: true }), ctx, b);
  if ((kind === 'pessoas' || kind === 'grupo') && data.customer_id) recusarOutraCarteira(cid, actor, data.customer_id, 'incluir este cliente no contrato master'); // 199 (P-197c)
  if (kind === 'itens' && (data.period_cents == null)) throw fail('OBRIGATORIO', 'Preencha: Valor período');
  const t = now();
  const row = { company_id: cid, [spec.parent]: ctx.parentId, ...data, created_at: t, ...(kind === 'itens' ? { updated_at: t } : {}) };
  emBrancoViraPadrao(spec.table, row);
  const cols = Object.keys(row);
  const id = Number(db.prepare(`INSERT INTO ${spec.table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...Object.values(row)).lastInsertRowid);
  if (kind === 'pagamentos' && data.principal) db.prepare('UPDATE fm_payments SET principal = 0 WHERE master_id = ? AND id <> ?').run(ctx.master.id, id);
  history(cid, ctx.master.id, `${kind}_incluido`, spec.label, u.id);
  audit(cid, who(u), `fleet.${kind}_incluido`, spec.table, id, { master: ctx.master.id });
  return masterDetail(cid, actor, ctx.master.id);
}
export function updateChild(cid, actor, kind, childId, b = {}) {
  const spec = CHILDREN[kind];
  if (!spec) throw notFound();
  const u = P.editar(actor);
  const r = db.prepare(`SELECT * FROM ${spec.table} WHERE id = ? AND company_id = ?`).get(Number(childId), cid);
  if (!r) throw notFound();
  const ctx = parentMaster(cid, actor, spec, r[spec.parent]);
  if (TERMINAL.has(ctx.master.status)) throw fail('SITUACAO', 'Contrato master finalizado: não pode ser alterado', 409);
  const data = cleanAll(spec.fields, b);
  if ((kind === 'pessoas' || kind === 'grupo') && data.doc && data.doc !== r.doc) carteiraPorDoc(cid, actor, data.doc, 'incluir este cliente no contrato master'); // 199 (P-197c)
  if (kind === 'veiculos') { delete data.plate; }
  if (kind === 'pagamentos' && data.card_last4 != null) childPrepare(cid, kind, data, ctx, b);
  if (kind === 'itens' && data.tariff_id) childPrepare(cid, kind, data, ctx, b);
  for (const f of spec.fields) if (f.required && f.col in data && (data[f.col] == null || data[f.col] === '')) throw fail('OBRIGATORIO', `Preencha: ${f.label}`);
  if (!Object.keys(data).length) return masterDetail(cid, actor, ctx.master.id);
  if (kind === 'itens') data.updated_at = now();
  emBrancoViraPadrao(spec.table, data);
  db.prepare(`UPDATE ${spec.table} SET ${Object.keys(data).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(data), r.id);
  if (kind === 'pagamentos' && data.principal) db.prepare('UPDATE fm_payments SET principal = 0 WHERE master_id = ? AND id <> ?').run(ctx.master.id, r.id);
  history(cid, ctx.master.id, `${kind}_editado`, spec.label, u.id);
  audit(cid, who(u), `fleet.${kind}_editado`, spec.table, r.id, { campos: Object.keys(data) });
  return masterDetail(cid, actor, ctx.master.id);
}
export function removeChild(cid, actor, kind, childId) {
  const spec = CHILDREN[kind];
  if (!spec) throw notFound();
  const u = P.editar(actor);
  const r = db.prepare(`SELECT * FROM ${spec.table} WHERE id = ? AND company_id = ?`).get(Number(childId), cid);
  if (!r) throw notFound();
  const ctx = parentMaster(cid, actor, spec, r[spec.parent]);
  if (TERMINAL.has(ctx.master.status)) throw fail('SITUACAO', 'Contrato master finalizado: não pode ser alterado', 409);
  if (kind === 'itens' && db.prepare('SELECT 1 FROM fm_contracts WHERE item_id = ?').get(r.id)) throw fail('TEM_CONTRATOS', 'Este item já tem contratinhos gerados', 409);
  if (kind === 'veiculos' && db.prepare('SELECT 1 FROM fm_contracts WHERE item_vehicle_id = ?').get(r.id)) throw fail('TEM_CONTRATOS', 'Esta placa já tem contratinho gerado: use Substituir no contratinho', 409);
  if (kind === 'itens') { db.prepare('DELETE FROM fm_item_services WHERE item_id = ?').run(r.id); db.prepare('DELETE FROM fm_item_vehicles WHERE item_id = ?').run(r.id); }
  db.prepare(`DELETE FROM ${spec.table} WHERE id = ?`).run(r.id); // linha de cadastro ainda sem efeito financeiro; a trilha fica no histórico/auditoria
  history(cid, ctx.master.id, `${kind}_removido`, `${spec.label}: ${JSON.stringify(r).slice(0, 300)}`, u.id);
  audit(cid, who(u), `fleet.${kind}_removido`, spec.table, r.id, { master: ctx.master.id });
  return masterDetail(cid, actor, ctx.master.id);
}

// ------------------------------------------------------------------ anexos
const MAX_FILE = 10 * 1024 * 1024;
export function addAttachment(cid, actor, masterId, file) {
  const u = P.editar(actor);
  const m = masterRow(cid, actor, masterId);
  if (!file?.buffer?.length) throw fail('ARQUIVO', 'Escolha um arquivo');
  if (file.buffer.length > MAX_FILE) throw fail('ARQUIVO_GRANDE', 'O arquivo passa de 10 MB');
  const mime = sniffMime(file.buffer);
  if (!mime) throw fail('ARQUIVO_INVALIDO', 'Envie PDF ou imagem (JPG, PNG)');
  fs.mkdirSync(DIR, { recursive: true });
  const name = `${crypto.randomBytes(12).toString('hex')}.bin`;
  fs.writeFileSync(path.join(DIR, name), encrypt(file.buffer, `fleet-master:${name}`));
  const id = Number(db.prepare('INSERT INTO fm_attachments (company_id, master_id, file, file_name, mime, size, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(cid, m.id, name, txt(file.originalname, 120) || 'anexo', mime, file.buffer.length, u.id, now()).lastInsertRowid);
  history(cid, m.id, 'anexo', txt(file.originalname, 120), u.id);
  audit(cid, who(u), 'fleet.anexo', 'fm_attachment', id, { master: m.id });
  return masterDetail(cid, actor, m.id);
}
export function readAttachment(cid, actor, attId) {
  const u = P.ver(actor);
  const a = db.prepare('SELECT * FROM fm_attachments WHERE id = ? AND company_id = ?').get(Number(attId), cid);
  if (!a) throw notFound('Anexo não encontrado');
  masterRow(cid, actor, a.master_id);
  const full = path.join(DIR, path.basename(a.file));
  if (!fs.existsSync(full)) throw notFound('Arquivo não encontrado');
  audit(cid, who(u), 'fleet.anexo_baixado', 'fm_attachment', a.id, null);
  return { buffer: decrypt(fs.readFileSync(full), `fleet-master:${a.file}`), name: a.file_name, mime: a.mime };
}

// ------------------------------------------------------------------ contratinhos
function pendencias(c) {
  const p = [];
  if (c.status === 'aberto' && !c.moved_out_at) p.push('Pend. movimentação');
  if (c.status === 'aberto' && c.end_at < nowLocal() && !c.billing_id) p.push('Pend. faturamento');
  if (c.status === 'fechado' && !c.billing_id) p.push('Pend. faturamento');
  if (c.billing_id && c.status !== 'faturado') p.push('Rascunho aguardando aprovação');
  return p;
}
function decorateContract(c) {
  return { ...c, status_label: CONTRACT_STATUS[c.status], pendencias: pendencias(c), calc: json(c.calc_json, null), close: json(c.close_json, null), calc_json: undefined, close_json: undefined };
}
function contractRow(cid, actor, id) {
  const c = db.prepare('SELECT * FROM fm_contracts WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!c) throw notFound('Contratinho não encontrado');
  const m = masterRow(cid, actor, c.master_id);
  return { c, m };
}
export function contractDetail(cid, actor, id) {
  P.ver(actor);
  const { c, m } = contractRow(cid, actor, id);
  return {
    ...decorateContract(c), master: { id: m.id, number: m.number, description: m.description, customer_name: m.customer_name, customer_doc: m.customer_doc, status: m.status, renewal_type: m.renewal_type },
    billings: db.prepare(`SELECT b.id, b.number, b.kind, b.doc_type, b.status, b.issue_date, b.total_cents, b.invoice_id, b.doc_number, bc.cents FROM fm_billing_contracts bc JOIN fm_billings b ON b.id = bc.billing_id WHERE bc.contract_id = ? ORDER BY b.id`).all(c.id)
      .map((x) => ({ ...x, kind_label: BILLING_KIND[x.kind], doc_label: DOC_TYPES[x.doc_type] })),
    substitutions: db.prepare('SELECT * FROM fm_substitutions WHERE contract_id = ? ORDER BY id').all(c.id),
    services: c.item_id ? db.prepare('SELECT * FROM fm_item_services WHERE item_id = ?').all(c.item_id) : [],
    people: db.prepare('SELECT * FROM fm_people WHERE master_id = ?').all(m.id),
  };
}

export function listContracts(cid, actor, f = {}, { teto = 1000 } = {}) { // 219: teto 0 = todos (planilha)
  P.ver(actor);
  const sc = unitClause(scopeOf(actor, cid), 'm.unit_id');
  const args = [cid];
  let where = 'c.company_id = ? AND m.deleted_at IS NULL';
  if (f.status && CONTRACT_STATUS[f.status]) { where += ' AND c.status = ?'; args.push(f.status); }
  if (f.master_id) { where += ' AND c.master_id = ?'; args.push(Number(f.master_id)); }
  if (f.master_number) { where += ' AND m.number = ?'; args.push(Number(f.master_number)); }
  if (f.customer) { const sa = contemSemAcento(['m.customer_name'], txt(f.customer, 80)); where += ` AND (m.customer_name LIKE ? OR m.customer_doc = ? OR ${sa.sql})`; args.push(`%${txt(f.customer, 80)}%`, digits(f.customer) || '-', ...sa.args); } // 220 (P-219d)
  if (f.plate) { where += ' AND c.plate = ?'; args.push(plateNorm(f.plate)); }
  if (f.end_to) { const d = C.normDt(f.end_to, '23:59'); if (d) { where += ' AND c.end_at <= ?'; args.push(d); } }
  if (f.entity_id) { where += ' AND m.entity_id = ?'; args.push(Number(f.entity_id)); }
  if (f.kind && ['fleet', 'caas'].includes(f.kind)) { where += ' AND m.kind = ?'; args.push(f.kind); }
  if (f.pending === '1') where += " AND c.status IN ('aberto','fechado') AND c.billing_id IS NULL";
  const rows = comTeto(`SELECT c.*, m.number AS master_number, m.description AS master_description, m.customer_name, m.customer_doc, m.entity_id, m.kind AS master_kind
    FROM fm_contracts c JOIN fm_masters m ON m.id = c.master_id WHERE ${where}${sc.sql} ORDER BY m.number DESC, c.seq DESC`, [...args, ...sc.args], teto); // 219 (P-215a)
  return levarTeto(rows, rows.map((c) => { const e = entityOf(cid, c.entity_id); return { ...decorateContract(c), entity_name: e ? (e.fantasia || e.razao) : null }; }));
}

/** Gerar contratos (manual 19): 1º contratinho de cada placa escolhida. Aceita datas passadas (contratos em andamento vindos do LOCAVIA). */
export function generateContracts(cid, actor, masterId, b = {}) {
  const u = P.editar(actor);
  const m = masterRow(cid, actor, masterId);
  if (!['aberto', 'em_assinatura', 'em_vigencia'].includes(m.status)) throw fail('SITUACAO', `Contrato master ${MASTER_STATUS[m.status]}: não gera contratos`, 409);
  assertNotBlocked(cid, m.customer_doc, 'gerar novos contratos');
  const start = C.normDt(b.start_at);
  if (!start) throw fail('DATA', 'Informe a data/hora de início do 1º contrato');
  let end = b.end_at ? C.normDt(b.end_at) : C.periodEnd(start, m.renewal_type, m.renewal_days, { alongar: truthy(b.alongar) });
  if (!end || C.cmp(end, start) <= 0) throw fail('DATA', 'O término do 1º contrato precisa ser depois do início');
  const ids = (Array.isArray(b.vehicles) ? b.vehicles : []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (!ids.length) throw fail('VEICULOS', 'Escolha pelo menos uma placa (aba Veículos)');
  const genMove = truthy(b.gerar_movimentacao);
  const moveAt = genMove ? C.normDt(b.movement_at) : null;
  if (genMove && !moveAt) throw fail('DATA', 'Informe a data/hora da movimentação');
  const available = b.available_at ? C.normDt(b.available_at) : null;
  const delivered = b.delivered_at ? C.normDt(b.delivered_at) : null;
  const validityN = b.validity === undefined || b.validity === '' ? null : Number(b.validity);
  if (validityN != null && !(Number.isInteger(validityN) && validityN > 0)) throw fail('VIGENCIA', 'Vigência inválida');
  const created = [];
  const frota = genMove ? requireFrota() : null;
  db.transaction(() => {
    for (const vid of ids) {
      const iv = db.prepare('SELECT v.*, i.master_id, i.model_name, i.period_cents, i.km_cents, i.franchise_km, i.extra_hour_cents FROM fm_item_vehicles v JOIN fm_items i ON i.id = v.item_id WHERE v.id = ? AND v.company_id = ?').get(vid, cid);
      if (!iv || iv.master_id !== m.id) throw fail('VEICULOS', 'Placa não pertence a este contrato master');
      if (db.prepare('SELECT 1 FROM fm_contracts WHERE item_vehicle_id = ? AND status <> ?').get(iv.id, 'cancelado')) throw fail('JA_GERADO', `A placa ${iv.plate} já tem contrato gerado`, 409);
      const seq = (db.prepare('SELECT MAX(seq) FROM fm_contracts WHERE master_id = ?').pluck().get(m.id) || 0) + 1;
      const vehicleId = iv.vehicle_id || vehicleIdByPlate(cid, iv.plate) || null;
      let startKm = b.start_km != null && b.start_km !== '' && ids.length === 1 ? Number(b.start_km) : null;
      if (startKm == null && vehicleId) startKm = db.prepare('SELECT km FROM fleet_vehicles WHERE id = ?').pluck().get(vehicleId) ?? null;
      const t = now();
      const cIdN = Number(db.prepare(`INSERT INTO fm_contracts (company_id, master_id, item_id, item_vehicle_id, seq, vehicle_id, plate, model_name, start_at, end_at, status,
          period_cents, km_cents, franchise_km, extra_hour_cents, discount_pct_e2, driver_name, driver_doc, available_at, delivered_at, start_km, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'aberto', ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(cid, m.id, iv.item_id, iv.id, seq, vehicleId, iv.plate, iv.model_name, start, end, iv.period_cents || 0, iv.km_cents || 0, iv.franchise_km || 0, iv.extra_hour_cents || 0,
          iv.driver_name, iv.driver_doc, available || iv.available_at, delivered || iv.delivered_at, startKm, u.id, t, t).lastInsertRowid);
      if (genMove) moveOut(cid, actor, cIdN, { at: moveAt, km: startKm, frota });
      history(cid, m.id, 'contrato_gerado', `Contratinho ${seq} — ${iv.plate} (${brDt(start)} a ${brDt(end)})`, u.id, cIdN);
      created.push(cIdN);
    }
    const upd = { status: m.status === 'aberto' ? 'em_vigencia' : m.status };
    if (!m.start_date) upd.start_date = start.slice(0, 10);
    if (!m.end_date && validityN) upd.end_date = computeEnd(start.slice(0, 10), validityN, b.validity_unit === 'dias' ? 'dias' : 'meses');
    db.prepare(`UPDATE fm_masters SET ${Object.keys(upd).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(upd), now(), m.id);
  })();
  audit(cid, who(u), 'fleet.contratos_gerados', 'fm_master', m.id, { contratos: created });
  return { created, master: masterDetail(cid, actor, m.id) };
}

let frotaMod = null;
export async function loadFrota() { frotaMod = await import('../frota/store.js'); return frotaMod; }
function requireFrota() { if (!frotaMod) throw fail('FROTA', 'Módulo de frota indisponível', 500); return frotaMod; }

/** Movimentação de saída (entrega ao cliente): km e combustível; com carro cadastrado na Frota, registra a saída lá também. */
function moveOut(cid, actor, contractId, { at, km = null, fuel = null, frota = null }) {
  const c = db.prepare('SELECT c.*, m.customer_name, m.customer_doc, m.customer_phone, m.number AS mnum FROM fm_contracts c JOIN fm_masters m ON m.id = c.master_id WHERE c.id = ?').get(contractId);
  let useId = null;
  if (c.vehicle_id && (frota || frotaMod)) {
    const f = frota || frotaMod;
    const open = db.prepare('SELECT id FROM fleet_uses WHERE vehicle_id = ? AND returned_at IS NULL AND kind <> ?').get(c.vehicle_id, 'reserva');
    if (!open) {
      f.startUse(cid, actor, c.vehicle_id, { kind: 'locacao', start_date: at.slice(0, 10), customer_name: c.customer_name, doc: c.customer_doc, phone: c.customer_phone || '', km_out: km ?? undefined, contract_ref: `FM ${c.mnum}/${c.seq}` }, { semEvento: false });
      useId = db.prepare('SELECT id FROM fleet_uses WHERE vehicle_id = ? AND returned_at IS NULL ORDER BY id DESC').pluck().get(c.vehicle_id) || null;
    } else useId = open.id;
  }
  db.prepare('UPDATE fm_contracts SET moved_out_at = ?, start_km = COALESCE(?, start_km), fuel_out = COALESCE(?, fuel_out), fleet_use_id = COALESCE(?, fleet_use_id), updated_at = ? WHERE id = ?')
    .run(at, km, fuel, useId, now(), contractId);
}

/** Movimentar veículo: tipo 'saida' (entrega) ou 'entrada' (devolução do cliente: data/hora, hodômetro, combustível). */
export function moveVehicle(cid, actor, id, b = {}) {
  const u = P.editar(actor);
  const { c, m } = contractRow(cid, actor, id);
  if (c.status !== 'aberto') throw fail('SITUACAO', 'Só contratinho aberto é movimentado', 409);
  const at = C.normDt(b.at);
  if (!at) throw fail('DATA', 'Informe a data/hora da movimentação');
  const km = b.km === undefined || b.km === '' ? null : Number(b.km);
  if (km != null && !(Number.isInteger(km) && km >= 0)) throw fail('KM', 'Hodômetro inválido');
  const fuel = b.fuel ? String(b.fuel) : null;
  if (fuel && !FUEL_LEVELS[fuel]) throw fail('COMBUSTIVEL', 'Nível de combustível inválido');
  if (b.tipo === 'entrada') {
    if (km == null) throw fail('KM', 'Informe o hodômetro na devolução');
    if (c.start_km != null && km < c.start_km) throw fail('KM', `O hodômetro (${km}) é menor que o da saída (${c.start_km})`);
    if (C.cmp(at, c.start_at) < 0) throw fail('DATA', 'A devolução é antes do início do contratinho');
    if (c.fleet_use_id && frotaMod) {
      const open = db.prepare('SELECT id FROM fleet_uses WHERE id = ? AND returned_at IS NULL').get(c.fleet_use_id);
      if (open) frotaMod.endUse(cid, actor, open.id, { returned_at: at.slice(0, 10), km_in: km, notes: `Contrato master ${m.number}/${c.seq}` });
    }
    db.prepare('UPDATE fm_contracts SET returned_at = ?, return_km = ?, return_fuel = ?, updated_at = ? WHERE id = ?').run(at, km, fuel, now(), c.id);
    history(cid, m.id, 'movimentacao_entrada', `${c.plate}: ${brDt(at)}, ${km} km${fuel ? `, ${fuel}` : ''}`, u.id, c.id);
  } else {
    if (c.moved_out_at) throw fail('JA_MOVIMENTADO', 'A saída deste contratinho já foi registrada', 409);
    moveOut(cid, actor, c.id, { at, km, fuel });
    history(cid, m.id, 'movimentacao_saida', `${c.plate}: ${brDt(at)}${km != null ? `, ${km} km` : ''}`, u.id, c.id);
  }
  audit(cid, who(u), 'fleet.movimentacao', 'fm_contract', c.id, { tipo: b.tipo === 'entrada' ? 'entrada' : 'saida', km });
  return contractDetail(cid, actor, c.id);
}

/** Editar contratinho aberto (sem rascunho/fatura em andamento). */
export function updateContract(cid, actor, id, b = {}) {
  const u = P.editar(actor);
  const { c, m } = contractRow(cid, actor, id);
  if (c.status !== 'aberto' || c.billing_id) throw fail('SITUACAO', 'Só contratinho aberto e sem rascunho de fatura pode ser editado', 409);
  const data = cleanAll(CONTRACT_FIELDS, b);
  const s = data.start_at || c.start_at; const e = data.end_at || c.end_at;
  if (C.cmp(e, s) <= 0) throw fail('DATA', 'O término precisa ser depois do início');
  if ('discount_pct_e2' in data || 'discount_cents' in data) {
    const pctTotal = (m.discount_pct_e2 || 0) + (data.discount_pct_e2 ?? c.discount_pct_e2 ?? 0);
    const period = data.period_cents ?? c.period_cents;
    const cents = data.discount_cents ?? c.discount_cents ?? 0;
    checkDiscount(cid, actor, pctTotal + (period > 0 ? Math.round((cents * 10000) / period) : 0), { entity: 'fm_contract', id: c.id });
  }
  if (!Object.keys(data).length) return contractDetail(cid, actor, c.id);
  data.calc_json = null; data.calc_total_cents = null; data.calc_at = null; data.franchise_km_eff = null; data.cycle_closed_at = null; data.updated_at = now();
  db.prepare(`UPDATE fm_contracts SET ${Object.keys(data).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(data), c.id);
  history(cid, m.id, 'contrato_editado', Object.keys(data).filter((k) => !/^calc|cycle|updated/.test(k)).join(', '), u.id, c.id);
  audit(cid, who(u), 'fleet.contrato_editado', 'fm_contract', c.id, { campos: Object.keys(data) });
  return contractDetail(cid, actor, c.id);
}

/** Atualizar preço do combustível (centavos por litro) — usado na cobrança de combustível do encerramento. */
export function setFuelPrice(cid, actor, id, b = {}) {
  const u = P.editar(actor);
  const { c, m } = contractRow(cid, actor, id);
  const v = Number(b.fuel_price_cents);
  if (!(Number.isInteger(v) && v > 0)) throw fail('VALOR', 'Informe o preço do litro (em centavos)');
  db.prepare('UPDATE fm_contracts SET fuel_price_cents = ?, updated_at = ? WHERE id = ?').run(v, now(), c.id);
  history(cid, m.id, 'preco_combustivel', brl(v), u.id, c.id);
  audit(cid, who(u), 'fleet.preco_combustivel', 'fm_contract', c.id, { cents: v });
  return contractDetail(cid, actor, c.id);
}

/** Substituir a placa do contratinho (mesmo após a abertura). Fica registrado com km de cada carro e o motivo. */
export function substituteVehicle(cid, actor, id, b = {}) {
  const u = P.editar(actor);
  const { c, m } = contractRow(cid, actor, id);
  if (c.status !== 'aberto') throw fail('SITUACAO', 'Só contratinho aberto pode trocar de carro', 409);
  const plate = plateNorm(b.plate);
  if (!/^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(plate)) throw fail('PLACA', 'Placa nova inválida');
  if (plate === c.plate) throw fail('PLACA', 'A placa nova é igual à atual');
  const reason = txt(b.reason, 500);
  if (reason.length < 5) throw fail('MOTIVO', 'Informe o motivo da substituição');
  const at = C.normDt(b.at) || nowLocal();
  const oldKm = b.old_km === undefined || b.old_km === '' ? null : Number(b.old_km);
  const newKm = b.new_km === undefined || b.new_km === '' ? null : Number(b.new_km);
  for (const [k, v] of [['old_km', oldKm], ['new_km', newKm]]) if (v != null && !(Number.isInteger(v) && v >= 0)) throw fail('KM', `${k === 'old_km' ? 'Km do carro que sai' : 'Km do carro que entra'} inválido`);
  if (oldKm != null && c.start_km != null && oldKm < c.start_km) throw fail('KM', 'O km do carro que sai é menor que o da saída');
  const newVid = vehicleIdByPlate(cid, plate) || null;
  db.transaction(() => {
    // km rodado do carro que sai entra no "km de partida" ajustado do contrato: start_km novo = new_km − (old_km − start_km)
    let startKm = c.start_km;
    if (newKm != null) startKm = oldKm != null && c.start_km != null ? newKm - (oldKm - c.start_km) : newKm;
    if (c.fleet_use_id && frotaMod) {
      const open = db.prepare('SELECT id FROM fleet_uses WHERE id = ? AND returned_at IS NULL').get(c.fleet_use_id);
      if (open) frotaMod.endUse(cid, actor, open.id, { returned_at: at.slice(0, 10), km_in: oldKm ?? undefined, notes: `Substituído no contrato master ${m.number}/${c.seq}` });
    }
    // 195 (P-191a): a troca guarda a locação da Frota do carro que sai — a trava de avaria em dobro continua enxergando a devolução dele
    db.prepare('INSERT INTO fm_substitutions (company_id, contract_id, old_plate, old_vehicle_id, old_km, new_plate, new_vehicle_id, new_km, at, reason, created_by, created_at, old_fleet_use_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(cid, c.id, c.plate, c.vehicle_id, oldKm, plate, newVid, newKm, at, reason, u.id, now(), c.fleet_use_id || null);
    db.prepare('UPDATE fm_contracts SET plate = ?, vehicle_id = ?, start_km = ?, fleet_use_id = NULL, updated_at = ? WHERE id = ?').run(plate, newVid, startKm, now(), c.id);
    if (c.moved_out_at && newVid && frotaMod) {
      moveOut(cid, actor, c.id, { at, km: newKm });
      // 208: a saída do carro novo na Frota leva o hodômetro DELE (km: newKm), mas o km de partida do CONTRATO é o
      // ajustado acima — sem isto a movimentação regravava start_km = newKm e o km rodado pelo carro que saiu sumia
      // da medição do mês (km excedente cobrado a menos).
      if (startKm != null) db.prepare('UPDATE fm_contracts SET start_km = ? WHERE id = ?').run(startKm, c.id);
    }
    if (c.item_vehicle_id) db.prepare('UPDATE fm_item_vehicles SET plate = ?, vehicle_id = ? WHERE id = ?').run(plate, newVid, c.item_vehicle_id);
  })();
  history(cid, m.id, 'substituicao', `${c.plate} → ${plate}: ${reason}`, u.id, c.id);
  audit(cid, who(u), 'fleet.substituicao', 'fm_contract', c.id, { de: c.plate, para: plate });
  return contractDetail(cid, actor, c.id);
}

/** Cancelar contratinho (Cancelar/Deletar do LOCAVIA): sem fatura emitida. */
export function cancelContract(cid, actor, id, b = {}) {
  const u = P.encerrar(actor);
  const { c, m } = contractRow(cid, actor, id);
  if (c.status === 'faturado' || c.status === 'cancelado') throw fail('SITUACAO', `Contratinho ${CONTRACT_STATUS[c.status]} não pode ser cancelado`, 409);
  if (c.billing_id) throw fail('RASCUNHO', 'Há rascunho de fatura para este contratinho: descarte-o antes', 409);
  if (db.prepare("SELECT 1 FROM fm_billing_contracts bc JOIN fm_billings b ON b.id = bc.billing_id WHERE bc.contract_id = ? AND b.status = 'emitida'").get(c.id)) throw fail('FATURADO', 'Este contratinho já tem fatura (antecipada) emitida: cancele a fatura no Faturamento antes', 409);
  const reason = txt(b.reason, 500);
  if (reason.length < 5) throw fail('MOTIVO', 'Informe o motivo do cancelamento');
  db.prepare("UPDATE fm_contracts SET status = 'cancelado', cancel_reason = ?, cancelled_at = ?, cancelled_by = ?, updated_at = ? WHERE id = ?").run(reason, now(), u.id, now(), c.id);
  if (c.renewed_from_id) db.prepare('UPDATE fm_contracts SET renewed_to_id = NULL WHERE id = ?').run(c.renewed_from_id);
  history(cid, m.id, 'contrato_cancelado', `${c.seq} — ${reason}`, u.id, c.id);
  audit(cid, who(u), 'fleet.contrato_cancelado', 'fm_contract', c.id, { motivo: reason });
  return contractDetail(cid, actor, c.id);
}

// ------------------------------------------------------------------ cálculo e encerramento
function clean$list(list, label) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 50).map((x, i) => {
    const description = txt(x?.description, 160);
    const cents = Number(x?.cents);
    if (!description) throw fail('ITEM', `${label} ${i + 1}: descreva`);
    if (!(Number.isInteger(cents) && cents > 0)) throw fail('ITEM', `${label} ${i + 1}: valor inválido`);
    return { description, cents };
  });
}

/** Monta as linhas de cobrança do contratinho (não grava). km: hodômetro de fim do ciclo (opcional). */
export function computeContract(cid, c, m, { km = null } = {}) {
  const lines = [];
  const close = json(c.close_json, null);
  const until = close?.returned_at || null;
  const pc = C.periodCharge(c, { renewal_type: m.renewal_type, prorata_base: m.prorata_base, until });
  const periodLabel = m.detail_periods ? ` (${brDt(c.start_at)} a ${brDt(until && C.cmp(until, c.end_at) < 0 ? until : c.end_at)})` : '';
  lines.push({ kind: 'locacao', description: `Locação ${c.plate} — contrato ${m.number}/${c.seq}${periodLabel}${pc.full ? '' : ` — ${pc.days} diária(s) pró-rata`}`, cents: pc.cents, rule: pc.rule, days: pc.days });
  const discPct = (Number(m.discount_pct_e2) || 0) + (Number(c.discount_pct_e2) || 0);
  if (discPct > 0) lines.push({ kind: 'desconto', description: `Desconto ${(discPct / 100).toFixed(2).replace('.', ',')}%`, cents: -Math.round((pc.cents * discPct) / 10000) });
  if (c.discount_cents > 0) lines.push({ kind: 'desconto', description: 'Desconto (valor)', cents: -Math.min(c.discount_cents, pc.cents) });
  // km
  let endKm = close?.return_km ?? (km != null ? Number(km) : null);
  if (endKm == null && c.vehicle_id) endKm = db.prepare('SELECT km FROM fleet_vehicles WHERE id = ?').pluck().get(c.vehicle_id) ?? null;
  // 178 (P-167b): no período cobrado pró-rata a franquia acompanha os dias cobrados, se a empresa usa "proporcional"
  const fr = C.franchiseForPeriod({ franchise_km: c.franchise_km, mode: getConfig(cid).km_franchise_partial, full: pc.full, days: pc.days, prorata_base: m.prorata_base, start_at: c.start_at });
  const kmr = C.kmCharge({ start_km: c.start_km, end_km: endKm, franchise_km: fr.km, km_cents: c.km_cents, carry_in: c.km_carry_in, accumulate: !!m.accumulate_km, charge_excess: !!m.charge_km_excess, defer: !!m.km_on_close });
  if (kmr.cents > 0) lines.push({ kind: 'locacao', description: `Km excedente: ${kmr.excess_km} km × ${brl(c.km_cents)} (rodou ${kmr.driven}, franquia ${kmr.franchise}${fr.proporcional ? ` — proporcional a ${fr.days} de ${fr.base_days} dias, de ${c.franchise_km} km` : ''}${kmr.carry_in ? ` + ${kmr.carry_in} acumulados` : ''})`, cents: kmr.cents });
  // serviços adicionais do item
  if (c.item_id) {
    for (const s of db.prepare('SELECT * FROM fm_item_services WHERE item_id = ?').all(c.item_id)) {
      const charged = db.prepare("SELECT COUNT(*) FROM fm_billing_contracts bc JOIN fm_billings b ON b.id = bc.billing_id, json_each(b.lines_json) j WHERE b.status = 'emitida' AND bc.contract_id IN (SELECT id FROM fm_contracts WHERE item_vehicle_id = ?) AND json_extract(j.value, '$.service_id') = ? AND json_extract(j.value, '$.contract_id') = bc.contract_id").pluck().get(c.item_vehicle_id, s.id);
      const r = C.serviceCharge({ ...s, times_charged: charged }, { period_cents: pc.cents, days: pc.days });
      if (r.charge) lines.push({ kind: 'despesa', group: 'diversos', service_id: s.id, description: `${s.description}${r.note ? ` (${r.note})` : ''}`, cents: r.cents });
    }
  }
  // encerramento
  if (close) {
    const daily = C.dailyCents(c.period_cents, m.prorata_base, c.start_at);
    if (C.cmp(close.returned_at, c.end_at) > 0) {
      const cfg = getConfig(cid);
      if (cfg.late_hours_rule === 'hora_extra' && c.extra_hour_cents > 0) {
        const h = C.hoursBetween(c.end_at, close.returned_at);
        lines.push({ kind: 'locacao', description: `Horas extras: ${h} h × ${brl(c.extra_hour_cents)}`, cents: h * c.extra_hour_cents });
      } else {
        const d = C.daysBetween(c.end_at, close.returned_at);
        lines.push({ kind: 'locacao', description: `Diárias após o término: ${d} × ${brl(Math.round(daily))}`, cents: Math.round(d * daily) });
      }
    }
    if (m.charge_daily_diff && close.prep_days > 0) lines.push({ kind: 'locacao', description: `Diferença da diária na devolução: ${close.prep_days} × ${brl(Math.round(daily))}`, cents: Math.round(close.prep_days * daily) });
    if (m.charge_fuel && close.fuel_liters > 0) {
      if (!(c.fuel_price_cents > 0)) throw fail('COMBUSTIVEL', 'Atualize o preço do combustível do contratinho antes de cobrar combustível', 409);
      lines.push({ kind: 'despesa', group: 'combustivel', description: `Combustível: ${close.fuel_liters} L × ${brl(c.fuel_price_cents)}`, cents: Math.round(close.fuel_liters * c.fuel_price_cents) });
    }
    if (m.charge_km_excess && m.km_on_close && close.return_km != null) {
      // km no encerramento: total rodado desde o 1º contratinho desta placa no master × franquia somada dos ciclos
      // 177: contratinho importado (migração) não tem "veículo do item": a cadeia é a do MESMO CARRO — antes juntava todos os importados do master
      // 178: ciclos anteriores valem pela franquia com que foram calculados (franchise_km_eff; vazio = inteira, como antes)
      const chain = c.item_vehicle_id != null
        ? db.prepare("SELECT id, start_km, franchise_km, franchise_km_eff FROM fm_contracts WHERE master_id = ? AND item_vehicle_id IS ? AND status <> 'cancelado' AND seq <= ? ORDER BY seq").all(m.id, c.item_vehicle_id, c.seq)
        : db.prepare("SELECT id, start_km, franchise_km, franchise_km_eff FROM fm_contracts WHERE master_id = ? AND item_vehicle_id IS NULL AND plate = ? AND status <> 'cancelado' AND seq <= ? ORDER BY seq").all(m.id, c.plate, c.seq);
      const first = chain.find((x) => x.start_km != null);
      if (first) {
        const allow = chain.reduce((s, x) => s + (x.id === c.id ? fr.km : (x.franchise_km_eff ?? x.franchise_km ?? 0)), 0);
        const driven = Math.max(0, close.return_km - first.start_km);
        const exc = allow > 0 ? Math.max(0, driven - allow) : 0;
        if (exc > 0) lines.push({ kind: 'locacao', description: `Km excedente no encerramento: ${exc} km × ${brl(c.km_cents)} (rodou ${driven}, franquia total ${allow})`, cents: Math.round(exc * c.km_cents) });
      }
    }
    // taxa administrativa (padrão 20%, decidido pelo dono em 21/12/2026) sobre avarias e repasses de custo (multas etc.)
    const base = [...(close.damages || []), ...(close.adds || []).filter((a) => a.repasse !== false)].reduce((s, x) => s + x.cents, 0);
    for (const d of close.damages || []) lines.push({ kind: 'despesa', group: 'diversos', description: `Avaria: ${d.description}`, cents: d.cents });
    for (const a of close.adds || []) lines.push({ kind: 'despesa', group: 'diversos', description: `Repasse de custo: ${a.description}`, cents: a.cents });
    const af = adminFeeOf(cid, m);
    const fee = C.adminFee(af.kind, af.value, base);
    if (fee > 0) lines.push({ kind: 'despesa', group: 'diversos', description: `Taxa administrativa${af.kind === 'pct' ? ` ${(af.value / 100).toFixed(2).replace('.', ',')}%` : ''} sobre avarias e repasses (${brl(base)})${af.padrao ? ' — padrão da empresa' : ''}`, cents: fee });
    for (const d of close.discounts || []) lines.push({ kind: 'desconto', description: `Desconto: ${d.description}`, cents: -d.cents });
  }
  const gross = lines.reduce((s, l) => s + l.cents, 0);
  const advanceLeft = Math.max(0, (c.advance_cents || 0) - (c.advance_used_cents || 0));
  const useAdv = Math.min(advanceLeft, Math.max(0, gross));
  if (useAdv > 0) lines.push({ kind: 'adiantamento', description: 'Adiantamento (fatura antecipada) abatido', cents: -useAdv });
  return { lines, total_cents: gross - useAdv, advance_used_cents: useAdv, period: pc, km: { ...kmr, end_km: endKm, franchise_contract: Number(c.franchise_km) || 0, franchise_rule: fr.proporcional ? 'proporcional' : 'inteira', franchise_base_days: fr.base_days } };
}

/** Calcular (Faturar Contrato Master): grava o cálculo nos contratinhos escolhidos. */
export function calculate(cid, actor, b = {}) {
  const u = P.faturar(actor);
  const ids = (Array.isArray(b.contracts) ? b.contracts : []).map(Number).filter((n) => n > 0);
  if (!ids.length) throw fail('CONTRATOS', 'Escolha os contratinhos');
  const kmBy = b.km || {};
  const out = [];
  db.transaction(() => {
    for (const id of ids) {
      const { c, m } = contractRow(cid, actor, id);
      if (!['aberto', 'fechado'].includes(c.status)) throw fail('SITUACAO', `Contratinho ${m.number}/${c.seq} está ${CONTRACT_STATUS[c.status]}`, 409);
      if (c.billing_id) throw fail('RASCUNHO', `Contratinho ${m.number}/${c.seq} já tem rascunho de fatura`, 409);
      if (c.cycle_closed_at) throw fail('FECHADO', `Contratinho ${m.number}/${c.seq} está fechado para faturar: reabra para recalcular`, 409);
      const r = computeContract(cid, c, m, { km: kmBy[id] });
      db.prepare('UPDATE fm_contracts SET calc_json = ?, calc_total_cents = ?, calc_at = ?, calc_by = ?, end_km = ?, km_carry_out = ?, franchise_km_eff = ?, updated_at = ? WHERE id = ?')
        .run(JSON.stringify(r), r.total_cents, now(), u.id, r.km.end_km ?? null, r.km.carry_out ?? null, r.km.franchise, now(), c.id);
      history(cid, m.id, 'calculado', `${c.seq}: ${brl(r.total_cents)}`, u.id, c.id);
      out.push({ id: c.id, total_cents: r.total_cents, lines: r.lines });
    }
  })();
  audit(cid, who(u), 'fleet.calcular', 'fm_contract', ids.join(','), { contratos: ids.length });
  return { calculated: out };
}

/** Fechar (para faturar) / Reabrir — trava ou destrava o cálculo do ciclo. */
export function closeCycle(cid, actor, b = {}, reopen = false) {
  const u = P.faturar(actor);
  const ids = (Array.isArray(b.contracts) ? b.contracts : []).map(Number).filter((n) => n > 0);
  if (!ids.length) throw fail('CONTRATOS', 'Escolha os contratinhos');
  db.transaction(() => {
    for (const id of ids) {
      const { c, m } = contractRow(cid, actor, id);
      if (c.billing_id) throw fail('RASCUNHO', `Contratinho ${m.number}/${c.seq} já tem rascunho de fatura: descarte-o antes`, 409);
      if (reopen) {
        if (!c.cycle_closed_at) continue;
        db.prepare('UPDATE fm_contracts SET cycle_closed_at = NULL, cycle_closed_by = NULL, updated_at = ? WHERE id = ?').run(now(), c.id);
        history(cid, m.id, 'ciclo_reaberto', String(c.seq), u.id, c.id);
      } else {
        if (!c.calc_at) throw fail('SEM_CALCULO', `Calcule o contratinho ${m.number}/${c.seq} antes de fechar`, 409);
        db.prepare('UPDATE fm_contracts SET cycle_closed_at = ?, cycle_closed_by = ?, updated_at = ? WHERE id = ?').run(now(), u.id, now(), c.id);
        history(cid, m.id, 'ciclo_fechado', `${c.seq}: ${brl(c.calc_total_cents)}`, u.id, c.id);
        // 208: a medição fechada traz o hodômetro lido do carro; o km do cadastro da Frota acompanha (só para cima,
        // como na devolução). Antes o carro do Fleet ficava meses com o km da entrega e a revisão por km não avisava.
        if (c.vehicle_id && c.end_km != null && frotaMod?.bumpKm) {
          const v = db.prepare('SELECT id, km FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(c.vehicle_id, cid);
          if (v) frotaMod.bumpKm(v, c.end_km);
        }
      }
    }
  })();
  audit(cid, who(u), reopen ? 'fleet.reabrir_ciclo' : 'fleet.fechar_ciclo', 'fm_contract', ids.join(','), null);
  return { ok: true, contracts: ids };
}

function cleanClose(b, c) {
  const returned = C.normDt(b.returned_at) || c.returned_at;
  if (!returned) throw fail('DATA', 'Faça a movimentação de entrada (ou informe a data/hora da devolução)');
  if (C.cmp(returned, c.start_at) < 0) throw fail('DATA', 'A devolução é antes do início do contratinho');
  const km = b.return_km === undefined || b.return_km === '' ? c.return_km : Number(b.return_km);
  if (km == null || !(Number.isInteger(km) && km >= 0)) throw fail('KM', 'Informe o hodômetro da devolução');
  if (c.start_km != null && km < c.start_km) throw fail('KM', `O hodômetro (${km}) é menor que o da saída (${c.start_km})`);
  const reason = txt(b.reason, 300);
  if (reason.length < 3) throw fail('MOTIVO', 'Informe o motivo de encerramento');
  const num = (v, label, max = 100000) => { if (v === undefined || v === '' || v === null) return 0; const n = Number(v); if (!(Number.isFinite(n) && n >= 0 && n <= max)) throw fail('CAMPO_INVALIDO', `${label} inválido`); return n; };
  return {
    returned_at: returned, return_km: km, return_fuel: b.return_fuel && FUEL_LEVELS[b.return_fuel] ? b.return_fuel : c.return_fuel || null, reason,
    fuel_liters: num(b.fuel_liters, 'Litros de combustível', 500), prep_days: Math.round(num(b.prep_days, 'Dias de preparação', 60)),
    damages: clean$list(b.damages, 'Avaria'), adds: clean$list(b.adds, 'Adicional'), discounts: clean$list(b.discounts, 'Desconto'),
    payments: (Array.isArray(b.payments) ? b.payments : []).slice(0, 10).map((p) => ({ method: PAY_METHODS[p?.method] ? p.method : 'outro', cents: Math.max(0, Math.round(Number(p?.cents) || 0)) })),
    notes: longTxt(b.notes, 2000),
  };
}
/** 191 (P-184d): avaria com valor no encerramento é recusada (409) quando a vistoria desta locação já tem rascunho ou cobrança de avaria. */
function travaAvaria191(cid, c, close) {
  if ((close.damages || []).some((d) => d.cents > 0)) travarAvariaNoContratinho(cid, c, 'encerre o contratinho'); // 195 (P-191a): todas as locações do contratinho (carro atual e substituídos)
}
/** Simular o encerramento (3º passo do manual 01): mostra o resumo sem gravar. */
export function simulateClose(cid, actor, id, b = {}) {
  P.encerrar(actor);
  const { c, m } = contractRow(cid, actor, id);
  if (c.status !== 'aberto') throw fail('SITUACAO', `Contratinho ${CONTRACT_STATUS[c.status]}`, 409);
  const close = cleanClose(b, c);
  travaAvaria191(cid, c, close);
  return computeContract(cid, { ...c, close_json: JSON.stringify(close) }, m);
}
/** Encerrar o contratinho: status "Fechado", pronto para faturar, não inicia novo ciclo. */
export function closeContract(cid, actor, id, b = {}) {
  const u = P.encerrar(actor);
  const { c, m } = contractRow(cid, actor, id);
  if (c.status !== 'aberto') throw fail('SITUACAO', `Contratinho ${CONTRACT_STATUS[c.status]}`, 409);
  if (c.billing_id) throw fail('RASCUNHO', 'Há rascunho de fatura (antecipada ou do ciclo) para este contratinho: aprove ou descarte antes', 409);
  const close = cleanClose(b, c);
  travaAvaria191(cid, c, close);
  const r = computeContract(cid, { ...c, close_json: JSON.stringify(close) }, m);
  const closeDisc = close.discounts.reduce((s, x) => s + x.cents, 0);
  const gross = r.lines.filter((l) => l.cents > 0).reduce((s, l) => s + l.cents, 0);
  if (closeDisc > 0) checkDiscount(cid, actor, gross > 0 ? Math.round((closeDisc * 10000) / gross) : 10000, { entity: 'fm_contract', id: c.id });
  // 195 (P-191a): gravação com trava de escrita (BEGIN IMMEDIATE) e a consulta da avaria REFEITA aqui dentro — se a
  // vistoria confirmou a cobrança no mesmo instante (outra tela ou outro processo), este encerramento é recusado; e o
  // UPDATE só vale se o contratinho ainda está aberto (dois encerramentos simultâneos: o segundo é recusado).
  db.transaction(() => {
    travaAvaria191(cid, c, close);
    if (c.fleet_use_id && frotaMod) {
      const open = db.prepare('SELECT id FROM fleet_uses WHERE id = ? AND returned_at IS NULL').get(c.fleet_use_id);
      if (open) frotaMod.endUse(cid, actor, open.id, { returned_at: close.returned_at.slice(0, 10), km_in: close.return_km, notes: `Encerramento contrato master ${m.number}/${c.seq}` });
    }
    const up = db.prepare(`UPDATE fm_contracts SET status = 'fechado', returned_at = ?, return_km = ?, return_fuel = ?, close_json = ?, close_reason = ?, closed_at = ?, closed_by = ?,
      calc_json = ?, calc_total_cents = ?, calc_at = ?, calc_by = ?, end_km = ?, km_carry_out = ?, franchise_km_eff = ?, cycle_closed_at = ?, cycle_closed_by = ?, updated_at = ? WHERE id = ? AND status = 'aberto'`)
      .run(close.returned_at, close.return_km, close.return_fuel, JSON.stringify(close), close.reason, now(), u.id, JSON.stringify(r), r.total_cents, now(), u.id, close.return_km, r.km.carry_out ?? null, r.km.franchise, now(), u.id, now(), c.id);
    if (!up.changes) throw fail('SITUACAO', 'Este contratinho já foi encerrado por outra pessoa. Atualize a tela.', 409);
  }).immediate();
  history(cid, m.id, 'encerrado', `${c.seq} — ${c.plate}: ${close.reason} (${brl(r.total_cents)})`, u.id, c.id);
  audit(cid, who(u), 'fleet.contrato_encerrado', 'fm_contract', c.id, { total_cents: r.total_cents, motivo: close.reason });
  return contractDetail(cid, actor, c.id);
}
/** Reabrir o contratinho encerrado — só se não houver faturamento (rascunho ou fatura). */
export function reopenContract(cid, actor, id) {
  const u = P.encerrar(actor);
  const { c, m } = contractRow(cid, actor, id);
  if (c.status !== 'fechado') throw fail('SITUACAO', 'Só contratinho fechado (encerrado) pode ser reaberto', 409);
  if (c.billing_id || c.invoiced_at) throw fail('FATURADO', 'Já existe faturamento para este contratinho: não pode ser reaberto', 409);
  // 180: fatura de despesa separada já emitida deste ciclo (a outra foi descartada) também impede reabrir
  if (db.prepare("SELECT 1 FROM fm_billing_contracts bc JOIN fm_billings b ON b.id = bc.billing_id WHERE bc.contract_id = ? AND b.status = 'emitida' AND b.kind <> 'antecipada'").get(c.id)) throw fail('FATURADO', 'Já existe fatura emitida deste ciclo: não pode ser reaberto', 409);
  db.prepare("UPDATE fm_contracts SET status = 'aberto', close_json = NULL, close_reason = NULL, closed_at = NULL, closed_by = NULL, calc_json = NULL, calc_total_cents = NULL, calc_at = NULL, franchise_km_eff = NULL, cycle_closed_at = NULL, updated_at = ? WHERE id = ?").run(now(), c.id);
  history(cid, m.id, 'reaberto', String(c.seq), u.id, c.id);
  audit(cid, who(u), 'fleet.contrato_reaberto', 'fm_contract', c.id, null);
  return contractDetail(cid, actor, c.id);
}

// ------------------------------------------------------------------ medição (cliente privado)
export function generateMeasurement(cid, actor, b = {}) {
  const u = P.faturar(actor);
  const ids = (Array.isArray(b.contracts) ? b.contracts : []).map(Number).filter((n) => n > 0);
  if (!ids.length) throw fail('CONTRATOS', 'Escolha os contratinhos da medição');
  let master = null; const rows = [];
  for (const id of ids) {
    const { c, m } = contractRow(cid, actor, id);
    if (master && master.id !== m.id) throw fail('MASTER', 'A medição é de um contrato master por vez');
    master = m;
    if (!['aberto', 'fechado'].includes(c.status)) throw fail('SITUACAO', `Contratinho ${m.number}/${c.seq} está ${CONTRACT_STATUS[c.status]}`, 409);
    if (!c.calc_at) throw fail('SEM_CALCULO', `Calcule o contratinho ${m.number}/${c.seq} antes de gerar a medição`, 409);
    rows.push(c);
  }
  const lines = rows.flatMap((c) => json(c.calc_json, { lines: [] }).lines.map((l) => ({ ...l, contract_id: c.id, seq: c.seq, plate: c.plate })));
  const total = rows.reduce((s, c) => s + (c.calc_total_cents || 0), 0);
  const number = (db.prepare('SELECT MAX(number) FROM fm_measurements WHERE company_id = ?').pluck().get(cid) || 0) + 1;
  const from = rows.map((c) => c.start_at).sort()[0]; const to = rows.map((c) => c.end_at).sort().at(-1);
  const id = db.transaction(() => {
    const mid = Number(db.prepare('INSERT INTO fm_measurements (company_id, master_id, number, period_from, period_to, status, lines_json, total_cents, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(cid, master.id, number, from, to, 'gerada', JSON.stringify(lines), total, u.id, now()).lastInsertRowid);
    for (const c of rows) db.prepare('INSERT INTO fm_measurement_contracts (measurement_id, contract_id, calc_total_cents) VALUES (?, ?, ?)').run(mid, c.id, c.calc_total_cents || 0);
    return mid;
  })();
  history(cid, master.id, 'medicao_gerada', `Medição nº ${number}: ${brl(total)}`, u.id);
  audit(cid, who(u), 'fleet.medicao_gerada', 'fm_measurement', id, { numero: number, total_cents: total });
  return measurementDetail(cid, actor, id);
}
function measurementRow(cid, actor, id) {
  const x = db.prepare('SELECT * FROM fm_measurements WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!x) throw notFound('Medição não encontrada');
  return { x, m: masterRow(cid, actor, x.master_id) };
}
export function measurementDetail(cid, actor, id) {
  P.ver(actor);
  const { x, m } = measurementRow(cid, actor, id);
  return { ...x, lines: json(x.lines_json, []), lines_json: undefined, status_label: MEAS_STATUS[x.status], master: { id: m.id, number: m.number, description: m.description, customer_name: m.customer_name, customer_doc: m.customer_doc, customer_email: m.customer_email },
    contracts: db.prepare('SELECT contract_id, calc_total_cents FROM fm_measurement_contracts WHERE measurement_id = ?').all(x.id) };
}
export function listMeasurements(cid, actor, f = {}) {
  P.ver(actor);
  const sc = unitClause(scopeOf(actor, cid), 'm.unit_id');
  const args = [cid]; let where = 'x.company_id = ?';
  if (f.status && MEAS_STATUS[f.status]) { where += ' AND x.status = ?'; args.push(f.status); }
  // 220 (P-219b): procura (nº da medição, nº do master, CPF/CNPJ ou nome do cliente, sem acento) e período — a lista para
  // nas 500 mais recentes e a tela não tinha como chegar às demais. O período pega a medição cujo intervalo toca o pedido
  // (medição sem período conta pela data em que foi gerada).
  where += procura220(f.q, args, { numeros: ['x.number', 'm.number'], doc: 'm.customer_doc', textos: ['m.customer_name'] });
  where += periodo220(f, args, "COALESCE(x.period_from, x.period_to, date(x.created_at, 'unixepoch', 'localtime'))", "COALESCE(x.period_to, x.period_from, date(x.created_at, 'unixepoch', 'localtime'))");
  const rows = comTeto(`SELECT x.id, x.number, x.status, x.period_from, x.period_to, x.total_cents, x.sent_at, x.created_at, m.number AS master_number, m.customer_name FROM fm_measurements x JOIN fm_masters m ON m.id = x.master_id WHERE ${where}${sc.sql} ORDER BY x.id DESC`, [...args, ...sc.args], 500); // 219 (P-215a)
  return levarTeto(rows, rows.map((r) => ({ ...r, status_label: MEAS_STATUS[r.status] })));
}
export function decideMeasurement(cid, actor, id, b = {}) {
  const u = P.aprovar(actor);
  const { x, m } = measurementRow(cid, actor, id);
  if (x.status !== 'gerada') throw fail('SITUACAO', `Medição ${MEAS_STATUS[x.status]}`, 409);
  const approve = b.decision === 'aprovar';
  if (!approve && b.decision !== 'reprovar') throw fail('DECISAO', 'Escolha aprovar ou reprovar');
  const note = txt(b.note, 500) || null;
  if (!approve && (!note || note.length < 5)) throw fail('MOTIVO', 'Informe o motivo da reprovação (pelo menos 5 letras)');
  db.prepare('UPDATE fm_measurements SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?').run(approve ? 'aprovada' : 'reprovada', u.id, now(), note, x.id);
  history(cid, m.id, approve ? 'medicao_aprovada' : 'medicao_reprovada', `Medição nº ${x.number}${note ? `: ${note}` : ''}`, u.id);
  audit(cid, who(u), approve ? 'fleet.medicao_aprovada' : 'fleet.medicao_reprovada', 'fm_measurement', x.id, { numero: x.number });
  return measurementDetail(cid, actor, x.id);
}
/** PDF da medição com a marca SAL (logo vetorial do manual, quando o emissor é a SAL). */
export async function measurementPdf(cid, actor, id) {
  P.ver(actor);
  const { x, m } = measurementRow(cid, actor, id);
  const { buildTablePdf } = await import('../bi-pdf.js');
  const e = entityOf(cid, m.entity_id);
  const lines = json(x.lines_json, []);
  const rows = lines.map((l) => [`${m.number}/${l.seq}`, l.plate, l.description, brl(l.cents)]);
  const totalRow = ['', '', 'TOTAL DA MEDIÇÃO', brl(x.total_cents)]; totalRow.bold = true; rows.push(totalRow);
  return buildTablePdf({ // devolve { buffer, pages, ... }
    title: `Medição nº ${x.number} — Contrato master nº ${m.number}`,
    criterios: [['Cliente', `${m.customer_name} (${m.customer_doc})`], ['Empresa', e ? `${e.fantasia || e.razao} — CNPJ ${e.cnpj}` : ''], ['Período', `${brDt(x.period_from)} a ${brDt(x.period_to)}`], ['Situação', MEAS_STATUS[x.status]]],
    note: 'Documento prévio ao faturamento: confira os valores e responda aprovando ou pedindo ajuste.',
    columns: [{ label: 'Contrato', type: 'text' }, { label: 'Placa', type: 'text' }, { label: 'Descrição', type: 'text' }, { label: 'Valor', type: 'money' }],
    rows, ...marcaPdf(cid, [e?.razao, e?.fantasia]), // 176: logo SAL ou logo próprio
  }).buffer;
}
/** Enviar medição APROVADA por e-mail (SMTP do sistema; sem SMTP não envia nem registra — P-10). */
export async function sendMeasurement(cid, actor, id, b = {}, { mailer = null } = {}) {
  const u = P.faturar(actor);
  const { x, m } = measurementRow(cid, actor, id);
  if (x.status !== 'aprovada') throw fail('SITUACAO', 'Só a medição aprovada é enviada', 409);
  const to = txt(b.to, 200) || m.customer_email;
  if (!to || !isEmail(to)) throw fail('EMAIL', 'Informe o e-mail do cliente');
  const mail = mailer || await import('../core/mailer.js');
  if (!mail.mailConfigured()) throw fail('SMTP', 'E-mail do sistema não configurado (Ajustes › E-mail): nada foi enviado', 409);
  const pdf = await measurementPdf(cid, actor, id);
  const em = entityOf(cid, m.entity_id); // 173: e-mail com a marca SAL só para emissor SAL
  await mail.sendMail({ companyId: cid, emissor: [em?.razao, em?.fantasia], to, subject: `Medição nº ${x.number} — contrato ${m.number}`, text: `Olá,\n\nSegue a medição nº ${x.number} do contrato ${m.number} (${brDt(x.period_from)} a ${brDt(x.period_to)}), total ${brl(x.total_cents)}.\n`, attachments: [{ filename: `medicao-${x.number}.pdf`, content: pdf, contentType: 'application/pdf' }] });
  db.prepare('UPDATE fm_measurements SET sent_at = ?, sent_to = ? WHERE id = ?').run(now(), to, x.id);
  history(cid, m.id, 'medicao_enviada', `Medição nº ${x.number} → ${to}`, u.id);
  audit(cid, who(u), 'fleet.medicao_enviada', 'fm_measurement', x.id, { numero: x.number });
  return measurementDetail(cid, actor, x.id);
}

// ------------------------------------------------------------------ faturamento: rascunho → aprovação humana
function principalPayment(masterId) { return db.prepare('SELECT * FROM fm_payments WHERE master_id = ? AND kind = ? ORDER BY principal DESC, id LIMIT 1').get(masterId, 'pagamento') || null; }
function billingCustomer(cid, m, b) {
  // Grupo faturamento: faturar em nome de outro CNPJ do grupo do cliente
  if (b.bill_to_doc) {
    const g = db.prepare('SELECT * FROM fm_billing_group WHERE master_id = ? AND doc = ?').get(m.id, digits(b.bill_to_doc));
    if (!g) throw fail('GRUPO', 'Este CPF/CNPJ não está no grupo faturamento do contrato');
    return { name: g.name, doc: g.doc, email: null, phone: null };
  }
  return { name: m.customer_name, doc: m.customer_doc, email: m.customer_email, phone: m.customer_phone };
}
function insertBilling(cid, u, m, { kind, docType, group, lines, contracts, plate, b, first }) {
  const pay = principalPayment(m.id);
  const issue = C.normDt(b.issue_date)?.slice(0, 10) || today();
  const due = b.due_date ? C.normDt(b.due_date)?.slice(0, 10) : C.dueDate(issue, { first, first_due_date: m.first_due_date, fixed_due_day: m.fixed_due ? m.fixed_due_day : null, due_days: m.due_days, weekend: pay?.weekend_rule || 'manter' });
  if (!due || due < issue) throw fail('VENCIMENTO', 'Vencimento inválido (antes da emissão)');
  const cust = billingCustomer(cid, m, b);
  const subtotal = lines.filter((l) => l.cents > 0).reduce((s, l) => s + l.cents, 0);
  const discount = -lines.filter((l) => l.cents < 0).reduce((s, l) => s + l.cents, 0);
  const number = (db.prepare('SELECT MAX(number) FROM fm_billings WHERE company_id = ?').pluck().get(cid) || 0) + 1;
  const id = Number(db.prepare(`INSERT INTO fm_billings (company_id, master_id, number, kind, doc_type, group_kind, status, entity_id, customer_name, customer_doc, customer_email, customer_phone, plate,
      issue_date, due_date, payment_method, installments, interval_days, gen_boleto, nfse, lines_json, subtotal_cents, discount_cents, total_cents, notes, internal_notes, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'rascunho', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(cid, m.id, number, kind, docType, group, m.entity_id, cust.name, cust.doc, cust.email, cust.phone, plate, issue, due, b.payment_method || pay?.method || null,
      Math.max(1, Number(b.installments) || pay?.installments || 1), Math.max(0, Number(b.interval_days) || pay?.interval_days || 0), truthy(b.gen_boleto) ? 1 : 0, truthy(b.nfse) ? 1 : 0,
      JSON.stringify(lines), subtotal, discount, subtotal - discount, longTxt(b.notes, 2000) || m.invoice_notes || null, longTxt(b.internal_notes, 2000), u.id, now()).lastInsertRowid);
  for (const [cId, cents] of contracts) db.prepare('INSERT OR REPLACE INTO fm_billing_contracts (billing_id, contract_id, cents) VALUES (?, ?, ?)').run(id, cId, cents);
  return id;
}

/** Grupo de fatura da linha do cálculo: com "fatura de despesa separada", despesas e combustível saem em faturas próprias. */
const billingGroupOf = (m, l) => (m.expense_invoice === 'separado' && l.kind === 'despesa' ? (l.group === 'combustivel' ? 'combustivel' : 'despesa') : 'locacao');

/** Faturar (gera RASCUNHO): contratinhos fechados no ciclo (renovação) ou encerrados (pós-devolução). */
export function createDrafts(cid, actor, b = {}) {
  const u = P.faturar(actor);
  const ids = (Array.isArray(b.contracts) ? b.contracts : []).map(Number).filter((n) => n > 0);
  if (!ids.length) throw fail('CONTRATOS', 'Escolha os contratinhos');
  const groups = new Map();
  for (const id of ids) {
    const { c, m } = contractRow(cid, actor, id);
    if (!['aberto', 'fechado'].includes(c.status)) throw fail('SITUACAO', `Contratinho ${m.number}/${c.seq} está ${CONTRACT_STATUS[c.status]}`, 409);
    if (c.billing_id) throw fail('RASCUNHO', `Contratinho ${m.number}/${c.seq} já tem rascunho`, 409);
    if (!c.cycle_closed_at) throw fail('NAO_FECHADO', `Calcule e feche o contratinho ${m.number}/${c.seq} antes de faturar`, 409);
    if (m.gen_measurement) {
      const ok = db.prepare("SELECT 1 FROM fm_measurement_contracts mc JOIN fm_measurements x ON x.id = mc.measurement_id WHERE mc.contract_id = ? AND x.status = 'aprovada' AND mc.calc_total_cents = ?").get(c.id, c.calc_total_cents || 0);
      if (!ok) throw fail('MEDICAO', `O contrato master ${m.number} exige medição APROVADA com os valores atuais do contratinho ${c.seq}`, 409);
    }
    const calc = json(c.calc_json, null);
    if (!calc) throw fail('SEM_CALCULO', `Calcule o contratinho ${m.number}/${c.seq}`, 409);
    const kind = c.status === 'fechado' ? 'pos_devolucao' : 'renovacao';
    // 180: fatura de despesa separada — o grupo deste ciclo que já tem rascunho ou fatura emitida não é gerado de novo
    const done = new Set(db.prepare("SELECT b.group_kind FROM fm_billing_contracts bc JOIN fm_billings b ON b.id = bc.billing_id WHERE bc.contract_id = ? AND b.kind <> 'antecipada' AND b.status IN ('rascunho','emitida')").pluck().all(c.id));
    let novos = 0;
    for (const l of calc.lines) {
      const grp = billingGroupOf(m, l);
      if (done.has(grp)) continue;
      novos += 1;
      const key = [m.id, kind, grp, m.invoice_per_vehicle ? c.plate : '*', digits(b.bill_to_doc) || ''].join('|');
      const g = groups.get(key) || { m, kind, grp, plate: m.invoice_per_vehicle ? c.plate : null, lines: [], contracts: new Map() };
      g.lines.push({ ...l, contract_id: c.id, seq: c.seq, plate: c.plate });
      g.contracts.set(c.id, (g.contracts.get(c.id) || 0) + l.cents);
      groups.set(key, g);
    }
    if (!novos) throw fail('RASCUNHO', `Contratinho ${m.number}/${c.seq} já tem rascunho ou fatura deste ciclo`, 409);
  }
  const created = [];
  db.transaction(() => {
    for (const g of groups.values()) {
      const docType = g.grp === 'combustivel' ? g.m.fuel_invoice_type : g.grp === 'despesa' ? g.m.misc_invoice_type : g.m.invoice_type;
      const first = !db.prepare("SELECT 1 FROM fm_billings WHERE master_id = ? AND status = 'emitida'").get(g.m.id);
      const id = insertBilling(cid, u, g.m, { kind: g.kind, docType, group: g.grp, lines: g.lines, contracts: [...g.contracts], plate: g.plate, b, first });
      for (const cId of g.contracts.keys()) db.prepare('UPDATE fm_contracts SET billing_id = COALESCE(billing_id, ?), updated_at = ? WHERE id = ?').run(id, now(), cId);
      history(cid, g.m.id, 'rascunho_gerado', `Rascunho nº ${db.prepare('SELECT number FROM fm_billings WHERE id = ?').pluck().get(id)} (${BILLING_KIND[g.kind]})`, u.id);
      created.push(id);
    }
  })();
  audit(cid, who(u), 'fleet.rascunho_gerado', 'fm_billing', created.join(','), { contratos: ids.length });
  return { drafts: created.map((id) => billingDetail(cid, actor, id)) };
}

/** Faturar antecipado (sem renovar o contratinho): rascunho com o valor do período; o adiantamento abate na próxima fatura. */
export function createAdvanceDrafts(cid, actor, b = {}) {
  const u = P.faturar(actor);
  const ids = (Array.isArray(b.contracts) ? b.contracts : []).map(Number).filter((n) => n > 0);
  if (!ids.length) throw fail('CONTRATOS', 'Escolha os contratinhos');
  const created = [];
  db.transaction(() => {
    for (const id of ids) {
      const { c, m } = contractRow(cid, actor, id);
      if (c.status !== 'aberto') throw fail('SITUACAO', `Contratinho ${m.number}/${c.seq} não está aberto`, 409);
      if (c.billing_id) throw fail('RASCUNHO', `Contratinho ${m.number}/${c.seq} já tem rascunho`, 409);
      if ((c.advance_cents || 0) > (c.advance_used_cents || 0)) throw fail('JA_ANTECIPADO', `Contratinho ${m.number}/${c.seq} já tem adiantamento em aberto`, 409);
      const pc = C.periodCharge(c, { renewal_type: m.renewal_type, prorata_base: m.prorata_base });
      const discPct = (Number(m.discount_pct_e2) || 0) + (Number(c.discount_pct_e2) || 0);
      const lines = [{ kind: 'locacao', description: `Locação antecipada ${c.plate} — contrato ${m.number}/${c.seq} (${brDt(c.start_at)} a ${brDt(c.end_at)})`, cents: pc.cents, contract_id: c.id, seq: c.seq, plate: c.plate }];
      if (discPct > 0) lines.push({ kind: 'desconto', description: `Desconto ${(discPct / 100).toFixed(2).replace('.', ',')}%`, cents: -Math.round((pc.cents * discPct) / 10000), contract_id: c.id, seq: c.seq, plate: c.plate });
      if (c.discount_cents > 0) lines.push({ kind: 'desconto', description: 'Desconto (valor)', cents: -Math.min(c.discount_cents, pc.cents), contract_id: c.id, seq: c.seq, plate: c.plate });
      const total = lines.reduce((s, l) => s + l.cents, 0);
      const first = !db.prepare("SELECT 1 FROM fm_billings WHERE master_id = ? AND status = 'emitida'").get(m.id);
      const bid = insertBilling(cid, u, m, { kind: 'antecipada', docType: m.invoice_type, group: 'locacao', lines, contracts: [[c.id, total]], plate: c.plate, b, first });
      db.prepare('UPDATE fm_contracts SET billing_id = ?, updated_at = ? WHERE id = ?').run(bid, now(), c.id);
      history(cid, m.id, 'rascunho_antecipado', `${c.seq}: ${brl(total)}`, u.id, c.id);
      created.push(bid);
    }
  })();
  audit(cid, who(u), 'fleet.rascunho_antecipado', 'fm_billing', created.join(','), null);
  return { drafts: created.map((id) => billingDetail(cid, actor, id)) };
}
/** Gerar primeira cobrança (antecipada) do master: antecipa todos os contratinhos abertos sem adiantamento. */
export function firstCharge(cid, actor, masterId, b = {}) {
  P.faturar(actor);
  const m = masterRow(cid, actor, masterId);
  const ids = db.prepare("SELECT id FROM fm_contracts WHERE master_id = ? AND status = 'aberto' AND billing_id IS NULL AND advance_cents <= advance_used_cents").pluck().all(m.id);
  if (!ids.length) throw fail('SEM_CONTRATOS', 'Nenhum contratinho aberto sem cobrança: gere os contratos antes', 409);
  return createAdvanceDrafts(cid, actor, { ...b, contracts: ids });
}

function billingRow(cid, actor, id) {
  const x = db.prepare('SELECT * FROM fm_billings WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!x) throw notFound('Rascunho/fatura não encontrado');
  return { x, m: masterRow(cid, actor, x.master_id) };
}
export function billingDetail(cid, actor, id) {
  P.ver(actor);
  const { x, m } = billingRow(cid, actor, id);
  return { ...x, lines: json(x.lines_json, []), lines_json: undefined, doc_html: undefined, kind_label: BILLING_KIND[x.kind], doc_label: DOC_TYPES[x.doc_type],
    master: { id: m.id, number: m.number, description: m.description }, contracts: db.prepare('SELECT bc.contract_id, bc.cents, c.seq, c.plate FROM fm_billing_contracts bc JOIN fm_contracts c ON c.id = bc.contract_id WHERE bc.billing_id = ?').all(x.id),
    ...invoiceLinks175(x) };
}
/** 175 (P-174a): faturas que o rascunho já teve — a vigente (fm_billings.invoice_id) e as substituídas no Faturamento
 *  (fm_billing_invoices, src/fleet-master/substituicao-175.js). Sem substituição: só a vigente, como antes. */
function invoiceLinks175(x) {
  if (!x.invoice_id) return { fatura_vigente: null, faturas_substituidas: [] };
  const inv = db.prepare('SELECT id, number, status, total_cents, due_date FROM invoices WHERE id = ?').get(x.invoice_id) || { id: x.invoice_id };
  const hasT = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fm_billing_invoices'").get();
  const old = hasT ? db.prepare(`SELECT l.invoice_id, l.replaced_by_invoice_id, l.superseded_at, i.number, i.status, i.total_cents, i.cancel_reason, n.number AS replaced_by_number, n2.reason, u.name AS user_name
    FROM fm_billing_invoices l JOIN invoices i ON i.id = l.invoice_id LEFT JOIN invoices n ON n.id = l.replaced_by_invoice_id
    LEFT JOIN fm_billing_invoices n2 ON n2.billing_id = l.billing_id AND n2.invoice_id = l.replaced_by_invoice_id LEFT JOIN users u ON u.id = n2.user_id
    WHERE l.billing_id = ? AND l.status = 'substituida' ORDER BY l.id DESC`).all(x.id) : [];
  return { fatura_vigente: inv, faturas_substituidas: old };
}
export function listBillings(cid, actor, f = {}) {
  P.ver(actor);
  const sc = unitClause(scopeOf(actor, cid), 'm.unit_id');
  const args = [cid]; let where = 'x.company_id = ?';
  if (f.status && ['rascunho', 'emitida', 'descartada'].includes(f.status)) { where += ' AND x.status = ?'; args.push(f.status); }
  // 220 (P-219b): procura (nº do rascunho, nº do master, placa, CPF/CNPJ ou nome do cliente, sem acento) e vencimento de/até
  where += procura220(f.q, args, { numeros: ['x.number', 'm.number', 'x.doc_number'], doc: 'x.customer_doc', placa: 'x.plate', textos: ['x.customer_name'] });
  where += periodo220(f, args, 'x.due_date', 'x.due_date');
  const rows = comTeto(`SELECT x.id, x.number, x.kind, x.doc_type, x.group_kind, x.status, x.customer_name, x.plate, x.issue_date, x.due_date, x.total_cents, x.invoice_id, x.doc_number, m.number AS master_number
    FROM fm_billings x JOIN fm_masters m ON m.id = x.master_id WHERE ${where}${sc.sql} ORDER BY x.id DESC`, [...args, ...sc.args], 500); // 219 (P-215a)
  return levarTeto(rows, rows.map((r) => ({ ...r, kind_label: BILLING_KIND[r.kind], doc_label: DOC_TYPES[r.doc_type] })));
}
export function discardDraft(cid, actor, id, b = {}) {
  const u = P.faturar(actor);
  const { x, m } = billingRow(cid, actor, id);
  if (x.status !== 'rascunho') throw fail('SITUACAO', 'Só rascunho pode ser descartado', 409);
  if (x.draft168_id) throw fail('NO_FATURAMENTO', `Este rascunho está no 🧾 Faturamento (rascunho #${x.draft168_id}): descarte por lá`, 409); // 171
  const reason = txt(b.reason, 500);
  if (reason.length < 5) throw fail('MOTIVO', 'Informe o motivo (pelo menos 5 letras)');
  db.transaction(() => {
    db.prepare("UPDATE fm_billings SET status = 'descartada', discarded_by = ?, discarded_at = ?, discard_reason = ? WHERE id = ?").run(u.id, now(), reason, x.id);
    // 180: se o ciclo ainda tem outro rascunho (fatura de despesa separada), o contratinho continua preso a ele
    db.prepare("UPDATE fm_contracts SET billing_id = (SELECT b.id FROM fm_billing_contracts bc JOIN fm_billings b ON b.id = bc.billing_id WHERE bc.contract_id = fm_contracts.id AND b.status = 'rascunho' ORDER BY b.id LIMIT 1), updated_at = ? WHERE billing_id = ?").run(now(), x.id);
  })();
  history(cid, m.id, 'rascunho_descartado', `Rascunho nº ${x.number}: ${reason}`, u.id);
  audit(cid, who(u), 'fleet.rascunho_descartado', 'fm_billing', x.id, { motivo: reason });
  return billingDetail(cid, actor, x.id);
}

function takeDocNumber(cid, entityId, kind) {
  db.prepare('INSERT OR IGNORE INTO fm_doc_numbers (company_id, entity_id, kind, next) VALUES (?, ?, ?, 1)').run(cid, entityId || 0, kind);
  const n = db.prepare('SELECT next FROM fm_doc_numbers WHERE company_id = ? AND entity_id = ? AND kind = ?').pluck().get(cid, entityId || 0, kind);
  db.prepare('UPDATE fm_doc_numbers SET next = next + 1 WHERE company_id = ? AND entity_id = ? AND kind = ?').run(cid, entityId || 0, kind);
  return n;
}
function ownDocHtml(cid, x, e, number, lines) {
  const sal = ehMarcaSal(cid, e?.razao, e?.fantasia);
  const title = `${DOC_TYPES[x.doc_type]} nº ${number}`;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font:14px system-ui,sans-serif;color:#111;max-width:800px;margin:24px auto;padding:0 16px}table{width:100%;border-collapse:collapse;margin:12px 0}td,th{border-bottom:1px solid #ddd;padding:6px;text-align:left}td.n,th.n{text-align:right}h1{font-size:20px}.muted{color:#555}
@media screen and (max-width:600px){table{display:block;overflow-x:auto}}@media print{button{display:none}}</style></head><body>
${marcaDocOuLogo(cid, [e?.razao, e?.fantasia], { faixa: true })}<h1>${esc(title)}</h1>
<p><b>${esc(e ? (e.razao || e.fantasia) : '')}</b>${e?.cnpj ? ` — CNPJ ${esc(e.cnpj)}` : ''}</p>
<p>Cliente: <b>${esc(x.customer_name)}</b> — ${esc(x.customer_doc)}<br>Emissão: ${brDt(x.issue_date)} · Vencimento: <b>${brDt(x.due_date)}</b></p>
<table><thead><tr><th>Descrição</th><th class="n">Valor</th></tr></thead><tbody>${lines.map((l) => `<tr><td>${esc(l.description)}</td><td class="n">${brl(l.cents)}</td></tr>`).join('')}</tbody>
<tfoot><tr><th>Total</th><th class="n">${brl(x.total_cents)}</th></tr></tfoot></table>
${x.notes ? `<p class="muted">${esc(x.notes)}</p>` : ''}${botaoImprimir()}</body></html>`;
}

/** Aprovar o rascunho (PESSOA com fleet.aprovar): emite o documento e, na renovação, abre o próximo ciclo. */
export async function approveDraft(cid, actor, id, b = {}) {
  const u = P.aprovar(actor);
  const { x, m } = billingRow(cid, actor, id);
  if (x.status !== 'rascunho') throw fail('SITUACAO', 'Este rascunho já foi aprovado ou descartado', 409);
  if (x.draft168_id) throw fail('NO_FATURAMENTO', `Este rascunho foi enviado ao 🧾 Faturamento (rascunho #${x.draft168_id}): emita ou descarte por lá`, 409); // 171
  const lines = json(x.lines_json, []);
  const e = entityOf(cid, x.entity_id);
  const fat = await import('../faturamento.js');
  const fin = await import('../financeiro.js');
  let invoiceId = null; let docNumber = null; let finId = null; let html = null;
  db.transaction(() => {
    // 180: confere de novo dentro da transação (duas aprovações ao mesmo tempo emitiam dois documentos)
    if (db.prepare('SELECT status FROM fm_billings WHERE id = ?').pluck().get(x.id) !== 'rascunho') throw fail('SITUACAO', 'Este rascunho já foi aprovado ou descartado', 409);
    if (x.total_cents > 0) {
      if (x.doc_type === 'fatura') {
        const pos = lines.filter((l) => l.cents > 0);
        const inv = fat.issueInvoice(cid, actor, {
          entity_id: x.entity_id || undefined, customer_doc: x.customer_doc, customer_name: x.customer_name, customer_email: x.customer_email || undefined, customer_phone: x.customer_phone || undefined,
          items: pos.map((l) => ({ description: l.description.slice(0, 300), qty: 1, unit: (l.cents / 100).toFixed(2) })),
          discount: x.discount_cents ? (x.discount_cents / 100).toFixed(2) : undefined,
          issue_date: x.issue_date, due_date: x.due_date, plate: x.plate || undefined, competence: x.issue_date.slice(0, 7), notes: x.notes || undefined,
          internal_notes: `Contrato master ${m.number} — rascunho nº ${x.number} (${BILLING_KIND[x.kind]}) aprovado por ${u.name || u.id}`,
        });
        invoiceId = inv.id;
        // 207: a fatura do Fleet herda a UNIDADE do contrato master. A fatura mensal junta vários carros e sai sem placa;
        // sem unidade ela ficava fora de todo relatório filtrado por unidade (matriz + filial não somava o total da empresa).
        if (m.unit_id != null && inv.unit_id == null && db.prepare('SELECT unit_id FROM invoices WHERE id = ?').pluck().get(inv.id) == null) {
          db.prepare('UPDATE invoices SET unit_id = ? WHERE id = ? AND company_id = ?').run(m.unit_id, inv.id, cid);
        }
      } else {
        docNumber = takeDocNumber(cid, x.entity_id, x.doc_type);
        const entry = fin.createEntry(cid, actor, { audience: 'cliente', doc: x.customer_doc, name: x.customer_name, description: `${DOC_TYPES[x.doc_type]} nº ${docNumber} — contrato master ${m.number}`,
          ref: `${DOC_TYPES[x.doc_type]} ${docNumber}`, amount: (x.total_cents / 100).toFixed(2), due_date: x.due_date, plate: x.plate || '', visible: 1, source: 'fleet_master', source_ref: `fm_billing:${x.id}` });
        finId = entry.id;
        html = ownDocHtml(cid, x, e, docNumber, lines);
      }
    }
    finalizeBilling(cid, u, x, m, { invoiceId, docNumber, html, finId });
  })();
  history(cid, m.id, 'rascunho_aprovado', `Rascunho nº ${x.number}: ${invoiceId ? `fatura emitida (id ${invoiceId})` : docNumber ? `${DOC_TYPES[x.doc_type]} nº ${docNumber}` : 'sem valor a cobrar (coberto pelo adiantamento)'}`, u.id);
  audit(cid, who(u), 'fleet.rascunho_aprovado', 'fm_billing', x.id, { total_cents: x.total_cents, fatura: invoiceId, documento: docNumber, tipo: x.doc_type });
  return billingDetail(cid, actor, x.id);
}

/** Depois de emitido o documento (aqui ou pelo rascunho do Faturamento 168): marca o rascunho do master como emitido,
 *  os contratinhos como faturados e, na renovação, abre o próximo ciclo. Chamado dentro de uma transação. */
function finalizeBilling(cid, u, x, m, { invoiceId = null, docNumber = null, html = null, finId = null } = {}) {
  db.prepare("UPDATE fm_billings SET status = 'emitida', invoice_id = ?, doc_number = ?, doc_html = ?, fin_entry_id = ?, approved_by = ?, approved_at = ? WHERE id = ?")
    .run(invoiceId, docNumber, html, finId, u.id, now(), x.id);
  const contracts = db.prepare('SELECT c.* FROM fm_billing_contracts bc JOIN fm_contracts c ON c.id = bc.contract_id WHERE bc.billing_id = ?').all(x.id);
  for (const c of contracts) {
    if (x.kind === 'antecipada') {
      const adv = db.prepare('SELECT cents FROM fm_billing_contracts WHERE billing_id = ? AND contract_id = ?').pluck().get(x.id, c.id);
      db.prepare('UPDATE fm_contracts SET advance_cents = advance_cents + ?, billing_id = NULL, updated_at = ? WHERE id = ?').run(Math.max(0, adv), now(), c.id);
      continue;
    }
    // outros rascunhos do mesmo ciclo (fatura de despesa separada) ainda pendentes? o contratinho só fica faturado com todos aprovados
    const pending = db.prepare("SELECT COUNT(*) FROM fm_billing_contracts bc JOIN fm_billings b ON b.id = bc.billing_id WHERE bc.contract_id = ? AND b.status = 'rascunho' AND b.id <> ?").pluck().get(c.id, x.id);
    if (pending) { db.prepare('UPDATE fm_contracts SET billing_id = (SELECT b.id FROM fm_billing_contracts bc JOIN fm_billings b ON b.id = bc.billing_id WHERE bc.contract_id = ? AND b.status = ? LIMIT 1) WHERE id = ?').run(c.id, 'rascunho', c.id); continue; }
    const calc = json(c.calc_json, { advance_used_cents: 0 });
    // 180: fatura de despesa separada — se o rascunho de outro grupo do ciclo foi descartado (ainda não cobrado), o
    // contratinho NÃO fica faturado nem renova: fica livre para gerar o rascunho que falta
    const emitidos = new Set(db.prepare("SELECT b.group_kind FROM fm_billing_contracts bc JOIN fm_billings b ON b.id = bc.billing_id WHERE bc.contract_id = ? AND b.kind <> 'antecipada' AND b.status = 'emitida'").pluck().all(c.id));
    if ((calc.lines || []).some((l) => !emitidos.has(billingGroupOf(m, l)))) { db.prepare('UPDATE fm_contracts SET billing_id = NULL, updated_at = ? WHERE id = ?').run(now(), c.id); continue; }
    db.prepare("UPDATE fm_contracts SET status = 'faturado', invoiced_at = ?, advance_used_cents = advance_used_cents + ?, updated_at = ? WHERE id = ?").run(now(), calc.advance_used_cents || 0, now(), c.id);
    if (x.kind === 'renovacao' && !c.renewed_to_id) renew(cid, u, m, { ...c, status: 'faturado' }); // 182: ciclo reaberto por fatura cancelada já tem o seguinte (não abre outro)
  }

}

// ------------------------------------------------------------------ 171: rascunho pelo 🧾 Faturamento (createDraft da 168)
// 178 (P-167b): franquia de km com que o ciclo foi CALCULADO (proporcional no período pró-rata, ou a inteira). Vazio =
// ciclo calculado antes da frente 178 → vale a franquia inteira do contratinho, como sempre foi (nada é recalculado).
// 195 (P-191a): a troca de carro guarda a locação da Frota do carro que SAIU (aditiva). As trocas antigas são
// preenchidas pela anotação que a própria troca deixa na locação ("Substituído no contrato master Nº/seq").
/** Preenche a locação do carro que saiu nas trocas gravadas sem ela (antes da 195). Devolve quantas preencheu. */
export function preencherLocacaoDasTrocas(d = db) {
  if (!d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fleet_uses'").get()) return 0;
  const rows = d.prepare(`SELECT s.id, s.old_vehicle_id, c.seq, m.number FROM fm_substitutions s JOIN fm_contracts c ON c.id = s.contract_id JOIN fm_masters m ON m.id = c.master_id
    WHERE s.old_fleet_use_id IS NULL AND s.old_vehicle_id IS NOT NULL`).all();
  const achar = d.prepare("SELECT id FROM fleet_uses WHERE vehicle_id = ? AND instr(COALESCE(notes, ''), ?) > 0 ORDER BY id DESC");
  const set = d.prepare('UPDATE fm_substitutions SET old_fleet_use_id = ? WHERE id = ?');
  let n = 0;
  for (const s of rows) { const u = achar.get(s.old_vehicle_id, `Substituído no contrato master ${s.number}/${s.seq}`); if (u) { set.run(u.id, s.id); n += 1; } }
  return n;
}
migration('195_fleet_troca_locacao', (d) => {
  if (!d.prepare('PRAGMA table_info(fm_substitutions)').all().some((c) => c.name === 'old_fleet_use_id')) d.exec('ALTER TABLE fm_substitutions ADD COLUMN old_fleet_use_id INTEGER');
  d.exec('CREATE INDEX IF NOT EXISTS idx_fm_subst_uso ON fm_substitutions(company_id, old_fleet_use_id)');
  preencherLocacaoDasTrocas(d);
});
migration('178_fleet_franquia_proporcional', (d) => {
  if (!d.prepare('PRAGMA table_info(fm_contracts)').all().some((c) => c.name === 'franchise_km_eff')) d.exec('ALTER TABLE fm_contracts ADD COLUMN franchise_km_eff INTEGER');
});
migration('171_fleet_rascunho_168', (d) => {
  if (!d.prepare('PRAGMA table_info(fm_billings)').all().some((c) => c.name === 'draft168_id')) d.exec('ALTER TABLE fm_billings ADD COLUMN draft168_id INTEGER');
});
/**
 * Envia o rascunho do master (fatura) para o Faturamento como RASCUNHO da 168 (createDraft, origem "contrato_master",
 * source_ref "fm_billing:N" — idempotente): lá ganham parcelas, dia útil, NFS-e e a mesma tela de emissão das outras
 * faturas. Emitir/descartar passa a ser SÓ por lá (pessoa com faturamento.emitir); quando o Faturamento emite, o
 * contratinho fica faturado e o próximo ciclo abre (finalizeBilling), na mesma transação. Nada é emitido aqui.
 */
export function sendToBilling168(cid, actor, id, b = {}) {
  const u = P.faturar(actor);
  requirePerm(actor, 'faturamento.emitir', 'Para enviar ao Faturamento você precisa também de "faturamento.emitir"');
  const { x, m } = billingRow(cid, actor, id);
  if (x.status !== 'rascunho') throw fail('SITUACAO', 'Só rascunho pode ser enviado ao Faturamento', 409);
  if (x.doc_type !== 'fatura') throw fail('TIPO', 'Recibo e nota de débito do master saem por aqui mesmo (Aprovar); só FATURA vai ao Faturamento', 409);
  if (!(x.total_cents > 0)) throw fail('VALOR', 'Rascunho sem valor a cobrar: aprove por aqui', 409);
  const lines = json(x.lines_json, []);
  const items = [
    ...lines.filter((l) => l.cents > 0).map((l) => ({ kind: 'cobranca', category: l.kind === 'despesa' ? (l.group === 'combustivel' ? 'combustivel' : 'diversos') : 'locacao', description: String(l.description).slice(0, 300), unit_cents: l.cents })),
    ...lines.filter((l) => l.cents < 0).map((l) => ({ kind: 'desconto', category: 'desconto', description: String(l.description).slice(0, 300), unit_cents: -l.cents, discount_origin: 'contrato_master' })),
  ];
  // 180: x.discount_cents É a soma das linhas negativas acima (insertBilling) — somar de novo abatia o desconto em dobro
  const draft = createDraft168(cid, actor, {
    entity_id: x.entity_id || undefined, customer_doc: x.customer_doc, customer_name: x.customer_name, customer_email: x.customer_email || undefined, customer_phone: x.customer_phone || undefined,
    items, doc_type: 'fatura', meio: x.kind === 'antecipada' ? 'antecipada' : m.gen_measurement ? 'medicao' : 'normal', issue_date: x.issue_date, due_date: x.due_date,
    competence: x.issue_date.slice(0, 7), plate: x.plate || undefined, contract_master_number: String(m.number), parcelas: x.installments > 1 ? x.installments : undefined,
    intervalo_dias: x.installments > 1 ? x.interval_days || undefined : undefined, notes: x.notes || undefined, origin: 'contrato_master', source_ref: `fm_billing:${x.id}`,
    internal_notes: `Contrato master ${m.number} — rascunho nº ${x.number} (${BILLING_KIND[x.kind]}) enviado por ${u.name || u.id}${b.note ? ` · ${String(b.note).slice(0, 300)}` : ''}`,
  });
  db.prepare('UPDATE fm_billings SET draft168_id = ? WHERE id = ?').run(draft.id, x.id);
  history(cid, m.id, 'rascunho_enviado_faturamento', `Rascunho nº ${x.number} → Faturamento (rascunho #${draft.id})`, u.id);
  audit(cid, who(u), 'fleet.rascunho_enviado_faturamento', 'fm_billing', x.id, { draft168: draft.id, total_cents: x.total_cents });
  return { ...billingDetail(cid, actor, x.id), draft168: { id: draft.id, total_cents: draft.total_cents ?? null } };
}
const fmOfDraft = (cid, d) => { const m = /^fm_billing:(\d+)$/.exec(d?.source_ref || ''); return m ? db.prepare("SELECT * FROM fm_billings WHERE id = ? AND company_id = ? AND status = 'rascunho' AND draft168_id = ?").get(Number(m[1]), cid, d.id) : null; }; // 180: só o rascunho que o master enviou
draftEmitHooks.push((cid, actor, d, inv) => {
  const x = fmOfDraft(cid, d);
  if (!x) return;
  const m = db.prepare('SELECT * FROM fm_masters WHERE id = ?').get(x.master_id);
  finalizeBilling(cid, actor.user || { id: null }, x, m, { invoiceId: inv?.id || null });
  history(cid, m.id, 'rascunho_aprovado', `Rascunho nº ${x.number}: fatura emitida pelo Faturamento (id ${inv?.id})`, actor.user?.id || null);
  audit(cid, who(actor.user || { id: null }), 'fleet.rascunho_aprovado', 'fm_billing', x.id, { total_cents: x.total_cents, fatura: inv?.id || null, via: 'faturamento_168' });
});
draftDiscardHooks.push((cid, actor, d) => {
  const x = fmOfDraft(cid, d);
  if (!x) return;
  db.prepare('UPDATE fm_billings SET draft168_id = NULL WHERE id = ?').run(x.id); // volta a ser rascunho do master (pode reenviar, aprovar aqui ou descartar)
  history(cid, x.master_id, 'rascunho_devolvido', `Rascunho nº ${x.number}: descartado no Faturamento (volta ao master)`, actor.user?.id || null);
});

// 182 (decisão delegada de 22/12/2026, P-180b — docs/DECISOES-2026-12-21.md § 9, item 4): a FATURA VIGENTE de um rascunho
// do master CANCELADA no 🧾 Faturamento REABRE O CICLO — o rascunho emitido fica "descartada" (com o motivo e o número
// da fatura), e cada contratinho volta para "a faturar" (Aberto com o ciclo fechado, ou Fechado se já estava
// encerrado), com o adiantamento abatido devolvido. NENHUMA fatura nova é gerada sozinha: alguém gera o rascunho de
// novo em Faturar. O ciclo seguinte que a renovação já abriu continua como está (não é apagado nem aberto de novo).
// Fatura antecipada: o adiantamento só é desfeito se ainda não foi abatido em outra fatura. Na transação do cancelamento.
invoiceCancelHooks.push((cid, actor, inv, why) => {
  const x = db.prepare("SELECT * FROM fm_billings WHERE company_id = ? AND invoice_id = ? AND status = 'emitida'").get(cid, inv.id);
  if (!x) return;
  const uid = actor?.user?.id || null;
  const t = now();
  const motivo = `Fatura nº ${inv.number} cancelada no Faturamento: ${String(why || '').slice(0, 400)}`;
  db.prepare("UPDATE fm_billings SET status = 'descartada', discarded_by = ?, discarded_at = ?, discard_reason = ? WHERE id = ?").run(uid, t, motivo, x.id);
  const reabertos = []; const avisos = [];
  for (const c of db.prepare('SELECT c.*, bc.cents AS bc_cents FROM fm_billing_contracts bc JOIN fm_contracts c ON c.id = bc.contract_id WHERE bc.billing_id = ?').all(x.id)) {
    if (x.kind === 'antecipada') {
      const adv = Math.max(0, c.bc_cents || 0);
      if ((c.advance_cents || 0) - adv >= (c.advance_used_cents || 0)) db.prepare('UPDATE fm_contracts SET advance_cents = advance_cents - ?, updated_at = ? WHERE id = ?').run(adv, t, c.id);
      else avisos.push(`${c.seq}: adiantamento já abatido em outra fatura (conferir)`);
      reabertos.push(c.seq);
      continue;
    }
    const preso = db.prepare("SELECT b.id FROM fm_billing_contracts bc JOIN fm_billings b ON b.id = bc.billing_id WHERE bc.contract_id = ? AND b.status = 'rascunho' ORDER BY b.id LIMIT 1").pluck().get(c.id) || null;
    if (c.status === 'faturado') {
      const calc = json(c.calc_json, { advance_used_cents: 0 });
      db.prepare('UPDATE fm_contracts SET status = ?, invoiced_at = NULL, advance_used_cents = MAX(0, advance_used_cents - ?), billing_id = ?, updated_at = ? WHERE id = ?')
        .run(x.kind === 'pos_devolucao' || json(c.close_json, null) ? 'fechado' : 'aberto', calc.advance_used_cents || 0, preso, t, c.id);
    } else if (c.billing_id === x.id) db.prepare('UPDATE fm_contracts SET billing_id = ?, updated_at = ? WHERE id = ?').run(preso, t, c.id);
    reabertos.push(c.seq);
  }
  history(cid, x.master_id, 'ciclo_reaberto', `Rascunho nº ${x.number}: ${motivo}. Ciclo(s) ${reabertos.join(', ') || '—'} de volta para "a faturar" (nenhuma fatura nova foi gerada)${avisos.length ? `. ${avisos.join('; ')}` : ''}`, uid);
  audit(cid, { type: 'user', id: uid }, 'fleet.ciclo_reaberto_fatura_cancelada', 'fm_billing', x.id, { master: x.master_id, fatura: inv.id, fatura_numero: inv.number, tipo: x.kind, contratinhos: reabertos, motivo: why, avisos });
});

/** Renova o ciclo: novo contratinho "Aberto" a partir do fim do anterior (mesmo carro, mesmos valores). */
function renew(cid, u, m, c) {
  const fresh = db.prepare('SELECT * FROM fm_masters WHERE id = ?').get(m.id);
  const reason = !['em_vigencia', 'aberto', 'em_assinatura', 'vencido'].includes(fresh.status) ? `master ${MASTER_STATUS[fresh.status]}`
    : (() => { const start = C.nextStart(c.end_at, fresh.renewal_type); return fresh.end_date && start.slice(0, 10) >= fresh.end_date ? 'fim da vigência do master' : null; })()
      || (blockStatus(cid, fresh.customer_doc).blocked ? 'cliente inadimplente (bloqueado; só o administrador desbloqueia)' : null);
  if (reason) { db.prepare('UPDATE fm_contracts SET no_renew_reason = ? WHERE id = ?').run(reason, c.id); history(cid, m.id, 'sem_renovacao', `${c.seq}: ${reason}`, u.id, c.id); return null; }
  const start = C.nextStart(c.end_at, fresh.renewal_type);
  const end = C.periodEnd(start, fresh.renewal_type, fresh.renewal_days);
  const seq = (db.prepare('SELECT MAX(seq) FROM fm_contracts WHERE master_id = ?').pluck().get(m.id) || 0) + 1;
  const t = now();
  const nid = Number(db.prepare(`INSERT INTO fm_contracts (company_id, master_id, item_id, item_vehicle_id, seq, vehicle_id, plate, model_name, start_at, end_at, status, period_cents, km_cents, franchise_km, extra_hour_cents,
      discount_pct_e2, driver_name, driver_doc, available_at, delivered_at, moved_out_at, start_km, fuel_out, fleet_use_id, km_carry_in, fuel_price_cents, renewed_from_id, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'aberto', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(cid, m.id, c.item_id, c.item_vehicle_id, seq, c.vehicle_id, c.plate, c.model_name, start, end, c.period_cents, c.km_cents, c.franchise_km, c.extra_hour_cents, c.discount_pct_e2,
      c.driver_name, c.driver_doc, c.available_at, c.delivered_at, c.moved_out_at, c.end_km ?? c.start_km, c.fuel_out, c.fleet_use_id, m.km_on_close ? 0 : (c.km_carry_out || 0), c.fuel_price_cents, c.id, u.id, t, t).lastInsertRowid);
  db.prepare('UPDATE fm_contracts SET renewed_to_id = ? WHERE id = ?').run(nid, c.id);
  history(cid, m.id, 'renovado', `Contratinho ${c.seq} faturado → ${seq} aberto (${brDt(start)} a ${brDt(end)})`, u.id, nid);
  return nid;
}

/** Renovar manualmente o ciclo que não renovou (ex.: depois do desbloqueio do administrador). */
export function renewManual(cid, actor, id) {
  const u = P.editar(actor);
  const { c, m } = contractRow(cid, actor, id);
  if (c.status !== 'faturado' || c.renewed_to_id) throw fail('SITUACAO', 'Só contratinho faturado e ainda não renovado', 409);
  if (json(c.close_json, null)) throw fail('ENCERRADO', 'Contratinho encerrado não renova: gere um novo contrato', 409);
  assertNotBlocked(cid, m.customer_doc, 'abrir novo ciclo');
  const nid = db.transaction(() => renew(cid, u, m, c))();
  if (!nid) throw fail('SEM_RENOVACAO', `Não renovou: ${db.prepare('SELECT no_renew_reason FROM fm_contracts WHERE id = ?').pluck().get(c.id)}`, 409);
  db.prepare('UPDATE fm_contracts SET no_renew_reason = NULL WHERE id = ?').run(c.id);
  audit(cid, who(u), 'fleet.renovacao_manual', 'fm_contract', c.id, { novo: nid });
  return contractDetail(cid, actor, nid);
}

export function billingDocPage(cid, actor, id) {
  P.ver(actor);
  const { x } = billingRow(cid, actor, id);
  if (!x.doc_html) throw notFound('Documento não emitido aqui (fatura: veja no Faturamento)');
  return x.doc_html;
}

// ------------------------------------------------------------------ impressão do master e do contratinho
export function masterPrintPage(cid, actor, id) {
  const d = masterDetail(cid, actor, id);
  const e = entityOf(cid, d.entity_id);
  const sal = ehMarcaSal(cid, e?.razao, e?.fantasia);
  const row = (k, v) => (v == null || v === '' ? '' : `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`);
  const sec = (title, inner) => (inner.trim() ? `<h2>${esc(title)}</h2>${inner}` : '');
  const fieldsTable = (fields) => `<table>${fields.map((f) => {
    let v = d[f.col];
    if (f.type === 'bool') v = v ? 'Sim' : '';
    else if (f.type === 'enum') v = f.options[v] || v;
    else if (f.type === 'money') v = v != null ? brl(v) : '';
    else if (f.type === 'pct') v = v ? `${(v / 100).toFixed(2).replace('.', ',')}%` : '';
    else if (f.type === 'date') v = brDt(v);
    else if (f.type === 'entity') v = e ? `${e.razao} — ${e.cnpj}` : '';
    else if (f.type === 'unit') v = v ? db.prepare('SELECT name FROM units WHERE id = ?').pluck().get(v) : '';
    return row(f.label, v);
  }).join('')}</table>`;
  const list = (rows, cols) => (rows.length ? `<table><thead><tr>${cols.map(([, l]) => `<th>${esc(l)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${cols.map(([k, , fmt]) => `<td>${esc(fmt ? fmt(r[k], r) : r[k] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '');
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Contrato master nº ${d.number}</title>
<style>body{font:13px system-ui,sans-serif;color:#111;max-width:900px;margin:24px auto;padding:0 16px}h1{font-size:20px}h2{font-size:15px;margin:18px 0 6px;border-bottom:2px solid #B62025}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:4px 6px;border-bottom:1px solid #e5e5e5;vertical-align:top}th{width:34%;color:#444;font-weight:600}
@media screen and (max-width:600px){table{display:block;overflow-x:auto}}@media print{button{display:none}}</style></head><body>
${marcaDocOuLogo(cid, [e?.razao, e?.fantasia], { faixa: true })}<h1>Contrato master nº ${d.number} — ${esc(d.description)}</h1><p>Situação: <b>${esc(d.status_label)}</b></p>
${MASTER_SECTIONS.map((s) => sec(s.label, fieldsTable(s.fields))).join('')}
${sec('Pessoas e papéis', list(d.pessoas, [['name', 'Nome'], ['doc', 'CPF/CNPJ'], ['role', 'Papel', (v) => ROLES[v] || v], ['phone', 'Telefone', fmtTel], ['email', 'E-mail']]))}
${sec('Grupo faturamento', list(d.grupo, [['name', 'Cliente'], ['doc', 'CPF/CNPJ']]))}
${sec('Itens', list(d.itens, [['model_name', 'Modelo'], ['qty', 'Qtde'], ['period_cents', 'Valor período', (v) => brl(v)], ['km_cents', 'Valor km rodado', (v) => brl(v)], ['franchise_km', 'Franquia km'], ['extra_hour_cents', 'Hora extra', (v) => brl(v)], ['pickup_location', 'Local retirada']]))}
${sec('Placas', list(d.itens.flatMap((i) => i.vehicles.map((v) => ({ ...v, model: i.model_name }))), [['plate', 'Placa'], ['model', 'Modelo'], ['driver_name', 'Condutor']]))}
${sec('Impostos', list(d.impostos, [['tax', 'Imposto'], ['pct_e2', 'Percentual', (v) => `${(v / 100).toFixed(2).replace('.', ',')}%`], ['withhold', 'Reter', (v) => (v ? 'Sim' : 'Não')]]))}
${sec('Formas de pagamento', list(d.pagamentos, [['method', 'Forma', (v) => PAY_METHODS[v] || v], ['kind', 'Tipo'], ['installments', 'Parcelas'], ['amount_cents', 'Valor', (v) => (v != null ? brl(v) : '')], ['principal', 'Principal', (v) => (v ? 'Sim' : '')]]))}
${botaoImprimir()}</body></html>`;
}
export function contractPrintPage(cid, actor, id) {
  const d = contractDetail(cid, actor, id);
  const m = masterRow(cid, actor, d.master_id);
  const e = entityOf(cid, m.entity_id);
  const calc = d.calc;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Contrato ${m.number}/${d.seq}</title>
<style>body{font:13px system-ui,sans-serif;max-width:800px;margin:24px auto;padding:0 16px}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:4px 6px;border-bottom:1px solid #e5e5e5}td.n{text-align:right}@media print{button{display:none}}</style></head><body>
${marcaDocOuLogo(cid, [e?.razao, e?.fantasia], { faixa: true })}<h1>Contrato ${m.number}/${d.seq} — ${esc(d.plate)}</h1>
<p>Cliente: <b>${esc(m.customer_name)}</b> (${esc(m.customer_doc)})<br>Empresa: ${esc(e ? `${e.razao} — ${e.cnpj}` : '')}<br>Período: ${brDt(d.start_at)} a ${brDt(d.end_at)} · Situação: <b>${esc(d.status_label)}</b></p>
<table><tr><th>Modelo</th><td>${esc(d.model_name || '')}</td></tr><tr><th>Valor período</th><td>${brl(d.period_cents)}</td></tr><tr><th>Franquia</th><td>${d.franchise_km || 0} km · ${brl(d.km_cents)}/km excedente</td></tr>
<tr><th>Saída</th><td>${brDt(d.moved_out_at)} ${d.start_km != null ? `· ${d.start_km} km` : ''}</td></tr><tr><th>Devolução</th><td>${brDt(d.returned_at)} ${d.return_km != null ? `· ${d.return_km} km` : ''}</td></tr></table>
${calc ? `<h2>Resumo da locação</h2><table>${calc.lines.map((l) => `<tr><td>${esc(l.description)}</td><td class="n">${brl(l.cents)}</td></tr>`).join('')}<tr><th>Total</th><td class="n"><b>${brl(calc.total_cents)}</b></td></tr></table>` : ''}
${botaoImprimir()}</body></html>`;
}

/** Enviar e-mail com o master ou o contratinho (link não; o texto resumido). Sem SMTP: 409 (P-10). */
export async function sendDocEmail(cid, actor, kind, id, b = {}, { mailer = null } = {}) {
  const u = P.ver(actor);
  requirePerm(actor, 'fleet.editar', 'Sem permissão: enviar contrato por e-mail');
  const d = kind === 'master' ? masterDetail(cid, actor, id) : contractDetail(cid, actor, id);
  const mid = kind === 'master' ? d.id : d.master_id;
  const m = masterRow(cid, actor, mid);
  const to = txt(b.to, 200) || m.customer_email;
  if (!to || !isEmail(to)) throw fail('EMAIL', 'Informe o e-mail do cliente');
  const mail = mailer || await import('../core/mailer.js');
  if (!mail.mailConfigured()) throw fail('SMTP', 'E-mail do sistema não configurado (Ajustes › E-mail): nada foi enviado', 409);
  const html = kind === 'master' ? masterPrintPage(cid, actor, id) : contractPrintPage(cid, actor, id);
  const em = entityOf(cid, m.entity_id); // 173
  await mail.sendMail({ companyId: cid, emissor: [em?.razao, em?.fantasia], to, subject: kind === 'master' ? `Contrato master nº ${m.number}` : `Contrato ${m.number}/${d.seq}`, text: 'Segue o contrato em anexo (abra no navegador para imprimir).', attachments: [{ filename: 'contrato.html', content: html, contentType: 'text/html' }] });
  history(cid, m.id, 'email', `${kind === 'master' ? 'Master' : `Contratinho ${d.seq}`} → ${to}`, u.id, kind === 'master' ? null : d.id);
  audit(cid, who(u), 'fleet.email', kind === 'master' ? 'fm_master' : 'fm_contract', id, null);
  return { ok: true, to };
}

// ------------------------------------------------------------------ tarifas CaaS
function tariffRow(cid, id) {
  const t = db.prepare('SELECT * FROM fm_tariffs WHERE id = ? AND company_id = ? AND deleted_at IS NULL').get(Number(id), cid);
  if (!t) throw notFound('Tarifa não encontrada');
  return decodeLists(t, TARIFF_FIELDS);
}
function checkTariff(cid, data, cur = {}) {
  const x = { ...cur, ...data };
  if (x.specific && !(x.period_days > 0)) throw fail('PERIODO_DIAS', 'Tarifa específica: informe o período (dias)');
  if (!x.free_km && x.charge_type !== 'extra' && 'franchise_km' in data && !(x.franchise_km > 0) && x.km_cents > 0) throw fail('FRANQUIA', 'Sem "Km livre", informe a franquia de km');
  if (data.entity_ids) for (const eid of json(data.entity_ids, [])) if (!entityOf(cid, eid)) throw fail('EMPRESA', `Empresa ${eid} não encontrada`);
  if (data.model_id && !data.model_name) data.model_name = db.prepare("SELECT brand || ' ' || model FROM vehicle_models WHERE id = ? AND company_id = ?").pluck().get(data.model_id, cid) || null;
}
export function listTariffs(cid, actor, f = {}) {
  P.ver(actor);
  const args = [cid]; let where = 'company_id = ? AND deleted_at IS NULL';
  if (f.active === '1' || f.active === '0') { where += ' AND active = ?'; args.push(Number(f.active)); }
  if (f.term_months) { where += ' AND term_months = ?'; args.push(Number(f.term_months)); }
  if (f.q) { const sa = contemSemAcento(['description', 'model_name', 'period_description'], txt(f.q, 60)); where += ` AND (description LIKE ? OR model_name LIKE ? OR period_description LIKE ? OR ${sa.sql})`; const q = `%${txt(f.q, 60)}%`; args.push(q, q, q, ...sa.args); } // 220 (P-219d)
  let rows = db.prepare(`SELECT * FROM fm_tariffs WHERE ${where} ORDER BY model_name, term_months`).all(...args).map((t) => decodeLists(t, TARIFF_FIELDS));
  if (f.entity_id) rows = rows.filter((t) => !t.entity_ids?.length || t.entity_ids.includes(Number(f.entity_id)));
  return rows;
}
export function saveTariff(cid, actor, id, b = {}) {
  const u = P.editar(actor);
  const t = now();
  if (id) {
    const cur = tariffRow(cid, id);
    const data = cleanAll(TARIFF_FIELDS, b);
    for (const f of TARIFF_FIELDS) if (f.required && f.col in data && (data[f.col] == null || data[f.col] === '')) throw fail('OBRIGATORIO', `Preencha: ${f.label}`);
    checkTariff(cid, data, cur);
    if (!Object.keys(data).length) return tariffRow(cid, id);
    data.updated_at = t;
    emBrancoViraPadrao('fm_tariffs', data);
    db.prepare(`UPDATE fm_tariffs SET ${Object.keys(data).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(data), cur.id);
    audit(cid, who(u), 'fleet.tarifa_editada', 'fm_tariff', cur.id, { campos: Object.keys(data) });
    return tariffRow(cid, cur.id);
  }
  const data = cleanAll(TARIFF_FIELDS, { ...b, model_name: b.model_name || (b.model_id ? db.prepare("SELECT brand || ' ' || model FROM vehicle_models WHERE id = ? AND company_id = ?").pluck().get(Number(b.model_id), cid) : '') }, { creating: true });
  checkTariff(cid, data);
  const row = emBrancoViraPadrao('fm_tariffs', { company_id: cid, ...data, created_by: u.id, created_at: t, updated_at: t });
  const cols = Object.keys(row);
  const nid = Number(db.prepare(`INSERT INTO fm_tariffs (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...Object.values(row)).lastInsertRowid);
  audit(cid, who(u), 'fleet.tarifa_criada', 'fm_tariff', nid, { modelo: data.model_name, prazo: data.term_months });
  return tariffRow(cid, nid);
}
export function deleteTariff(cid, actor, id) {
  const u = P.editar(actor);
  const cur = tariffRow(cid, id);
  db.prepare('UPDATE fm_tariffs SET deleted_at = ?, active = 0 WHERE id = ?').run(now(), cur.id); // fica guardada (itens que a usaram continuam com os valores copiados)
  audit(cid, who(u), 'fleet.tarifa_excluida', 'fm_tariff', cur.id, null);
  return { ok: true };
}
const CSV_COLS = ['id', 'model_name', 'description', 'period_description', 'term_months', 'period_cents', 'franchise_km', 'km_cents', 'free_km', 'extra_hour_cents', 'discount_pct_e2', 'charge_type', 'specific', 'period_days', 'active', 'entity_ids'];
const csvCell = (v) => { let s = Array.isArray(v) ? v.join(' ') : String(v ?? ''); if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s)) s = `'${s}`; /* 180: sem fórmula no Excel */ return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function exportTariffsCsv(cid, actor, f = {}) {
  const rows = listTariffs(cid, actor, f);
  return `\ufeff${CSV_COLS.join(';')}\n${rows.map((r) => CSV_COLS.map((k) => csvCell(r[k])).join(';')).join('\n')}\n`;
}
function parseCsv(text) {
  const s = String(text || '').replace(/^\ufeff/, '');
  const sep = separadorCsv(s, [';', ',']); // 214 (P-209e): um separador só por arquivo (antes ; e , separavam ao mesmo tempo e o valor "1,50" virava duas colunas)
  const out = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"') q = true; else if (ch === sep) { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; row.push(cell); out.push(row); row = []; cell = ''; } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out.filter((r) => r.some((c) => c.trim()));
}
/** Importar planilha (CSV com o cabeçalho do exportar). Linha com id = atualiza; sem id = nova. Tudo ou nada. */
export function importTariffsCsv(cid, actor, text) {
  P.editar(actor);
  const rows = parseCsv(text);
  if (rows.length < 2) throw fail('PLANILHA', 'Planilha vazia (use o arquivo do "Exportar")');
  const head = rows[0].map((h) => h.trim());
  if (!head.includes('model_name') || !head.includes('term_months')) throw fail('PLANILHA', 'Cabeçalho inválido: use o arquivo do "Exportar"');
  let created = 0; let updated = 0;
  db.transaction(() => {
    rows.slice(1).forEach((r, i) => {
      const o = Object.fromEntries(head.map((h, k) => [h, (r[k] ?? '').trim()]).filter(([h]) => CSV_COLS.includes(h)));
      try {
        const id = Number(o.id) || null; delete o.id;
        if (o.entity_ids !== undefined) o.entity_ids = o.entity_ids.split(/\s+/).filter(Boolean);
        for (const k of ['free_km', 'specific', 'active']) if (o[k] !== undefined) o[k] = /^(1|sim|true|s)$/i.test(o[k]) ? 1 : 0;
        if (id) { saveTariff(cid, actor, id, o); updated++; } else { saveTariff(cid, actor, null, o); created++; }
      } catch (err) { throw fail(err.code || 'PLANILHA', `Linha ${i + 2}: ${err.message}`, err.status || 400); }
    });
  })();
  return { created, updated };
}

// ------------------------------------------------------------------ exportar (Faturar Contrato Master › Excel)
export function exportContractsCsv(cid, actor, f = {}) {
  const rows = listContracts(cid, actor, f, { teto: 0 }); // 219: a planilha leva todos os contratos do filtro (antes: parava nos 1.000 da tela, sem aviso)
  const cols = [['master_number', 'Nº contrato master'], ['seq', 'Nº contrato'], ['customer_name', 'Cliente'], ['customer_doc', 'CPF/CNPJ'], ['plate', 'Placa'], ['entity_name', 'Empresa'], ['start_at', 'Início'], ['end_at', 'Término'], ['status_label', 'Situação'], ['closed_at', 'Encerramento'], ['period_cents', 'Período (centavos)'], ['calc_total_cents', 'Total calculado (centavos)'], ['advance_cents', 'Adiantamento (centavos)']];
  return `\ufeff${cols.map(([, l]) => l).join(';')}\n${rows.map((r) => cols.map(([k]) => csvCell(k === 'closed_at' ? (r.closed_at ? 'Sim' : 'Não') : k === 'start_at' || k === 'end_at' ? brDt(r[k]) /* 199: dd/mm/aaaa, não AAAA-MM-DD */ : r[k])).join(';')).join('\n')}\n`;
}

export function meta(cid, actor) {
  P.ver(actor);
  return {
    master_status: MASTER_STATUS, contract_status: CONTRACT_STATUS, billing_kind: BILLING_KIND, doc_types: DOC_TYPES, meas_status: MEAS_STATUS, fuel_levels: FUEL_LEVELS, pay_methods: PAY_METHODS,
    master_sections: MASTER_SECTIONS, children: Object.fromEntries(Object.entries(CHILDREN).map(([k, v]) => [k, { label: v.label, parent: v.parent, fields: v.fields }])),
    contract_fields: CONTRACT_FIELDS, tariff_fields: TARIFF_FIELDS,
    entities: db.prepare('SELECT id, razao, fantasia, cnpj FROM legal_entities WHERE company_id = ? AND active = 1 ORDER BY is_default DESC, razao').all(cid),
    units: db.prepare('SELECT id, name FROM units WHERE company_id = ? AND active = 1 ORDER BY name').all(cid),
    models: db.prepare("SELECT id, brand || ' ' || model AS name FROM vehicle_models WHERE company_id = ? AND active = 1 ORDER BY brand, model").all(cid),
    tariffs: db.prepare('SELECT id, description, model_name, term_months FROM fm_tariffs WHERE company_id = ? AND deleted_at IS NULL AND active = 1 ORDER BY model_name').all(cid),
    config: getConfig(cid),
    can: { editar: can(actor, 'fleet.editar'), encerrar: can(actor, 'fleet.encerrar'), faturar: can(actor, 'fleet.faturar'), aprovar: can(actor, 'fleet.aprovar'), emitir_fatura: can(actor, 'faturamento.emitir'), admin: isAdmin(actor) },
    perm_nomes: { faturar: nomeDaPermissao('fleet.faturar') }, // 220 (P-218b): a tela diz qual permissão falta pelo nome que aparece em Compliance › Perfis e acessos
  };
}
