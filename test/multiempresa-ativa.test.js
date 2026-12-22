// SAL CORE multiempresa rodada 2 (migração 111) com o servidor de verdade: troca de empresa ativa por sessão (só entre as
// empresas liberadas, auditada), usuários do licenciado presos à empresa dele, atendimento do WhatsApp só na empresa
// principal (rotas 403, tempo real recusado, arquivos 401), acesso retirado volta para a origem, empresa inativa não entra.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import WebSocket from 'ws';

let child, base, logs = '';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-ativa-'));
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
const cookieOf = (res) => (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
async function call(method, url, body, cookie) {
  const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let json = {}; try { json = await res.json(); } catch { json = {}; }
  return { status: res.status, body: json, cookie: cookieOf(res) };
}
const post = (u, b, c) => call('POST', u, b, c);
const get = (u, c) => call('GET', u, null, c);
const del = (u, c) => call('DELETE', u, null, c);
const dbx = () => new Database(path.join(dataDir, 'zapdesk.db'));
const login = async (username, password) => { const r = await post('/api/login', { username, password }); assert.equal(r.status, 200, `${username}: ${JSON.stringify(r.body)}`); return r.cookie; };
const userIds = (r) => r.body.map((u) => u.username).sort();

function connectSocket(cookie) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/socket.io/?EIO=4&transport=websocket`, { headers: { cookie } });
    const s = { ws, closed: false };
    s.closedP = new Promise((r) => ws.on('close', () => { s.closed = true; r(); }));
    ws.on('message', (raw) => {
      const m = raw.toString();
      if (m.startsWith('0')) ws.send('40');
      else if (m === '2') ws.send('3');
      else if (m.startsWith('40')) resolve(s);
      else if (m.startsWith('44')) reject(new Error(`recusado: ${m}`));
    });
    ws.on('error', reject);
  });
}
const waitClose = (s, ms = 3000) => Promise.race([s.closedP.then(() => true), new Promise((r) => setTimeout(() => r(false), ms))]);

before(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ['src/server.js'], { cwd: path.resolve('.'), env: { ...process.env, DATA_DIR: dataDir, PORT: String(port), DOCS_ENCRYPTION_KEY: '', ZAPDESK_2FA_EMERGENCIA_OFF: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => { logs += d; });
  child.stderr.on('data', (d) => { logs += d; });
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(`${base}/api/me`); if (r.status === 401) break; } catch { /* subindo */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  // Empresas 2 (licenciado B) e 3 (outra C); Bob é administrador da B; uma conversa do WhatsApp (da empresa principal)
  const d = dbx();
  const t = Math.floor(Date.now() / 1000);
  d.prepare("INSERT OR IGNORE INTO companies (id, name, slug, active, created_at) VALUES (2, 'Licenciado B', 'lic-b', 1, ?), (3, 'Outra C', 'outra-c', 1, ?)").run(t, t);
  d.prepare("INSERT INTO users (name, username, password_hash, role, company_id) VALUES ('Bob B', 'bob', ?, 'admin', 2)").run(bcrypt.hashSync('bob-senha-boa-7', 10));
  d.prepare("INSERT INTO users (name, username, password_hash, role, company_id) VALUES ('Ana A', 'ana', ?, 'agent', 1)").run(bcrypt.hashSync('ana-senha-boa-7', 10));
  d.prepare("INSERT INTO chats (id, phone, name, status, last_message, last_at) VALUES ('5565999990001@s.whatsapp.net', '5565999990001', 'Cliente Segredo da SAL', 'fila', 'oi', ?)").run(t);
  d.prepare("INSERT INTO messages (id, chat_id, from_me, type, body, ts) VALUES ('MSG-SAL-1', '5565999990001@s.whatsapp.net', 0, 'text', 'mensagem confidencial', ?)").run(t);
  d.close();
});
after(() => { if (child && child.exitCode == null) child.kill('SIGTERM'); });

let adm, ana, bob, anaId;

test('login atual continua igual; quem tem uma empresa só não vê seletor; a empresa principal tem o atendimento', async () => {
  adm = await login('admin', 'admin123');
  ana = await login('ana', 'ana-senha-boa-7');
  const me = await get('/api/me', adm);
  assert.equal(me.status, 200);
  assert.equal(me.body.company_id, 1); assert.equal(me.body.atendimento, true);
  const e = await get('/api/empresa-ativa', adm);
  assert.equal(e.status, 200);
  assert.equal(e.body.empresas.length, 1); assert.equal(e.body.ativa.id, 1); assert.equal(e.body.pode_liberar, true);
  assert.equal((await get('/api/chats', adm)).status, 200, 'administrador continua vendo as conversas');
  assert.equal((await get('/api/empresa-ativa', ana)).body.pode_liberar, false);
  const d = dbx(); anaId = d.prepare("SELECT id FROM users WHERE username = 'ana'").get().id; d.close();
});

test('usuário do licenciado (empresa B): nenhuma rota do atendimento, sem tempo real, só a equipe dele', async () => {
  bob = await login('bob', 'bob-senha-boa-7');
  const me = await get('/api/me', bob);
  assert.equal(me.body.company_id, 2); assert.equal(me.body.atendimento, false); assert.equal(me.body.whatsapp, null);
  for (const url of ['/api/chats', '/api/chats/5565999990001%40s.whatsapp.net/messages', '/api/settings', '/api/backup', '/api/team', '/api/presence',
    '/api/departments', '/api/quick-replies', '/api/tags', '/api/media-key', '/api/reports', '/api/reports.csv', '/api/logins', '/api/contacts', '/api/broadcasts', '/api/whatsapp']) {
    const r = await get(url, bob);
    assert.equal(r.status, 403, `${url} deveria ser 403 para a empresa B (veio ${r.status})`);
    assert.ok(!JSON.stringify(r.body).includes('Segredo'), url);
  }
  assert.equal((await get('/api/chats', bob)).body.code, 'ATENDIMENTO_DA_EMPRESA_PRINCIPAL');
  for (const u of ['/api/chats/5565999990001%40s.whatsapp.net/messages', '/api/chats/5565999990001%40s.whatsapp.net/request', '/api/chats/new']) {
    const r = await post(u, { text: 'x', phone: '5565999990001' }, bob);
    assert.equal(r.status, 403, u); assert.ok(!JSON.stringify(r.body).includes('Segredo'), u);
  }
  const d0 = dbx(); assert.equal(d0.prepare("SELECT COUNT(*) FROM messages WHERE body = 'x'").pluck().get(), 0); d0.close();
  const media = await fetch(`${base}/media/qualquer.jpg`, { headers: { cookie: bob } });
  assert.equal(media.status, 401, 'arquivos das conversas fechados para a empresa B');
  await assert.rejects(connectSocket(bob), /recusado/, 'tempo real (conversas) recusado para a empresa B');
  assert.deepEqual(userIds(await get('/api/users', bob)), ['bob']);
  // CRM: não puxa conversa da empresa principal pelo número
  const fc = await post('/api/crm/from-chat', { chat_id: '5565999990001@s.whatsapp.net' }, bob);
  assert.notEqual(fc.status, 200);
  const d = dbx(); assert.equal(d.prepare("SELECT COUNT(*) FROM customers WHERE company_id = 2").pluck().get(), 0); d.close();
});

test('o licenciado não troca para empresa a que não tem acesso (nem a principal), e nada muda', async () => {
  for (const id of [1, 3, 999]) {
    const r = await post('/api/empresa-ativa', { company_id: id }, bob);
    assert.equal(r.status, 404, `empresa ${id}`);
  }
  assert.equal((await get('/api/me', bob)).body.company_id, 2);
  assert.deepEqual(userIds(await get('/api/users', bob)), ['bob']);
  assert.equal((await get('/api/chats', bob)).status, 403);
  // e não libera acesso para si mesmo
  assert.equal((await post('/api/empresa-ativa/acessos', { user_id: 1, company_id: 2 }, bob)).status, 403);
  const d = dbx(); assert.equal(d.prepare('SELECT COUNT(*) FROM user_companies').pluck().get(), 0); d.close();
});

test('usuários criados pelo administrador do licenciado ficam na empresa dele', async () => {
  assert.equal((await post('/api/users', { name: 'Carla B', username: 'carla', password: 'carla-senha-boa-7', role: 'agent' }, bob)).status, 200);
  const d = dbx(); assert.equal(d.prepare("SELECT company_id FROM users WHERE username = 'carla'").pluck().get(), 2); d.close();
  const carla = await login('carla', 'carla-senha-boa-7');
  assert.equal((await get('/api/chats', carla)).status, 403);
  assert.deepEqual(userIds(await get('/api/users', carla)), ['bob', 'carla']);
  assert.ok(!userIds(await get('/api/users', adm)).includes('carla'), 'a matriz não lista a equipe do licenciado em Usuários');
});

test('só quem pode libera acesso; troca de empresa ativa auditada e o tempo real reconecta', async () => {
  assert.equal((await post('/api/empresa-ativa/acessos', { user_id: anaId, company_id: 2 }, ana)).status, 403, 'atendente não libera');
  assert.equal((await post('/api/empresa-ativa/acessos', { user_id: anaId, company_id: 1 }, adm)).status, 400, 'empresa de origem');
  assert.equal((await post('/api/empresa-ativa/acessos', { user_id: anaId, company_id: 2, role: 'agent' }, adm)).status, 200);
  const est = await get('/api/empresa-ativa', ana);
  assert.deepEqual(est.body.empresas.map((e) => e.id).sort(), [1, 2]);
  const sock = await connectSocket(ana);
  const sw = await post('/api/empresa-ativa', { company_id: 2 }, ana);
  assert.equal(sw.status, 200); assert.equal(sw.body.ativa, 2);
  assert.ok(await waitClose(sock), 'o tempo real da sessão cai ao trocar de empresa');
  const me = await get('/api/me', ana);
  assert.equal(me.body.company_id, 2); assert.equal(me.body.home_company_id, 1); assert.equal(me.body.role, 'agent'); assert.equal(me.body.atendimento, false);
  assert.deepEqual(userIds(await get('/api/users', ana)), ['bob', 'carla']);
  assert.equal((await get('/api/chats', ana)).status, 403, 'com a empresa B ativa, nada do atendimento da principal');
  await assert.rejects(connectSocket(ana), /recusado/);
  assert.equal((await post('/api/empresa-ativa', { company_id: 3 }, ana)).status, 404, 'empresa não liberada');
  assert.equal((await get('/api/me', ana)).body.company_id, 2);
  const d = dbx();
  const logs = d.prepare("SELECT company_id, actor_id, detail FROM audit_log WHERE action = 'empresa_ativa.trocada' ORDER BY id").all();
  d.close();
  assert.deepEqual(logs.map((l) => l.company_id).sort(), [1, 2], 'registrada na empresa de onde saiu e na de destino');
  assert.equal(JSON.parse(logs[0].detail).para, 2);
  // volta para a principal
  assert.equal((await post('/api/empresa-ativa', { company_id: 1 }, ana)).status, 200);
  assert.equal((await get('/api/chats', ana)).status, 200);
  assert.ok(!userIds(await get('/api/users', ana)).includes('bob'));
});

test('a troca vale só para a sessão: outro aparelho da mesma pessoa continua na empresa de origem', async () => {
  const outro = await login('ana', 'ana-senha-boa-7');
  assert.equal((await post('/api/empresa-ativa', { company_id: 2 }, ana)).status, 200);
  assert.equal((await get('/api/me', outro)).body.company_id, 1);
  assert.equal((await get('/api/me', ana)).body.company_id, 2);
});

test('acesso retirado: a sessão volta sozinha para a empresa de origem', async () => {
  assert.equal((await del(`/api/empresa-ativa/acessos/${anaId}/2`, ana)).status, 403, 'atendente não retira');
  assert.equal((await del(`/api/empresa-ativa/acessos/${anaId}/2`, adm)).status, 200);
  assert.equal((await get('/api/me', ana)).body.company_id, 1);
  assert.equal((await post('/api/empresa-ativa', { company_id: 2 }, ana)).status, 404);
  const lista = await get('/api/empresa-ativa/acessos', adm);
  assert.ok(lista.body.acessos.find((a) => a.user_id === anaId && a.company_id === 2).revoked_at, 'o histórico fica');
  assert.equal((await get('/api/empresa-ativa/acessos', ana)).status, 403);
});

test('administrador da matriz cadastra a equipe do licenciado trabalhando na empresa dele; lá não é matriz', async () => {
  assert.equal((await post('/api/empresa-ativa/acessos', { user_id: 1, company_id: 2, role: 'admin' }, adm)).status, 200);
  assert.equal((await post('/api/empresa-ativa', { company_id: 2 }, adm)).status, 200);
  assert.equal((await post('/api/users', { name: 'Dani B', username: 'dani', password: 'dani-senha-boa-7', role: 'agent' }, adm)).status, 200);
  const d = dbx(); assert.equal(d.prepare("SELECT company_id FROM users WHERE username = 'dani'").pluck().get(), 2); d.close();
  assert.equal((await get('/api/licenciamento/resumo', adm)).status, 403, 'na empresa do licenciado não administra o licenciamento');
  assert.equal((await post('/api/empresa-ativa/acessos', { user_id: anaId, company_id: 3 }, adm)).status, 403, 'só libera acessos com a empresa principal ativa');
  assert.equal((await post('/api/empresa-ativa', { company_id: 1 }, adm)).status, 200);
  assert.equal((await get('/api/chats', adm)).status, 200);
});

test('empresa do licenciado desativada: a equipe dele não entra e a sessão aberta cai', async () => {
  const d = dbx(); d.prepare('UPDATE companies SET active = 0 WHERE id = 2').run(); d.close();
  assert.equal((await get('/api/me', bob)).status, 401);
  const r = await post('/api/login', { username: 'bob', password: 'bob-senha-boa-7' });
  assert.equal(r.status, 403); assert.equal(r.body.code, 'EMPRESA_INATIVA');
  assert.equal((await post('/api/login', { username: 'admin', password: 'admin123' })).status, 200, 'a empresa principal segue entrando');
});

test('P-47: /api/me não entrega o QR de pareamento do WhatsApp a atendente da empresa principal; administrador recebe o estado inteiro', async () => {
  const meAna = await get('/api/me', ana);
  assert.equal(meAna.status, 200);
  assert.ok(meAna.body.whatsapp && 'qr' in meAna.body.whatsapp);
  assert.equal(meAna.body.whatsapp.qr, null);
  const meAdm = await get('/api/me', adm);
  assert.ok(meAdm.body.whatsapp && typeof meAdm.body.whatsapp.status === 'string');
});
