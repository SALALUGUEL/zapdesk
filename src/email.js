// ---------------------------------------------------------------------------
// 📧 E-mail dentro da plataforma (migração 076).
// Cada pessoa da equipe cadastra a PRÓPRIA caixa (ex.: fulano@aluguenasal.com.br, hoje na Locaweb) e recebe e envia
// sem sair da plataforma. Todo o histórico (cabeçalhos, corpo texto/HTML) e os anexos ficam guardados aqui.
//  CONTAS (email_accounts): servidor IMAP/SMTP configurável por conta. A senha é digitada pela própria pessoa e fica
//    CIFRADA (encrypt de src/crm/documents.js, AAD "email_conta:<id>"); nunca volta pela API nem vai para log.
//  RECEBIMENTO: imapflow + mailparser. Sincronização incremental por UID na Caixa de entrada e na pasta de Enviados
//    (detectada pelo specialUse \Sent). Primeira vez: só os últimos FIRST_DAYS dias (no máximo FIRST_MAX mensagens por
//    pasta). Automática a cada SYNC_EVERY minutos (setInterval…unref) e sob demanda ("Atualizar"). Uma sincronização por
//    conta por vez; erro de uma conta fica no estado dela e em logIntegration('email_contas'), sem derrubar nada.
//  ENVIO: SMTP da conta da pessoa (nodemailer). Nova, responder, responder a todos, encaminhar (com os anexos do
//    original, se quiser) e anexos novos. A mensagem enviada é gravada no histórico e, se der, copiada na pasta de
//    Enviados do servidor (IMAP APPEND); se a cópia falhar, só fica registrado.
//  ANEXOS: DATA_DIR/email/<empresa>/<conta>/… CIFRADOS (AAD "email:<caminho>"), com sha256. Download sempre como
//    "attachment", nome saneado, sem path traversal.
//  HTML: nunca vai para o DOM principal. É saneado aqui (sem scripts, eventos, formulários, iframes; imagens remotas
//    bloqueadas por padrão) e servido como documento à parte com CSP "sandbox" para um <iframe sandbox> na tela.
//  PRIVACIDADE: cada pessoa só vê as PRÓPRIAS contas e mensagens. O administrador vê quais contas existem e o estado
//    da sincronização (GET /api/email/equipe), mas nunca lê a caixa de outra pessoa nem a senha.
//  COMPARTILHADA (migração 084): o administrador cadastra uma caixa marcada como compartilhada (ex.: contato@…) e escolhe
//    quem acessa (email_account_members). Só essas pessoas leem e respondem; o administrador configura mas só lê se
//    estiver na lista. Cada envio grava quem respondeu (email_messages.sent_by) e vai para a auditoria.
//  PERMISSÃO: email.usar (só pessoas; o Lion nunca lê nem envia e-mails) + lista de membros na compartilhada.
// Documentação: docs/EMAIL.md
// ---------------------------------------------------------------------------
import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import dns from 'node:dns';
import net from 'node:net';
import { db, DATA_DIR } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { isEmail, ValidationError } from './core/validate.js';
import { PermissionError, can } from './core/permissions.js';
import { encrypt, decrypt } from './crm/documents.js';
import { logIntegration, cleanLogMessage } from './core/integracoes-log.js';
import { exigirVer, veCliente } from './crm/carteira-197.js'; // 197: restrição por carteira (leitura)

migration('076_email_contas', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS email_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,                   -- dono da caixa (só ele lê e envia)
    address TEXT NOT NULL,                      -- e-mail (minúsculo)
    display_name TEXT,                          -- nome de exibição no "De:"
    imap_host TEXT NOT NULL, imap_port INTEGER NOT NULL, imap_secure INTEGER NOT NULL DEFAULT 1,
    smtp_host TEXT NOT NULL, smtp_port INTEGER NOT NULL, smtp_secure INTEGER NOT NULL DEFAULT 1,
    username TEXT NOT NULL,                     -- usuário de login (normalmente o próprio e-mail)
    password_enc TEXT,                          -- senha CIFRADA (base64), AAD email_conta:<id>; nunca volta pela API
    signature TEXT,                             -- assinatura (texto) sugerida ao escrever
    active INTEGER NOT NULL DEFAULT 1,          -- 0 = desligada (senha apagada, histórico mantido)
    sync_state TEXT NOT NULL DEFAULT 'nunca',   -- nunca | sincronizando | ok | erro
    last_sync_at INTEGER, last_ok_at INTEGER,
    last_error TEXT, last_error_at INTEGER,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ux_email_acc ON email_accounts(company_id, user_id, address);
  CREATE INDEX IF NOT EXISTS idx_email_acc_user ON email_accounts(company_id, user_id);
  CREATE TABLE IF NOT EXISTS email_folders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    account_id INTEGER NOT NULL REFERENCES email_accounts(id),
    role TEXT NOT NULL,                         -- inbox | sent
    path TEXT NOT NULL,                         -- nome da pasta no servidor (ex.: INBOX, INBOX.Sent, Enviados)
    uidvalidity TEXT,
    last_uid INTEGER NOT NULL DEFAULT 0,        -- último UID já gravado (sincronização incremental)
    last_sync_at INTEGER,
    UNIQUE (account_id, role)
  );
  CREATE TABLE IF NOT EXISTS email_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    account_id INTEGER NOT NULL REFERENCES email_accounts(id),
    user_id INTEGER NOT NULL,
    folder TEXT NOT NULL,                       -- inbox | sent
    folder_path TEXT,                           -- pasta no servidor
    uid INTEGER,                                -- UID no servidor (NULL = enviada daqui e ainda não vista no servidor)
    message_id TEXT, in_reply_to TEXT, refs TEXT,
    thread_id TEXT NOT NULL,                    -- conversa (raiz das referências ou assunto)
    subject TEXT,
    from_addr TEXT, from_name TEXT,
    to_json TEXT, cc_json TEXT, bcc_json TEXT, reply_to TEXT,
    date INTEGER NOT NULL,
    text_body TEXT, html_body TEXT, snippet TEXT,
    seen INTEGER NOT NULL DEFAULT 0,
    direction TEXT NOT NULL,                    -- entrada | saida
    customer_id INTEGER,                        -- cliente do CRM pelo endereço (opcional)
    has_attachments INTEGER NOT NULL DEFAULT 0,
    size INTEGER,
    status TEXT NOT NULL DEFAULT 'recebida',    -- recebida | enviada
    appended INTEGER NOT NULL DEFAULT 0,        -- enviada: 1 = copiada na pasta de Enviados do servidor
    note TEXT,                                  -- observação (ex.: cópia em Enviados falhou)
    created_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ux_email_msg_uid ON email_messages(account_id, folder, uid) WHERE uid IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_email_msg_thread ON email_messages(account_id, thread_id, date);
  CREATE INDEX IF NOT EXISTS idx_email_msg_mid ON email_messages(account_id, message_id);
  CREATE INDEX IF NOT EXISTS idx_email_msg_date ON email_messages(account_id, date);
  CREATE INDEX IF NOT EXISTS idx_email_msg_customer ON email_messages(company_id, customer_id);
  CREATE TABLE IF NOT EXISTS email_attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    account_id INTEGER NOT NULL,
    message_id INTEGER NOT NULL REFERENCES email_messages(id),
    filename TEXT NOT NULL,
    mime TEXT,
    size INTEGER NOT NULL DEFAULT 0,
    path TEXT,                                  -- relativo a DATA_DIR (email/<empresa>/<conta>/…); NULL = grande demais
    sha256 TEXT,
    content_id TEXT,                            -- imagem embutida (cid:)
    inline INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_email_att_msg ON email_attachments(message_id);`);
});

// 084: caixa COMPARTILHADA (ex.: contato@…) — o administrador cadastra e escolhe quem acessa; cada resposta guarda quem
// respondeu (sent_by). Contas pessoais continuam privadas (shared = 0).
migration('084_email_compartilhada', (d) => {
  const cols = (t) => d.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  if (!cols('email_accounts').includes('shared')) d.exec('ALTER TABLE email_accounts ADD COLUMN shared INTEGER NOT NULL DEFAULT 0');
  if (!cols('email_messages').includes('sent_by')) d.exec('ALTER TABLE email_messages ADD COLUMN sent_by INTEGER'); // quem enviou pela plataforma
  d.exec(`
  CREATE TABLE IF NOT EXISTS email_account_members (
    company_id INTEGER NOT NULL,
    account_id INTEGER NOT NULL REFERENCES email_accounts(id),
    user_id INTEGER NOT NULL,                   -- pessoa que pode ler e responder pela caixa compartilhada
    added_by INTEGER,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (account_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS idx_email_mem_user ON email_account_members(company_id, user_id);`);
});

// ========================================================================== CONSTANTES
export const SYNC_EVERY = 3;                       // minutos
export const FIRST_DAYS = 90;                      // primeira sincronização: últimos 90 dias
export const FIRST_MAX = 500;                      // … e no máximo 500 mensagens por pasta
const BATCH = 200;                                 // mensagens por pasta por rodada (o resto vai na próxima)
const MAX_SOURCE = 40 * 1024 * 1024;               // mensagem maior que isso não é baixada inteira
const MAX_ATT_STORE = 30 * 1024 * 1024;            // anexo recebido maior que isso não é guardado
export const MAX_UPLOAD = 20 * 1024 * 1024;        // anexo enviado (cada)
export const MAX_UPLOAD_TOTAL = 25 * 1024 * 1024;  // soma dos anexos de uma mensagem enviada
const MAX_RECIPIENTS = 50;
const SYNC_TIMEOUT = 4 * 60 * 1000;
const DIR = path.join(DATA_DIR, 'email');
export const IMAP_PORTS = { 993: 'SSL/TLS', 143: 'STARTTLS' };
export const SMTP_PORTS = { 465: 'SSL/TLS', 587: 'STARTTLS', 25: 'STARTTLS', 2525: 'STARTTLS' };
/** Sugestão (editável) para quem usa o e-mail hospedado na Locaweb — conforme a central de ajuda da Locaweb. */
export const LOCAWEB = { label: 'Locaweb (e-mail hospedado)', imap_host: 'email-ssl.com.br', imap_port: 993, smtp_host: 'email-ssl.com.br', smtp_port: 465, note: 'Usuário = o e-mail completo; senha = a mesma do webmail.' };

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const notFound = (msg = 'Não encontrado') => fail('NAO_ENCONTRADO', msg, 404);
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const oneLine = (v, max = 200) => { const s = String(v ?? '').replace(/[\r\n\0]+/g, ' ').trim(); return s ? s.slice(0, max) : ''; };
const json = (v, fb = null) => { try { return JSON.parse(v ?? 'null') ?? fb; } catch { return fb; } };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const lower = (s) => String(s || '').trim().toLowerCase();

// Dependências trocáveis nos testes (cliente IMAP e SMTP falsos; nada de rede real).
let deps = { imap: realImap, smtp: realSmtp, parse: null };
export function _setEmailDeps(d) { deps = { ...deps, ...d }; }
export function _resetEmailDeps() { deps = { imap: realImap, smtp: realSmtp, parse: null }; }

// ========================================================================== QUEM PODE
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe usam o e-mail. O Lion não lê nem envia e-mails.');
  if (!can(actor, 'email.usar')) throw new PermissionError('Sem permissão: usar o E-mail na plataforma (peça ao administrador a permissão "E-mail")');
  return actor.user;
}
function isAdmin(actor) {
  return actor?.type === 'user' && (actor.user?.role === 'admin' || actor.user?.is_superadmin || can(actor, 'integracoes.gerenciar'));
}
const isMember = (accountId, userId) => !!db.prepare('SELECT 1 FROM email_account_members WHERE account_id = ? AND user_id = ?').get(accountId, userId);
/** Pode ler e responder: conta pessoal = só o dono; compartilhada = só quem está na lista de membros. */
const canRead = (a, u) => (a.shared ? isMember(a.id, u.id) : a.user_id === u.id);
/** Pode configurar: conta pessoal = o dono; compartilhada = o administrador (mesmo sem ser membro, sem ler mensagens). */
const canManage = (a, u, actor) => (a.shared ? isAdmin(actor) : a.user_id === u.id);
/** Trecho SQL "contas que esta pessoa pode ler" (alias a; parâmetro @u). */
const READABLE = "((a.shared = 0 AND a.user_id = @u) OR (a.shared = 1 AND EXISTS (SELECT 1 FROM email_account_members x WHERE x.account_id = a.id AND x.user_id = @u)))";
/**
 * Conta que a pessoa pode usar (mode 'usar' = ler/enviar; 'gerenciar' = configurar; 'sincronizar' = qualquer dos dois).
 * Sem acesso, outra pessoa ou outra empresa = "não encontrada" (não revela que existe).
 */
function ownAccount(cid, actor, id, mode = 'usar') {
  const u = human(actor);
  const a = db.prepare('SELECT * FROM email_accounts WHERE id = ? AND company_id = ?').get(Number(id), cid);
  const ok = a && (mode === 'gerenciar' ? canManage(a, u, actor) : mode === 'sincronizar' ? (canRead(a, u) || canManage(a, u, actor)) : canRead(a, u));
  if (!ok) throw notFound('Conta de e-mail não encontrada');
  return a;
}
function ownMessage(cid, actor, id) {
  const u = human(actor);
  const m = db.prepare('SELECT * FROM email_messages WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!m) throw notFound('Mensagem não encontrada');
  const a = db.prepare('SELECT * FROM email_accounts WHERE id = ? AND company_id = ?').get(m.account_id, cid);
  if (!a || !canRead(a, u) || (!a.shared && m.user_id !== u.id)) throw notFound('Mensagem não encontrada');
  return m;
}
const userName = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(id) || null : null);

// ========================================================================== CONTAS
const HOST_RE = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
function cleanHost(v, label) {
  const h = lower(v);
  if (!h) throw fail('SERVIDOR', `Informe o servidor ${label}`);
  if (net.isIP(h) || !HOST_RE.test(h) || /\.(local|localhost|internal|lan|home|corp)$/.test(h)) throw fail('SERVIDOR', `Servidor ${label} inválido (use o nome do servidor, ex.: ${LOCAWEB.imap_host})`);
  return h;
}
function cleanPort(v, allowed, label) {
  const p = Number(v);
  if (!allowed[p]) throw fail('PORTA', `Porta ${label} inválida (use ${Object.keys(allowed).join(', ')})`);
  return p;
}
const passBlob = (id, pass) => encrypt(Buffer.from(String(pass), 'utf8'), `email_conta:${id}`).toString('base64');
function readPass(a) {
  if (!a.password_enc) return '';
  try { return decrypt(Buffer.from(a.password_enc, 'base64'), `email_conta:${a.id}`).toString('utf8'); } catch { return ''; }
}
/** Conta para a tela: NUNCA inclui a senha (só se existe). */
export function accountShape(a) {
  return {
    id: a.id, address: a.address, display_name: a.display_name,
    imap_host: a.imap_host, imap_port: a.imap_port, imap_security: IMAP_PORTS[a.imap_port] || '',
    smtp_host: a.smtp_host, smtp_port: a.smtp_port, smtp_security: SMTP_PORTS[a.smtp_port] || '',
    username: a.username, has_password: !!a.password_enc, signature: a.signature || '',
    active: !!a.active, sync_state: a.sync_state, syncing: running.has(a.id), last_sync_at: a.last_sync_at, last_ok_at: a.last_ok_at,
    last_error: a.last_error, last_error_at: a.last_error_at, created_at: a.created_at, updated_at: a.updated_at,
    shared: !!a.shared,
  };
}
const membersOf = (accountId) => db.prepare('SELECT m.user_id AS id, u.name FROM email_account_members m LEFT JOIN users u ON u.id = m.user_id WHERE m.account_id = ? ORDER BY u.name').all(accountId);
function cleanAccount(b, cur = null) {
  const v = {};
  if (!cur || b.address !== undefined) {
    v.address = lower(b.address);
    if (!isEmail(v.address) || v.address.length > 160) throw fail('EMAIL', 'E-mail inválido');
  }
  if (!cur || b.display_name !== undefined) v.display_name = oneLine(b.display_name, 80).replace(/["<>]/g, '') || null;
  if (!cur || b.imap_host !== undefined) v.imap_host = cleanHost(b.imap_host, 'de entrada (IMAP)');
  if (!cur || b.imap_port !== undefined) { v.imap_port = cleanPort(b.imap_port ?? 993, IMAP_PORTS, 'IMAP'); v.imap_secure = v.imap_port === 993 ? 1 : 0; }
  if (!cur || b.smtp_host !== undefined) v.smtp_host = cleanHost(b.smtp_host, 'de saída (SMTP)');
  if (!cur || b.smtp_port !== undefined) { v.smtp_port = cleanPort(b.smtp_port ?? 465, SMTP_PORTS, 'SMTP'); v.smtp_secure = v.smtp_port === 465 ? 1 : 0; }
  if (!cur || b.username !== undefined) v.username = oneLine(b.username, 160) || v.address || cur?.address;
  if (b.signature !== undefined) v.signature = String(b.signature ?? '').replace(/\r/g, '').slice(0, 2000) || null;
  return v;
}
/** Contas que a pessoa usa: as pessoais dela e as compartilhadas em que está na lista. */
export function listMyAccounts(cid, actor) {
  const u = human(actor);
  const admin = isAdmin(actor);
  return db.prepare(`SELECT a.* FROM email_accounts a WHERE a.company_id = @cid AND ${READABLE} ORDER BY a.shared, a.active DESC, a.id`).all({ cid, u: u.id })
    .map((a) => ({ ...accountShape(a), can_manage: canManage(a, u, actor), ...(a.shared && admin ? { members: membersOf(a.id) } : {}) }));
}
/** Administrador: todas as caixas compartilhadas, com a lista de quem acessa (sem mensagens). */
export function sharedAccounts(cid, actor) {
  human(actor);
  if (!isAdmin(actor)) throw new PermissionError('Só o administrador configura as caixas compartilhadas.');
  return db.prepare('SELECT * FROM email_accounts WHERE company_id = ? AND shared = 1 ORDER BY active DESC, address').all(cid)
    .map((a) => ({ ...accountShape(a), can_manage: true, members: membersOf(a.id) }));
}
/** Pessoas da empresa que podem entrar na lista de uma caixa compartilhada (com aviso de quem não tem "E-mail"). */
export function memberCandidates(cid, actor) {
  if (!isAdmin(actor)) throw new PermissionError('Só o administrador configura as caixas compartilhadas.');
  return db.prepare('SELECT id, name, role, permissions, is_superadmin FROM users WHERE COALESCE(company_id, 1) = ? AND COALESCE(active, 1) = 1 ORDER BY name').all(cid)
    .map((x) => ({ id: x.id, name: x.name, has_perm: can({ type: 'user', user: x }, 'email.usar') }));
}
/** Troca a lista de quem acessa a caixa compartilhada (só administrador). */
export function setMembers(cid, actor, id, list) {
  const u = human(actor);
  const a = ownAccount(cid, actor, id, 'gerenciar');
  if (!a.shared) throw fail('PESSOAL', 'Conta pessoal não tem lista de acesso: só o dono lê.');
  const ids = [...new Set((Array.isArray(list) ? list : String(list ?? '').split(',')).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  const ok = new Set(db.prepare(`SELECT id FROM users WHERE COALESCE(company_id, 1) = ? AND COALESCE(active, 1) = 1 AND id IN (${ids.map(() => '?').join(',') || 'NULL'})`).pluck().all(cid, ...ids));
  const bad = ids.filter((x) => !ok.has(x));
  if (bad.length) throw fail('MEMBRO', 'Pessoa inválida na lista (de outra empresa ou desativada)');
  const before = new Set(membersOf(a.id).map((m) => m.id));
  db.transaction(() => {
    db.prepare('DELETE FROM email_account_members WHERE account_id = ?').run(a.id);
    const ins = db.prepare('INSERT INTO email_account_members (company_id, account_id, user_id, added_by, created_at) VALUES (?, ?, ?, ?, ?)');
    for (const x of ids) ins.run(cid, a.id, x, u.id, now());
  })();
  audit(cid, { type: 'user', id: u.id }, 'email.compartilhada_membros', 'email_account', a.id, { incluidos: ids.filter((x) => !before.has(x)), retirados: [...before].filter((x) => !ids.includes(x)) });
  return { ...accountShape(db.prepare('SELECT * FROM email_accounts WHERE id = ?').get(a.id)), can_manage: true, members: membersOf(a.id) };
}
export function createAccount(cid, actor, b = {}) {
  const u = human(actor);
  const shared = truthy(b.shared);
  if (shared && !isAdmin(actor)) throw new PermissionError('Só o administrador cadastra caixa compartilhada.');
  const v = cleanAccount(b);
  const pass = String(b.password ?? '');
  if (!pass) throw fail('SENHA', 'Digite a senha da sua conta de e-mail');
  if (pass.length > 300) throw fail('SENHA', 'Senha longa demais');
  if (db.prepare('SELECT 1 FROM email_accounts WHERE company_id = ? AND user_id = ? AND address = ?').get(cid, u.id, v.address)) throw fail('DUPLICADA', 'Você já cadastrou esta conta');
  if (shared && db.prepare('SELECT 1 FROM email_accounts WHERE company_id = ? AND shared = 1 AND address = ?').get(cid, v.address)) throw fail('DUPLICADA', 'Esta caixa compartilhada já está cadastrada');
  const t = now();
  const id = db.transaction(() => {
    const r = db.prepare(`INSERT INTO email_accounts (company_id, user_id, address, display_name, imap_host, imap_port, imap_secure, smtp_host, smtp_port, smtp_secure, username, signature, shared, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, u.id, v.address, v.display_name, v.imap_host, v.imap_port, v.imap_secure, v.smtp_host, v.smtp_port, v.smtp_secure, v.username, v.signature ?? null, shared ? 1 : 0, t, t);
    const nid = Number(r.lastInsertRowid);
    db.prepare('UPDATE email_accounts SET password_enc = ? WHERE id = ?').run(passBlob(nid, pass), nid);
    return nid;
  })();
  audit(cid, { type: 'user', id: u.id }, shared ? 'email.compartilhada_criar' : 'email.conta_criar', 'email_account', id, { servidor: v.imap_host });
  if (shared && b.members !== undefined) return setMembers(cid, actor, id, b.members);
  const acc = db.prepare('SELECT * FROM email_accounts WHERE id = ?').get(id);
  return { ...accountShape(acc), can_manage: true, ...(shared ? { members: [] } : {}) };
}
export function updateAccount(cid, actor, id, b = {}) {
  const a = ownAccount(cid, actor, id, 'gerenciar');
  const v = cleanAccount(b, a);
  if (v.address && v.address !== a.address && db.prepare('SELECT 1 FROM email_accounts WHERE company_id = ? AND user_id = ? AND address = ? AND id <> ?').get(cid, a.user_id, v.address, a.id)) throw fail('DUPLICADA', 'Você já cadastrou esta conta');
  const sets = Object.keys(v).map((k) => `${k} = @${k}`);
  const pass = String(b.password ?? '');
  if (pass) { if (pass.length > 300) throw fail('SENHA', 'Senha longa demais'); sets.push('password_enc = @password_enc', 'active = 1'); v.password_enc = passBlob(a.id, pass); }
  if (!sets.length) return accountShape(a);
  db.prepare(`UPDATE email_accounts SET ${sets.join(', ')}, updated_at = @t WHERE id = @id`).run({ ...v, t: now(), id: a.id });
  audit(cid, { type: 'user', id: actor.user.id }, 'email.conta_alterar', 'email_account', a.id, { campos: Object.keys(v).filter((k) => k !== 'password_enc'), senha_trocada: !!pass });
  return accountShape(db.prepare('SELECT * FROM email_accounts WHERE id = ?').get(a.id));
}
/** Desliga a conta: apaga a senha e para a sincronização. O histórico e os anexos ficam. */
export function disableAccount(cid, actor, id) {
  const a = ownAccount(cid, actor, id, 'gerenciar');
  db.prepare("UPDATE email_accounts SET active = 0, password_enc = NULL, sync_state = 'nunca', updated_at = ? WHERE id = ?").run(now(), a.id);
  audit(cid, { type: 'user', id: actor.user.id }, 'email.conta_desligar', 'email_account', a.id, null);
  return accountShape(db.prepare('SELECT * FROM email_accounts WHERE id = ?').get(a.id));
}
/** Visão do administrador: quais contas existem e o estado. Sem senha, sem mensagens. */
export function teamAccounts(cid, actor) {
  if (!isAdmin(actor)) throw new PermissionError('Só o administrador vê as contas de e-mail da equipe (sem acesso às mensagens).');
  return db.prepare(`SELECT a.id, a.address, a.active, a.shared, (SELECT COUNT(*) FROM email_account_members x WHERE x.account_id = a.id) AS members, a.sync_state, a.last_sync_at, a.last_ok_at, a.last_error, a.last_error_at, a.imap_host, a.created_at, u.name AS user_name, u.id AS user_id
    FROM email_accounts a LEFT JOIN users u ON u.id = a.user_id WHERE a.company_id = ? ORDER BY u.name, a.address`).all(cid)
    .map((r) => ({ ...r, active: !!r.active, shared: !!r.shared, syncing: running.has(r.id) }));
}

// ========================================================================== CONEXÕES REAIS
const PRIVATE = [/^127\./, /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^169\.254\./, /^0\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^::1$/, /^f[cd]/i, /^fe80/i, /^::ffff:(127|10|192\.168|169\.254)\./i];
/** Evita usar o servidor de e-mail para alcançar a rede interna (o host é digitado pelo usuário). */
async function assertPublicHost(host) {
  const list = await dns.promises.lookup(host, { all: true });
  if (!list.length || list.some((x) => PRIVATE.some((re) => re.test(x.address)))) throw Object.assign(new Error('Servidor aponta para um endereço interno; use o servidor de e-mail do seu provedor'), { code: 'HOST_INTERNO' });
}
async function realImap(cfg) {
  const { ImapFlow } = await import('imapflow');
  await assertPublicHost(cfg.host);
  const c = new ImapFlow({
    host: cfg.host, port: cfg.port, secure: cfg.secure, doSTARTTLS: cfg.secure ? undefined : true,
    auth: { user: cfg.user, pass: cfg.pass }, logger: false, disableAutoIdle: true,
    connectionTimeout: 20000, greetingTimeout: 15000, socketTimeout: 90000,
  });
  c.on('error', () => { /* tratado no comando que falhou */ });
  return {
    connect: () => c.connect(),
    logout: async () => { try { await c.logout(); } catch { try { c.close(); } catch { /* já fechado */ } } },
    listFolders: async () => (await c.list()).map((x) => ({ path: x.path, specialUse: x.specialUse || null })),
    openFolder: async (p) => { const lock = await c.getMailboxLock(p); return { uidValidity: String(c.mailbox?.uidValidity ?? ''), release: () => lock.release() }; },
    searchUids: async (q) => (await c.search(q.since ? { since: q.since } : { uid: `${q.fromUid}:*` }, { uid: true })) || [],
    fetchMeta: async (uids) => {
      const out = [];
      for await (const m of c.fetch(uids.join(','), { uid: true, flags: true, size: true }, { uid: true })) out.push({ uid: m.uid, size: m.size, flags: [...(m.flags || [])] });
      return out;
    },
    fetchSource: async (uid) => (await c.fetchOne(String(uid), { source: true }, { uid: true }))?.source || null,
    append: (p, raw, flags) => c.append(p, raw, flags),
  };
}
async function realSmtp(cfg) {
  const nodemailer = (await import('nodemailer')).default;
  await assertPublicHost(cfg.host);
  return nodemailer.createTransport({
    host: cfg.host, port: cfg.port, secure: cfg.secure, requireTLS: !cfg.secure,
    auth: { user: cfg.user, pass: cfg.pass }, connectionTimeout: 20000, greetingTimeout: 15000, socketTimeout: 60000,
    disableFileAccess: true, disableUrlAccess: true,
  });
}
const imapCfg = (a) => ({ host: a.imap_host, port: a.imap_port, secure: !!a.imap_secure, user: a.username, pass: readPass(a) });
const smtpCfg = (a) => ({ host: a.smtp_host, port: a.smtp_port, secure: !!a.smtp_secure, user: a.username, pass: readPass(a) });

/** Mensagem de erro curta, em português, sem segredo. */
export function friendlyError(err) {
  const code = String(err?.code || '');
  const m = String(err?.responseText || err?.response || err?.message || err || '');
  if (err?.authenticationFailed || code === 'EAUTH' || /auth|login|credential|senha|password/i.test(m)) return 'Usuário ou senha recusados pelo servidor de e-mail';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'Servidor de e-mail não encontrado (confira o nome)';
  if (code === 'ECONNREFUSED') return 'O servidor recusou a conexão (confira o servidor e a porta)';
  if (/TIMEOUT|ETIMEDOUT|ESOCKET/i.test(code) || /timeout|tempo esgotado/i.test(m)) return 'Tempo esgotado ao falar com o servidor de e-mail';
  if (code === 'HOST_INTERNO') return m;
  if (/certificate|self.signed|TLS|SSL/i.test(m)) return 'Falha na conexão segura (SSL/TLS) com o servidor';
  return cleanLogMessage(m).slice(0, 200) || 'Erro ao falar com o servidor de e-mail';
}
const withTimeout = (p, ms, msg) => {
  let t;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(Object.assign(new Error(msg), { code: 'ETIMEDOUT' })), ms); t.unref?.(); })]).finally(() => clearTimeout(t));
};

/** Testa IMAP (login e pastas) e SMTP (login). Não grava mensagens. */
export async function testAccount(cid, actor, id) {
  const a = ownAccount(cid, actor, id, 'gerenciar');
  if (!a.password_enc) throw fail('SENHA', 'A conta está sem senha: digite a senha e salve antes de testar');
  const out = { imap: { ok: false }, smtp: { ok: false } };
  let client;
  try {
    client = await deps.imap(imapCfg(a));
    await withTimeout(client.connect(), 30000, 'timeout');
    const folders = await client.listFolders();
    const sent = folders.find((f) => String(f.specialUse || '').toLowerCase() === '\\sent');
    out.imap = { ok: true, detail: `Entrou. ${folders.length} pasta(s)${sent ? `; Enviados = ${sent.path}` : '; pasta de Enviados não identificada'}` };
  } catch (err) { out.imap = { ok: false, detail: friendlyError(err) }; } finally { if (client) await client.logout().catch(() => {}); }
  try {
    const tr = await deps.smtp(smtpCfg(a));
    await withTimeout(tr.verify(), 30000, 'timeout');
    out.smtp = { ok: true, detail: 'Entrou no servidor de envio' };
  } catch (err) { out.smtp = { ok: false, detail: friendlyError(err) }; }
  out.ok = out.imap.ok && out.smtp.ok;
  logIntegration(cid, 'email_contas', out.ok, out.ok ? `Conta #${a.id}: teste de conexão OK` : `Conta #${a.id}: teste falhou (${!out.imap.ok ? `entrada: ${out.imap.detail}` : ''}${!out.imap.ok && !out.smtp.ok ? '; ' : ''}${!out.smtp.ok ? `saída: ${out.smtp.detail}` : ''})`, { actor: 'usuario' });
  if (!out.imap.ok) db.prepare("UPDATE email_accounts SET sync_state = 'erro', last_error = ?, last_error_at = ? WHERE id = ?").run(out.imap.detail, now(), a.id);
  return out;
}

// ========================================================================== ARQUIVOS
/** Nome de arquivo seguro (sem pastas, sem caracteres de controle, sem aspas). */
export function safeName(name, fallback = 'anexo') {
  let s = String(name ?? '').normalize('NFC').replace(/[\u0000-\u001f\u007f"\\/:*?<>|]+/g, '_').replace(/^[.\s_]+/, '').trim();
  if (!s) s = fallback;
  if (s.length > 150) { const ext = path.extname(s).slice(0, 12); s = s.slice(0, 150 - ext.length) + ext; }
  return s;
}
function storeAttachment(cid, accountId, msgId, buf) {
  const rel = path.posix.join('email', String(cid), String(accountId), `${msgId}-${crypto.randomBytes(10).toString('hex')}.bin`);
  const full = path.join(DATA_DIR, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, encrypt(buf, `email:${rel}`));
  return { rel, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
}
function readAttachment(att) {
  if (!att.path) throw notFound('Este anexo não foi guardado (grande demais)');
  const rel = path.posix.normalize(String(att.path));
  if (!rel.startsWith(`email/${att.company_id}/${att.account_id}/`) || rel.includes('..')) throw notFound('Anexo não encontrado');
  const full = path.join(DATA_DIR, rel);
  if (!full.startsWith(path.join(DATA_DIR, 'email') + path.sep) || !fs.existsSync(full)) throw notFound('Arquivo do anexo não encontrado');
  return decrypt(fs.readFileSync(full), `email:${rel}`);
}
function saveAttachments(cid, accountId, msgId, list) {
  const ins = db.prepare('INSERT INTO email_attachments (company_id, account_id, message_id, filename, mime, size, path, sha256, content_id, inline, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  let n = 0;
  for (const x of list || []) {
    const buf = Buffer.isBuffer(x.content) ? x.content : Buffer.from(x.content || '');
    const big = buf.length > MAX_ATT_STORE;
    const st = big ? { rel: null, sha256: null } : storeAttachment(cid, accountId, msgId, buf);
    const cidRef = x.contentId || x.cid ? String(x.contentId || x.cid).replace(/^<|>$/g, '').slice(0, 200) : null;
    ins.run(cid, accountId, msgId, safeName(x.filename, x.contentType?.startsWith('image/') ? 'imagem' : 'anexo'), oneLine(x.contentType || 'application/octet-stream', 100).toLowerCase(), buf.length, st.rel, st.sha256, cidRef, x.contentDisposition === 'inline' || x.related ? 1 : 0, now());
    n++;
  }
  return n;
}

// ========================================================================== CONVERSA E CLIENTE
export const normSubject = (s) => String(s || '').replace(/^\s*((re|res|fw|fwd|enc|encaminhado|rv)\s*(\[\d+\])?\s*:\s*)+/i, '').replace(/\s+/g, ' ').trim().toLowerCase();
const cleanId = (s) => { const v = String(s || '').trim(); return v ? (v.startsWith('<') ? v : `<${v}>`).slice(0, 300) : null; };
const refList = (r) => (Array.isArray(r) ? r : String(r || '').split(/\s+/)).map(cleanId).filter(Boolean).slice(-50);
/**
 * Conversa da mensagem: se alguma referência (In-Reply-To/References) já está gravada nesta conta, usa a conversa dela;
 * senão a raiz das referências; senão o próprio Message-ID; sem nada disso, o assunto normalizado.
 */
export function threadFor(accountId, { message_id, in_reply_to, refs, subject }) {
  const cands = [...new Set([in_reply_to, ...refs].filter(Boolean))];
  if (cands.length) {
    const hit = db.prepare(`SELECT thread_id FROM email_messages WHERE account_id = ? AND message_id IN (${cands.map(() => '?').join(',')}) ORDER BY id LIMIT 1`).get(accountId, ...cands);
    if (hit) return hit.thread_id;
  }
  if (message_id) {
    const child = db.prepare('SELECT thread_id FROM email_messages WHERE account_id = ? AND (in_reply_to = ? OR instr(refs, ?) > 0) LIMIT 1').get(accountId, message_id, message_id);
    if (child) return child.thread_id;
  }
  return refs[0] || in_reply_to || message_id || `assunto:${normSubject(subject) || '(sem assunto)'}`;
}
/** Cliente do CRM pelo e-mail (mesma empresa; não anonimizado). */
export function customerByEmail(cid, addr) {
  const e = lower(addr);
  if (!isEmail(e)) return null;
  try {
    const c = db.prepare('SELECT id FROM customers WHERE company_id = ? AND lower(email) = ? AND anonymized_at IS NULL ORDER BY id LIMIT 1').pluck().get(cid, e);
    if (c) return c;
    return db.prepare("SELECT customer_id FROM customer_identities WHERE company_id = ? AND channel = 'email' AND lower(value) = ? LIMIT 1").pluck().get(cid, e) || null;
  } catch { return null; }
}
const addrList = (v) => (v?.value || (Array.isArray(v) ? v.flatMap((x) => x.value || []) : [])).map((x) => ({ address: lower(x.address), name: oneLine(x.name, 120) })).filter((x) => x.address);
const snippetOf = (text) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, 180);

/**
 * Grava uma mensagem recebida do servidor (bruta, RFC 822). Devolve o id ou null se já existia.
 * Exportada para os testes (parse + gravação + anexos + conversa).
 */
export async function ingestRaw(acc, folder, folderPath, uid, raw, flags = []) {
  const parse = deps.parse || (await import('mailparser')).simpleParser;
  const p = await parse(raw, { skipImageLinks: true, skipTextLinks: true });
  const message_id = cleanId(p.messageId);
  const in_reply_to = cleanId(Array.isArray(p.inReplyTo) ? p.inReplyTo[0] : p.inReplyTo);
  const refs = refList(p.references);
  if (message_id) {
    const same = db.prepare('SELECT id, uid FROM email_messages WHERE account_id = ? AND folder = ? AND message_id = ?').get(acc.id, folder, message_id);
    if (same) { // já gravada (ex.: enviada daqui e copiada em Enviados): só liga ao UID do servidor
      if (same.uid == null && uid != null) db.prepare('UPDATE email_messages SET uid = ?, folder_path = ?, appended = 1 WHERE id = ?').run(uid, folderPath, same.id);
      return null;
    }
  }
  if (uid != null && db.prepare('SELECT 1 FROM email_messages WHERE account_id = ? AND folder = ? AND uid = ?').get(acc.id, folder, uid)) return null;
  const from = addrList(p.from)[0] || { address: '', name: '' };
  const to = addrList(p.to); const cc = addrList(p.cc); const bcc = addrList(p.bcc);
  const direction = folder === 'sent' ? 'saida' : 'entrada';
  const other = direction === 'entrada' ? [from] : [...to, ...cc];
  let customer_id = null;
  for (const x of other) { if (x.address && x.address !== acc.address) { customer_id = customerByEmail(acc.company_id, x.address); if (customer_id) break; } }
  const text = typeof p.text === 'string' ? p.text.slice(0, 1_000_000) : '';
  const html = typeof p.html === 'string' ? p.html.slice(0, 3_000_000) : null;
  const date = p.date instanceof Date && !Number.isNaN(p.date.getTime()) ? Math.floor(p.date.getTime() / 1000) : now();
  const subject = oneLine(p.subject, 500);
  const seen = direction === 'saida' || [...(flags || [])].some((f) => String(f).toLowerCase() === '\\seen') ? 1 : 0;
  const atts = (p.attachments || []).filter((x) => x && (x.content || x.size));
  const id = db.transaction(() => {
    const thread_id = threadFor(acc.id, { message_id, in_reply_to, refs, subject });
    const r = db.prepare(`INSERT INTO email_messages (company_id, account_id, user_id, folder, folder_path, uid, message_id, in_reply_to, refs, thread_id, subject, from_addr, from_name, to_json, cc_json, bcc_json, reply_to,
        date, text_body, html_body, snippet, seen, direction, customer_id, has_attachments, size, status, appended, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      acc.company_id, acc.id, acc.user_id, folder, folderPath, uid ?? null, message_id, in_reply_to, refs.join(' ') || null, thread_id, subject, from.address, from.name,
      JSON.stringify(to), JSON.stringify(cc), JSON.stringify(bcc), addrList(p.replyTo)[0]?.address || null,
      date, text, html, snippetOf(text || (html ? html.replace(/<[^>]+>/g, ' ') : '')), seen, direction, customer_id, atts.some((x) => !x.related) ? 1 : 0, Buffer.isBuffer(raw) ? raw.length : null,
      direction === 'saida' ? 'enviada' : 'recebida', folder === 'sent' ? 1 : 0, now());
    const mid = Number(r.lastInsertRowid);
    saveAttachments(acc.company_id, acc.id, mid, atts);
    return mid;
  })();
  return id;
}

// ========================================================================== SINCRONIZAÇÃO
const running = new Set();
async function ensureFolders(client, acc) {
  const list = await client.listFolders();
  const inbox = list.find((f) => String(f.specialUse || '').toLowerCase() === '\\inbox') || list.find((f) => String(f.path).toUpperCase() === 'INBOX') || { path: 'INBOX' };
  const sent = list.find((f) => String(f.specialUse || '').toLowerCase() === '\\sent')
    || list.find((f) => /^(inbox[./])?(sent|sent items|sent messages|enviados|enviadas|itens enviados|mensagens enviadas)$/i.test(String(f.path)));
  const up = db.prepare(`INSERT INTO email_folders (company_id, account_id, role, path) VALUES (?, ?, ?, ?)
    ON CONFLICT(account_id, role) DO UPDATE SET path = excluded.path, last_uid = CASE WHEN email_folders.path = excluded.path THEN email_folders.last_uid ELSE 0 END,
      uidvalidity = CASE WHEN email_folders.path = excluded.path THEN email_folders.uidvalidity ELSE NULL END`);
  up.run(acc.company_id, acc.id, 'inbox', inbox.path);
  if (sent) up.run(acc.company_id, acc.id, 'sent', sent.path);
  return db.prepare('SELECT * FROM email_folders WHERE account_id = ? ORDER BY role').all(acc.id);
}
async function syncFolder(client, acc, f, stats) {
  const box = await client.openFolder(f.path);
  try {
    let last = f.last_uid || 0;
    if (f.uidvalidity && box.uidValidity && String(box.uidValidity) !== String(f.uidvalidity)) last = 0; // pasta recriada: recomeça (duplicadas são puladas pelo Message-ID)
    let uids = await client.searchUids(last ? { fromUid: last + 1 } : { since: new Date(Date.now() - FIRST_DAYS * 86400000) });
    uids = [...new Set((uids || []).map(Number))].filter((u) => u > last).sort((x, y) => x - y);
    if (!last && uids.length > FIRST_MAX) uids = uids.slice(-FIRST_MAX);
    const batch = uids.slice(0, BATCH);
    const meta = batch.length ? await client.fetchMeta(batch) : [];
    meta.sort((x, y) => x.uid - y.uid);
    const save = db.prepare('UPDATE email_folders SET last_uid = ?, uidvalidity = ?, last_sync_at = ? WHERE id = ?');
    for (const m of meta) {
      if (m.size && m.size > MAX_SOURCE) {
        stats.skipped++;
      } else {
        const raw = await client.fetchSource(m.uid);
        if (raw) { try { if (await ingestRaw(acc, f.role, f.path, m.uid, raw, m.flags)) stats.new++; } catch (err) { stats.failed++; stats.lastErr = err; } }
      }
      last = Math.max(last, m.uid);
      save.run(last, box.uidValidity || f.uidvalidity, now(), f.id);
    }
    save.run(last, box.uidValidity || f.uidvalidity, now(), f.id);
    stats.pending += Math.max(0, uids.length - batch.length);
  } finally { box.release(); }
}
/** Sincroniza UMA conta (entrada e enviados). Nunca lança: o resultado vai no estado da conta. */
export async function syncAccount(accountId) {
  const acc = db.prepare('SELECT * FROM email_accounts WHERE id = ?').get(Number(accountId));
  if (!acc || !acc.active || !acc.password_enc) return { ok: false, skipped: true };
  if (running.has(acc.id)) return { ok: false, busy: true };
  running.add(acc.id);
  db.prepare("UPDATE email_accounts SET sync_state = 'sincronizando' WHERE id = ?").run(acc.id);
  const stats = { new: 0, skipped: 0, failed: 0, pending: 0 };
  let client;
  try {
    await withTimeout((async () => {
      client = await deps.imap(imapCfg(acc));
      await client.connect();
      const folders = await ensureFolders(client, acc);
      for (const f of folders) await syncFolder(client, acc, f, stats);
    })(), SYNC_TIMEOUT, 'Tempo esgotado na sincronização');
    const t = now();
    db.prepare("UPDATE email_accounts SET sync_state = 'ok', last_sync_at = ?, last_ok_at = ?, last_error = ?, last_error_at = ? WHERE id = ?")
      .run(t, t, stats.failed ? `${stats.failed} mensagem(ns) não puderam ser lidas` : null, stats.failed ? t : null, acc.id);
    if (stats.new || stats.failed) logIntegration(acc.company_id, 'email_contas', !stats.failed, `Conta #${acc.id}: ${stats.new} mensagem(ns) nova(s)${stats.failed ? `, ${stats.failed} com erro` : ''}`);
    return { ok: true, ...stats, lastErr: undefined };
  } catch (err) {
    const msg = friendlyError(err);
    db.prepare("UPDATE email_accounts SET sync_state = 'erro', last_sync_at = ?, last_error = ?, last_error_at = ? WHERE id = ?").run(now(), msg, now(), acc.id);
    logIntegration(acc.company_id, 'email_contas', false, `Conta #${acc.id}: ${msg}`, { dedupe: 3600 });
    return { ok: false, error: msg, ...stats, lastErr: undefined };
  } finally {
    running.delete(acc.id);
    if (client) await client.logout().catch(() => {});
  }
}
export async function syncNow(cid, actor, id) {
  const a = ownAccount(cid, actor, id, 'sincronizar');
  if (!a.active || !a.password_enc) throw fail('DESLIGADA', 'A conta está desligada ou sem senha');
  return syncAccount(a.id);
}
let timer = null;
let cycle = false;
/** Roda todas as contas ativas, uma de cada vez. */
export async function syncAll() {
  if (cycle) return;
  cycle = true;
  try {
    const ids = db.prepare('SELECT id FROM email_accounts WHERE active = 1 AND password_enc IS NOT NULL ORDER BY COALESCE(last_sync_at, 0)').pluck().all();
    for (const id of ids) { try { await syncAccount(id); } catch { /* syncAccount já registra */ } }
  } catch { /* tabela ainda não criada etc. */ } finally { cycle = false; }
}
export function startEmailSync() {
  if (timer) return;
  timer = setInterval(() => { syncAll(); }, SYNC_EVERY * 60 * 1000);
  timer.unref?.();
  setTimeout(() => { syncAll(); }, 45000).unref?.();
}

// ========================================================================== LEITURA
const msgShape = (m, atts = null) => ({
  id: m.id, account_id: m.account_id, folder: m.folder, direction: m.direction, status: m.status,
  subject: m.subject, from_addr: m.from_addr, from_name: m.from_name, to: json(m.to_json, []), cc: json(m.cc_json, []), bcc: m.direction === 'saida' ? json(m.bcc_json, []) : [],
  reply_to: m.reply_to, date: m.date, seen: !!m.seen, snippet: m.snippet, has_attachments: !!m.has_attachments, customer_id: m.customer_id,
  message_id: m.message_id, thread_id: m.thread_id, appended: !!m.appended, note: m.note, sent_by: m.sent_by ?? null, sent_by_name: m.sent_by ? userName(m.sent_by) : null,
  ...(atts ? { text: m.text_body || '', has_html: !!m.html_body, remote_images: !!m.html_body && /(<img\b[^>]*\ssrc\s*=\s*["']?\s*https?:|url\s*\(\s*["']?\s*https?:|\sbackground\s*=\s*["']?\s*https?:)/i.test(m.html_body), attachments: atts } : {}),
});
const attShape = (a) => ({ id: a.id, filename: a.filename, mime: a.mime, size: a.size, inline: !!a.inline, stored: !!a.path });
export function listThreads(cid, actor, accountId, q = {}) {
  const a = ownAccount(cid, actor, accountId);
  const me = actor.user.id;
  const where = ['account_id = @acc'];
  const p = { acc: a.id };
  if (q.pasta === 'entrada') where.push("thread_id IN (SELECT thread_id FROM email_messages WHERE account_id = @acc AND folder = 'inbox')");
  if (q.pasta === 'enviados') where.push("thread_id IN (SELECT thread_id FROM email_messages WHERE account_id = @acc AND folder = 'sent')");
  if (q.pasta === 'nao_lidas') where.push("thread_id IN (SELECT thread_id FROM email_messages WHERE account_id = @acc AND seen = 0)");
  const term = txt(q.q, 120);
  if (term) {
    p.like = `%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    where.push(`thread_id IN (SELECT thread_id FROM email_messages WHERE account_id = @acc AND (subject LIKE @like ESCAPE '\\' OR from_addr LIKE @like ESCAPE '\\' OR from_name LIKE @like ESCAPE '\\' OR to_json LIKE @like ESCAPE '\\' OR cc_json LIKE @like ESCAPE '\\' OR text_body LIKE @like ESCAPE '\\'))`);
  }
  const limit = Math.min(100, Math.max(1, Number(q.limite) || 50));
  const page = Math.max(0, Number(q.pagina) || 0);
  const rows = db.prepare(`SELECT thread_id, MAX(date) AS last, COUNT(*) AS n, SUM(CASE WHEN seen = 0 THEN 1 ELSE 0 END) AS unread, MAX(has_attachments) AS att, MAX(id) AS any_id
    FROM email_messages WHERE ${where.join(' AND ')} GROUP BY thread_id ORDER BY last DESC LIMIT ${limit + 1} OFFSET ${page * limit}`).all(p);
  const lastMsg = db.prepare('SELECT * FROM email_messages WHERE account_id = ? AND thread_id = ? ORDER BY date DESC, id DESC LIMIT 1');
  const firstSubj = db.prepare("SELECT subject FROM email_messages WHERE account_id = ? AND thread_id = ? AND subject <> '' ORDER BY date, id LIMIT 1");
  const people = db.prepare("SELECT DISTINCT CASE WHEN direction = 'entrada' THEN COALESCE(NULLIF(from_name, ''), from_addr) ELSE NULL END FROM email_messages WHERE account_id = ? AND thread_id = ?");
  return {
    has_more: rows.length > limit,
    list: rows.slice(0, limit).map((r) => {
      const m = lastMsg.get(a.id, r.thread_id);
      return { thread_id: r.thread_id, message_id: m.id, subject: firstSubj.get(a.id, r.thread_id)?.subject || m.subject || '', last: r.last, count: r.n, unread: r.unread, has_attachments: !!r.att,
        people: people.pluck().all(a.id, r.thread_id).filter(Boolean).slice(0, 4), last_from: m.direction === 'saida' ? (!a.shared || m.sent_by === me ? 'Você' : (userName(m.sent_by) || a.address)) : (m.from_name || m.from_addr), snippet: m.snippet, direction: m.direction, customer_id: m.customer_id };
    }),
  };
}
export function threadOf(cid, actor, messageId) {
  const m = ownMessage(cid, actor, messageId);
  const acc = db.prepare('SELECT address, shared FROM email_accounts WHERE id = ?').get(m.account_id);
  const list = db.prepare('SELECT * FROM email_messages WHERE account_id = ? AND thread_id = ? ORDER BY date, id').all(m.account_id, m.thread_id);
  const atts = db.prepare('SELECT * FROM email_attachments WHERE message_id = ? ORDER BY id');
  let customer = null;
  const custId = list.map((x) => x.customer_id).find(Boolean);
  if (custId) { try { customer = db.prepare('SELECT id, name FROM customers WHERE id = ? AND company_id = ?').get(custId, cid) || null; } catch { customer = null; } }
  if (customer && !veCliente(cid, actor, customer.id)) customer = null; // 197: o e-mail a pessoa já vê; o vínculo com a ficha de outra carteira, não
  const me = actor.user.id;
  return { thread_id: m.thread_id, account_id: m.account_id, shared: !!acc?.shared, account_address: acc?.address, customer,
    messages: list.map((x) => ({ ...msgShape(x, atts.all(x.id).filter((a) => !a.inline || !a.content_id).map(attShape)), by_me: x.direction === 'saida' && (!acc?.shared || x.sent_by === me) })) };
}
export function setSeen(cid, actor, messageId, seen = true, wholeThread = false) {
  const m = ownMessage(cid, actor, messageId);
  if (wholeThread) db.prepare('UPDATE email_messages SET seen = ? WHERE account_id = ? AND thread_id = ?').run(seen ? 1 : 0, m.account_id, m.thread_id);
  else db.prepare('UPDATE email_messages SET seen = ? WHERE id = ?').run(seen ? 1 : 0, m.id);
  return { ok: true };
}
export function unreadCount(cid, actor) {
  const u = human(actor);
  return db.prepare(`SELECT COUNT(*) FROM email_messages m JOIN email_accounts a ON a.id = m.account_id WHERE m.company_id = @cid AND a.company_id = @cid AND ${READABLE}
    AND (a.shared = 1 OR m.user_id = @u) AND m.seen = 0 AND m.folder = 'inbox' AND a.active = 1`).pluck().get({ cid, u: u.id });
}
export function attachmentFile(cid, actor, attId) {
  const u = human(actor);
  const a = db.prepare(`SELECT x.* FROM email_attachments x JOIN email_messages m ON m.id = x.message_id JOIN email_accounts a ON a.id = m.account_id
    WHERE x.id = @id AND x.company_id = @cid AND a.company_id = @cid AND ${READABLE} AND (a.shared = 1 OR m.user_id = @u)`).get({ id: Number(attId), cid, u: u.id });
  if (!a) throw notFound('Anexo não encontrado');
  return { buffer: readAttachment(a), name: safeName(a.filename), mime: a.mime };
}
/**
 * E-mails trocados com um cliente do CRM — só das caixas que a PRÓPRIA pessoa lê (as pessoais dela e as compartilhadas
 * em que está na lista). Caixa pessoal de outra pessoa nunca entra.
 */
export function customerEmails(cid, actor, customerId) {
  const u = human(actor);
  exigirVer(cid, actor, customerId); // 197: e-mails do cliente de outra carteira (bloco da ficha)
  return db.prepare(`SELECT m.*, a.address AS account_address, a.shared AS account_shared FROM email_messages m JOIN email_accounts a ON a.id = m.account_id
    WHERE m.company_id = @cid AND a.company_id = @cid AND m.customer_id = @c AND ${READABLE} AND (a.shared = 1 OR m.user_id = @u) ORDER BY m.date DESC LIMIT 100`)
    .all({ cid, c: Number(customerId), u: u.id })
    .map((m) => ({ ...msgShape(m), account_address: m.account_address, shared: !!m.account_shared, by_me: m.direction === 'saida' && (!m.account_shared || m.sent_by === u.id) }));
}
/** Para a linha do tempo do CRM 360: só título e data, das caixas que a pessoa lê; sem permissão "E-mail" = nada. */
export function customerEmailEvents(cid, actor, customerId) {
  if (actor?.type !== 'user' || !actor.user?.id || !can(actor, 'email.usar')) return [];
  try { return customerEmails(cid, actor, customerId).slice(0, 50).map((m) => ({ id: m.id, account_id: m.account_id, at: m.date, direction: m.direction, subject: m.subject || '(sem assunto)' })); } catch { return []; }
}

// ========================================================================== HTML SANEADO
const DROP_PAIRED = ['script', 'iframe', 'object', 'embed', 'applet', 'frameset', 'frame', 'noscript', 'noembed', 'noframes', 'template', 'svg', 'math', 'xml', 'title', 'textarea', 'select', 'button', 'audio', 'video', 'canvas', 'portal'];
const DROP_TAG_RE = /<\/?\s*(script|iframe|object|embed|applet|frameset|frame|noscript|noembed|noframes|template|svg|math|xml|title|textarea|select|option|button|audio|video|source|track|canvas|portal|meta|link|base|form|input|keygen|isindex|html|body|head|style|param|dialog)\b[^>]*>/gi;
const decodeEntities = (s) => String(s).replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16) || 32)).replace(/&#(\d+);?/g, (_, d) => String.fromCodePoint(Number(d) || 32)).replace(/&colon;/gi, ':').replace(/&tab;|&newline;/gi, '').replace(/&amp;/gi, '&');
const scheme = (v) => decodeEntities(v).replace(/[\u0000-\u0020\u007f-\u009f]+/g, '').toLowerCase();
const SAFE_DATA_IMG = /^data:image\/(png|jpe?g|gif|webp|bmp);base64,[a-z0-9+/=\s]+$/i;
function cleanCss(css, images) {
  let s = String(css || '').replace(/\/\*[\s\S]*?\*\//g, '');
  s = s.replace(/@import[^;]*;?/gi, '').replace(/expression\s*\(/gi, 'x(').replace(/behavior\s*:/gi, 'x:').replace(/-moz-binding\s*:/gi, 'x:').replace(/javascript\s*:/gi, '');
  s = s.replace(/url\s*\(\s*(['"]?)(.*?)\1\s*\)/gi, (m, q, u) => {
    const v = scheme(u);
    if (SAFE_DATA_IMG.test(v)) return m;
    if (images && /^https?:\/\//.test(v)) return `url("${u.replace(/["\\]/g, '')}")`;
    return 'none';
  });
  return s.replace(/<\/?style/gi, '');
}
const ATTR_RE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const qa = (v) => String(v).replace(/&(?!(?:[a-z]+|#\d+|#x[0-9a-f]+);)/gi, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function cleanAttrs(tag, attrs, opt, st) {
  const out = [];
  let m;
  ATTR_RE.lastIndex = 0;
  while ((m = ATTR_RE.exec(attrs))) {
    const name = m[1].toLowerCase();
    const raw = m[2] ?? m[3] ?? m[4] ?? '';
    if (name.startsWith('on') || /^(srcdoc|formaction|action|xmlns|xlink:|http-equiv|ping|dynsrc|lowsrc|contenteditable|autofocus|data-|is$|form$|nonce|integrity|referrerpolicy)/.test(name)) continue;
    if (name === 'href') {
      const v = scheme(raw);
      if (/^(https?:|mailto:|tel:|#)/.test(v)) out.push(`href="${qa(raw.trim())}"`);
      continue;
    }
    if (name === 'src' || name === 'background' || name === 'poster') {
      const v = scheme(raw);
      if (v.startsWith('cid:')) {
        const data = opt.cid?.[raw.trim().slice(4).replace(/^<|>$/g, '')];
        if (data) out.push(`${name}="${data}"`);
        continue;
      }
      if (SAFE_DATA_IMG.test(v)) { out.push(`${name}="${qa(raw.trim())}"`); continue; }
      if (/^https?:\/\//.test(v)) {
        if (opt.images) out.push(`${name}="${qa(raw.trim())}"`);
        else st.blocked++;
      }
      continue;
    }
    if (name === 'srcset') { if (opt.images && !/javascript|data:/i.test(scheme(raw))) out.push(`srcset="${qa(raw)}"`); else if (raw) st.blocked++; continue; }
    if (name === 'style') { out.push(`style="${qa(cleanCss(decodeEntities(raw), opt.images))}"`); continue; }
    if (name === 'target' || name === 'rel') continue;
    if (!/^[a-z][a-z0-9:-]*$/.test(name)) continue;
    out.push(m[2] === undefined && m[3] === undefined && m[4] === undefined ? name : `${name}="${qa(raw)}"`);
  }
  if (tag === 'a') out.push('target="_blank"', 'rel="noopener noreferrer"');
  return out.length ? ` ${out.join(' ')}` : '';
}
/**
 * Saneia o HTML de um e-mail: sem scripts, eventos (on*), formulários, iframes/objetos, links javascript:, <base>/<meta>;
 * imagens remotas só com images=true (senão contam em "blocked"); imagens embutidas (cid:) viram data: se fornecidas.
 * É uma camada; a outra é servir o resultado com CSP "sandbox" (sem scripts) num <iframe sandbox>.
 */
export function sanitizeHtml(input, opt = {}) {
  const st = { blocked: 0 };
  let h = String(input || '').replace(/\0/g, '');
  h = h.replace(/<!--[\s\S]*?(-->|$)/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '').replace(/<\?[\s\S]*?\?>/g, '').replace(/<!doctype[^>]*>/gi, '');
  const styles = [];
  h = h.replace(/<style\b[^>]*>([\s\S]*?)(<\/style\s*>|$)/gi, (_, css) => { styles.push(cleanCss(css, !!opt.images)); return ''; });
  h = h.replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/gi, '');
  for (const t of DROP_PAIRED) h = h.replace(new RegExp(`<${t}\\b[\\s\\S]*?<\\/${t}\\s*>`, 'gi'), '');
  h = h.replace(DROP_TAG_RE, '');
  h = h.replace(/<([a-zA-Z][a-zA-Z0-9-]*)((?:\s[^>]*)?)\/?>/g, (all, tag, attrs) => `<${tag}${cleanAttrs(tag.toLowerCase(), attrs || '', opt, st)}>`);
  return { html: (styles.length ? `<style>${styles.join('\n')}</style>` : '') + h, blocked: st.blocked };
}
const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Documento completo para o <iframe sandbox> (HTML saneado ou o texto). */
export function messageDocument(cid, actor, messageId, images = false) {
  const m = ownMessage(cid, actor, messageId);
  const cidMap = {};
  if (m.html_body) {
    for (const a of db.prepare("SELECT * FROM email_attachments WHERE message_id = ? AND content_id IS NOT NULL AND mime LIKE 'image/%' AND size <= ?").all(m.id, 3 * 1024 * 1024)) {
      try { if (/^image\/(png|jpe?g|gif|webp|bmp)$/.test(a.mime)) cidMap[a.content_id] = `data:${a.mime};base64,${readAttachment(a).toString('base64')}`; } catch { /* sem a imagem */ }
    }
  }
  const body = m.html_body ? sanitizeHtml(m.html_body, { images, cid: cidMap }) : { html: `<pre style="white-space:pre-wrap;font:inherit;margin:0">${escHtml(m.text_body || '')}</pre>`, blocked: 0 };
  const doc = `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>body{font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.45;color:#222;margin:8px;word-wrap:break-word}img{max-width:100%;height:auto}blockquote{border-left:3px solid #ccc;margin:0 0 0 6px;padding-left:8px;color:#555}</style></head><body>${body.html}</body></html>`;
  return { doc, blocked: body.blocked, images };
}
export const docCsp = (images) => `default-src 'none'; style-src 'unsafe-inline'; img-src data:${images ? ' https: http:' : ''}; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-popups allow-popups-to-escape-sandbox`;

// ========================================================================== ENVIO
function parseRecipients(v, label) {
  const list = (Array.isArray(v) ? v : String(v ?? '').split(/[,;\n]+/)).map((x) => {
    const s = String(x || '').trim();
    const m = s.match(/<([^<>]+)>\s*$/);
    return lower(m ? m[1] : s);
  }).filter(Boolean);
  for (const e of list) if (!isEmail(e) || /[\r\n"<>(),;:\\[\]]/.test(e)) throw fail('DESTINATARIO', `${label}: endereço inválido (${e.slice(0, 80)})`);
  return [...new Set(list)];
}
const textToHtml = (t) => `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px">${escHtml(t).replace(/\r?\n/g, '<br>')}</div>`;
/**
 * Envia pela conta da PRÓPRIA pessoa. mode: nova | responder | responder_todos | encaminhar.
 * files: anexos novos (multer); forward_attachments: ids dos anexos da mensagem original a reenviar.
 */
export async function sendEmail(cid, actor, accountId, b = {}, files = []) {
  const a = ownAccount(cid, actor, accountId);
  const sender = actor.user.id; // quem respondeu (na caixa compartilhada fica registrado no histórico e na auditoria)
  if (!a.active || !a.password_enc) throw fail('DESLIGADA', 'A conta está desligada ou sem senha: digite a senha em Configurar');
  const to = parseRecipients(b.to, 'Para');
  const cc = parseRecipients(b.cc, 'Cc');
  const bcc = parseRecipients(b.bcc, 'Cco');
  if (!to.length) throw fail('DESTINATARIO', 'Informe pelo menos um destinatário em "Para"');
  if (to.length + cc.length + bcc.length > MAX_RECIPIENTS) throw fail('DESTINATARIO', `No máximo ${MAX_RECIPIENTS} destinatários por mensagem`);
  const subject = oneLine(b.subject, 300);
  const text = String(b.text ?? '').replace(/\r\n/g, '\n').slice(0, 500_000);
  if (!subject && !text.trim()) throw fail('VAZIA', 'Escreva o assunto ou a mensagem');
  let orig = null;
  if (b.reply_to_id) {
    orig = ownMessage(cid, actor, b.reply_to_id);
    if (orig.account_id !== a.id) throw fail('CONTA', 'A mensagem original é de outra conta sua; responda pela mesma conta');
  }
  const mode = ['responder', 'responder_todos', 'encaminhar'].includes(b.mode) ? b.mode : 'nova';
  const attachments = [];
  let total = 0;
  for (const f of files || []) {
    if (!f?.buffer?.length) continue;
    total += f.buffer.length;
    attachments.push({ filename: safeName(f.originalname), content: f.buffer, contentType: oneLine(f.mimetype || 'application/octet-stream', 100) });
  }
  if (orig && b.forward_attachments) {
    const ids = (Array.isArray(b.forward_attachments) ? b.forward_attachments : String(b.forward_attachments).split(',')).map(Number).filter(Boolean);
    for (const x of db.prepare('SELECT * FROM email_attachments WHERE message_id = ?').all(orig.id)) {
      if (!ids.includes(x.id) || !x.path) continue;
      const buf = readAttachment(x);
      total += buf.length;
      attachments.push({ filename: safeName(x.filename), content: buf, contentType: x.mime || 'application/octet-stream' });
    }
  }
  if (total > MAX_UPLOAD_TOTAL) throw fail('ANEXO_GRANDE', `Os anexos somam mais de ${MAX_UPLOAD_TOTAL / 1024 / 1024} MB`);
  const domain = a.address.split('@')[1];
  const messageId = `<${Date.now().toString(36)}.${crypto.randomBytes(9).toString('hex')}@${domain}>`;
  let inReplyTo = null; let references = [];
  if (orig && mode !== 'nova') {
    inReplyTo = mode === 'encaminhar' ? null : orig.message_id;
    references = [...refList(orig.refs), orig.message_id].filter(Boolean).slice(-30);
  }
  const mail = {
    from: { name: a.display_name || '', address: a.address }, to, cc: cc.length ? cc : undefined, bcc: bcc.length ? bcc : undefined,
    subject, text, html: textToHtml(text), attachments, messageId, date: new Date(),
    inReplyTo: inReplyTo || undefined, references: references.length ? references.join(' ') : undefined,
    disableFileAccess: true, disableUrlAccess: true,
  };
  const MailComposer = (await import('nodemailer/lib/mail-composer/index.js')).default;
  const raw = await new MailComposer({ ...mail, bcc: undefined }).compile().build(); // Cco não vai no cabeçalho
  try {
    const tr = await deps.smtp(smtpCfg(a));
    await withTimeout(tr.sendMail({ envelope: { from: a.address, to: [...to, ...cc, ...bcc] }, raw }), 120000, 'timeout');
  } catch (err) {
    const msg = friendlyError(err);
    logIntegration(cid, 'email_contas', false, `Conta #${a.id}: envio falhou (${msg})`, { actor: 'usuario' });
    throw Object.assign(fail('ENVIO_FALHOU', `Não foi enviado: ${msg}`, 502));
  }
  // grava no histórico
  const refs = references;
  const thread_id = orig && mode !== 'encaminhar' ? orig.thread_id : threadFor(a.id, { message_id: messageId, in_reply_to: inReplyTo, refs, subject });
  let customer_id = null;
  for (const e of [...to, ...cc]) { customer_id = customerByEmail(cid, e); if (customer_id) break; }
  const asList = (l) => JSON.stringify(l.map((x) => ({ address: x, name: '' })));
  const id = db.transaction(() => {
    const r = db.prepare(`INSERT INTO email_messages (company_id, account_id, user_id, folder, folder_path, uid, message_id, in_reply_to, refs, thread_id, subject, from_addr, from_name, to_json, cc_json, bcc_json,
        date, text_body, html_body, snippet, seen, direction, customer_id, has_attachments, size, status, appended, created_at, sent_by)
      VALUES (?, ?, ?, 'sent', NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 1, 'saida', ?, ?, ?, 'enviada', 0, ?, ?)`).run(
      cid, a.id, a.user_id, messageId, inReplyTo, refs.join(' ') || null, thread_id, subject, a.address, a.display_name || '', asList(to), asList(cc), asList(bcc),
      now(), text, snippetOf(text), customer_id, attachments.length ? 1 : 0, raw.length, now(), sender);
    const mid = Number(r.lastInsertRowid);
    saveAttachments(cid, a.id, mid, attachments);
    return mid;
  })();
  audit(cid, { type: 'user', id: sender }, a.shared ? 'email.compartilhada_enviar' : 'email.enviar', 'email_message', id, { conta: a.id, compartilhada: !!a.shared, destinatarios: to.length + cc.length + bcc.length, anexos: attachments.length, modo: mode });
  // cópia na pasta de Enviados do servidor (se falhar, só registra)
  let appended = false; let note = null;
  const sent = db.prepare("SELECT path FROM email_folders WHERE account_id = ? AND role = 'sent'").pluck().get(a.id);
  let client;
  try {
    client = await deps.imap(imapCfg(a));
    await withTimeout(client.connect(), 30000, 'timeout');
    let p = sent;
    if (!p) { const fs2 = await ensureFolders(client, a); p = fs2.find((f) => f.role === 'sent')?.path; }
    if (!p) throw new Error('pasta de Enviados não identificada no servidor');
    await withTimeout(client.append(p, raw, ['\\Seen']), 60000, 'timeout');
    appended = true;
  } catch (err) {
    note = `Enviada, mas a cópia na pasta Enviados do servidor falhou: ${friendlyError(err)}`;
    logIntegration(cid, 'email_contas', false, `Conta #${a.id}: cópia em Enviados falhou`, { dedupe: 3600 });
  } finally { if (client) await client.logout().catch(() => {}); }
  db.prepare('UPDATE email_messages SET appended = ?, note = ? WHERE id = ?').run(appended ? 1 : 0, note, id);
  return { ok: true, id, thread_id, appended, note };
}

// ========================================================================== ROTAS
export function emailRouter({ auth, autoSync = true }) {
  if (autoSync) startEmailSync();
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 400);
      if (status >= 500 && status !== 502) console.error('E-mail:', err?.message);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => ({ ...(req.body || {}) });
  const qs = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD, files: 10, fields: 30, fieldSize: 1024 * 1024 } });
  const up = (req, res, next) => upload.array('files', 10)(req, res, (err) => {
    if (err) return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `Anexo grande demais (máximo ${MAX_UPLOAD / 1024 / 1024} MB cada)` : err.message, code: err.code || null });
    return next();
  });

  r.get('/meta', auth, wrap((req) => {
    const a = actor(req);
    const canUse = a.user && can(a, 'email.usar');
    return { can_use: !!canUse, is_admin: isAdmin(a), suggestion: LOCAWEB, imap_ports: IMAP_PORTS, smtp_ports: SMTP_PORTS, max_upload: MAX_UPLOAD, max_total: MAX_UPLOAD_TOTAL, sync_every: SYNC_EVERY, first_days: FIRST_DAYS,
      accounts: canUse ? listMyAccounts(cid(req), a) : [], unread: canUse ? unreadCount(cid(req), a) : 0 };
  }));
  r.get('/selo', auth, wrap((req) => { const a = actor(req); return can(a, 'email.usar') ? { unread: unreadCount(cid(req), a) } : { unread: 0, off: true }; }));
  r.get('/equipe', auth, wrap((req) => ({ list: teamAccounts(cid(req), actor(req)) })));
  r.get('/compartilhadas', auth, wrap((req) => ({ list: sharedAccounts(cid(req), actor(req)), users: memberCandidates(cid(req), actor(req)) })));
  r.put('/contas/:id/membros', auth, wrap((req) => setMembers(cid(req), actor(req), req.params.id, b(req).members)));
  r.get('/contas', auth, wrap((req) => ({ list: listMyAccounts(cid(req), actor(req)) })));
  r.post('/contas', auth, wrap((req) => createAccount(cid(req), actor(req), b(req))));
  r.put('/contas/:id', auth, wrap((req) => updateAccount(cid(req), actor(req), req.params.id, b(req))));
  r.post('/contas/:id/desligar', auth, wrap((req) => disableAccount(cid(req), actor(req), req.params.id)));
  r.post('/contas/:id/testar', auth, wrap((req) => testAccount(cid(req), actor(req), req.params.id)));
  r.post('/contas/:id/sincronizar', auth, wrap((req) => syncNow(cid(req), actor(req), req.params.id)));
  r.get('/contas/:id/conversas', auth, wrap((req) => listThreads(cid(req), actor(req), req.params.id, qs(req))));
  r.post('/contas/:id/enviar', auth, up, wrap((req) => sendEmail(cid(req), actor(req), req.params.id, b(req), req.files)));
  r.get('/mensagens/:id/conversa', auth, wrap((req) => threadOf(cid(req), actor(req), req.params.id)));
  r.post('/mensagens/:id/lida', auth, wrap((req) => setSeen(cid(req), actor(req), req.params.id, b(req).lida !== false && b(req).lida !== 'false', truthy(b(req).conversa))));
  r.get('/mensagens/:id/corpo', auth, (req, res) => {
    try {
      const images = req.query.imagens === '1';
      const d = messageDocument(cid(req), actor(req), req.params.id, images);
      res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': docCsp(images), 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Bloqueadas': String(d.blocked) });
      res.send(d.doc);
    } catch (err) { res.status(err.status || 404).type('text/plain').send(err.message || 'Erro'); }
  });
  r.get('/anexos/:id', auth, (req, res) => {
    try {
      const f = attachmentFile(cid(req), actor(req), req.params.id);
      const ascii = f.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
      res.set({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        'Content-Security-Policy': "default-src 'none'; sandbox", 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' });
      res.send(f.buffer);
    } catch (err) { res.status(err.status || 404).json({ error: err.message, code: err.code || null }); }
  });
  r.get('/cliente/:id', auth, wrap((req) => ({ list: customerEmails(cid(req), actor(req), req.params.id) })));
  return r;
}
