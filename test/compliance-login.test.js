// Login de verdade com a verificação em duas etapas (Missão M20): sobe o src/server.js num banco temporário e confere
// que (1) quem NÃO ligou a 2FA entra exatamente como antes (mesma resposta, mesmo cookie, mesma mensagem de erro),
// (2) quem ligou precisa do código (sem código, nenhuma sessão é criada), (3) "Entrar com outra conta" segue a mesma
// regra, (4) o login do portal (Minha conta no site) não mudou. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

let child, base, logs = '';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-login2fa-'));
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32dec = (s) => { let bits = 0, v = 0; const out = []; for (const ch of s) { v = (v << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(out); };
function totp(key, ms) {
  const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(Math.floor(ms / 30000)));
  const h = crypto.createHmac('sha1', key).update(c).digest(); const o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
const cookieOf = (res) => (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
async function post(url, body, cookie) {
  const res = await fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => ({})), cookie: cookieOf(res), setCookie: res.headers.getSetCookie?.() || [] };
}

before(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ['src/server.js'], { cwd: path.resolve('.'), env: { ...process.env, DATA_DIR: dataDir, PORT: String(port), DOCS_ENCRYPTION_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => { logs += d; });
  child.stderr.on('data', (d) => { logs += d; });
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(`${base}/api/me`); if (r.status === 401) return; } catch { /* subindo */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`servidor não subiu:\n${logs}`);
});
after(() => { if (child && child.exitCode == null) child.kill('SIGTERM'); });

let adminCookie, secret, recovery;
test('quem NÃO tem 2FA entra exatamente como antes (admin/admin123)', async () => {
  const bad = await post('/api/login', { username: 'admin', password: 'errada' });
  assert.equal(bad.status, 401);
  assert.match(bad.body.error, /^Usuário ou senha incorretos/);
  assert.equal(bad.body.need_2fa, undefined);
  const r = await post('/api/login', { username: 'admin', password: 'admin123' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true }, 'mesma resposta de sempre');
  assert.ok(r.setCookie.some((c) => c.startsWith('zapdesk_session=') && /HttpOnly/.test(c)));
  adminCookie = r.cookie;
  const me = await fetch(`${base}/api/me`, { headers: { cookie: adminCookie } });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).username, 'admin');
  // cria uma pessoa da equipe: entra só com senha (2FA desligada por padrão)
  const u = await post('/api/users', { name: 'Bia Teste', username: 'bia', password: 'bia-senha-1', role: 'agent' }, adminCookie);
  assert.equal(u.status, 200, JSON.stringify(u.body));
  const b = await post('/api/login', { username: 'bia', password: 'bia-senha-1' });
  assert.equal(b.status, 200); assert.deepEqual(b.body, { ok: true });
  // liga a 2FA pelo perfil
  const ini = await post('/api/compliance/2fa/iniciar', { password: 'bia-senha-1' }, b.cookie);
  assert.equal(ini.status, 200, JSON.stringify(ini.body));
  secret = ini.body.secret;
  const conf = await post('/api/compliance/2fa/confirmar', { code: totp(b32dec(secret), Date.now()) }, b.cookie);
  assert.equal(conf.status, 200, JSON.stringify(conf.body));
  recovery = conf.body.recovery_codes;
  assert.equal(recovery.length, 10);
});

test('quem ligou a 2FA: sem código não entra (nenhuma sessão); com o código entra', async () => {
  const noCode = await post('/api/login', { username: 'bia', password: 'bia-senha-1' });
  assert.equal(noCode.status, 401);
  assert.equal(noCode.body.need_2fa, true);
  assert.equal(noCode.setCookie.length, 0, 'nenhum cookie de sessão');
  const wrongPass = await post('/api/login', { username: 'bia', password: 'x', code: '123456' });
  assert.equal(wrongPass.status, 401); assert.equal(wrongPass.body.need_2fa, undefined, 'senha errada continua a mensagem de sempre');
  const code = totp(b32dec(secret), Date.now() + 30000); // o passo atual foi gasto na confirmação
  const ok = await post('/api/login', { username: 'bia', password: 'bia-senha-1', code });
  assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.deepEqual(ok.body, { ok: true });
  assert.ok(ok.setCookie.some((c) => c.startsWith('zapdesk_session=')));
  const again = await post('/api/login', { username: 'bia', password: 'bia-senha-1', code });
  assert.equal(again.status, 401, 'o mesmo código não vale duas vezes');
});

test('"Entrar com outra conta" segue a mesma regra; admin sem 2FA continua sem código', async () => {
  const add0 = await post('/api/accounts/add', { username: 'bia', password: 'bia-senha-1' }, adminCookie);
  assert.equal(add0.status, 401); assert.equal(add0.body.need_2fa, true);
  const add = await post('/api/accounts/add', { username: 'bia', password: 'bia-senha-1', code: recovery[0] }, adminCookie);
  assert.equal(add.status, 200, JSON.stringify(add.body)); assert.equal(add.body.name, 'Bia Teste');
  const adm = await post('/api/login', { username: 'admin', password: 'admin123' });
  assert.equal(adm.status, 200); assert.deepEqual(adm.body, { ok: true });
});

test('login do portal (Minha conta no site, CPF/CNPJ) não mudou', async () => {
  const r = await post('/portal/api/login/start', { audience: 'cliente', doc: '111.111.111-11' });
  assert.equal(r.body.code, 'DOCUMENTO_INVALIDO');
});
