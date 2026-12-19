// Licenciamento — regras do plano (migração 126) com o servidor de verdade: o portão roda dentro de auth().
// Desligado (padrão) nada muda para o licenciado nem para a SAL; "só avisar" deixa cadastrar com o cabeçalho de aviso;
// "bloquear" recusa com mensagem clara; exceção do administrador da SAL libera; módulos fora do plano só com a opção
// global ligada, nunca para a empresa principal.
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

let child, base, logs = '';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-lic-regras-srv-'));
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
const cookieOf = (res) => (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
async function call(method, url, body, cookie) {
  const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let json = {}; try { json = await res.json(); } catch { json = {}; }
  return { status: res.status, body: json, cookie: cookieOf(res), aviso: res.headers.get('x-licenciamento-aviso') };
}
const dbx = () => new Database(path.join(dataDir, 'zapdesk.db'));
const login = async (username, password) => { const r = await call('POST', '/api/login', { username, password }); assert.equal(r.status, 200, `${username}: ${JSON.stringify(r.body)} ${logs.slice(-500)}`); return r.cookie; };
function cnpj(n) {
  const b = String(n).padStart(8, '0').slice(0, 8) + '0001';
  const dv = (s, w) => { const r = s.split('').reduce((a, c, i) => a + Number(c) * w[i], 0) % 11; return r < 2 ? 0 : 11 - r; };
  const d1 = dv(b, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return `${b}${d1}${dv(b + d1, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])}`;
}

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
});
after(() => { if (child && child.exitCode == null) child.kill('SIGTERM'); });

let adm, lic, planId, licId, tid;
const NOVO = (n) => ({ name: `Equipe ${n}`, username: `equipe${n}`, password: 'Senha-Forte-2026!x', role: 'agent' });

test('preparação: plano com limite 1 usuário e só Frota; licenciado ativo com um administrador próprio', async () => {
  adm = await login('admin', 'admin123');
  const p = await call('POST', '/api/licenciamento/planos', { name: 'Plano servidor 126', modules: ['frota'], max_users: '1', max_vehicles: '', max_units: '' }, adm);
  assert.equal(p.status, 200, JSON.stringify(p.body));
  assert.equal(p.body.limit_mode, 'avisar');
  planId = p.body.id;
  const l = await call('POST', '/api/licenciamento/licenciados', { razao_social: 'Licenciado Servidor Ltda', cnpj: cnpj(4242), plan_id: planId, status: 'ativo' }, adm);
  assert.equal(l.status, 200, JSON.stringify(l.body));
  licId = l.body.id; tid = l.body.tenant_company_id;
  const d = dbx();
  d.prepare("INSERT INTO users (name, username, password_hash, role, company_id) VALUES ('Lia Licenciada', 'lia', ?, 'admin', ?)").run(bcrypt.hashSync('lia-senha-boa-126', 10), tid);
  d.close();
  lic = await login('lia', 'lia-senha-boa-126');
  const me = await call('GET', '/api/me', null, lic);
  assert.equal(me.body.company_id, tid);
  const mp = await call('GET', '/api/licenciamento/meu-plano', null, lic);
  assert.equal(mp.status, 200);
  assert.equal(mp.body.licenciado, true); assert.equal(mp.body.bloqueio_modulos, false);
  assert.equal((await call('GET', '/api/licenciamento/meu-plano', null, adm)).body.licenciado, false);
});

test('desligado (padrão): módulo fora do plano continua acessível e o cadastro acima do limite só avisa', async () => {
  const rh = await call('GET', '/api/rh/meta', null, lic);
  assert.notEqual(rh.status, 403, 'RH fora do plano, mas a opção está desligada');
  assert.notEqual(rh.body.code, 'MODULO_FORA_DO_PLANO');
  const fin = await call('GET', '/api/financeiro/meta', null, lic);
  assert.notEqual(fin.body.code, 'MODULO_FORA_DO_PLANO');
  // 1 de 1 usuário: só avisar → cadastra, com aviso
  const u = await call('POST', '/api/users', NOVO(1), lic);
  assert.equal(u.status, 200, JSON.stringify(u.body));
  assert.match(decodeURIComponent(u.aviso || ''), /Limite do plano atingido: 1 de 1 usuários/);
  // a SAL não recebe aviso nem bloqueio
  const s = await call('POST', '/api/users', NOVO('sal1'), adm);
  assert.equal(s.status, 200); assert.equal(s.aviso, null);
});

test('bloquear: a equipe do licenciado recebe 403 claro; exceção do administrador da SAL libera', async () => {
  const m = await call('PUT', `/api/licenciamento/planos/${planId}/limite-modo`, { limit_mode: 'bloquear' }, adm);
  assert.equal(m.status, 200);
  const r = await call('POST', '/api/users', NOVO(2), lic);
  assert.equal(r.status, 403); assert.equal(r.body.code, 'LIMITE_DO_PLANO');
  assert.match(r.body.error, /2 de 1 usuários.*bloqueados/);
  assert.equal((await call('POST', '/api/users', NOVO('sal2'), adm)).status, 200, 'a SAL continua cadastrando');
  // o licenciado não libera exceção para si
  assert.equal((await call('POST', '/api/licenciamento/excecoes', { licensee_id: licId, resource: 'users', extra: 5, reason: 'eu mesmo' }, lic)).status, 403);
  const ex = await call('POST', '/api/licenciamento/excecoes', { licensee_id: licId, resource: 'users', extra: 2, reason: 'Reforço de equipe (teste)' }, adm);
  assert.equal(ex.status, 200, JSON.stringify(ex.body));
  assert.equal((await call('POST', '/api/users', NOVO(3), lic)).status, 200);
  assert.equal((await call('POST', '/api/users', NOVO(4), lic)).status, 403, 'limite efetivo 1 + 2 = 3 atingido');
});

test('módulos fora do plano: só com a opção ligada, só para o licenciado; a SAL e o atendimento não mudam', async () => {
  const on = await call('PUT', '/api/licenciamento/opcoes', { bloquear_modulos: true }, adm);
  assert.equal(on.status, 200); assert.equal(on.body.bloquear_modulos, true);
  const rh = await call('GET', '/api/rh/meta', null, lic);
  assert.equal(rh.status, 403); assert.equal(rh.body.code, 'MODULO_FORA_DO_PLANO');
  assert.match(rh.body.error, /RH.*não está no plano/);
  const frota = await call('GET', '/api/frota/veiculos', null, lic);
  assert.equal(frota.status, 200, 'Frota está no plano');
  // a empresa principal não é afetada
  assert.notEqual((await call('GET', '/api/rh/meta', null, adm)).body.code, 'MODULO_FORA_DO_PLANO');
  assert.equal((await call('GET', '/api/frota/veiculos', null, adm)).status, 200);
  assert.equal((await call('GET', '/api/chats', null, adm)).status, 200, 'atendimento da SAL intacto');
  // atendimento do licenciado continua com o portão da 111 (não com o do plano)
  assert.equal((await call('GET', '/api/chats', null, lic)).body.code, 'ATENDIMENTO_DA_EMPRESA_PRINCIPAL');
  const off = await call('PUT', '/api/licenciamento/opcoes', { bloquear_modulos: false }, adm);
  assert.equal(off.body.bloquear_modulos, false);
  assert.notEqual((await call('GET', '/api/rh/meta', null, lic)).body.code, 'MODULO_FORA_DO_PLANO', 'desligado de novo');
  const d = dbx();
  assert.ok(d.prepare("SELECT 1 FROM audit_log WHERE action = 'licenciamento.opcoes_alteradas' AND company_id = 1").get());
  assert.ok(d.prepare("SELECT 1 FROM audit_log WHERE action = 'licenciamento.limite_bloqueado' AND company_id = 1").get());
  d.close();
});
