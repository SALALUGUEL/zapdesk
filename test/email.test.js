// 📧 E-mail dentro da plataforma (migração 076): cadastro com senha cifrada que nunca volta pela API, isolamento entre
// usuários e entre empresas, administrador só vê o estado (nunca a caixa), sincronização incremental com cliente IMAP
// FALSO (parse, gravação, anexo cifrado, conversa, vínculo ao cliente do CRM, sem duplicar), erro de uma conta não
// afeta as outras, envio pelo SMTP FALSO gravando o histórico e copiando em Enviados, download seguro de anexos e
// saneamento do HTML. Nada de rede real.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-email-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, em, perms, docs, server, base, MailComposer;
const U = (id, role = 'agent', company_id = 1, permissions = '["email.usar"]') => ({ id, name: `U${id}`, role, company_id, permissions });
const users = { 1: U(1, 'admin', 1, '[]'), 2: U(2), 3: U(3), 4: U(4, 'agent', 1, '[]'), 5: U(5, 'admin', 2, '[]') };
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('CONTEUDO-SECRETO-DO-ANEXO '.repeat(20))]);

// ---------------------------------------------------------------- servidor IMAP/SMTP falsos
const mailbox = {}; // por usuário de login: { folders: { path: { specialUse, uidValidity, msgs: [{uid, raw, flags}] } }, fail }
const sentBySmtp = [];
let smtpFail = null;
function fakeImap(cfg) {
  const box = mailbox[cfg.user];
  return {
    cfg,
    async connect() { if (!box || box.fail) throw Object.assign(new Error('Invalid credentials'), { authenticationFailed: true }); if (box.pass !== cfg.pass) throw Object.assign(new Error('auth'), { authenticationFailed: true }); },
    async logout() {},
    async listFolders() { return Object.entries(box.folders).map(([p, f]) => ({ path: p, specialUse: f.specialUse || null })); },
    async openFolder(p) { const f = box.folders[p]; box.opened = (box.opened || 0) + 1; return { uidValidity: f.uidValidity, release() {} }; },
    async searchUids(q) { const f = box.folders[box.cur || 'INBOX']; return f ? f.msgs.map((m) => m.uid).filter((u) => (q.fromUid ? u >= q.fromUid : true)) : []; },
    async fetchMeta(uids) { const f = box.folders[box.cur]; return f.msgs.filter((m) => uids.includes(m.uid)).map((m) => ({ uid: m.uid, size: m.raw.length, flags: m.flags || [] })); },
    async fetchSource(uid) { return box.folders[box.cur].msgs.find((m) => m.uid === uid)?.raw || null; },
    async append(p, raw, flags) { const f = box.folders[p]; const uid = (f.msgs.at(-1)?.uid || 0) + 1; f.msgs.push({ uid, raw, flags }); box.appended = (box.appended || 0) + 1; return { uid }; },
  };
}
// O fake precisa saber qual pasta está aberta: embrulha openFolder.
function imapFactory(cfg) {
  const c = fakeImap(cfg);
  const open = c.openFolder.bind(c);
  c.openFolder = async (p) => { mailbox[cfg.user].cur = p; return open(p); };
  return c;
}
function smtpFactory(cfg) {
  return {
    async verify() { if (mailbox[cfg.user]?.pass !== cfg.pass) throw Object.assign(new Error('535 auth'), { code: 'EAUTH' }); return true; },
    async sendMail(m) { if (smtpFail) throw smtpFail; sentBySmtp.push({ cfg, ...m }); return { messageId: 'x' }; },
  };
}
const raw = async (mail) => new MailComposer(mail).compile().build();

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  em = await import('../src/email.js');
  perms = await import('../src/core/permissions.js');
  docs = await import('../src/crm/documents.js');
  MailComposer = (await import('nodemailer/lib/mail-composer/index.js')).default;
  em._setEmailDeps({ imap: async (cfg) => imapFactory(cfg), smtp: async (cfg) => smtpFactory(cfg) });
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const u of Object.values(users)) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(u.id, u.name, `u${u.id}`, u.role, u.company_id);
    db.prepare('UPDATE users SET name = ?, role = ?, company_id = ? WHERE id = ?').run(u.name, u.role, u.company_id, u.id);
  }
  const t = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO customers (id, company_id, name, email, created_at, updated_at) VALUES (900, 1, 'Cliente Teste', 'Cliente@Exemplo.com.br', ?, ?)").run(t, t);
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
  const isForm = body instanceof FormData;
  const r = await fetch(base + url, { method, headers: { ...(isForm || !body ? {} : { 'content-type': 'application/json' }), 'x-user': String(user) }, body: isForm ? body : body ? JSON.stringify(body) : undefined });
  const buf = Buffer.from(await r.arrayBuffer());
  let data = null; try { data = JSON.parse(buf.toString('utf8')); } catch { /* binário */ }
  return { status: r.status, data, buf, text: buf.toString('utf8'), headers: r.headers };
};
const ACC = { address: 'fulano@aluguenasal.com.br', display_name: 'Fulano', imap_host: 'email-ssl.com.br', imap_port: 993, smtp_host: 'email-ssl.com.br', smtp_port: 465, password: 'segredo-123', signature: 'Fulano\nSAL' };
let acc2, acc3;

test('E-mail: migração 076, permissão email.usar só de pessoas (o Lion nunca)', () => {
  for (const t of ['email_accounts', 'email_folders', 'email_messages', 'email_attachments']) assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t), t);
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '076_email_contas'").get());
  assert.ok(perms.PERMISSIONS['email.usar']);
  assert.ok(perms.HUMAN_ONLY.has('email.usar'));
  assert.equal(perms.can({ type: 'lion' }, 'email.usar'), false);
  assert.equal(perms.can({ type: 'user', user: users[2] }, 'email.usar'), true);
  assert.equal(perms.can({ type: 'user', user: users[4] }, 'email.usar'), false);
  assert.throws(() => em.listMyAccounts(1, { type: 'lion' }), (e) => e.status === 403 && /Lion/.test(e.message));
});

test('E-mail: pasta de anexos entra no backup de arquivos (cifrada)', async () => {
  const { FOLDERS } = await import('../src/backup-arquivos.js');
  assert.ok(FOLDERS.some((f) => f.dir === 'email' && f.cifrado));
});

test('E-mail: cadastro com senha cifrada (AAD por conta) que nunca volta pela API', async () => {
  const r = await call('POST', '/api/email/contas', 2, ACC);
  assert.equal(r.status, 200, r.text);
  acc2 = r.data;
  assert.equal(r.data.has_password, true);
  assert.ok(!r.text.includes('segredo-123'));
  assert.ok(!('password' in r.data) && !('password_enc' in r.data));
  const row = db.prepare('SELECT * FROM email_accounts WHERE id = ?').get(acc2.id);
  assert.ok(row.password_enc && !row.password_enc.includes('segredo'));
  assert.equal(docs.decrypt(Buffer.from(row.password_enc, 'base64'), `email_conta:${acc2.id}`).toString(), 'segredo-123');
  assert.throws(() => docs.decrypt(Buffer.from(row.password_enc, 'base64'), 'email_conta:999'));
  const list = await call('GET', '/api/email/contas', 2);
  assert.ok(!list.text.includes('segredo') && !list.text.includes('password_enc'));
  const meta = await call('GET', '/api/email/meta', 2);
  assert.equal(meta.data.suggestion.imap_host, 'email-ssl.com.br');
  assert.ok(!meta.text.includes('segredo'));
  // validações: host interno, porta estranha, sem senha, duplicada
  assert.equal((await call('POST', '/api/email/contas', 2, { ...ACC, address: 'x@aluguenasal.com.br', imap_host: '127.0.0.1' })).status, 400);
  assert.equal((await call('POST', '/api/email/contas', 2, { ...ACC, address: 'x@aluguenasal.com.br', imap_host: 'localhost' })).status, 400);
  assert.equal((await call('POST', '/api/email/contas', 2, { ...ACC, address: 'x@aluguenasal.com.br', smtp_port: 6379 })).status, 400);
  assert.equal((await call('POST', '/api/email/contas', 2, { ...ACC, address: 'x@aluguenasal.com.br', password: '' })).status, 400);
  assert.equal((await call('POST', '/api/email/contas', 2, ACC)).status, 400);
  // editar sem senha mantém a senha
  const ed = await call('PUT', `/api/email/contas/${acc2.id}`, 2, { display_name: 'Fulano de Tal', password: '' });
  assert.equal(ed.status, 200);
  assert.equal(ed.data.has_password, true);
  assert.ok(db.prepare('SELECT password_enc FROM email_accounts WHERE id = ?').pluck().get(acc2.id));
  // outra pessoa cadastra a própria conta
  const r3 = await call('POST', '/api/email/contas', 3, { ...ACC, address: 'ciclano@aluguenasal.com.br', password: 'senha-do-3' });
  assert.equal(r3.status, 200);
  acc3 = r3.data;
});

test('E-mail: isolamento — cada usuário só acessa as próprias contas; outra empresa e quem não tem permissão não veem nada', async () => {
  assert.equal((await call('GET', `/api/email/contas/${acc2.id}/conversas`, 3)).status, 404);
  assert.equal((await call('PUT', `/api/email/contas/${acc2.id}`, 3, { display_name: 'invasor' })).status, 404);
  assert.equal((await call('POST', `/api/email/contas/${acc2.id}/testar`, 3)).status, 404);
  assert.equal((await call('POST', `/api/email/contas/${acc2.id}/sincronizar`, 3)).status, 404);
  assert.equal((await call('POST', `/api/email/contas/${acc2.id}/enviar`, 3, { to: 'a@b.com.br', subject: 'x', text: 'y' })).status, 404);
  assert.equal((await call('GET', `/api/email/contas/${acc2.id}/conversas`, 5)).status, 404); // outra empresa (admin lá)
  assert.equal((await call('GET', `/api/email/contas/${acc2.id}/conversas`, 1)).status, 404); // admin da mesma empresa não lê a caixa
  assert.equal((await call('GET', '/api/email/contas', 4)).status, 403); // sem permissão
  const mine = await call('GET', '/api/email/contas', 3);
  assert.deepEqual(mine.data.list.map((a) => a.id), [acc3.id]);
  // administrador: vê quais contas existem e o estado, nunca a senha
  const team = await call('GET', '/api/email/equipe', 1);
  assert.equal(team.status, 200);
  assert.deepEqual(team.data.list.map((a) => a.address).sort(), ['ciclano@aluguenasal.com.br', 'fulano@aluguenasal.com.br']);
  assert.ok(!team.text.includes('senha') && !team.text.includes('password'));
  assert.equal((await call('GET', '/api/email/equipe', 2)).status, 403);
  assert.equal((await call('GET', '/api/email/equipe', 5)).data.list.length, 0); // outra empresa
});

let firstId, replyId, attId;
test('E-mail: sincronização (IMAP falso) grava mensagem com anexo cifrado, agrupa a conversa e liga ao cliente do CRM', async () => {
  const m1 = await raw({ from: 'Cliente <cliente@exemplo.com.br>', to: 'fulano@aluguenasal.com.br', subject: 'Orçamento de locação', messageId: '<m1@exemplo.com.br>', date: new Date(Date.now() - 3600e3),
    text: 'Olá, quero um orçamento.', html: '<p>Olá, quero um <b>orçamento</b>.</p><img src="https://rastreio.exemplo/pixel.gif"><script>alert(1)</script>',
    attachments: [{ filename: '../../etc/passwd "cnh".pdf', content: PDF, contentType: 'application/pdf' }] });
  const m2 = await raw({ from: 'cliente@exemplo.com.br', to: 'fulano@aluguenasal.com.br', subject: 'Re: Orçamento de locação', messageId: '<m2@exemplo.com.br>', inReplyTo: '<m1@exemplo.com.br>', references: '<m1@exemplo.com.br>', text: 'Complementando.' });
  const m3 = await raw({ from: 'outro@exemplo.com.br', to: 'fulano@aluguenasal.com.br', subject: 'Outro assunto', messageId: '<m3@exemplo.com.br>', text: 'Nada a ver.' });
  mailbox['fulano@aluguenasal.com.br'] = { pass: 'segredo-123', folders: {
    INBOX: { specialUse: '\\Inbox', uidValidity: '7', msgs: [{ uid: 10, raw: m1, flags: [] }, { uid: 11, raw: m2, flags: ['\\Seen'] }, { uid: 12, raw: m3, flags: [] }] },
    'INBOX.Enviados': { specialUse: '\\Sent', uidValidity: '8', msgs: [] },
  } };
  mailbox['ciclano@aluguenasal.com.br'] = { pass: 'senha-do-3', folders: { INBOX: { uidValidity: '1', msgs: [] }, Sent: { specialUse: '\\Sent', uidValidity: '1', msgs: [] } } };
  const s = await call('POST', `/api/email/contas/${acc2.id}/sincronizar`, 2);
  assert.equal(s.status, 200, s.text);
  assert.equal(s.data.ok, true);
  assert.equal(s.data.new, 3);
  const folders = db.prepare('SELECT role, path, last_uid FROM email_folders WHERE account_id = ? ORDER BY role').all(acc2.id);
  assert.deepEqual(folders.map((f) => [f.role, f.path, f.last_uid]), [['inbox', 'INBOX', 12], ['sent', 'INBOX.Enviados', 0]]);
  const msgs = db.prepare('SELECT * FROM email_messages WHERE account_id = ? ORDER BY uid').all(acc2.id);
  assert.equal(msgs.length, 3);
  assert.equal(msgs[0].thread_id, msgs[1].thread_id, 'resposta na mesma conversa');
  assert.notEqual(msgs[2].thread_id, msgs[0].thread_id);
  assert.equal(msgs[0].customer_id, 900, 'vinculado ao cliente pelo e-mail');
  assert.equal(msgs[0].seen, 0); assert.equal(msgs[1].seen, 1);
  assert.equal(msgs[0].direction, 'entrada');
  firstId = msgs[0].id; replyId = msgs[1].id;
  const att = db.prepare('SELECT * FROM email_attachments WHERE message_id = ?').get(firstId);
  attId = att.id;
  assert.ok(!att.filename.includes('/') && !att.filename.includes('"'));
  assert.match(att.path, new RegExp(`^email/1/${acc2.id}/`));
  const onDisk = fs.readFileSync(path.join(process.env.DATA_DIR, att.path));
  assert.ok(!onDisk.includes(Buffer.from('CONTEUDO-SECRETO')), 'anexo cifrado no disco');
  assert.equal(att.sha256, (await import('node:crypto')).createHash('sha256').update(PDF).digest('hex'));
  // de novo: nada duplica; mensagem nova entra (incremental por UID)
  const again = await em.syncAccount(acc2.id);
  assert.equal(again.new, 0);
  const m4 = await raw({ from: 'cliente@exemplo.com.br', to: 'fulano@aluguenasal.com.br', subject: 'Re: Orçamento de locação', messageId: '<m4@exemplo.com.br>', references: '<m1@exemplo.com.br> <m2@exemplo.com.br>', inReplyTo: '<m2@exemplo.com.br>', text: 'Mais uma.' });
  mailbox['fulano@aluguenasal.com.br'].folders.INBOX.msgs.push({ uid: 13, raw: m4, flags: [] });
  const inc = await em.syncAccount(acc2.id);
  assert.equal(inc.new, 1);
  assert.equal(db.prepare('SELECT COUNT(*) FROM email_messages WHERE account_id = ?').pluck().get(acc2.id), 4);
  // lista de conversas, busca e leitura
  const th = await call('GET', `/api/email/contas/${acc2.id}/conversas`, 2);
  assert.equal(th.data.list.length, 2);
  const orc = th.data.list.find((c) => c.subject === 'Orçamento de locação');
  assert.equal(orc.count, 3);
  assert.equal((await call('GET', `/api/email/contas/${acc2.id}/conversas?q=Nada%20a%20ver`, 2)).data.list.length, 1);
  const conv = await call('GET', `/api/email/mensagens/${firstId}/conversa`, 2);
  assert.equal(conv.data.messages.length, 3);
  assert.equal(conv.data.customer.id, 900);
  assert.equal(conv.data.messages[0].remote_images, true);
  assert.equal((await call('GET', `/api/email/mensagens/${firstId}/conversa`, 3)).status, 404);
  // marcar lida (conversa inteira)
  await call('POST', `/api/email/mensagens/${firstId}/lida`, 2, { lida: true, conversa: true });
  assert.equal(db.prepare('SELECT COUNT(*) FROM email_messages WHERE account_id = ? AND thread_id = ? AND seen = 0').pluck().get(acc2.id, msgs[0].thread_id), 0);
  // e-mails do cliente: só os da própria pessoa
  assert.equal((await call('GET', '/api/email/cliente/900', 2)).data.list.length, 3);
  assert.equal((await call('GET', '/api/email/cliente/900', 3)).data.list.length, 0);
});

test('E-mail: anexo baixado como attachment, nome saneado, só pelo dono', async () => {
  const r = await call('GET', `/api/email/anexos/${attId}`, 2);
  assert.equal(r.status, 200);
  assert.ok(r.buf.equals(PDF));
  const cd = r.headers.get('content-disposition');
  assert.match(cd, /^attachment;/);
  assert.ok(!/\.\.\//.test(cd) && !/filename="[^"]*"[^;]*"/.test(cd));
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await call('GET', `/api/email/anexos/${attId}`, 3)).status, 404);
  assert.equal((await call('GET', `/api/email/anexos/${attId}`, 1)).status, 404); // nem o administrador
  const sn = em.safeName('../../x/..\\y.pdf');
  assert.ok(!/[\\/]/.test(sn) && !sn.startsWith('.'), sn);
  assert.ok(!em.safeName('a/b\\c"d\r\n.pdf').match(/[\\/"\r\n]/));
});

test('E-mail: HTML saneado (sem scripts, eventos, javascript:, imagens remotas só com permissão) e servido com CSP sandbox', async () => {
  const dirty = '<html><head><style>body{background:url(https://x.y/a.png)} @import url(evil.css);</style><meta http-equiv="refresh" content="0;url=https://mal"></head><body>'
    + '<p onclick="steal()">Oi</p><a href="javascript:alert(1)">x</a><a href="jav&#x61;script:alert(1)">y</a><a href="https://ok.com">ok</a>'
    + '<img src="https://track/p.gif" onerror="alert(1)"><img src="cid:logo1"><iframe src="https://x"></iframe><form action="https://x"><input name=a></form>'
    + '<svg><script>alert(2)</script></svg><object data="x"></object><div style="width:expression(alert(1))">z</div><base href="https://mal/"></body></html>';
  const { html, blocked } = em.sanitizeHtml(dirty, { cid: { logo1: 'data:image/png;base64,AAAA' } });
  for (const bad of ['<script', 'onclick', 'onerror', 'javascript', '<iframe', '<form', '<input', '<svg', '<object', 'expression(', '@import', '<meta', '<base', 'https://track', 'https://x.y']) assert.ok(!html.toLowerCase().includes(bad), bad);
  assert.ok(html.includes('href="https://ok.com"') && html.includes('rel="noopener noreferrer"'));
  assert.ok(html.includes('src="data:image/png;base64,AAAA"'));
  assert.ok(blocked >= 1);
  assert.ok(em.sanitizeHtml('<img src="https://track/p.gif">', { images: true }).html.includes('https://track/p.gif'));
  const r = await call('GET', `/api/email/mensagens/${firstId}/corpo`, 2);
  assert.equal(r.status, 200);
  const csp = r.headers.get('content-security-policy');
  assert.match(csp, /sandbox/); assert.match(csp, /default-src 'none'/); assert.ok(!/https:/.test(csp));
  assert.ok(!r.text.includes('<script') && !r.text.includes('pixel.gif'));
  const r2 = await call('GET', `/api/email/mensagens/${firstId}/corpo?imagens=1`, 2);
  assert.ok(r2.text.includes('pixel.gif') && /img-src data: https:/.test(r2.headers.get('content-security-policy')));
  assert.equal((await call('GET', `/api/email/mensagens/${firstId}/corpo`, 3)).status, 404);
});

test('E-mail: envio pelo SMTP da conta grava o histórico, responde na mesma conversa e copia em Enviados (sem duplicar depois)', async () => {
  const fd = new FormData();
  fd.set('to', 'cliente@exemplo.com.br'); fd.set('cc', ''); fd.set('subject', 'Re: Orçamento de locação');
  fd.set('text', 'Segue o orçamento.\n\n-- \nFulano'); fd.set('mode', 'responder'); fd.set('reply_to_id', String(replyId));
  fd.append('files', new Blob([PDF], { type: 'application/pdf' }), 'orcamento.pdf');
  const r = await call('POST', `/api/email/contas/${acc2.id}/enviar`, 2, fd);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.data.appended, true);
  assert.equal(sentBySmtp.length, 1);
  const s = sentBySmtp[0];
  assert.equal(s.cfg.pass, 'segredo-123');
  assert.equal(s.cfg.host, 'email-ssl.com.br');
  assert.deepEqual(s.envelope.to, ['cliente@exemplo.com.br']);
  const rawTxt = s.raw.toString();
  assert.match(rawTxt, /In-Reply-To: <m2@exemplo\.com\.br>/);
  assert.match(rawTxt, /References: <m1@exemplo\.com\.br> <m2@exemplo\.com\.br>/);
  assert.match(rawTxt, /orcamento\.pdf/);
  const row = db.prepare('SELECT * FROM email_messages WHERE id = ?').get(r.data.id);
  assert.equal(row.direction, 'saida'); assert.equal(row.folder, 'sent'); assert.equal(row.status, 'enviada');
  assert.equal(row.thread_id, db.prepare('SELECT thread_id FROM email_messages WHERE id = ?').pluck().get(firstId));
  assert.equal(row.customer_id, 900);
  assert.equal(db.prepare('SELECT COUNT(*) FROM email_attachments WHERE message_id = ?').pluck().get(row.id), 1);
  assert.equal(mailbox['fulano@aluguenasal.com.br'].folders['INBOX.Enviados'].msgs.length, 1);
  // a próxima sincronização encontra a cópia em Enviados e só liga o UID
  const before = db.prepare('SELECT COUNT(*) FROM email_messages WHERE account_id = ?').pluck().get(acc2.id);
  await em.syncAccount(acc2.id);
  assert.equal(db.prepare('SELECT COUNT(*) FROM email_messages WHERE account_id = ?').pluck().get(acc2.id), before);
  assert.equal(db.prepare('SELECT uid FROM email_messages WHERE id = ?').pluck().get(row.id), 1);
  // encaminhar com o anexo original
  const fw = await call('POST', `/api/email/contas/${acc2.id}/enviar`, 2, { to: 'gerente@aluguenasal.com.br', subject: 'Enc: Orçamento', text: 'veja', mode: 'encaminhar', reply_to_id: firstId, forward_attachments: String(attId) });
  assert.equal(fw.status, 200, fw.text);
  assert.ok(sentBySmtp[1].raw.toString().includes('Content-Type: application/pdf'));
  // validação de destinatário e falha no SMTP: nada é gravado
  assert.equal((await call('POST', `/api/email/contas/${acc2.id}/enviar`, 2, { to: 'nao-e-email', subject: 'x', text: 'y' })).status, 400);
  assert.equal((await call('POST', `/api/email/contas/${acc2.id}/enviar`, 2, { to: 'a@b.com.br\r\nBcc: x@y.com', subject: 'x', text: 'y' })).status, 400);
  smtpFail = Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT' });
  const n = db.prepare('SELECT COUNT(*) FROM email_messages').pluck().get();
  const bad = await call('POST', `/api/email/contas/${acc2.id}/enviar`, 2, { to: 'a@b.com.br', subject: 'x', text: 'y' });
  smtpFail = null;
  assert.equal(bad.status, 502);
  assert.match(bad.data.error, /Tempo esgotado/);
  assert.equal(db.prepare('SELECT COUNT(*) FROM email_messages').pluck().get(), n);
  // o administrador não envia pela conta de outra pessoa
  assert.equal((await call('POST', `/api/email/contas/${acc2.id}/enviar`, 1, { to: 'a@b.com.br', subject: 'x', text: 'y' })).status, 404);
});

test('E-mail: erro de uma conta fica no estado dela e não atrapalha as outras; testar conexão; desligar mantém o histórico', async () => {
  mailbox['ciclano@aluguenasal.com.br'].fail = true;
  await em.syncAll();
  const a3 = db.prepare('SELECT * FROM email_accounts WHERE id = ?').get(acc3.id);
  const a2 = db.prepare('SELECT * FROM email_accounts WHERE id = ?').get(acc2.id);
  assert.equal(a3.sync_state, 'erro');
  assert.match(a3.last_error, /senha recusados/);
  assert.equal(a2.sync_state, 'ok');
  assert.ok(db.prepare("SELECT 1 FROM integration_logs WHERE integration_key = 'email_contas' AND ok = 0").get());
  mailbox['ciclano@aluguenasal.com.br'].fail = false;
  const t = await call('POST', `/api/email/contas/${acc3.id}/testar`, 3);
  assert.equal(t.data.ok, true, JSON.stringify(t.data));
  await call('PUT', `/api/email/contas/${acc3.id}`, 3, { password: 'errada' });
  const t2 = await call('POST', `/api/email/contas/${acc3.id}/testar`, 3);
  assert.equal(t2.data.imap.ok, false); assert.equal(t2.data.smtp.ok, false);
  // desligar: senha apagada, mensagens continuam
  const off = await call('POST', `/api/email/contas/${acc2.id}/desligar`, 2);
  assert.equal(off.data.active, false); assert.equal(off.data.has_password, false);
  assert.equal(db.prepare('SELECT password_enc FROM email_accounts WHERE id = ?').pluck().get(acc2.id), null);
  assert.ok(db.prepare('SELECT COUNT(*) FROM email_messages WHERE account_id = ?').pluck().get(acc2.id) >= 5);
  assert.equal((await em.syncAccount(acc2.id)).skipped, true);
  assert.equal((await call('POST', `/api/email/contas/${acc2.id}/enviar`, 2, { to: 'a@b.com.br', subject: 'x', text: 'y' })).status, 400);
  // a central de integrações mostra o cartão
  const integ = await import('../src/integracoes.js');
  const card = integ.CATALOG.find((c) => c.key === 'email_contas');
  assert.ok(card);
  assert.equal(card.detect(1).situation, 'ativa');
  assert.equal(card.detect(2).situation, 'inativa');
});
