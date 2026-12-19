// SAL CONNECT — Webhooks de saída (migração 100_webhooks_saida): só webhooks.gerenciar (HUMAN_ONLY; Lion recusado),
// isolamento por empresa, URL segura (https, sem endereço interno, DNS conferido), segredo mostrado uma vez e
// guardado cifrado, assinatura HMAC conferível, fila com reenvio (backoff) e desistência, log sem segredo.
// Sem rede: fetch e DNS falsos. Rodar: npm test
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-connect-webhooks-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, wh, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const atendente = U(2);
const delegado = U(3, 'agent', 1, '["webhooks.gerenciar"]');
const outra = U(4, 'admin', 2);
const lion = { type: 'lion' };

let relogio = 1_700_000_000_000;
let chamadas = [];
let resposta = 200;
let ips = ['93.184.216.34'];
function deps() {
  wh.setTestDeps({
    now: () => relogio,
    lookup: async () => ips.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
    fetch: async (url, opt) => { chamadas.push({ url, opt }); return new Response('ok', { status: resposta }); },
  });
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  wh = await import('../src/webhooks-saida.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid, role] of [[1, 1, 'admin'], [2, 1, 'agent'], [3, 1, 'agent'], [4, 2, 'admin']]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u${id}`, role, cid);
    db.prepare('UPDATE users SET name = ?, role = ?, company_id = ? WHERE id = ?').run(`U${id}`, role, cid, id);
  }
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: atendente.user, 3: delegado.user, 4: outra.user };
  app.use((req, res, next) => { req.user = users[req.get('x-user')]; next(); });
  const auth = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'login' }));
  app.use('/api/webhooks-saida', wh.webhooksRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { wh?.setTestDeps(); server?.close(); });
beforeEach(() => { chamadas = []; resposta = 200; ips = ['93.184.216.34']; relogio += 60_000; deps(); });

const call = async (method, url, user, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-user': String(user) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
};
const novo = (over = {}) => wh.createEndpoint(1, admin, { name: 'CRM', url: 'https://hooks.exemplo.com.br/sal', events: ['atendimento.finalizado'], ...over });

test('permissão: atendente 403, Lion recusado, delegado com webhooks.gerenciar pode; rota nova GET /api/webhooks-saida/eventos', async () => {
  assert.equal((await call('GET', '/api/webhooks-saida/destinos', 2)).status, 403);
  assert.equal((await call('POST', '/api/webhooks-saida/destinos', 2, { name: 'x', url: 'https://a.com.br', events: ['atendimento.aberto'] })).status, 403);
  assert.throws(() => wh.listEndpoints(1, lion), /Lion|Somente pessoas/);
  const { can, HUMAN_ONLY } = await import('../src/core/permissions.js');
  assert.ok(HUMAN_ONLY.has('webhooks.gerenciar'));
  assert.equal(can(lion, 'webhooks.gerenciar'), false);
  const ev = await call('GET', '/api/webhooks-saida/eventos', 3);
  assert.equal(ev.status, 200);
  const nomes = ev.body.list.map((e) => e.nome);
  for (const n of ['atendimento.aberto', 'atendimento.na_fila', 'atendimento.atribuido', 'atendimento.finalizado', 'atendimento.avaliado', 'atendimento.sla_violado']) assert.ok(nomes.includes(n), n);
  assert.equal(ev.body.max_tentativas, 7);
});

test('URL segura: só https, sem usuário/senha, sem localhost nem IP interno', () => {
  for (const url of ['http://exemplo.com.br/x', 'https://localhost/x', 'https://10.0.0.5/x', 'https://192.168.1.10/x', 'https://172.20.0.1/x',
    'https://127.0.0.1/x', 'https://169.254.169.254/latest', 'https://[::1]/x', 'https://user:senha@exemplo.com.br/x', 'https://intranet/x', 'https://srv.local/x', 'nada']) {
    assert.throws(() => novo({ url }), /https|interno|usuário|inválida/, url);
  }
  assert.equal(wh.ipInterno('8.8.8.8'), false);
  assert.equal(wh.ipInterno('::ffff:10.1.1.1'), true);
  assert.equal(wh.ipInterno('fd00::1'), true);
});

test('segredo: aparece só na criação, cifrado no banco, fora da lista e da auditoria; isolamento entre empresas', async () => {
  const r = (await call('POST', '/api/webhooks-saida/destinos', 1, { name: 'BI', url: 'https://bi.exemplo.com.br/in', events: ['atendimento.finalizado', 'atendimento.avaliado'] })).body;
  assert.match(r.secret, /^whsec_[0-9a-f]{64}$/);
  assert.equal(r.secret_last4, r.secret.slice(-4));
  const lista = await call('GET', '/api/webhooks-saida/destinos', 1);
  assert.ok(!JSON.stringify(lista.body).includes(r.secret));
  const row = db.prepare('SELECT * FROM wh_endpoints WHERE id = ?').get(r.id);
  assert.ok(!Buffer.from(row.secret_enc).toString('latin1').includes(r.secret));
  const aud = db.prepare("SELECT detail FROM audit_log WHERE action LIKE 'webhook.%'").all().map((a) => a.detail).join(' ');
  assert.ok(!aud.includes(r.secret));
  // outra empresa não vê nem altera
  const l2 = await call('GET', '/api/webhooks-saida/destinos', 4);
  assert.equal(l2.status, 200);
  assert.equal(l2.body.list.length, 0);
  assert.equal((await call('PUT', `/api/webhooks-saida/destinos/${r.id}`, 4, { active: false })).status, 404);
  assert.equal((await call('POST', `/api/webhooks-saida/destinos/${r.id}/testar`, 4)).status, 404);
  // evento da empresa 2 não vai para destino da empresa 1
  assert.equal(wh.emitEvent(2, 'atendimento.finalizado', { atendimento_id: 1 }), 0);
  // evento fora do catálogo é ignorado e nunca lança
  assert.equal(wh.emitEvent(1, 'nao.existe', {}), 0);
  wh.updateEndpoint(1, admin, r.id, { active: false });
});

test('entrega assinada com HMAC conferível pelo receptor; só destinos inscritos e ligados', async () => {
  const ep = novo({ events: ['atendimento.avaliado'] });
  const off = novo({ name: 'Desligado', events: ['atendimento.avaliado'] });
  wh.updateEndpoint(1, admin, off.id, { active: false });
  const outro = novo({ name: 'Outro evento', events: ['atendimento.aberto'] });
  assert.equal(wh.emitEvent(1, 'atendimento.avaliado', { atendimento_id: 7, nota: 5 }, { contato: { nome: 'Fulano', telefone: '5565999990000' } }), 1);
  await wh.processQueue();
  assert.equal(chamadas.length, 1);
  const { url, opt } = chamadas[0];
  assert.equal(url, ep.url);
  assert.equal(opt.redirect, 'manual');
  const h = opt.headers;
  assert.equal(h['x-sal-evento'], 'atendimento.avaliado');
  const esperado = `sha256=${crypto.createHmac('sha256', ep.secret).update(`${h['x-sal-timestamp']}.${opt.body}`).digest('hex')}`;
  assert.equal(h['x-sal-assinatura'], esperado);
  const payload = JSON.parse(opt.body);
  assert.equal(payload.evento, 'atendimento.avaliado');
  assert.equal(payload.dados.nota, 5);
  assert.equal(payload.dados.contato, undefined, 'sem incluir_contato, nada de dado pessoal');
  const d = db.prepare('SELECT * FROM wh_deliveries WHERE endpoint_id = ? ORDER BY id DESC').get(ep.id);
  assert.equal(d.status, 'entregue');
  assert.equal(db.prepare('SELECT COUNT(*) FROM wh_deliveries WHERE endpoint_id IN (?, ?)').pluck().get(off.id, outro.id), 0);
  // com incluir_contato, o contato vai
  wh.updateEndpoint(1, admin, ep.id, { include_contact: true });
  wh.emitEvent(1, 'atendimento.avaliado', { atendimento_id: 8, nota: 4 }, { contato: { nome: 'Fulano', telefone: '5565999990000' } });
  await wh.processQueue();
  assert.equal(JSON.parse(chamadas[1].opt.body).dados.contato.nome, 'Fulano');
  wh.updateEndpoint(1, admin, ep.id, { active: false });
  wh.updateEndpoint(1, admin, outro.id, { active: false });
});

test('falha: reenvio com espera crescente, desiste após 7 tentativas, log sem segredo; reenviar manual', async () => {
  const ep = novo({ events: ['atendimento.aberto'] });
  resposta = 500;
  wh.emitEvent(1, 'atendimento.aberto', { atendimento_id: 1 });
  const row = () => db.prepare('SELECT * FROM wh_deliveries WHERE endpoint_id = ? ORDER BY id DESC').get(ep.id);
  await wh.processQueue();
  assert.equal(row().status, 'pendente');
  assert.equal(row().attempts, 1);
  assert.equal(row().next_at - Math.floor(relogio / 1000), 60);
  await wh.processQueue(); // ainda não venceu
  assert.equal(row().attempts, 1);
  for (const s of wh.BACKOFF_S) { relogio += s * 1000; await wh.processQueue(); }
  assert.equal(row().attempts, 7);
  assert.equal(row().status, 'desistiu');
  const logs = db.prepare("SELECT message FROM integration_logs WHERE integration_key = 'webhooks_saida'").all().map((l) => l.message).join(' ');
  assert.match(logs, /desistiu/);
  assert.ok(!logs.includes(ep.secret));
  // reenviar manual (atendente não pode)
  assert.equal((await call('POST', `/api/webhooks-saida/entregas/${row().id}/reenviar`, 2)).status, 403);
  resposta = 202;
  assert.equal((await call('POST', `/api/webhooks-saida/entregas/${row().id}/reenviar`, 1)).status, 200);
  await wh.processQueue();
  assert.equal(row().status, 'entregue');
  wh.updateEndpoint(1, admin, ep.id, { active: false });
});

test('DNS apontando para endereço interno: não envia; teste e segredo novo', async () => {
  const ep = novo({ events: ['atendimento.aberto'] });
  ips = ['10.1.2.3'];
  const t1 = await wh.sendTest(1, admin, ep.id);
  assert.equal(t1.status, 'desistiu');
  assert.match(t1.last_error, /interno/);
  assert.equal(chamadas.length, 0);
  ips = ['93.184.216.34'];
  const rot = wh.rotateSecret(1, admin, ep.id);
  assert.notEqual(rot.secret, ep.secret);
  const t2 = await wh.sendTest(1, admin, ep.id);
  assert.equal(t2.status, 'entregue');
  const { opt } = chamadas[0];
  const esperado = `sha256=${crypto.createHmac('sha256', rot.secret).update(`${opt.headers['x-sal-timestamp']}.${opt.body}`).digest('hex')}`;
  assert.equal(opt.headers['x-sal-assinatura'], esperado);
  assert.equal(JSON.parse(opt.body).evento, 'webhook.teste');
});
