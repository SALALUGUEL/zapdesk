// Portal — pedido de acesso à "Minha conta".
//
// Para quem tem cadastro na SAL mas sem WhatsApp/e-mail confirmado (ou com contato antigo, que mudou):
//  1. no site, a pessoa informa CPF/CNPJ, nome, WhatsApp e e-mail; recebe um código no contato que informou
//     (prova que o número/e-mail é dela) e, se quiser, anexa foto do documento (a liberação fica mais rápida);
//  2. o pedido aparece para os administradores em Solicitações › Acessos, com o que está no cadastro ao lado
//     do que foi informado agora;
//  3. ao liberar, o contato novo passa a valer (CRM ou cadastro do fornecedor; o antigo fica nas observações)
//     e a pessoa recebe a mensagem "acesso liberado". Ao recusar, recebe o motivo.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db } from '../db.js';
import { comTeto, levarTeto, comLista, tetoDe } from '../core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { migration, hasColumn } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { normPhone, digits, isEmail, phoneVariants } from '../core/validate.js';
import { encrypt, decrypt } from '../crm/documents.js';
import { sendMail, mailConfigured } from '../core/mailer.js';
import { comEmpresa } from '../core/email-empresa-203.js'; // 203 (P-179b): e-mail do pedido de acesso com a empresa do pedido
import * as store from './store.js';
import * as accounts from './accounts.js';
import { adminSo229 } from '../core/autor-229.js'; // 229 (P-228a)

migration('027_portal_pedido_acesso', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS portal_access_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    audience TEXT NOT NULL,              -- cliente | fornecedor
    doc TEXT NOT NULL,
    name TEXT, phone TEXT, email TEXT,
    channel TEXT NOT NULL,               -- onde recebeu o código: whatsapp | email
    note TEXT,
    token_hash TEXT NOT NULL UNIQUE,
    code_hash TEXT, code_attempts INTEGER NOT NULL DEFAULT 0, code_expires_at INTEGER,
    status TEXT NOT NULL DEFAULT 'confirmando', -- confirmando | pendente | liberado | recusado | substituido
    files TEXT,                          -- JSON [{file, name, mime, size}]
    reason TEXT,
    decided_by INTEGER, decided_at INTEGER,
    ip TEXT,
    created_at INTEGER NOT NULL, verified_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_portal_access_status ON portal_access_requests(company_id, status, created_at);
  CREATE INDEX IF NOT EXISTS idx_portal_access_doc ON portal_access_requests(company_id, audience, doc);`);
});

// Pré-cadastro (quem ainda não tem cadastro): usa a mesma tabela, com kind = 'precadastro'
migration('028_portal_precadastro', (d) => {
  const cols = d.prepare('PRAGMA table_info(portal_access_requests)').all().map((c) => c.name);
  if (!cols.includes('kind')) d.exec("ALTER TABLE portal_access_requests ADD COLUMN kind TEXT NOT NULL DEFAULT 'acesso'");
});

const now = () => Math.floor(Date.now() / 1000);
const { fail, COMPANY } = store;
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const CODE_MINUTES = 15;
const CODE_ATTEMPTS = 5;
export const MAX_FILES = 3;
const isMobile = (p) => /^55[1-9]\d9\d{8}$/.test(p);
const STATUS = { confirmando: 'Confirmando contato', pendente: 'Aguardando liberação', liberado: 'Liberado', recusado: 'Recusado', substituido: 'Substituído por outro pedido' };

function siteUrl() {
  try { return `${new URL(store.settings().track_url).origin}/minha-conta`; } catch { return 'o site da SAL, em Minha conta'; }
}
const firstName = (n) => (n ? `, ${String(n).trim().split(/\s+/)[0]}` : '');

async function deliver(channel, { phone, email, company_id = null }, subject, text) {
  if (channel === 'email') await sendMail(comEmpresa(company_id, { to: email, subject, text: `${text}\n\nSAL Aluguel de Carros` }));
  else await store.sendWhatsapp(phone, text);
}

// ---------------------------------------------------------------- site

/** Passo 1: dados + envio do código para o contato informado. */
export async function startAccess(b = {}, meta = {}) {
  const audience = ['cliente', 'fornecedor'].includes(b.audience) ? b.audience : null;
  if (!audience) throw fail('PUBLICO_INVALIDO', 'Escolha: cliente ou fornecedor');
  if (!store.settings().login_enabled) throw fail('LOGIN_DESLIGADO', 'O acesso pelo site está pausado no momento. Fale conosco pelo WhatsApp.', 503);
  const doc = accounts.docOrFail(audience, b.doc);
  if (!accounts.recordsFor(audience, doc)) throw accounts.notRegistered(audience);
  const acc = db.prepare('SELECT * FROM portal_accounts WHERE company_id = ? AND audience = ? AND doc = ? ORDER BY active DESC, id LIMIT 1').get(COMPANY, audience, doc);
  if (acc) accounts.checkAllowed(acc);

  const name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (name.length < 3) throw fail('NOME_OBRIGATORIO', 'Informe seu nome completo.');
  const rawPhone = digits(b.phone);
  const phone = rawPhone ? normPhone(rawPhone) : null;
  if (rawPhone && (!phone || !isMobile(phone))) throw fail('WHATSAPP_INVALIDO', 'Informe um celular com WhatsApp válido, com DDD. Ex.: (65) 99999-9999.');
  const email = String(b.email || '').trim().toLowerCase().slice(0, 160) || null;
  if (email && !isEmail(email)) throw fail('EMAIL_INVALIDO', 'Informe um e-mail válido.');
  if (!phone && !email) throw fail('CONTATO_OBRIGATORIO', 'Informe seu WhatsApp ou seu e-mail.');
  let channel = b.channel === 'email' ? 'email' : 'whatsapp';
  if (channel === 'whatsapp' && !phone) channel = 'email';
  if (channel === 'email' && (!email || !mailConfigured())) {
    if (!phone) throw fail('EMAIL_INDISPONIVEL', 'No momento só conseguimos confirmar pelo WhatsApp. Informe seu WhatsApp.');
    channel = 'whatsapp';
  }
  const note = String(b.note || '').trim().slice(0, 500) || null;

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const token = crypto.randomBytes(24).toString('base64url');
  const t = now();
  const id = Number(db.prepare(`INSERT INTO portal_access_requests (company_id, audience, doc, name, phone, email, channel, note, token_hash, code_hash, code_expires_at, ip, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(COMPANY, audience, doc, name, phone, email, channel, note, sha(`acesso:${token}`), sha(`acesso:${token}:${code}`), t + CODE_MINUTES * 60, String(meta.ip || '').slice(0, 64) || null, t).lastInsertRowid);
  try {
    await deliver(channel, { phone, email, company_id: COMPANY }, `${code} é o seu código para pedir acesso à SAL`,
      `*${code}* é o código para confirmar seu pedido de acesso à ${audience === 'fornecedor' ? 'Área do fornecedor' : 'Minha conta'} no site da SAL.\n\nVale por ${CODE_MINUTES} minutos. Se não foi você, ignore esta mensagem.`);
  } catch (err) {
    db.prepare('DELETE FROM portal_access_requests WHERE id = ?').run(id);
    console.error(`Portal: código do pedido de acesso não enviado (${channel}):`, err.detail || err.message);
    throw fail(channel === 'email' ? 'EMAIL_FALHOU' : 'WHATSAPP_FALHOU', `Não conseguimos enviar o código ${channel === 'email' ? 'por e-mail' : 'pelo WhatsApp'} agora. Confira o contato e tente de novo.`, 502);
  }
  return { token, channel, hint: channel === 'email' ? accounts.emailHint(email) : accounts.phoneHint(phone), expires_in: CODE_MINUTES * 60 };
}

function fileKind(f) {
  const mime = store.fileKind(f.buffer);
  if (!mime) throw fail('ARQUIVO_INVALIDO', `"${String(f.originalname || 'arquivo').slice(0, 60)}": envie foto (JPG, PNG, WEBP, HEIC) ou PDF`);
  return mime;
}

/** Passo 2: confere o código, guarda as fotos do documento (opcionais) e manda para a liberação. */
export function verifyAccess(b = {}, files = []) {
  const r = checkCode(b, 'acesso');
  const attempts = r.code_attempts;
  if (files.length > MAX_FILES) throw fail('MUITOS_ARQUIVOS', `Envie no máximo ${MAX_FILES} fotos ou PDFs.`);
  for (const f of files) {
    if (f.buffer.length > store.MAX_FILE_BYTES) throw fail('ARQUIVO_GRANDE', `"${String(f.originalname).slice(0, 60)}" passa de ${store.MAX_FILE_BYTES / 1024 / 1024} MB`);
    fileKind(f);
  }
  const saved = [];
  if (files.length) fs.mkdirSync(store.PORTAL_DIR, { recursive: true, mode: 0o700 });
  for (const f of files) {
    const file = `acesso-${crypto.randomBytes(16).toString('hex')}.bin`;
    fs.writeFileSync(path.join(store.PORTAL_DIR, file), encrypt(f.buffer, `portal:${file}`), { mode: 0o600 });
    saved.push({ file, name: String(f.originalname || 'documento').replace(/[\\/\r\n"]/g, '_').slice(0, 120), mime: fileKind(f), size: f.buffer.length });
  }
  const t = now();
  // pedido anterior do mesmo documento ainda aguardando: fica valendo só o novo
  for (const old of db.prepare("SELECT id, files FROM portal_access_requests WHERE company_id = ? AND audience = ? AND doc = ? AND status = 'pendente' AND kind = 'acesso' AND id <> ?").all(COMPANY, r.audience, r.doc, r.id)) {
    removeFiles(old);
    db.prepare("UPDATE portal_access_requests SET status = 'substituido', files = NULL, decided_at = ? WHERE id = ?").run(t, old.id);
  }
  db.prepare("UPDATE portal_access_requests SET status = 'pendente', code_hash = NULL, code_attempts = ?, verified_at = ?, files = ? WHERE id = ?")
    .run(attempts, t, saved.length ? JSON.stringify(saved) : null, r.id);
  audit(COMPANY, { type: 'system' }, 'portal.acesso_pedido', 'portal_access_request', r.id, { audience: r.audience, com_documento: saved.length > 0 });
  store.notifyStaff({ event: 'acesso', request: null, access: { id: r.id, audience: r.audience, name: r.name, with_doc: saved.length > 0 } });
  return {
    ok: true,
    message: `Recebemos seu pedido. Vamos conferir e avisar ${r.channel === 'email' ? 'neste e-mail' : 'neste WhatsApp'} quando o acesso for liberado.${saved.length ? '' : ' Dica: com a foto do documento a liberação é mais rápida.'}`,
  };
}

function removeFiles(r) {
  for (const f of JSON.parse(r.files || '[]')) { try { fs.rmSync(path.join(store.PORTAL_DIR, path.basename(f.file)), { force: true }); } catch { /* segue */ } }
}

// ---------------------------------------------------------------- pré-cadastro (site)
//
// Quem ainda não tem cadastro na SAL faz o pré-cadastro na própria tela de entrar:
// CPF/CNPJ, nome, WhatsApp (confirmado por código) e e-mail. Confirmado o código, o cadastro é criado
// (cliente: CRM como "lead", origem portal; fornecedor: cadastro "em análise" para Compras aprovar)
// e a pessoa já entra na área dela. Não há o que vazar: o documento não tinha nada registrado.

// 098: o Marketing registra a origem do cliente pela página do pré-cadastro (utm_*, ?cupom=) e a autorização
// opcional de promoções (src/marketing-crescimento.js liga o gancho). Sem gancho, nada muda.
let signupHook = null;
export function setSignupHook(fn) { signupHook = typeof fn === 'function' ? fn : null; }

export async function startSignup(b = {}, meta = {}) {
  const audience = ['cliente', 'fornecedor'].includes(b.audience) ? b.audience : null;
  if (!audience) throw fail('PUBLICO_INVALIDO', 'Escolha: cliente ou fornecedor');
  if (!store.settings().login_enabled) throw fail('LOGIN_DESLIGADO', 'O acesso pelo site está pausado no momento. Fale conosco pelo WhatsApp.', 503);
  const doc = accounts.docOrFail(audience, b.doc);
  if (accounts.recordsFor(audience, doc)) throw fail('JA_CADASTRADO', 'Este CPF/CNPJ já tem cadastro na SAL. Entre com ele para receber o código.', 409);
  const name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (name.length < 3) throw fail('NOME_OBRIGATORIO', doc.length === 14 ? 'Informe o nome da empresa.' : 'Informe seu nome completo.');
  const phone = normPhone(digits(b.phone));
  if (!phone || !isMobile(phone)) throw fail('WHATSAPP_INVALIDO', 'Informe um celular com WhatsApp válido, com DDD. Ex.: (65) 99999-9999.');
  const email = String(b.email || '').trim().toLowerCase().slice(0, 160) || null;
  if (email && !isEmail(email)) throw fail('EMAIL_INVALIDO', 'Informe um e-mail válido.');
  const note = String(b.note || '').replace(/\s+/g, ' ').trim().slice(0, 300) || null;
  if (!b.consent || ['0', 'false'].includes(String(b.consent))) throw fail('CONSENTIMENTO', 'Marque a autorização de uso dos dados (LGPD) para continuar.');
  if (audience === 'fornecedor' && !note) throw fail('O_QUE_FORNECE', 'Conte em poucas palavras o que você fornece ou qual serviço presta.');

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const token = crypto.randomBytes(24).toString('base64url');
  const t = now();
  const id = Number(db.prepare(`INSERT INTO portal_access_requests (company_id, kind, audience, doc, name, phone, email, channel, note, token_hash, code_hash, code_expires_at, ip, created_at)
    VALUES (?, 'precadastro', ?, ?, ?, ?, ?, 'whatsapp', ?, ?, ?, ?, ?, ?)`).run(COMPANY, audience, doc, name, phone, email, note, sha(`acesso:${token}`), sha(`acesso:${token}:${code}`), t + CODE_MINUTES * 60, String(meta.ip || '').slice(0, 64) || null, t).lastInsertRowid);
  if (hasColumn('portal_access_requests', 'page')) { // 098: página do site (utm_*) e caixa opcional de promoções (só cliente)
    const page = /^https?:\/\//i.test(String(b.page || '')) ? String(b.page).slice(0, 1000) : null;
    db.prepare('UPDATE portal_access_requests SET page = ?, mkt_optin = ? WHERE id = ?').run(page, audience === 'cliente' && ['1', 'true', 'on', 'sim'].includes(String(b.mkt_optin || '').toLowerCase()) ? 1 : 0, id);
  }
  try {
    await store.sendWhatsapp(phone, `*${code}* é o código para confirmar seu pré-cadastro no site da SAL.\n\nVale por ${CODE_MINUTES} minutos. Se não foi você, ignore esta mensagem.`);
  } catch (err) {
    db.prepare('DELETE FROM portal_access_requests WHERE id = ?').run(id);
    console.error('Portal: código do pré-cadastro não enviado:', err.detail || err.message);
    throw fail('WHATSAPP_FALHOU', 'Não conseguimos enviar o código pelo WhatsApp agora. Confira o número e tente de novo.', 502);
  }
  return { token, channel: 'whatsapp', hint: accounts.phoneHint(phone), expires_in: CODE_MINUTES * 60 };
}

/** Confere o código, cria o cadastro e abre a sessão. */
export function verifySignup(b = {}, meta = {}) {
  const r = checkCode(b, 'precadastro');
  const t = now();
  const quando = today();
  const created = db.transaction(() => {
    if (accounts.recordsFor(r.audience, r.doc)) throw fail('JA_CADASTRADO', 'Este CPF/CNPJ já tem cadastro na SAL. Entre com ele para receber o código.', 409);
    const line = `Pré-cadastro feito pelo site em ${quando} (WhatsApp confirmado por código).${r.note ? ` O que fornece: ${r.note}` : ''}`;
    let ref;
    if (r.audience === 'fornecedor') {
      ref = Number(db.prepare(`INSERT INTO suppliers (company_id, cnpj, name, contact_name, phone, email, categories, description, status, notes, created_at, updated_at)
        VALUES (?, ?, ?, NULL, ?, ?, '[]', ?, 'em_analise', ?, ?, ?)`).run(COMPANY, r.doc, r.name, r.phone, r.email, r.note, line, t, t).lastInsertRowid);
    } else {
      ref = Number(db.prepare(`INSERT INTO customers (company_id, type, name, doc, email, phone, stage, source, notes, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'lead', 'portal', ?, ?, ?)`).run(COMPANY, r.doc.length === 14 ? 'pj' : 'pf', r.name, r.doc, r.email, r.phone, line, t, t).lastInsertRowid);
      identity(COMPANY, ref, 'whatsapp', r.phone);
      identity(COMPANY, ref, 'email', r.email);
    }
    accounts.markTrusted(COMPANY, 'whatsapp', r.phone);
    db.prepare("UPDATE portal_access_requests SET status = 'liberado', code_hash = NULL, verified_at = ?, decided_at = ? WHERE id = ?").run(t, t, r.id);
    return ref;
  })();
  audit(COMPANY, { type: 'system' }, 'portal.precadastro', r.audience === 'fornecedor' ? 'supplier' : 'customer', created, { audience: r.audience });
  store.notifyStaff({ event: 'precadastro', request: null, signup: { audience: r.audience, name: r.name, id: created } });
  try { signupHook?.({ companyId: COMPANY, audience: r.audience, customerId: r.audience === 'cliente' ? created : null, page: r.page || null, optin: !!r.mkt_optin }); } catch (err) { console.error('Portal: marketing do pré-cadastro:', err.message); }
  const a = accounts.findOrCreateAccount(r.audience, r.doc);
  if (!a) throw fail('ERRO', 'Não conseguimos concluir o cadastro. Tente entrar de novo em instantes.', 500);
  return { ...accounts.openSession(a, 'precadastro', { ...meta, channel: 'whatsapp' }), created: true };
}

/** Código do pedido (acesso ou pré-cadastro): confere e devolve o pedido. */
function checkCode(b, kind) {
  const token = String(b.token || '');
  const r = token.length >= 20 && token.length <= 64 ? db.prepare('SELECT * FROM portal_access_requests WHERE token_hash = ?').get(sha(`acesso:${token}`)) : null;
  const again = kind === 'precadastro' ? 'Faça o pré-cadastro de novo.' : 'Preencha o pedido de novo.';
  if (!r || (r.kind || 'acesso') !== kind || r.status !== 'confirmando' || !r.code_hash || r.code_expires_at < now()) throw fail('CODIGO_EXPIRADO', `Código vencido. ${again}`, 400);
  const code = digits(b.code).slice(0, 6);
  const attempts = r.code_attempts + 1;
  if (sha(`acesso:${token}:${code}`) !== r.code_hash) {
    db.prepare('UPDATE portal_access_requests SET code_attempts = ?, code_hash = CASE WHEN ? >= ? THEN NULL ELSE code_hash END WHERE id = ?').run(attempts, attempts, CODE_ATTEMPTS, r.id);
    if (attempts >= CODE_ATTEMPTS) throw fail('CODIGO_BLOQUEADO', `Código errado muitas vezes. ${again}`, 400);
    throw fail('CODIGO_ERRADO', `Código incorreto (restam ${CODE_ATTEMPTS - attempts} tentativas).`, 400);
  }
  db.prepare('UPDATE portal_access_requests SET code_attempts = ? WHERE id = ?').run(attempts, r.id);
  return { ...r, code_attempts: attempts };
}

// ---------------------------------------------------------------- equipe (administradores)

export const pendingCount = (companyId) => db.prepare("SELECT COUNT(*) FROM portal_access_requests WHERE company_id = ? AND status = 'pendente' AND kind = 'acesso'").pluck().get(companyId);

function view(r) {
  const rec = accounts.recordsFor(r.audience, r.doc) || {};
  const sup = rec.supplier_id ? db.prepare('SELECT id, name, status FROM suppliers WHERE id = ?').get(rec.supplier_id) : null;
  const cust = rec.customer_id ? db.prepare('SELECT id, name, phone, email, city, state, source FROM customers WHERE id = ?').get(rec.customer_id) : null;
  const reqs = db.prepare('SELECT COUNT(*) FROM portal_requests WHERE company_id = ? AND audience = ? AND doc = ?').pluck().get(r.company_id, r.audience, r.doc);
  const samePhone = r.phone && rec.phone && phoneVariants(r.phone).includes(rec.phone);
  return {
    id: r.id, audience: r.audience, doc: r.doc, name: r.name, phone: r.phone, email: r.email, channel: r.channel, note: r.note,
    status: r.status, status_label: STATUS[r.status] || r.status, reason: r.reason, created_at: r.created_at, verified_at: r.verified_at,
    decided_at: r.decided_at, decided_by_name: r.decided_by ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(r.decided_by) : null,
    files: JSON.parse(r.files || '[]').map((f, i) => ({ n: i, name: f.name, mime: f.mime, size: f.size })),
    record: {
      name: sup?.name || cust?.name || rec.name || null, phone: rec.phone || null, email: rec.email || null,
      phone_ok: rec.phone ? accounts.contactTrusted('whatsapp', rec.phone, r.company_id) : null,
      email_ok: rec.email ? accounts.contactTrusted('email', rec.email, r.company_id) : null,
      customer: cust ? { id: cust.id, city: cust.city, state: cust.state, imported: cust.source === 'importado' } : null,
      supplier: sup ? { id: sup.id, status: sup.status } : null,
      requests: reqs,
    },
    same_phone: !!samePhone,
  };
}

export function listAccess(companyId, { status = 'pendente' } = {}) {
  const st = ['pendente', 'liberado', 'recusado'].includes(status) ? status : 'pendente';
  const rows = comTeto(`SELECT * FROM portal_access_requests WHERE company_id = ? AND status = ? AND kind = 'acesso' ORDER BY ${st === 'pendente' ? 'verified_at ASC' : 'decided_at DESC'}`, [companyId, st], 200);
  return { list: rows.map(view), ...tetoDe(rows), pending: pendingCount(companyId) };
}

const getReq = (companyId, id) => {
  const r = db.prepare('SELECT * FROM portal_access_requests WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!r) throw fail('NAO_ENCONTRADO', 'Pedido de acesso não encontrado', 404);
  return r;
};

export function accessFile(companyId, id, n) {
  const r = getReq(companyId, id);
  const f = JSON.parse(r.files || '[]')[Number(n)];
  if (!f) throw fail('NAO_ENCONTRADO', 'Arquivo não encontrado', 404);
  const full = path.join(store.PORTAL_DIR, path.basename(f.file));
  if (!fs.existsSync(full)) throw fail('ARQUIVO_APAGADO', 'Arquivo não encontrado', 404);
  return { buffer: decrypt(fs.readFileSync(full), `portal:${f.file}`), name: f.name, mime: f.mime };
}

const fmtPhone = (p) => { const d = String(p || '').replace(/^55/, ''); return d.length >= 10 ? `(${d.slice(0, 2)}) ${d.slice(2, -4)}-${d.slice(-4)}` : p; };
const today = () => new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Cuiaba' });

function identity(companyId, customerId, channel, value) {
  if (!value) return;
  const cur = db.prepare('SELECT customer_id FROM customer_identities WHERE company_id = ? AND channel = ? AND value = ?').get(companyId, channel, value);
  if (!cur) db.prepare('INSERT INTO customer_identities (company_id, channel, value, customer_id, created_at) VALUES (?, ?, ?, ?, ?)').run(companyId, channel, value, customerId, now());
}

/** O contato informado passa a ser o do cadastro (o anterior fica anotado). */
function applyContact(companyId, r, userName) {
  const t = now();
  const rec = accounts.recordsFor(r.audience, r.doc) || {};
  const changes = [];
  if (r.phone && !(rec.phone && phoneVariants(r.phone).includes(rec.phone))) changes.push(`WhatsApp ${rec.phone ? fmtPhone(rec.phone) : '(vazio)'} → ${fmtPhone(r.phone)}`);
  if (r.email && String(rec.email || '').toLowerCase() !== r.email) changes.push(`e-mail ${rec.email || '(vazio)'} → ${r.email}`);
  const line = changes.length ? `Contato atualizado pelo pedido de acesso do site em ${today()} (liberado por ${userName || 'administrador'}): ${changes.join('; ')}.` : null;
  if (r.audience === 'fornecedor') {
    const s = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(rec.supplier_id);
    if (!s) throw fail('NAO_ENCONTRADO', 'Fornecedor não encontrado', 404);
    db.prepare(`UPDATE suppliers SET phone = COALESCE(?, phone), email = COALESCE(?, email), notes = CASE WHEN ? IS NULL THEN notes ELSE trim(COALESCE(notes, '') || char(10) || ?) END, updated_at = ? WHERE id = ?`)
      .run(r.phone, r.email, line, line, t, s.id);
  } else {
    let custId = rec.customer_id && db.prepare('SELECT id FROM customers WHERE id = ? AND anonymized_at IS NULL').pluck().get(rec.customer_id);
    if (!custId) custId = db.prepare('SELECT id FROM customers WHERE company_id = ? AND doc = ? AND anonymized_at IS NULL').pluck().get(companyId, r.doc);
    if (custId) {
      db.prepare(`UPDATE customers SET phone = COALESCE(?, phone), email = COALESCE(?, email), notes = CASE WHEN ? IS NULL THEN notes ELSE trim(COALESCE(notes, '') || char(10) || ?) END, updated_at = ? WHERE id = ?`)
        .run(r.phone, r.email, line, line, t, custId);
    } else {
      // só tinha solicitações pelo site: vira cadastro no CRM (senão o contato da solicitação antiga voltaria a valer)
      custId = Number(db.prepare(`INSERT INTO customers (company_id, type, name, doc, email, phone, stage, source, notes, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'cliente', 'portal', ?, ?, ?)`).run(companyId, r.doc.length === 14 ? 'pj' : 'pf', rec.name || r.name, r.doc, r.email, r.phone, line, t, t).lastInsertRowid);
    }
    identity(companyId, custId, 'whatsapp', r.phone);
    identity(companyId, custId, 'email', r.email);
  }
  accounts.markTrusted(companyId, 'whatsapp', r.phone);
  accounts.markTrusted(companyId, 'email', r.email);
  const a = accounts.findOrCreateAccount(r.audience, r.doc); // a conta acompanha o cadastro
  if (a) {
    db.prepare('UPDATE portal_accounts SET phone = COALESCE(?, phone), email = COALESCE(?, email), active = 1 WHERE id = ?').run(r.phone, r.email, a.id);
    db.prepare('UPDATE portal_login_codes SET used_at = ? WHERE account_id = ? AND used_at IS NULL').run(t, a.id);
  }
  return { changes, account_id: a?.id || null };
}

export async function approveAccess(companyId, actor, id) {
  adminSo229(actor, 'libera pedido de acesso ao portal', { superadmin: true }); // 229 (P-228a): antes só a rota conferia
  const r = getReq(companyId, id);
  if (r.status !== 'pendente') throw fail('JA_DECIDIDO', `Este pedido já está "${STATUS[r.status] || r.status}".`, 409);
  const user = actor?.user || {};
  const res = db.transaction(() => {
    const out = applyContact(companyId, r, user.name);
    db.prepare("UPDATE portal_access_requests SET status = 'liberado', decided_by = ?, decided_at = ? WHERE id = ?").run(user.id || null, now(), r.id);
    return out;
  })();
  audit(companyId, { type: 'user', id: user.id }, 'portal.acesso_liberado', 'portal_access_request', r.id, { audience: r.audience, changes: res.changes });
  let notified = true;
  try {
    await deliver(r.channel, r, 'Seu acesso à SAL foi liberado',
      `✅ Olá${firstName(r.name)}! Seu acesso à ${r.audience === 'fornecedor' ? 'Área do fornecedor' : 'Minha conta'} da SAL foi liberado.\n\nEntre com seu CPF/CNPJ em ${siteUrl()} e receba o código ${r.channel === 'email' ? 'neste e-mail' : 'neste WhatsApp'}.`);
  } catch (err) { notified = false; console.warn('Portal: aviso de acesso liberado não enviado:', err.message); }
  return { ...view(getReq(companyId, id)), notified };
}

export async function rejectAccess(companyId, actor, id, reason) {
  adminSo229(actor, 'recusa pedido de acesso ao portal', { superadmin: true }); // 229 (P-228a): antes só a rota conferia
  const r = getReq(companyId, id);
  if (r.status !== 'pendente') throw fail('JA_DECIDIDO', `Este pedido já está "${STATUS[r.status] || r.status}".`, 409);
  const why = String(reason || '').trim().slice(0, 300) || null;
  const user = actor?.user || {};
  db.prepare("UPDATE portal_access_requests SET status = 'recusado', reason = ?, decided_by = ?, decided_at = ? WHERE id = ?").run(why, user.id || null, now(), r.id);
  audit(companyId, { type: 'user', id: user.id }, 'portal.acesso_recusado', 'portal_access_request', r.id, { reason: why });
  let notified = true;
  try {
    await deliver(r.channel, r, 'Pedido de acesso à SAL',
      `Olá${firstName(r.name)}! Não conseguimos liberar seu acesso ao site da SAL${why ? `.\n\nMotivo: ${why}` : ' com os dados enviados.'}\n\nSe precisar, fale conosco pelo WhatsApp.`);
  } catch (err) { notified = false; console.warn('Portal: aviso de acesso recusado não enviado:', err.message); }
  return { ...view(getReq(companyId, id)), notified };
}

// Pedidos confirmados há mais de 180 dias: as fotos do documento são apagadas (LGPD)
export function purgeOldAccessFiles() {
  const limit = now() - 180 * 86400;
  for (const r of db.prepare("SELECT id, files FROM portal_access_requests WHERE files IS NOT NULL AND COALESCE(decided_at, created_at) < ? AND status <> 'pendente'").all(limit)) {
    removeFiles(r);
    db.prepare('UPDATE portal_access_requests SET files = NULL WHERE id = ?').run(r.id);
  }
  db.prepare("DELETE FROM portal_access_requests WHERE status = 'confirmando' AND created_at < ?").run(now() - 86400);
}
