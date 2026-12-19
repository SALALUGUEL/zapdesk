// 📧 E-mail — caixa COMPARTILHADA (migração 084) e e-mails na ficha do cliente (CRM):
// só o administrador cadastra e escolhe quem acessa; quem está fora da lista recebe 404 (nem o administrador lê se não
// estiver na lista); membro lê e responde; cada resposta grava quem respondeu (histórico + auditoria); a ficha do
// cliente e a linha do tempo do CRM 360 só mostram e-mails das caixas que a própria pessoa lê. IMAP/SMTP falsos.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-email-comp-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, em, c360, server, base, MailComposer;
const U = (id, role = 'agent', company_id = 1, permissions = '["email.usar"]') => ({ id, name: `U${id}`, role, company_id, permissions });
// 1 = administrador; 2 e 3 = atendentes com "E-mail"; 4 = sem "E-mail"; 5 = administrador de outra empresa
const users = { 1: U(1, 'admin', 1, '[]'), 2: U(2), 3: U(3), 4: U(4, 'agent', 1, '[]'), 5: U(5, 'admin', 2, '[]') };

const mailbox = {};
const sent = [];
function imapFactory(cfg) {
  const box = mailbox[cfg.user];
  let cur = 'INBOX';
  return {
    async connect() { if (!box || box.pass !== cfg.pass) throw Object.assign(new Error('auth'), { authenticationFailed: true }); },
    async logout() {},
    async listFolders() { return Object.entries(box.folders).map(([p, f]) => ({ path: p, specialUse: f.specialUse || null })); },
    async openFolder(p) { cur = p; return { uidValidity: '1', release() {} }; },
    async searchUids(q) { return box.folders[cur].msgs.map((m) => m.uid).filter((u) => (q.fromUid ? u >= q.fromUid : true)); },
    async fetchMeta(uids) { return box.folders[cur].msgs.filter((m) => uids.includes(m.uid)).map((m) => ({ uid: m.uid, size: m.raw.length, flags: [] })); },
    async fetchSource(uid) { return box.folders[cur].msgs.find((m) => m.uid === uid)?.raw || null; },
    async append(p, raw) { const f = box.folders[p]; f.msgs.push({ uid: (f.msgs.at(-1)?.uid || 0) + 1, raw }); return {}; },
  };
}
const smtpFactory = (cfg) => ({ async verify() { return mailbox[cfg.user]?.pass === cfg.pass; }, async sendMail(m) { sent.push({ cfg, ...m }); return {}; } });
const raw = async (mail) => new MailComposer(mail).compile().build();
const newBox = (user, pass) => { mailbox[user] = { pass, folders: { INBOX: { specialUse: '\\Inbox', msgs: [] }, 'INBOX.Sent': { specialUse: '\\Sent', msgs: [] } } }; };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  em = await import('../src/email.js');
  c360 = await import('../src/crm/c360.js');
  MailComposer = (await import('nodemailer/lib/mail-composer/index.js')).default;
  em._setEmailDeps({ imap: async (cfg) => imapFactory(cfg), smtp: async (cfg) => smtpFactory(cfg) });
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const u of Object.values(users)) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(u.id, u.name, `u${u.id}`, u.role, u.company_id);
    db.prepare('UPDATE users SET name = ?, role = ?, company_id = ?, permissions = ? WHERE id = ?').run(u.name, u.role, u.company_id, u.permissions, u.id);
  }
  const t = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO customers (id, company_id, name, email, created_at, updated_at) VALUES (900, 1, 'Cliente Teste', 'cliente@exemplo.com.br', ?, ?)").run(t, t);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/email', em.emailRouter({ auth, autoSync: false }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); em._resetEmailDeps(); });

const call = async (method, url, user, body) => {
  const r = await fetch(base + url, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), 'x-user': String(user) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data = null; try { data = JSON.parse(text); } catch { /* texto */ }
  return { status: r.status, data, text };
};
const SRV = { imap_host: 'email-ssl.com.br', imap_port: 993, smtp_host: 'email-ssl.com.br', smtp_port: 465 };
let shared, pers2, pers3, sharedMsg, pers3Msg;

test('Compartilhada: migração 084 e só o administrador cadastra e escolhe quem acessa', async () => {
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '084_email_compartilhada'").get());
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'email_account_members'").get());
  assert.ok(db.prepare('PRAGMA table_info(email_messages)').all().some((c) => c.name === 'sent_by'));
  newBox('contato@aluguenasal.com.br', 'senha-contato');
  newBox('fulano@aluguenasal.com.br', 'senha-2');
  newBox('ciclano@aluguenasal.com.br', 'senha-3');
  const body = { ...SRV, address: 'contato@aluguenasal.com.br', display_name: 'SAL Atendimento', password: 'senha-contato', shared: true, members: [2] };
  assert.equal((await call('POST', '/api/email/contas', 2, body)).status, 403); // atendente não cria compartilhada
  const r = await call('POST', '/api/email/contas', 1, body);
  assert.equal(r.status, 200, r.text);
  shared = r.data;
  assert.equal(shared.shared, true);
  assert.deepEqual(shared.members.map((m) => m.id), [2]);
  assert.ok(!r.text.includes('senha-contato'));
  assert.equal((await call('POST', '/api/email/contas', 1, body)).status, 400); // duplicada
  pers2 = (await call('POST', '/api/email/contas', 2, { ...SRV, address: 'fulano@aluguenasal.com.br', password: 'senha-2' })).data;
  pers3 = (await call('POST', '/api/email/contas', 3, { ...SRV, address: 'ciclano@aluguenasal.com.br', password: 'senha-3' })).data;
  assert.equal(pers2.shared, false);
  // tela do administrador
  const adm = await call('GET', '/api/email/compartilhadas', 1);
  assert.equal(adm.status, 200);
  assert.deepEqual(adm.data.list.map((a) => a.address), ['contato@aluguenasal.com.br']);
  assert.ok(adm.data.users.some((x) => x.id === 4 && x.has_perm === false));
  assert.ok(!adm.data.users.some((x) => x.id === 5)); // outra empresa não aparece
  assert.equal((await call('GET', '/api/email/compartilhadas', 2)).status, 403);
  assert.equal((await call('GET', '/api/email/compartilhadas', 5)).data.list.length, 0);
  // lista com pessoa de outra empresa é recusada
  assert.equal((await call('PUT', `/api/email/contas/${shared.id}/membros`, 1, { members: [2, 5] })).status, 400);
  assert.equal((await call('PUT', `/api/email/contas/${shared.id}/membros`, 2, { members: [2, 3] })).status, 404); // membro não mexe na lista
  assert.equal((await call('PUT', `/api/email/contas/${pers2.id}/membros`, 2, { members: [3] })).status, 400); // conta pessoal não tem lista
});

test('Compartilhada: quem está fora da lista não vê (404), nem o administrador; membro vê', async () => {
  mailbox['contato@aluguenasal.com.br'].folders.INBOX.msgs.push({ uid: 1, raw: await raw({ from: 'Cliente <cliente@exemplo.com.br>', to: 'contato@aluguenasal.com.br', subject: 'Quero alugar um carro', messageId: '<c1@exemplo.com.br>', text: 'Olá, preciso de um carro.', attachments: [{ filename: 'cnh.pdf', content: Buffer.from('%PDF-CNH') }] }) });
  mailbox['ciclano@aluguenasal.com.br'].folders.INBOX.msgs.push({ uid: 1, raw: await raw({ from: 'cliente@exemplo.com.br', to: 'ciclano@aluguenasal.com.br', subject: 'Assunto pessoal com o Ciclano', messageId: '<p3@exemplo.com.br>', text: 'particular' }) });
  // membro sincroniza a compartilhada; o administrador também pode (configura), mas não lê
  assert.equal((await call('POST', `/api/email/contas/${shared.id}/sincronizar`, 2)).data.new, 1);
  assert.equal((await call('POST', `/api/email/contas/${shared.id}/sincronizar`, 3)).status, 404);
  await em.syncAccount(pers3.id);
  sharedMsg = db.prepare("SELECT id FROM email_messages WHERE message_id = '<c1@exemplo.com.br>'").pluck().get();
  pers3Msg = db.prepare("SELECT id FROM email_messages WHERE message_id = '<p3@exemplo.com.br>'").pluck().get();
  const att = db.prepare('SELECT id FROM email_attachments WHERE message_id = ?').pluck().get(sharedMsg);
  for (const u of [3, 1, 5]) { // fora da lista, administrador fora da lista, outra empresa
    assert.equal((await call('GET', `/api/email/contas/${shared.id}/conversas`, u)).status, 404, `conversas u${u}`);
    assert.equal((await call('GET', `/api/email/mensagens/${sharedMsg}/conversa`, u)).status, 404, `conversa u${u}`);
    assert.equal((await call('GET', `/api/email/mensagens/${sharedMsg}/corpo`, u)).status, 404, `corpo u${u}`);
    assert.equal((await call('GET', `/api/email/anexos/${att}`, u)).status, 404, `anexo u${u}`);
    assert.equal((await call('POST', `/api/email/contas/${shared.id}/enviar`, u, { to: 'a@b.com.br', subject: 'x', text: 'y' })).status, 404, `enviar u${u}`);
    assert.equal((await call('POST', `/api/email/mensagens/${sharedMsg}/lida`, u, { lida: true })).status, 404, `lida u${u}`);
  }
  assert.ok(!(await call('GET', '/api/email/contas', 3)).data.list.some((a) => a.id === shared.id));
  assert.equal((await call('GET', '/api/email/selo', 3)).data.unread, 1); // só a pessoal dele
  // membro sem a permissão "E-mail" continua bloqueado
  await call('PUT', `/api/email/contas/${shared.id}/membros`, 1, { members: [2, 4] });
  assert.equal((await call('GET', `/api/email/contas/${shared.id}/conversas`, 4)).status, 403);
  // membro vê
  const mine = await call('GET', '/api/email/contas', 2);
  assert.deepEqual(mine.data.list.map((a) => a.id).sort(), [pers2.id, shared.id].sort());
  assert.equal(mine.data.list.find((a) => a.id === shared.id).can_manage, false);
  const conv = await call('GET', `/api/email/contas/${shared.id}/conversas`, 2);
  assert.equal(conv.status, 200);
  assert.equal(conv.data.list[0].subject, 'Quero alugar um carro');
  assert.equal((await call('GET', '/api/email/selo', 2)).data.unread, 1); // a compartilhada conta no selo de quem está na lista
  assert.equal((await call('GET', `/api/email/anexos/${att}`, 2)).status, 200);
  // membro não configura (senha, servidor, desligar, testar): só o administrador
  assert.equal((await call('PUT', `/api/email/contas/${shared.id}`, 2, { display_name: 'x' })).status, 404);
  assert.equal((await call('POST', `/api/email/contas/${shared.id}/desligar`, 2)).status, 404);
  assert.equal((await call('POST', `/api/email/contas/${shared.id}/testar`, 2)).status, 404);
  assert.equal((await call('POST', `/api/email/contas/${shared.id}/testar`, 1)).data.ok, true);
  // a caixa pessoal continua privada
  assert.equal((await call('GET', `/api/email/mensagens/${pers3Msg}/conversa`, 2)).status, 404);
  assert.equal((await call('GET', `/api/email/mensagens/${pers3Msg}/conversa`, 1)).status, 404);
});

test('Compartilhada: membro responde e fica registrado quem respondeu (histórico e auditoria)', async () => {
  const r = await call('POST', `/api/email/contas/${shared.id}/enviar`, 2, { to: 'cliente@exemplo.com.br', subject: 'Re: Quero alugar um carro', text: 'Temos sim!', mode: 'responder', reply_to_id: sharedMsg });
  assert.equal(r.status, 200, r.text);
  assert.equal(sent.at(-1).cfg.user, 'contato@aluguenasal.com.br'); // sai pela caixa compartilhada
  assert.match(sent.at(-1).raw.toString(), /From: SAL Atendimento <contato@aluguenasal\.com\.br>/);
  const row = db.prepare('SELECT * FROM email_messages WHERE id = ?').get(r.data.id);
  assert.equal(row.sent_by, 2);
  assert.equal(row.customer_id, 900);
  const aud = db.prepare("SELECT * FROM audit_log WHERE action = 'email.compartilhada_enviar' AND entity_id = ?").get(String(r.data.id));
  assert.ok(aud);
  assert.equal(aud.actor_id, '2');
  assert.equal(JSON.parse(aud.detail).conta, shared.id);
  assert.ok(!aud.detail.includes('Temos sim'));
  // auditoria da troca de lista
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'email.compartilhada_membros' AND actor_id = '1'").get());
  // outro membro entra na lista e vê quem respondeu
  await call('PUT', `/api/email/contas/${shared.id}/membros`, 1, { members: [2, 3] });
  const t3 = await call('GET', `/api/email/mensagens/${sharedMsg}/conversa`, 3);
  assert.equal(t3.status, 200);
  assert.equal(t3.data.shared, true);
  const reply = t3.data.messages.find((m) => m.id === r.data.id);
  assert.equal(reply.sent_by, 2); assert.equal(reply.sent_by_name, 'U2'); assert.equal(reply.by_me, false);
  const t2 = await call('GET', `/api/email/mensagens/${sharedMsg}/conversa`, 2);
  assert.equal(t2.data.messages.find((m) => m.id === r.data.id).by_me, true);
  const l3 = await call('GET', `/api/email/contas/${shared.id}/conversas`, 3);
  assert.equal(l3.data.list[0].last_from, 'U2');
  // tirado da lista: perde o acesso na hora
  await call('PUT', `/api/email/contas/${shared.id}/membros`, 1, { members: [3] });
  assert.equal((await call('GET', `/api/email/mensagens/${sharedMsg}/conversa`, 2)).status, 404);
  assert.equal((await call('GET', '/api/email/selo', 2)).data.unread, 0);
});

test('Ficha do CRM: e-mails do cliente só das caixas que a própria pessoa lê; linha do tempo do 360 idem', async () => {
  // agora: 2 fora da compartilhada; 3 tem a pessoal com o cliente e está na compartilhada
  const c2 = await call('GET', '/api/email/cliente/900', 2);
  assert.equal(c2.status, 200);
  assert.equal(c2.data.list.length, 0); // nem a pessoal do 3, nem a compartilhada (saiu da lista)
  const c3 = await call('GET', '/api/email/cliente/900', 3);
  const ids3 = c3.data.list.map((m) => m.id);
  assert.ok(ids3.includes(pers3Msg) && ids3.includes(sharedMsg));
  assert.equal(c3.data.list.find((m) => m.id === sharedMsg).shared, true);
  assert.equal(c3.data.list.find((m) => m.id === sharedMsg).account_address, 'contato@aluguenasal.com.br');
  const c1 = await call('GET', '/api/email/cliente/900', 1); // administrador fora da lista e sem caixa: nada
  assert.equal(c1.data.list.length, 0);
  assert.equal((await call('GET', '/api/email/cliente/900', 4)).status, 403);
  // linha do tempo do CRM 360
  const tl = (u) => c360.customer360(1, { type: 'user', user: users[u] }, 900).timeline.filter((e) => e.kind === 'email');
  assert.ok(tl(3).some((e) => e.ref.email === pers3Msg && /E-mail recebido: Assunto pessoal/.test(e.title)));
  assert.ok(tl(3).some((e) => e.ref.email === sharedMsg));
  assert.equal(tl(2).length, 0);
  assert.equal(tl(1).length, 0);
  assert.equal(tl(4).length, 0); // sem a permissão "E-mail"
  assert.ok(!tl(3).some((e) => /particular|Olá/.test(e.title))); // só título, sem corpo
});
