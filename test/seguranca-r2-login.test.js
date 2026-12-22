// SAL SECURITY rodada 2 (migração 105) com o servidor de verdade: trocar a PRÓPRIA senha exige a senha atual (sem
// trancar o login de ninguém), o administrador troca a de outra pessoa sem ela, os outros aparelhos saem; encerrar
// sessão ou desativar a pessoa derruba na hora o tempo real (socket.io) daquela sessão; GET /api/users só mostra a
// equipe da empresa de quem pede e o administrador não mexe em usuário de outra empresa. Rodar: npm test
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
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-seg2-'));
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
const cookieOf = (res) => (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
async function call(method, url, body, cookie) {
  const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let json = {}; try { json = await res.json(); } catch { json = {}; }
  return { status: res.status, body: json, cookie: cookieOf(res) };
}
const post = (u, b, c) => call('POST', u, b, c);
const get = (u, c) => call('GET', u, null, c);
const patch = (u, b, c) => call('PATCH', u, b, c);
const dbx = () => new Database(path.join(dataDir, 'zapdesk.db'));
const login = async (username, password) => { const r = await post('/api/login', { username, password }); assert.equal(r.status, 200, `${username}: ${JSON.stringify(r.body)}`); return r.cookie; };

/** Cliente socket.io mínimo (protocolo Engine.IO 4 por WebSocket) com o cookie da sessão. */
function connectSocket(cookie) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/socket.io/?EIO=4&transport=websocket`, { headers: { cookie } });
    const s = { ws, events: [], closed: false, kicked: false };
    s.closedP = new Promise((r) => ws.on('close', () => { s.closed = true; r(); }));
    ws.on('message', (raw) => {
      const m = raw.toString();
      if (m.startsWith('0')) ws.send('40');
      else if (m === '2') ws.send('3');
      else if (m.startsWith('40')) resolve(s);
      else if (m.startsWith('44')) reject(new Error(`recusado: ${m}`));
      else if (m === '41') s.kicked = true;
      else if (m.startsWith('42')) { try { s.events.push(JSON.parse(m.slice(2))[0]); } catch { /* ignora */ } }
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
    try { const r = await fetch(`${base}/api/me`); if (r.status === 401) return; } catch { /* subindo */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`servidor não subiu:\n${logs}`);
});
after(() => { if (child && child.exitCode == null) child.kill('SIGTERM'); });

let adm, biaId;
test('trocar a própria senha exige a senha atual; errar a atual não tranca o login', async () => {
  adm = await login('admin', 'admin123');
  assert.equal((await post('/api/users', { name: 'Bia Teste', username: 'bia', password: 'bia-senha-boa-7', role: 'agent' }, adm)).status, 200);
  const d = dbx(); biaId = d.prepare("SELECT id FROM users WHERE username = 'bia'").get().id; d.close();
  const pc = await login('bia', 'bia-senha-boa-7');
  const cel = await login('bia', 'bia-senha-boa-7');
  const sem = await patch(`/api/users/${biaId}`, { password: 'bia-senha-nova-7' }, pc);
  assert.equal(sem.status, 400); assert.equal(sem.body.code, 'SENHA_ATUAL_OBRIGATORIA');
  for (let i = 0; i < 3; i++) {
    const errada = await patch(`/api/users/${biaId}`, { password: 'bia-senha-nova-7', current_password: 'chute' }, pc);
    assert.equal(errada.status, 400); assert.equal(errada.body.code, 'SENHA_ATUAL_INCORRETA');
  }
  assert.equal((await get('/api/me', pc)).status, 200, 'errar a senha atual não desloga');
  assert.equal((await post('/api/login', { username: 'bia', password: 'bia-senha-boa-7' })).status, 200, 'e não conta como tentativa de login (não bloqueia a entrada)');
  const ok = await patch(`/api/users/${biaId}`, { password: 'bia-senha-nova-7', current_password: 'bia-senha-boa-7' }, pc);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal((await get('/api/me', pc)).status, 200, 'este aparelho continua');
  assert.equal((await get('/api/me', cel)).status, 401, 'os outros aparelhos saíram');
  assert.equal((await post('/api/login', { username: 'bia', password: 'bia-senha-boa-7' })).status, 401);
  await login('bia', 'bia-senha-nova-7');
  const fraca = await patch(`/api/users/${biaId}`, { password: '123', current_password: 'bia-senha-nova-7' }, pc);
  assert.equal(fraca.status, 400, 'a política de senha continua valendo');
});

test('administrador troca a senha de outra pessoa sem a senha atual dela; a própria senha do administrador pede a atual', async () => {
  const r = await patch(`/api/users/${biaId}`, { password: 'bia-senha-admin-7' }, adm);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await login('bia', 'bia-senha-admin-7');
  const me = await get('/api/me', adm);
  const own = await patch(`/api/users/${me.body.id}`, { password: 'admin-senha-nova-7' }, adm);
  assert.equal(own.body.code, 'SENHA_ATUAL_OBRIGATORIA');
  assert.equal((await post('/api/login', { username: 'admin', password: 'admin123' })).status, 200, 'o administrador continua entrando com a senha de sempre');
  const d = dbx();
  const acts = d.prepare("SELECT action FROM audit_log WHERE action IN ('usuario.senha_trocada', 'usuario.senha_trocada_admin', 'usuario.senha_atual_incorreta')").all().map((a) => a.action);
  d.close();
  assert.ok(acts.includes('usuario.senha_trocada') && acts.includes('usuario.senha_trocada_admin') && acts.includes('usuario.senha_atual_incorreta'));
});

test('tempo real: encerrar a sessão derruba o socket dela na hora; as outras conexões continuam', async () => {
  const c1 = await login('bia', 'bia-senha-admin-7');
  const c2 = await login('bia', 'bia-senha-admin-7');
  const s1 = await connectSocket(c1);
  const s2 = await connectSocket(c2);
  const sa = await connectSocket(adm);
  const minhas = await get('/api/seguranca/minhas-sessoes', c1);
  const atual = minhas.body.sessoes.find((s) => s.atual);
  const outras = minhas.body.sessoes.filter((s) => !s.atual);
  // encerra (pelo c2) a sessão c1
  const alvo = (await get('/api/seguranca/minhas-sessoes', c2)).body.sessoes.find((s) => s.id === atual.id);
  assert.ok(alvo && outras.length >= 1);
  assert.equal((await post(`/api/seguranca/minhas-sessoes/${alvo.id}/encerrar`, {}, c2)).status, 200);
  assert.equal(await waitClose(s1), true, 'o socket da sessão encerrada caiu');
  assert.ok(s1.events.includes('session:ended'), 'e recebeu o aviso para voltar ao login');
  assert.equal(s2.closed, false, 'a outra sessão dela continua conectada');
  assert.equal(sa.closed, false, 'o administrador continua conectado');
  // socket com cookie já sem sessão não conecta
  await assert.rejects(connectSocket(c1));
  // administrador encerra todas as sessões dela
  assert.equal((await post(`/api/seguranca/usuarios/${biaId}/encerrar-sessoes`, {}, adm)).status, 200);
  assert.equal(await waitClose(s2), true, 'encerrada pelo administrador: caiu');
  assert.equal(sa.closed, false);
  sa.ws.close();
});

test('tempo real: pessoa desativada cai na hora; senha trocada pelo administrador também derruba', async () => {
  const c = await login('bia', 'bia-senha-admin-7');
  const s = await connectSocket(c);
  assert.equal((await patch(`/api/users/${biaId}`, { password: 'bia-senha-outra-7' }, adm)).status, 200);
  assert.equal(await waitClose(s), true, 'senha trocada pelo administrador derruba as sessões e o tempo real');
  const c2 = await login('bia', 'bia-senha-outra-7');
  const s2 = await connectSocket(c2);
  assert.equal((await patch(`/api/users/${biaId}`, { active: false }, adm)).status, 200);
  assert.equal(await waitClose(s2), true, 'desativada: caiu');
  assert.equal((await post('/api/login', { username: 'bia', password: 'bia-senha-outra-7' })).status, 401);
  assert.equal((await patch(`/api/users/${biaId}`, { active: true }, adm)).status, 200);
  await login('bia', 'bia-senha-outra-7');
});

test('GET /api/users só mostra a equipe da própria empresa; administrador não mexe em usuário de outra empresa', async () => {
  const d = dbx();
  d.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra Locadora', 'outra', 0)").run();
  d.prepare("INSERT INTO users (name, username, password_hash, role, company_id) VALUES ('Admin Dois', 'admin2', ?, 'admin', 2)").run(bcrypt.hashSync('admin2-senha-boa-7', 10));
  d.close();
  const adm2 = await login('admin2', 'admin2-senha-boa-7');
  const l1 = await get('/api/users', adm);
  assert.ok(l1.body.some((u) => u.username === 'bia') && l1.body.some((u) => u.username === 'admin'), 'a empresa 1 continua vendo os seus (atribuição de conversas, responsáveis)');
  assert.ok(!l1.body.some((u) => u.username === 'admin2'));
  const l2 = await get('/api/users', adm2);
  assert.deepEqual(l2.body.map((u) => u.username), ['admin2']);
  // usuário criado pelo administrador da empresa 2 fica na empresa 2
  assert.equal((await post('/api/users', { name: 'Caio Dois', username: 'caio2', password: 'caio2-senha-boa-7', role: 'agent' }, adm2)).status, 200);
  assert.deepEqual((await get('/api/users', adm2)).body.map((u) => u.username).sort(), ['admin2', 'caio2']);
  assert.ok(!(await get('/api/users', adm)).body.some((u) => u.username === 'caio2'));
  // não troca senha, não desativa e não mexe nos setores de quem é de outra empresa
  assert.equal((await patch(`/api/users/${biaId}`, { password: 'invasao-123456' }, adm2)).status, 404);
  assert.equal((await patch(`/api/users/${biaId}`, { active: false }, adm2)).status, 404);
  assert.equal((await call('PUT', `/api/users/${biaId}/departments`, { ids: [] }, adm2)).status, 404);
  await login('bia', 'bia-senha-outra-7');
  // atendente continua sem poder mexer em ninguém
  const bia = await login('bia', 'bia-senha-outra-7');
  assert.equal((await patch('/api/users/1', { name: 'X' }, bia)).status, 403);
});
