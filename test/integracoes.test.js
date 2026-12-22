// Central de integrações (Missão M23): o cofre nunca devolve o valor (nem pela API, nem no audit, nem no log),
// cifra amarrada à empresa, rotação e revogação sem apagar, permissão só do administrador (ou integracoes.gerenciar,
// que é HUMAN_ONLY), Lion recusado, isolamento entre empresas, logIntegration (mascara segredos, evita repetição,
// nunca lança erro), integrações da M24 sempre "bloqueadas — aguardando P-xx" e o cartão do Painel.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-integracoes-'));
delete process.env.DOCS_ENCRYPTION_KEY;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.ANTHROPIC_AUTH_TOKEN;

let db, ig, lg, perms, dash, setSetting, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const atendente = U(2);
const delegado = U(3, 'agent', 1, '["integracoes.gerenciar"]');
const outra = U(4, 'admin', 2);
const lion = { type: 'lion' };
const SEGREDO = 'tok_TESTE_nao_real_1234567890abcdWXYZ';
const SEGREDO2 = 'tok_TESTE_rotacionado_0987654321QRST';

before(async () => {
  ({ db, setSetting } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  ig = await import('../src/integracoes.js');
  lg = await import('../src/core/integracoes-log.js');
  perms = await import('../src/core/permissions.js');
  dash = await import('../src/lion/dashboard.js');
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
after(() => server?.close());

const call = async (method, url, user, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-user': String(user) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, text: await r.text() };
};

test('Integrações: migração 060 cria as três tabelas e a permissão é HUMAN_ONLY (só administrador por padrão)', () => {
  for (const t of ['integrations', 'integration_credentials', 'integration_logs']) assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t), t);
  assert.ok(perms.PERMISSIONS['integracoes.gerenciar']);
  assert.ok(perms.HUMAN_ONLY.has('integracoes.gerenciar'));
  assert.equal(perms.can(admin, 'integracoes.gerenciar'), true);
  assert.equal(perms.can(atendente, 'integracoes.gerenciar'), false);
  assert.equal(perms.can(delegado, 'integracoes.gerenciar'), true);
  assert.equal(perms.can(lion, 'integracoes.gerenciar'), false);
});

test('Integrações: catálogo traz as integrações reais e as da M24 bloqueadas aguardando a pendência, sem simular conexão', () => {
  const list = ig.listIntegrations(1, admin);
  const by = Object.fromEntries(list.map((i) => [i.key, i]));
  for (const k of ['whatsapp', 'whatsapp_oficial', 'claude_api', 'dropbox_backup', 'email_smtp', 'google_review', 'webchat', 'portal_site', 'mcp', 'importacao_extratos']) assert.ok(by[k], k);
  const esperado = { gateway_pagamento: 'P-05', rastreamento: 'P-06', clicksign: 'P-07', whatsapp_oficial: 'P-09', nfse: 'P-11', senatran: 'P-12' };
  for (const [k, p] of Object.entries(esperado)) {
    assert.equal(by[k].situation, 'bloqueada', k);
    assert.equal(by[k].pending, p, k);
    assert.match(by[k].detail, /aguardando: \S/, k); assert.doesNotMatch(by[k].detail, /P-\d+/, k); // 195: diz o que falta, sem o código interno
    assert.ok(by[k].pending_label, k);
    assert.match(by[k].detail, /Nada é enviado nem simulado/);
  }
  assert.equal(by.plataformas_reserva.situation, 'bloqueada');
  assert.equal(by.email_smtp.situation, 'pendente'); // nada configurado no banco novo
  assert.equal(by.email_smtp.pending, 'P-10');
  assert.equal(by.claude_api.situation, 'pendente'); // sem chave
  assert.equal(by.dropbox_backup.situation, 'pendente'); // Dropbox não conectado
  // sem o servidor informando o estado ao vivo, nunca diz "conectado"
  assert.notEqual(by.whatsapp.situation, 'ativa');
  assert.match(by.whatsapp.detail, /indisponível/);
  for (const i of list.filter((x) => x.future)) assert.equal(i.situation, 'bloqueada', i.key);
});

test('Integrações: status lido dos ajustes existentes (sem chamadas externas) e do estado informado pelo servidor', () => {
  setSetting('anthropic_api_key', 'sk-TESTE-nao-real');
  setSetting('dropbox_refresh_token', 'refresh-TESTE');
  setSetting('last_backup', JSON.stringify({ date: '2026-12-17', local: true, dropbox: 'ok', at: '2026-12-17T07:00:00.000Z' }));
  ig.setProbe('whatsapp', () => ({ status: 'conectado' }));
  try {
    const by = Object.fromEntries(ig.listIntegrations(1, admin).map((i) => [i.key, i]));
    assert.equal(by.claude_api.situation, 'ativa');
    assert.ok(!JSON.stringify(by.claude_api).includes('sk-TESTE'), 'a chave do Claude não aparece');
    assert.equal(by.dropbox_backup.situation, 'ativa');
    assert.match(by.dropbox_backup.detail, /enviado ao Dropbox/);
    assert.equal(by.whatsapp.situation, 'ativa');
    // a situação vista fica guardada e a mudança vai para o log
    assert.equal(db.prepare("SELECT situation FROM integrations WHERE company_id = 1 AND key = 'claude_api'").pluck().get(), 'ativa');
    assert.ok(db.prepare("SELECT 1 FROM integration_logs WHERE company_id = 1 AND integration_key = 'claude_api' AND message LIKE 'Situação mudou%'").get());
  } finally {
    ig.setProbe('whatsapp', null);
    setSetting('anthropic_api_key', '');
    setSetting('dropbox_refresh_token', '');
  }
});

test('Integrações: cofre grava cifrado e NUNCA devolve o valor (API, banco, audit e log); só data, autor e 4 últimos', async () => {
  const r = await call('PUT', '/api/integracoes/clicksign/credenciais/access_token', 1, { value: SEGREDO });
  assert.equal(r.status, 200, r.text);
  assert.ok(!r.text.includes(SEGREDO));
  const c = JSON.parse(r.text);
  assert.equal(c.configured, true);
  assert.equal(c.last4, 'WXYZ');
  assert.equal(c.version, 1);
  assert.match(c.status_text, /Configurada em \d\d\/\d\d\/\d{4} por U1 \(termina em WXYZ\)/);
  // nada em claro no banco
  const row = db.prepare("SELECT * FROM integration_credentials WHERE company_id = 1 AND integration_key = 'clicksign'").get();
  assert.ok(row.value_enc && !row.value_enc.includes(SEGREDO) && !Buffer.from(row.value_enc, 'base64').toString('latin1').includes(SEGREDO));
  // nenhuma rota devolve o valor (nem parte dele além dos 4 últimos)
  const pedaco = SEGREDO.slice(0, 12);
  for (const url of ['/api/integracoes', '/api/integracoes/clicksign', '/api/integracoes/logs?days=30', '/api/integracoes/resumo', '/api/integracoes/meta']) {
    const g = await call('GET', url, 1);
    assert.equal(g.status, 200, url);
    assert.ok(!g.text.includes(SEGREDO) && !g.text.includes(pedaco) && !g.text.includes(row.value_enc), url);
  }
  // audit e log sem o valor
  const aud = db.prepare("SELECT action, detail FROM audit_log WHERE action LIKE 'integracoes.credencial%'").all();
  assert.ok(aud.some((a) => a.action === 'integracoes.credencial_gravada'));
  assert.ok(aud.every((a) => !String(a.detail).includes(SEGREDO)));
  assert.ok(db.prepare('SELECT message FROM integration_logs').pluck().all().every((m) => !m.includes(SEGREDO)));
  // continua bloqueada: guardar a credencial não "liga" nada
  const d = JSON.parse((await call('GET', '/api/integracoes/clicksign', 1)).text);
  assert.equal(d.situation, 'bloqueada');
  assert.match(d.detail, /credencial guardada no cofre/);
  // só módulos do servidor leem; o Lion e pessoas são recusados
  assert.equal(ig.readCredential(1, 'clicksign', 'access_token', { type: 'system' }), SEGREDO);
  assert.throws(() => ig.readCredential(1, 'clicksign', 'access_token', lion), /Lion/);
  assert.throws(() => ig.readCredential(1, 'clicksign', 'access_token', admin), /servidor/);
});

test('Integrações: rotacionar troca o valor e a versão; revogar limpa sem apagar a linha; valor curto não mostra final', async () => {
  const r = await call('PUT', '/api/integracoes/clicksign/credenciais/access_token', 1, { value: SEGREDO2 });
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(r.text).version, 2);
  assert.equal(ig.readCredential(1, 'clicksign', 'access_token', { type: 'system' }), SEGREDO2);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'integracoes.credencial_rotacionada'").get());
  const v = await call('POST', '/api/integracoes/clicksign/credenciais/access_token/revogar', 1);
  assert.equal(v.status, 200, v.text);
  assert.equal(JSON.parse(v.text).configured, false);
  const row = db.prepare("SELECT * FROM integration_credentials WHERE company_id = 1 AND integration_key = 'clicksign'").get();
  assert.ok(row, 'a linha continua');
  assert.equal(row.value_enc, null);
  assert.ok(row.revoked_at);
  assert.equal(ig.readCredential(1, 'clicksign', 'access_token', { type: 'system' }), null);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'integracoes.credencial_revogada'").get());
  // valor curto: nenhum caractere aparece
  const s = JSON.parse((await call('PUT', '/api/integracoes/senatran/credenciais/credencial', 1, { value: 'abc12345' })).text);
  assert.equal(s.last4, null);
  // validações
  assert.equal((await call('PUT', '/api/integracoes/senatran/credenciais/credencial', 1, { value: 'a\nb\nc\nd' })).status, 400);
  assert.equal((await call('PUT', '/api/integracoes/senatran/credenciais/inventado', 1, { value: 'abcdefgh' })).status, 400);
  assert.equal((await call('PUT', '/api/integracoes/claude_api/credenciais/api_key', 1, { value: 'abcdefgh' })).status, 400); // tem tela própria
  assert.equal((await call('PUT', '/api/integracoes/inexistente/credenciais/x', 1, { value: 'abcdefgh' })).status, 404);
});

test('Integrações: permissão — atendente e Lion recusados; quem recebe integracoes.gerenciar entra', async () => {
  for (const url of ['/api/integracoes', '/api/integracoes/resumo', '/api/integracoes/logs', '/api/integracoes/clicksign']) assert.equal((await call('GET', url, 2)).status, 403, url);
  assert.equal((await call('PUT', '/api/integracoes/rastreamento/credenciais/api_token', 2, { value: SEGREDO })).status, 403);
  assert.equal((await call('GET', '/api/integracoes', 3)).status, 200);
  assert.throws(() => ig.listIntegrations(1, lion), /Lion/);
  assert.throws(() => ig.saveCredential(1, lion, 'rastreamento', 'api_token', { value: SEGREDO }), /Lion/);
  assert.equal(db.prepare("SELECT COUNT(*) FROM integration_credentials WHERE integration_key = 'rastreamento'").pluck().get(), 0);
});

test('Integrações: isolamento entre empresas (cofre, logs, observação e integrações da instalação)', async () => {
  await call('PUT', '/api/integracoes/rastreamento/credenciais/api_token', 1, { value: SEGREDO });
  lg.logIntegration(1, 'rastreamento', false, 'erro só da empresa 1');
  await call('PUT', '/api/integracoes/rastreamento/observacao', 1, { notes: 'nota da empresa 1' });
  const d2 = JSON.parse((await call('GET', '/api/integracoes/rastreamento', 4)).text);
  assert.equal(d2.credentials[0].configured, false);
  assert.equal(d2.notes, null);
  assert.equal(d2.logs.length, 0);
  const logs2 = JSON.parse((await call('GET', '/api/integracoes/logs?days=30', 4)).text).list;
  assert.ok(logs2.every((l) => !/empresa 1/.test(l.message)));
  assert.equal(ig.readCredential(2, 'rastreamento', 'api_token', { type: 'system' }), null);
  // a cifra é amarrada à empresa: copiar o valor cifrado para a empresa 2 não abre
  const enc = db.prepare("SELECT value_enc FROM integration_credentials WHERE company_id = 1 AND integration_key = 'rastreamento'").pluck().get();
  db.prepare("INSERT INTO integration_credentials (company_id, integration_key, field, value_enc, version, created_at) VALUES (2, 'rastreamento', 'api_token', ?, 1, 0)").run(enc);
  assert.throws(() => ig.readCredential(2, 'rastreamento', 'api_token', { type: 'system' }));
  db.prepare("UPDATE integration_credentials SET value_enc = NULL WHERE company_id = 2 AND integration_key = 'rastreamento'").run();
  // integrações da instalação (WhatsApp, Dropbox…) não valem para a empresa 2
  const by2 = Object.fromEntries(JSON.parse((await call('GET', '/api/integracoes', 4)).text).list.map((i) => [i.key, i]));
  assert.equal(by2.dropbox_backup.situation, 'inativa');
  assert.match(by2.dropbox_backup.detail, /instalação principal/);
  assert.equal(by2.gateway_pagamento.situation, 'bloqueada');
});

test('Integrações: logIntegration mascara segredos, evita repetição, nunca lança erro e alimenta resumo e Painel', async () => {
  assert.equal(lg.logIntegration(1, 'dropbox_backup', false, `Dropbox 401: token=${SEGREDO} expirado`), true);
  const m = db.prepare("SELECT message FROM integration_logs WHERE integration_key = 'dropbox_backup' ORDER BY id DESC LIMIT 1").pluck().get();
  assert.ok(!m.includes(SEGREDO), m);
  assert.equal(lg.cleanLogMessage(`chave ${SEGREDO} fim`), 'chave … fim');
  assert.equal(lg.logIntegration(1, 'webchat', true, 'mesma coisa'), true);
  assert.equal(lg.logIntegration(1, 'webchat', true, 'mesma coisa'), false); // repetida em menos de 60 s
  assert.equal(lg.logIntegration(1, 'webchat', false, 'mesma coisa'), true);  // resultado diferente grava
  assert.equal(lg.logIntegration(1, '', true, 'x'), false);
  assert.doesNotThrow(() => lg.logIntegration(1, 'x'.repeat(500), true, { toString() { throw new Error('boom'); } }));
  // filtro dos logs
  const erros = JSON.parse((await call('GET', '/api/integracoes/logs?ok=0&days=1', 1)).text).list;
  assert.ok(erros.length && erros.every((l) => l.ok === false));
  const so = JSON.parse((await call('GET', '/api/integracoes/logs?key=webchat', 1)).text).list;
  assert.ok(so.length && so.every((l) => l.integration_key === 'webchat'));
  assert.equal((await call('GET', '/api/integracoes/logs?key=inventada', 1)).status, 404);
  // resumo e cartão do Painel
  const s = ig.companySummary(1);
  assert.ok(s.com_erro_24h >= 2);
  assert.ok(s.integracoes_com_erro.length >= 2);
  assert.ok(s.bloqueadas >= 6);
  const d = dash.dashboard(1);
  assert.ok(d.operacao.integracoes, 'cartão no painel');
  assert.equal(d.operacao.integracoes.com_erro_24h, s.com_erro_24h);
  assert.equal(dash.dashboard(2).operacao.integracoes, null);
  // empresa 2 sem eventos: cartão não aparece
  assert.equal(ig.hasData(2), false);
});
