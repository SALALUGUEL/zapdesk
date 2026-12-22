// Caução da locação (085, src/frota/caucao.js) — pré-autorização no cartão pelo Asaas com fetch FALSO (sem rede):
// sem chave fica "aguardando P-05" e nada é chamado; gerar o link; webhook PAYMENT_AUTHORIZED (idempotente);
// capturar parcial com motivo (captura + estorno da diferença); liberar; expiração; alerta com o carro fora;
// caução manual; isolamento entre empresas e escopo de unidade; o Lion nunca gera, captura nem libera.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-caucao-'));
delete process.env.PUBLIC_URL;

let db, f, cau, pg, ig, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const balcao = U(2, 'agent', 1, '["frota.ver","frota.editar"]');
const financeiro = U(3, 'agent', 1, '["frota.ver","financeiro.ver","financeiro.editar"]');
const outra = U(4, 'admin', 2);
const restrito = U(5, 'agent', 1, '["frota.ver","frota.editar","financeiro.ver","financeiro.editar"]');
const lion = { type: 'lion' };
const CHAVE = '$aact_hmlg_CHAVE_DE_TESTE_CAUCAO_nao_real_00000000000000abcd';
const TOKEN = 'token-do-webhook-de-teste-caucao-com-mais-de-32-caracteres';

// ---------- fetch falso do Asaas ----------
const fake = { calls: [], seq: 0, failRefund: false, failDelete: false, status: 'PENDING' };
function fakeFetch(url, opts = {}) {
  const u = new URL(url);
  const body = opts.body ? JSON.parse(opts.body) : null;
  fake.calls.push({ url: String(url), method: opts.method, headers: opts.headers, body, path: u.pathname });
  const ok = (data, status = 200) => Promise.resolve({ ok: status < 400, status, json: async () => data });
  const p = u.pathname.replace(/^\/v3/, '');
  if (p === '/customers' && opts.method === 'GET') return ok({ data: [] });
  if (p === '/customers' && opts.method === 'POST') return ok({ id: 'cus_caucao_1' });
  if (p === '/payments' && opts.method === 'POST') { fake.seq += 1; return ok({ id: `pay_cau_${fake.seq}`, status: 'PENDING', value: body.value, invoiceUrl: `https://sandbox.asaas.com/i/cau${fake.seq}` }); }
  if (/^\/payments\/[^/]+\/captureAuthorizedPayment$/.test(p)) return ok({ id: p.split('/')[2], status: 'CONFIRMED', value: 1000 });
  if (/^\/payments\/[^/]+\/refund$/.test(p)) return fake.failRefund ? ok({ errors: [{ description: 'Estorno recusado no teste' }] }, 400) : ok({ id: p.split('/')[2], status: 'CONFIRMED' });
  if (/^\/payments\/[^/]+$/.test(p) && opts.method === 'DELETE') return fake.failDelete ? ok({ errors: [{ description: 'Remoção recusada no teste' }] }, 400) : ok({ deleted: true, id: p.split('/')[2] });
  if (/^\/payments\/[^/]+$/.test(p) && opts.method === 'GET') return ok({ id: p.split('/')[2], status: fake.status, value: 1000 });
  if (p === '/creditCard/preAuthorization/config') return ok({ daysToExpire: body.daysToExpire });
  return ok({ errors: [{ description: 'rota não prevista no teste' }] }, 404);
}

let plateN = 0;
function saida(cid = 1, actor = admin, extra = {}) {
  const n = plateN++;
  const v = f.createVehicle(cid, actor, { plate: `CA${String.fromCharCode(65 + Math.floor(n / 10))}${n % 10}B${String(10 + n).slice(-2)}`, brand: 'Fiat', model: 'Mobi', km: 10000 });
  f.startUse(cid, actor, v.id, { kind: 'locacao', customer_name: 'Cliente Caução', doc: '529.982.247-25', phone: '65999991234', ...extra });
  return db.prepare('SELECT * FROM fleet_uses WHERE vehicle_id = ? AND returned_at IS NULL').get(v.id);
}
const webhook = (ev, ref, cid = 1, id = `evt_${Math.random()}`) => call('POST', `/webhooks/pagamentos/asaas/${cid}`, null,
  { id, event: ev, payment: { object: 'payment', id: ref, value: 1000, status: ev === 'PAYMENT_AUTHORIZED' ? 'AUTHORIZED' : 'CONFIRMED', billingType: 'CREDIT_CARD' } }, { 'asaas-access-token': TOKEN });

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  f = await import('../src/frota/store.js');
  cau = await import('../src/frota/caucao.js');
  pg = await import('../src/pagamentos/index.js');
  ig = await import('../src/integracoes.js');
  cau.setFetch(fakeFetch);
  pg.setFetch(fakeFetch);
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c, role] of [[1, 1, 'admin'], [2, 1, 'agent'], [3, 1, 'agent'], [4, 2, 'admin'], [5, 1, 'agent']]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u${id}`, role, c);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (5, 1, 1, 0)').run(); // restrito, sem unidade: não vê carro nenhum
  const express = (await import('express')).default;
  const { frotaRouter } = await import('../src/frota/routes.js');
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: balcao.user, 3: financeiro.user, 4: outra.user, 5: restrito.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/webhooks/pagamentos', pg.pagamentosWebhookRouter());
  app.use('/api/frota', frotaRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

const call = async (method, url, user, body, headers = {}) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(user ? { 'x-user': String(user) } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* html */ }
  return { status: r.status, text, json };
};

test('Caução: migração 085 e, SEM chave do Asaas, o cartão fica "aguardando P-05" (nada é chamado); a manual continua', async () => {
  for (const t of ['fleet_deposits', 'fleet_deposit_events']) assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t), t);
  const u = saida();
  const r = await call('GET', `/api/frota/caucao/saida/${u.id}`, 2);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.config.cartao_disponivel, false);
  assert.match(r.json.config.aviso_cartao, /aguardando a integração de pagamento/); assert.doesNotMatch(r.json.config.aviso_cartao, /P-05/); // 195
  assert.equal(r.json.config.valor_padrao_cents, 100000, 'padrão vem da regra "caucao" do contrato');
  const antes = fake.calls.length;
  const g = await call('POST', `/api/frota/caucao/saida/${u.id}/cartao`, 2, {});
  assert.equal(g.status, 409);
  assert.equal(g.json.code, 'SEM_CHAVE');
  assert.equal(fake.calls.length, antes, 'nenhuma chamada ao Asaas sem chave');
  assert.equal(db.prepare("SELECT COUNT(*) FROM fleet_deposits WHERE method = 'cartao'").pluck().get(), 0);
  // caução manual: registra, e devolver/reter é decisão do financeiro
  const m = await call('POST', `/api/frota/caucao/saida/${u.id}/manual`, 2, { forma: 'pix', valor: '500,00', observacao: 'Pix recebido no balcão' });
  assert.equal(m.status, 200, m.text);
  assert.equal(m.json.aberta.status, 'recebida');
  assert.equal(m.json.aberta.amount_cents, 50000);
  assert.equal((await call('POST', `/api/frota/caucao/${m.json.id}/liberar`, 2, {})).status, 403, 'balcão não devolve caução');
  const ret = await call('POST', `/api/frota/caucao/${m.json.id}/capturar`, 3, { valor: '120,00', motivo_tipo: 'limpeza', motivo: 'limpeza especial, pelos de animal' });
  assert.equal(ret.status, 200, ret.text);
  assert.equal(ret.json.list[0].status, 'retida_parcial');
  assert.equal(ret.json.list[0].captured_cents, 12000);
});

test('Caução: gerar o link de pré-autorização (authorizeOnly no Asaas) e o webhook autoriza UMA vez só', async () => {
  ig.saveCredential(1, admin, 'gateway_pagamento', 'api_key', { value: CHAVE });
  ig.saveCredential(1, admin, 'gateway_pagamento', 'webhook_secret', { value: TOKEN });
  const u = saida();
  fake.calls = [];
  const r = await call('POST', `/api/frota/caucao/saida/${u.id}/cartao`, 2, { valor: '1.000,00' });
  assert.equal(r.status, 200, r.text);
  const d = r.json.aberta;
  assert.equal(d.status, 'aguardando');
  assert.equal(d.amount_cents, 100000);
  assert.match(d.link_url, /^https:\/\/sandbox\.asaas\.com\/i\//);
  assert.ok(!r.text.includes(CHAVE), 'a chave nunca volta');
  const pay = fake.calls.find((x) => x.method === 'POST' && x.path === '/v3/payments');
  assert.ok(pay.url.startsWith('https://api-sandbox.asaas.com/v3/'));
  assert.equal(pay.headers.access_token, CHAVE);
  assert.equal(pay.body.billingType, 'CREDIT_CARD');
  assert.equal(pay.body.authorizeOnly, true);
  assert.equal(pay.body.value, 1000);
  assert.ok(!('creditCard' in pay.body), 'nenhum dado de cartão passa pela SAL');
  // segunda caução aberta na mesma saída: recusada
  assert.equal((await call('POST', `/api/frota/caucao/saida/${u.id}/cartao`, 2, {})).status, 409);
  // webhook PAYMENT_AUTHORIZED (repetido: idempotente)
  const w1 = await webhook('PAYMENT_AUTHORIZED', d.provider_ref, 1, 'evt_auth_1');
  assert.equal(w1.status, 200);
  assert.equal(w1.json.result, 'caucao_autorizada');
  const w2 = await webhook('PAYMENT_AUTHORIZED', d.provider_ref, 1, 'evt_auth_1');
  assert.equal(w2.json.duplicate, true);
  const x = (await call('GET', `/api/frota/caucao/saida/${u.id}`, 2)).json.aberta;
  assert.equal(x.status, 'autorizada');
  assert.ok(x.expires_at - x.authorized_at === 3 * 86400, 'prazo padrão do Asaas: 3 dias');
  assert.equal(db.prepare("SELECT COUNT(*) FROM fleet_deposit_events WHERE deposit_id = ? AND kind = 'autorizada'").pluck().get(d.id), 1);
  // webhook com token errado: recusado
  const bad = await call('POST', '/webhooks/pagamentos/asaas/1', null, { id: 'evt_x', event: 'PAYMENT_AUTHORIZED', payment: { id: d.provider_ref } }, { 'asaas-access-token': 'errado' });
  assert.equal(bad.status, 401);
});

test('Caução: capturar PARCIAL com motivo = captura no Asaas + estorno da diferença; só o financeiro decide; auditado', async () => {
  const u = saida();
  const g = (await call('POST', `/api/frota/caucao/saida/${u.id}/cartao`, 2, { valor: '1000' })).json.aberta;
  await webhook('PAYMENT_AUTHORIZED', g.provider_ref);
  assert.equal((await call('POST', `/api/frota/caucao/${g.id}/capturar`, 2, { valor: '300', motivo_tipo: 'avaria', motivo: 'risco no para-choque' })).status, 403, 'balcão não captura');
  assert.equal((await call('POST', `/api/frota/caucao/${g.id}/capturar`, 3, { valor: '300', motivo_tipo: 'xx', motivo: 'risco no para-choque' })).json.code, 'MOTIVO');
  assert.equal((await call('POST', `/api/frota/caucao/${g.id}/capturar`, 3, { valor: '300', motivo_tipo: 'avaria', motivo: '' })).json.code, 'MOTIVO');
  assert.equal((await call('POST', `/api/frota/caucao/${g.id}/capturar`, 3, { valor: '2000', motivo_tipo: 'avaria', motivo: 'risco no para-choque' })).json.code, 'VALOR');
  fake.calls = [];
  const r = await call('POST', `/api/frota/caucao/${g.id}/capturar`, 3, { valor: '300,00', motivo_tipo: 'avaria', motivo: 'risco no para-choque traseiro' });
  assert.equal(r.status, 200, r.text);
  const d = r.json.list.find((x) => x.id === g.id);
  assert.equal(d.status, 'capturada_parcial');
  assert.equal(d.captured_cents, 30000);
  assert.equal(d.reason_kind, 'avaria');
  assert.equal(d.decided_by, 3);
  assert.ok(fake.calls.some((x) => x.method === 'POST' && x.path === `/v3/payments/${g.provider_ref}/captureAuthorizedPayment`));
  const refund = fake.calls.find((x) => x.path === `/v3/payments/${g.provider_ref}/refund`);
  assert.equal(refund.body.value, 700, 'estorna a diferença (1000 − 300)');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'caucao.captura_parcial' AND entity_id = ?").get(String(g.id)) || db.prepare("SELECT 1 FROM audit_log WHERE action = 'caucao.captura_parcial' AND entity_id = ?").get(g.id), 'auditado');
  // o PAYMENT_CONFIRMED que vem depois da nossa captura não muda nada
  const w = await webhook('PAYMENT_CONFIRMED', g.provider_ref);
  assert.equal(w.json.result, 'caucao_ja_registrada');
  // estorno da diferença recusado: fica capturada (total) com aviso claro, nada escondido
  const u2 = saida();
  const g2 = (await call('POST', `/api/frota/caucao/saida/${u2.id}/cartao`, 2, { valor: '1000' })).json.aberta;
  await webhook('PAYMENT_AUTHORIZED', g2.provider_ref);
  fake.failRefund = true;
  const r2 = await call('POST', `/api/frota/caucao/${g2.id}/capturar`, 3, { valor: '100', motivo_tipo: 'combustivel', motivo: 'faltou meio tanque' });
  fake.failRefund = false;
  const d2 = r2.json.list.find((x) => x.id === g2.id);
  assert.equal(d2.status, 'capturada');
  assert.equal(d2.captured_cents, 100000);
  assert.match(d2.note, /RECUSOU o estorno/);
});

test('Caução: liberar remove a pré-autorização; link não autorizado vira "cancelado"; falha do Asaas não finge sucesso', async () => {
  const u = saida();
  const g = (await call('POST', `/api/frota/caucao/saida/${u.id}/cartao`, 2, {})).json.aberta;
  await webhook('PAYMENT_AUTHORIZED', g.provider_ref);
  fake.failDelete = true;
  const f1 = await call('POST', `/api/frota/caucao/${g.id}/liberar`, 3, {});
  fake.failDelete = false;
  assert.ok(f1.status >= 400);
  assert.equal(db.prepare('SELECT status FROM fleet_deposits WHERE id = ?').pluck().get(g.id), 'autorizada');
  fake.calls = [];
  const r = await call('POST', `/api/frota/caucao/${g.id}/liberar`, 3, { motivo: 'devolvido sem avarias' });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.list.find((x) => x.id === g.id).status, 'liberada');
  assert.ok(fake.calls.some((x) => x.method === 'DELETE' && x.path === `/v3/payments/${g.provider_ref}`));
  assert.equal((await call('POST', `/api/frota/caucao/${g.id}/capturar`, 3, { motivo_tipo: 'avaria', motivo: 'tarde demais' })).status, 409);
  // link ainda não autorizado
  const u2 = saida();
  const g2 = (await call('POST', `/api/frota/caucao/saida/${u2.id}/cartao`, 2, {})).json.aberta;
  const r2 = await call('POST', `/api/frota/caucao/${g2.id}/liberar`, 3, {});
  assert.equal(r2.json.list.find((x) => x.id === g2.id).status, 'cancelada');
  // "Atualizar" consulta o Asaas quando o webhook não veio
  const u3 = saida();
  const g3 = (await call('POST', `/api/frota/caucao/saida/${u3.id}/cartao`, 2, {})).json.aberta;
  fake.status = 'AUTHORIZED';
  const at = await call('POST', `/api/frota/caucao/${g3.id}/atualizar`, 2);
  fake.status = 'PENDING';
  assert.equal(at.json.consulta.resultado, 'caucao_autorizada');
  assert.equal(at.json.aberta.status, 'autorizada');
});

test('Caução: expiração pelo prazo e alerta quando falta pouco com o carro fora; prazo configurável (3 a 25) e gravado no Asaas', async () => {
  const u = saida();
  const g = (await call('POST', `/api/frota/caucao/saida/${u.id}/cartao`, 2, {})).json.aberta;
  await webhook('PAYMENT_AUTHORIZED', g.provider_ref);
  const t = Math.floor(Date.now() / 1000);
  db.prepare('UPDATE fleet_deposits SET expires_at = ? WHERE id = ?').run(t + 3600, g.id); // falta 1 hora
  let al = (await call('GET', '/api/frota/caucao/alertas', 3)).json.list;
  const a = al.find((x) => x.id === g.id);
  assert.ok(a, 'aparece nos alertas');
  assert.match(a.alerta, /expira em .* carro ainda está fora/);
  assert.ok(f.vehicleDetail(1, u.vehicle_id).alerts.some((y) => y.kind === 'caucao' && y.level === 'proximo'), 'pendência no carro (lista da Frota)');
  db.prepare('UPDATE fleet_deposits SET expires_at = ? WHERE id = ?').run(t - 60, g.id); // passou
  const x = (await call('GET', `/api/frota/caucao/saida/${u.id}`, 3)).json;
  assert.equal(x.list[0].status, 'expirada');
  assert.match(x.list[0].alerta, /expirou com o carro ainda fora/);
  assert.equal((await call('POST', `/api/frota/caucao/${g.id}/capturar`, 3, { motivo_tipo: 'avaria', motivo: 'risco na porta' })).json.code, 'EXPIRADA');
  al = (await call('GET', '/api/frota/caucao/alertas', 3)).json.list;
  assert.ok(al.some((y) => y.id === g.id && y.status === 'expirada'));
  // prazo
  assert.equal((await call('PUT', '/api/frota/caucao/config', 3, { prazo_dias: 25 })).status, 403, 'prazo é do administrador');
  assert.equal((await call('PUT', '/api/frota/caucao/config', 1, { prazo_dias: 30 })).json.code, 'PRAZO');
  assert.equal((await call('PUT', '/api/frota/caucao/config', 1, { prazo_dias: 25 })).json.prazo_dias, 25);
  fake.calls = [];
  const ap = await call('POST', '/api/frota/caucao/config/aplicar-asaas', 1);
  assert.equal(ap.status, 200, ap.text);
  assert.deepEqual(fake.calls.find((c) => c.path === '/v3/creditCard/preAuthorization/config').body, { daysToExpire: 25 });
  const u2 = saida();
  const g2 = (await call('POST', `/api/frota/caucao/saida/${u2.id}/cartao`, 2, {})).json.aberta;
  await webhook('PAYMENT_AUTHORIZED', g2.provider_ref);
  const y = db.prepare('SELECT * FROM fleet_deposits WHERE id = ?').get(g2.id);
  assert.equal(y.expires_at - y.authorized_at, 25 * 86400);
});

test('Caução: isolamento entre empresas e escopo de unidade', async () => {
  const u = saida();
  const g = (await call('POST', `/api/frota/caucao/saida/${u.id}/cartao`, 2, {})).json.aberta;
  // outra empresa não vê nem mexe
  assert.equal((await call('GET', `/api/frota/caucao/saida/${u.id}`, 4)).status, 404);
  assert.equal((await call('POST', `/api/frota/caucao/${g.id}/liberar`, 4, {})).status, 404);
  assert.equal((await call('GET', '/api/frota/caucao/alertas', 4)).json.list.length, 0);
  // webhook da empresa 2 com a referência da empresa 1: não acha (token/empresa diferentes)
  ig.saveCredential(2, outra, 'gateway_pagamento', 'webhook_secret', { value: TOKEN });
  const w = await webhook('PAYMENT_AUTHORIZED', g.provider_ref, 2);
  assert.equal(w.status, 200);
  assert.notEqual(w.json.result, 'caucao_autorizada');
  assert.equal(db.prepare('SELECT status FROM fleet_deposits WHERE id = ?').pluck().get(g.id), 'aguardando');
  // funcionário restrito sem unidade: carro fora do escopo
  assert.equal((await call('GET', `/api/frota/caucao/saida/${u.id}`, 5)).status, 404);
  assert.equal((await call('POST', `/api/frota/caucao/${g.id}/liberar`, 5, {})).status, 404);
});

test('Caução: o Lion nunca gera, captura, libera nem consulta caução', async () => {
  const u = saida();
  await assert.rejects(cau.gerarCartao(1, lion, u.id, {}), { code: 'SEM_PERMISSAO' });
  await assert.rejects(Promise.resolve().then(() => cau.registrarManual(1, lion, u.id, { forma: 'dinheiro', valor: '100' })), { code: 'SEM_PERMISSAO' });
  const g = await cau.gerarCartao(1, balcao, u.id, {});
  const id = g.aberta.id;
  await assert.rejects(cau.capturar(1, lion, id, { motivo_tipo: 'avaria', motivo: 'risco na porta' }), { code: 'SEM_PERMISSAO' });
  await assert.rejects(cau.liberar(1, lion, id, {}), { code: 'SEM_PERMISSAO' });
  assert.throws(() => cau.daSaida(1, lion, u.id), { code: 'SEM_PERMISSAO' });
  const perms = await import('../src/core/permissions.js');
  assert.ok(perms.HUMAN_ONLY.has('financeiro.editar'), 'decidir caução exige permissão HUMAN_ONLY');
  assert.equal(db.prepare('SELECT status FROM fleet_deposits WHERE id = ?').pluck().get(id), 'aguardando');
});
