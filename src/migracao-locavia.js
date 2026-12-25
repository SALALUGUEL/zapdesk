// ---------------------------------------------------------------------------
// FRENTE 171 — MIGRAÇÃO DO LOCAVIA SEM PERDA (estende o importador M25, src/migracao.js). Documentação:
// docs/MIGRACAO.md (layout esperado de cada planilha) e sal/MIGRACAO-LOCAVIA.md.
//
// O formato REAL da exportação depende da InfoSistemas (P-23/P-04): aqui vale o layout PROVÁVEL (um arquivo por
// entidade, primeira linha com os títulos). O mapeamento coluna → campo continua na tela (e é salvo), então um título
// diferente não impede nada. Toda coluna que não tiver campo fica guardada na linha bruta (migr_raw).
//
// Entidades acrescentadas (além de clientes, veículos, contratos/faturas/recibos de histórico, contas, multas,
// manutenções e reservas futuras do 118/121):
//   cadastros ..... veículo completo (todos os campos da 169), cliente completo (situação, crédito, RG, grupo…),
//                   condutores, endereços, contatos, análises de crédito
//   tarifas ....... Tarifas Acordo (169), tarifas RAC por modelo (balcão), tarifas CaaS (167), taxas do veículo (169)
//   contratos ..... contrato master (167), seus ITENS e SERVIÇOS ADICIONAIS do item (179) e CONTRATINHOS ABERTOS como
//                   operacionais (ciclo atual, saída na Frota), ligados ao item quando dá para identificar;
//                   contratos RAC ABERTOS (uso aberto na Frota + histórico para a numeração)
//   financeiro .... faturas em aberto com PARCELAS (conta a receber por parcela, régua pausada), alienações (170) com
//                   as parcelas restantes (conta a pagar por parcela)
//   frota ......... OS abertas e seus itens (170), sinistros, desmobilizações, NF de entrada (compras)
// Regras: nada gera cobrança, mensagem nem lançamento automático (saldos entram como estão: conta a receber com régua
// de cobrança PAUSADA e invisível no portal; contrato master com faturamento automático DESLIGADO; taxa e alienação sem
// gerar contas a pagar; status do carro vem do arquivo de veículos e não é mudado pelos outros lotes); numeração
// continua do último número do LOCAVIA (master, OS e sinistro seguem MAX+1; contrato RAC e fatura pela tela de
// numeração); importação real só por pessoa com migracao.importar (HUMAN_ONLY), depois da simulação obrigatória.
// ANEXOS: pacote ZIP (ou arquivos soltos) com o nome "CHAVE__arquivo.pdf" ou pasta "CHAVE/arquivo.pdf" → ligado ao
// registro importado com aquela chave de origem; simulação antes, cifrado no disco (src/crm/documents.js).
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import multer from 'multer';
import { db, DATA_DIR } from './db.js';
import { migration, hasColumn } from './core/migrate.js';
import { audit } from './core/tenancy.js';
import { requirePerm, PermissionError, can, nomeDaPermissao } from './core/permissions.js';
import { isRestricted, scopeOf, vehicleInScope } from './core/escopo.js';
import { digits, fmtDoc } from './core/validate.js';
import { encrypt, decrypt, sniffMime } from './crm/documents.js';
import { anonymizeHooks } from './crm/hooks.js';
import * as M from './migracao.js';
import { numberingConfig } from './contracts/store.js';
import { FUEL_TYPES, OWNER_SITUATIONS, RESTRICTIONS } from './frota/cadastro-locavia.js';
import { SITUATIONS, GENDERS, MARITAL, RISKS, CREDIT_RESULTS, ADDRESS_KINDS } from './crm/pessoas-locavia.js';
import { AGREEMENT_MODES } from './rent/rac-locavia.js';
import { MASTER_SECTIONS, MASTER_STATUS, CONTRACT_STATUS } from './fleet-master/store.js';
import { STATUS as ALIEN_STATUS, AMORT } from './frota/alienacao.js';
import { DISPOSAL_STATUS, DISPOSAL_REASONS } from './frota/desmobilizacao.js';
import { KINDS as CLAIM_KINDS, STATUS as CLAIM_STATUS } from './frota/sinistros.js';
import { KINDS as OS_KINDS, STATUS as OS_STATUS } from './frota/ordens.js';
import './frota/os-170.js';
import './frota/sinistros-170.js';
import './frota/desmob-170.js';
import { NF_STATUS, NF_MODELS } from './compras-170.js';
import { veCliente, clienteDoRegistro, carteiraDe } from './crm/carteira-197.js'; // 197 (P-180f): restrição por carteira nos dados de origem

const { fieldDef: F, fieldTypes: T, RefuseRow: Refuse, DupRow: Dup, customerByDoc, vehicleByPlate, entityFor, norm } = M;

// Tabelas que recebem o id do lote (alvos e filhas)
const TABLES_171 = ['crm_condutores', 'crm_addresses', 'crm_contacts', 'crm_credit_analyses', 'rac_tariff_agreements', 'vehicle_models', 'fm_tariffs', 'fleet_taxes', 'fleet_tax_values',
  'fm_masters', 'fm_contracts', 'fleet_uses', 'p170_alien_contracts', 'p170_alien_vehicles', 'p170_fin_drafts', 'fleet_work_orders', 'fleet_work_order_items', 'fleet_claims', 'fleet_disposals', 'p170_nf_entries'];
migration('171_migracao_locavia', (d) => {
  for (const t of TABLES_171) {
    if (!d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t)) continue;
    if (!d.prepare(`PRAGMA table_info(${t})`).all().some((c) => c.name === 'migr_batch_id')) d.exec(`ALTER TABLE ${t} ADD COLUMN migr_batch_id INTEGER`);
  }
});

// ---------------------------------------------------------------------------- tipos e tradutores
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const TB = (v, label) => {
  const s = norm(v); if (!s) return null;
  if (/^(s|sim|1|true|x|yes|y|ativo|ativa)$/.test(s)) return 1;
  if (/^(n|nao|0|false|no|inativo|inativa)$/.test(s)) return 0;
  throw new Refuse(`${label}: use sim ou não (${String(v).trim()})`);
};
const TPCT = (v, label) => {
  const s = String(v ?? '').replace('%', '').trim(); if (!s) return null;
  const n = Number(s.replace(/\./g, (m, i, all) => (all.includes(',') ? '' : m)).replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > 100) throw new Refuse(`${label}: percentual inválido (${String(v).trim()})`);
  return Math.round(n * 100) / 100;
};
const TFUEL = (v, label) => { // combustível em oitavos (0..8) ou fração ("1/2", "3/4", "cheio")
  const s = norm(v); if (!s) return null;
  if (/cheio/.test(s)) return 8; if (/vazio|reserva/.test(s)) return 0;
  const fr = /^(\d)\s+(\d)$/.exec(s); if (fr) return Math.round((Number(fr[1]) / Number(fr[2])) * 8);
  const n = Number(s); if (Number.isInteger(n) && n >= 0 && n <= 8) return n;
  throw new Refuse(`${label}: use oitavos (0 a 8), fração (1/2) ou cheio/vazio (${String(v).trim()})`);
};
/** Lista fixa: aceita a chave ou o texto (começo do rótulo). Não reconhecido = undefined (vira aviso; o dado fica bruto). */
const en = (map) => (ctx, v) => {
  const n = norm(v); if (!n) return null;
  for (const [k, l] of Object.entries(map)) if (norm(k) === n || norm(l) === n) return k;
  for (const [k, l] of Object.entries(map)) { const head = norm(String(l).split(/[(—]/)[0]); if ((n.length >= 3 && norm(l).startsWith(n)) || (head && n.startsWith(head))) return k; }
  return undefined;
};
const enStrict = (map, label, def = null) => (v) => { if (v == null || v === '') return def; const k = en(map)(null, v); if (k === undefined) throw new Refuse(`${label} não reconhecido (${v}): use ${Object.keys(map).join(', ')}`); return k; };
const aux = (kind) => (ctx, v) => db.prepare('SELECT id, name FROM crm_aux WHERE company_id = ? AND kind = ?').all(ctx.cid, kind).find((x) => norm(x.name) === norm(v))?.id;
const byCnpj = (ctx, v) => db.prepare('SELECT id, cnpj FROM legal_entities WHERE company_id = ?').all(ctx.cid).find((x) => digits(x.cnpj) === digits(v))?.id;
const byDoc = (ctx, v) => db.prepare('SELECT id FROM customers WHERE company_id = ? AND doc = ?').get(ctx.cid, digits(v))?.id;
const unitByName = (ctx, v) => db.prepare('SELECT id, name FROM units WHERE company_id = ?').all(ctx.cid).find((u) => norm(u.name) === norm(v))?.id;
/** Campo gravado direto numa coluna depois do registro criado (o importador base cuida: applyCols). */
const C = (key, label, type, col, { syn = [], help = '', resolve = null } = {}) => ({ ...F(key, label, type, { syn, help }), col, resolve });
// 203 (P-182e): "dias de débito" e "débito automático" do cliente — conferência da importação
const REGRA_DEBITO = {
  allow: (ctx) => (can(ctx.actor, 'crm.desbloquear') ? null : 'só quem pode desbloquear cliente (o administrador) grava este campo; ficou o padrão da empresa'),
  after: (ctx, out, campos) => { if (out.table === 'customers') audit(ctx.cid, { type: 'user', id: ctx.actor.user.id }, 'crm.regra_debito_alterada', 'customer', out.id, { de: Object.fromEntries(Object.keys(campos).map((k) => [k, null])), para: campos, motivo: `migração lote ${ctx.batch.id}`, lote: ctx.batch.id, linha: ctx.line }); },
};

function colsOf(t) { return new Set(db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name)); }
/** Colunas NOT NULL com valor padrão: null não é enviado (vale o padrão da tabela). */
const notNullDefault = (t) => new Set(db.prepare(`PRAGMA table_info(${t})`).all().filter((c) => c.notnull && c.dflt_value != null).map((c) => c.name));
/** INSERT só com as colunas que existem; company_id, datas, autor e id do lote preenchidos. */
function insertRow(ctx, table, obj) {
  const cols = colsOf(table);
  const row = { company_id: ctx.cid, ...obj };
  if (cols.has('created_at') && row.created_at == null) row.created_at = ctx.t;
  if (cols.has('updated_at') && row.updated_at == null) row.updated_at = ctx.t;
  if (cols.has('created_by') && row.created_by == null) row.created_by = ctx.actor.user.id;
  if (cols.has('migr_batch_id')) row.migr_batch_id = ctx.batch.id;
  const nnd = notNullDefault(table);
  const keys = Object.keys(row).filter((k) => cols.has(k) && row[k] !== undefined && !(row[k] === null && nnd.has(k)));
  return Number(db.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => row[k])).lastInsertRowid);
}
const stampOf = (table, id) => (hasColumn(table, 'updated_at') ? db.prepare(`SELECT updated_at FROM ${table} WHERE id = ?`).pluck().get(id) : null);
const seenIn = (ctx, table, id, what) => M.seenBefore(ctx, table, id, what);
const DOC_CLIENTE = (req = true) => F('cpf_cnpj_cliente', 'CPF/CNPJ do cliente', T.doc, { req, syn: ['cpf cnpj', 'cpf', 'cnpj', 'documento', 'cpf cnpj cliente', 'doc cliente'] });
const EMPRESA = F('cnpj_empresa', 'CNPJ da empresa (emitente)', T.doc, { syn: ['cnpj empresa', 'cnpj emitente', 'empresa', 'emitente', 'filial cnpj'] });
const OBS = F('observacoes', 'Observações', T.text(2000), { syn: ['observacao', 'observacoes', 'obs'] });
const fullObs = (obs, own) => obs([own].filter(Boolean).join('\n'));

// ============================================================================ 1. CADASTROS COMPLETOS (169)
M.extendEntity('veiculos', [
  C('mva', 'MVA (nº interno)', T.text(30), 'mva', { syn: ['mva'] }),
  C('classificacao', 'Classificação', T.text(60), 'classification', { syn: ['classificacao'] }),
  C('ano_modelo', 'Ano modelo', T.year, 'model_year', { syn: ['ano modelo'] }),
  C('ano_fabricacao', 'Data/ano de fabricação', T.text(20), 'manufacture_date', { syn: ['ano fabricacao', 'fabricacao', 'data fabricacao'] }),
  C('combustivel', 'Combustível', T.text(40), 'fuel_type', { syn: ['combustivel', 'tipo combustivel'], resolve: en(FUEL_TYPES) }),
  C('crv', 'Nº do CRV', T.text(30), 'crv_number', { syn: ['crv', 'numero crv'] }),
  C('portas', 'Portas', T.int, 'doors', { syn: ['portas'] }),
  C('passageiros', 'Passageiros', T.int, 'passengers', { syn: ['passageiros', 'lugares'] }),
  C('cnpj_proprietario', 'CNPJ do proprietário (empresa do grupo)', T.doc, 'owner_entity_id', { syn: ['cnpj proprietario', 'proprietario'], resolve: byCnpj }),
  C('municipio_placa', 'Município da placa', T.text(80), 'plate_city', { syn: ['municipio placa', 'cidade placa'] }),
  C('uf_placa', 'UF da placa', T.uf, 'plate_state', { syn: ['uf placa'] }),
  C('patio', 'Pátio', T.text(80), 'yard', { syn: ['patio'] }),
  C('combustivel_atual', 'Combustível atual (oitavos)', TFUEL, 'fuel_level', { syn: ['nivel combustivel', 'combustivel atual'] }),
  C('localizacao', 'Localização', T.text(120), 'location', { syn: ['localizacao', 'local'] }),
  C('restricao', 'Restrição', T.text(60), 'restriction', { syn: ['restricao', 'bloqueio'], resolve: en(RESTRICTIONS) }),
  C('motivo_restricao', 'Motivo da restrição', T.text(300), 'restriction_reason', { syn: ['motivo restricao'] }),
  C('cliente_reservado', 'CPF/CNPJ do cliente para quem está reservado', T.doc, 'reserved_customer_id', { syn: ['cliente reservado'], resolve: byDoc }),
  C('contrato_master', 'Contrato master (referência)', T.text(40), 'master_contract_ref', { syn: ['contrato master'] }),
  C('cnpj_compra', 'CNPJ da empresa compradora', T.doc, 'purchase_entity_id', { syn: ['cnpj compra', 'empresa compra'], resolve: byCnpj }),
  C('nf_compra', 'Nota fiscal de compra', T.text(40), 'purchase_invoice', { syn: ['nf compra', 'nota fiscal compra', 'nota compra'] }),
  C('patrimonio', 'Nº do patrimônio', T.text(40), 'asset_number', { syn: ['patrimonio', 'numero patrimonio'] }),
  C('ordem_investimento', 'Ordem de investimento', T.text(40), 'investment_order', { syn: ['ordem investimento'] }),
  C('situacao_proprietario', 'Situação do proprietário (alienação)', T.text(60), 'owner_situation', { syn: ['situacao proprietario', 'situacao alienacao'], resolve: en(OWNER_SITUATIONS) }),
  C('credor', 'Credor / gravame', T.text(120), 'lien_holder', { syn: ['credor', 'gravame', 'alienado a'] }),
  C('implantacao_numero', 'Nº da implantação', T.text(40), 'implantation_number', { syn: ['implantacao', 'numero implantacao'] }),
  C('implantacao_data', 'Data da implantação', T.date, 'implantation_at', { syn: ['data implantacao'] }),
  C('implantacao_situacao', 'Situação da implantação', T.text(40), 'implantation_status', { syn: ['situacao implantacao'] }),
  C('estoque_comercial', 'Estoque comercial (sim/não)', TB, 'commercial_stock', { syn: ['estoque comercial'] }),
  C('data_assoc_estoque', 'Data de associação ao estoque', T.date, 'stock_assoc_date', { syn: ['data associacao estoque'] }),
  C('pedido_numero', 'Nº do pedido', T.text(40), 'order_number', { syn: ['pedido', 'numero pedido'] }),
  C('pedido_data', 'Data do pedido', T.date, 'order_date', { syn: ['data pedido'] }),
  C('pedido_motivo', 'Motivo do pedido', T.text(120), 'order_reason', { syn: ['motivo pedido'] }),
  C('pedido_item', 'Item do pedido', T.text(60), 'order_item', { syn: ['item pedido'] }),
  C('segmento_negocio', 'Segmentação de negócio', T.text(80), 'business_segment', { syn: ['segmento negocio', 'segmentacao negocio'] }),
  C('segmento_produto', 'Segmentação de produto', T.text(80), 'product_segment', { syn: ['segmento produto', 'segmentacao produto'] }),
  C('itens_serie', 'Itens de série', T.text(2000), 'serial_items', { syn: ['itens serie'] }),
  C('acessorios', 'Acessórios', T.text(2000), 'accessories', { syn: ['acessorios'] }),
  C('venda_prevista_data', 'Data prevista de venda', T.date, 'sale_forecast_date', { syn: ['data prevista venda'] }),
  C('venda_prevista_valor', 'Valor previsto de venda', T.money, 'sale_forecast_cents', { syn: ['valor previsto venda'] }),
  C('entrada_venda', 'Data de entrada para venda', T.date, 'sale_entry_date', { syn: ['entrada venda', 'data entrada venda'] }),
  C('anuncio_venda', 'URL do anúncio de venda (https)', T.text(300), 'sale_ad_url', { syn: ['anuncio', 'url anuncio'], resolve: (ctx, v) => (/^https:\/\/[^\s"'<>]+$/i.test(v) ? v : undefined) }),
  C('deprecia_acessorios', 'Depreciação inclui acessórios (sim/não)', TB, 'depreciation_include_accessories', { syn: ['deprecia acessorios'] }),
  C('valor_acessorios', 'Valor atual dos acessórios', T.money, 'accessories_value_cents', { syn: ['valor acessorios'] }),
  C('depreciacao_mensal', 'Depreciação mensal', T.money, 'depreciation_monthly_cents', { syn: ['depreciacao mensal'] }),
  C('depreciacao_diaria', 'Depreciação diária', T.money, 'depreciation_daily_cents', { syn: ['depreciacao diaria'] }),
  C('tanque', 'Capacidade do tanque (litros)', T.int, 'tank_liters', { syn: ['tanque', 'capacidade tanque'] }),
  C('venc_seguro', 'Vencimento do seguro', T.date, 'insurance_due', { syn: ['vencimento seguro', 'seguro'] }),
  C('custo_fixo_mensal', 'Custo fixo mensal', T.money, 'fixed_monthly_cents', { syn: ['custo fixo', 'custo fixo mensal'] }),
  C('revisao_km', 'Revisão a cada (km)', T.int, 'rev_every_km', { syn: ['revisao km', 'intervalo revisao km'] }),
  C('revisao_meses', 'Revisão a cada (meses)', T.int, 'rev_every_months', { syn: ['revisao meses'] }),
  C('ultima_revisao_km', 'Km da última revisão', T.int, 'last_rev_km', { syn: ['km ultima revisao'] }),
  C('ultima_revisao_data', 'Data da última revisão', T.date, 'last_rev_date', { syn: ['data ultima revisao', 'ultima revisao'] }),
  C('data_venda', 'Data da venda (vendido)', T.date, 'sale_date', { syn: ['data venda'] }),
  C('valor_venda', 'Valor da venda (vendido)', T.money, 'sale_cents', { syn: ['valor venda'] }),
  C('valor_mercado', 'Valor de mercado (FIPE)', T.money, 'market_cents', { syn: ['valor mercado', 'fipe', 'valor fipe'] }),
]);

M.extendEntity('clientes', [
  C('rg', 'RG', T.text(30), 'rg', { syn: ['rg', 'identidade'] }),
  C('rg_orgao', 'RG — órgão emissor', T.text(20), 'rg_issuer', { syn: ['orgao emissor', 'rg orgao'] }),
  C('rg_emissao', 'RG — emissão', T.date, 'rg_issue_date', { syn: ['rg emissao', 'data emissao rg'] }),
  C('rg_validade', 'RG — validade', T.date, 'rg_valid_until', { syn: ['rg validade'] }),
  C('estrangeiro', 'Estrangeiro (sim/não)', TB, 'foreigner', { syn: ['estrangeiro'] }),
  C('passaporte', 'Passaporte', T.text(30), 'passport', { syn: ['passaporte'] }),
  C('sexo', 'Sexo', T.text(20), 'gender', { syn: ['sexo', 'genero'], resolve: en(GENDERS) }),
  C('estado_civil', 'Estado civil', T.text(30), 'marital_status', { syn: ['estado civil'], resolve: en(MARITAL) }),
  C('nacionalidade', 'Nacionalidade', T.text(60), 'nationality', { syn: ['nacionalidade'] }),
  C('inscricao_estadual', 'Inscrição estadual', T.text(30), 'state_registration', { syn: ['inscricao estadual', 'ie'] }),
  C('inscricao_municipal', 'Inscrição municipal', T.text(30), 'municipal_registration', { syn: ['inscricao municipal', 'im'] }),
  C('tipo_assinatura', 'Tipo de assinatura', T.text(40), 'signature_type', { syn: ['tipo assinatura'] }),
  C('situacao', 'Situação (em curso, aprovado, em débito, bloqueado)', T.text(40), 'situation', { syn: ['situacao', 'status cliente', 'situacao cliente'], resolve: en(SITUATIONS) }),
  C('motivo_bloqueio', 'Motivo do bloqueio (Tabelas do CRM)', T.text(80), 'block_reason_id', { syn: ['motivo bloqueio'], resolve: aux('motivo_bloqueio') }),
  C('risco', 'Risco de inadimplência', T.text(20), 'default_risk', { syn: ['risco', 'risco inadimplencia'], resolve: en(RISKS) }),
  C('limite_credito', 'Limite de crédito', T.money, 'credit_limit_cents', { syn: ['limite credito', 'limite'] }),
  C('validade_credito', 'Validade do crédito', T.date, 'credit_valid_until', { syn: ['validade credito'] }),
  C('grupo_economico', 'Grupo econômico (Tabelas do CRM)', T.text(80), 'economic_group_id', { syn: ['grupo economico'], resolve: aux('grupo_economico') }),
  C('area_atuacao', 'Área de atuação (Tabelas do CRM)', T.text(80), 'business_area_id', { syn: ['area atuacao', 'ramo'], resolve: aux('area_atuacao') }),
  // 203 (P-182e): mesma conferência do cadastro (decisão do dono de 22/12/2026, seção 9; src/crm/pessoas-locavia.js › writeGuards):
  // só quem tem crm.desbloquear grava estes dois; fica o motivo "migração lote N" na auditoria de cada cliente.
  { ...C('dias_tolerancia', 'Dias de tolerância para "em débito" (do cliente)', T.int, 'debt_days', { syn: ['dias tolerancia', 'tolerancia'], resolve: (ctx, val) => { const n = Number(val); return Number.isInteger(n) && n >= 0 && n <= 365 ? n : undefined; } }), ...REGRA_DEBITO },
  { ...C('debito_automatico', '"Em débito" automático (sim/não)', TB, 'auto_debt', { syn: ['debito automatico'] }), ...REGRA_DEBITO },
  C('taxa_adm', 'Taxa administrativa própria (%)', TPCT, 'admin_fee_pct', { syn: ['taxa administrativa', 'taxa adm'] }),
]);
M.extendEntity('multas', [
  C('prazo_indicacao', 'Prazo para indicar o condutor', T.date, 'indication_due', { syn: ['prazo indicacao', 'data limite indicacao'] }),
  C('cnh_condutor', 'Condutor (CNH)', T.text(20), 'driver_cnh', { syn: ['cnh condutor'] }),
  C('telefone_cliente', 'Telefone do cliente', T.phone, 'phone', { syn: ['telefone'] }),
]);

// ---- condutores
M.registerEntity('condutores', {
  label: 'Condutores (com ou sem cadastro de cliente)', target: 'crm_condutores', amount: null, key: (v) => v.cpf || (v.cpf_cnpj_cliente ? `${v.cpf_cnpj_cliente}:${norm(v.nome)}` : null),
  fields: [
    F('nome', 'Nome do condutor', T.text(160), { req: true, syn: ['nome', 'condutor', 'nome condutor', 'motorista'] }),
    F('cpf', 'CPF do condutor', T.cpf, { syn: ['cpf', 'cpf condutor'] }),
    DOC_CLIENTE(false),
    C('cnh', 'CNH (número)', T.text(20), 'cnh_number', { syn: ['cnh', 'numero cnh'] }),
    C('cnh_categoria', 'CNH (categoria)', T.text(5), 'cnh_category', { syn: ['categoria cnh', 'categoria'] }),
    C('cnh_validade', 'CNH (validade)', T.date, 'cnh_expires', { syn: ['validade cnh', 'vencimento cnh'] }),
    C('cnh_registro', 'CNH — nº de registro', T.text(20), 'cnh_register_number', { syn: ['registro cnh'] }),
    C('cnh_seguranca', 'CNH — nº de segurança', T.text(20), 'cnh_security_number', { syn: ['seguranca cnh', 'codigo seguranca'] }),
    C('cnh_uf', 'CNH — UF emissora', T.uf, 'cnh_issuer_state', { syn: ['uf cnh'] }),
    C('cnh_primeira', 'CNH — 1ª habilitação', T.date, 'cnh_first_license', { syn: ['primeira habilitacao'] }),
    C('cnh_emissao', 'CNH — emissão', T.date, 'cnh_issue_date', { syn: ['emissao cnh'] }),
    C('telefone', 'Telefone', T.phone, 'phone', { syn: ['telefone', 'celular'] }),
    C('email', 'E-mail', T.email, 'email', { syn: ['email', 'e mail'] }),
    C('nascimento', 'Nascimento', T.date, 'birth_date', { syn: ['nascimento', 'data nascimento'] }),
    C('rg', 'RG', T.text(30), 'rg', { syn: ['rg'] }),
    C('rg_orgao', 'RG — órgão', T.text(20), 'rg_issuer', { syn: ['orgao emissor'] }),
    C('mae', 'Nome da mãe', T.text(160), 'mother_name', { syn: ['mae', 'nome mae'] }),
    C('pai', 'Nome do pai', T.text(160), 'father_name', { syn: ['pai', 'nome pai'] }),
    C('sexo', 'Sexo', T.text(20), 'gender', { syn: ['sexo'], resolve: en(GENDERS) }),
    C('estado_civil', 'Estado civil', T.text(30), 'marital_status', { syn: ['estado civil'], resolve: en(MARITAL) }),
    C('interno', 'Condutor interno (sim/não)', TB, 'internal_driver', { syn: ['interno', 'condutor interno'] }),
    C('perfil', 'Perfil do condutor (Tabelas do CRM)', T.text(80), 'driver_profile_id', { syn: ['perfil'], resolve: aux('perfil_condutor') }),
    C('ativo', 'Ativo (sim/não)', TB, 'active', { syn: ['ativo'] }),
    OBS,
  ],
}, (ctx, v, obs) => {
  const cust = v.cpf_cnpj_cliente ? customerByDoc(ctx.cid, v.cpf_cnpj_cliente) : null;
  if (v.cpf) { const cur = db.prepare('SELECT id FROM crm_condutores WHERE company_id = ? AND cpf = ?').get(ctx.cid, v.cpf); if (cur) seenIn(ctx, 'crm_condutores', cur.id, `CPF ${fmtDoc(v.cpf)}`); }
  const id = insertRow(ctx, 'crm_condutores', { customer_id: cust?.id || null, name: v.nome, cpf: v.cpf || null, notes: fullObs(obs, v.observacoes) });
  return { table: 'crm_condutores', id, stamp: stampOf('crm_condutores', id) };
});

// ---- endereços e contatos
const pessoaRef = (ctx, v) => {
  if (v.cpf_cnpj_cliente) return { customer_id: customerByDoc(ctx.cid, v.cpf_cnpj_cliente).id };
  if (v.cpf_condutor) { const c = db.prepare('SELECT id FROM crm_condutores WHERE company_id = ? AND cpf = ?').get(ctx.cid, v.cpf_condutor); if (!c) throw new Refuse(`condutor ${fmtDoc(v.cpf_condutor)} não existe na SAL (importe os condutores antes)`); return { condutor_id: c.id }; }
  throw new Refuse('informe o CPF/CNPJ do cliente ou o CPF do condutor');
};
M.registerEntity('enderecos', {
  label: 'Endereços (de clientes e condutores)', target: 'crm_addresses', amount: null,
  key: (v) => `${v.cpf_cnpj_cliente || v.cpf_condutor || ''}:${norm(v.tipo || '')}:${digits(v.cep || '')}:${norm(v.numero || '')}`,
  fields: [DOC_CLIENTE(false), F('cpf_condutor', 'CPF do condutor', T.cpf, { syn: ['cpf condutor'] }),
    F('tipo', 'Tipo (residencial, comercial, cobrança, entrega)', T.text(30), { syn: ['tipo', 'tipo endereco'] }),
    F('cep', 'CEP', T.text(12), { syn: ['cep'] }), F('logradouro', 'Logradouro', T.text(160), { req: true, syn: ['endereco', 'rua', 'logradouro'] }),
    F('numero', 'Número', T.text(20), { syn: ['numero', 'n'] }), F('complemento', 'Complemento', T.text(80), { syn: ['complemento'] }), F('bairro', 'Bairro', T.text(80), { syn: ['bairro'] }),
    F('cidade', 'Cidade', T.text(80), { syn: ['cidade', 'municipio'] }), F('uf', 'UF', T.uf, { syn: ['uf', 'estado'] }), F('pais', 'País', T.text(60), { syn: ['pais'] }),
    F('principal', 'Principal (sim/não)', TB, { syn: ['principal'] }), OBS],
}, (ctx, v, obs) => {
  const ref = pessoaRef(ctx, v);
  const kind = v.tipo ? (en(ADDRESS_KINDS)(ctx, v.tipo) || 'outro') : 'residencial';
  const id = insertRow(ctx, 'crm_addresses', { ...ref, kind, cep: digits(v.cep).slice(0, 8) || null, street: v.logradouro, number: v.numero || null, complement: v.complemento || null, district: v.bairro || null,
    city: v.cidade || null, state: v.uf || null, country: v.pais || null, is_main: v.principal ?? 0, notes: fullObs(obs, v.observacoes), active: 1 });
  return { table: 'crm_addresses', id, stamp: stampOf('crm_addresses', id) };
});
M.registerEntity('contatos', {
  label: 'Contatos (de clientes e condutores)', target: 'crm_contacts', amount: null,
  key: (v) => `${v.cpf_cnpj_cliente || v.cpf_condutor || ''}:${norm(v.nome)}:${digits(v.telefone || '')}:${v.email || ''}`,
  fields: [DOC_CLIENTE(false), F('cpf_condutor', 'CPF do condutor', T.cpf, { syn: ['cpf condutor'] }),
    F('nome', 'Nome do contato', T.text(160), { req: true, syn: ['nome', 'contato'] }), F('cargo', 'Cargo / função', T.text(80), { syn: ['cargo', 'funcao'] }),
    F('telefone', 'Telefone', T.phone, { syn: ['telefone', 'celular', 'fone'] }), F('email', 'E-mail', T.email, { syn: ['email', 'e mail'] }),
    F('forma_contato', 'Forma de contato preferida (Tabelas do CRM)', T.text(60), { syn: ['forma contato'] }), F('principal', 'Principal (sim/não)', TB, { syn: ['principal'] }), OBS],
}, (ctx, v, obs) => {
  const ref = pessoaRef(ctx, v);
  const id = insertRow(ctx, 'crm_contacts', { ...ref, name: v.nome, role: v.cargo || null, phone: v.telefone || null, email: v.email || null, contact_form_id: v.forma_contato ? aux('forma_contato')(ctx, v.forma_contato) || null : null,
    is_main: v.principal ?? 0, notes: fullObs(obs, v.observacoes), active: 1 });
  return { table: 'crm_contacts', id, stamp: stampOf('crm_contacts', id) };
});
M.registerEntity('analises_credito', {
  label: 'Análises de crédito (histórico)', target: 'crm_credit_analyses', amount: 'limite', key: (v) => `${v.cpf_cnpj_cliente}:${v.data}`,
  fields: [DOC_CLIENTE(true), F('data', 'Data da análise', T.date, { req: true, syn: ['data', 'data analise'] }),
    F('resultado', 'Resultado (em análise, aprovado, aprovado com restrição, reprovado)', T.text(40), { req: true, syn: ['resultado', 'parecer'] }),
    F('limite', 'Limite aprovado', T.money, { syn: ['limite', 'limite credito'] }), F('validade', 'Validade', T.date, { syn: ['validade'] }),
    F('fonte', 'Fonte (Serasa, SPC…)', T.text(80), { syn: ['fonte', 'consulta'] }), F('analista', 'Analista', T.text(120), { syn: ['analista'] }), OBS],
}, (ctx, v, obs) => {
  const c = customerByDoc(ctx.cid, v.cpf_cnpj_cliente);
  const result = enStrict(CREDIT_RESULTS, 'Resultado')(v.resultado);
  const id = insertRow(ctx, 'crm_credit_analyses', { customer_id: c.id, analyzed_at: v.data, result, limit_cents: v.limite ?? null, valid_until: v.validade || null, source: v.fonte || 'LOCAVIA', notes: fullObs(obs, v.observacoes), analyst_name: v.analista || null });
  return { table: 'crm_credit_analyses', id, stamp: null, amount: v.limite ?? null };
}, { amountCol: 'limit_cents' }); // 177: a conferência lado a lado soma a coluna de verdade (antes ficava 0 e nunca batia)

// ============================================================================ 2. TARIFAS E TAXAS
const categoryOf = (ctx, v) => (v ? db.prepare('SELECT id, code, name FROM vehicle_categories WHERE company_id = ?').all(ctx.cid).find((c) => norm(c.code) === norm(v) || norm(c.name) === norm(v)) : null);
const modelOf = (ctx, v) => {
  if (!v) return null;
  const hits = db.prepare('SELECT id, brand, model FROM vehicle_models WHERE company_id = ?').all(ctx.cid).filter((m) => norm(`${m.brand} ${m.model}`) === norm(v) || norm(m.model) === norm(v));
  if (hits.length > 1) throw new Refuse(`modelo "${v}" bate com mais de um modelo da SAL: use "marca modelo"`);
  return hits[0] || null;
};
M.registerEntity('tarifas_acordo', {
  label: 'Tarifas Acordo (preço combinado por cliente)', target: 'rac_tariff_agreements', amount: 'diaria', key: (v) => `${v.cpf_cnpj_cliente}:${norm(v.identificador)}`,
  fields: [DOC_CLIENTE(true), F('identificador', 'Identificador do acordo', T.text(60), { req: true, syn: ['identificador', 'acordo', 'codigo acordo'] }), F('descricao', 'Descrição', T.text(200), { syn: ['descricao'] }),
    F('categoria', 'Categoria / grupo', T.text(60), { syn: ['categoria', 'grupo'] }), F('modelo', 'Modelo', T.text(120), { syn: ['modelo'] }),
    F('tipo', 'Tipo (diária fixa ou % de desconto)', T.text(40), { req: true, syn: ['tipo', 'modo'] }), F('diaria', 'Diária do acordo', T.money, { syn: ['diaria', 'valor diaria'] }),
    F('percentual', 'Percentual de desconto', TPCT, { syn: ['percentual', 'desconto'] }), F('soma_progressivo', 'Soma desconto progressivo (sim/não)', TB, { syn: ['progressivo'] }),
    F('inicio', 'Início da vigência', T.date, { req: true, syn: ['inicio', 'data inicio', 'vigencia inicio'] }), F('fim', 'Fim da vigência', T.date, { syn: ['fim', 'data fim', 'vigencia fim'] }),
    F('ativo', 'Ativo (sim/não)', TB, { syn: ['ativo'] }), OBS],
}, (ctx, v, obs) => {
  const c = customerByDoc(ctx.cid, v.cpf_cnpj_cliente);
  const mode = enStrict(AGREEMENT_MODES, 'Tipo do acordo')(v.tipo);
  if (mode === 'diaria' && !(v.diaria > 0)) throw new Refuse('acordo de diária fixa sem a diária');
  if (mode === 'percentual' && v.percentual == null) throw new Refuse('acordo percentual sem o percentual');
  const cat = categoryOf(ctx, v.categoria); if (v.categoria && !cat) throw new Refuse(`categoria "${v.categoria}" não existe na Tabela de preços da SAL`);
  const model = modelOf(ctx, v.modelo); if (v.modelo && !model) throw new Refuse(`modelo "${v.modelo}" não existe na Tabela de preços da SAL`);
  if (db.prepare('SELECT 1 FROM rac_tariff_agreements WHERE company_id = ? AND customer_id = ? AND identifier = ?').get(ctx.cid, c.id, v.identificador)) throw new Dup(`já existe o acordo "${v.identificador}" deste cliente`);
  const id = insertRow(ctx, 'rac_tariff_agreements', { customer_id: c.id, category_id: cat?.id || null, model_id: model?.id || null, identifier: v.identificador, description: v.descricao || v.identificador,
    mode, daily_cents: mode === 'diaria' ? v.diaria : null, discount_pct: mode === 'percentual' ? v.percentual : null, stack_progressive: v.soma_progressivo ?? 0, start_date: v.inicio, end_date: v.fim || null, active: v.ativo ?? 1 });
  return { table: 'rac_tariff_agreements', id, stamp: stampOf('rac_tariff_agreements', id), amount: mode === 'diaria' ? v.diaria : null };
}, { amountCol: 'daily_cents' });
M.registerEntity('tarifas_rac', {
  label: 'Tarifas RAC (balcão) por modelo — cria o modelo na Tabela de preços', target: 'vehicle_models', amount: 'diaria', key: (v) => `${norm(v.categoria)}:${norm(v.marca)}:${norm(v.modelo)}`,
  fields: [F('categoria', 'Categoria / grupo (código ou nome cadastrado)', T.text(60), { req: true, syn: ['categoria', 'grupo'] }), F('marca', 'Marca', T.text(60), { req: true, syn: ['marca', 'fabricante'] }),
    F('modelo', 'Modelo', T.text(120), { req: true, syn: ['modelo'] }), F('versao', 'Versão', T.text(120), { syn: ['versao'] }), F('ano', 'Ano', T.year, { syn: ['ano'] }),
    F('diaria', 'Diária (balcão)', T.money, { req: true, syn: ['diaria', 'valor diaria', 'tarifa'] }), F('semanal', 'Semanal', T.money, { syn: ['semanal', 'valor semanal'] }), F('mensal', 'Mensal', T.money, { syn: ['mensal', 'valor mensal'] }),
    F('passageiros', 'Passageiros', T.int, { syn: ['passageiros'] }), F('valor_mercado', 'Valor de mercado', T.money, { syn: ['valor mercado', 'fipe'] }), F('ativo', 'Ativo (sim/não)', TB, { syn: ['ativo'] })],
}, (ctx, v) => {
  const cat = categoryOf(ctx, v.categoria); if (!cat) throw new Refuse(`categoria "${v.categoria}" não existe na Tabela de preços da SAL (cadastre antes)`);
  const cur = db.prepare('SELECT id, brand, model FROM vehicle_models WHERE company_id = ? AND category_id = ?').all(ctx.cid, cat.id).find((m) => norm(m.brand) === norm(v.marca) && norm(m.model) === norm(v.modelo));
  if (cur) { const c2 = db.prepare('SELECT id, daily_cents, brand, model FROM vehicle_models WHERE id = ?').get(cur.id); seenIn(ctx, 'vehicle_models', c2.id, `${c2.brand} ${c2.model} (diária atual R$ ${((c2.daily_cents || 0) / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}: confira o preço na Tabela de preços; o importador não muda preço existente)`); }
  const id = insertRow(ctx, 'vehicle_models', { category_id: cat.id, brand: v.marca, model: v.modelo, version: v.versao || null, year: v.ano || null, daily_cents: v.diaria, weekly_cents: v.semanal ?? null, monthly_cents: v.mensal ?? null,
    passengers: v.passageiros ?? null, market_value_cents: v.valor_mercado ?? null, units: 0, active: v.ativo ?? 1 });
  return { table: 'vehicle_models', id, stamp: stampOf('vehicle_models', id), amount: v.diaria };
}, { amountCol: 'daily_cents' });
M.registerEntity('tarifas_caas', {
  label: 'Tarifas CaaS / Fleet (modelo × prazo em meses)', target: 'fm_tariffs', amount: 'valor_periodo', key: (v) => `${norm(v.modelo)}:${v.prazo_meses}:${norm(v.descricao)}`,
  fields: [F('modelo', 'Modelo', T.text(120), { req: true, syn: ['modelo'] }), F('prazo_meses', 'Prazo (meses)', T.int, { req: true, syn: ['prazo', 'prazo meses', 'meses'] }),
    F('descricao', 'Descrição da tarifa', T.text(160), { req: true, syn: ['descricao', 'tarifa'] }), F('descricao_periodo', 'Descrição do período', T.text(160), { syn: ['descricao periodo'] }),
    F('descricao_caas', 'Descrição CaaS', T.text(160), { syn: ['descricao caas'] }), F('valor_periodo', 'Valor do período', T.money, { req: true, syn: ['valor', 'valor periodo', 'mensalidade'] }),
    F('desconto', 'Desconto (%)', TPCT, { syn: ['desconto'] }), F('hora_extra', 'Hora extra', T.money, { syn: ['hora extra'] }), F('franquia_km', 'Franquia (km)', T.int, { syn: ['franquia', 'franquia km'] }),
    F('valor_km', 'Valor do km excedente', T.money, { syn: ['valor km', 'km excedente'] }), F('km_livre', 'Km livre (sim/não)', TB, { syn: ['km livre'] }), F('dias_periodo', 'Dias do período', T.int, { syn: ['dias periodo'] }),
    F('cores', 'Cores', T.text(300), { syn: ['cores'] }), F('equipamentos', 'Equipamentos', T.text(500), { syn: ['equipamentos'] }), F('ativo', 'Ativo (sim/não)', TB, { syn: ['ativo'] })],
}, (ctx, v) => {
  const model = (() => { try { return modelOf(ctx, v.modelo); } catch { return null; } })();
  if (db.prepare('SELECT 1 FROM fm_tariffs WHERE company_id = ? AND model_name = ? AND term_months = ? AND description = ? AND deleted_at IS NULL').get(ctx.cid, v.modelo, v.prazo_meses, v.descricao)) throw new Dup(`já existe a tarifa "${v.descricao}" (${v.modelo}, ${v.prazo_meses} meses)`);
  const id = insertRow(ctx, 'fm_tariffs', { model_id: model?.id || null, model_name: v.modelo, term_months: v.prazo_meses, description: v.descricao, period_description: v.descricao_periodo || v.descricao, caas_description: v.descricao_caas || v.descricao,
    active: v.ativo ?? 1, period_cents: v.valor_periodo, discount_pct_e2: v.desconto != null ? Math.round(v.desconto * 100) : 0, extra_hour_cents: v.hora_extra ?? 0, franchise_km: v.franquia_km ?? 0, km_cents: v.valor_km ?? 0,
    free_km: v.km_livre ?? 0, period_days: v.dias_periodo ?? null, colors: v.cores || null, equipment: v.equipamentos || null });
  return { table: 'fm_tariffs', id, stamp: stampOf('fm_tariffs', id), amount: v.valor_periodo };
}, { amountCol: 'period_cents' });
M.registerEntity('taxas_veiculo', {
  label: 'Taxas do veículo (IPVA, licenciamento… — um valor por linha; nenhuma conta a pagar é gerada)', target: 'fleet_tax_values', amount: 'valor', key: (v) => `${v.placa}:${v.exercicio}:${norm(v.tipo_taxa)}:${v.vencimento}`,
  fields: [F('placa', 'Placa', T.plate, { req: true, syn: ['placa'] }), F('exercicio', 'Exercício (ano)', T.year, { req: true, syn: ['exercicio', 'ano'] }), F('emissao', 'Data de emissão', T.date, { syn: ['emissao', 'data emissao'] }),
    F('tipo_taxa', 'Tipo da taxa (cadastrado em Frota › Taxas)', T.text(80), { req: true, syn: ['tipo', 'tipo taxa', 'taxa'] }), F('valor', 'Valor', T.money, { req: true, syn: ['valor'] }),
    F('vencimento', 'Vencimento', T.date, { req: true, syn: ['vencimento', 'data vencimento'] }), F('fornecedor_doc', 'CPF/CNPJ do favorecido', T.doc, { syn: ['cnpj favorecido', 'cnpj fornecedor'] }),
    F('fornecedor', 'Favorecido', T.text(160), { syn: ['favorecido', 'fornecedor'] }), F('codigo_barras', 'Código de barras', T.text(80), { syn: ['codigo barras', 'linha digitavel'] }),
    F('natureza', 'Natureza do gasto', T.text(80), { syn: ['natureza'] }), F('situacao', 'Situação (pendente / paga)', T.text(40), { syn: ['situacao', 'status'] }), OBS],
}, (ctx, v, obs) => {
  const veh = vehicleByPlate(ctx.cid, v.placa);
  const type = db.prepare('SELECT id, name FROM fleet_tax_types WHERE company_id = ?').all(ctx.cid).find((x) => norm(x.name) === norm(v.tipo_taxa));
  if (!type) throw new Refuse(`tipo de taxa "${v.tipo_taxa}" não está cadastrado (Frota › Taxas › Tipos)`);
  let tax = db.prepare("SELECT id FROM fleet_taxes WHERE company_id = ? AND vehicle_id = ? AND exercise_year = ? AND status = 'ativa'").get(ctx.cid, veh.id, v.exercicio);
  if (!tax) tax = { id: insertRow(ctx, 'fleet_taxes', { vehicle_id: veh.id, issue_date: v.emissao || `${v.exercicio}-01-01`, exercise_year: v.exercicio, notes: obs(null), status: 'ativa' }) };
  if (db.prepare('SELECT 1 FROM fleet_tax_values WHERE tax_id = ? AND type_id = ? AND due_date = ? AND amount_cents = ?').get(tax.id, type.id, v.vencimento, v.valor)) throw new Dup(`já existe ${type.name} de ${v.placa} com o mesmo valor e vencimento`);
  const paid = !M.NOT_PAID.test(norm(v.situacao)) && /pag|quit|baix|liquid/.test(norm(v.situacao)); // 177: "A pagar"/"Não paga" é PENDENTE
  // paga no LOCAVIA: entra como "gerado" (o Gerenciador só gera conta a pagar das PENDENTES — nada é pago duas vezes)
  const id = insertRow(ctx, 'fleet_tax_values', { tax_id: tax.id, type_id: type.id, supplier_doc: v.fornecedor_doc || null, supplier_name: v.fornecedor || null, expense_nature: v.natureza || null, amount_cents: v.valor,
    due_date: v.vencimento, barcode: v.codigo_barras || null, status: paid ? 'gerado' : 'pendente' });
  return { table: 'fleet_tax_values', id, stamp: stampOf('fleet_tax_values', id), amount: v.valor, warn: paid ? 'paga no sistema de origem: entra como "gerado" (sem conta a pagar nova)' : null };
}, { children: ['fleet_taxes'], amountCol: 'amount_cents' });

// ============================================================================ 3. CONTRATOS (167 master + contratinhos, RAC aberto)
const MASTER_TYPE = {
  text: (f) => T.text(f.max || 200), long: (f) => T.text(f.max || 4000), int: () => T.int, money: () => T.money, pct: () => TPCT, bool: () => TB, date: () => T.date,
  enum: (f) => T.text(80), entity: () => T.doc, unit: () => T.text(80), doc: () => T.doc, email: () => T.email, phone: () => T.phone,
};
const MASTER_IMPORT_FIELDS = MASTER_SECTIONS.flatMap((s) => s.fields).filter((f) => !['number'].includes(f.col)).map((f) => ({ ...F(`m_${f.col}`, f.label, MASTER_TYPE[f.type](f), { req: ['customer_doc'].includes(f.col), syn: [f.label.split(/[(—]/)[0]] }), mcol: f.col, mtype: f.type, moptions: f.options }));
M.registerEntity('contratos_master', {
  label: 'Contratos master (Fleet/CaaS) — faturamento automático entra DESLIGADO', target: 'fm_masters', amount: null, key: (v) => String(v.numero),
  fields: [F('numero', 'Nº do contrato master', T.int, { req: true, syn: ['numero', 'contrato master', 'numero contrato', 'n contrato'] }),
    F('situacao', 'Situação (em vigência, encerrado…)', T.text(40), { syn: ['situacao', 'status'] }), F('cliente_nome', 'Cliente (nome)', T.text(160), { syn: ['cliente', 'nome cliente', 'razao social'] }), ...MASTER_IMPORT_FIELDS],
}, (ctx, v, obs) => {
  const cur = db.prepare('SELECT id FROM fm_masters WHERE company_id = ? AND number = ?').get(ctx.cid, v.numero);
  if (cur) seenIn(ctx, 'fm_masters', cur.id, `contrato master nº ${v.numero}`);
  const row = {}; const warns = [];
  for (const f of MASTER_IMPORT_FIELDS) {
    const val = v[f.key]; if (val == null || val === '') continue;
    if (f.mtype === 'enum') { const k = en(f.moptions)(ctx, val); if (k === undefined) { warns.push(`${f.label}: "${val}" não reconhecido`); continue; } row[f.mcol] = k; } else if (f.mtype === 'entity') { const id = byCnpj(ctx, val); if (!id) throw new Refuse(`CNPJ da empresa ${fmtDoc(val)} não está cadastrado em Ajustes › Empresas`); row[f.mcol] = id; } else if (f.mtype === 'unit') { const id = unitByName(ctx, val); if (!id) warns.push(`unidade "${val}" não existe`); else row[f.mcol] = id; } else if (f.mtype === 'pct') row[f.mcol] = Math.round(val * 100); else row[f.mcol] = val;
  }
  const cust = db.prepare('SELECT id, name FROM customers WHERE company_id = ? AND doc = ?').get(ctx.cid, row.customer_doc);
  row.customer_name = row.customer_name || v.cliente_nome || cust?.name;
  if (!row.customer_name) throw new Refuse('informe o nome do cliente (ou importe os clientes antes)');
  row.description = row.description || row.customer_name;
  if (!row.entity_id) row.entity_id = entityFor(ctx.cid, {}) || null;
  const autoWas = row.auto_billing; row.auto_billing = 0; // regra 6: nada é faturado sozinho depois da importação
  const status = v.situacao ? en(MASTER_STATUS)(ctx, v.situacao) : 'em_vigencia';
  if (status === undefined) throw new Refuse(`situação do master não reconhecida (${v.situacao})`);
  const id = insertRow(ctx, 'fm_masters', { ...row, number: v.numero, kind: row.kind || 'fleet', status, customer_id: cust?.id || null, renewal_type: row.renewal_type || 'mes_cheio',
    notes: fullObs(obs, [row.notes, autoWas ? 'No LOCAVIA o faturamento automático estava ligado: entrou DESLIGADO na migração (religue com conferência).' : null].filter(Boolean).join('\n')) });
  return { table: 'fm_masters', id, stamp: stampOf('fm_masters', id), warn: warns.length ? warns.join(' · ') : null };
}, { refCols: ['master_id'] });

// ---------------------------------------------------------------------------- 179 (P-177c): ITENS do master e SERVIÇOS ADICIONAIS
// Layout PROVÁVEL (o formato real da exportação do LOCAVIA continua NÃO CONFIRMADO): um arquivo com uma linha por item
// do contrato master e outro com uma linha por serviço adicional do item. Os campos são os da aba Itens / Serviços
// adicionais do contrato master da SAL (src/fleet-master/store.js, CHILDREN.itens e CHILDREN.servicos) — nada além.
// Ligação contratinho → item ("quando der para identificar"):
//   1. pelo Nº DO ITEM (coluna do contratinho = coluna do item), quando os dois arquivos trazem;
//   2. senão pelo MODELO, só se o master tiver UM item com aquele modelo (com mais de um, o valor do período desempata);
//   3. não deu? o contratinho entra/segue SEM item, com aviso — funciona como antes (renova e fatura; só não cobra
//      serviço adicional). Nunca se liga "no chute": item errado cobraria serviço errado.
// Todos os ciclos da MESMA placa no master vão para o mesmo veículo do item (a cadeia de km por placa da 177 continua
// inteira). Os valores do contratinho (período, km, franquia) são os da linha DELE: o item não os sobrescreve (a
// franquia efetiva da 178 segue calculada sobre a franquia do contratinho). Nada é cobrado nem enviado na importação:
// o serviço adicional só entra na conta quando uma PESSOA calcula o ciclo.
migration('179_a_migracao_itens_master', (d) => {
  const has = (t, c) => d.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c);
  for (const t of ['fm_items', 'fm_item_services', 'fm_item_vehicles', 'fm_history']) if (!has(t, 'migr_batch_id')) d.exec(`ALTER TABLE ${t} ADD COLUMN migr_batch_id INTEGER`);
  // fm_history: a linha de histórico que a importação escreve leva o id do lote e sai junto no desfazer (antes ela
  // ficava apontando para o contratinho/master e o lote de contratinhos nunca podia ser desfeito)
  if (!has('fm_items', 'migr_item_ref')) d.exec('ALTER TABLE fm_items ADD COLUMN migr_item_ref TEXT'); // nº do item no sistema de origem
  if (!has('fm_contracts', 'migr_item_ref')) d.exec('ALTER TABLE fm_contracts ADD COLUMN migr_item_ref TEXT'); // nº do item informado na linha do contratinho
  if (!has('fm_contracts', 'migr_item_batch_id')) d.exec('ALTER TABLE fm_contracts ADD COLUMN migr_item_batch_id INTEGER'); // lote que ligou o contratinho ao item
});
const refKey = (v) => norm(v).replace(/^0+(?=\d)/, '');
const ACTIVE_MASTER = "m.status NOT IN ('encerrado','cancelado','liquidado_com_compra','liquidado_sem_compra') AND m.deleted_at IS NULL";
/** Item do master: pelo nº do item (origem) ou, sem ele, pelo modelo quando não há dúvida. Devolve { item } ou { why }. */
export function findMasterItem(masterId, { ref = null, modelo = null, periodo = null } = {}) {
  const items = db.prepare('SELECT * FROM fm_items WHERE master_id = ? ORDER BY id').all(masterId);
  if (!items.length) return { item: null, why: 'o master não tem itens' };
  if (ref != null && String(ref).trim() !== '') {
    const hit = items.filter((i) => i.migr_item_ref != null && refKey(i.migr_item_ref) === refKey(ref));
    return hit.length === 1 ? { item: hit[0] } : { item: null, why: hit.length ? `mais de um item com o nº ${ref}` : `item nº ${ref} não existe neste master` };
  }
  if (!modelo) return { item: null, why: 'sem nº do item e sem modelo' };
  let hit = items.filter((i) => norm(i.model_name) === norm(modelo));
  if (hit.length > 1 && periodo != null) { const same = hit.filter((i) => i.period_cents === periodo); if (same.length === 1) hit = same; }
  return hit.length === 1 ? { item: hit[0] } : { item: null, why: hit.length ? `mais de um item com o modelo "${modelo}" (informe o nº do item)` : `nenhum item com o modelo "${modelo}"` };
}
/** Liga TODOS os ciclos da placa (ainda sem item) ao item; cria o veículo do item se faltar. Devolve o aviso (ou null). */
function linkPlateToItem(ctx, m, c, item) {
  let iv = db.prepare('SELECT * FROM fm_item_vehicles WHERE item_id = ? AND plate = ?').get(item.id, c.plate);
  if (!iv) {
    const other = db.prepare(`SELECT m.number FROM fm_item_vehicles v JOIN fm_items i ON i.id = v.item_id JOIN fm_masters m ON m.id = i.master_id WHERE v.company_id = ? AND v.plate = ? AND ${ACTIVE_MASTER}`).get(ctx.cid, c.plate);
    if (other) return `a placa ${c.plate} já está em outro item (master ${other.number}): contratinho ${m.number}/${c.seq} ficou sem item`;
    const n = db.prepare('SELECT COUNT(*) FROM fm_item_vehicles WHERE item_id = ?').pluck().get(item.id);
    if (n >= (item.qty || 1)) return `o item "${item.model_name}" tem quantidade ${item.qty || 1} e já tem ${n} placa(s): contratinho ${m.number}/${c.seq} ficou sem item (confira a quantidade do item)`;
    const id = insertRow(ctx, 'fm_item_vehicles', { item_id: item.id, plate: c.plate, vehicle_id: c.vehicle_id || null, driver_name: c.driver_name || null, driver_doc: c.driver_doc || null, delivered_at: c.delivered_at || null });
    iv = { id };
  }
  // sem mexer em updated_at: a ligação não é "alteração do registro" para a trava do desfazer do lote dos contratinhos
  db.prepare('UPDATE fm_contracts SET item_id = ?, item_vehicle_id = ?, migr_item_batch_id = ? WHERE company_id = ? AND master_id = ? AND plate = ? AND item_id IS NULL')
    .run(item.id, iv.id, ctx.batch.id, ctx.cid, m.id, c.plate);
  return null;
}
/** Solta as ligações que ESTE lote fez (para refazer a escolha do item ou no desfazer); apaga o veículo do item que ele criou e ficou sem uso. */
function unlinkByBatch(cid, batchId, masterId = null) {
  const where = `company_id = ? AND migr_item_batch_id = ?${masterId ? ' AND master_id = ?' : ''}`;
  const args = masterId ? [cid, batchId, masterId] : [cid, batchId];
  const ivs = db.prepare(`SELECT DISTINCT item_vehicle_id FROM fm_contracts WHERE ${where}`).pluck().all(...args).filter(Boolean);
  db.prepare(`UPDATE fm_contracts SET item_id = NULL, item_vehicle_id = NULL, migr_item_batch_id = NULL WHERE ${where}`).run(...args);
  for (const id of ivs) if (!db.prepare('SELECT 1 FROM fm_contracts WHERE item_vehicle_id = ?').get(id)) db.prepare('DELETE FROM fm_item_vehicles WHERE id = ? AND migr_batch_id = ?').run(id, batchId);
}
/**
 * Liga aos itens os contratinhos do master que ainda estão sem item (e refaz as ligações que este mesmo lote fez por
 * modelo, porque um item de mesmo modelo numa linha seguinte pode criar a dúvida). Só mexe em contratinho ainda não
 * calculado/faturado com item. Devolve os avisos.
 */
function linkMasterContracts(ctx, m) {
  unlinkByBatch(ctx.cid, ctx.batch.id, m.id);
  const warns = []; const done = new Set();
  for (const c of db.prepare("SELECT * FROM fm_contracts WHERE company_id = ? AND master_id = ? AND item_id IS NULL AND status <> 'cancelado' ORDER BY seq DESC").all(ctx.cid, m.id)) {
    if (done.has(c.plate)) continue;
    const r = findMasterItem(m.id, { ref: c.migr_item_ref, modelo: c.model_name, periodo: c.period_cents });
    if (!r.item) continue; // sem dúvida resolvida, fica sem item (aparece na conferência do lote de contratinhos)
    done.add(c.plate);
    const w = linkPlateToItem(ctx, m, c, r.item);
    if (w) warns.push(w);
  }
  return warns;
}
const servicesInUse = (cid, serviceIdsSql, args) => db.prepare(`SELECT COUNT(*) FROM fm_contracts c, json_each(c.calc_json, '$.lines') j WHERE c.company_id = ? AND c.calc_json IS NOT NULL AND json_extract(j.value, '$.service_id') IN (${serviceIdsSql})`).pluck().get(cid, ...args)
  + db.prepare(`SELECT COUNT(*) FROM fm_billings b, json_each(b.lines_json) j WHERE b.company_id = ? AND b.lines_json IS NOT NULL AND json_extract(j.value, '$.service_id') IN (${serviceIdsSql})`).pluck().get(cid, ...args);
/** Travas do desfazer comuns a itens e contratinhos: ligação já usada em cálculo/fatura, ou por contratinho de fora do lote. */
function linkBlockers(cid, b) {
  const out = [];
  const used = db.prepare(`SELECT COUNT(*) FROM fm_contracts c, json_each(c.calc_json, '$.lines') j WHERE c.company_id = ? AND c.migr_item_batch_id = ? AND c.calc_json IS NOT NULL AND json_extract(j.value, '$.service_id') IS NOT NULL`).pluck().get(cid, b.id);
  if (used) out.push('há contratinho ligado ao item por este lote já calculado com serviço adicional (reabra o cálculo antes)');
  const ext = db.prepare('SELECT COUNT(*) FROM fm_contracts WHERE company_id = ? AND COALESCE(migr_item_batch_id, 0) <> ? AND item_vehicle_id IN (SELECT id FROM fm_item_vehicles WHERE migr_batch_id = ?)').pluck().get(cid, b.id, b.id);
  if (ext) out.push(`${ext} contratinho(s) gerados ou renovados na SAL usam as placas que este lote pôs nos itens`);
  return out;
}

M.registerEntity('master_itens', {
  label: 'Itens do contrato master (modelo, quantidade, valores, franquia) — liga os contratinhos importados ao item', target: 'fm_items', amount: 'valor_periodo',
  key: (v) => `${v.numero_master}/${v.item ? refKey(v.item) : `${norm(v.modelo)}:${v.valor_periodo}`}`,
  fields: [F('numero_master', 'Nº do contrato master', T.int, { req: true, syn: ['contrato master', 'numero master', 'master', 'numero contrato'] }),
    F('item', 'Nº do item (no master)', T.text(20), { syn: ['item', 'numero item', 'n item', 'sequencia item'] }),
    F('modelo', 'Modelo', T.text(120), { req: true, syn: ['modelo', 'descricao modelo'] }), F('quantidade', 'Quantidade', T.int, { syn: ['quantidade', 'qtd', 'qtde'] }),
    F('valor_periodo', 'Valor do período', T.money, { req: true, syn: ['valor', 'valor periodo', 'mensalidade'] }), F('valor_km', 'Valor por km rodado (excedente)', T.money, { syn: ['valor km', 'km excedente'] }),
    F('franquia_km', 'Franquia (km)', T.int, { syn: ['franquia', 'franquia km'] }), F('hora_extra', 'Valor da hora extra', T.money, { syn: ['hora extra'] }),
    F('periodo_total', 'Período total', T.int, { syn: ['periodo total', 'prazo'] }), F('cor', 'Cor', T.text(40), { syn: ['cor'] }), F('tonalidade', 'Tonalidade', T.text(40), { syn: ['tonalidade'] }),
    F('final_placa', 'Final da placa', T.text(2), { syn: ['final placa'] }), F('cor_placa', 'Cor da placa', T.text(30), { syn: ['cor placa'] }),
    F('entrada', 'Entrada (R$)', T.money, { syn: ['entrada', 'valor entrada'] }), F('valor_liquido', 'Valor do período líquido', T.money, { syn: ['valor liquido', 'periodo liquido'] }),
    F('local_retirada', 'Local de retirada', T.text(120), { syn: ['local retirada', 'retirada'] }), F('local_reparo', 'Local de reparo', T.text(120), { syn: ['local reparo'] }),
    F('equipamentos', 'Equipamentos (separados por ; ou ,)', T.text(1000), { syn: ['equipamentos', 'acessorios'] }), OBS],
}, (ctx, v, obs) => {
  const m = db.prepare('SELECT * FROM fm_masters WHERE company_id = ? AND number = ?').get(ctx.cid, v.numero_master);
  if (!m) throw new Refuse(`contrato master nº ${v.numero_master} não existe na SAL (importe os masters antes)`);
  if (v.quantidade != null && v.quantidade < 1) throw new Refuse('quantidade do item: pelo menos 1');
  const items = db.prepare('SELECT * FROM fm_items WHERE master_id = ?').all(m.id);
  const cur = v.item ? items.find((i) => i.migr_item_ref != null && refKey(i.migr_item_ref) === refKey(v.item))
    : items.find((i) => norm(i.model_name) === norm(v.modelo) && i.period_cents === v.valor_periodo && norm(i.color) === norm(v.cor));
  if (cur) seenIn(ctx, 'fm_items', cur.id, v.item ? `item nº ${v.item} do master ${m.number}` : `item "${v.modelo}" do master ${m.number} com o mesmo valor`);
  const model = (() => { try { return modelOf(ctx, v.modelo); } catch { return null; } })();
  const equipment = v.equipamentos ? JSON.stringify(String(v.equipamentos).split(/[\n;,]/).map((x) => txt(x, 80)).filter(Boolean).slice(0, 100)) : null;
  const id = insertRow(ctx, 'fm_items', { master_id: m.id, model_id: model?.id || null, model_name: v.modelo, color: v.cor || null, tone: v.tonalidade || null, plate_final: v.final_placa || null, plate_color: v.cor_placa || null,
    total_period: v.periodo_total ?? null, qty: v.quantidade ?? 1, period_cents: v.valor_periodo, has_entry: v.entrada ? 1 : 0, entry_cents: v.entrada ?? null, net_period_cents: v.valor_liquido ?? null,
    km_cents: v.valor_km ?? 0, franchise_km: v.franquia_km ?? 0, extra_hour_cents: v.hora_extra ?? 0, pickup_location: v.local_retirada || null, repair_location: v.local_reparo || null,
    notes: fullObs(obs, v.observacoes), equipment, migr_item_ref: v.item || null });
  const warns = linkMasterContracts(ctx, m);
  insertRow(ctx, 'fm_history', { master_id: m.id, action: 'migracao', detail: `Item "${v.modelo}" importado do LOCAVIA (lote #${ctx.batch.id})`, user_id: ctx.actor.user.id, at: ctx.t });
  return { table: 'fm_items', id, stamp: stampOf('fm_items', id), amount: v.valor_periodo, warn: warns.length ? warns.join(' · ') : null };
}, { amountCol: 'period_cents', children: ['fm_item_vehicles', 'fm_history'], undo: {
  blockers(cid, b) {
    const items = 'SELECT id FROM fm_items WHERE company_id = ? AND migr_batch_id = ?';
    const out = linkBlockers(cid, b);
    const sv = db.prepare(`SELECT COUNT(*) FROM fm_item_services WHERE COALESCE(migr_batch_id, 0) <> ? AND item_id IN (${items})`).pluck().get(b.id, cid, b.id);
    if (sv) out.push(`${sv} serviço(s) adicional(is) estão ligados aos itens deste lote (desfaça antes o lote de serviços adicionais)`);
    const iv = db.prepare(`SELECT COUNT(*) FROM fm_item_vehicles WHERE COALESCE(migr_batch_id, 0) <> ? AND item_id IN (${items})`).pluck().get(b.id, cid, b.id);
    if (iv) out.push(`${iv} placa(s) dos itens deste lote vieram de outro lote ou foram cadastradas depois (desfaça antes o lote de contratinhos)`);
    const ct = db.prepare(`SELECT COUNT(*) FROM fm_contracts WHERE COALESCE(migr_item_batch_id, 0) <> ? AND item_id IN (${items})`).pluck().get(b.id, cid, b.id);
    if (ct) out.push(`${ct} contratinho(s) estão ligados aos itens deste lote por outro lote, ou foram gerados/renovados na SAL`);
    return out;
  },
  before(cid, b) { unlinkByBatch(cid, b.id); },
} });

M.registerEntity('master_servicos', {
  label: 'Serviços adicionais do item do master (cobrados só quando uma pessoa calcula o ciclo)', target: 'fm_item_services', amount: 'valor_unitario',
  key: (v) => `${v.numero_master}/${v.item ? refKey(v.item) : norm(v.modelo)}:${norm(v.descricao)}`,
  fields: [F('numero_master', 'Nº do contrato master', T.int, { req: true, syn: ['contrato master', 'numero master', 'master', 'numero contrato'] }),
    F('item', 'Nº do item (no master)', T.text(20), { syn: ['item', 'numero item', 'n item'] }), F('modelo', 'Modelo do item (quando não há o nº do item)', T.text(120), { syn: ['modelo'] }),
    F('descricao', 'Serviço adicional', T.text(160), { req: true, syn: ['servico', 'servico adicional', 'descricao', 'adicional'] }),
    F('valor_unitario', 'Valor unitário', T.money, { syn: ['valor', 'valor unitario'] }), F('quantidade', 'Quantidade', T.int, { syn: ['quantidade', 'qtd', 'qtde'] }),
    F('percentual', 'Percentual (sobre o valor do período)', TPCT, { syn: ['percentual', 'perc'] }), F('por_diaria', 'Cálculo por diária (sim/não)', TB, { syn: ['por diaria', 'calculo diaria'] }),
    F('incluido', 'Incluído na tarifa (sim/não)', TB, { syn: ['incluido', 'incluso', 'incluido tarifa'] }), F('flexivel', 'Flexível (sim/não)', TB, { syn: ['flexivel'] }),
    F('vezes_cobrar', 'Qtde. de vezes a cobrar', T.int, { syn: ['vezes cobrar', 'qtde vezes', 'parcelas'] })],
}, (ctx, v) => {
  const m = db.prepare('SELECT * FROM fm_masters WHERE company_id = ? AND number = ?').get(ctx.cid, v.numero_master);
  if (!m) throw new Refuse(`contrato master nº ${v.numero_master} não existe na SAL (importe os masters antes)`);
  const r = findMasterItem(m.id, { ref: v.item, modelo: v.modelo });
  if (!r.item) throw new Refuse(`item do master ${m.number} não identificado: ${r.why} (importe os itens do master antes)`);
  if (v.quantidade != null && v.quantidade < 1) throw new Refuse('quantidade do serviço: pelo menos 1');
  if (v.valor_unitario == null && v.percentual == null && !v.incluido) throw new Refuse('serviço adicional sem valor unitário nem percentual (e não marcado como incluído na tarifa)');
  if (db.prepare('SELECT id, description FROM fm_item_services WHERE item_id = ?').all(r.item.id).some((x) => norm(x.description) === norm(v.descricao))) throw new Dup(`o item "${r.item.model_name}" do master ${m.number} já tem o serviço "${v.descricao}"`);
  const id = insertRow(ctx, 'fm_item_services', { item_id: r.item.id, description: v.descricao, unit_cents: v.valor_unitario ?? 0, qty: v.quantidade ?? 1, pct_e2: v.percentual != null ? Math.round(v.percentual * 100) : 0,
    per_daily: v.por_diaria ?? 0, included: v.incluido ?? 0, flexible: v.flexivel ?? 0, times_total: v.vezes_cobrar ?? null });
  return { table: 'fm_item_services', id, stamp: null, amount: v.valor_unitario ?? null };
}, { amountCol: 'unit_cents', undo: {
  blockers(cid, b) { const n = servicesInUse(cid, 'SELECT id FROM fm_item_services WHERE migr_batch_id = ?', [b.id]); return n ? ['serviço adicional deste lote já entrou em cálculo ou fatura de contratinho'] : []; },
} });

M.registerEntity('contratinhos', {
  label: 'Contratinhos do master (um por placa; ABERTOS entram operacionais com o ciclo atual)', target: 'fm_contracts', amount: 'valor_periodo', key: (v) => `${v.numero_master}/${v.seq || v.placa}`,
  fields: [F('numero_master', 'Nº do contrato master', T.int, { req: true, syn: ['contrato master', 'numero master', 'master'] }), F('seq', 'Nº do contratinho (sequência)', T.int, { syn: ['contratinho', 'sequencia', 'seq', 'item'] }),
    F('placa', 'Placa', T.plate, { req: true, syn: ['placa'] }), F('modelo', 'Modelo', T.text(120), { syn: ['modelo'] }),
    F('item', 'Nº do item do master (liga o contratinho ao item)', T.text(20), { syn: ['numero item', 'n item', 'item master'] }),
    F('inicio', 'Início do ciclo atual (data e hora)', T.text(20), { req: true, syn: ['inicio', 'inicio ciclo', 'data inicio', 'inicio periodo'] }),
    F('fim', 'Fim do ciclo atual (data e hora)', T.text(20), { req: true, syn: ['fim', 'fim ciclo', 'data fim', 'fim periodo'] }),
    F('situacao', 'Situação (aberto, fechado, faturado, cancelado)', T.text(40), { syn: ['situacao', 'status'] }),
    F('valor_periodo', 'Valor do período', T.money, { req: true, syn: ['valor', 'valor periodo', 'mensalidade'] }), F('valor_km', 'Valor do km excedente', T.money, { syn: ['valor km'] }),
    F('franquia_km', 'Franquia (km)', T.int, { syn: ['franquia'] }), F('hora_extra', 'Hora extra', T.money, { syn: ['hora extra'] }), F('desconto', 'Desconto (%)', TPCT, { syn: ['desconto', 'perc desconto'] }),
    F('desconto_valor', 'Desconto (R$)', T.money, { syn: ['desconto valor'] }), F('condutor', 'Condutor', T.text(160), { syn: ['condutor', 'motorista'] }), F('cpf_condutor', 'CPF do condutor', T.doc, { syn: ['cpf condutor'] }),
    F('entrega', 'Data de entrega do veículo', T.text(20), { syn: ['entrega', 'data entrega'] }), F('km_saida', 'Km na saída', T.int, { syn: ['km saida', 'km inicial'] }),
    F('combustivel_saida', 'Combustível na saída', T.text(20), { syn: ['combustivel saida'] }), F('km_acumulado', 'Km acumulado de ciclos anteriores', T.int, { syn: ['km acumulado', 'saldo franquia'] }),
    F('adiantamento', 'Adiantamento em aberto (R$)', T.money, { syn: ['adiantamento'] }), OBS],
}, (ctx, v, obs) => {
  const m = db.prepare('SELECT * FROM fm_masters WHERE company_id = ? AND number = ?').get(ctx.cid, v.numero_master);
  if (!m) throw new Refuse(`contrato master nº ${v.numero_master} não existe na SAL (importe os masters antes)`);
  const veh = vehicleByPlate(ctx.cid, v.placa);
  const dt = (s, label) => { const t = String(s || '').trim(); const d = M.parseDate(t); if (!d) throw new Refuse(`${label}: data inválida (${s})`); const h = /[\sT](\d{1,2})[:h](\d{2})/.exec(t); return `${d}T${h ? `${h[1].padStart(2, '0')}:${h[2]}` : '00:00'}`; };
  const start = dt(v.inicio, 'Início'); const end = dt(v.fim, 'Fim');
  if (end <= start) throw new Refuse('fim do ciclo antes do início');
  const status = v.situacao ? en(CONTRACT_STATUS)(ctx, v.situacao) : 'aberto';
  if (status === undefined) throw new Refuse(`situação do contratinho não reconhecida (${v.situacao})`);
  const seq = v.seq || (db.prepare('SELECT MAX(seq) FROM fm_contracts WHERE master_id = ?').pluck().get(m.id) || 0) + 1;
  const dupe = db.prepare('SELECT id FROM fm_contracts WHERE master_id = ? AND seq = ?').get(m.id, seq);
  if (dupe) seenIn(ctx, 'fm_contracts', dupe.id, `contratinho ${m.number}/${seq}`);
  if (status === 'aberto' && db.prepare("SELECT 1 FROM fm_contracts WHERE master_id = ? AND vehicle_id = ? AND status = 'aberto'").get(m.id, veh.id)) throw new Refuse(`já existe contratinho ABERTO da placa ${v.placa} no master ${m.number}`);
  let useId = null;
  if (status === 'aberto') { // saída registrada na Frota (uso aberto), como quando o contratinho é gerado na SAL — o status do carro vem do arquivo de veículos
    useId = insertRow(ctx, 'fleet_uses', { vehicle_id: veh.id, kind: 'locacao', customer_id: m.customer_id || null, customer_name: m.customer_name, doc: m.customer_doc, start_date: start.slice(0, 10), start_time: start.slice(11, 16),
      end_date: end.slice(0, 10), km_out: v.km_saida ?? null, contract_ref: `${m.number}/${seq}`, notes: `Migração lote #${ctx.batch.id} (contratinho do master ${m.number})`, driver_name: v.condutor || null });
  }
  const id = insertRow(ctx, 'fm_contracts', { master_id: m.id, seq, vehicle_id: veh.id, plate: veh.plate, model_name: v.modelo || null, start_at: start, end_at: end, status, period_cents: v.valor_periodo, km_cents: v.valor_km ?? 0,
    franchise_km: v.franquia_km ?? 0, extra_hour_cents: v.hora_extra ?? 0, discount_pct_e2: v.desconto != null ? Math.round(v.desconto * 100) : 0, discount_cents: v.desconto_valor ?? 0, driver_name: v.condutor || null,
    driver_doc: v.cpf_condutor || null, delivered_at: v.entrega ? dt(v.entrega, 'Entrega') : null, moved_out_at: status === 'aberto' ? start : null, start_km: v.km_saida ?? null, fuel_out: v.combustivel_saida || null,
    fleet_use_id: useId, km_carry_in: v.km_acumulado ?? 0, advance_cents: v.adiantamento ?? 0, notes: fullObs(obs, v.observacoes), migr_item_ref: v.item || null });
  insertRow(ctx, 'fm_history', { master_id: m.id, contract_id: id, action: 'migracao', detail: `Contratinho ${seq} importado do LOCAVIA (lote #${ctx.batch.id})`, user_id: ctx.actor.user.id, at: ctx.t }); // 179: com o id do lote (sai no desfazer)
  // 179 (P-177c): liga ao item do master quando dá para identificar (nº do item; senão modelo sem dúvida). Sem item, segue como antes.
  let warn = null;
  const sib = db.prepare('SELECT item_id, item_vehicle_id FROM fm_contracts WHERE master_id = ? AND plate = ? AND item_vehicle_id IS NOT NULL AND id <> ? ORDER BY seq DESC').get(m.id, veh.plate, id);
  if (sib) db.prepare('UPDATE fm_contracts SET item_id = ?, item_vehicle_id = ?, migr_item_batch_id = ? WHERE id = ?').run(sib.item_id, sib.item_vehicle_id, ctx.batch.id, id); // outro ciclo da mesma placa já está no item: mesma cadeia
  else if (db.prepare('SELECT 1 FROM fm_items WHERE master_id = ?').get(m.id)) {
    const r = findMasterItem(m.id, { ref: v.item, modelo: v.modelo, periodo: v.valor_periodo });
    warn = r.item ? linkPlateToItem(ctx, m, { seq, plate: veh.plate, vehicle_id: veh.id, driver_name: v.condutor || null, driver_doc: v.cpf_condutor || null, delivered_at: null }, r.item) : `sem item do master (${r.why}): entra sem item — serviço adicional não é cobrado`;
  }
  if (status === 'aberto') warn = [warn, avisoCarroNaRua(veh, { soDisponivel: true })].filter(Boolean).join(' · ') || null; // 209
  return { table: 'fm_contracts', id, stamp: stampOf('fm_contracts', id), amount: v.valor_periodo, warn };
}, { refCols: ['contract_id'], children: ['fleet_uses', 'fm_item_vehicles', 'fm_history'], amountCol: 'period_cents', undo: { blockers: linkBlockers, before(cid, b) { unlinkByBatch(cid, b.id); } } });

/**
 * 209: contrato ABERTO de carro que o cadastro NÃO mostra como locado (o arquivo de veículos e o de contratos se
 * contradizem). A importação não muda a situação do carro (ela vem só do arquivo de veículos — docs/MIGRACAO.md), mas
 * antes entrava calada: o carro ficava "Disponível" na Frota com uma locação aberta. Agora a linha sai com AVISO na
 * prévia, para a pessoa corrigir o arquivo de veículos (ou a situação do carro) antes do dia da virada.
 */
function avisoCarroNaRua(veh, { soDisponivel = false } = {}) {
  const status = veh ? db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').pluck().get(veh.id) : null;
  if (!status || status === 'locado') return null;
  if (soDisponivel && status !== 'disponivel') return null; // contratinho do Fleet: carro na oficina com contrato aberto é situação normal
  const nome = { disponivel: 'Disponível', manutencao: 'Em manutenção', reservado: 'Reservado', uso_interno: 'Uso interno', vendido: 'Vendido', inativo: 'Inativo' }[status] || status;
  return `o carro ${veh.plate} está "${nome}" no cadastro, mas tem contrato ABERTO: a importação não muda a situação do carro — confira e ajuste para "Locado" na Frota (ou no arquivo de veículos)`;
}

M.registerEntity('rac_abertos', {
  label: 'Contratos RAC (diária) ABERTOS — carro na rua: uso aberto na Frota + histórico', target: 'fleet_uses', amount: 'valor_previsto', key: (v) => String(v.numero),
  fields: [F('numero', 'Nº do contrato', T.text(40), { req: true, syn: ['numero', 'contrato', 'numero contrato'] }), DOC_CLIENTE(true), F('placa', 'Placa', T.plate, { req: true, syn: ['placa'] }),
    F('retirada', 'Data da retirada', T.date, { req: true, syn: ['retirada', 'data retirada', 'saida', 'inicio'] }), F('hora_retirada', 'Hora da retirada', T.time, { syn: ['hora retirada', 'hora saida'] }),
    F('devolucao_prevista', 'Devolução prevista', T.date, { syn: ['devolucao prevista', 'previsao devolucao', 'fim'] }), F('hora_devolucao', 'Hora prevista da devolução', T.time, { syn: ['hora devolucao'] }),
    F('km_saida', 'Km na saída', T.int, { syn: ['km saida', 'km inicial'] }), F('combustivel_saida', 'Combustível na saída (oitavos)', TFUEL, { syn: ['combustivel saida'] }),
    F('valor_previsto', 'Valor previsto do contrato', T.money, { syn: ['valor', 'valor previsto', 'valor total'] }), F('condutor', 'Condutor', T.text(160), { syn: ['condutor'] }), EMPRESA, OBS],
}, (ctx, v, obs) => {
  const c = customerByDoc(ctx.cid, v.cpf_cnpj_cliente);
  const veh = vehicleByPlate(ctx.cid, v.placa);
  const entityId = entityFor(ctx.cid, v);
  const prev = db.prepare("SELECT id FROM migr_legacy_docs WHERE company_id = ? AND kind = 'contrato' AND number = ?").get(ctx.cid, v.numero);
  if (prev) seenIn(ctx, 'migr_legacy_docs', prev.id, `contrato nº ${v.numero} (histórico)`);
  if (db.prepare('SELECT 1 FROM contracts WHERE company_id = ? AND number = ?').get(ctx.cid, v.numero)) throw new Dup(`já existe contrato da SAL com o nº ${v.numero}`);
  if (db.prepare('SELECT 1 FROM fleet_uses WHERE company_id = ? AND vehicle_id = ? AND returned_at IS NULL').get(ctx.cid, veh.id)) throw new Refuse(`a placa ${v.placa} já tem um uso em aberto na Frota`);
  const id = insertRow(ctx, 'fleet_uses', { vehicle_id: veh.id, kind: 'locacao', customer_id: c.id, customer_name: c.name, doc: c.doc, start_date: v.retirada, start_time: v.hora_retirada || null, end_date: v.devolucao_prevista || null,
    return_time: null, km_out: v.km_saida ?? null, fuel_out: v.combustivel_saida ?? null, contract_ref: v.numero, amount_cents: v.valor_previsto ?? null, driver_name: v.condutor || null,
    notes: fullObs(obs, [v.observacoes, `Contrato RAC aberto no LOCAVIA (nº ${v.numero}). Ao devolver, registre a devolução na Frota e fature pelo 🧾 Faturamento (cobrança avulsa ou rascunho manual): nada foi cobrado na importação.`].filter(Boolean).join('\n')) });
  const base = (() => { const m = /^\D*0*(\d{1,12})/.exec(String(v.numero)); return m ? Number(m[1]) : null; })();
  insertRow(ctx, 'migr_legacy_docs', { kind: 'contrato', number: v.numero, base_number: base, entity_id: entityId, customer_id: c.id, customer_doc: c.doc, customer_name: c.name, vehicle_id: veh.id, plate: veh.plate, status: 'aberto',
    date1: v.retirada, date2: v.devolucao_prevista || null, amount_cents: v.valor_previsto ?? null, notes: 'Contrato RAC aberto (operacional na Frota: uso aberto)' });
  return { table: 'fleet_uses', id, stamp: stampOf('fleet_uses', id), amount: v.valor_previsto ?? null, entity_id: entityId, warn: avisoCarroNaRua(veh) };
}, { refCols: ['use_id'], children: ['migr_legacy_docs'], amountCol: 'amount_cents' });

// ============================================================================ 4. FINANCEIRO EM ABERTO
M.registerEntity('faturas_abertas', {
  label: 'Faturas em aberto com parcelas (uma linha por parcela → conta a receber, régua pausada)', target: 'fin_entries', amount: 'valor', key: (v) => `${v.cnpj_empresa || ''}:${v.numero}:${v.parcela || 1}`,
  fields: [F('numero', 'Nº da fatura', T.text(40), { req: true, syn: ['numero', 'fatura', 'numero fatura'] }), EMPRESA, DOC_CLIENTE(true),
    F('emissao', 'Data de emissão', T.date, { syn: ['emissao', 'data emissao'] }), F('parcela', 'Nº da parcela', T.int, { syn: ['parcela', 'n parcela'] }), F('total_parcelas', 'Total de parcelas', T.int, { syn: ['total parcelas', 'parcelas', 'qtd parcelas'] }),
    F('vencimento', 'Vencimento da parcela', T.date, { req: true, syn: ['vencimento', 'data vencimento'] }), F('valor', 'Valor da parcela', T.money, { req: true, syn: ['valor', 'valor parcela'] }),
    F('valor_recebido', 'Já recebido (parcial)', T.money, { syn: ['valor recebido', 'recebido', 'pago parcial'] }), F('valor_fatura', 'Valor total da fatura', T.money, { syn: ['valor fatura', 'total fatura'] }),
    F('numero_contrato', 'Nº do contrato', T.text(40), { syn: ['contrato', 'numero contrato'] }), F('placa', 'Placa', T.plate, { syn: ['placa'] }), F('descricao', 'Descrição', T.text(200), { syn: ['descricao', 'historico'] }),
    F('forma', 'Forma de pagamento', T.text(40), { syn: ['forma', 'forma pagamento'] }), OBS],
}, (ctx, v, obs) => {
  const c = customerByDoc(ctx.cid, v.cpf_cnpj_cliente);
  const entityId = entityFor(ctx.cid, v);
  if ((v.valor_recebido || 0) >= v.valor) throw new Refuse('parcela já recebida por inteiro: não está em aberto (use o histórico de faturas/recibos)');
  const parc = `${v.parcela || 1}/${v.total_parcelas || v.parcela || 1}`;
  const ref = `Fatura ${v.numero} — parc. ${parc}`;
  const same = db.prepare("SELECT id FROM fin_entries WHERE company_id = ? AND audience = 'cliente' AND doc = ? AND ref = ?").get(ctx.cid, c.doc, ref);
  if (same) seenIn(ctx, 'fin_entries', same.id, `${ref} de ${fmtDoc(c.doc)}`);
  const id = insertRow(ctx, 'fin_entries', { audience: 'cliente', doc: c.doc, name: c.name, customer_id: c.id, description: v.descricao || `Fatura ${v.numero} (sistema de origem) — parcela ${parc}`, ref, amount_cents: v.valor,
    received_cents: v.valor_recebido ?? null, due_date: v.vencimento, status: 'aberto', method: v.forma || null, visible: 0, dunning_paused: 1, source: 'migracao_fatura', source_ref: `${ctx.batch.id}:${ctx.line}`, plate: v.placa || null,
    notes: fullObs(obs, v.observacoes) });
  if (!db.prepare("SELECT 1 FROM migr_legacy_docs WHERE company_id = ? AND kind = 'fatura' AND number = ? AND COALESCE(entity_id, 0) = ?").get(ctx.cid, v.numero, entityId || 0)) {
    const base = (() => { const m = /^\D*0*(\d{1,12})/.exec(String(v.numero)); return m ? Number(m[1]) : null; })();
    insertRow(ctx, 'migr_legacy_docs', { kind: 'fatura', number: v.numero, base_number: base, entity_id: entityId, customer_id: c.id, customer_doc: c.doc, customer_name: c.name, plate: v.placa || null, status: 'aberta',
      date1: v.emissao || v.vencimento, date2: v.vencimento, amount_cents: v.valor_fatura ?? v.valor, ref_number: v.numero_contrato || null, notes: 'Fatura em aberto (parcelas em Contas a receber)' });
  }
  return { table: 'fin_entries', id, stamp: stampOf('fin_entries', id), amount: v.valor, entity_id: entityId, open: { doc: c.doc, name: c.name, cents: v.valor - (v.valor_recebido || 0) } };
}, {
  children: ['migr_legacy_docs'],
  // 179: a fatura em aberto importada nasce sempre "aberto". Recebida ou cancelada depois, o lote não se desfaz — mesmo
  // quando a baixa cai no MESMO segundo da importação (a trava geral compara updated_at, que tem precisão de 1 segundo).
  undo: { blockers: (cid, b) => db.prepare("SELECT r.line, e.id, e.status FROM migr_rows r JOIN fin_entries e ON e.id = r.target_id WHERE r.batch_id = ? AND r.target_table = 'fin_entries' AND r.result = 'importada' AND e.company_id = ? AND e.status <> 'aberto' LIMIT 20").all(b.id, cid)
    .map((x) => `linha ${x.line}: o título #${x.id} já foi ${x.status === 'pago' ? 'recebido' : 'cancelado'} na SAL`) },
});

M.registerEntity('alienacoes', {
  label: 'Contratos de alienação / financiamento (sem gerar pagamentos)', target: 'p170_alien_contracts', amount: 'valor_parcela', key: (v) => String(v.numero),
  fields: [F('numero', 'Nº do contrato', T.text(60), { req: true, syn: ['numero', 'contrato', 'numero contrato'] }), F('tipo', 'Tipo (cadastrado em Frota › Alienação › Tipos)', T.text(80), { req: true, syn: ['tipo', 'tipo alienacao', 'modalidade'] }),
    EMPRESA, F('situacao', 'Situação', T.text(40), { syn: ['situacao', 'status'] }), F('instituicao_doc', 'CNPJ da instituição', T.doc, { req: true, syn: ['cnpj instituicao', 'cnpj banco', 'cnpj credor'] }),
    F('instituicao', 'Instituição', T.text(160), { req: true, syn: ['instituicao', 'banco', 'credor'] }), F('amortizacao', 'Amortização (Price/SAC)', T.text(20), { syn: ['amortizacao'] }),
    F('n_parcelas', 'Nº de parcelas', T.int, { syn: ['parcelas', 'n parcelas', 'quantidade parcelas'] }), F('inicio', 'Início', T.date, { syn: ['inicio', 'data inicio'] }), F('termino', 'Término', T.date, { syn: ['termino', 'fim', 'data fim'] }),
    F('primeiro_vencimento', '1º vencimento', T.date, { syn: ['primeiro vencimento'] }), F('valor_parcela', 'Valor da parcela', T.money, { syn: ['valor parcela', 'parcela'] }), F('taxa_mensal', 'Taxa mensal (%)', TPCT, { syn: ['taxa', 'taxa mensal', 'juros'] }),
    F('iof', 'IOF', T.money, { syn: ['iof'] }), F('outras', 'Outras despesas', T.money, { syn: ['outras despesas'] }), F('garantia', 'Garantia', T.money, { syn: ['garantia'] }),
    F('entrada', 'Valor da entrada', T.money, { syn: ['entrada', 'valor entrada'] }), F('residual', 'Valor residual', T.money, { syn: ['residual', 'valor residual'] }), F('residual_vencimento', 'Vencimento do residual', T.date, { syn: ['vencimento residual'] }),
    F('forma', 'Forma de pagamento', T.text(40), { syn: ['forma', 'forma pagamento'] }), F('placas', 'Placas (separadas por ; ou ,)', T.text(500), { syn: ['placas', 'veiculos', 'placa'] }), OBS],
}, (ctx, v, obs) => {
  const type = db.prepare('SELECT id, name FROM p170_alien_types WHERE company_id = ?').all(ctx.cid).find((x) => norm(x.name) === norm(v.tipo));
  if (!type) throw new Refuse(`tipo de alienação "${v.tipo}" não está cadastrado (Frota › Alienação › Tipos)`);
  const cur = db.prepare('SELECT id FROM p170_alien_contracts WHERE company_id = ? AND number = ?').get(ctx.cid, v.numero);
  if (cur) seenIn(ctx, 'p170_alien_contracts', cur.id, `alienação nº ${v.numero}`);
  const plates = String(v.placas || '').split(/[;,\s]+/).map((p) => p.trim()).filter(Boolean);
  const vehicles = plates.map((p) => { const n = M.fieldTypes.plate(p); return vehicleByPlate(ctx.cid, n); });
  const status = v.situacao ? en(ALIEN_STATUS)(ctx, v.situacao) : 'pagamento_gerado';
  if (status === undefined) throw new Refuse(`situação da alienação não reconhecida (${v.situacao})`);
  // "aberto" na SAL permite "Gerar pagamentos": parcelas que vieram do LOCAVIA já entram pelo lote de parcelas → fica "pagamento gerado"
  const st = status === 'aberto' ? 'pagamento_gerado' : status;
  const id = insertRow(ctx, 'p170_alien_contracts', { entity_id: v.cnpj_empresa ? entityFor(ctx.cid, v) : null, type_id: type.id, number: v.numero, status: st, amortization: v.amortizacao ? (en(AMORT)(ctx, v.amortizacao) || 'price') : 'price',
    has_down: v.entrada ? 1 : 0, down_cents: v.entrada ?? null, has_residual: v.residual ? 1 : 0, residual_cents: v.residual ?? null, residual_due: v.residual_vencimento || null, supplier_doc: v.instituicao_doc, supplier_name: v.instituicao,
    n_installments: v.n_parcelas ?? null, start_date: v.inicio || null, end_date: v.termino || null, first_due: v.primeiro_vencimento || null, payment_method: v.forma || null, installment_cents: v.valor_parcela ?? null,
    rate_ppm: v.taxa_mensal != null ? Math.round(v.taxa_mensal * 10000) : null, iof_cents: v.iof ?? null, other_cents: v.outras ?? null, guarantee_cents: v.garantia ?? null, generated_at: ctx.t, generated_by: ctx.actor.user.id,
    notes: fullObs(obs, [v.observacoes, 'Importado do LOCAVIA: as parcelas restantes entram pelo lote "Parcelas de alienação" (contas a pagar já em aberto).'].filter(Boolean).join('\n')) });
  for (const veh of vehicles) insertRow(ctx, 'p170_alien_vehicles', { contract_id: id, vehicle_id: veh.id, plate: veh.plate, role: 'financiado', added_by: ctx.actor.user.id, added_at: ctx.t });
  return { table: 'p170_alien_contracts', id, stamp: stampOf('p170_alien_contracts', id), amount: v.valor_parcela ?? null, warn: status === 'aberto' ? 'situação "aberto" entra como "pagamento gerado" (as parcelas vêm do LOCAVIA)' : null };
}, { refCols: ['contract_id'], children: ['p170_alien_vehicles'], amountCol: 'installment_cents' });

M.registerEntity('alienacao_parcelas', {
  label: 'Parcelas restantes de alienação (conta a pagar por parcela)', target: 'fin_entries', amount: 'valor', key: (v) => `${v.numero_contrato}:${v.parcela}`,
  fields: [F('numero_contrato', 'Nº do contrato de alienação', T.text(60), { req: true, syn: ['contrato', 'numero contrato', 'alienacao'] }), F('parcela', 'Nº da parcela', T.int, { req: true, syn: ['parcela', 'n parcela'] }),
    F('vencimento', 'Vencimento', T.date, { req: true, syn: ['vencimento', 'data vencimento'] }), F('valor', 'Valor', T.money, { req: true, syn: ['valor', 'valor parcela'] }),
    F('rotulo', 'Rótulo (Parcela, Entrada, Residual, Balão)', T.text(40), { syn: ['rotulo', 'tipo parcela'] }), OBS],
}, (ctx, v, obs) => {
  const c = db.prepare('SELECT * FROM p170_alien_contracts WHERE company_id = ? AND number = ?').get(ctx.cid, v.numero_contrato);
  if (!c) throw new Refuse(`alienação nº ${v.numero_contrato} não existe na SAL (importe os contratos de alienação antes)`);
  const label = `${v.rotulo || 'Parcela'} ${v.parcela}${c.n_installments ? `/${c.n_installments}` : ''}`;
  if (db.prepare("SELECT 1 FROM p170_fin_drafts WHERE company_id = ? AND origin = 'alienacao' AND origin_id = ? AND seq = ? AND status <> 'descartado'").get(ctx.cid, c.id, v.parcela)) throw new Dup(`${label} da alienação ${c.number} já existe`);
  const plates = db.prepare('SELECT plate FROM p170_alien_vehicles WHERE contract_id = ? AND removed_at IS NULL').pluck().all(c.id);
  const id = insertRow(ctx, 'fin_entries', { audience: 'fornecedor', doc: digits(c.supplier_doc), name: c.supplier_name, description: `Alienação ${c.number} — ${label}`, ref: `ALI ${c.number} ${v.parcela}`, amount_cents: v.valor,
    due_date: v.vencimento, status: 'aberto', visible: 0, source: 'migracao_alienacao', source_ref: `${ctx.batch.id}:${ctx.line}`, plate: plates[0] || null, notes: fullObs(obs, v.observacoes) });
  insertRow(ctx, 'p170_fin_drafts', { origin: 'alienacao', origin_id: c.id, seq: v.parcela, label, audience: 'fornecedor', doc: digits(c.supplier_doc), name: c.supplier_name, description: `Alienação ${c.number} — ${label}`,
    amount_cents: v.valor, due_date: v.vencimento, plate: plates[0] || null, status: 'aprovado', fin_entry_id: id, note: 'Parcela restante importada do LOCAVIA', decided_by: ctx.actor.user.id, decided_at: ctx.t });
  return { table: 'fin_entries', id, stamp: stampOf('fin_entries', id), amount: v.valor };
}, { children: ['p170_fin_drafts'] });

// ============================================================================ 5. FROTA: OS, sinistros, desmobilização, NF de entrada
M.registerEntity('os_abertas', {
  label: 'Ordens de serviço (abertas e históricas) — número continua', target: 'fleet_work_orders', amount: 'total', key: (v) => String(v.numero),
  fields: [F('numero', 'Nº da OS', T.int, { req: true, syn: ['numero', 'os', 'numero os', 'n os'] }), F('placa', 'Placa', T.plate, { req: true, syn: ['placa'] }),
    F('tipo', 'Tipo (preventiva, corretiva, sinistro, revisão)', T.text(40), { syn: ['tipo', 'tipo manutencao'] }), F('situacao', 'Situação', T.text(40), { syn: ['situacao', 'status'] }),
    F('problema', 'Problema / serviço', T.text(500), { req: true, syn: ['problema', 'descricao', 'servico', 'defeito'] }), F('abertura', 'Data de abertura', T.date, { req: true, syn: ['abertura', 'data abertura', 'data'] }),
    F('previsao', 'Previsão de retorno', T.date, { syn: ['previsao', 'previsao retorno'] }), F('conclusao', 'Data de conclusão', T.date, { syn: ['conclusao', 'data conclusao', 'finalizacao'] }),
    F('oficina', 'Oficina / fornecedor', T.text(160), { syn: ['oficina', 'fornecedor'] }), F('oficina_doc', 'CNPJ/CPF da oficina', T.doc, { syn: ['cnpj oficina', 'cnpj fornecedor'] }),
    F('km', 'Km', T.int, { syn: ['km', 'km atual'] }), F('total', 'Total do orçamento', T.money, { syn: ['total', 'valor', 'valor total'] }), F('custo_final', 'Custo final', T.money, { syn: ['custo final'] }),
    F('interna', 'Interna/externa', T.text(20), { syn: ['interna externa', 'tipo os'] }), F('documento', 'Nº do documento', T.text(40), { syn: ['documento', 'n documento'] }),
    F('documento_fiscal', 'Nº do documento fiscal', T.text(40), { syn: ['nota fiscal', 'documento fiscal'] }), F('contrato', 'Contrato/locação ligado', T.text(40), { syn: ['contrato'] }), EMPRESA, OBS],
}, (ctx, v, obs) => {
  const veh = vehicleByPlate(ctx.cid, v.placa);
  const cur = db.prepare('SELECT id FROM fleet_work_orders WHERE company_id = ? AND number = ?').get(ctx.cid, v.numero);
  if (cur) seenIn(ctx, 'fleet_work_orders', cur.id, `OS nº ${v.numero}`);
  const kind = v.tipo ? (en(OS_KINDS)(ctx, v.tipo) || 'corretiva') : 'corretiva';
  const status = v.situacao ? en(OS_STATUS)(ctx, v.situacao) : 'aberta';
  if (status === undefined) throw new Refuse(`situação da OS não reconhecida (${v.situacao})`);
  const id = insertRow(ctx, 'fleet_work_orders', { number: v.numero, vehicle_id: veh.id, plate: veh.plate, kind, status, km: v.km ?? null, problem: v.problema, supplier_name: v.oficina || null, supplier_doc: v.oficina_doc || null,
    opened_date: v.abertura, expected_return: v.previsao || null, finished_date: v.conclusao || null, total_cents: v.total ?? 0, final_cost_cents: v.custo_final ?? null, maint_type: /intern/.test(norm(v.interna)) ? 'interna' : 'externa',
    doc_number: v.documento || null, fiscal_doc_number: v.documento_fiscal || null, contract_ref: v.contrato || null, entity_id: v.cnpj_empresa ? entityFor(ctx.cid, v) : null, notes: fullObs(obs, v.observacoes) });
  return { table: 'fleet_work_orders', id, stamp: stampOf('fleet_work_orders', id), amount: v.total ?? null };
}, { refCols: ['work_order_id'], amountCol: 'total_cents' });
M.registerEntity('os_itens', {
  label: 'Itens das OS (material/serviço, reembolsável)', target: 'fleet_work_order_items', amount: 'total', key: (v) => `${v.numero_os}:${v.item || norm(v.descricao)}`,
  fields: [F('numero_os', 'Nº da OS', T.int, { req: true, syn: ['os', 'numero os'] }), F('item', 'Nº do item', T.int, { syn: ['item', 'sequencia'] }),
    F('tipo', 'Material ou serviço', T.text(20), { syn: ['tipo', 'material servico'] }), F('descricao', 'Descrição', T.text(300), { req: true, syn: ['descricao', 'item descricao'] }),
    F('quantidade', 'Quantidade', T.text(20), { syn: ['quantidade', 'qtd', 'qtde'] }), F('unitario', 'Valor unitário', T.money, { req: true, syn: ['unitario', 'valor unitario'] }),
    F('desconto_unitario', 'Desconto unitário', T.money, { syn: ['desconto', 'desconto unitario'] }), F('preventiva', 'Corretiva/preventiva', T.text(20), { syn: ['corretiva preventiva'] }),
    F('reembolsavel', 'Reembolsável pelo cliente (sim/não)', TB, { syn: ['reembolsavel'] }), F('valor_reembolso', 'Valor do reembolso', T.money, { syn: ['valor reembolso'] }), OBS],
}, (ctx, v) => {
  const w = db.prepare('SELECT id, number FROM fleet_work_orders WHERE company_id = ? AND number = ?').get(ctx.cid, v.numero_os);
  if (!w) throw new Refuse(`OS nº ${v.numero_os} não existe na SAL (importe as OS antes)`);
  const qty = (() => { const s = String(v.quantidade ?? '1').trim().replace(',', '.') || '1'; const n = Number(s); if (!Number.isFinite(n) || n <= 0) throw new Refuse(`quantidade inválida (${v.quantidade})`); return Math.round(n * 1000); })();
  const pos = v.item || (db.prepare('SELECT COALESCE(MAX(position), 0) FROM fleet_work_order_items WHERE work_order_id = ?').pluck().get(w.id) + 1);
  if (db.prepare('SELECT 1 FROM fleet_work_order_items WHERE work_order_id = ? AND position = ? AND removed_at IS NULL').get(w.id, pos)) throw new Dup(`item ${pos} da OS ${w.number} já existe`);
  const total = Math.round((qty * v.unitario) / 1000);
  const id = insertRow(ctx, 'fleet_work_order_items', { work_order_id: w.id, kind: /serv/.test(norm(v.tipo)) ? 'servico' : 'peca', product_type: /serv/.test(norm(v.tipo)) ? 'servico' : 'material', description: v.descricao, qty_milli: qty,
    unit_cents: v.unitario, total_cents: total, position: pos, service_kind: /prevent/.test(norm(v.preventiva)) ? 'preventiva' : 'corretiva', discount_cents: v.desconto_unitario ?? 0, reimbursable: v.reembolsavel ?? 0,
    reimburse_cents: v.reembolsavel ? (v.valor_reembolso ?? null) : null, item_notes: v.observacoes || null });
  return { table: 'fleet_work_order_items', id, stamp: null, amount: total };
}, { amountCol: 'total_cents' });

M.registerEntity('sinistros', {
  label: 'Sinistros (o status do carro não é mudado pela importação)', target: 'fleet_claims', amount: 'estimado', key: (v) => String(v.numero),
  fields: [F('numero', 'Nº do sinistro', T.int, { req: true, syn: ['numero', 'sinistro', 'numero sinistro'] }), F('placa', 'Placa', T.plate, { req: true, syn: ['placa'] }),
    F('tipo', 'Tipo (colisão, roubo/furto, avaria…)', T.text(40), { syn: ['tipo', 'natureza'] }), F('tipo_locavia', 'Tipo de sinistro (cadastro 170)', T.text(80), { syn: ['tipo sinistro', 'classificacao'] }),
    F('situacao', 'Situação', T.text(40), { syn: ['situacao', 'status'] }), F('data', 'Data do ocorrido', T.date, { req: true, syn: ['data', 'data ocorrido', 'data sinistro'] }), F('hora', 'Hora', T.time, { syn: ['hora'] }),
    F('local', 'Local', T.text(200), { syn: ['local', 'endereco'] }), F('descricao', 'Descrição', T.text(1000), { req: true, syn: ['descricao', 'relato', 'historico'] }),
    F('bo', 'Boletim de ocorrência', T.text(60), { syn: ['bo', 'boletim', 'boletim ocorrencia'] }), F('numero_seguradora', 'Nº do sinistro na seguradora', T.text(60), { syn: ['numero seguradora', 'sinistro seguradora'] }),
    F('condutor', 'Condutor', T.text(160), { syn: ['condutor', 'motorista'] }), F('condutor_doc', 'CPF do condutor', T.doc, { syn: ['cpf condutor'] }), DOC_CLIENTE(false),
    F('franquia', 'Franquia', T.money, { syn: ['franquia'] }), F('estimado', 'Valor estimado', T.money, { syn: ['estimado', 'valor estimado', 'orcamento'] }),
    F('aprovado_seguradora', 'Aprovado pela seguradora', T.money, { syn: ['aprovado seguradora'] }), F('indenizacao', 'Indenização', T.money, { syn: ['indenizacao'] }), F('data_indenizacao', 'Data da indenização', T.date, { syn: ['data indenizacao'] }), OBS],
}, (ctx, v, obs) => {
  const veh = vehicleByPlate(ctx.cid, v.placa);
  const cur = db.prepare('SELECT id FROM fleet_claims WHERE company_id = ? AND number = ?').get(ctx.cid, v.numero);
  if (cur) seenIn(ctx, 'fleet_claims', cur.id, `sinistro nº ${v.numero}`);
  const cust = v.cpf_cnpj_cliente ? customerByDoc(ctx.cid, v.cpf_cnpj_cliente) : null;
  const status = v.situacao ? en(CLAIM_STATUS)(ctx, v.situacao) : 'aberto';
  if (status === undefined) throw new Refuse(`situação do sinistro não reconhecida (${v.situacao})`);
  const typeId = v.tipo_locavia ? db.prepare('SELECT id, name FROM p170_claim_types WHERE company_id = ?').all(ctx.cid).find((x) => norm(x.name) === norm(v.tipo_locavia))?.id || null : null;
  const id = insertRow(ctx, 'fleet_claims', { number: v.numero, vehicle_id: veh.id, plate: veh.plate, kind: v.tipo ? (en(CLAIM_KINDS)(ctx, v.tipo) || 'outro') : 'outro', status, occurred_date: v.data, occurred_time: v.hora || null,
    place: v.local || null, description: obs(v.descricao).slice(0, 4000), police_report: v.bo || null, insurer_claim_number: v.numero_seguradora || null, driver_name: v.condutor || null, driver_doc: v.condutor_doc || null,
    customer_id: cust?.id || null, customer_name: cust?.name || null, franchise_cents: v.franquia ?? null, estimated_cents: v.estimado ?? null, insurer_approved_cents: v.aprovado_seguradora ?? null,
    indemnity_cents: v.indenizacao ?? null, indemnity_date: v.data_indenizacao || null, claim_type_id: typeId, vehicle_blocked: 0 });
  return { table: 'fleet_claims', id, stamp: stampOf('fleet_claims', id), amount: v.estimado ?? null, warn: v.tipo_locavia && !typeId ? `tipo "${v.tipo_locavia}" não cadastrado (guardado nos dados de origem)` : null };
}, { refCols: ['claim_id'], amountCol: 'estimated_cents' });

M.registerEntity('desmobilizacoes', {
  label: 'Desmobilizações / vendas de veículos', target: 'fleet_disposals', amount: 'valor_venda', key: (v) => `${v.placa}:${v.data_venda || v.situacao || ''}`,
  fields: [F('placa', 'Placa', T.plate, { req: true, syn: ['placa'] }), F('motivo', 'Motivo (venda, perda total, furto/roubo, devolução, sucata)', T.text(40), { syn: ['motivo', 'tipo'] }),
    F('situacao', 'Situação (planejada, anunciada, proposta aceita, concluída, cancelada)', T.text(40), { syn: ['situacao', 'status'] }), F('preco_pedido', 'Preço pedido', T.money, { syn: ['preco pedido', 'valor anuncio'] }),
    F('descricao', 'Descrição do motivo', T.text(500), { syn: ['descricao', 'detalhe'] }), F('comprador', 'Comprador', T.text(160), { syn: ['comprador'] }), F('comprador_doc', 'CPF/CNPJ do comprador', T.doc, { syn: ['cpf comprador', 'cnpj comprador'] }),
    F('data_venda', 'Data da venda/baixa', T.date, { syn: ['data venda', 'data baixa'] }), F('valor_venda', 'Valor da venda', T.money, { syn: ['valor venda'] }), F('km', 'Km na venda', T.int, { syn: ['km'] }),
    F('data_prevista', 'Data prevista', T.date, { syn: ['data prevista'] }), OBS],
}, (ctx, v, obs) => {
  const veh = vehicleByPlate(ctx.cid, v.placa);
  const reason = v.motivo ? (en(DISPOSAL_REASONS)(ctx, v.motivo) || 'venda') : 'venda';
  const status = v.situacao ? en(DISPOSAL_STATUS)(ctx, v.situacao) : (v.data_venda ? 'concluida' : 'planejada');
  if (status === undefined) throw new Refuse(`situação da desmobilização não reconhecida (${v.situacao})`);
  if (['planejada', 'anunciada', 'proposta_aceita'].includes(status) && db.prepare("SELECT id FROM fleet_disposals WHERE vehicle_id = ? AND status IN ('planejada','anunciada','proposta_aceita')").get(veh.id)) throw new Dup(`a placa ${v.placa} já tem desmobilização em andamento`);
  const id = insertRow(ctx, 'fleet_disposals', { vehicle_id: veh.id, plate: veh.plate, status, reason, motive: v.descricao || null, asking_cents: v.preco_pedido ?? null, buyer_name: v.comprador || null, buyer_doc: v.comprador_doc || null,
    done_date: status === 'concluida' ? v.data_venda || null : null, done_cents: status === 'concluida' ? v.valor_venda ?? null : null, done_km: v.km ?? null, expected_done_date: v.data_prevista || null, done_note: obs(v.observacoes).slice(0, 2000) });
  return { table: 'fleet_disposals', id, stamp: stampOf('fleet_disposals', id), amount: status === 'concluida' ? v.valor_venda ?? null : null }; // 177: soma o que foi gravado (venda só entra quando concluída)
}, { refCols: ['disposal_id'], amountCol: 'done_cents' });

M.registerEntity('compras_nf', {
  label: 'NF de entrada (compras) — entra lançada, sem gerar contas a pagar', target: 'p170_nf_entries', amount: 'valor', key: (v) => `${v.fornecedor_doc}:${v.numero}:${v.serie || '1'}`,
  fields: [F('numero', 'Nº da nota', T.text(20), { req: true, syn: ['numero', 'nota', 'numero nota', 'nf'] }), F('serie', 'Série', T.text(10), { syn: ['serie'] }),
    F('fornecedor_doc', 'CNPJ/CPF do fornecedor', T.doc, { req: true, syn: ['cnpj fornecedor', 'cnpj', 'cpf cnpj'] }), F('fornecedor', 'Fornecedor', T.text(160), { req: true, syn: ['fornecedor', 'razao social', 'emitente'] }),
    F('emissao', 'Data de emissão', T.date, { req: true, syn: ['emissao', 'data emissao'] }), F('entrada', 'Data de entrada', T.date, { syn: ['entrada', 'data entrada'] }), F('escrituracao', 'Data de escrituração', T.date, { syn: ['escrituracao'] }),
    F('vencimento', 'Vencimento', T.date, { syn: ['vencimento'] }), F('valor', 'Valor do documento', T.money, { req: true, syn: ['valor', 'valor total', 'total nota'] }), F('impostos', 'Impostos', T.money, { syn: ['impostos'] }),
    F('desconto', 'Desconto', T.money, { syn: ['desconto'] }), F('frete', 'Frete', T.money, { syn: ['frete'] }), F('chave', 'Chave de acesso', T.text(60), { syn: ['chave', 'chave acesso'] }),
    F('modelo', 'Modelo (55, 65, NFS-e…)', T.text(20), { syn: ['modelo'] }), F('especie', 'Espécie', T.text(40), { syn: ['especie'] }), F('natureza', 'Natureza da operação', T.text(120), { syn: ['natureza', 'cfop'] }),
    F('situacao', 'Situação', T.text(40), { syn: ['situacao', 'status'] }), EMPRESA, OBS],
}, (ctx, v, obs) => {
  const series = v.serie || '1';
  const cur = db.prepare('SELECT id FROM p170_nf_entries WHERE company_id = ? AND supplier_doc = ? AND number = ? AND series = ?').get(ctx.cid, v.fornecedor_doc, v.numero, series);
  if (cur) seenIn(ctx, 'p170_nf_entries', cur.id, `NF ${v.numero}/${series} de ${fmtDoc(v.fornecedor_doc)}`);
  const status = v.situacao ? en(NF_STATUS)(ctx, v.situacao) : 'lancada';
  if (status === undefined) throw new Refuse(`situação da NF não reconhecida (${v.situacao})`);
  const supplier = db.prepare('SELECT id FROM suppliers WHERE company_id = ? AND cnpj = ?').get(ctx.cid, v.fornecedor_doc);
  const id = insertRow(ctx, 'p170_nf_entries', { status, entity_id: v.cnpj_empresa ? entityFor(ctx.cid, v) : null, entry_date: v.entrada || v.emissao, issue_date: v.emissao, bookkeeping_date: v.escrituracao || v.entrada || v.emissao,
    due_date: v.vencimento || null, number: v.numero, series, supplier_doc: v.fornecedor_doc, supplier_name: v.fornecedor, supplier_id: supplier?.id || null, model: v.modelo ? (en(NF_MODELS)(ctx, v.modelo) || null) : null,
    species: v.especie || null, nature_text: v.natureza || null, doc_cents: v.valor, taxes_cents: v.impostos ?? null, discount_cents: v.desconto ?? null, freight_value_cents: v.frete ?? null, access_key: digits(v.chave) || null,
    notes: fullObs(obs, [v.observacoes, 'Importada do LOCAVIA: as contas a pagar vêm pelo lote de contas a pagar (nenhum rascunho gerado aqui).'].filter(Boolean).join('\n')) });
  return { table: 'p170_nf_entries', id, stamp: stampOf('p170_nf_entries', id), amount: v.valor };
}, { refCols: ['nf_id'], amountCol: 'doc_cents' });

// ============================================================================ consultas: dados de origem, conferência LOCAVIA, anexos
const human = (actor) => { if (actor?.type !== 'user' || !actor.user) throw new PermissionError('Somente uma pessoa da equipe consulta a migração (o Lion não).'); return actor.user; };
const migViewer = (actor, cid) => { const u = human(actor); requirePerm(actor, 'migracao.ver', 'Sem permissão: ver a migração de dados'); if (isRestricted(u.id, cid)) throw new PermissionError('Funcionário restrito às suas unidades não usa a migração de dados.'); if (carteiraDe(cid, actor)) throw new PermissionError('Quem é restrito à própria carteira não usa a migração de dados (ela vale para a empresa inteira).'); return u; };
const migImporter = (actor, cid) => { const u = human(actor); requirePerm(actor, 'migracao.importar', `Sem permissão: importar dados na migração (permissão "${nomeDaPermissao('migracao.importar')}")`); if (isRestricted(u.id, cid)) throw new PermissionError('Funcionário restrito às suas unidades não usa a migração de dados.'); if (carteiraDe(cid, actor)) throw new PermissionError('Quem é restrito à própria carteira não usa a migração de dados (ela vale para a empresa inteira).'); return u; };
/** Quem vê a ficha do registro vê os dados de origem dele (além de quem tem migracao.ver). */
const TABLE_PERMS = { customers: ['crm.ver'], crm_condutores: ['crm.ver'], crm_addresses: ['crm.ver'], crm_contacts: ['crm.ver'], crm_credit_analyses: ['credito.analisar', 'crm.ver'],
  fleet_vehicles: ['frota.ver'], fleet_uses: ['frota.ver'], fleet_taxes: ['frota.ver'], fleet_tax_values: ['frota.ver'], fleet_fines: ['frota.ver', 'multas.ver'], fleet_services: ['frota.ver', 'manutencao.ver'],
  fleet_work_orders: ['manutencao.ver'], fleet_work_order_items: ['manutencao.ver'], fleet_claims: ['sinistros.ver', 'frota.ver'], fleet_disposals: ['frota.ver'],
  fm_masters: ['fleet.ver'], fm_contracts: ['fleet.ver'], fm_tariffs: ['fleet.ver'], fm_items: ['fleet.ver'], fm_item_services: ['fleet.ver'], rac_tariff_agreements: ['precos.acordos', 'precos.ver'], vehicle_models: ['precos.ver'],
  fin_entries: ['financeiro.ver'], p170_alien_contracts: ['frota.alienacao'], p170_nf_entries: ['compras.gerenciar', 'financeiro.ver'], migr_legacy_docs: ['migracao.ver'], reservation_requests: ['reservas.criar', 'reservas.aprovar'] };
function canSeeTarget(cid, actor, table, id) {
  human(actor);
  if (!veCliente(cid, actor, clienteDoRegistro(cid, table, id))) return false; // 197 (P-180f): dados de origem de cliente de outra carteira ficam escondidos de quem é restrito, com ou sem migracao.ver
  if (can(actor, 'migracao.ver') && !isRestricted(actor.user.id, cid)) return true;
  if (!(TABLE_PERMS[table] || []).some((p) => can(actor, p))) return false;
  if (table === 'fleet_vehicles') return vehicleInScope(cid, scopeOf(actor, cid), Number(id));
  if (['fleet_uses', 'fleet_work_orders', 'fleet_claims', 'fleet_disposals'].includes(table)) { const v = db.prepare(`SELECT vehicle_id FROM ${table} WHERE id = ? AND company_id = ?`).pluck().get(Number(id), cid); return v ? vehicleInScope(cid, scopeOf(actor, cid), v) : false; }
  return true;
}
const rawOut = (r) => ({ id: r.id, lote: r.batch_id, entidade: r.entity, entidade_label: M.ENTITIES[r.entity]?.label || r.entity, chave: r.source_key, linha: r.line, tabela: r.target_table, registro: r.target_id,
  dados: JSON.parse(r.data_json), sem_par: JSON.parse(r.unmapped_json || '[]'), importado_em: r.created_at });
/** Dados de origem de um registro da SAL (ficha). Só lotes importados (não desfeitos). */
export function originOf(cid, actor, table, id) {
  const nf = () => Object.assign(new Error('Não encontrado'), { status: 404, code: 'NAO_ENCONTRADO' });
  if (!/^[a-z0-9_]+$/.test(String(table)) || !db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(String(table))) throw nf();
  if (hasColumn(table, 'company_id') && !db.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND company_id = ?`).get(Number(id), cid)) throw nf(); // outra empresa
  if (!canSeeTarget(cid, actor, table, id)) throw nf();
  const list = db.prepare(`SELECT r.* FROM migr_raw r JOIN migr_batches b ON b.id = r.batch_id WHERE r.company_id = ? AND r.target_table = ? AND r.target_id = ? AND b.status = 'importado' ORDER BY r.id`).all(cid, String(table), Number(id)).map(rawOut);
  const anexos = db.prepare('SELECT id, entity, source_key, file_name, mime, size, created_at FROM migr_attachments WHERE company_id = ? AND target_table = ? AND target_id = ? ORDER BY id').all(cid, String(table), Number(id));
  return { list, anexos };
}
export function searchOrigin(cid, actor, { q = '', entidade = '', limit = 50 } = {}) {
  migViewer(actor, cid);
  const s = String(q).trim(); const args = [cid]; let where = "r.company_id = ? AND b.status = 'importado'";
  if (entidade) { where += ' AND r.entity = ?'; args.push(String(entidade)); }
  if (s) { where += ' AND (r.source_key LIKE ? OR r.data_json LIKE ?)'; args.push(`%${s}%`, `%${s}%`); }
  return db.prepare(`SELECT r.* FROM migr_raw r JOIN migr_batches b ON b.id = r.batch_id WHERE ${where} ORDER BY r.id DESC LIMIT ?`).all(...args, Math.min(Number(limit) || 50, 200))
    .filter((r) => veCliente(cid, actor, clienteDoRegistro(cid, r.target_table, r.target_id))).map(rawOut); // 197
}
/** Relatório de conferência de um lote (o mesmo da simulação), para a tela e para o CSV. */
export function batchConference(cid, actor, id) {
  migViewer(actor, cid);
  const b = db.prepare('SELECT * FROM migr_batches WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!b) throw Object.assign(new Error('Lote não encontrado'), { status: 404, code: 'NAO_ENCONTRADO' });
  const s = b.summary_json ? JSON.parse(b.summary_json) : null;
  return { lote: b.id, entidade: b.entity, entidade_label: M.ENTITIES[b.entity]?.label || b.entity, situacao: b.status, relatorio: s?.relatorio || null, resumo: s ? { ...s, relatorio: undefined } : null,
    aviso: s?.relatorio ? null : 'Simule o lote para ver o relatório de conferência (a simulação é obrigatória antes de importar).' };
}
/** Conferência geral da migração do LOCAVIA: por entidade, abertos por cliente (lado SAL), numeração e colunas sem par. */
export function locaviaConference(cid, actor) {
  migViewer(actor, cid);
  const batches = db.prepare("SELECT * FROM migr_batches WHERE company_id = ? AND status IN ('simulado', 'importado') ORDER BY id").all(cid);
  const ents = {};
  for (const b of batches) {
    const e = ents[b.entity] ??= { entidade: b.entity, label: M.ENTITIES[b.entity]?.label || b.entity, lotes_importados: 0, lotes_simulados: 0, linhas: 0, importadas: 0, recusadas: 0, duplicadas: 0, soma_cents: 0, colunas_sem_par: {} };
    if (b.status === 'importado') e.lotes_importados += 1; else e.lotes_simulados += 1;
    const s = b.summary_json ? JSON.parse(b.summary_json) : {};
    e.linhas += b.rows_total; e.recusadas += s.recusada || 0; e.duplicadas += s.duplicada || 0;
    if (b.status === 'importado') { e.importadas += s.importaria || 0; e.soma_cents += s.soma_cents || 0; }
    for (const c of s.relatorio?.colunas_sem_par || []) e.colunas_sem_par[c.coluna] = (e.colunas_sem_par[c.coluna] || 0) + c.preenchidas;
  }
  const rec = hasColumn('fin_entries', 'received_cents') ? ' - COALESCE(received_cents, 0)' : '';
  const ondeAbertos = "company_id = ? AND audience = 'cliente' AND status = 'aberto' AND migr_batch_id IN (SELECT id FROM migr_batches WHERE company_id = ? AND status = 'importado')";
  const abertos = db.prepare(`SELECT doc, MAX(name) AS nome, COUNT(*) AS titulos, SUM(amount_cents${rec}) AS soma_cents, MIN(due_date) AS vencimento_mais_antigo FROM fin_entries
    WHERE ${ondeAbertos} GROUP BY doc ORDER BY soma_cents DESC LIMIT 500`).all(cid, cid);
  // 209: o TOTAL é o de todos os clientes — antes era a soma só dos 500 listados, e com mais de 500 devedores a tela
  // mostrava um total menor que o contas a receber (a conferência com o relatório do sistema antigo "não fechava").
  const abertosTotal = db.prepare(`SELECT COALESCE(SUM(amount_cents${rec}), 0) AS s, COUNT(DISTINCT COALESCE(doc, '')) AS clientes, COUNT(*) AS titulos FROM fin_entries WHERE ${ondeAbertos}`).get(cid, cid);
  const pagar = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS s FROM fin_entries WHERE company_id = ? AND audience = 'fornecedor' AND status = 'aberto' AND migr_batch_id IN (SELECT id FROM migr_batches WHERE company_id = ? AND status = 'importado')`).get(cid, cid);
  const maxNum = (table) => db.prepare(`SELECT MAX(number) FROM ${table} WHERE company_id = ?`).pluck().get(cid) || 0;
  const maxImp = (table) => db.prepare(`SELECT MAX(number) FROM ${table} WHERE company_id = ? AND migr_batch_id IS NOT NULL`).pluck().get(cid) || null;
  const nc = numberingConfig(cid);
  const legC = db.prepare("SELECT MAX(d.base_number) FROM migr_legacy_docs d JOIN migr_batches b ON b.id = d.migr_batch_id WHERE d.company_id = ? AND d.kind = 'contrato' AND b.status = 'importado'").pluck().get(cid) || null;
  const numeracao = [
    { sequencia: 'Contrato RAC (base/renovação)', ultimo_importado: legC, proximo_sal: nc.mode === 'base' ? nc.next_base : nc.suggested_next ?? null, confere: !legC || (nc.mode === 'base' && nc.next_base > legC), onde: 'Migração › Numeração (último contrato do LOCAVIA)' },
    { sequencia: 'Contrato master (Fleet/CaaS)', ultimo_importado: maxImp('fm_masters'), proximo_sal: maxNum('fm_masters') + 1, confere: true, onde: 'automático: o próximo é o maior nº + 1' },
    { sequencia: 'Ordem de serviço', ultimo_importado: maxImp('fleet_work_orders'), proximo_sal: maxNum('fleet_work_orders') + 1, confere: true, onde: 'automático: o próximo é o maior nº + 1' },
    { sequencia: 'Sinistro', ultimo_importado: maxImp('fleet_claims'), proximo_sal: maxNum('fleet_claims') + 1, confere: true, onde: 'automático: o próximo é o maior nº + 1' },
  ];
  const pend = Object.keys(M.ENTITIES).filter((k) => !ents[k]).map((k) => ({ entidade: k, label: M.ENTITIES[k].label }));
  return {
    nota: 'Compare cada número com o relatório do LOCAVIA antes do corte. Colunas sem par não se perdem (ficam nos Dados de origem de cada registro). Faturas por CNPJ: aba Numeração.',
    por_entidade: Object.values(ents).map((e) => ({ ...e, colunas_sem_par: Object.entries(e.colunas_sem_par).map(([coluna, n]) => ({ coluna, preenchidas: n })) })),
    entidades_sem_lote: pend,
    abertos_por_cliente: abertos, abertos_total_cents: abertosTotal.s, abertos_clientes: abertosTotal.clientes, abertos_titulos: abertosTotal.titulos, abertos_listados: abertos.length, a_pagar_aberto: { titulos: pagar.n, soma_cents: pagar.s },
    numeracao,
    ordem: 'Ordem recomendada (LOCAVIA): clientes → condutores/endereços/contatos/crédito → veículos → tarifas (RAC, acordo, CaaS) e taxas → contratos master → itens do master → serviços adicionais do item → contratinhos → contratos RAC abertos → faturas em aberto → contas a receber/pagar → alienações → parcelas de alienação → OS → itens de OS → sinistros → desmobilizações → NF de entrada → multas → histórico (contratos/faturas/recibos) → anexos.',
  };
}

// ---------------------------------------------------------------------------- anexos (ZIP ou arquivos soltos)
const ATT_DIR = path.join(DATA_DIR, 'migracao-anexos');
const MAX_ATT = 25 * 1024 * 1024;
const MAX_PKG = 200 * 1024 * 1024;
const EXT_MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', txt: 'text/plain', csv: 'text/csv', xml: 'application/xml',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
/** Lê um ZIP (sem dependência): devolve [{ name, buf }] dos arquivos (pastas e __MACOSX ignorados). */
export function readZipFiles(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw Object.assign(new Error('Pacote ZIP vazio ou inválido'), { status: 400, code: 'ZIP_INVALIDO' });
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw Object.assign(new Error('Pacote ZIP inválido'), { status: 400, code: 'ZIP_INVALIDO' });
  const count = buf.readUInt16LE(eocd + 10); let p = buf.readUInt32LE(eocd + 16); const out = [];
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw Object.assign(new Error('Pacote ZIP corrompido'), { status: 400, code: 'ZIP_INVALIDO' });
    const method = buf.readUInt16LE(p + 10); const csize = buf.readUInt32LE(p + 20); const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28); const elen = buf.readUInt16LE(p + 30); const clen = buf.readUInt16LE(p + 32); const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    p += 46 + nlen + elen + clen;
    if (name.endsWith('/') || name.startsWith('__MACOSX/') || /(^|\/)\./.test(name)) continue;
    if (usize > MAX_ATT) { out.push({ name, error: 'arquivo maior que 25 MB' }); continue; }
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + csize);
    try { out.push({ name, buf: method === 0 ? Buffer.from(data) : method === 8 ? zlib.inflateRawSync(data, { maxOutputLength: MAX_ATT }) : null, error: method === 0 || method === 8 ? null : 'compactação não suportada' }); } catch { out.push({ name, error: 'não deu para descompactar' }); }
  }
  return out;
}
/** Chave do arquivo: "CHAVE__nome.ext" ou "CHAVE/nome.ext" (pasta). */
export const keyOfFile = (name) => { const parts = String(name).split('/').filter(Boolean); if (parts.length > 1) return parts[parts.length - 2].trim(); const m = /^(.+?)__/.exec(parts[0] || ''); return m ? m[1].trim() : null; };
/**
 * 177: chaves possíveis do arquivo, da mais exata para a mais tolerante. O número de contrato da SAL/LOCAVIA tem barra
 * ("9001/1"), que não cabe em nome de arquivo: dentro do ZIP "9001/1__contrato.pdf" vira a pasta "9001" (chave errada) e
 * quem exporta costuma trocar a barra por hífen ("9001-1__contrato.pdf"). Antes esses anexos ficavam "sem registro".
 * Ordem: caminho inteiro até o "__" ("9001/1") → chave de sempre → a mesma chave com "-" ou "_" no lugar da barra.
 */
export function keysOfFile(name) {
  const parts = String(name).split('/').filter(Boolean);
  const out = [];
  const m = /^(.+?)__/.exec(parts[parts.length - 1] || '');
  if (m && parts.length > 1) out.push([...parts.slice(0, -1), m[1]].map((x) => x.trim()).join('/'), `${parts[parts.length - 2].trim()}/${m[1].trim()}`);
  const key = keyOfFile(name);
  if (key) { out.push(key); if (/^[^/]+[-_][^/]+$/.test(key)) out.push(key.replace(/[-_](?=[^-_]*$)/, '/')); }
  if (m && m[1].trim() !== key) { out.push(m[1].trim()); if (/[-_]/.test(m[1])) out.push(m[1].trim().replace(/[-_](?=[^-_]*$)/, '/')); }
  return [...new Set(out.filter(Boolean))];
}
function planAttachments(cid, entity, files) {
  const findRaw = db.prepare(`SELECT r.target_table, r.target_id FROM migr_raw r JOIN migr_batches b ON b.id = r.batch_id WHERE r.company_id = ? AND r.entity = ? AND r.source_key = ? AND b.status = 'importado' ORDER BY r.id DESC LIMIT 1`);
  return files.map((f) => {
    const base = path.basename(f.name);
    if (f.error) return { arquivo: f.name, situacao: 'recusado', motivo: f.error };
    const keys = keysOfFile(f.name);
    if (!keys.length) return { arquivo: f.name, situacao: 'recusado', motivo: 'nome sem chave: use "CHAVE__arquivo.pdf" ou a pasta "CHAVE/arquivo.pdf"' };
    const key = keys.find((k) => findRaw.get(cid, entity, k)) || keyOfFile(f.name) || keys[0];
    const raw = db.prepare(`SELECT r.target_table, r.target_id FROM migr_raw r JOIN migr_batches b ON b.id = r.batch_id WHERE r.company_id = ? AND r.entity = ? AND r.source_key = ? AND b.status = 'importado' ORDER BY r.id DESC LIMIT 1`).get(cid, entity, key);
    if (!raw) return { arquivo: f.name, chave: key, situacao: 'sem_registro', motivo: `nenhum registro importado de "${M.ENTITIES[entity]?.label || entity}" com a chave "${key}"` };
    const sha = crypto.createHash('sha256').update(f.buf).digest('hex');
    if (db.prepare('SELECT 1 FROM migr_attachments WHERE company_id = ? AND entity = ? AND source_key = ? AND sha256 = ?').get(cid, entity, key, sha)) return { arquivo: f.name, chave: key, situacao: 'duplicado', motivo: 'o mesmo arquivo já está ligado a este registro' };
    const ext = base.split('.').pop().toLowerCase();
    return { arquivo: f.name, nome: base, chave: key, situacao: 'ligaria', tabela: raw.target_table, registro: raw.target_id, tamanho: f.buf.length, mime: sniffMime(f.buf) || EXT_MIME[ext] || 'application/octet-stream', sha256: sha, buf: f.buf };
  });
}
function filesOfRequest(req) {
  const files = [];
  for (const f of req.files || []) {
    if (/\.zip$/i.test(f.originalname) || (f.buffer[0] === 0x50 && f.buffer[1] === 0x4b && !/\.(xlsx|docx)$/i.test(f.originalname))) files.push(...readZipFiles(f.buffer).map((x) => ({ ...x, pkg: f.originalname })));
    else files.push({ name: f.originalname, buf: f.buffer, pkg: null });
  }
  if (!files.length) throw Object.assign(new Error('Envie o pacote ZIP ou os arquivos'), { status: 400, code: 'SEM_ARQUIVO' });
  return files;
}
export function attachments(cid, actor, { entity, files, commit = false, confirmacao = '' }) {
  const u = migImporter(actor, cid);
  if (!M.ENTITIES[entity]) throw Object.assign(new Error('Escolha a entidade dos anexos (clientes, veículos, contratos…)'), { status: 400, code: 'ENTIDADE_INVALIDA' });
  const plan = planAttachments(cid, entity, files);
  const resumo = { arquivos: plan.length, ligaria: plan.filter((p) => p.situacao === 'ligaria').length, sem_registro: plan.filter((p) => p.situacao === 'sem_registro').length, duplicado: plan.filter((p) => p.situacao === 'duplicado').length, recusado: plan.filter((p) => p.situacao === 'recusado').length };
  if (!commit) return { simulacao: true, resumo, itens: plan.map(({ buf, ...x }) => x) };
  if (String(confirmacao).trim().toUpperCase() !== 'IMPORTAR') throw Object.assign(new Error('Para gravar os anexos, digite IMPORTAR na confirmação'), { status: 400, code: 'CONFIRMACAO' });
  fs.mkdirSync(ATT_DIR, { recursive: true });
  const saved = [];
  db.transaction(() => {
    for (const p of plan.filter((x) => x.situacao === 'ligaria')) {
      const name = `${crypto.randomBytes(12).toString('hex')}.bin`;
      fs.writeFileSync(path.join(ATT_DIR, name), encrypt(p.buf, `migracao-anexo:${name}`));
      const id = Number(db.prepare(`INSERT INTO migr_attachments (company_id, entity, source_key, target_table, target_id, file, file_name, mime, size, sha256, package_name, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(cid, entity, p.chave, p.tabela, p.registro, name, p.nome.slice(0, 160), p.mime, p.tamanho, p.sha256, (files.find((f) => f.name === p.arquivo)?.pkg || '').slice(0, 160) || null, u.id, Math.floor(Date.now() / 1000)).lastInsertRowid);
      saved.push(id);
    }
    audit(cid, { type: 'user', id: u.id }, 'migracao.anexos_importados', 'migr_attachments', saved.join(',').slice(0, 200), { entidade: entity, ...resumo });
  })();
  return { simulacao: false, resumo: { ...resumo, gravados: saved.length }, itens: plan.map(({ buf, ...x }) => x) };
}
export function readAttachment(cid, actor, id) {
  human(actor); // 227 (P-210d): só pessoa, conferido ANTES de procurar o anexo (canSeeTarget já conferia, mas depois)
  const a = db.prepare('SELECT * FROM migr_attachments WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!a || !canSeeTarget(cid, actor, a.target_table, a.target_id)) throw Object.assign(new Error('Anexo não encontrado'), { status: 404, code: 'NAO_ENCONTRADO' });
  const full = path.join(ATT_DIR, path.basename(a.file));
  if (!fs.existsSync(full)) throw Object.assign(new Error('Arquivo não encontrado'), { status: 404, code: 'NAO_ENCONTRADO' });
  audit(cid, { type: 'user', id: actor.user.id }, 'migracao.anexo_baixado', 'migr_attachment', a.id, null);
  return { buffer: decrypt(fs.readFileSync(full), `migracao-anexo:${a.file}`), name: a.file_name, mime: a.mime };
}

// 180 — LGPD: anonimizar o cliente apaga também a CÓPIA DE ORIGEM dele (linha do LOCAVIA em migr_raw, com nome/CPF/RG/endereço)
// e os anexos importados ligados ao cadastro, aos condutores, endereços, contatos e análises de crédito dele. A linha de
// origem fica (lote, chave e registro), sem os dados. Vai na frente dos outros ganchos, que apagam endereços e contatos.
anonymizeHooks.unshift((companyId, customerId) => {
  const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
  if (!has('migr_raw')) return;
  const alvos = [['customers', [customerId]]];
  for (const t of ['crm_condutores', 'crm_addresses', 'crm_contacts', 'crm_credit_analyses', 'customer_drivers']) {
    if (has(t) && hasColumn(t, 'customer_id')) alvos.push([t, db.prepare(`SELECT id FROM ${t} WHERE customer_id = ?${hasColumn(t, 'company_id') ? ' AND company_id = ?' : ''}`).pluck().all(...(hasColumn(t, 'company_id') ? [customerId, companyId] : [customerId]))]);
  }
  for (const [t, ids] of alvos) for (const id of ids) {
    db.prepare("UPDATE migr_raw SET data_json = '{}', unmapped_json = '[]' WHERE company_id = ? AND target_table = ? AND target_id = ?").run(companyId, t, id);
    if (!has('migr_attachments')) continue;
    for (const a of db.prepare('SELECT id, file FROM migr_attachments WHERE company_id = ? AND target_table = ? AND target_id = ?').all(companyId, t, id)) {
      try { fs.unlinkSync(path.join(ATT_DIR, path.basename(a.file))); } catch { /* já não existe */ }
      db.prepare('DELETE FROM migr_attachments WHERE id = ?').run(a.id);
    }
  }
});

// ---------------------------------------------------------------------------- rotas (acrescentadas em /api/migracao)
M.routeHooks.push((r, { auth, wrap, actor, cid }) => {
  const up = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PKG, files: 50 } });
  const upMany = (req, res, next) => up.array('files', 50)(req, res, (err) => (err ? res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Arquivo grande demais (até 200 MB por pacote)' : 'Falha no envio', code: 'UPLOAD' }) : next()));
  r.get('/conferencia-locavia', auth, wrap((req) => locaviaConference(cid(req), actor(req))));
  r.get('/lotes/:id/conferencia', auth, wrap((req) => batchConference(cid(req), actor(req), req.params.id)));
  r.get('/origem', auth, wrap((req) => originOf(cid(req), actor(req), String(req.query.tabela || ''), Number(req.query.id))));
  r.get('/origem/busca', auth, wrap((req) => ({ list: searchOrigin(cid(req), actor(req), { q: String(req.query.q || ''), entidade: String(req.query.entidade || ''), limit: req.query.limite }) })));
  r.post('/anexos/simular', auth, upMany, wrap((req) => attachments(cid(req), actor(req), { entity: String(req.body?.entity || ''), files: filesOfRequest(req) })));
  r.post('/anexos/importar', auth, upMany, wrap((req) => attachments(cid(req), actor(req), { entity: String(req.body?.entity || ''), files: filesOfRequest(req), commit: true, confirmacao: req.body?.confirmacao })));
  r.get('/anexos/:id', auth, async (req, res) => {
    try {
      const f = readAttachment(cid(req), actor(req), req.params.id);
      res.setHeader('Content-Type', f.mime || 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(f.name)}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(f.buffer);
    } catch (err) { res.status(err.status || 400).json({ error: err.message, code: err.code || null }); }
  });
});
