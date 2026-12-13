// Portal — Fase B: login do cliente e do fornecedor no site, e pasta de documentos no Dropbox.
//
// Entrar: WhatsApp + código de 6 dígitos enviado pelo WhatsApp da SAL (padrão), ou WhatsApp + senha (opcional,
// criada pelo próprio cliente em "Minha conta"). Só entra quem já tem relação com a SAL:
//   cliente    → já abriu solicitação pelo site com esse WhatsApp ou está no CRM com esse WhatsApp;
//   fornecedor → tem cadastro de fornecedor com esse WhatsApp (bloqueado não entra).
// A sessão é um token aleatório (guardado só como hash), válido por 30 dias, enviado pelo site no cabeçalho Authorization.
//
// Documentos: cada cliente (conta) e cada fornecedor (empresa, pelo CNPJ) tem uma pasta no Dropbox da SAL:
//   <raiz>/Clientes/<Nome> - <final do WhatsApp>/   ou   <raiz>/Fornecedores/<Razão social> - CNPJ <número>/
//   com as subpastas "Enviados pelo cliente" (ou "pelo fornecedor") e "Documentos da SAL".
// Pelo site a pessoa lista, baixa e envia arquivos. Não há como apagar, renomear nem sobrescrever (envio sempre "adiciona").
// A equipe trabalha direto no Dropbox (pode pôr arquivos em "Documentos da SAL" e organizar/apagar quando precisar).
import crypto from 'node:crypto';
import { db } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { anonymizeHooks } from '../crm/hooks.js';
import { normPhone, digits, phoneVariants } from '../core/validate.js';
import * as store from './store.js';
import { dbx } from './dropbox.js';

migration('023_portal_login', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS portal_login_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL REFERENCES portal_accounts(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_portal_codes_acc ON portal_login_codes(account_id, created_at);

  CREATE TABLE IF NOT EXISTS portal_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL REFERENCES portal_accounts(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    method TEXT,                         -- codigo | senha
    ip TEXT, ua TEXT,
    created_at INTEGER NOT NULL, last_seen_at INTEGER, expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_portal_sessions_acc ON portal_sessions(account_id);

  CREATE TABLE IF NOT EXISTS portal_doc_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    account_id INTEGER, supplier_id INTEGER,
    action TEXT NOT NULL,                -- envio | download | pasta
    name TEXT, path TEXT, size INTEGER,
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_portal_doc_log ON portal_doc_log(company_id, at);`);
  if (!hasColumn('portal_accounts', 'dropbox_path')) d.exec('ALTER TABLE portal_accounts ADD COLUMN dropbox_path TEXT');
  if (!hasColumn('suppliers', 'dropbox_path')) d.exec('ALTER TABLE suppliers ADD COLUMN dropbox_path TEXT');
});

const now = () => Math.floor(Date.now() / 1000);
const DAY = 86400;
const SESSION_DAYS = 30;
const CODE_MINUTES = 10;
const CODE_ATTEMPTS = 5;
export const DOC_MAX_FILES = 10;
export const DOC_MAX_BYTES = 25 * 1024 * 1024;
const { fail, COMPANY } = store;
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const sameHash = (a, b) => a && b && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
const AUDIENCES = ['cliente', 'fornecedor'];
const audienceOf = (v) => (AUDIENCES.includes(v) ? v : fail('PUBLICO_INVALIDO', 'Escolha: cliente ou fornecedor'));
const throwIf = (v) => { if (v instanceof Error) throw v; return v; };

/** (65) •••••-1234 */
export function phoneHint(p) {
  const d = String(p || '').replace(/^55/, '');
  return d.length >= 10 ? `(${d.slice(0, 2)}) •••••-${d.slice(-4)}` : '';
}

// ---------------------------------------------------------------- contas

const getAccount = (id) => db.prepare('SELECT * FROM portal_accounts WHERE id = ?').get(id);
const accountByPhone = (audience, phone) => db.prepare('SELECT * FROM portal_accounts WHERE company_id = ? AND audience = ? AND phone IN (?, ?) ORDER BY phone = ? DESC, id LIMIT 1').get(COMPANY, audience, ...phoneVariants(phone), phone);
const supplierOf = (a) => (a?.supplier_id ? db.prepare('SELECT * FROM suppliers WHERE id = ?').get(a.supplier_id) : null);

/** Acha a conta do WhatsApp; se ainda não existe e a pessoa tem relação com a SAL, cria. Senão, null. */
export function findOrCreateAccount(audience, phone) {
  const cur = accountByPhone(audience, phone);
  if (cur) {
    // fornecedor: mantém a conta ligada ao cadastro mais recente com esse WhatsApp
    if (audience === 'fornecedor') {
      const s = db.prepare("SELECT id FROM suppliers WHERE company_id = ? AND phone IN (?, ?) ORDER BY updated_at DESC LIMIT 1").get(COMPANY, ...phoneVariants(phone));
      if (s && s.id !== cur.supplier_id) { db.prepare('UPDATE portal_accounts SET supplier_id = ? WHERE id = ?').run(s.id, cur.id); return getAccount(cur.id); }
    }
    return cur;
  }
  let row = null;
  if (audience === 'cliente') {
    const req = db.prepare("SELECT * FROM portal_requests WHERE company_id = ? AND audience = 'cliente' AND phone IN (?, ?) ORDER BY created_at DESC LIMIT 1").get(COMPANY, ...phoneVariants(phone));
    const customerId = req?.customer_id || store.findCustomer(COMPANY, { phone });
    const cust = customerId ? db.prepare('SELECT name, email, doc FROM customers WHERE id = ? AND anonymized_at IS NULL').get(customerId) : null;
    if (!req && !cust) return null;
    row = { name: req?.name || cust?.name || null, email: req?.email || cust?.email || null, doc: req?.doc || cust?.doc || null, customer_id: customerId || null, supplier_id: null };
  } else {
    const s = db.prepare('SELECT * FROM suppliers WHERE company_id = ? AND phone IN (?, ?) ORDER BY updated_at DESC LIMIT 1').get(COMPANY, ...phoneVariants(phone));
    if (!s) return null;
    row = { name: s.contact_name || s.name, email: s.email, doc: s.cnpj, customer_id: null, supplier_id: s.id };
  }
  const id = Number(db.prepare(`INSERT INTO portal_accounts (company_id, audience, name, phone, email, doc, customer_id, supplier_id, active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`).run(COMPANY, audience, row.name, phone, row.email, row.doc, row.customer_id, row.supplier_id, now()).lastInsertRowid);
  // as solicitações antigas desse WhatsApp passam a aparecer em "Meus pedidos"
  db.prepare('UPDATE portal_requests SET account_id = ? WHERE company_id = ? AND audience = ? AND phone IN (?, ?) AND account_id IS NULL').run(id, COMPANY, audience, ...phoneVariants(phone));
  audit(COMPANY, { type: 'system' }, 'portal.conta_criada', 'portal_account', id, { audience });
  return getAccount(id);
}

/** Bloqueios que valem no login e em cada acesso. */
function checkAllowed(a) {
  if (!store.settings().login_enabled) throw fail('LOGIN_DESLIGADO', 'O acesso pelo site está pausado no momento. Fale conosco pelo WhatsApp.', 503);
  if (!a.active) throw fail('ACESSO_BLOQUEADO', 'Este acesso está bloqueado. Fale conosco pelo WhatsApp.', 403);
  if (a.audience === 'fornecedor' && supplierOf(a)?.status === 'bloqueado') throw fail('ACESSO_BLOQUEADO', 'O cadastro desta empresa está bloqueado. Fale com o setor de Compras da SAL.', 403);
}

const notRegistered = (audience) => fail('NAO_CADASTRADO', audience === 'fornecedor'
  ? 'Não encontramos fornecedor cadastrado com este WhatsApp. Use o mesmo número informado no cadastro, ou faça o cadastro em "Seja fornecedor".'
  : 'Não encontramos cadastro com este WhatsApp. Use o número que você informou à SAL, ou abra uma solicitação na Área do cliente.', 404);

function phoneOrFail(v) {
  const p = normPhone(v);
  if (!p) throw fail('TELEFONE_INVALIDO', 'Informe o WhatsApp com DDD, ex.: (65) 99999-0000');
  return p;
}

// ---------------------------------------------------------------- código pelo WhatsApp

/** Passo 1: envia o código. */
export async function requestCode(audienceIn, phoneIn) {
  const audience = throwIf(audienceOf(audienceIn));
  const phone = phoneOrFail(phoneIn);
  if (!store.settings().login_enabled) checkAllowed({ active: 1 });
  const a = findOrCreateAccount(audience, phone);
  if (!a) throw notRegistered(audience);
  checkAllowed(a);
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const t = now();
  db.prepare('UPDATE portal_login_codes SET used_at = ? WHERE account_id = ? AND used_at IS NULL').run(t, a.id);
  const id = Number(db.prepare('INSERT INTO portal_login_codes (account_id, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .run(a.id, sha(`codigo:${a.id}:${code}`), t + CODE_MINUTES * 60, t).lastInsertRowid);
  const area = audience === 'fornecedor' ? 'Área do fornecedor' : 'Área do cliente';
  try {
    await store.sendWhatsapp(phone, `*${code}* é o seu código de acesso à ${area} da SAL.\n\nVale por ${CODE_MINUTES} minutos. Não passe este código para ninguém: a SAL nunca pede o código por telefone.`);
  } catch (err) {
    db.prepare('DELETE FROM portal_login_codes WHERE id = ?').run(id);
    console.error('Portal: código de acesso não enviado:', err.message);
    throw fail('WHATSAPP_FALHOU', 'Não conseguimos enviar o código pelo WhatsApp agora. Tente de novo em instantes, entre com senha (se tiver) ou fale conosco.', 502);
  }
  return { sent: true, phone_hint: phoneHint(phone), expires_in: CODE_MINUTES * 60 };
}

/** Passo 2: confere o código e abre a sessão. */
export function verifyCode(audienceIn, phoneIn, codeIn, meta = {}) {
  const audience = throwIf(audienceOf(audienceIn));
  const phone = phoneOrFail(phoneIn);
  const a = accountByPhone(audience, phone);
  const code = digits(codeIn).slice(0, 6);
  const row = a ? db.prepare('SELECT * FROM portal_login_codes WHERE account_id = ? AND used_at IS NULL ORDER BY id DESC LIMIT 1').get(a.id) : null;
  if (!row || row.expires_at < now()) throw fail('CODIGO_EXPIRADO', 'Código vencido ou não pedido. Peça um novo código.', 400);
  checkAllowed(a);
  const attempts = row.attempts + 1;
  if (!sameHash(row.code_hash, sha(`codigo:${a.id}:${code}`))) {
    db.prepare('UPDATE portal_login_codes SET attempts = ?, used_at = CASE WHEN ? >= ? THEN ? ELSE NULL END WHERE id = ?').run(attempts, attempts, CODE_ATTEMPTS, now(), row.id);
    if (attempts >= CODE_ATTEMPTS) throw fail('CODIGO_BLOQUEADO', 'Código errado muitas vezes. Peça um novo código.', 400);
    throw fail('CODIGO_ERRADO', `Código incorreto. Confira a mensagem no WhatsApp (restam ${CODE_ATTEMPTS - attempts} tentativas).`, 400);
  }
  db.prepare('UPDATE portal_login_codes SET used_at = ?, attempts = ? WHERE id = ?').run(now(), attempts, row.id);
  return openSession(a, 'codigo', meta);
}

// ---------------------------------------------------------------- senha (opcional)

const scrypt = (pw, salt) => crypto.scryptSync(String(pw).normalize('NFC'), salt, 32).toString('hex');
export function hashPassword(pw) { const salt = crypto.randomBytes(16).toString('hex'); return `scrypt$${salt}$${scrypt(pw, salt)}`; }
function checkPassword(pw, stored) {
  const [kind, salt, hash] = String(stored || '').split('$');
  return kind === 'scrypt' && salt && sameHash(hash, scrypt(pw, salt));
}

export function loginPassword(audienceIn, phoneIn, password, meta = {}) {
  const audience = throwIf(audienceOf(audienceIn));
  const phone = phoneOrFail(phoneIn);
  const a = accountByPhone(audience, phone);
  if (a && !a.password_hash) throw fail('SEM_SENHA', 'Este acesso ainda não tem senha. Entre com o código pelo WhatsApp e, se quiser, crie uma senha em "Minha conta".', 400);
  if (!a || !checkPassword(password, a.password_hash)) throw fail('SENHA_ERRADA', 'WhatsApp ou senha não conferem.', 401);
  checkAllowed(a);
  return openSession(a, 'senha', meta);
}

/** Criar ou trocar a senha (logado). Quem já tem senha confirma a atual. */
export function setPassword(a, { password, current } = {}) {
  const pw = String(password || '');
  if (pw.length < 8 || !/[a-zA-Z]/.test(pw) || !/\d/.test(pw)) throw fail('SENHA_FRACA', 'A senha precisa ter pelo menos 8 caracteres, com letras e números.');
  if (pw.length > 200) throw fail('SENHA_LONGA', 'Senha longa demais.');
  if (a.password_hash && !checkPassword(current, a.password_hash)) throw fail('SENHA_ATUAL', 'A senha atual não confere.', 400);
  db.prepare('UPDATE portal_accounts SET password_hash = ? WHERE id = ?').run(hashPassword(pw), a.id);
  audit(COMPANY, { type: 'system' }, 'portal.senha_definida', 'portal_account', a.id, {});
  return accountView(getAccount(a.id));
}

export function removePassword(a, { current } = {}) {
  if (!a.password_hash) return accountView(a);
  if (!checkPassword(current, a.password_hash)) throw fail('SENHA_ATUAL', 'A senha atual não confere.', 400);
  db.prepare('UPDATE portal_accounts SET password_hash = NULL WHERE id = ?').run(a.id);
  return accountView(getAccount(a.id));
}

// ---------------------------------------------------------------- sessão

function openSession(a, method, meta) {
  const token = crypto.randomBytes(32).toString('base64url');
  const t = now();
  db.prepare('INSERT INTO portal_sessions (account_id, token_hash, method, ip, ua, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(a.id, sha(`sessao:${token}`), method, String(meta.ip || '').slice(0, 64) || null, String(meta.ua || '').slice(0, 300) || null, t, t, t + SESSION_DAYS * DAY);
  db.prepare('UPDATE portal_accounts SET last_login_at = ? WHERE id = ?').run(t, a.id);
  db.prepare('DELETE FROM portal_sessions WHERE expires_at < ?').run(t);
  audit(COMPANY, { type: 'system' }, 'portal.login', 'portal_account', a.id, { method });
  return { token, expires_at: t + SESSION_DAYS * DAY, account: accountView(getAccount(a.id)) };
}

/** Conta dona do token (ou erro 401). */
export function sessionAccount(token) {
  const tk = String(token || '');
  const s = tk.length >= 30 && tk.length <= 100 ? db.prepare('SELECT * FROM portal_sessions WHERE token_hash = ?').get(sha(`sessao:${tk}`)) : null;
  if (!s || s.expires_at < now()) throw fail('SESSAO_EXPIRADA', 'Sua sessão terminou. Entre de novo.', 401);
  const a = getAccount(s.account_id);
  if (!a) throw fail('SESSAO_EXPIRADA', 'Sua sessão terminou. Entre de novo.', 401);
  checkAllowed(a);
  if (now() - (s.last_seen_at || 0) > 300) db.prepare('UPDATE portal_sessions SET last_seen_at = ? WHERE id = ?').run(now(), s.id);
  return a;
}

export function logout(token) {
  db.prepare('DELETE FROM portal_sessions WHERE token_hash = ?').run(sha(`sessao:${String(token || '')}`));
  return { ok: true };
}

// ---------------------------------------------------------------- área logada

export function accountView(a) {
  const s = supplierOf(a);
  const st = store.settings();
  return {
    audience: a.audience, name: a.name, first_name: String(a.name || '').split(' ')[0] || null, phone_hint: phoneHint(a.phone), email: a.email,
    has_password: !!a.password_hash, last_login_at: a.last_login_at,
    supplier: s ? { name: s.name, cnpj: s.cnpj, status: s.status, status_label: store.SUPPLIER_STATUSES[s.status] || s.status, categories: JSON.parse(s.categories || '[]') } : null,
    docs_enabled: st.docs_enabled && dbx.connected(),
  };
}

/** Dados para já vir preenchido nos formulários do site. */
export function prefill(a) {
  const last = db.prepare('SELECT name, email, doc FROM portal_requests WHERE account_id = ? ORDER BY created_at DESC LIMIT 1').get(a.id) || {};
  const local = String(a.phone || '').replace(/^55/, '');
  const s = supplierOf(a);
  if (s) return { name: s.name, doc: s.cnpj, contact_name: s.contact_name || a.name, phone: local, email: s.email || a.email };
  return { name: a.name || last.name, phone: local, email: a.email || last.email, doc: a.doc || last.doc };
}

const ownedWhere = (a) => (a.audience === 'fornecedor' && a.supplier_id
  ? { sql: "company_id = ? AND audience = 'fornecedor' AND (account_id = ? OR phone IN (?, ?) OR supplier_id = ?)", args: [COMPANY, a.id, ...phoneVariants(a.phone), a.supplier_id] }
  : { sql: 'company_id = ? AND audience = ? AND (account_id = ? OR phone IN (?, ?))', args: [COMPANY, a.audience, a.id, ...phoneVariants(a.phone)] });

export function myRequests(a) {
  const w = ownedWhere(a);
  return db.prepare(`SELECT r.*, (SELECT author FROM portal_events e WHERE e.request_id = r.id AND e.internal = 0 AND e.author != 'sistema' ORDER BY e.at DESC, e.id DESC LIMIT 1) AS last_author
    FROM portal_requests r WHERE ${w.sql} ORDER BY r.created_at DESC LIMIT 200`).all(...w.args).map((r) => ({
    protocol: r.protocol, type: r.type, label: store.TYPES[r.type]?.label || r.type, icon: store.TYPES[r.type]?.icon || '•',
    status: r.status, status_label: store.STATUSES[r.status], open: store.OPEN_STATUSES.includes(r.status),
    plate: r.plate, summary: r.summary, created_at: r.created_at, updated_at: r.updated_at,
    team_replied: r.last_author === 'equipe' && store.OPEN_STATUSES.includes(r.status),
  }));
}

/** Solicitação do usuário logado, pelo protocolo (ou 404 sem revelar se existe). */
export function myRequest(a, protocol) {
  const m = /^(SOL|FOR)-?(\d{1,9})$/.exec(String(protocol || '').toUpperCase().replace(/\s/g, ''));
  const w = ownedWhere(a);
  const r = m ? db.prepare(`SELECT * FROM portal_requests WHERE protocol = ? AND ${w.sql}`).get(`${m[1]}-${m[2].padStart(6, '0')}`, ...w.args) : null;
  if (!r) throw fail('NAO_ENCONTRADA', 'Solicitação não encontrada.', 404);
  if (!r.account_id) db.prepare('UPDATE portal_requests SET account_id = ? WHERE id = ?').run(a.id, r.id);
  return r;
}

// ---------------------------------------------------------------- documentos (Dropbox)

const SUB_SAL = 'Documentos da SAL';
const subIn = (audience) => (audience === 'fornecedor' ? 'Enviados pelo fornecedor' : 'Enviados pelo cliente');
const cleanName = (v, max = 80) => String(v || '').normalize('NFC').replace(/[\\/<>:"|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, max).trim();

function docsReady() {
  if (!store.settings().docs_enabled) throw fail('DOCS_DESLIGADO', 'A pasta de documentos está desligada no momento.', 503);
  if (!dbx.connected()) throw fail('DOCS_INDISPONIVEL', 'A pasta de documentos ainda não está disponível. Fale conosco pelo WhatsApp.', 503);
}

/** Dono da pasta: fornecedor = a empresa (todos que entram por ela veem a mesma pasta); cliente = a conta. */
function ownerOf(a) {
  const s = a.audience === 'fornecedor' ? supplierOf(a) : null;
  return s ? { kind: 'supplier', id: s.id, supplier: s, audience: 'fornecedor', path: s.dropbox_path } : { kind: 'account', id: a.id, account: a, audience: a.audience, path: a.dropbox_path };
}

function folderName(owner) {
  if (owner.kind === 'supplier') return `Fornecedores/${cleanName(owner.supplier.name) || 'Fornecedor'} - CNPJ ${owner.supplier.cnpj}`;
  const a = owner.account;
  return `Clientes/${cleanName(a.name) || 'Cliente'} - ${String(a.phone || '').slice(-4)} #${a.id}`;
}

/** Garante a pasta (e as duas subpastas) no Dropbox; devolve o caminho. */
export async function ensureFolder(owner) {
  if (owner.path) return owner.path;
  const path = `${store.settings().docs_root}/${folderName(owner)}`;
  await dbx.createFolder(path);
  await dbx.createFolder(`${path}/${subIn(owner.audience)}`);
  await dbx.createFolder(`${path}/${SUB_SAL}`);
  if (owner.kind === 'supplier') db.prepare('UPDATE suppliers SET dropbox_path = ? WHERE id = ?').run(path, owner.id);
  else db.prepare('UPDATE portal_accounts SET dropbox_path = ? WHERE id = ?').run(path, owner.id);
  logDoc(owner, 'pasta', null, path, null);
  owner.path = path;
  return path;
}

function logDoc(owner, action, name, path, size) {
  db.prepare('INSERT INTO portal_doc_log (company_id, account_id, supplier_id, action, name, path, size, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(COMPANY, owner.actorAccountId || (owner.kind === 'account' ? owner.id : null), owner.kind === 'supplier' ? owner.id : null, action, name, path, size, now());
}

const inside = (folder, p) => String(p || '').normalize('NFC').toLowerCase().startsWith(`${folder.normalize('NFC').toLowerCase()}/`);

export async function listDocs(a) {
  docsReady();
  const owner = ownerOf(a);
  const folder = await ensureFolder(owner);
  let entries;
  try { entries = await dbx.list(folder); } catch (err) {
    // a equipe apagou/renomeou a pasta no Dropbox: cria de novo
    if (err.code !== 'DROPBOX_NAO_ENCONTRADO') throw err;
    owner.path = null;
    entries = await dbx.list(await ensureFolder(owner));
  }
  const files = entries.filter((e) => e['.tag'] === 'file' && inside(folder, e.path_display || e.path_lower)).map((e) => {
    const rel = String(e.path_display || '').slice(folder.length + 1);
    const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    return { id: e.id, name: e.name, folder: dir, size: e.size, modified: e.server_modified || e.client_modified, from: dir.toLowerCase().startsWith(subIn(owner.audience).toLowerCase()) ? 'voce' : 'sal' };
  }).sort((x, y) => String(y.modified).localeCompare(String(x.modified)));
  return { folder_label: owner.kind === 'supplier' ? owner.supplier.name : 'Seus documentos', upload_folder: subIn(owner.audience), files, max_files: DOC_MAX_FILES, max_file_mb: DOC_MAX_BYTES / 1024 / 1024 };
}

// Tipos aceitos: foto, PDF, Word/Excel/LibreOffice, texto e XML (nota fiscal)
const OFFICE_EXT = /\.(docx|xlsx|pptx|odt|ods)$/i;
const OLD_OFFICE_EXT = /\.(doc|xls|ppt)$/i;
const TEXT_EXT = /\.(txt|csv|xml)$/i;
export function docKind(name, buf) {
  const m = store.fileKind(buf);
  if (m) return m;
  const n = String(name || '');
  if (OFFICE_EXT.test(n) && buf.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) return 'office';
  if (OLD_OFFICE_EXT.test(n) && buf.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) return 'office';
  if (TEXT_EXT.test(n) && !buf.subarray(0, 8192).includes(0)) return 'texto';
  return null;
}
const DOC_TYPES_MSG = 'envie foto, PDF, Word, Excel, XML ou TXT';

export async function uploadDocs(a, files = []) {
  docsReady();
  if (!files.length) throw fail('SEM_ARQUIVO', 'Escolha pelo menos um arquivo.');
  if (files.length > DOC_MAX_FILES) throw fail('MUITOS_ARQUIVOS', `Envie no máximo ${DOC_MAX_FILES} arquivos de cada vez.`);
  for (const f of files) {
    const nm = String(f.originalname || 'arquivo').slice(0, 60);
    if (f.buffer.length > DOC_MAX_BYTES) throw fail('ARQUIVO_GRANDE', `"${nm}" passa de ${DOC_MAX_BYTES / 1024 / 1024} MB.`);
    if (!f.buffer.length) throw fail('ARQUIVO_VAZIO', `"${nm}" está vazio.`);
    if (!docKind(f.originalname, f.buffer)) throw fail('ARQUIVO_INVALIDO', `"${nm}": ${DOC_TYPES_MSG}.`);
  }
  const owner = { ...ownerOf(a), actorAccountId: a.id };
  const folder = await ensureFolder(owner);
  const sent = [];
  for (const f of files) {
    const original = cleanName(f.originalname, 120) || 'arquivo';
    let res;
    try { res = await dbx.upload(`${folder}/${subIn(owner.audience)}/${original}`, f.buffer); } catch (err) {
      if (err.code !== 'DROPBOX_NAO_ENCONTRADO') throw err;
      owner.path = null; // pasta apagada no Dropbox: recria e tenta de novo
      res = await dbx.upload(`${await ensureFolder(owner)}/${subIn(owner.audience)}/${original}`, f.buffer);
    }
    logDoc(owner, 'envio', res.name || original, res.path_display || null, f.buffer.length);
    sent.push(res.name || original);
  }
  store.notifyStaff({
    event: 'documento', request: null,
    doc: { audience: a.audience, name: owner.kind === 'supplier' ? owner.supplier.name : a.name, files: sent, folder, supplier_id: owner.kind === 'supplier' ? owner.id : null },
  });
  return { sent, ...(await listDocs(a)) };
}

/** Link temporário (4 h) do Dropbox para baixar um arquivo da própria pasta. */
export async function docLink(a, fileId) {
  docsReady();
  const id = String(fileId || '');
  if (!/^id:[A-Za-z0-9_-]{4,64}$/.test(id)) throw fail('NAO_ENCONTRADO', 'Arquivo não encontrado.', 404);
  const owner = { ...ownerOf(a), actorAccountId: a.id };
  if (!owner.path) throw fail('NAO_ENCONTRADO', 'Arquivo não encontrado.', 404);
  let meta;
  try { meta = await dbx.metadata(id); } catch (err) { if (err.code === 'DROPBOX_NAO_ENCONTRADO') throw fail('NAO_ENCONTRADO', 'Arquivo não encontrado.', 404); throw err; }
  if (meta['.tag'] !== 'file' || !inside(owner.path, meta.path_display || meta.path_lower)) throw fail('NAO_ENCONTRADO', 'Arquivo não encontrado.', 404);
  const link = await dbx.tempLink(id);
  logDoc(owner, 'download', meta.name, meta.path_display || null, meta.size || null);
  return { link, name: meta.name };
}

// ---------------------------------------------------------------- equipe

function accountSummary(a) {
  if (!a) return null;
  return { id: a.id, audience: a.audience, name: a.name, phone: a.phone, active: !!a.active, has_password: !!a.password_hash, last_login_at: a.last_login_at, created_at: a.created_at, dropbox_path: a.dropbox_path };
}

/** Acesso ao portal e pasta de documentos, para o detalhe da solicitação no painel. */
export function staffRequestInfo(r) {
  const a = (r.account_id ? getAccount(r.account_id) : null) || (r.phone ? accountByPhone(r.audience, r.phone) : null);
  const s = r.supplier_id ? db.prepare('SELECT id, dropbox_path FROM suppliers WHERE id = ?').get(r.supplier_id) : null;
  return { account: accountSummary(a), folder: s ? s.dropbox_path : a?.dropbox_path || null, folder_kind: s ? 'supplier' : 'account', docs_available: store.settings().docs_enabled && dbx.connected() };
}

export function staffSupplierInfo(s) {
  const accs = db.prepare('SELECT * FROM portal_accounts WHERE company_id = ? AND supplier_id = ? ORDER BY last_login_at DESC').all(COMPANY, s.id).map(accountSummary);
  return { accounts: accs, folder: s.dropbox_path || null, docs_available: store.settings().docs_enabled && dbx.connected() };
}

/** "Criar pasta" no painel: para o fornecedor (empresa) ou para o cliente da solicitação (cria o acesso, se preciso). */
export async function staffEnsureFolder(companyId, actor, { requestId, supplierId }) {
  if (!dbx.connected()) throw fail('DOCS_INDISPONIVEL', 'Conecte o Dropbox em Ajustes › Backup para usar as pastas de documentos.', 400);
  let owner;
  if (supplierId) {
    const s = db.prepare('SELECT * FROM suppliers WHERE id = ? AND company_id = ?').get(Number(supplierId), companyId);
    if (!s) throw fail('NAO_ENCONTRADO', 'Fornecedor não encontrado', 404);
    owner = { kind: 'supplier', id: s.id, supplier: s, audience: 'fornecedor', path: s.dropbox_path };
  } else {
    const r = db.prepare('SELECT * FROM portal_requests WHERE id = ? AND company_id = ?').get(Number(requestId), companyId);
    if (!r) throw fail('NAO_ENCONTRADO', 'Solicitação não encontrada', 404);
    if (r.supplier_id) return staffEnsureFolder(companyId, actor, { supplierId: r.supplier_id });
    if (!r.phone) throw fail('SEM_TELEFONE', 'Esta solicitação não tem WhatsApp (dados anonimizados?).');
    const a = findOrCreateAccount(r.audience, r.phone);
    owner = { kind: 'account', id: a.id, account: a, audience: a.audience, path: a.dropbox_path };
  }
  const path = await ensureFolder(owner);
  audit(companyId, { type: 'user', id: actor.user.id }, 'portal.pasta_criada', owner.kind === 'supplier' ? 'supplier' : 'portal_account', owner.id, { path });
  return { folder: path };
}

export function staffSetAccountActive(companyId, actor, id, active) {
  const a = db.prepare('SELECT * FROM portal_accounts WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!a) throw fail('NAO_ENCONTRADO', 'Acesso não encontrado', 404);
  db.prepare('UPDATE portal_accounts SET active = ? WHERE id = ?').run(active ? 1 : 0, a.id);
  if (!active) db.prepare('DELETE FROM portal_sessions WHERE account_id = ?').run(a.id);
  audit(companyId, { type: 'user', id: actor.user.id }, active ? 'portal.acesso_liberado' : 'portal.acesso_bloqueado', 'portal_account', a.id, {});
  return accountSummary(getAccount(a.id));
}

/** Botão "Testar" em Ajustes: cria a pasta-raiz, grava um LEIA-ME e gera um link (confere as 3 permissões do app). */
export async function testDocs() {
  if (!dbx.connected()) return { ok: false, error: 'O Dropbox não está conectado. Conecte em Ajustes › Backup.' };
  const root = store.settings().docs_root;
  try {
    await dbx.createFolder(root);
    await dbx.createFolder(`${root}/Clientes`);
    await dbx.createFolder(`${root}/Fornecedores`);
    const entries = await dbx.list(root);
    let readme = entries.find((e) => e['.tag'] === 'file' && /^leia-me\.txt$/i.test(e.name));
    if (!readme) {
      readme = await dbx.upload(`${root}/LEIA-ME.txt`, Buffer.from('Pastas do portal do cliente e do fornecedor (site da SAL).\r\n\r\nCada cliente/fornecedor vê só a própria pasta pelo site: pode baixar e enviar arquivos, mas não pode apagar nem renomear.\r\nColoque em "Documentos da SAL" o que ele deve receber. Arquivos enviados por ele chegam em "Enviados pelo cliente" ou "Enviados pelo fornecedor".\r\n', 'utf8'));
    }
    await dbx.tempLink(readme.id);
    return { ok: true, root, folders: entries.filter((e) => e['.tag'] === 'folder').length };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ---------------------------------------------------------------- LGPD

// Anonimizar o cliente no CRM: o acesso dele ao portal é desligado e perde os dados pessoais.
// A pasta no Dropbox fica registrada no histórico (portal_doc_log) para a equipe apagar lá, se for o caso.
anonymizeHooks.push((_companyId, customerId) => {
  // (o gancho de ./store.js roda antes e já apagou o telefone das solicitações: por isso vale o account_id)
  const accs = db.prepare(`SELECT id FROM portal_accounts WHERE customer_id = ?
    UNION SELECT account_id FROM portal_requests WHERE customer_id = ? AND account_id IS NOT NULL`).pluck().all(customerId, customerId);
  for (const id of accs) {
    db.prepare('DELETE FROM portal_sessions WHERE account_id = ?').run(id);
    db.prepare('DELETE FROM portal_login_codes WHERE account_id = ?').run(id);
    db.prepare('UPDATE portal_accounts SET name = NULL, phone = NULL, email = NULL, doc = NULL, password_hash = NULL, active = 0 WHERE id = ?').run(id);
  }
});
