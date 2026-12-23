// Central de integrações — "Testar conexão agora": só integracoes.gerenciar (HUMAN_ONLY; Lion recusado), testes
// somente de leitura com dependências FALSAS (sem rede): WhatsApp pelo estado ao vivo, Dropbox (get_current_account),
// SMTP (verify, sem enviar), caixas de e-mail (só o estado gravado), Claude (nunca chama a API), Asaas
// (GET /finance/balance, saldo não aparece; sem chave → P-05), futuras desabilitadas com o motivo, prazo de 10 s,
// limite de 1 teste a cada 30 s, log e auditoria sem segredos.
// Rodar: npm test
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-integracoes-testar-'));
delete process.env.DOCS_ENCRYPTION_KEY;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.ANTHROPIC_AUTH_TOKEN;

let db, ig, tt, setSetting, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const atendente = U(2);
const delegado = U(3, 'agent', 1, '["integracoes.gerenciar"]');
const outra = U(4, 'admin', 2);
const lion = { type: 'lion' };
const TOKEN_DBX = 'sl.TESTE_token_dropbox_nao_real_ABCDEFGHIJ';
const CHAVE_ASAAS = '$aact_TESTE_chave_nao_real_1234567890XYZW';

let relogio = 1_700_000_000_000;
let chamadas = [];
const resp = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
function deps(over = {}) {
  tt.setTestDeps({
    now: () => relogio,
    fetch: async (url, opt = {}) => { chamadas.push({ url: String(url), opt }); return resp(200, {}); },
    dropboxConnected: () => false,
    dropboxToken: async () => TOKEN_DBX,
    mailConfigured: () => false,
    smtpVerify: async () => { throw new Error('não deveria verificar'); },
    aiEnabled: () => false,
    ...over,
  });
}

before(async () => {
  ({ db, setSetting } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  ig = await import('../src/integracoes.js');
  tt = await import('../src/integracoes-testar.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid, role] of [[1, 1, 'admin'], [2, 1, 'agent'], [3, 1, 'agent'], [4, 2, 'admin']]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u${id}`, role, cid);
    db.prepare('UPDATE users SET name = ?, role = ?, company_id = ? WHERE id = ?').run(`U${id}`, role, cid, id);
  }
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: atendente.user, 3: delegado.user, 4: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/integracoes', ig.integracoesRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { tt?.setTestDeps(); server?.close(); });
beforeEach(() => { tt._resetLimites(); chamadas = []; relogio += 60_000; deps(); });

const post = async (url, user) => {
  const r = await fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-user': String(user) }, body: '{}' });
  return { status: r.status, body: await r.json() };
};
const ultimoLog = (key) => db.prepare('SELECT ok, message, actor FROM integration_logs WHERE company_id = 1 AND integration_key = ? ORDER BY id DESC LIMIT 1').get(key);

test('Testar: só administrador ou integracoes.gerenciar; atendente e Lion recusados; rota POST /:key/testar', async () => {
  ig.setProbe('whatsapp', () => ({ status: 'conectado' }));
  assert.equal((await post('/api/integracoes/whatsapp/testar', 2)).status, 403);
  await assert.rejects(() => ig.testIntegration(1, lion, 'whatsapp'), /Lion|Somente pessoas/);
  const r = await post('/api/integracoes/whatsapp/testar', 3);
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(r.body.message, 'Conectado.');
  assert.equal(typeof r.body.ms, 'number');
  assert.equal((await post('/api/integracoes/nao_existe/testar', 1)).status, 404);
});

test('Testar: limite de 1 teste por integração a cada 30 s (429), liberado depois', async () => {
  ig.setProbe('whatsapp', () => ({ status: 'aguardando_qr' }));
  const a = await post('/api/integracoes/whatsapp/testar', 1);
  assert.equal(a.status, 200);
  assert.equal(a.body.ok, false);
  const b = await post('/api/integracoes/whatsapp/testar', 1);
  assert.equal(b.status, 429);
  assert.equal(b.body.code, 'TESTE_LIMITE');
  relogio += 31_000;
  assert.equal((await post('/api/integracoes/whatsapp/testar', 1)).status, 200);
});

test('Testar: Dropbox lê a conta (POST users/get_current_account sem corpo); token nunca no log nem na auditoria', async () => {
  let r = await ig.testIntegration(1, admin, 'dropbox_backup');
  assert.equal(r.ok, false);
  assert.match(r.message, /não conectado/);
  assert.equal(chamadas.length, 0);
  tt._resetLimites();
  deps({ dropboxConnected: () => true, fetch: async (url, opt = {}) => { chamadas.push({ url: String(url), opt }); return resp(200, { account_type: { '.tag': 'basic' }, email: 'pessoa@exemplo.com' }); } });
  r = await ig.testIntegration(1, admin, 'dropbox_backup');
  assert.equal(r.ok, true, r.message);
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].url, 'https://api.dropboxapi.com/2/users/get_current_account');
  assert.equal(chamadas[0].opt.method, 'POST');
  assert.equal(chamadas[0].opt.body, undefined);
  assert.equal(chamadas[0].opt.headers.Authorization, `Bearer ${TOKEN_DBX}`);
  assert.ok(!r.message.includes('pessoa@exemplo.com'), 'não expõe o e-mail da conta');
  const log = ultimoLog('dropbox_backup');
  assert.equal(log.actor, 'teste');
  assert.equal(log.ok, 1);
  const aud = db.prepare("SELECT detail FROM audit_log WHERE action = 'integracoes.teste_conexao' ORDER BY id DESC LIMIT 1").get();
  assert.ok(aud);
  const tudo = JSON.stringify(db.prepare('SELECT message FROM integration_logs').all()) + JSON.stringify(db.prepare('SELECT detail FROM audit_log').all());
  assert.ok(!tudo.includes(TOKEN_DBX));
});

test('Testar: erro de rede e resposta 401 viram ❌ com mensagem (o servidor continua de pé)', async () => {
  deps({ dropboxConnected: () => true, fetch: async () => { throw new Error('getaddrinfo ENOTFOUND api.dropboxapi.com'); } });
  let r = await ig.testIntegration(1, admin, 'dropbox_backup');
  assert.equal(r.ok, false);
  assert.match(r.message, /ENOTFOUND/);
  tt._resetLimites();
  deps({ dropboxConnected: () => true, fetch: async () => resp(401, { error_summary: 'invalid_access_token' }) });
  r = await ig.testIntegration(1, admin, 'dropbox_backup');
  assert.equal(r.ok, false);
  assert.match(r.message, /401/);
  assert.equal(ultimoLog('dropbox_backup').ok, 0);
});

test('Testar: prazo esgotado vira ❌ "tempo esgotado" sem travar', async () => {
  deps({ timeoutMs: 50, dropboxConnected: () => true, fetch: () => new Promise(() => {}) });
  const t0 = Date.now();
  const r = await ig.testIntegration(1, admin, 'dropbox_backup');
  assert.equal(r.ok, false);
  assert.match(r.message, /tempo esgotado/);
  assert.ok(Date.now() - t0 < 30000, 'voltou sozinho (a consulta de teste nunca responde): não travou'); // 211 (P-189b): o teto era 2 s, apertado para servidor lento
});

test('Testar: SMTP só verifica (não envia); sem configuração → aguardando P-10', async () => {
  let r = await ig.testIntegration(1, admin, 'email_smtp');
  assert.equal(r.ok, false);
  assert.match(r.message, /aguardando a senha do e-mail/); assert.doesNotMatch(r.message, /P-10/); // 195
  tt._resetLimites();
  let verificou = 0;
  deps({ mailConfigured: () => true, smtpVerify: async (ms) => { verificou += 1; assert.equal(ms, 10000); return { ok: true }; } });
  r = await ig.testIntegration(1, admin, 'email_smtp');
  assert.equal(r.ok, true);
  assert.equal(verificou, 1);
  assert.match(r.message, /nenhum e-mail foi enviado/);
  tt._resetLimites();
  deps({ mailConfigured: () => true, smtpVerify: async () => { throw new Error('O servidor de e-mail recusou o usuário ou a senha.'); } });
  r = await ig.testIntegration(1, admin, 'email_smtp');
  assert.equal(r.ok, false);
  assert.match(r.message, /recusou/);
});

test('Testar: caixas de e-mail só pelo estado gravado; Claude nunca chama a API', async () => {
  let r = await ig.testIntegration(1, admin, 'email_contas');
  assert.equal(r.ok, false);
  assert.match(r.message, /Nenhuma caixa/);
  r = await ig.testIntegration(1, admin, 'claude_api');
  assert.equal(r.ok, false);
  assert.match(r.message, /Sem chave/);
  tt._resetLimites();
  deps({ aiEnabled: () => true });
  r = await ig.testIntegration(1, admin, 'claude_api');
  assert.equal(r.ok, true);
  assert.match(r.message, /não foi chamada/);
  assert.equal(chamadas.length, 0, 'nenhuma chamada de rede');
});

test('Testar: Asaas sem chave → aguardando P-05; com chave → GET /v3/finance/balance, saldo e chave fora da resposta e do log', async () => {
  let r = await ig.testIntegration(1, admin, 'gateway_pagamento');
  assert.equal(r.ok, false);
  assert.match(r.message, /aguardando o dono colar a chave/); assert.doesNotMatch(r.message, /P-05/); // 195
  assert.equal(chamadas.length, 0);
  ig.saveCredential(1, admin, 'gateway_pagamento', 'api_key', { value: CHAVE_ASAAS });
  tt._resetLimites();
  deps({ fetch: async (url, opt = {}) => { chamadas.push({ url: String(url), opt }); return resp(200, { balance: 98765.43 }); } });
  r = await ig.testIntegration(1, admin, 'gateway_pagamento');
  assert.equal(r.ok, true, r.message);
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].url, 'https://api-sandbox.asaas.com/v3/finance/balance');
  assert.equal(chamadas[0].opt.method, 'GET');
  assert.equal(chamadas[0].opt.body, undefined);
  assert.equal(chamadas[0].opt.headers.access_token, CHAVE_ASAAS);
  assert.ok(!r.message.includes('98765') && !r.message.includes('98.765'));
  const log = ultimoLog('gateway_pagamento');
  assert.ok(!log.message.includes(CHAVE_ASAAS) && !log.message.includes('98765'));
  tt._resetLimites();
  deps({ fetch: async () => resp(401, { errors: [{ code: 'invalid_access_token' }] }) });
  r = await ig.testIntegration(1, admin, 'gateway_pagamento');
  assert.equal(r.ok, false);
  assert.match(r.message, /401/);
});

test('Testar: futuras e sem conexão externa ficam desabilitadas com o motivo; outra empresa não testa as da instalação', async () => {
  const list = ig.listIntegrations(1, admin);
  const by = Object.fromEntries(list.map((i) => [i.key, i.test]));
  assert.equal(by.clicksign.available, false);
  assert.match(by.clicksign.reason, /P-07/);
  assert.equal(by.webchat.available, false);
  assert.ok(by.webchat.reason);
  for (const k of ['whatsapp', 'dropbox_backup', 'email_smtp', 'claude_api', 'gateway_pagamento', 'email_contas']) assert.equal(by[k].available, true, k);
  const c = await post('/api/integracoes/clicksign/testar', 1);
  assert.equal(c.status, 409);
  assert.equal(c.body.code, 'TESTE_INDISPONIVEL');
  const o = await post('/api/integracoes/whatsapp/testar', 4);
  assert.equal(o.status, 409);
  assert.match(o.body.error, /instalação principal/);
});
