// ---------------------------------------------------------------------------
// Licitações e contratos públicos: licitações (do edital ao resultado), contratos com
// órgãos (vigência, reajuste, garantia, aditivos, notas fiscais e pagamentos) e as
// certidões da empresa (validade). Pendências reúne o que vence. Documentação: docs/LICITACOES.md
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from '../db.js';
import { comTeto, levarTeto, comLista, tetoDe } from '../core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { migration, hasColumn } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { isoDate } from '../core/validate.js';
import { encrypt, decrypt, sniffMime } from '../crm/documents.js';
import * as tender from './tender.js';
import { carteiraDe, sqlCarteira, veCliente } from '../crm/carteira-197.js'; // 197: restrição por carteira (leitura)
import { requirePerm, PermissionError } from '../core/permissions.js';
import { pessoaCom229 } from '../core/autor-229.js'; // 229 (P-228a)

/** 225 (P-210d): leitura que recebe o autor confere por dentro: só pessoa, com a permissão. */
function leitor225(actor, perm) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('As licitações são só para funcionário com permissão (o Lion e as automações não leem).');
  requirePerm(actor, perm);
}

migration('034_licitacoes', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS gov_bids (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    organ TEXT NOT NULL, modality TEXT, number TEXT, process TEXT,
    object TEXT, platform TEXT, link TEXT,
    session_at TEXT,                -- AAAA-MM-DDTHH:MM (horário de Cuiabá)
    proposal_due TEXT, impugnation_due TEXT,
    estimated_cents INTEGER, our_cents INTEGER, winner_cents INTEGER, winner_name TEXT,
    vehicles INTEGER,
    status TEXT NOT NULL DEFAULT 'prospeccao',
    owner_id INTEGER, notes TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_bids ON gov_bids(company_id, status, session_at);
  CREATE TABLE IF NOT EXISTS gov_contracts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    bid_id INTEGER,
    organ TEXT NOT NULL, number TEXT, commitment TEXT, object TEXT,
    start_date TEXT, end_date TEXT,
    total_cents INTEGER, monthly_cents INTEGER, vehicles INTEGER,
    base_date TEXT,                 -- data-base do reajuste anual
    guarantee_due TEXT,             -- vencimento da garantia contratual
    inspector_name TEXT, inspector_contact TEXT,
    payment_days INTEGER,           -- prazo de pagamento do órgão (dias após a nota)
    status TEXT NOT NULL DEFAULT 'vigente',
    notes TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_gov_contracts ON gov_contracts(company_id, status, end_date);
  CREATE TABLE IF NOT EXISTS gov_contract_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contract_id INTEGER NOT NULL REFERENCES gov_contracts(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,             -- aditivo_prazo | aditivo_valor | reajuste | apostilamento | ocorrencia
    date TEXT NOT NULL, new_end_date TEXT, value_cents INTEGER, description TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS gov_invoices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contract_id INTEGER NOT NULL REFERENCES gov_contracts(id) ON DELETE CASCADE,
    period TEXT NOT NULL,           -- competência AAAA-MM
    number TEXT, amount_cents INTEGER NOT NULL,
    issued_at TEXT, paid_at TEXT, paid_cents INTEGER, notes TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_gov_invoices ON gov_invoices(contract_id, period);
  CREATE TABLE IF NOT EXISTS gov_certificates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    kind TEXT NOT NULL, name TEXT, issuer TEXT, number TEXT,
    issued_at TEXT, valid_until TEXT,
    file TEXT, file_name TEXT, file_mime TEXT,
    notes TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );`);
});

// SAL TENDER (095): prazos de esclarecimento/recurso, CNPJ que participa, duração em meses (composição de preço),
// origem PNCP; checklist de habilitação, composição de preço, empenhos, medições mensais e atestados (contract_id
// nas certidões do tipo "atestado"). Só acrescenta colunas/tabelas. Regras em src/licitacoes/tender.js.
migration('095_tender', (d) => {
  const add = (t, c, def) => { if (!hasColumn(t, c)) d.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`); };
  add('gov_bids', 'clarification_due', 'TEXT'); add('gov_bids', 'result_at', 'TEXT'); add('gov_bids', 'appeal_due', 'TEXT');
  add('gov_bids', 'counter_appeal_due', 'TEXT'); add('gov_bids', 'entity_id', 'INTEGER'); add('gov_bids', 'months', 'INTEGER');
  add('gov_bids', 'pncp_id', 'TEXT');
  add('gov_certificates', 'entity_id', 'INTEGER'); add('gov_certificates', 'contract_id', 'INTEGER');
  add('gov_invoices', 'commitment_id', 'INTEGER'); add('gov_invoices', 'measurement_id', 'INTEGER');
  d.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_gov_bids_pncp ON gov_bids(company_id, pncp_id) WHERE pncp_id IS NOT NULL;
  CREATE TABLE IF NOT EXISTS gov_bid_requirements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bid_id INTEGER NOT NULL REFERENCES gov_bids(id) ON DELETE CASCADE,
    section TEXT NOT NULL DEFAULT 'outra',  -- juridica | fiscal | economica | tecnica | proposta | outra
    description TEXT NOT NULL, edital_ref TEXT,
    source_type TEXT,                       -- certidao | documento_empresa | NULL (sem vínculo: declaração, proposta…)
    source_id INTEGER,
    status TEXT NOT NULL DEFAULT 'pendente', -- pendente | ok | nao_aplica
    notes TEXT, sort INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_gov_bid_req ON gov_bid_requirements(bid_id, sort);
  CREATE TABLE IF NOT EXISTS gov_bid_costs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bid_id INTEGER NOT NULL REFERENCES gov_bids(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,                     -- veiculo_mes | veiculo_unico | contrato_mes | tributo_pct | margem_pct
    description TEXT NOT NULL,
    value_cents INTEGER, pct_bp INTEGER,    -- valor (centavos) ou percentual em centésimos de ponto (1,5% = 150)
    sort INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_gov_bid_costs ON gov_bid_costs(bid_id, sort);
  CREATE TABLE IF NOT EXISTS gov_commitments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contract_id INTEGER NOT NULL REFERENCES gov_contracts(id) ON DELETE CASCADE,
    number TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'estimativo', -- ordinario | estimativo | global
    issued_at TEXT, fiscal_year INTEGER,
    amount_cents INTEGER NOT NULL, cancelled_cents INTEGER NOT NULL DEFAULT 0,
    notes TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_gov_commitments ON gov_commitments(contract_id);
  CREATE TABLE IF NOT EXISTS gov_measurements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contract_id INTEGER NOT NULL REFERENCES gov_contracts(id) ON DELETE CASCADE,
    period TEXT NOT NULL,                   -- competência AAAA-MM
    vehicles INTEGER, vehicle_days INTEGER, days_in_period INTEGER,
    gross_cents INTEGER NOT NULL, glosa_cents INTEGER NOT NULL DEFAULT 0, glosa_reason TEXT,
    status TEXT NOT NULL DEFAULT 'rascunho', -- rascunho | enviada | atestada | faturada | cancelada
    sent_at TEXT, attested_at TEXT, attested_by TEXT,
    invoice_id INTEGER, notes TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_gov_measurements ON gov_measurements(contract_id, period) WHERE status <> 'cancelada';`);
});

// 143: o órgão da licitação e do contrato público pode ser um cliente PJ do CRM (customers.id). Só acrescenta a
// referência: o texto livre "organ" continua obrigatório e é o que aparece quando não há cliente ligado.
migration('143_licitacao_orgao_cliente', (d) => {
  for (const t of ['gov_bids', 'gov_contracts']) if (!hasColumn(t, 'customer_id')) d.exec(`ALTER TABLE ${t} ADD COLUMN customer_id INTEGER`);
  d.exec(`CREATE INDEX IF NOT EXISTS idx_gov_bids_customer ON gov_bids(company_id, customer_id) WHERE customer_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_gov_contracts_customer ON gov_contracts(company_id, customer_id) WHERE customer_id IS NOT NULL;`);
});

export const BID_STATUS = {
  prospeccao: 'Prospecção', analise: 'Analisando o edital', proposta: 'Proposta enviada', disputa: 'Em disputa (sessão)',
  habilitacao: 'Habilitação / documentos', recurso: 'Recurso', ganha: 'Ganha', perdida: 'Perdida', desistida: 'Não participamos / desistimos', cancelada: 'Cancelada / deserta / fracassada',
};
const BID_OPEN = ['prospeccao', 'analise', 'proposta', 'disputa', 'habilitacao', 'recurso'];
export const MODALITIES = ['Pregão eletrônico', 'Pregão presencial', 'Dispensa eletrônica', 'Dispensa', 'Concorrência', 'Adesão a ata (carona)', 'Credenciamento', 'Inexigibilidade', 'Outra'];
export const CONTRACT_STATUS = { vigente: 'Vigente', suspenso: 'Suspenso', encerrado: 'Encerrado', rescindido: 'Rescindido' };
export const EVENT_KINDS = { aditivo_prazo: 'Aditivo de prazo (prorrogação)', aditivo_valor: 'Aditivo de valor / quantidade', reajuste: 'Reajuste', apostilamento: 'Apostilamento', ocorrencia: 'Ocorrência / notificação' };
export const CERT_KINDS = {
  federal: 'CND Federal (Receita/PGFN)', estadual: 'CND Estadual (SEFAZ)', municipal: 'CND Municipal', fgts: 'Certificado de regularidade do FGTS (CRF)',
  trabalhista: 'CNDT (Débitos trabalhistas)', falencia: 'Certidão de falência e recuperação judicial', balanco: 'Balanço patrimonial', sicaf: 'SICAF',
  cadastro: 'Certificado de registro cadastral (CRC)', atestado: 'Atestado de capacidade técnica', outra: 'Outra',
};
/** Antecedência dos alertas (dias). */
export const WARN = { session: 7, cert: 15, contract_end: 90, base_date: 60, guarantee: 30, invoice_late: 0 };
export const DEFAULT_PAYMENT_DAYS = 30;

const DIR = path.join(DATA_DIR, 'licitacoes');
const now = () => Math.floor(Date.now() / 1000);
export const today = (t = now()) => new Date((t - 4 * 3600) * 1000).toISOString().slice(0, 10);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const longTxt = (v, max = 4000) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
const addDays = (iso, n) => new Date(Date.parse(`${iso.slice(0, 10)}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const addYears = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + n); return d.toISOString().slice(0, 10); };
const daysBetween = (a, b) => Math.round((Date.parse(`${b.slice(0, 10)}T12:00:00Z`) - Date.parse(`${a.slice(0, 10)}T12:00:00Z`)) / 86400000);
const br = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');
const cents = (v, label = 'Valor') => {
  if (v === '' || v == null) return null;
  const s = String(v).replace(/[R$\s]/g, '');
  const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
  if (!Number.isFinite(n) || n < 0) throw fail('VALOR_INVALIDO', `${label} inválido`);
  return Math.round(n * 100);
};
const int = (v, label) => { if (v === '' || v == null) return null; const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 100000) throw fail('NUMERO_INVALIDO', `${label} inválido`); return n; };
const date = (v, label) => { if (v === '' || v == null) return null; const d = isoDate(v); if (!d) throw fail('DATA_INVALIDA', `${label}: data inválida`); return d; };
const dateTime = (v, label) => {
  if (v === '' || v == null) return null;
  const m = /^(\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4})(?:[T\s](\d{1,2}):(\d{2}))?$/.exec(String(v).trim());
  const d = m && isoDate(m[1]);
  if (!d) throw fail('DATA_INVALIDA', `${label}: data inválida`);
  return m[2] ? `${d}T${m[2].padStart(2, '0')}:${m[3]}` : d;
};
const pick = (o, keys) => keys.filter((k) => o[k] !== undefined);
const by = (actor) => actor?.user?.id || null;

// ---------------------------------------------------------------- órgão = cliente PJ do CRM (143)
const temClientes = () => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'customers'").get();
const idOuNulo = (v) => (v === '' || v == null || v === 0 || v === '0' ? null : (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : (() => { throw fail('CLIENTE_INVALIDO', 'Cliente do CRM inválido'); })()));
/** Confere que o cliente é desta empresa, é PJ (CNPJ) e não foi anonimizado. Devolve { id, name, trade_name, doc }. */
function clienteOrgao(companyId, customerId) {
  const c = temClientes() ? db.prepare('SELECT id, name, trade_name, doc, type, anonymized_at FROM customers WHERE id = ? AND company_id = ?').get(customerId, companyId) : null;
  if (!c) throw fail('CLIENTE_NAO_ENCONTRADO', 'Cliente do CRM não encontrado nesta empresa', 404);
  if (c.anonymized_at) throw fail('CLIENTE_ANONIMIZADO', 'Este cadastro foi anonimizado (LGPD) e não pode ser ligado');
  if (c.type !== 'pj') throw fail('CLIENTE_NAO_PJ', 'O órgão precisa ser um cliente pessoa jurídica (com CNPJ) no CRM');
  return { id: c.id, name: c.name, trade_name: c.trade_name || null, doc: c.doc || null };
}
/** Cliente ligado (para mostrar). Se o cadastro sumiu ou foi anonimizado, fica só o texto livre. */
function clienteLigado(companyId, customerId) {
  if (!customerId || !temClientes()) return null;
  const c = db.prepare('SELECT id, name, trade_name, doc, anonymized_at FROM customers WHERE id = ? AND company_id = ?').get(customerId, companyId);
  return c && !c.anonymized_at ? { id: c.id, name: c.name, trade_name: c.trade_name || null, doc: c.doc || null } : null;
}
/** Aplica a escolha do cliente: valida e, se o texto do órgão vier vazio (ou faltar, ao criar), usa o nome do cadastro.
 *  Ao alterar sem mandar o texto, o órgão escrito antes fica como está. */
function aplicarCliente(companyId, data, criando = false) {
  if (!('customer_id' in data) || data.customer_id == null) return null;
  const c = clienteOrgao(companyId, data.customer_id);
  if ((criando || 'organ' in data) && !data.organ) data.organ = c.name.slice(0, 160);
  return c;
}
/** Licitações e contratos públicos ligados a um cliente PJ do CRM (bloco da ficha do cliente). */
export function byCustomer(companyId, customerId, actor = null) {
  if (actor) leitor225(actor, 'licitacoes.ver'); // 225 (P-210d): confere por dentro (a rota já exigia)
  const id = Number(customerId);
  if (!veCliente(companyId, actor, id)) return { bids: [], contracts: [] }; // 197: bloco da ficha de cliente de outra carteira
  const bids = db.prepare('SELECT id, organ, modality, number, status, session_at FROM gov_bids WHERE company_id = ? AND customer_id = ? ORDER BY id DESC LIMIT 50').all(companyId, id)
    .map((x) => ({ ...x, status_label: BID_STATUS[x.status] || x.status }));
  const contracts = db.prepare('SELECT id, organ, number, status, start_date, end_date, monthly_cents FROM gov_contracts WHERE company_id = ? AND customer_id = ? ORDER BY id DESC LIMIT 50').all(companyId, id)
    .map((c) => ({ ...c, status_label: CONTRACT_STATUS[c.status] || c.status }));
  return { bids, contracts };
}
/** Busca de órgãos no cadastro central: só clientes PJ ativos da empresa (nome, fantasia ou CNPJ). */
export function searchOrgaos(companyId, q = '', actor = null) {
  if (actor) leitor225(actor, 'licitacoes.editar'); // 225 (P-210d): confere por dentro (a rota já exigia) — devolve nome e CNPJ de clientes
  if (!temClientes()) return [];
  const termo = String(q || '').trim();
  if (termo.length < 2) return [];
  const like = `%${termo.toUpperCase()}%`;
  const dig = termo.replace(/\D/g, '');
  return db.prepare(`SELECT id, name, trade_name, doc, city, state FROM customers WHERE company_id = ? AND type = 'pj' AND anonymized_at IS NULL
      AND (upper(name) LIKE ? OR upper(COALESCE(trade_name, '')) LIKE ? OR (? <> '' AND COALESCE(doc, '') LIKE ?))${sqlCarteira(carteiraDe(companyId, actor))}
    ORDER BY name COLLATE NOCASE LIMIT 10`).all(companyId, like, like, dig, `%${dig}%`);
}

/** Monta o UPDATE/INSERT a partir das regras de cada campo. */
function clean(b, rules) {
  const out = {};
  for (const [k, fn] of Object.entries(rules)) if (b[k] !== undefined) out[k] = fn(b[k]);
  return out;
}
function insert(table, base, data) {
  const cols = [...Object.keys(base), ...Object.keys(data)];
  const vals = [...Object.values(base), ...Object.values(data)];
  return Number(db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...vals).lastInsertRowid);
}
function update(table, id, data, stamp = true) {
  const keys = Object.keys(data);
  if (!keys.length) return;
  db.prepare(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')}${stamp ? ', updated_at = ?' : ''} WHERE id = ?`).run(...Object.values(data), ...(stamp ? [now()] : []), id);
}

// ---------------------------------------------------------------- licitações

const BID_RULES = {
  organ: (v) => txt(v, 160), modality: (v) => txt(v, 60), number: (v) => txt(v, 60), process: (v) => txt(v, 60), object: (v) => longTxt(v, 2000),
  platform: (v) => txt(v, 80), link: (v) => { const s = txt(v, 500); if (s && !/^https?:\/\//i.test(s)) throw fail('LINK_INVALIDO', 'O link deve começar com http:// ou https://'); return s; },
  session_at: (v) => dateTime(v, 'Data da sessão'), proposal_due: (v) => dateTime(v, 'Prazo da proposta'), impugnation_due: (v) => date(v, 'Prazo de impugnação'),
  clarification_due: (v) => date(v, 'Prazo de esclarecimento'), result_at: (v) => date(v, 'Data do resultado/ata'), appeal_due: (v) => date(v, 'Prazo do recurso'),
  counter_appeal_due: (v) => date(v, 'Prazo das contrarrazões'), months: (v) => int(v, 'Duração (meses)'), entity_id: (v) => (v === '' || v == null ? null : Number(v) || null),
  estimated: (v) => cents(v, 'Valor estimado'), our: (v) => cents(v, 'Nosso valor'), winner: (v) => cents(v, 'Valor vencedor'), winner_name: (v) => txt(v, 160),
  vehicles: (v) => int(v, 'Quantidade de veículos'), owner_id: (v) => Number(v) || null, notes: (v) => longTxt(v),
  customer_id: idOuNulo, // 143: órgão = cliente PJ do CRM (opcional; o texto livre continua)
  status: (v) => { if (!BID_STATUS[v]) throw fail('STATUS_INVALIDO', 'Situação inválida'); return v; },
};
const centsCols = (o) => {
  for (const [a, b] of [['estimated', 'estimated_cents'], ['our', 'our_cents'], ['winner', 'winner_cents']]) if (a in o) { o[b] = o[a]; delete o[a]; }
  return o;
};

function bidAlerts(x, day = today()) {
  if (!BID_OPEN.includes(x.status)) return [];
  const out = [];
  for (const [k, label] of [['impugnation_due', 'Prazo de impugnação'], ['clarification_due', 'Prazo de esclarecimento'], ['proposal_due', 'Prazo da proposta'], ['session_at', 'Sessão'], ['appeal_due', 'Prazo do recurso'], ['counter_appeal_due', 'Prazo das contrarrazões']]) {
    if (!x[k]) continue;
    const left = daysBetween(day, x[k]);
    if (left < 0 && k !== 'session_at') continue;
    if (left < 0 && (k === 'appeal_due' || k === 'counter_appeal_due')) continue;
    if (left < 0 && ['proposta', 'analise', 'prospeccao'].includes(x.status)) out.push({ kind: k, level: 'vencido', text: `${label} já passou (${br(x[k])}): atualize a situação` });
    else if (left >= 0 && left <= WARN.session) out.push({ kind: k, level: left <= 1 ? 'vencido' : 'proximo', text: `${label} ${left === 0 ? 'hoje' : left === 1 ? 'amanhã' : `em ${left} dias`} (${br(x[k])}${x[k].length > 10 ? ` às ${x[k].slice(11)}` : ''})` });
  }
  return out;
}
const bidRow = (x) => ({ ...x, status_label: BID_STATUS[x.status] || x.status, alerts: bidAlerts(x), customer: clienteLigado(x.company_id, x.customer_id), entity_name: tender.entityName(x.company_id, x.entity_id), owner_name: x.owner_id ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(x.owner_id) : null });

export function listBids(companyId, { q = '', status = '' } = {}) {
  const like = `%${String(q).trim().toUpperCase()}%`;
  return ((brutas) => levarTeto(brutas, brutas.map(bidRow)))(comTeto(`SELECT * FROM gov_bids WHERE company_id = ?
      AND (? = '' OR (? = 'abertas' AND status IN (${BID_OPEN.map(() => '?').join(',')})) OR status = ?)
      AND (? = '%%' OR upper(organ || ' ' || COALESCE(number,'') || ' ' || COALESCE(process,'') || ' ' || COALESCE(object,'') || ' ' || COALESCE(platform,'')) LIKE ?)
    ORDER BY CASE WHEN status IN (${BID_OPEN.map(() => '?').join(',')}) THEN 0 ELSE 1 END, COALESCE(session_at, '9999') , id DESC`, [companyId, status, status, ...BID_OPEN, status, like, like, ...BID_OPEN], 500));
}
export function getBid(companyId, id) {
  const x = db.prepare('SELECT * FROM gov_bids WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!x) throw fail('NAO_ENCONTRADA', 'Licitação não encontrada', 404);
  const contract = db.prepare('SELECT id, number, status FROM gov_contracts WHERE bid_id = ?').get(x.id) || null;
  return { ...bidRow(x), contract };
}
export function createBid(companyId, actor, b = {}) {
  pessoaCom229(actor, 'licitacoes.editar', 'altera licitações e contratos públicos'); // 229 (P-228a): antes só a rota conferia
  const data = centsCols(clean(b, BID_RULES));
  aplicarCliente(companyId, data, true);
  if (!data.organ) throw fail('ORGAO_OBRIGATORIO', 'Informe o órgão');
  if (data.entity_id) tender.assertEntity(companyId, data.entity_id);
  const t = now();
  const id = insert('gov_bids', { company_id: companyId, created_by: by(actor), created_at: t, updated_at: t }, data);
  audit(companyId, { type: 'user', id: by(actor) }, 'licitacao.criada', 'gov_bid', id, { organ: data.organ, ...(data.customer_id ? { cliente: data.customer_id } : {}) });
  return getBid(companyId, id);
}
export function updateBid(companyId, actor, id, b = {}) {
  pessoaCom229(actor, 'licitacoes.editar', 'altera licitações e contratos públicos'); // 229 (P-228a): antes só a rota conferia
  const cur = getBid(companyId, id);
  const data = centsCols(clean(b, BID_RULES));
  if ('organ' in data && !data.organ && !data.customer_id) throw fail('ORGAO_OBRIGATORIO', 'Informe o órgão');
  aplicarCliente(companyId, data);
  if (data.entity_id) tender.assertEntity(companyId, data.entity_id);
  update('gov_bids', cur.id, data);
  if ('customer_id' in data && (data.customer_id || null) !== (cur.customer_id || null)) audit(companyId, { type: 'user', id: by(actor) }, 'licitacao.orgao_cliente', 'gov_bid', cur.id, { de: cur.customer_id || null, para: data.customer_id || null });
  if (data.status && data.status !== cur.status) audit(companyId, { type: 'user', id: by(actor) }, 'licitacao.situacao', 'gov_bid', cur.id, { de: cur.status, para: data.status });
  return getBid(companyId, cur.id);
}

// ---------------------------------------------------------------- contratos

const CONTRACT_RULES = {
  organ: (v) => txt(v, 160), number: (v) => txt(v, 60), commitment: (v) => txt(v, 120), object: (v) => longTxt(v, 2000),
  start_date: (v) => date(v, 'Início da vigência'), end_date: (v) => date(v, 'Fim da vigência'), base_date: (v) => date(v, 'Data-base do reajuste'), guarantee_due: (v) => date(v, 'Vencimento da garantia'),
  total: (v) => cents(v, 'Valor total'), monthly: (v) => cents(v, 'Valor mensal'), daily: (v) => cents(v, 'Diária contratada por veículo'), vehicles: (v) => int(v, 'Quantidade de veículos'),
  inspector_name: (v) => txt(v, 160), inspector_contact: (v) => txt(v, 160), payment_days: (v) => int(v, 'Prazo de pagamento'), notes: (v) => longTxt(v),
  bid_id: (v) => Number(v) || null,
  customer_id: idOuNulo, // 143: órgão = cliente PJ do CRM (opcional; o texto livre continua)
  status: (v) => { if (!CONTRACT_STATUS[v]) throw fail('STATUS_INVALIDO', 'Situação inválida'); return v; },
};
const contractCents = (o) => { for (const [a, b] of [['total', 'total_cents'], ['monthly', 'monthly_cents'], ['daily', 'daily_cents']]) /* 172 (P-61): diária contratada */ if (a in o) { o[b] = o[a]; delete o[a]; } return o; };

/** Próximo aniversário da data-base (reajuste anual). */
export function nextReadjust(baseDate, day = today()) {
  if (!baseDate) return null;
  let d = addYears(baseDate, 1);
  while (d < day) d = addYears(d, 1);
  return d;
}
function invoiceDue(inv, c) { return inv.issued_at ? addDays(inv.issued_at, c.payment_days ?? DEFAULT_PAYMENT_DAYS) : null; }

function contractAlerts(c, invoices, day = today()) {
  const out = [];
  if (c.status !== 'vigente') return out;
  if (c.end_date) {
    const left = daysBetween(day, c.end_date);
    if (left < 0) out.push({ kind: 'vigencia', level: 'vencido', text: `Vigência terminou em ${br(c.end_date)}: prorrogue (aditivo) ou encerre` });
    else if (left <= WARN.contract_end) out.push({ kind: 'vigencia', level: left <= 30 ? 'vencido' : 'proximo', text: `Vigência termina em ${left} dias (${br(c.end_date)}): veja a prorrogação` });
  }
  const rj = nextReadjust(c.base_date, day);
  if (rj && daysBetween(day, rj) <= WARN.base_date) out.push({ kind: 'reajuste', level: 'proximo', text: `Reajuste anual a partir de ${br(rj)}: peça ao órgão` });
  if (c.guarantee_due) {
    const left = daysBetween(day, c.guarantee_due);
    if (left <= WARN.guarantee) out.push({ kind: 'garantia', level: left < 0 ? 'vencido' : 'proximo', text: `Garantia contratual ${left < 0 ? 'vencida' : `vence em ${left} dias`} (${br(c.guarantee_due)})` });
  }
  const late = invoices.filter((i) => !i.paid_at && i.due && i.due < day);
  if (late.length) out.push({ kind: 'pagamento', level: 'vencido', text: `${late.length} nota(s) com pagamento atrasado (${(late.reduce((s, i) => s + i.amount_cents, 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })})` });
  out.push(...tender.contractExtraAlerts(c, invoices, day));
  return out;
}

function invoicesOf(c) {
  return db.prepare('SELECT * FROM gov_invoices WHERE contract_id = ? ORDER BY period DESC, id DESC').all(c.id).map((i) => {
    const due = invoiceDue(i, c);
    return { ...i, due, late_days: !i.paid_at && due && due < today() ? daysBetween(due, today()) : 0 };
  });
}
function contractRow(c) {
  const inv = invoicesOf(c);
  const open = inv.filter((i) => !i.paid_at);
  return {
    ...c, status_label: CONTRACT_STATUS[c.status] || c.status, next_readjust: nextReadjust(c.base_date), customer: clienteLigado(c.company_id, c.customer_id),
    open_invoices: open.length, open_cents: open.reduce((s, i) => s + i.amount_cents, 0), late_cents: open.filter((i) => i.late_days > 0).reduce((s, i) => s + i.amount_cents, 0),
    billed_cents: inv.reduce((s, i) => s + i.amount_cents, 0),
    alerts: contractAlerts(c, inv),
  };
}
export function listContracts(companyId, { q = '', status = '' } = {}) {
  const like = `%${String(q).trim().toUpperCase()}%`;
  return ((brutas) => levarTeto(brutas, brutas.map(contractRow)))(comTeto(`SELECT * FROM gov_contracts WHERE company_id = ? AND (? = '' OR status = ?)
      AND (? = '%%' OR upper(organ || ' ' || COALESCE(number,'') || ' ' || COALESCE(object,'') || ' ' || COALESCE(commitment,'')) LIKE ?)
    ORDER BY CASE status WHEN 'vigente' THEN 0 ELSE 1 END, COALESCE(end_date, '9999'), id DESC`, [companyId, status, status, like, like], 500));
}
export function getContract(companyId, id) {
  const c = db.prepare('SELECT * FROM gov_contracts WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!c) throw fail('NAO_ENCONTRADO', 'Contrato não encontrado', 404);
  const events = db.prepare('SELECT * FROM gov_contract_events WHERE contract_id = ? ORDER BY date DESC, id DESC').all(c.id).map((e) => ({ ...e, kind_label: EVENT_KINDS[e.kind] || e.kind }));
  const bid = c.bid_id ? db.prepare('SELECT id, organ, number, modality FROM gov_bids WHERE id = ?').get(c.bid_id) : null;
  return { ...contractRow(c), invoices: invoicesOf(c), events, bid, ...tender.contractExtras(c) };
}
export function createContract(companyId, actor, b = {}) {
  pessoaCom229(actor, 'licitacoes.editar', 'altera licitações e contratos públicos'); // 229 (P-228a): antes só a rota conferia
  let data = contractCents(clean(b, CONTRACT_RULES));
  if (data.bid_id) {
    // contrato a partir da licitação ganha: herda órgão, objeto e veículos
    const bid = db.prepare('SELECT * FROM gov_bids WHERE id = ? AND company_id = ?').get(data.bid_id, companyId);
    if (!bid) throw fail('NAO_ENCONTRADA', 'Licitação não encontrada', 404);
    data = { organ: bid.organ, object: bid.object, vehicles: bid.vehicles, total_cents: bid.our_cents, ...(bid.customer_id ? { customer_id: bid.customer_id } : {}), ...Object.fromEntries(Object.entries(data).filter(([, v]) => v != null)) };
    if (bid.status !== 'ganha') db.prepare("UPDATE gov_bids SET status = 'ganha', updated_at = ? WHERE id = ?").run(now(), bid.id);
  }
  aplicarCliente(companyId, data, true);
  if (!data.organ) throw fail('ORGAO_OBRIGATORIO', 'Informe o órgão');
  if (data.start_date && data.end_date && data.end_date < data.start_date) throw fail('DATA_INVALIDA', 'O fim da vigência é antes do início');
  if (data.start_date && !data.base_date && b.base_date === undefined) data.base_date = data.start_date;
  const t = now();
  const id = insert('gov_contracts', { company_id: companyId, created_by: by(actor), created_at: t, updated_at: t }, data);
  audit(companyId, { type: 'user', id: by(actor) }, 'contrato_publico.criado', 'gov_contract', id, { organ: data.organ, number: data.number || null, ...(data.customer_id ? { cliente: data.customer_id } : {}) });
  return getContract(companyId, id);
}
export function updateContract(companyId, actor, id, b = {}) {
  pessoaCom229(actor, 'licitacoes.editar', 'altera licitações e contratos públicos'); // 229 (P-228a): antes só a rota conferia
  const cur = getContract(companyId, id);
  const data = contractCents(clean(b, CONTRACT_RULES));
  if ('organ' in data && !data.organ && !data.customer_id) throw fail('ORGAO_OBRIGATORIO', 'Informe o órgão');
  aplicarCliente(companyId, data);
  const s = data.start_date ?? cur.start_date; const e = data.end_date ?? cur.end_date;
  if (s && e && e < s) throw fail('DATA_INVALIDA', 'O fim da vigência é antes do início');
  update('gov_contracts', cur.id, data);
  if ('customer_id' in data && (data.customer_id || null) !== (cur.customer_id || null)) audit(companyId, { type: 'user', id: by(actor) }, 'contrato_publico.orgao_cliente', 'gov_contract', cur.id, { de: cur.customer_id || null, para: data.customer_id || null });
  return getContract(companyId, cur.id);
}

/** Aditivo, reajuste, apostilamento ou ocorrência. Aditivo de prazo muda o fim da vigência; reajuste muda o valor mensal e a data-base. */
export function addEvent(companyId, actor, contractId, b = {}) {
  pessoaCom229(actor, 'licitacoes.editar', 'altera licitações e contratos públicos'); // 229 (P-228a): antes só a rota conferia
  const c = getContract(companyId, contractId);
  if (!EVENT_KINDS[b.kind]) throw fail('TIPO_INVALIDO', 'Escolha o tipo');
  const d = date(b.date, 'Data') || today();
  const newEnd = date(b.new_end_date, 'Nova vigência');
  if (b.kind === 'aditivo_prazo' && !newEnd) throw fail('DATA_INVALIDA', 'Informe a nova data de fim da vigência');
  const value = cents(b.value, 'Valor');
  db.transaction(() => {
    insert('gov_contract_events', { contract_id: c.id, kind: b.kind, date: d, new_end_date: newEnd, value_cents: value, description: longTxt(b.description, 1000), created_by: by(actor), created_at: now() }, {});
    if (b.kind === 'aditivo_prazo') update('gov_contracts', c.id, { end_date: newEnd, ...(c.status === 'encerrado' ? { status: 'vigente' } : {}) });
    // o próximo reajuste conta 12 meses a partir deste
    if (b.kind === 'reajuste') update('gov_contracts', c.id, { ...(value != null ? { monthly_cents: value } : {}), base_date: d });
    if (b.kind === 'aditivo_valor' && value != null) update('gov_contracts', c.id, { total_cents: value });
  })();
  audit(companyId, { type: 'user', id: by(actor) }, 'contrato_publico.evento', 'gov_contract', c.id, { kind: b.kind });
  return getContract(companyId, c.id);
}

const INVOICE_RULES = {
  period: (v) => { const m = /^(\d{4})-(\d{2})$|^(\d{2})\/(\d{4})$/.exec(String(v || '').trim()); if (!m) throw fail('COMPETENCIA_INVALIDA', 'Competência no formato MM/AAAA'); return m[1] ? `${m[1]}-${m[2]}` : `${m[4]}-${m[3]}`; },
  number: (v) => txt(v, 40), amount: (v) => cents(v, 'Valor da nota'), issued_at: (v) => date(v, 'Emissão'), paid_at: (v) => date(v, 'Pagamento'),
  paid: (v) => cents(v, 'Valor pago'), notes: (v) => longTxt(v, 1000),
  commitment_id: (v) => (v === '' || v == null ? null : Number(v) || null),
};
const invCents = (o) => { if ('amount' in o) { o.amount_cents = o.amount; delete o.amount; } if ('paid' in o) { o.paid_cents = o.paid; delete o.paid; } return o; };
export function addInvoice(companyId, actor, contractId, b = {}) {
  pessoaCom229(actor, 'licitacoes.editar', 'altera licitações e contratos públicos'); // 229 (P-228a): antes só a rota conferia
  const c = getContract(companyId, contractId);
  const data = invCents(clean({ ...b, period: b.period ?? '' }, INVOICE_RULES));
  if (data.amount_cents == null) throw fail('VALOR_INVALIDO', 'Informe o valor da nota');
  if (data.commitment_id) tender.assertCommitment(c.id, data.commitment_id);
  const t = now();
  insert('gov_invoices', { contract_id: c.id, created_by: by(actor), created_at: t, updated_at: t }, data);
  return getContract(companyId, c.id);
}
export function updateInvoice(companyId, actor, invoiceId, b = {}) {
  pessoaCom229(actor, 'licitacoes.editar', 'altera licitações e contratos públicos'); // 229 (P-228a): antes só a rota conferia
  const inv = db.prepare('SELECT i.* FROM gov_invoices i JOIN gov_contracts c ON c.id = i.contract_id WHERE i.id = ? AND c.company_id = ?').get(Number(invoiceId), companyId);
  if (!inv) throw fail('NAO_ENCONTRADA', 'Nota não encontrada', 404);
  const data = invCents(clean(b, INVOICE_RULES));
  if (data.commitment_id) tender.assertCommitment(inv.contract_id, data.commitment_id);
  if (b.paid_now) { data.paid_at = data.paid_at || today(); if (data.paid_cents == null) data.paid_cents = inv.amount_cents; }
  update('gov_invoices', inv.id, data);
  return getContract(companyId, inv.contract_id);
}

// ---------------------------------------------------------------- certidões

const CERT_RULES = {
  kind: (v) => { if (!CERT_KINDS[v]) throw fail('TIPO_INVALIDO', 'Escolha o tipo de certidão'); return v; },
  name: (v) => txt(v, 160), issuer: (v) => txt(v, 120), number: (v) => txt(v, 80), issued_at: (v) => date(v, 'Emissão'), valid_until: (v) => date(v, 'Validade'), notes: (v) => longTxt(v, 1000),
  entity_id: (v) => (v === '' || v == null ? null : Number(v) || null), contract_id: (v) => (v === '' || v == null ? null : Number(v) || null),
};
function certAlert(c, day = today()) {
  if (!c.valid_until) return null;
  const left = daysBetween(day, c.valid_until);
  if (left > WARN.cert) return null;
  return { kind: 'certidao', level: left < 0 ? 'vencido' : 'proximo', text: left < 0 ? `Vencida há ${-left} dia(s)` : left === 0 ? 'Vence hoje' : `Vence em ${left} dia(s)` };
}
// Atestado de capacidade técnica não vence: sem validade, não entra nas pendências.
const certRow = (c) => { const { file, ...rest } = c; return { ...rest, has_file: !!file, kind_label: CERT_KINDS[c.kind] || c.kind, alert: certAlert(c), entity_name: tender.entityName(c.company_id, c.entity_id) }; };
export const listCertificates = (companyId) => db.prepare("SELECT * FROM gov_certificates WHERE company_id = ? ORDER BY COALESCE(valid_until, '9999'), kind").all(companyId).map(certRow);

function saveCertFile(f) {
  if (!f) return {};
  if (f.buffer.length > 10 * 1024 * 1024) throw fail('ARQUIVO_GRANDE', 'O arquivo passa de 10 MB');
  const mime = sniffMime(f.buffer);
  if (!/^(application\/pdf|image\/(jpeg|png|webp))$/.test(mime || '')) throw fail('ARQUIVO_INVALIDO', 'Envie a certidão em PDF ou foto');
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const file = `${crypto.randomBytes(16).toString('hex')}.bin`;
  fs.writeFileSync(path.join(DIR, file), encrypt(f.buffer, `licitacao:${file}`), { mode: 0o600 });
  return { file, file_name: String(f.originalname || 'certidao').replace(/[\\/\r\n"]/g, '_').slice(0, 120), file_mime: mime };
}
export function saveCertificate(companyId, actor, id, b = {}, file = null) {
  pessoaCom229(actor, 'licitacoes.editar', 'altera licitações e contratos públicos'); // 229 (P-228a): antes só a rota conferia
  const cur = id ? db.prepare('SELECT * FROM gov_certificates WHERE id = ? AND company_id = ?').get(Number(id), companyId) : null;
  if (id && !cur) throw fail('NAO_ENCONTRADA', 'Certidão não encontrada', 404);
  const data = { ...clean(b, CERT_RULES), ...saveCertFile(file) };
  if (data.entity_id) tender.assertEntity(companyId, data.entity_id);
  if (data.contract_id && !db.prepare('SELECT 1 FROM gov_contracts WHERE id = ? AND company_id = ?').get(data.contract_id, companyId)) throw fail('NAO_ENCONTRADO', 'Contrato não encontrado', 404);
  if (!cur && !data.kind) throw fail('TIPO_INVALIDO', 'Escolha o tipo de certidão');
  let certId = cur?.id;
  if (cur) {
    if (data.file && cur.file) { try { fs.rmSync(path.join(DIR, path.basename(cur.file)), { force: true }); } catch { /* segue */ } }
    update('gov_certificates', cur.id, data);
  } else {
    const t = now();
    certId = insert('gov_certificates', { company_id: companyId, created_by: by(actor), created_at: t, updated_at: t }, data);
  }
  audit(companyId, { type: 'user', id: by(actor) }, 'licitacao.certidao', 'gov_certificate', certId, { kind: data.kind || cur?.kind, valid_until: data.valid_until ?? cur?.valid_until });
  return certRow(db.prepare('SELECT * FROM gov_certificates WHERE id = ?').get(certId));
}
export function certificateFile(companyId, id) {
  const c = db.prepare('SELECT * FROM gov_certificates WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!c?.file) throw fail('SEM_ARQUIVO', 'Esta certidão não tem arquivo', 404);
  const full = path.join(DIR, path.basename(c.file));
  if (!fs.existsSync(full)) throw fail('SEM_ARQUIVO', 'Arquivo não encontrado', 404);
  return { buffer: decrypt(fs.readFileSync(full), `licitacao:${c.file}`), name: c.file_name || 'certidao', mime: c.file_mime };
}

// ---------------------------------------------------------------- pendências e resumo

export function pendencias(companyId) {
  const items = [];
  for (const x of listBids(companyId, { status: 'abertas' })) for (const a of x.alerts) items.push({ ...a, area: 'licitacao', id: x.id, title: `${x.organ}${x.number ? ` · ${x.modality || ''} ${x.number}` : ''}` });
  for (const c of listContracts(companyId, { status: 'vigente' })) for (const a of c.alerts) items.push({ ...a, area: 'contrato', id: c.id, title: `${c.organ}${c.number ? ` · contrato ${c.number}` : ''}` });
  for (const c of listCertificates(companyId)) if (c.alert) items.push({ ...c.alert, area: 'certidao', id: c.id, title: c.name || c.kind_label });
  for (const x of listBids(companyId, { status: 'abertas' })) for (const a of tender.checklistAlerts(companyId, x)) items.push({ ...a, area: 'licitacao', id: x.id, title: `${x.organ}${x.number ? ` · ${x.modality || ''} ${x.number}` : ''}` });
  const order = { vencido: 0, proximo: 1 };
  return items.sort((a, b) => order[a.level] - order[b.level]);
}

export function summary(companyId) {
  const bids = listBids(companyId, { status: 'abertas' });
  const contracts = listContracts(companyId, { status: 'vigente' });
  const p = pendencias(companyId);
  const in7 = addDays(today(), 7);
  return {
    licitacoes_abertas: bids.length,
    sessoes_7_dias: bids.filter((x) => x.session_at && x.session_at.slice(0, 10) >= today() && x.session_at.slice(0, 10) <= in7).length,
    contratos_vigentes: contracts.length,
    receita_mensal_cents: contracts.reduce((s, c) => s + (c.monthly_cents || 0), 0),
    veiculos_em_contrato: contracts.reduce((s, c) => s + (c.vehicles || 0), 0),
    a_receber_cents: contracts.reduce((s, c) => s + c.open_cents, 0),
    atrasado_cents: contracts.reduce((s, c) => s + c.late_cents, 0),
    certidoes_vencendo: p.filter((x) => x.area === 'certidao').length,
    pendencias: p.length,
    urgentes: p.filter((x) => x.level === 'vencido').length,
  };
}

export const META = (companyId) => ({ ...tender.META(companyId), bid_status: BID_STATUS, modalities: MODALITIES, contract_status: CONTRACT_STATUS, event_kinds: EVENT_KINDS, cert_kinds: CERT_KINDS, warn: WARN, default_payment_days: DEFAULT_PAYMENT_DAYS, today: today() });
export { pick };
