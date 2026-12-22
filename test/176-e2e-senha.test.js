// Frente 176 — com o servidor de verdade: as senhas ATUAIS continuam entrando (ninguém é forçado a trocar), a regra
// decidida (letras e números, não repetir as últimas) vale só na próxima troca/definição, a expiração (opcional, vem
// desligada) bloqueia tudo menos trocar a própria senha, e as rotas novas estão montadas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';

let child, base, logs = '';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-176-e2e-'));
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
const put = (u, b, c) => call('PUT', u, b, c);
const dbx = () => new Database(path.join(dataDir, 'zapdesk.db'));
const login = async (username, password) => { const r = await post('/api/login', { username, password }); assert.equal(r.status, 200, `${username}: ${JSON.stringify(r.body)}`); return r.cookie; };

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

let adm, velha, velhaId;

test('senhas atuais continuam entrando: senha antiga só com letras faz login e usa a plataforma normalmente', async () => {
  adm = await login('admin', 'admin123'); // a senha de sempre (está até na lista das "muito comuns"): entra
  const d = dbx();
  velhaId = Number(d.prepare("INSERT INTO users (name, username, password_hash, role, company_id) VALUES ('Vera Antiga', 'vera', ?, 'agent', 1)").run(bcrypt.hashSync('senhaantigasoletras', 10)).lastInsertRowid);
  d.close();
  velha = await login('vera', 'senhaantigasoletras');
  assert.equal((await get('/api/me', velha)).status, 200);
  assert.equal((await get('/api/chats', velha)).status, 200, 'nada bloqueado');
  const s = await get('/api/sistema-176/minha-senha', velha);
  assert.equal(s.status, 200); assert.equal(s.body.expirada, false); assert.equal(s.body.expira_dias, 0);
  assert.deepEqual(s.body.exigencias, ['uma letra', 'um número']); assert.equal(s.body.historico, 5);
});

test('a regra vale na próxima definição/troca: letras e números; não repetir a atual nem as anteriores', async () => {
  const semNumero = await post('/api/users', { name: 'Nova Pessoa', username: 'nova', password: 'somenteletras', role: 'agent' }, adm);
  assert.equal(semNumero.status, 400); assert.equal(semNumero.body.code, 'SENHA_COMPOSICAO');
  assert.equal((await post('/api/users', { name: 'Nova Pessoa', username: 'nova', password: 'letras-e-numero-1', role: 'agent' }, adm)).status, 200);
  // Vera troca a própria senha: sem número não; igual à atual não; boa sim
  const t1 = await patch(`/api/users/${velhaId}`, { password: 'outrasoletras', current_password: 'senhaantigasoletras' }, velha);
  assert.equal(t1.status, 400); assert.equal(t1.body.code, 'SENHA_COMPOSICAO');
  assert.equal((await patch(`/api/users/${velhaId}`, { password: 'vera-nova-senha-1', current_password: 'senhaantigasoletras' }, velha)).status, 200);
  const rep = await patch(`/api/users/${velhaId}`, { password: 'vera-nova-senha-1', current_password: 'vera-nova-senha-1' }, velha);
  assert.equal(rep.status, 400); assert.equal(rep.body.code, 'SENHA_REPETIDA');
  assert.equal((await patch(`/api/users/${velhaId}`, { password: 'vera-nova-senha-2', current_password: 'vera-nova-senha-1' }, velha)).status, 200);
  const volta = await patch(`/api/users/${velhaId}`, { password: 'vera-nova-senha-1', current_password: 'vera-nova-senha-2' }, velha);
  assert.equal(volta.body.code, 'SENHA_REPETIDA', 'a anterior também não');
  // o administrador trocando a senha de outra pessoa segue a mesma regra
  assert.equal((await patch(`/api/users/${velhaId}`, { password: 'vera-nova-senha-2' }, adm)).body.code, 'SENHA_REPETIDA');
  const d = dbx();
  const hist = d.prepare('SELECT password_hash FROM password_history WHERE user_id = ?').all(velhaId);
  d.close();
  assert.ok(hist.length >= 2 && hist.every((h) => /^\$2[aby]\$/.test(h.password_hash)), 'histórico só com hash');
  await login('vera', 'vera-nova-senha-2');
});

test('regras de senha pela rota: atendente 403; administrador liga a expiração; vencida, só troca a própria senha', async () => {
  assert.equal((await put('/api/sistema-176/senha', { historico: 0 }, velha)).status, 403);
  const on = await put('/api/sistema-176/senha', { expira_dias: 30 }, adm);
  assert.equal(on.status, 200); assert.equal(on.body.regras.expira_dias, 30);
  assert.equal((await get('/api/chats', velha)).status, 200, 'ligar não expira ninguém na hora');
  const d = dbx();
  d.prepare("UPDATE company_settings SET value = '1000' WHERE key = 'seg176_senha_expira_desde'").run();
  d.prepare('UPDATE users SET password_changed_at = 1000 WHERE id = ?').run(velhaId);
  d.close();
  const bloq = await get('/api/chats', velha);
  assert.equal(bloq.status, 403); assert.equal(bloq.body.code, 'SENHA_EXPIRADA'); assert.match(bloq.body.error, /senha expirou/);
  assert.equal((await get('/api/me', velha)).status, 200);
  assert.equal((await get('/api/sistema-176/minha-senha', velha)).body.expirada, true);
  assert.equal((await patch(`/api/users/${velhaId}`, { password: 'vera-depois-de-expirar-3', current_password: 'vera-nova-senha-2' }, velha)).status, 200);
  assert.equal((await get('/api/chats', velha)).status, 200, 'trocou: volta ao normal');
  // vale para todos, administrador incluído: ele também troca a própria senha e só então segue
  const admBloq = await put('/api/sistema-176/senha', { expira_dias: 0 }, adm);
  assert.equal(admBloq.status, 403); assert.equal(admBloq.body.code, 'SENHA_EXPIRADA');
  const me = await get('/api/me', adm);
  assert.equal((await patch(`/api/users/${me.body.id}`, { password: 'admin-nova-senha-4', current_password: 'admin123' }, adm)).status, 200);
  assert.equal((await put('/api/sistema-176/senha', { expira_dias: 0 }, adm)).body.regras.expira_dias, 0);
});

test('rotas novas montadas e página com os arquivos da frente (cache-busting)', async () => {
  assert.equal((await get('/api/busca/abas')).status, 401);
  assert.equal((await get('/api/busca/abas', adm)).status, 200);
  assert.equal((await get('/api/sistema-176/regionais', adm)).status, 200);
  assert.equal((await get('/api/sistema-176/logos', adm)).status, 200);
  assert.equal((await get('/api/sistema-176/preferencias', velha)).status, 200);
  assert.equal((await get('/api/frente-176/financeiro/sugestoes-apolice', adm)).status, 200);
  assert.equal((await get('/api/frente-176/reservas/999999/whatsapp', adm)).status, 404);
  const html = await (await fetch(`${base}/`)).text();
  assert.match(html, /src="\/frente176\.js\?v=[^"]+"/); assert.match(html, /href="\/css\/176\.css\?v=[^"]+"/);
  assert.ok(html.indexOf('/frente176.js') < html.indexOf('/flow-editor.js'), 'antes do flow-editor.js');
});
