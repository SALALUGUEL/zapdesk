// SAL SECURITY (migração 093) com o servidor de verdade: sobe o src/server.js num banco temporário e confere
// "Minhas sessões" (aparelho, encerrar outra sessão), administrador encerrando as sessões de alguém, política de senha
// (só ao criar/trocar), bloqueio configurável e desbloqueio pelo administrador, expiração por inatividade, aviso de
// aparelho novo na auditoria, perfis de permissão, matriz exportável e que o login de sempre não mudou.
// A exigência de 2FA dos administradores fica suspensa pela válvula de emergência só para simplificar (o login com
// 2FA é conferido em test/compliance-login.test.js). Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import Database from 'better-sqlite3';

let child, base, logs = '';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-seg-'));
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
const cookieOf = (res) => (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
const UA_PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const UA_CEL = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36';
const UA_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
async function call(method, url, body, cookie, ua = UA_PC) {
  const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'user-agent': ua, ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const type = res.headers.get('content-type') || '';
  const raw = Buffer.from(await res.arrayBuffer());
  let json = {}; if (type.includes('json')) { try { json = JSON.parse(raw.toString()); } catch { json = {}; } }
  return { status: res.status, body: json, raw, type, cookie: cookieOf(res), setCookie: res.headers.getSetCookie?.() || [] };
}
const post = (u, b, c, ua) => call('POST', u, b, c, ua);
const get = (u, c, ua) => call('GET', u, null, c, ua);
const put = (u, b, c, ua) => call('PUT', u, b, c, ua);
const patch = (u, b, c, ua) => call('PATCH', u, b, c, ua);
const dbx = () => new Database(path.join(dataDir, 'zapdesk.db'));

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

let adm, bia1, bia2, biaId;
test('login de sempre não mudou e a política de senha vale só para senha nova', async () => {
  const a = await post('/api/login', { username: 'admin', password: 'admin123' });
  assert.equal(a.status, 200, JSON.stringify(a.body) + logs); assert.deepEqual(a.body, { ok: true });
  adm = a.cookie;
  const curta = await post('/api/users', { name: 'Bia', username: 'bia', password: 'abc12', role: 'agent' }, adm);
  assert.equal(curta.status, 400); assert.equal(curta.body.code, 'SENHA_CURTA');
  const comum = await post('/api/users', { name: 'Bia', username: 'bia', password: '12345678', role: 'agent' }, adm);
  assert.equal(comum.body.code, 'SENHA_FRACA');
  const igual = await post('/api/users', { name: 'Bia', username: 'biazinha', password: 'biazinha', role: 'agent' }, adm);
  assert.equal(igual.body.code, 'SENHA_FRACA');
  const ok = await post('/api/users', { name: 'Bia Teste', username: 'bia', password: 'bia-senha-boa-7', role: 'agent' }, adm);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  biaId = dbx().prepare("SELECT id FROM users WHERE username = 'bia'").get().id;
  const troca = await patch(`/api/users/${biaId}`, { password: '123' }, adm);
  assert.equal(troca.status, 400, 'troca de senha também segue a política');
});

test('Minhas sessões: dois aparelhos, encerrar o outro derruba só ele; a sessão atual não se encerra por aqui', async () => {
  const l1 = await post('/api/login', { username: 'bia', password: 'bia-senha-boa-7' }, null, UA_PC);
  assert.deepEqual(l1.body, { ok: true }); bia1 = l1.cookie;
  const l2 = await post('/api/login', { username: 'bia', password: 'bia-senha-boa-7' }, null, UA_CEL);
  bia2 = l2.cookie;
  const m = await get('/api/seguranca/minhas-sessoes', bia1);
  assert.equal(m.status, 200, JSON.stringify(m.body));
  assert.equal(m.body.sessoes.length, 2);
  const atual = m.body.sessoes.find((s) => s.atual); const outra = m.body.sessoes.find((s) => !s.atual);
  assert.equal(atual.aparelho, 'Chrome no Windows'); assert.equal(outra.aparelho, 'Chrome no Android');
  assert.ok(outra.ip);
  const self = await post(`/api/seguranca/minhas-sessoes/${atual.id}/encerrar`, {}, bia1);
  assert.equal(self.status, 400); assert.equal(self.body.code, 'SESSAO_ATUAL');
  const enc = await post(`/api/seguranca/minhas-sessoes/${outra.id}/encerrar`, {}, bia1);
  assert.equal(enc.status, 200);
  assert.equal((await get('/api/me', bia2)).status, 401, 'o celular saiu');
  assert.equal((await get('/api/me', bia1)).status, 200, 'o computador continua');
  // sessão de outra pessoa não se encerra por "minhas sessões"
  const admSess = (await get('/api/seguranca/minhas-sessoes', adm)).body.sessoes[0];
  assert.equal((await post(`/api/seguranca/minhas-sessoes/${admSess.id}/encerrar`, {}, bia1)).status, 404);
});

test('atendente não vê nem mexe na segurança da equipe (403)', async () => {
  for (const u of ['/api/seguranca/sessoes', '/api/seguranca/auditoria', '/api/seguranca/matriz', '/api/seguranca/perfis', '/api/seguranca/bloqueados', '/api/seguranca/meta', '/api/seguranca/lgpd/pedidos']) {
    assert.equal((await get(u, bia1)).status, 403, u);
  }
  assert.equal((await put('/api/seguranca/politica', { senha_min: 6 }, bia1)).status, 403);
  assert.equal((await post(`/api/seguranca/usuarios/${biaId}/aplicar-perfil`, { perfil: 'gestor' }, bia1)).status, 403);
  assert.equal((await post(`/api/seguranca/usuarios/${biaId}/encerrar-sessoes`, {}, bia1)).status, 403);
});

test('aparelho novo fica na auditoria (o primeiro login não conta) e o visualizador filtra', async () => {
  await post('/api/login', { username: 'bia', password: 'bia-senha-boa-7' }, null, UA_MAC);
  const r = await get('/api/seguranca/auditoria?acao=aparelho_novo', adm);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const linhas = r.body.list.filter((x) => x.actor_id === String(biaId));
  assert.equal(linhas.length, 2, 'Android e Mac são novos; o Windows (primeiro login) não');
  assert.ok(linhas.some((x) => JSON.parse(x.detail).aparelho === 'Safari no Mac'));
  const csv = await get('/api/seguranca/auditoria/exportar?acao=aparelho_novo', adm);
  assert.equal(csv.status, 200); assert.match(csv.type, /text\/csv/); assert.match(csv.raw.toString(), /Safari no Mac/);
});

test('administrador encerra todas as sessões de alguém', async () => {
  const t = await get('/api/seguranca/sessoes', adm);
  assert.ok(t.body.sessoes.some((s) => s.user_id === biaId));
  const r = await post(`/api/seguranca/usuarios/${biaId}/encerrar-sessoes`, {}, adm);
  assert.equal(r.status, 200); assert.ok(r.body.encerradas >= 1);
  assert.equal((await get('/api/me', bia1)).status, 401);
  assert.equal((await get('/api/me', adm)).status, 200, 'o administrador continua');
});

test('bloqueio configurável (3 tentativas) e desbloqueio pelo administrador', async () => {
  assert.equal((await put('/api/seguranca/politica', { tentativas: 3, bloqueio_min: 10 }, adm)).status, 200);
  await new Promise((r) => setTimeout(r, 1100)); // as falhas contam depois do último login certo (em segundos)
  for (let i = 0; i < 3; i++) assert.equal((await post('/api/login', { username: 'bia', password: 'errada' })).status, 401);
  const bloq = await post('/api/login', { username: 'bia', password: 'bia-senha-boa-7' });
  assert.equal(bloq.status, 429, 'bloqueada mesmo com a senha certa');
  const lista = await get('/api/seguranca/bloqueados', adm);
  assert.ok(lista.body.list.some((u) => u.username === 'bia'));
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal((await post(`/api/seguranca/bloqueados/${biaId}/desbloquear`, {}, adm)).status, 200);
  const ok = await post('/api/login', { username: 'bia', password: 'bia-senha-boa-7' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body)); bia1 = ok.cookie;
  await put('/api/seguranca/politica', { tentativas: 5, bloqueio_min: 15 }, adm);
});

test('inatividade: desligada não expira; ligada, sessão parada há mais tempo cai; sessão antiga (sem último uso) não cai de cara', async () => {
  const d = dbx();
  d.prepare('UPDATE sessions SET last_seen = ? WHERE user_id = ?').run(Date.now() - 3 * 3600e3, biaId);
  assert.equal((await get('/api/me', bia1)).status, 200, 'sem a regra, continua como antes');
  d.prepare('UPDATE sessions SET last_seen = ? WHERE user_id = ?').run(Date.now() - 3 * 3600e3, biaId);
  assert.equal((await put('/api/seguranca/politica', { inatividade_min: 60 }, adm)).status, 200);
  assert.equal((await put('/api/seguranca/politica', { inatividade_min: 7 }, adm)).status, 400, 'só as opções da lista');
  assert.equal((await get('/api/me', bia1)).status, 401, 'parada há 3 h com limite de 1 h: caiu');
  const novo = await post('/api/login', { username: 'bia', password: 'bia-senha-boa-7' });
  d.prepare('UPDATE sessions SET last_seen = NULL WHERE user_id = ?').run(biaId);
  assert.equal((await get('/api/me', novo.cookie)).status, 200, 'sessão sem último uso começa a contar agora');
  assert.equal((await get('/api/me', adm)).status, 200, 'quem está usando continua');
  await put('/api/seguranca/politica', { inatividade_min: 0 }, adm);
  bia1 = novo.cookie;
  d.close();
});

test('perfis de permissão: aplicar o modelo Financeiro; matriz exportável (CSV e XLSX); ações na auditoria', async () => {
  const p = await get('/api/seguranca/perfis', adm);
  assert.deepEqual(p.body.modelos.map((m) => m.key), ['atendente', 'comercial', 'financeiro', 'frota', 'gerente_financeiro', 'gerente_comercial', 'balcao', 'diretoria', 'crm_somente_ver', 'gestor']);
  const ap = await post(`/api/seguranca/usuarios/${biaId}/aplicar-perfil`, { perfil: 'financeiro' }, adm);
  assert.equal(ap.status, 200, JSON.stringify(ap.body));
  const me = await get('/api/me', bia1);
  assert.ok(me.body.permissions.includes('financeiro.ver'));
  const novo = await post('/api/seguranca/perfis', { name: 'Recepção', permissions: ['crm.ver', 'nao.existe'] }, adm);
  assert.equal(novo.status, 200);
  const ap2 = await post(`/api/seguranca/usuarios/${biaId}/aplicar-perfil`, { perfil: `p${novo.body.id}` }, adm);
  assert.deepEqual(ap2.body.permissions, ['crm.ver']);
  assert.equal((await post('/api/seguranca/usuarios/1/aplicar-perfil', { perfil: 'atendente' }, adm)).status, 400, 'administrador não recebe perfil');
  const m = await get('/api/seguranca/matriz', adm);
  const bia = m.body.users.find((u) => u.id === biaId);
  assert.equal(bia.perfil, 'Recepção'); assert.equal(bia.cells['crm.ver'], 'avulsa'); assert.equal(bia.cells['reservas.ver'], 'padrao');
  assert.equal(m.body.users.find((u) => u.username === 'admin').cells['financeiro.ver'], 'admin');
  const csv = await get('/api/seguranca/matriz/exportar', adm);
  assert.match(csv.raw.toString(), /Bia Teste/);
  const x = await get('/api/seguranca/matriz/exportar?formato=xlsx', adm);
  assert.match(x.type, /spreadsheetml/); assert.equal(x.raw.subarray(0, 2).toString(), 'PK');
  const aud = await get('/api/seguranca/auditoria?acao=perfil_aplicado', adm);
  assert.equal(aud.body.total, 2);
});
