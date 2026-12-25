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
import { normPhone, digits, phoneVariants, isCpf, isCnpj } from '../core/validate.js';
import { sendMail, mailConfigured } from '../core/mailer.js';
import { comEmpresa } from '../core/email-empresa-203.js'; // 203 (P-179b): e-mail do portal com a empresa da conta
import * as store from './store.js';
import { dbx } from './dropbox.js';
import { pessoaCom229 } from '../core/autor-229.js'; // 229 (P-228a)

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

// Fase B.1: a conta passa a ser identificada pelo CPF/CNPJ (o código vai para o WhatsApp ou o e-mail do cadastro).
// Duas pessoas podem ter o mesmo WhatsApp (ex.: quem cuida das locações de uma família ou de várias empresas).
migration('024_portal_login_doc', (d) => {
  d.exec(`DROP INDEX IF EXISTS idx_portal_accounts_phone;
  CREATE INDEX IF NOT EXISTS idx_portal_accounts_phone2 ON portal_accounts(company_id, audience, phone);
  CREATE INDEX IF NOT EXISTS idx_portal_accounts_doc ON portal_accounts(company_id, audience, doc);
  CREATE INDEX IF NOT EXISTS idx_portal_requests_doc ON portal_requests(company_id, audience, doc);`);
});

// Pastas da empresa no Dropbox: guarda também o código da pasta (não muda se a equipe renomear ou mover).
migration('025_portal_pasta_empresa', (d) => {
  if (!hasColumn('portal_accounts', 'dropbox_folder_id')) d.exec('ALTER TABLE portal_accounts ADD COLUMN dropbox_folder_id TEXT');
  if (!hasColumn('suppliers', 'dropbox_folder_id')) d.exec('ALTER TABLE suppliers ADD COLUMN dropbox_folder_id TEXT');
});

// Contatos que vieram só da planilha do sistema antigo: não recebem código até serem confirmados
// (conversa com a SAL por esse WhatsApp, solicitação pelo site com ele, ou liberação do administrador).
// Assim um número antigo, já repassado pela operadora a outra pessoa, não abre a conta de ninguém.
migration('026_portal_contato_confirmado', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS portal_untrusted_contacts (
    company_id INTEGER NOT NULL,
    channel TEXT NOT NULL,               -- whatsapp | email
    value TEXT NOT NULL,
    source TEXT,                         -- importacao
    created_at INTEGER NOT NULL,
    PRIMARY KEY (company_id, channel, value)
  );`);
  if (!hasColumn('portal_login_codes', 'channel')) d.exec('ALTER TABLE portal_login_codes ADD COLUMN channel TEXT');
  const t = Math.floor(Date.now() / 1000);
  const ins = d.prepare("INSERT OR IGNORE INTO portal_untrusted_contacts (company_id, channel, value, source, created_at) VALUES (?, ?, ?, 'importacao', ?)");
  for (const c of d.prepare("SELECT company_id, phone, email FROM customers WHERE source = 'importado'").all()) {
    if (c.phone) ins.run(c.company_id, 'whatsapp', c.phone, t);
    if (c.email) ins.run(c.company_id, 'email', String(c.email).toLowerCase(), t);
  }
  for (const s of d.prepare("SELECT company_id, phone, email FROM suppliers WHERE notes LIKE 'Importado do sistema de locação%'").all()) {
    if (s.phone) ins.run(s.company_id, 'whatsapp', s.phone, t);
    if (s.email) ins.run(s.company_id, 'email', String(s.email).toLowerCase(), t);
  }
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

/** CPF •••.456.789-•• / CNPJ ••.•••.678/0001-•• (só o meio aparece) */
export function docHint(d) {
  const s = String(d || '');
  if (s.length === 11) return `CPF •••.${s.slice(3, 6)}.${s.slice(6, 9)}-••`;
  if (s.length === 14) return `CNPJ ••.•••.${s.slice(5, 8)}/${s.slice(8, 12)}-••`;
  return '';
}

/** a•••o@dominio.com */
export function emailHint(e) {
  const [u, d] = String(e || '').split('@');
  if (!u || !d) return '';
  return `${u[0]}•••${u.length > 2 ? u.slice(-1) : ''}@${d}`;
}

// ---------------------------------------------------------------- contas

const getAccount = (id) => db.prepare('SELECT * FROM portal_accounts WHERE id = ?').get(id);
const accountByPhone = (audience, phone) => db.prepare('SELECT * FROM portal_accounts WHERE company_id = ? AND audience = ? AND phone IN (?, ?) ORDER BY phone = ? DESC, id LIMIT 1').get(COMPANY, audience, ...phoneVariants(phone), phone);
export const supplierOf = (a) => (a?.supplier_id ? db.prepare('SELECT * FROM suppliers WHERE id = ?').get(a.supplier_id) : null);

/** Conta de quem tem esse CPF/CNPJ. */
const accountByDoc = (audience, doc) => db.prepare('SELECT * FROM portal_accounts WHERE company_id = ? AND audience = ? AND doc = ? ORDER BY active DESC, id LIMIT 1').get(COMPANY, audience, doc);

/**
 * O que a SAL tem registrado para esse documento: nome, WhatsApp, e-mail e o vínculo (cliente do CRM / fornecedor).
 * Cliente: o cadastro do CRM vale primeiro (é o que a equipe mantém); depois, as solicitações do site, da mais nova para a mais antiga.
 */
export function recordsFor(audience, doc) {
  if (audience === 'fornecedor') {
    const s = db.prepare('SELECT * FROM suppliers WHERE company_id = ? AND cnpj = ? ORDER BY updated_at DESC LIMIT 1').get(COMPANY, doc);
    return s ? { name: s.contact_name || s.name, phone: normPhone(s.phone), email: s.email || null, customer_id: null, supplier_id: s.id } : null;
  }
  const cust = db.prepare('SELECT id, name, phone, email FROM customers WHERE company_id = ? AND doc = ? AND anonymized_at IS NULL').get(COMPANY, doc);
  const reqs = db.prepare("SELECT name, phone, email, customer_id FROM portal_requests WHERE company_id = ? AND audience = 'cliente' AND doc = ? ORDER BY created_at DESC LIMIT 20").all(COMPANY, doc);
  if (!cust && !reqs.length) {
    // M19: motorista autorizado por um cliente de frota (acesso liberado) entra com o próprio CPF. Sem celular
    // cadastrado a conta existe mesmo assim, para o login explicar "peça para atualizar seu celular".
    const drv = driverContact(doc);
    return drv ? { name: drv.name, phone: drv.phone, email: null, customer_id: null, supplier_id: null } : null;
  }
  const fromReqs = (k) => reqs.find((r) => r[k])?.[k] || null;
  return {
    name: cust?.name || fromReqs('name'), phone: normPhone(cust?.phone) || fromReqs('phone'), email: cust?.email || fromReqs('email'),
    customer_id: cust?.id || fromReqs('customer_id'), supplier_id: null,
  };
}

const samePhone = (a, b) => !!(a && b) && phoneVariants(a).some((v) => phoneVariants(b).includes(v));
/**
 * Motorista com liberação ativa (portais M19, migração 058) para este CPF: o cliente de frota liberou e o perfil
 * "frota" está ativo. DECISÃO DO DONO (dez/2026): o código de acesso do motorista vai SÓ para o celular CADASTRADO
 * dele — o WhatsApp do cadastro de motoristas (customer_drivers.phone) ou, na falta, o do cadastro do CRM com o
 * MESMO CPF (mantido pela equipe). Nunca para um número digitado na hora (solicitações do site) e nunca para o
 * cliente de frota (um celular igual ao do cliente de frota não vale). E-mail só o do CRM do próprio CPF.
 * Devolve null (não é motorista) ou { name, phone (ou null), email, fonte }.
 */
export function driverContact(doc) {
  if (!isCpf(doc) || !hasColumn('customer_drivers', 'portal_access')) return null;
  const rows = db.prepare(`SELECT d.name, d.phone, c.phone AS fleet_phone FROM customer_drivers d
      JOIN customers c ON c.id = d.customer_id AND c.company_id = d.company_id AND c.anonymized_at IS NULL
      JOIN portal_profiles p ON p.company_id = d.company_id AND p.kind = 'frota' AND p.customer_id = d.customer_id AND p.active = 1
    WHERE d.company_id = ? AND d.cpf = ? AND d.active = 1 AND d.portal_access = 1
    ORDER BY d.portal_granted_at DESC`).all(COMPANY, doc);
  if (!rows.length) return null;
  const fleetPhones = rows.map((r) => normPhone(r.fleet_phone)).filter(Boolean);
  const own = (p) => { const n = normPhone(p); return n && !fleetPhones.some((f) => samePhone(f, n)) ? n : null; };
  const fromDriver = rows.map((r) => own(r.phone)).find(Boolean) || null;
  const crm = db.prepare('SELECT phone, email FROM customers WHERE company_id = ? AND doc = ? AND anonymized_at IS NULL').get(COMPANY, doc);
  const fromCrm = fromDriver ? null : own(crm?.phone);
  return { name: rows[0].name, phone: fromDriver || fromCrm || null, email: crm?.email || null, fonte: fromDriver ? 'motorista' : fromCrm ? 'crm' : null };
}
const driverNoPhone = () => fail('MOTORISTA_SEM_CELULAR', 'Não há um celular cadastrado para você como motorista, então nenhum código foi enviado. Peça à empresa (cliente de frota) ou à equipe da SAL para atualizar o seu celular no cadastro de motoristas e tente de novo.', 400);

/**
 * Acha a conta do CPF/CNPJ; se ainda não existe e a pessoa tem relação com a SAL, cria. Senão, null.
 * O WhatsApp e o e-mail da conta acompanham o cadastro da SAL (CRM / fornecedor / última solicitação).
 */
export function findOrCreateAccount(audience, doc) {
  const rec = recordsFor(audience, doc);
  let cur = accountByDoc(audience, doc);
  // conta antiga (criada pelo WhatsApp, sem documento): adota em vez de duplicar
  if (!cur && rec?.phone) {
    cur = db.prepare('SELECT * FROM portal_accounts WHERE company_id = ? AND audience = ? AND doc IS NULL AND phone IN (?, ?) ORDER BY id LIMIT 1').get(COMPANY, audience, ...phoneVariants(rec.phone));
    if (cur) db.prepare('UPDATE portal_accounts SET doc = ? WHERE id = ?').run(doc, cur.id);
  }
  if (cur) {
    if (rec) {
      db.prepare(`UPDATE portal_accounts SET phone = COALESCE(?, phone), email = COALESCE(?, email), name = COALESCE(name, ?),
        customer_id = COALESCE(?, customer_id), supplier_id = COALESCE(?, supplier_id) WHERE id = ?`)
        .run(rec.phone, rec.email, rec.name, rec.customer_id, rec.supplier_id, cur.id);
    }
    linkOldRequests(cur.id, audience, doc);
    return getAccount(cur.id);
  }
  if (!rec) return null;
  const id = Number(db.prepare(`INSERT INTO portal_accounts (company_id, audience, name, phone, email, doc, customer_id, supplier_id, active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`).run(COMPANY, audience, rec.name, rec.phone, rec.email, doc, rec.customer_id, rec.supplier_id, now()).lastInsertRowid);
  linkOldRequests(id, audience, doc);
  audit(COMPANY, { type: 'system' }, 'portal.conta_criada', 'portal_account', id, { audience });
  return getAccount(id);
}

/** As solicitações antigas com esse documento passam a aparecer em "Meus pedidos". */
function linkOldRequests(accountId, audience, doc) {
  db.prepare('UPDATE portal_requests SET account_id = ? WHERE company_id = ? AND audience = ? AND doc = ? AND account_id IS NULL').run(accountId, COMPANY, audience, doc);
}

/** Bloqueios que valem no login e em cada acesso. */
export function checkAllowed(a) {
  if (!store.settings().login_enabled) throw fail('LOGIN_DESLIGADO', 'O acesso pelo site está pausado no momento. Fale conosco pelo WhatsApp.', 503);
  if (!a.active) throw fail('ACESSO_BLOQUEADO', 'Este acesso está bloqueado. Fale conosco pelo WhatsApp.', 403);
  if (a.audience === 'fornecedor' && supplierOf(a)?.status === 'bloqueado') throw fail('ACESSO_BLOQUEADO', 'O cadastro desta empresa está bloqueado. Fale com o setor de Compras da SAL.', 403);
}

export const notRegistered = (audience) => fail('NAO_CADASTRADO', audience === 'fornecedor'
  ? 'Não encontramos fornecedor cadastrado com este CPF/CNPJ. Faça o cadastro em "Seja fornecedor".'
  : 'Não encontramos cadastro com este CPF/CNPJ. Se você ainda não informou seu documento à SAL, abra uma solicitação na Área do cliente informando o CPF ou CNPJ, ou fale conosco pelo WhatsApp.', 404);

export function docOrFail(audience, v) {
  const d = digits(v);
  // fornecedor também pode ser pessoa física (CPF): o cadastro importado do sistema tem os dois
  if (!(isCpf(d) || isCnpj(d))) throw fail('DOCUMENTO_INVALIDO', 'Informe um CPF ou CNPJ válido.');
  return d;
}

// ---------------------------------------------------------------- contatos confirmados

/** Marca contatos vindos da importação como "a confirmar" (não recebem código). */
export function markUntrusted(companyId, channel, value, source = 'importacao') {
  const v = channel === 'email' ? String(value || '').trim().toLowerCase() : normPhone(value);
  if (v) db.prepare('INSERT OR IGNORE INTO portal_untrusted_contacts (company_id, channel, value, source, created_at) VALUES (?, ?, ?, ?, ?)').run(companyId, channel, v, source, now());
}

/** O contato passa a valer (liberado pelo administrador ou confirmado de outro jeito). */
export function markTrusted(companyId, channel, value) {
  if (!value) return;
  if (channel === 'email') db.prepare("DELETE FROM portal_untrusted_contacts WHERE company_id = ? AND channel = 'email' AND value = ?").run(companyId, String(value).trim().toLowerCase());
  else db.prepare("DELETE FROM portal_untrusted_contacts WHERE company_id = ? AND channel = 'whatsapp' AND value IN (?, ?)").run(companyId, ...phoneVariants(normPhone(value) || value));
}

/**
 * O contato pode receber o código? Sim, salvo se veio só da planilha antiga e ainda não foi confirmado.
 * Conta como confirmado: a pessoa já mandou mensagem à SAL por esse WhatsApp, ou usou esse WhatsApp/e-mail numa solicitação do site.
 */
export function contactTrusted(channel, value, companyId = COMPANY) {
  if (!value) return false;
  if (channel === 'email') {
    const e = String(value).trim().toLowerCase();
    if (!db.prepare("SELECT 1 FROM portal_untrusted_contacts WHERE company_id = ? AND channel = 'email' AND value = ?").get(companyId, e)) return true;
    if (db.prepare('SELECT 1 FROM portal_requests WHERE company_id = ? AND lower(email) = ? LIMIT 1').get(companyId, e)) { markTrusted(companyId, 'email', e); return true; }
    return false;
  }
  const vs = phoneVariants(normPhone(value) || value);
  if (!db.prepare("SELECT 1 FROM portal_untrusted_contacts WHERE company_id = ? AND channel = 'whatsapp' AND value IN (?, ?)").get(companyId, ...vs)) return true;
  const talked = db.prepare('SELECT 1 FROM chats c WHERE c.phone IN (?, ?) AND EXISTS (SELECT 1 FROM messages m WHERE m.chat_id = c.id AND m.from_me = 0) LIMIT 1').get(...vs)
    || db.prepare('SELECT 1 FROM portal_requests WHERE company_id = ? AND phone IN (?, ?) LIMIT 1').get(companyId, ...vs);
  if (talked) { markTrusted(companyId, 'whatsapp', value); return true; }
  return false;
}

/**
 * Para onde dá para mandar o código: o WhatsApp e o e-mail do cadastro (mascarados). `to` é interno (nunca vai para a
 * tela). Motorista (M19): só o celular cadastrado dele (driverContact), nunca o da conta vindo de solicitação do site.
 */
function contactOptions(a) {
  const o = [];
  const drv = a.audience === 'cliente' && a.doc ? driverContact(a.doc) : null;
  const phone = drv ? drv.phone : a.phone;
  const email = drv ? drv.email : a.email;
  if (phone && contactTrusted('whatsapp', phone)) o.push({ channel: 'whatsapp', hint: phoneHint(phone), to: phone });
  if (email && mailConfigured() && contactTrusted('email', email)) o.push({ channel: 'email', hint: emailHint(email), to: email });
  if (drv) o.driver = true;
  return o;
}
const publicOptions = (o) => o.map(({ to: _to, ...x }) => x);

function loginAccount(audience, doc) {
  if (!store.settings().login_enabled) checkAllowed({ active: 1 });
  const a = findOrCreateAccount(audience, doc);
  if (!a) throw notRegistered(audience);
  checkAllowed(a);
  return a;
}

// ---------------------------------------------------------------- código pelo WhatsApp ou e-mail

/** Passo 1: CPF/CNPJ → por onde a pessoa pode receber o código (e se tem senha). */
export function loginStart(audienceIn, docIn) {
  const audience = throwIf(audienceOf(audienceIn));
  const a = loginAccount(audience, docOrFail(audience, docIn));
  const options = contactOptions(a);
  if (options.driver && !options.length && !a.password_hash) throw driverNoPhone(); // nada é enviado
  if (!options.length && !a.password_hash) {
    throw fail('SEM_CONTATO', 'Não temos um WhatsApp ou e-mail confirmado no seu cadastro para enviar o código. Peça a liberação do acesso: é rapidinho.', 400);
  }
  return { options: publicOptions(options), has_password: !!a.password_hash, ...(options.driver && !options.length ? { aviso: driverNoPhone().message } : {}) };
}

/** Passo 2: envia o código pelo canal escolhido (whatsapp | email). */
export async function requestCode(audienceIn, docIn, channelIn) {
  const audience = throwIf(audienceOf(audienceIn));
  const a = loginAccount(audience, docOrFail(audience, docIn));
  const options = contactOptions(a);
  const opt = options.find((o) => o.channel === channelIn) || (channelIn ? null : options[0]);
  if (!opt && options.driver && !options.length) throw driverNoPhone();
  if (!opt) {
    throw fail('CANAL_INDISPONIVEL', options.length ? 'Escolha onde receber o código.' : 'Seu cadastro não tem WhatsApp nem e-mail para enviarmos o código. Fale conosco pelo WhatsApp.', 400);
  }
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const t = now();
  db.prepare('UPDATE portal_login_codes SET used_at = ? WHERE account_id = ? AND used_at IS NULL').run(t, a.id);
  const id = Number(db.prepare('INSERT INTO portal_login_codes (account_id, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .run(a.id, sha(`codigo:${a.id}:${code}`), t + CODE_MINUTES * 60, t).lastInsertRowid);
  const area = audience === 'fornecedor' ? 'Área do fornecedor' : 'Área do cliente';
  try {
    if (opt.channel === 'email') {
      await sendMail(comEmpresa(a.company_id, {
        to: opt.to, subject: `${code} é o seu código de acesso à SAL`,
        text: `Olá${a.name ? `, ${String(a.name).split(' ')[0]}` : ''}!\n\nSeu código de acesso à ${area} da SAL é: ${code}\n\nEle vale por ${CODE_MINUTES} minutos. Não passe este código para ninguém: a SAL nunca pede o código por telefone.\n\nSe não foi você que pediu, ignore este e-mail.\n\nSAL Aluguel de Carros`,
      }));
    } else {
      await store.sendWhatsapp(opt.to, `*${code}* é o seu código de acesso à ${area} da SAL.\n\nVale por ${CODE_MINUTES} minutos. Não passe este código para ninguém: a SAL nunca pede o código por telefone.`);
    }
  } catch (err) {
    db.prepare('DELETE FROM portal_login_codes WHERE id = ?').run(id);
    console.error(`Portal: código de acesso não enviado (${opt.channel}):`, err.detail || err.message);
    const other = options.find((o) => o.channel !== opt.channel);
    throw fail(opt.channel === 'email' ? 'EMAIL_FALHOU' : 'WHATSAPP_FALHOU',
      `Não conseguimos enviar o código ${opt.channel === 'email' ? 'por e-mail' : 'pelo WhatsApp'} agora.${other ? ` Tente receber ${other.channel === 'email' ? 'por e-mail' : 'pelo WhatsApp'},` : ' Tente de novo em instantes,'} entre com senha (se tiver) ou fale conosco.`, 502);
  }
  db.prepare('UPDATE portal_login_codes SET channel = ? WHERE id = ?').run(opt.channel, id);
  return { sent: true, channel: opt.channel, hint: opt.hint, expires_in: CODE_MINUTES * 60 };
}

/** Passo 2: confere o código e abre a sessão. */
export function verifyCode(audienceIn, docIn, codeIn, meta = {}) {
  const audience = throwIf(audienceOf(audienceIn));
  const a = accountByDoc(audience, docOrFail(audience, docIn));
  const code = digits(codeIn).slice(0, 6);
  const row = a ? db.prepare('SELECT * FROM portal_login_codes WHERE account_id = ? AND used_at IS NULL ORDER BY id DESC LIMIT 1').get(a.id) : null;
  if (!row || row.expires_at < now()) throw fail('CODIGO_EXPIRADO', 'Código vencido ou não pedido. Peça um novo código.', 400);
  checkAllowed(a);
  const attempts = row.attempts + 1;
  if (!sameHash(row.code_hash, sha(`codigo:${a.id}:${code}`))) {
    db.prepare('UPDATE portal_login_codes SET attempts = ?, used_at = CASE WHEN ? >= ? THEN ? ELSE NULL END WHERE id = ?').run(attempts, attempts, CODE_ATTEMPTS, now(), row.id);
    if (attempts >= CODE_ATTEMPTS) throw fail('CODIGO_BLOQUEADO', 'Código errado muitas vezes. Peça um novo código.', 400);
    throw fail('CODIGO_ERRADO', `Código incorreto. Confira a mensagem que enviamos (restam ${CODE_ATTEMPTS - attempts} tentativas).`, 400);
  }
  db.prepare('UPDATE portal_login_codes SET used_at = ?, attempts = ? WHERE id = ?').run(now(), attempts, row.id);
  return openSession(a, 'codigo', { ...meta, channel: row.channel });
}

// ---------------------------------------------------------------- senha (opcional)

const scrypt = (pw, salt) => crypto.scryptSync(String(pw).normalize('NFC'), salt, 32).toString('hex');
export function hashPassword(pw) { const salt = crypto.randomBytes(16).toString('hex'); return `scrypt$${salt}$${scrypt(pw, salt)}`; }
function checkPassword(pw, stored) {
  const [kind, salt, hash] = String(stored || '').split('$');
  return kind === 'scrypt' && salt && sameHash(hash, scrypt(pw, salt));
}

export function loginPassword(audienceIn, docIn, password, meta = {}) {
  const audience = throwIf(audienceOf(audienceIn));
  const a = accountByDoc(audience, docOrFail(audience, docIn));
  if (a && !a.password_hash) throw fail('SEM_SENHA', 'Este acesso ainda não tem senha. Entre com o código (WhatsApp ou e-mail) e, se quiser, crie uma senha em "Minha conta".', 400);
  if (!a || !checkPassword(password, a.password_hash)) throw fail('SENHA_ERRADA', 'CPF/CNPJ ou senha não conferem.', 401);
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

export function openSession(a, method, meta = {}) {
  const token = crypto.randomBytes(32).toString('base64url');
  const t = now();
  db.prepare('INSERT INTO portal_sessions (account_id, token_hash, method, ip, ua, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(a.id, sha(`sessao:${token}`), method, String(meta.ip || '').slice(0, 64) || null, String(meta.ua || '').slice(0, 300) || null, t, t, t + SESSION_DAYS * DAY);
  db.prepare('UPDATE portal_accounts SET last_login_at = ? WHERE id = ?').run(t, a.id);
  db.prepare('DELETE FROM portal_sessions WHERE expires_at < ?').run(t);
  audit(COMPANY, { type: 'system' }, 'portal.login', 'portal_account', a.id, { method });
  loginNotice(getAccount(a.id), meta.channel || null).catch(() => {});
  return { token, expires_at: t + SESSION_DAYS * DAY, account: accountView(getAccount(a.id)) };
}

const quando = (t) => new Date(t * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(', ', ' às ');

/**
 * Aviso de entrada: vai para os contatos confirmados do cadastro, menos o que acabou de receber o código
 * (quem entrou com o código do WhatsApp recebe o aviso no e-mail, e vice-versa; com senha, nos dois).
 */
async function loginNotice(a, usedChannel) {
  if (!a) return;
  const nome = a.name ? `, ${String(a.name).split(' ')[0]}` : '';
  const area = a.audience === 'fornecedor' ? 'Área do fornecedor' : 'Minha conta';
  const txt = `Sua ${area} no site da SAL foi acessada agora (${quando(now())}).`;
  if (usedChannel !== 'whatsapp' && a.phone && contactTrusted('whatsapp', a.phone)) {
    try { await store.sendWhatsapp(a.phone, `🔐 Olá${nome}! ${txt}\n\nSe não foi você, responda esta mensagem que bloqueamos o acesso.`); } catch (err) { console.warn('Portal: aviso de entrada (WhatsApp) não enviado:', err.message); }
  }
  if (usedChannel !== 'email' && a.email && mailConfigured() && contactTrusted('email', a.email)) {
    try {
      await sendMail(comEmpresa(a.company_id, { to: a.email, subject: 'Aviso de acesso à sua conta na SAL', text: `Olá${nome}!\n\n${txt}\n\nSe não foi você, responda este e-mail ou fale conosco pelo WhatsApp que bloqueamos o acesso.\n\nSAL Aluguel de Carros` }));
    } catch (err) { console.warn('Portal: aviso de entrada (e-mail) não enviado:', err.message); }
  }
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
    audience: a.audience, name: a.name, first_name: String(a.name || '').split(' ')[0] || null, phone_hint: phoneHint(a.phone), email: a.email, doc_hint: docHint(a.doc),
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
  : { sql: 'company_id = ? AND audience = ? AND (account_id = ? OR (doc IS NOT NULL AND doc = ?) OR phone IN (?, ?))', args: [COMPANY, a.audience, a.id, a.doc, ...phoneVariants(a.phone)] });

// 224 (P-223a): a ABERTURA não é resposta. Solicitação aberta pela equipe em nome do cliente (staffCreateRequest grava o
// evento "criada" com autor "equipe") aparecia na conta do site como "Nova resposta da equipe" sem resposta nenhuma.
export function myRequests(a) {
  const w = ownedWhere(a);
  return db.prepare(`SELECT r.*, (SELECT author FROM portal_events e WHERE e.request_id = r.id AND e.internal = 0 AND e.author != 'sistema' AND e.kind != 'criada' ORDER BY e.at DESC, e.id DESC LIMIT 1) AS last_author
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
  return s ? supplierOwner(s) : accountOwner(a);
}
const supplierOwner = (s) => ({ kind: 'supplier', id: s.id, supplier: s, audience: 'fornecedor', path: s.dropbox_path, folderId: s.dropbox_folder_id });
const accountOwner = (a) => ({ kind: 'account', id: a.id, account: a, audience: a.audience, path: a.dropbox_path, folderId: a.dropbox_folder_id });

// ---- pastas da empresa (modo "empresa" do ./dropbox.js)
const companyMode = () => dbx.mode?.() === 'empresa';
const companyRoot = (audience) => (audience === 'fornecedor' ? store.settings().docs_root_fornecedores : store.settings().docs_root_clientes);
/** O caminho guardado ainda vale para o modo atual? (ao trocar de modo, a pasta é procurada de novo) */
const pathOk = (owner, p) => !!p && (companyMode() ? inside(companyRoot(owner.audience), p) : inside(store.settings().docs_root, p));
const ownerDoc = (owner) => (owner.kind === 'supplier' ? owner.supplier.cnpj : owner.account.doc) || null;

// Lista das pastas de 1º nível de cada raiz, guardada por alguns minutos (são centenas de pastas)
const rootCache = new Map();
const ROOT_CACHE_MS = 10 * 60 * 1000;
async function rootFolders(root, { fresh = false } = {}) {
  const c = rootCache.get(root);
  if (!fresh && c && Date.now() - c.at < ROOT_CACHE_MS) return c;
  const list = await dbx.listFolders(root);
  const v = { at: Date.now(), list };
  rootCache.set(root, v);
  return v;
}
export const _clearRootCache = () => rootCache.clear();

/** Pasta cujo nome começa com o CPF/CNPJ (só números), ex.: "12345678000190 - EMPRESA LTDA". */
export async function findDocFolder(root, doc) {
  const re = new RegExp(`^${doc}(?!\\d)`);
  const pick = (list) => list.filter((e) => re.test(String(e.name || '').trim())).sort((x, y) => x.name.length - y.name.length || String(x.name).localeCompare(String(y.name)))[0] || null;
  let c = await rootFolders(root);
  let hit = pick(c.list);
  if (!hit && Date.now() - c.at > 30 * 1000) { c = await rootFolders(root, { fresh: true }); hit = pick(c.list); } // pasta criada há pouco pela equipe
  return hit;
}

async function linkCompanyFolder(owner) {
  const root = companyRoot(owner.audience);
  const doc = ownerDoc(owner);
  let folder = doc ? await findDocFolder(root, doc) : null;
  if (!folder) {
    const nm = cleanName(owner.kind === 'supplier' ? owner.supplier.name : owner.account.name, 90).toUpperCase() || (owner.kind === 'supplier' ? 'FORNECEDOR' : 'CLIENTE');
    const p = doc ? `${root}/${doc} - ${nm}` : `${root}/${nm} - WHATSAPP FINAL ${String(owner.account?.phone || '').slice(-4)} #${owner.id}`;
    folder = (await dbx.createFolder(p)) || (await dbx.metadata(p));
    rootCache.delete(root);
  }
  return { path: folder.path_display || folder.path_lower, id: folder.id || null };
}

/** A pasta guardada sumiu (renomeada/movida pela equipe): acha de novo pelo código da pasta ou pelo CPF/CNPJ. */
async function relocate(owner) {
  if (owner.folderId) {
    try {
      const m = await dbx.metadata(owner.folderId);
      if (m['.tag'] === 'folder' && pathOk(owner, m.path_display)) { saveOwnerFolder(owner, m.path_display, m.id); return owner.path; }
    } catch (err) { if (err.code !== 'DROPBOX_NAO_ENCONTRADO') throw err; }
  }
  owner.path = null;
  owner.folderId = null;
  return ensureFolder(owner);
}

function saveOwnerFolder(owner, path, id) {
  if (owner.kind === 'supplier') db.prepare('UPDATE suppliers SET dropbox_path = ?, dropbox_folder_id = ? WHERE id = ?').run(path, id || null, owner.id);
  else db.prepare('UPDATE portal_accounts SET dropbox_path = ?, dropbox_folder_id = ? WHERE id = ?').run(path, id || null, owner.id);
  owner.path = path;
  owner.folderId = id || null;
}

/** No modo "empresa", com a opção "portal", o site mostra só as duas subpastas do portal (o resto da pasta é da equipe). */
function visible(owner, relDir) {
  if (!companyMode() || store.settings().docs_show === 'tudo') return true;
  const d = String(relDir || '').toLowerCase();
  return [subIn(owner.audience), SUB_SAL].some((x) => d === x.toLowerCase() || d.startsWith(`${x.toLowerCase()}/`));
}

function folderName(owner) {
  if (owner.kind === 'supplier') return `Fornecedores/${cleanName(owner.supplier.name) || 'Fornecedor'} - CNPJ ${owner.supplier.cnpj}`;
  const a = owner.account;
  const tail = a.doc ? `${a.doc.length === 14 ? 'CNPJ' : 'CPF'} final ${a.doc.slice(-4)}` : String(a.phone || '').slice(-4);
  return `Clientes/${cleanName(a.name) || 'Cliente'} - ${tail} #${a.id}`;
}

/** Garante a pasta (e as duas subpastas) no Dropbox; devolve o caminho. */
export async function ensureFolder(owner) {
  if (pathOk(owner, owner.path)) return owner.path;
  let path; let id = null;
  if (companyMode()) ({ path, id } = await linkCompanyFolder(owner));
  else {
    path = `${store.settings().docs_root}/${folderName(owner)}`;
    await dbx.createFolder(path);
  }
  await dbx.createFolder(`${path}/${subIn(owner.audience)}`);
  await dbx.createFolder(`${path}/${SUB_SAL}`);
  saveOwnerFolder(owner, path, id);
  logDoc(owner, 'pasta', null, path, null);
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
  let folder = await ensureFolder(owner);
  let entries;
  try { entries = await dbx.list(folder); } catch (err) {
    // a equipe renomeou/moveu/apagou a pasta no Dropbox: acha de novo (ou cria)
    if (err.code !== 'DROPBOX_NAO_ENCONTRADO') throw err;
    folder = await relocate(owner);
    entries = await dbx.list(folder);
  }
  const files = entries.filter((e) => e['.tag'] === 'file' && inside(folder, e.path_display || e.path_lower)).map((e) => {
    const rel = String(e.path_display || '').slice(folder.length + 1);
    const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    return { id: e.id, name: e.name, folder: dir, size: e.size, modified: e.server_modified || e.client_modified, from: dir.toLowerCase().startsWith(subIn(owner.audience).toLowerCase()) ? 'voce' : 'sal' };
  }).filter((f) => visible(owner, f.folder)).sort((x, y) => String(y.modified).localeCompare(String(x.modified)));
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
      // pasta renomeada/movida/apagada no Dropbox: acha de novo (ou recria) e tenta outra vez
      res = await dbx.upload(`${await relocate(owner)}/${subIn(owner.audience)}/${original}`, f.buffer);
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
  if (!pathOk(owner, owner.path)) throw fail('NAO_ENCONTRADO', 'Arquivo não encontrado.', 404);
  let meta;
  try { meta = await dbx.metadata(id); } catch (err) { if (err.code === 'DROPBOX_NAO_ENCONTRADO') throw fail('NAO_ENCONTRADO', 'Arquivo não encontrado.', 404); throw err; }
  const p = meta.path_display || meta.path_lower || '';
  const rel = inside(owner.path, p) ? p.slice(owner.path.length + 1) : null;
  if (meta['.tag'] !== 'file' || rel === null || !visible(owner, rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '')) throw fail('NAO_ENCONTRADO', 'Arquivo não encontrado.', 404);
  const link = await dbx.tempLink(id);
  logDoc(owner, 'download', meta.name, meta.path_display || null, meta.size || null);
  return { link, name: meta.name };
}

// ---------------------------------------------------------------- equipe

function accountSummary(a) {
  if (!a) return null;
  return { id: a.id, audience: a.audience, name: a.name, doc: a.doc, phone: a.phone, email: a.email, active: !!a.active, has_password: !!a.password_hash, last_login_at: a.last_login_at, created_at: a.created_at, dropbox_path: a.dropbox_path };
}

/** Acesso ao portal e pasta de documentos, para o detalhe da solicitação no painel. */
export function staffRequestInfo(r) {
  const a = (r.account_id ? getAccount(r.account_id) : null) || (r.doc ? accountByDoc(r.audience, r.doc) : null) || (r.phone ? accountByPhone(r.audience, r.phone) : null);
  const s = r.supplier_id ? db.prepare('SELECT id, dropbox_path FROM suppliers WHERE id = ?').get(r.supplier_id) : null;
  return { account: accountSummary(a), folder: s ? s.dropbox_path : a?.dropbox_path || null, folder_kind: s ? 'supplier' : 'account', docs_available: store.settings().docs_enabled && dbx.connected() };
}

export function staffSupplierInfo(s) {
  const accs = db.prepare('SELECT * FROM portal_accounts WHERE company_id = ? AND supplier_id = ? ORDER BY last_login_at DESC').all(COMPANY, s.id).map(accountSummary);
  return { accounts: accs, folder: s.dropbox_path || null, docs_available: store.settings().docs_enabled && dbx.connected() };
}

/** "Criar pasta" no painel: para o fornecedor (empresa) ou para o cliente da solicitação (cria o acesso, se preciso). */
export async function staffEnsureFolder(companyId, actor, { requestId, supplierId }) {
  pessoaCom229(actor, 'solicitacoes.atender', 'cria a pasta de documentos'); // 229 (P-228a): antes só a rota conferia
  if (!dbx.connected()) throw fail('DOCS_INDISPONIVEL', 'Conecte o Dropbox em Ajustes › Backup para usar as pastas de documentos.', 400);
  let owner;
  if (supplierId) {
    const s = db.prepare('SELECT * FROM suppliers WHERE id = ? AND company_id = ?').get(Number(supplierId), companyId);
    if (!s) throw fail('NAO_ENCONTRADO', 'Fornecedor não encontrado', 404);
    owner = supplierOwner(s);
  } else {
    const r = db.prepare('SELECT * FROM portal_requests WHERE id = ? AND company_id = ?').get(Number(requestId), companyId);
    if (!r) throw fail('NAO_ENCONTRADO', 'Solicitação não encontrada', 404);
    if (r.supplier_id) return staffEnsureFolder(companyId, actor, { supplierId: r.supplier_id });
    if (!r.doc && !r.phone) throw fail('SEM_CONTATO', 'Esta solicitação não tem CPF/CNPJ nem WhatsApp (dados anonimizados?).');
    let a = r.doc ? findOrCreateAccount(r.audience, r.doc) : (r.account_id ? getAccount(r.account_id) : null) || accountByPhone(r.audience, r.phone);
    if (!a) {
      // sem CPF/CNPJ: cria o acesso só com o WhatsApp; quando a pessoa entrar com o documento, a conta é adotada
      const id = Number(db.prepare(`INSERT INTO portal_accounts (company_id, audience, name, phone, email, customer_id, active, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?)`).run(COMPANY, r.audience, r.name, r.phone, r.email, r.customer_id, now()).lastInsertRowid);
      db.prepare('UPDATE portal_requests SET account_id = ? WHERE id = ? AND account_id IS NULL').run(id, r.id);
      a = getAccount(id);
    }
    owner = accountOwner(a);
  }
  const path = await ensureFolder(owner);
  audit(companyId, { type: 'user', id: actor.user.id }, 'portal.pasta_criada', owner.kind === 'supplier' ? 'supplier' : 'portal_account', owner.id, { path });
  return { folder: path };
}

export function staffSetAccountActive(companyId, actor, id, active) {
  pessoaCom229(actor, 'solicitacoes.atender', 'libera ou bloqueia acesso ao portal'); // 229 (P-228a): antes só a rota conferia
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
  if (companyMode()) {
    // pastas da empresa: só lê (não cria nada); conta as pastas e quantas já começam com CPF/CNPJ
    const out = { ok: true, mode: 'empresa', roots: [] };
    for (const [label, root] of [['Clientes', store.settings().docs_root_clientes], ['Fornecedores', store.settings().docs_root_fornecedores]]) {
      try {
        const list = (await rootFolders(root, { fresh: true })).list;
        out.roots.push({ label, root, folders: list.length, with_doc: list.filter((e) => /^(\d{11}|\d{14})(?!\d)/.test(String(e.name || '').trim())).length });
      } catch (err) { return { ok: false, error: `${label} (${root}): ${err.message}` }; }
    }
    return out;
  }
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
