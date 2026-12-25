import { db } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { digits, isCpf, isCnpj, normPhone, isEmail, isoDate, ValidationError, NotFoundError } from '../core/validate.js';
import { anonymizeHooks } from './hooks.js';
import { veCliente, nomeDoDono } from './carteira-197.js'; // 197: restrição por carteira (leitura)
import { requirePerm, PermissionError } from '../core/permissions.js'; // 214 (P-210d)
import { pessoaCom229 } from '../core/autor-229.js'; // 229 (P-228a)

// ---------------------------------------------------------------------------
// CRM — cadastro unificado de clientes (pessoa física e jurídica).
//
// Evita duplicidade: cada canal (WhatsApp, e-mail, Instagram...) é uma
// "identidade" única por empresa que aponta para UM cliente. O mesmo CPF/CNPJ
// também não se repete. Ao achar duplicados, dá para unir (merge).
// ---------------------------------------------------------------------------

export const STAGES = { lead: 'Lead', cliente: 'Cliente', inativo: 'Inativo' };
export const OPP_STAGES = {
  novo: 'Novo contato', qualificacao: 'Qualificação', proposta: 'Proposta enviada',
  negociacao: 'Negociação', ganho: 'Ganho', perdido: 'Perdido',
};
/** Funções chamadas ao anonimizar um cliente (ex.: LION DOCS apaga os arquivos). */
export { anonymizeHooks }; // o array fica em ./hooks.js (sem migrações), para não carregar este módulo antes da hora
export const CHANNELS = ['whatsapp', 'email', 'instagram', 'messenger', 'telegram', 'site'];

migration('004_crm', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    type TEXT NOT NULL DEFAULT 'pf' CHECK (type IN ('pf','pj')),
    name TEXT NOT NULL,                 -- nome completo ou razão social
    trade_name TEXT,                    -- nome fantasia (PJ)
    doc TEXT,                           -- CPF ou CNPJ, só dígitos
    email TEXT, phone TEXT,
    birth_date TEXT,
    cnh_number TEXT, cnh_category TEXT, cnh_expires TEXT,
    legal_rep_name TEXT, legal_rep_doc TEXT,
    cep TEXT, street TEXT, number TEXT, complement TEXT, district TEXT, city TEXT, state TEXT,
    stage TEXT NOT NULL DEFAULT 'lead',
    source TEXT,                        -- whatsapp | manual | site | lion | importado
    owner_id INTEGER,
    notes TEXT,
    consent_marketing INTEGER NOT NULL DEFAULT 0, consent_at INTEGER,
    anonymized_at INTEGER,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ux_customers_doc ON customers(company_id, doc) WHERE doc IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_customers_name ON customers(company_id, name);
  CREATE TABLE IF NOT EXISTS customer_identities (
    company_id INTEGER NOT NULL,
    channel TEXT NOT NULL,
    value TEXT NOT NULL,                -- telefone, e-mail, @usuário...
    customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (company_id, channel, value)
  );
  CREATE INDEX IF NOT EXISTS idx_ident_customer ON customer_identities(customer_id);
  CREATE TABLE IF NOT EXISTS customer_drivers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    name TEXT NOT NULL, cpf TEXT, cnh_number TEXT, cnh_category TEXT, cnh_expires TEXT, phone TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS customer_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    user_id INTEGER, kind TEXT NOT NULL DEFAULT 'nota',
    text TEXT NOT NULL, at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS opportunities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    stage TEXT NOT NULL DEFAULT 'novo',
    value_cents INTEGER,
    owner_id INTEGER, reservation_id INTEGER,
    expected_close TEXT, lost_reason TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_opp_company ON opportunities(company_id, stage);
  CREATE TABLE IF NOT EXISTS crm_reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    customer_id INTEGER REFERENCES customers(id) ON DELETE CASCADE,
    opportunity_id INTEGER,
    user_id INTEGER NOT NULL,
    text TEXT NOT NULL, due_at INTEGER NOT NULL, done_at INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_rem_user ON crm_reminders(company_id, user_id, done_at, due_at);`);
  if (!hasColumn('reservation_requests', 'customer_id')) d.exec('ALTER TABLE reservation_requests ADD COLUMN customer_id INTEGER');
});

const now = () => Math.floor(Date.now() / 1000);
const txt = (v, max = 200) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };

/** 169 (src/crm/pessoas-locavia.js): campos extras do cadastro de pessoas (RG, IE, estado civil…). fn(b, current) → { coluna: valor }. */
export const cleanHooks = [];
/** 182: conferências de quem grava o cadastro — fn(companyId, actor, body, atual|null, campos) lança o erro ou devolve fn(customerId) para rodar depois de gravar (auditoria). */
export const writeGuards = [];
/**
 * 210: o responsável (do cliente ou da oportunidade) tem de ser pessoa DESTA empresa, ou com acesso liberado a ela.
 * Antes qualquer número era aceito — e a tela devolvia o NOME da pessoa, mesmo sendo de outra empresa do sistema.
 * Só confere quando o responsável MUDA (cadastro antigo com responsável que saiu continua editável).
 */
function donoDaEmpresa(companyId, ownerId, atual = null) {
  const id = Number(ownerId) || null;
  if (!id || id === (Number(atual) || null)) return;
  const u = db.prepare('SELECT COALESCE(company_id, 1) AS cid FROM users WHERE id = ?').get(id);
  let ok = !!u && u.cid === Number(companyId);
  if (u && !ok) { try { ok = !!db.prepare('SELECT 1 FROM user_companies WHERE user_id = ? AND company_id = ? AND revoked_at IS NULL').get(id, Number(companyId)); } catch { ok = false; } }
  if (!ok) throw new ValidationError('RESPONSAVEL_INVALIDO', 'Responsável não encontrado nesta empresa');
}
// ---------- validação ----------
function clean(b, current = {}) {
  const type = (b.type ?? current.type) === 'pj' ? 'pj' : 'pf';
  const name = txt(b.name ?? current.name, 160);
  if (!name) throw new ValidationError('NOME_OBRIGATORIO', type === 'pj' ? 'Informe a razão social' : 'Informe o nome');
  let doc = b.doc !== undefined ? digits(b.doc) || null : current.doc ?? null;
  if (doc) {
    if (type === 'pf' && !isCpf(doc)) throw new ValidationError('CPF_INVALIDO', 'CPF inválido');
    if (type === 'pj' && !isCnpj(doc)) throw new ValidationError('CNPJ_INVALIDO', 'CNPJ inválido');
  }
  const email = b.email !== undefined ? txt(b.email, 120)?.toLowerCase() || null : current.email ?? null;
  if (email && !isEmail(email)) throw new ValidationError('EMAIL_INVALIDO', 'E-mail inválido');
  const phone = b.phone !== undefined ? (b.phone ? normPhone(b.phone) : null) : current.phone ?? null;
  if (b.phone && !phone) throw new ValidationError('TELEFONE_INVALIDO', 'Telefone inválido (use DDD + número)');
  const date = (k) => { if (b[k] === undefined) return current[k] ?? null; if (!b[k]) return null; const d = isoDate(b[k]); if (!d) throw new ValidationError('DATA_INVALIDA', 'Data inválida'); return d; };
  const repDoc = b.legal_rep_doc !== undefined ? digits(b.legal_rep_doc) || null : current.legal_rep_doc ?? null;
  if (repDoc && !isCpf(repDoc)) throw new ValidationError('CPF_INVALIDO', 'CPF do representante inválido');
  const f = (k, max) => (b[k] !== undefined ? txt(b[k], max) : current[k] ?? null);
  return {
    type, name, trade_name: f('trade_name', 160), doc, email, phone,
    birth_date: date('birth_date'), cnh_number: b.cnh_number !== undefined ? digits(b.cnh_number) || null : current.cnh_number ?? null,
    cnh_category: f('cnh_category', 5)?.toUpperCase() || null, cnh_expires: date('cnh_expires'),
    legal_rep_name: f('legal_rep_name', 160), legal_rep_doc: repDoc,
    cep: b.cep !== undefined ? digits(b.cep).slice(0, 8) || null : current.cep ?? null,
    street: f('street', 160), number: f('number', 20), complement: f('complement', 80), district: f('district', 80), city: f('city', 80),
    state: f('state', 2)?.toUpperCase() || null,
    stage: STAGES[b.stage] ? b.stage : current.stage || 'lead',
    notes: f('notes', 4000),
    owner_id: b.owner_id !== undefined ? (Number(b.owner_id) || null) : current.owner_id ?? null,
    ...cleanHooks.reduce((o, fn) => Object.assign(o, fn(b, current) || {}), {}), // 169
  };
}

function docConflict(companyId, doc, exceptId, actor = null) {
  if (!doc) return null;
  const dup = db.prepare('SELECT id, name, owner_id FROM customers WHERE company_id = ? AND doc = ? AND id != ?').get(companyId, doc, exceptId || 0);
  // 197: quem é restrito à própria carteira não recebe o nome do cadastro de outra carteira — só de quem é a carteira
  if (dup && !veCliente(companyId, actor, dup)) throw new ValidationError('DOC_DUPLICADO', `Já existe um cadastro com este documento na carteira de ${nomeDoDono(dup.owner_id)}. Peça a ${nomeDoDono(dup.owner_id)} ou à gerência.`);
  return dup;
}

export function getCustomer(companyId, id) {
  const c = db.prepare('SELECT * FROM customers WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!c) throw new NotFoundError('NAO_ENCONTRADO', 'Cliente não encontrado');
  return c;
}

function addIdentity(companyId, customerId, channel, value, actor = null) {
  if (!value) return;
  const cur = db.prepare('SELECT customer_id FROM customer_identities WHERE company_id = ? AND channel = ? AND value = ?').get(companyId, channel, value);
  if (cur && cur.customer_id !== customerId) {
    const other = db.prepare('SELECT id, name, owner_id FROM customers WHERE id = ?').get(cur.customer_id);
    if (other && !veCliente(companyId, actor, other)) throw new ValidationError('CONTATO_DE_OUTRO_CLIENTE', `Este ${channel === 'email' ? 'e-mail' : 'contato'} já pertence a um cliente da carteira de ${nomeDoDono(other.owner_id)}. Peça a ${nomeDoDono(other.owner_id)} ou à gerência.`); // 197
    throw new ValidationError('CONTATO_DE_OUTRO_CLIENTE', `Este ${channel === 'email' ? 'e-mail' : 'contato'} já pertence ao cliente "${other?.name}". Use "Unir cadastros".`);
  }
  if (!cur) db.prepare('INSERT INTO customer_identities (company_id, channel, value, customer_id, created_at) VALUES (?, ?, ?, ?, ?)').run(companyId, channel, value, customerId, now());
}

export function createCustomer(companyId, actor, b) {
  autorDoVinculo(actor); // 229 (P-228a): antes só a rota conferia
  const f = clean(b, { company_id: companyId }); // 169: a empresa vai para os ganchos (cleanHooks) conferirem as tabelas auxiliares
  donoDaEmpresa(companyId, f.owner_id); // 210
  const dup = docConflict(companyId, f.doc, 0, actor);
  if (dup) throw new ValidationError('DOC_DUPLICADO', `Já existe um cadastro com este ${f.type === 'pj' ? 'CNPJ' : 'CPF'}: ${dup.name}`);
  const depois = writeGuards.map((g) => g(companyId, actor, b, null, f)).filter(Boolean); // 182
  const t = now();
  return db.transaction(() => {
    const id = Number(db.prepare(`INSERT INTO customers (company_id, ${Object.keys(f).join(', ')}, source, consent_marketing, consent_at, created_at, updated_at)
      VALUES (@company_id, ${Object.keys(f).map((k) => `@${k}`).join(', ')}, @source, @consent, @consent_at, @t, @t)`)
      .run({ ...f, company_id: companyId, source: txt(b.source, 20) || 'manual', consent: b.consent_marketing ? 1 : 0, consent_at: b.consent_marketing ? t : null, t }).lastInsertRowid);
    if (f.phone) addIdentity(companyId, id, 'whatsapp', f.phone, actor);
    if (f.email) addIdentity(companyId, id, 'email', f.email, actor);
    audit(companyId, actor, 'crm.cliente_criado', 'customer', id);
    for (const fn of depois) fn(id); // 182
    return getCustomer(companyId, id);
  })();
}

export function updateCustomer(companyId, actor, id, b) {
  pessoaCom229(actor, 'crm.editar', 'altera cadastro de cliente'); // 229 (P-228a): antes só a rota conferia
  const cur = getCustomer(companyId, id);
  if (cur.anonymized_at) throw new ValidationError('ANONIMIZADO', 'Cadastro anonimizado (LGPD) não pode ser alterado');
  const f = clean(b, cur);
  donoDaEmpresa(companyId, f.owner_id, cur.owner_id); // 210
  const dup = docConflict(companyId, f.doc, cur.id, actor);
  if (dup) throw new ValidationError('DOC_DUPLICADO', `Já existe um cadastro com este documento: ${dup.name}. Use "Unir cadastros".`);
  const depois = writeGuards.map((g) => g(companyId, actor, b, cur, f)).filter(Boolean); // 182
  db.transaction(() => {
    db.prepare(`UPDATE customers SET ${Object.keys(f).map((k) => `${k} = @${k}`).join(', ')}, updated_at = @t WHERE id = @id`).run({ ...f, t: now(), id: cur.id });
    if (b.consent_marketing !== undefined && !!b.consent_marketing !== !!cur.consent_marketing) {
      db.prepare('UPDATE customers SET consent_marketing = ?, consent_at = ? WHERE id = ?').run(b.consent_marketing ? 1 : 0, now(), cur.id);
      addNote(companyId, actor, cur.id, b.consent_marketing ? 'Cliente autorizou receber mensagens de marketing' : 'Cliente retirou a autorização de marketing', 'lgpd');
    }
    if (f.phone && f.phone !== cur.phone) addIdentity(companyId, cur.id, 'whatsapp', f.phone, actor);
    if (f.email && f.email !== cur.email) addIdentity(companyId, cur.id, 'email', f.email, actor);
  })();
  audit(companyId, actor, 'crm.cliente_alterado', 'customer', cur.id);
  for (const fn of depois) fn(cur.id); // 182
  return getCustomer(companyId, cur.id);
}

/** Acha o cliente por um contato de canal (ex.: WhatsApp 5565999990000). */
export function findByIdentity(companyId, channel, value) {
  const r = db.prepare('SELECT customer_id FROM customer_identities WHERE company_id = ? AND channel = ? AND value = ?').get(companyId, channel, value);
  return r ? getCustomer(companyId, r.customer_id) : null;
}

/**
 * 228 (P-227a): quem pode abrir a ficha de quem escreveu ou ligar o pedido ao cadastro — a pessoa (com a permissão, conferida
 * em customerForChat), o Lion (só pelo pedido de reserva que ele abre) e a rotina do sistema (robô e atendimento da LGPD),
 * como registrado em test/210-d-lion-automacoes.test.js (item 3). Gateway, cliente do link, portal, automação, fluxo e
 * autor vazio nunca chamam isto: recusados. Chamada sem autor (null): como antes.
 */
function autorDoVinculo(actor) {
  if (actor && !['user', 'lion', 'system'].includes(actor.type)) throw new PermissionError('Só a equipe, o Lion (pelo pedido de reserva) e o atendimento automático abrem cadastro de cliente a partir de uma conversa.');
}

/**
 * Acha ou cria o cliente de uma conversa do WhatsApp (sem duplicar).
 * Procura por: número do WhatsApp → CPF/CNPJ da ficha → e-mail da ficha. Se não achar, cria.
 */
export function customerForChat(companyId, actor, chat) {
  // 214 (P-210d): quando é uma pessoa, precisa poder editar clientes (a rota já exige). O robô e o atendimento da LGPD
  // chamam como rotina do sistema para abrir a ficha de quem escreveu — isso continua valendo.
  if (actor?.type === 'user') requirePerm(actor, 'crm.editar', 'Sem permissão: criar cliente a partir da conversa (precisa de "editar clientes")');
  autorDoVinculo(actor); // 228 (P-227a)
  if (!chat || String(chat.id).endsWith('@g.us')) throw new ValidationError('CONVERSA_INVALIDA', 'Grupos não viram clientes');
  if (String(chat.id).endsWith('@web')) return customerForWebChat(companyId, actor, chat);
  const jidPhone = String(chat.id).endsWith('@s.whatsapp.net') ? String(chat.id).split('@')[0] : null; // @lid não é telefone
  const phone = normPhone(chat.phone || jidPhone);
  let c = phone ? findByIdentity(companyId, 'whatsapp', phone) : null;
  const doc = digits(chat.doc) || null;
  if (!c && doc) c = db.prepare('SELECT * FROM customers WHERE company_id = ? AND doc = ?').get(companyId, doc) || null;
  const email = chat.email && isEmail(chat.email) ? String(chat.email).toLowerCase() : null;
  if (!c && email) c = findByIdentity(companyId, 'email', email);
  if (c) {
    if (phone) { try { addIdentity(companyId, c.id, 'whatsapp', phone); } catch { /* número de outro cliente: mantém */ } }
    return c;
  }
  const type = doc?.length === 14 ? 'pj' : 'pf';
  return createCustomer(companyId, actor, {
    type, name: chat.name || (phone ? `+${phone}` : 'Cliente'), phone,
    doc: (type === 'pf' ? isCpf(doc) : isCnpj(doc)) ? doc : null,
    email, notes: chat.notes || null, source: 'whatsapp',
  });
}

/**
 * Conversa do chat do site: usa o WhatsApp/e-mail que o visitante informou e lembra
 * a conversa (contato "site") para não criar outro cadastro a cada clique.
 */
function customerForWebChat(companyId, actor, chat) {
  const known = findByIdentity(companyId, 'site', chat.id);
  if (known) return known;
  const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'webchat_sessions'").get();
  const s = hasTable ? db.prepare('SELECT name, phone, email FROM webchat_sessions WHERE chat_id = ?').get(chat.id) : null;
  const phone = s?.phone ? normPhone(s.phone) : null;
  const email = s?.email && isEmail(s.email) ? String(s.email).toLowerCase() : null;
  let c = (phone && findByIdentity(companyId, 'whatsapp', phone)) || (email && findByIdentity(companyId, 'email', email)) || null;
  if (!c) c = createCustomer(companyId, actor, { type: 'pf', name: chat.name || s?.name || 'Visitante do site', phone, email, source: 'site' });
  addIdentity(companyId, c.id, 'site', chat.id);
  return c;
}

/**
 * Tabelas que apontam para um cliente: ao unir cadastros, os registros do cadastro que deixa de existir passam para o
 * principal. Tabela ou coluna que ainda não existe (módulo não carregado) é pulada. Ver docs/CRM.md (Mesclagens).
 */
export const CUSTOMER_REFS = [
  ['customer_drivers', 'customer_id'], ['customer_notes', 'customer_id'], ['opportunities', 'customer_id'], ['crm_reminders', 'customer_id'],
  ['customer_documents', 'customer_id'], ['reservation_requests', 'customer_id'], ['contracts', 'customer_id'], ['invoices', 'customer_id'],
  ['fin_entries', 'customer_id'], ['fleet_uses', 'customer_id'], ['fleet_fines', 'customer_id'], ['fleet_claims', 'customer_id'],
  ['fleet_tolls', 'customer_id'], ['ass_calls', 'customer_id'], ['legal_parties', 'customer_id'], ['mkt_origins', 'customer_id'],
  ['mkt_coupon_uses', 'customer_id'], ['portal_requests', 'customer_id'], ['portal_requests', 'fleet_customer_id'], ['portal_profiles', 'customer_id'],
  ['email_messages', 'customer_id'], ['maintenance_requests', 'customer_id'], ['fleet_vehicles', 'owner_customer_id'],
  ['crm_restrictions', 'customer_id'], ['crm_nps', 'customer_id'],
];
const tableCols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);

/**
 * Une o cadastro `fromId` dentro de `intoId`: contatos e todos os registros ligados (CUSTOMER_REFS) vêm para o
 * principal, os campos vazios do principal são completados e o outro cadastro deixa de existir. Antes de apagar, a
 * cópia dele e a contagem do que foi transferido ficam em crm_merges (migração 092), para auditoria.
 */
export function mergeCustomers(companyId, actor, intoId, fromId) {
  pessoaCom229(actor, 'crm.editar', 'une cadastros de cliente'); // 229 (P-228a): antes só a rota conferia
  const into = getCustomer(companyId, intoId); const from = getCustomer(companyId, fromId);
  if (into.id === from.id) throw new ValidationError('MESMO_CLIENTE', 'Escolha dois cadastros diferentes');
  if (into.anonymized_at || from.anonymized_at) throw new ValidationError('ANONIMIZADO', 'Cadastro anonimizado (LGPD) não pode ser unido');
  if (into.doc && from.doc && into.doc !== from.doc) throw new ValidationError('DOCS_DIFERENTES', 'Os dois cadastros têm CPF/CNPJ diferentes: não são a mesma pessoa/empresa');
  const moved = {};
  db.transaction(() => {
    const identities = db.prepare('SELECT channel, value FROM customer_identities WHERE customer_id = ?').all(from.id);
    db.prepare('UPDATE OR IGNORE customer_identities SET customer_id = ? WHERE customer_id = ?').run(into.id, from.id);
    db.prepare('DELETE FROM customer_identities WHERE customer_id = ?').run(from.id);
    for (const [t, col] of CUSTOMER_REFS) {
      if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t)) continue;
      const cols = tableCols(t);
      if (!cols.includes(col)) continue;
      const byCompany = cols.includes('company_id') ? ' AND company_id = ?' : '';
      const args = byCompany ? [into.id, from.id, companyId] : [into.id, from.id];
      const n = db.prepare(`UPDATE OR IGNORE ${t} SET ${col} = ? WHERE ${col} = ?${byCompany}`).run(...args).changes;
      if (n) moved[`${t}.${col}`] = n;
    }
    // completa campos vazios do principal com os do outro
    const fill = {};
    for (const k of ['trade_name', 'email', 'phone', 'birth_date', 'cnh_number', 'cnh_category', 'cnh_expires', 'legal_rep_name', 'legal_rep_doc', 'cep', 'street', 'number', 'complement', 'district', 'city', 'state']) if (!into[k] && from[k]) fill[k] = from[k];
    const docFill = !into.doc && from.doc ? from.doc : null;
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'crm_merges'").get()) {
      db.prepare('INSERT INTO crm_merges (company_id, into_id, from_id, from_snapshot, moved_json, actor_type, actor_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(companyId, into.id, from.id, JSON.stringify({ ...from, identities }), JSON.stringify(moved), actor?.type || 'system', actor?.user?.id ?? null, now());
    }
    db.prepare('DELETE FROM customers WHERE id = ?').run(from.id);
    if (docFill) fill.doc = docFill;
    if (Object.keys(fill).length) db.prepare(`UPDATE customers SET ${Object.keys(fill).map((k) => `${k} = @${k}`).join(', ')}, updated_at = @t WHERE id = @id`).run({ ...fill, t: now(), id: into.id });
    addNote(companyId, actor, into.id, `Cadastro "${from.name}" (#${from.id}) unido a este`, 'sistema');
  })();
  audit(companyId, actor?.type === 'user' ? { type: 'user', id: actor.user.id } : actor, 'crm.clientes_unidos', 'customer', into.id, { from: from.id, moved });
  return getCustomer(companyId, into.id);
}

/** Possíveis duplicados: mesmo nome (ignorando caixa/acentos) ou mesmo telefone em campos diferentes. */
export function possibleDuplicates(companyId, id, { carteira = null } = {}) { // 197: carteira = id de quem é restrito à própria carteira
  const c = getCustomer(companyId, id);
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const rows = db.prepare(`SELECT id, name, doc, phone, email FROM customers WHERE company_id = ? AND id != ? AND anonymized_at IS NULL${carteira ? ` AND (owner_id IS NULL OR owner_id = ${Number(carteira)})` : ''}`).all(companyId, c.id);
  return rows.filter((r) => (norm(r.name) === norm(c.name) && norm(c.name).length > 3) || (c.phone && r.phone === c.phone) || (c.email && r.email === c.email)).slice(0, 10);
}

// 209 (ensaio da migração, 3.000 clientes): a busca por nome não diferencia maiúsculas nem acento — o LIKE do SQLite só
// ignora maiúsculas de letras SEM acento, então "conceição" não achava o cadastro gravado como "CONCEIÇÃO" (o sistema
// antigo exporta nomes em maiúsculas). Número só procura em CPF/CNPJ e telefone quando o termo não tem letras: antes,
// "3 irmãos" trazia todo mundo que tem um 3 no documento.
import { semAcento } from '../core/sem-acento.js'; // 219: a função crm_norm é registrada lá (a mesma, agora usada também por Pedidos, Contratos, Faturas, OS e Multas)
function filtroClientes({ q = '', stage = '', type = '', carteira = null }) {
  const termo = semAcento(String(q).trim());
  const dq = /[a-z]/.test(termo) ? '' : digits(q);
  return {
    where: `c.company_id = @cid AND (@stage = '' OR c.stage = @stage) AND (@type = '' OR c.type = @type)
      AND (@q = '' OR instr(crm_norm(c.name), @q) > 0 OR instr(crm_norm(c.trade_name), @q) > 0 OR instr(crm_norm(c.email), @q) > 0 OR (@dq != '' AND (c.doc LIKE @dqlike OR c.phone LIKE @dqlike)))
      ${carteira ? `AND (c.owner_id IS NULL OR c.owner_id = ${Number(carteira)})` : ''}`,
    args: { stage, type, q: termo, dq, dqlike: `%${dq}%` },
  };
}
export function listCustomers(companyId, { q = '', stage = '', type = '', limit = 200, carteira = null, offset = 0 } = {}) { // 214 (P-209e): offset = "carregar mais" // 197: carteira = só clientes sem responsável ou desta pessoa
  const f = filtroClientes({ q, stage, type, carteira });
  return db.prepare(`SELECT c.id, c.type, c.name, c.trade_name, c.doc, c.phone, c.email, c.stage, c.city, c.state, c.updated_at, c.anonymized_at,
      (SELECT COUNT(*) FROM opportunities o WHERE o.customer_id = c.id AND o.stage NOT IN ('ganho','perdido')) AS open_opps,
      (SELECT COUNT(*) FROM reservation_requests r WHERE r.customer_id = c.id) AS reservations
    FROM customers c WHERE ${f.where}
    ORDER BY c.updated_at DESC, c.id DESC LIMIT @limit OFFSET @offset`).all({ cid: companyId, ...f.args, limit: Math.min(1000, Number(limit) || 200), offset: Math.max(0, Math.floor(Number(offset)) || 0) });
}
/** 209: quantos clientes o mesmo filtro acha no total (a lista mostra no máximo 200; a tela diz "200 de N"). */
export function countCustomers(companyId, { q = '', stage = '', type = '', carteira = null } = {}) {
  const f = filtroClientes({ q, stage, type, carteira });
  return db.prepare(`SELECT COUNT(*) FROM customers c WHERE ${f.where}`).pluck().get({ cid: companyId, ...f.args });
}

/**
 * 214 (P-209e): TODOS os clientes do filtro, para a exportação completa (a tela mostra 200 por vez). Mesmos filtros e
 * mesma ordem da lista; lê em blocos para não montar uma consulta só com dezenas de milhares de linhas.
 */
export function allCustomers(companyId, filtros = {}) {
  const f = filtroClientes(filtros);
  const st = db.prepare(`SELECT c.id, c.type, c.name, c.trade_name, c.doc, c.phone, c.email, c.stage, c.city, c.state, c.created_at, c.updated_at, c.anonymized_at
    FROM customers c WHERE ${f.where} ORDER BY c.updated_at DESC, c.id DESC`);
  return st.all({ cid: companyId, ...f.args });
}

// ---------- notas, condutores, oportunidades, lembretes ----------
export function addNote(companyId, actor, customerId, text, kind = 'nota') {
  pessoaCom229(actor, 'crm.editar', 'anota no cadastro do cliente'); // 229 (P-228a): antes só a rota conferia
  const t = txt(text, 4000);
  if (!t) throw new ValidationError('TEXTO_OBRIGATORIO', 'Escreva a nota');
  db.prepare('INSERT INTO customer_notes (company_id, customer_id, user_id, kind, text, at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(companyId, customerId, actor?.type === 'user' ? actor.user.id : null, kind, t, now());
}

/** 169 (src/crm/pessoas-locavia.js): campos extras do condutor (filiação, RG, dados completos da CNH). fn(companyId, driverId, b) depois de gravar. */
export const driverHooks = [];
export function saveDriver(companyId, customerId, driverId, b) {
  return db.transaction(() => {
    const id = saveDriverBase(companyId, customerId, driverId, b);
    for (const fn of driverHooks) fn(companyId, id, b); // 169 (erro de validação desfaz o condutor inteiro)
    return id;
  })();
}
function saveDriverBase(companyId, customerId, driverId, b) {
  getCustomer(companyId, customerId);
  const name = txt(b.name, 160);
  if (!name) throw new ValidationError('NOME_OBRIGATORIO', 'Informe o nome do condutor');
  const cpf = digits(b.cpf) || null;
  if (cpf && !isCpf(cpf)) throw new ValidationError('CPF_INVALIDO', 'CPF do condutor inválido');
  const exp = b.cnh_expires ? isoDate(b.cnh_expires) : null;
  if (b.cnh_expires && !exp) throw new ValidationError('DATA_INVALIDA', 'Validade da CNH inválida');
  const f = { name, cpf, cnh_number: digits(b.cnh_number) || null, cnh_category: txt(b.cnh_category, 5)?.toUpperCase() || null, cnh_expires: exp, phone: b.phone ? normPhone(b.phone) : null, active: b.active === false ? 0 : 1 };
  if (driverId) {
    const r = db.prepare('UPDATE customer_drivers SET name=@name, cpf=@cpf, cnh_number=@cnh_number, cnh_category=@cnh_category, cnh_expires=@cnh_expires, phone=@phone, active=@active WHERE id=@id AND customer_id=@cid AND company_id=@co')
      .run({ ...f, id: Number(driverId), cid: customerId, co: companyId });
    if (!r.changes) throw new NotFoundError('NAO_ENCONTRADO', 'Condutor não encontrado');
    return Number(driverId);
  }
  return Number(db.prepare('INSERT INTO customer_drivers (company_id, customer_id, name, cpf, cnh_number, cnh_category, cnh_expires, phone, active, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(companyId, customerId, f.name, f.cpf, f.cnh_number, f.cnh_category, f.cnh_expires, f.phone, f.active, now()).lastInsertRowid);
}

export function saveOpportunity(companyId, actor, id, b) {
  pessoaCom229(actor, 'crm.editar', 'altera oportunidade'); // 229 (P-228a): antes só a rota conferia
  const t = now();
  const stage = OPP_STAGES[b.stage] ? b.stage : null;
  const value = b.value_cents === '' || b.value_cents == null ? null : Math.round(Number(b.value_cents));
  if (value != null && (!Number.isFinite(value) || value < 0)) throw new ValidationError('VALOR_INVALIDO', 'Valor inválido');
  if (id) {
    const o = db.prepare('SELECT * FROM opportunities WHERE id = ? AND company_id = ?').get(Number(id), companyId);
    if (!o) throw new NotFoundError('NAO_ENCONTRADO', 'Oportunidade não encontrada');
    const next = stage || o.stage;
    if (next === 'perdido' && !txt(b.lost_reason ?? o.lost_reason)) throw new ValidationError('MOTIVO_OBRIGATORIO', 'Informe o motivo da perda');
    if (b.owner_id !== undefined) donoDaEmpresa(companyId, b.owner_id, o.owner_id); // 210
    db.prepare('UPDATE opportunities SET title = ?, stage = ?, value_cents = ?, expected_close = ?, lost_reason = ?, owner_id = ?, updated_at = ? WHERE id = ?')
      .run(txt(b.title, 160) || o.title, next, b.value_cents !== undefined ? value : o.value_cents, b.expected_close !== undefined ? isoDate(b.expected_close) : o.expected_close,
        b.lost_reason !== undefined ? txt(b.lost_reason, 300) : o.lost_reason, b.owner_id !== undefined ? Number(b.owner_id) || null : o.owner_id, t, o.id);
    if (next !== o.stage) {
      addNote(companyId, actor, o.customer_id, `Oportunidade "${o.title}": ${OPP_STAGES[o.stage]} → ${OPP_STAGES[next]}`, 'funil');
      audit(companyId, actor, 'crm.oportunidade_etapa', 'opportunity', o.id, { de: o.stage, para: next, ...(next === 'perdido' ? { motivo: txt(b.lost_reason ?? o.lost_reason, 300) } : {}) }); // 137
      if (next === 'ganho') db.prepare("UPDATE customers SET stage = 'cliente', updated_at = ? WHERE id = ? AND stage = 'lead'").run(t, o.customer_id);
    }
    return o.id;
  }
  getCustomer(companyId, b.customer_id);
  const title = txt(b.title, 160);
  if (!title) throw new ValidationError('TITULO_OBRIGATORIO', 'Dê um título à oportunidade');
  donoDaEmpresa(companyId, b.owner_id); // 210
  const oid = Number(db.prepare('INSERT INTO opportunities (company_id, customer_id, title, stage, value_cents, owner_id, reservation_id, expected_close, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(companyId, Number(b.customer_id), title, stage || 'novo', value, Number(b.owner_id) || (actor?.type === 'user' ? actor.user.id : null), Number(b.reservation_id) || null, isoDate(b.expected_close), t, t).lastInsertRowid);
  addNote(companyId, actor, Number(b.customer_id), `Nova oportunidade: ${title}`, 'funil');
  audit(companyId, actor, 'crm.oportunidade_criada', 'opportunity', oid, { cliente: Number(b.customer_id), etapa: stage || 'novo', valor_cents: value }); // 137
  return oid;
}

export function pipeline(companyId, { owner = null, carteira = null } = {}) { // 197
  return db.prepare(`SELECT o.*, c.name AS customer_name, c.phone AS customer_phone, u.name AS owner_name FROM opportunities o
    JOIN customers c ON c.id = o.customer_id LEFT JOIN users u ON u.id = o.owner_id
    WHERE o.company_id = ? AND (? IS NULL OR o.owner_id = ?) AND (o.stage NOT IN ('ganho','perdido') OR o.updated_at > ?)
      ${carteira ? `AND (c.owner_id IS NULL OR c.owner_id = ${Number(carteira)})` : ''}
    ORDER BY o.updated_at DESC`).all(companyId, owner, owner, now() - 30 * 86400);
}

export function addReminder(companyId, actor, b) {
  pessoaCom229(actor, 'crm.editar', 'cria lembrete'); // 229 (P-228a): antes só a rota conferia
  const text = txt(b.text, 500);
  const due = Number(b.due_at);
  if (!text) throw new ValidationError('TEXTO_OBRIGATORIO', 'Escreva o lembrete');
  if (!(due > 0)) throw new ValidationError('DATA_INVALIDA', 'Escolha a data do lembrete');
  if (b.customer_id) getCustomer(companyId, b.customer_id);
  return Number(db.prepare('INSERT INTO crm_reminders (company_id, customer_id, opportunity_id, user_id, text, due_at, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(companyId, Number(b.customer_id) || null, Number(b.opportunity_id) || null, actor.user.id, text, due, now()).lastInsertRowid);
}
export function myReminders(companyId, userId) {
  return db.prepare(`SELECT r.*, c.name AS customer_name FROM crm_reminders r LEFT JOIN customers c ON c.id = r.customer_id
    WHERE r.company_id = ? AND r.user_id = ? AND r.done_at IS NULL ORDER BY r.due_at LIMIT 200`).all(companyId, userId);
}
export function doneReminder(companyId, userId, id) {
  db.prepare('UPDATE crm_reminders SET done_at = ? WHERE id = ? AND company_id = ? AND user_id = ?').run(now(), Number(id), companyId, userId);
}

/** Ficha completa do cliente. */
export function customerDetail(companyId, id, { carteira = null } = {}) {
  const c = getCustomer(companyId, id);
  const identities = db.prepare('SELECT channel, value, created_at FROM customer_identities WHERE customer_id = ? ORDER BY channel').all(c.id);
  const waIds = identities.filter((i) => i.channel === 'whatsapp').map((i) => i.value);
  const ph = waIds.map(() => '?').join(',');
  const waCo = Number(companyId) === 1; // 111: as conversas (sem company_id) são da empresa principal; outra empresa não vê
  const chats = waCo && waIds.length ? db.prepare(`SELECT id, name, status, last_at FROM chats WHERE (phone IN (${ph}) OR id IN (${ph})) AND id NOT LIKE '%@g.us' ORDER BY last_at DESC`).all(...waIds, ...waIds.map((w) => `${w}@s.whatsapp.net`)) : [];
  // conversas do chat do site ligadas a este cliente
  for (const i of identities.filter((x) => waCo && x.channel === 'site')) {
    const ch = db.prepare('SELECT id, name, status, last_at FROM chats WHERE id = ?').get(i.value);
    if (ch && !chats.some((x) => x.id === ch.id)) chats.push(ch);
  }
  return {
    ...c, identities, chats,
    drivers: db.prepare('SELECT * FROM customer_drivers WHERE customer_id = ? ORDER BY active DESC, name').all(c.id),
    history: db.prepare('SELECT n.*, u.name AS user_name FROM customer_notes n LEFT JOIN users u ON u.id = n.user_id WHERE n.customer_id = ? ORDER BY n.at DESC LIMIT 200').all(c.id),
    opportunities: db.prepare('SELECT o.*, u.name AS owner_name FROM opportunities o LEFT JOIN users u ON u.id = o.owner_id WHERE o.customer_id = ? ORDER BY o.updated_at DESC').all(c.id),
    reservations: db.prepare('SELECT id, code, status, total_cents, created_at FROM reservation_requests WHERE customer_id = ? AND company_id = ? ORDER BY id DESC').all(c.id, companyId),
    reminders: db.prepare('SELECT r.*, u.name AS user_name FROM crm_reminders r LEFT JOIN users u ON u.id = r.user_id WHERE r.customer_id = ? AND r.done_at IS NULL ORDER BY r.due_at').all(c.id),
    duplicates: possibleDuplicates(companyId, c.id, { carteira }),
  };
}

/** Importa as conversas do WhatsApp como clientes (sem duplicar). Devolve quantos foram criados. */
export function importFromChats(companyId, actor) {
  // 214 (P-210d): importar os contatos das conversas é ação de administrador (a rota já exige); conferido aqui também
  if (actor?.type !== 'user' || !actor.user?.id || actor.user.role !== 'admin') throw Object.assign(new Error('Apenas administradores importam os contatos das conversas'), { status: 403, code: 'SEM_PERMISSAO' });
  if (Number(companyId) !== 1) return 0; // 111: as conversas são da empresa principal
  const rows = db.prepare("SELECT * FROM chats WHERE id NOT LIKE '%@g.us' AND id NOT LIKE '%@broadcast' AND id NOT LIKE '%@newsletter' AND (phone IS NOT NULL OR id LIKE '%@s.whatsapp.net')").all();
  let created;
  const before = db.prepare('SELECT COUNT(*) AS n FROM customers WHERE company_id = ?').get(companyId).n;
  for (const ch of rows) {
    try { customerForChat(companyId, actor, ch); } catch { /* conversa com dados inválidos: pula */ }
  }
  created = db.prepare('SELECT COUNT(*) AS n FROM customers WHERE company_id = ?').get(companyId).n - before;
  audit(companyId, actor, 'crm.importacao', 'customer', null, { created });
  return created;
}

/** LGPD: apaga os dados pessoais do cliente, mantendo registros financeiros/contratuais anonimizados. */
export function anonymizeCustomer(companyId, actor, id, reason) {
  if (actor?.type !== 'user' || actor.user?.role !== 'admin') throw Object.assign(new ValidationError('SEM_PERMISSAO', 'Apenas administradores'), { status: 403 }); // 214 (P-210b): recusa por permissão responde 403
  return anonymizeNow(companyId, { type: 'user', id: actor.user.id }, id, reason);
}

/** Anonimização feita pela rotina de prazo de guarda (ator "sistema"). Só chame de rotinas internas. */
export function anonymizeBySystem(companyId, id, reason) {
  return anonymizeNow(companyId, { type: 'system' }, id, reason);
}

function anonymizeNow(companyId, actor, id, reason) {
  const c = getCustomer(companyId, id);
  if (c.anonymized_at) return { ok: true, already: true };
  if (!txt(reason)) throw new ValidationError('MOTIVO_OBRIGATORIO', 'Informe o motivo (ex.: pedido do titular)');
  db.transaction(() => {
    db.prepare(`UPDATE customers SET name = ?, trade_name = NULL, doc = NULL, email = NULL, phone = NULL, birth_date = NULL, cnh_number = NULL, cnh_category = NULL,
      cnh_expires = NULL, legal_rep_name = NULL, legal_rep_doc = NULL, cep = NULL, street = NULL, number = NULL, complement = NULL, district = NULL, city = NULL, state = NULL,
      notes = NULL, consent_marketing = 0, anonymized_at = ?, stage = 'inativo', updated_at = ? WHERE id = ?`).run(`Titular anonimizado #${c.id}`, now(), now(), c.id);
    db.prepare('DELETE FROM customer_identities WHERE customer_id = ?').run(c.id);
    db.prepare('DELETE FROM customer_drivers WHERE customer_id = ?').run(c.id);
    db.prepare('DELETE FROM customer_notes WHERE customer_id = ?').run(c.id);
    db.prepare('UPDATE reservation_requests SET customer_name = ?, customer_phone = NULL, customer_doc = NULL, customer_email = NULL WHERE customer_id = ? AND company_id = ?').run(`Titular anonimizado #${c.id}`, c.id, companyId);
    for (const hook of anonymizeHooks) hook(companyId, c.id);
  })();
  audit(companyId, actor, 'lgpd.cliente_anonimizado', 'customer', c.id, { reason: txt(reason, 200) });
  return { ok: true };
}

/**
 * Liga um pedido de reserva ao cliente do CRM (cria o cliente se não existir).
 * Usa a conversa do WhatsApp do pedido; sem conversa, usa telefone/CPF/e-mail do pedido.
 */
export function linkReservation(companyId, actor, reservationId) {
  autorDoVinculo(actor); // 228 (P-227a): antes de ler o pedido
  const r = db.prepare('SELECT * FROM reservation_requests WHERE id = ? AND company_id = ?').get(Number(reservationId), companyId);
  if (!r || r.customer_id) return r?.customer_id || null;
  const chat = r.chat_id && !String(r.chat_id).endsWith('@g.us') ? db.prepare('SELECT * FROM chats WHERE id = ?').get(r.chat_id) : null;
  const c = customerForChat(companyId, actor, {
    id: chat?.id || `${r.customer_phone || 'sem'}@s.whatsapp.net`,
    phone: r.customer_phone || chat?.phone, name: r.customer_name || chat?.name,
    doc: r.customer_doc || chat?.doc, email: r.customer_email || chat?.email,
  });
  db.prepare('UPDATE reservation_requests SET customer_id = ? WHERE id = ?').run(c.id, r.id);
  return c.id;
}
