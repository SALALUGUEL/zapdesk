// Pagamentos (077) — gateway Asaas com fetch FALSO (sem rede): sem chave nada é gerado (bloqueada P-05); gerar
// cobrança é ação de pessoa com faturamento.emitir; webhook com token certo dá baixa UMA vez só (idempotência, recibo
// pela numeração normal); token errado é recusado; isolamento entre empresas; a chave nunca volta pela API.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-pagamentos-'));
delete process.env.PUBLIC_URL;

let db, fat, pg, ig, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const emissor = U(2, 'agent', 1, '["faturamento.ver","faturamento.emitir"]');
const leitor = U(3, 'agent', 1, '["faturamento.ver"]');
const outra = U(4, 'admin', 2);
const lion = { type: 'lion' };
const CHAVE = '$aact_hmlg_CHAVE_DE_TESTE_nao_real_000000000000000000abcd';
const TOKEN = 'token-do-webhook-de-teste-com-mais-de-32-caracteres-XYZ';
const TOKEN2 = 'outro-token-da-empresa-2-com-mais-de-32-caracteres-QWE';

// ---------- fetch falso do Asaas ----------
const fake = { calls: [], seq: 0, fail: false };
function fakeFetch(url, opts = {}) {
  const u = new URL(url);
  const body = opts.body ? JSON.parse(opts.body) : null;
  fake.calls.push({ url: String(url), method: opts.method, headers: opts.headers, body });
  const ok = (data, status = 200) => Promise.resolve({ ok: status < 400, status, json: async () => data });
  if (fake.fail) return ok({ errors: [{ code: 'invalid', description: 'Falha simulada do teste' }] }, 400);
  const p = u.pathname.replace(/^\/v3/, '');
  if (p === '/customers' && opts.method === 'GET') return ok({ data: [] });
  if (p === '/customers' && opts.method === 'POST') return ok({ id: 'cus_teste_1' });
  if (p === '/payments' && opts.method === 'POST') { fake.seq += 1; return ok({ id: `pay_teste_${fake.seq}`, status: 'PENDING', invoiceUrl: `https://sandbox.asaas.com/i/teste${fake.seq}`, bankSlipUrl: body.billingType === 'BOLETO' ? `https://sandbox.asaas.com/b/pdf/teste${fake.seq}` : null }); }
  if (/^\/payments\/[^/]+\/pixQrCode$/.test(p)) return ok({ encodedImage: 'iVBORw0KGgo=', payload: '00020126580014br.gov.bcb.pix-TESTE', expirationDate: '2099-12-31 23:59:59' });
  if (/^\/payments\/[^/]+\/identificationField$/.test(p)) return ok({ identificationField: '00190000090000000000000000000000000000000000000' });
  if (/^\/payments\/[^/]+$/.test(p) && opts.method === 'DELETE') return ok({ deleted: true, id: p.split('/')[2] });
  if (/^\/payments\/[^/]+$/.test(p) && opts.method === 'GET') return ok({ id: p.split('/')[2], status: 'RECEIVED', value: fake.valor ?? 300, netValue: 298.41, billingType: 'PIX', paymentDate: '2026-12-17' });
  return ok({ errors: [{ description: 'rota não prevista no teste' }] }, 404);
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  fat = await import('../src/faturamento.js');
  pg = await import('../src/pagamentos/index.js');
  ig = await import('../src/integracoes.js');
  pg.setFetch(fakeFetch);
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c, role] of [[1, 1, 'admin'], [2, 1, 'agent'], [3, 1, 'agent'], [4, 2, 'admin']]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u${id}`, role, c);
  const emp = await import('../src/empresas.js');
  emp.defaultEntity(1);
  emp.createEntity(2, outra, { razao: 'Outra Locadora Ltda', cnpj: '11444777000161' });
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: emissor.user, 3: leitor.user, 4: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/webhooks/pagamentos', pg.pagamentosWebhookRouter());
  app.use('/api/pagamentos', pg.pagamentosRouter({ auth }));
  app.use('/api/integracoes', ig.integracoesRouter({ auth }));
  app.use('/api/faturamento', fat.faturamentoRouter({ auth, sender: { connected: () => false } }));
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
const nova = (cid = 1, actor = emissor) => fat.issueInvoice(cid, actor, { customer_doc: '529.982.247-25', customer_name: 'Cliente Pagador', customer_phone: '(65) 99999-1234', customer_email: 'cliente@exemplo.com', due_date: '2099-12-31', items: [{ description: 'Diária', qty: 2, unit: '150,00' }] });
const evento = (id, event, ref, value = 300) => ({ id, event, dateCreated: '2026-12-17 10:00:00', payment: { object: 'payment', id: ref, value, netValue: value - 1.59, status: 'RECEIVED', billingType: 'PIX', paymentDate: '2026-12-17', externalReference: 'x' } });

test('Pagamentos: migração 077 e, SEM chave, nada é gerado nem simulado (bloqueada P-05)', async () => {
  for (const t of ['gateway_charges', 'gateway_events']) assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t), t);
  const by = Object.fromEntries(ig.listIntegrations(1, admin).map((i) => [i.key, i]));
  assert.equal(by.gateway_pagamento.situation, 'bloqueada');
  assert.match(by.gateway_pagamento.detail, /aguardando: falta a chave de API do Asaas/); assert.doesNotMatch(by.gateway_pagamento.detail, /P-05/); // 195
  assert.match(by.gateway_pagamento.detail, /chave/i);
  const f = nova();
  const before = fake.calls.length;
  await assert.rejects(pg.gerarCobranca(1, emissor, f.id, { tipo: 'pix' }), { code: 'SEM_CHAVE' });
  assert.equal(fake.calls.length, before, 'nenhuma chamada ao gateway sem chave');
  assert.equal(db.prepare('SELECT COUNT(*) FROM gateway_charges').pluck().get(), 0);
  const r = await call('GET', `/api/pagamentos/faturas/${f.id}/cobrancas`, 2);
  assert.equal(r.status, 200);
  assert.equal(r.json.gateway.situacao, 'bloqueada');
  assert.match(r.json.gateway.aviso, /falta a chave de API do Asaas/); assert.doesNotMatch(r.json.gateway.aviso, /P-05/); // 195
});

test('Pagamentos: a chave vai cifrada para o cofre e nunca volta pela API (nem pela config do gateway)', async () => {
  let r = await call('PUT', '/api/integracoes/gateway_pagamento/credenciais/api_key', 1, { value: CHAVE });
  assert.equal(r.status, 200);
  assert.ok(!r.text.includes(CHAVE));
  r = await call('PUT', '/api/integracoes/gateway_pagamento/credenciais/webhook_secret', 1, { value: TOKEN });
  assert.equal(r.status, 200);
  const enc = db.prepare("SELECT value_enc FROM integration_credentials WHERE company_id = 1 AND integration_key = 'gateway_pagamento' AND field = 'api_key'").pluck().get();
  assert.ok(enc && !enc.includes(CHAVE), 'cifrada no banco');
  for (const url of ['/api/pagamentos/config', '/api/integracoes', '/api/integracoes/gateway_pagamento']) {
    const x = await call('GET', url, 1);
    assert.equal(x.status, 200, url);
    assert.ok(!x.text.includes(CHAVE) && !x.text.includes(TOKEN), `${url} não devolve segredo`);
  }
  const cfg = (await call('GET', '/api/pagamentos/config', 1)).json;
  assert.equal(cfg.chave_configurada, true);
  assert.equal(cfg.ambiente, 'sandbox', 'padrão é sandbox');
  assert.match(cfg.webhook_url, /\/webhooks\/pagamentos\/asaas\/1$/);
  assert.equal((await call('GET', '/api/pagamentos/config', 2)).status, 403, 'configurar o gateway é só de quem gerencia integrações');
  const by = Object.fromEntries(ig.listIntegrations(1, admin).map((i) => [i.key, i]));
  assert.equal(by.gateway_pagamento.situation, 'ativa');
  assert.match(by.gateway_pagamento.detail, /SANDBOX/);
});

test('Pagamentos: só pessoa com faturamento.emitir gera a cobrança; Pix chega na fatura, na Minha conta e no link público', async () => {
  const f = nova();
  await assert.rejects(pg.gerarCobranca(1, leitor, f.id, { tipo: 'pix' }), { code: 'SEM_PERMISSAO' });
  await assert.rejects(pg.gerarCobranca(1, lion, f.id, { tipo: 'pix' }), { code: 'SEM_PERMISSAO' });
  await assert.rejects(pg.gerarCobranca(1, emissor, f.id, { tipo: 'cheque' }), { code: 'TIPO' });
  fake.calls = [];
  const r = await call('POST', `/api/pagamentos/faturas/${f.id}/cobrancas`, 2, { tipo: 'pix' });
  assert.equal(r.status, 200, r.text);
  const c = r.json.list[0];
  assert.equal(c.status, 'pendente');
  assert.equal(c.amount_cents, 30000);
  assert.equal(c.environment, 'sandbox');
  assert.match(c.pix_payload, /br\.gov\.bcb\.pix/);
  // chamou a API oficial do sandbox com a chave no cabeçalho access_token
  const pay = fake.calls.find((x) => x.method === 'POST' && x.url.endsWith('/payments'));
  assert.ok(pay.url.startsWith('https://api-sandbox.asaas.com/v3/'));
  assert.equal(pay.headers.access_token, CHAVE);
  assert.equal(pay.body.billingType, 'PIX');
  assert.equal(pay.body.value, 300);
  assert.equal(pay.body.dueDate, '2099-12-31');
  assert.ok(!r.text.includes(CHAVE));
  // Minha conta (fin_entries) recebe o Pix e o link
  const fin = db.prepare('SELECT pix_code, pay_link FROM fin_entries WHERE id = ?').get(f.fin_entry_id);
  assert.match(fin.pix_code, /br\.gov\.bcb\.pix/);
  assert.match(fin.pay_link, /^https:\/\/sandbox\.asaas\.com\//);
  // só uma cobrança aberta por fatura
  await assert.rejects(pg.gerarCobranca(1, emissor, f.id, { tipo: 'boleto' }), { code: 'COBRANCA_ABERTA' });
  // o link público da fatura mostra o Pix
  const tk = 'a'.repeat(32);
  db.prepare('INSERT INTO invoice_links (company_id, invoice_id, token_hash, expires_at, created_by, created_at) VALUES (1, ?, ?, ?, 2, 0)')
    .run(f.id, (await import('node:crypto')).createHash('sha256').update(`fatura-link:${tk}`).digest('hex'), Math.floor(Date.now() / 1000) + 3600);
  const page = await call('GET', `/api/faturamento/publica/${tk}`);
  assert.equal(page.status, 200);
  assert.match(page.text, /Pix copia e cola/);
  assert.match(page.text, /Ambiente de testes/);
  assert.ok(r.json.list[0].id);
});

test('Pagamentos: webhook com token certo dá baixa UMA vez só (recibo normal), repetido não duplica', async () => {
  const f = nova();
  const g = await pg.gerarCobranca(1, emissor, f.id, { tipo: 'boleto' });
  const c = g.list[0];
  assert.match(c.boleto_line, /^\d{47}$/);
  const recAntes = db.prepare('SELECT COUNT(*) FROM receipts').pluck().get();
  const ev = evento('evt_teste_pago_1', 'PAYMENT_RECEIVED', c.provider_ref);
  let r = await call('POST', '/webhooks/pagamentos/asaas/1', null, ev, { 'asaas-access-token': TOKEN });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.result, 'baixa_registrada');
  const x = fat.invoiceDetail(1, emissor, f.id);
  assert.equal(x.status, 'paga');
  assert.equal(x.paid_method, 'pix');
  assert.equal(x.receipts.length, 1, 'recibo do saldo emitido pela numeração normal');
  assert.equal(x.receipts[0].amount_cents, 30000);
  assert.equal(db.prepare('SELECT status FROM fin_entries WHERE id = ?').get(f.fin_entry_id).status, 'pago');
  assert.ok(x.history.some((h) => /baixa automática/.test(h.user_name || '') || /baixa automática/.test(h.text || '')));
  // mesmo evento de novo, e o PAYMENT_CONFIRMED do mesmo pagamento: nada muda
  r = await call('POST', '/webhooks/pagamentos/asaas/1', null, ev, { 'asaas-access-token': TOKEN });
  assert.equal(r.json.duplicate, true);
  r = await call('POST', '/webhooks/pagamentos/asaas/1', null, evento('evt_teste_pago_2', 'PAYMENT_CONFIRMED', c.provider_ref), { 'asaas-access-token': TOKEN });
  assert.equal(r.json.result, 'ja_registrada');
  assert.equal(db.prepare('SELECT COUNT(*) FROM receipts').pluck().get(), recAntes + 1, 'um recibo só');
  assert.equal(db.prepare('SELECT status FROM gateway_charges WHERE id = ?').pluck().get(c.id), 'paga');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'faturamento.fatura_paga' AND actor_type = 'gateway' AND entity_id = ?").get(String(f.id)));
});

test('Pagamentos: webhook com token errado ou sem token é recusado e nada é baixado', async () => {
  const f = nova();
  const c = (await pg.gerarCobranca(1, emissor, f.id, { tipo: 'pix' })).list[0];
  for (const h of [{ 'asaas-access-token': 'token-errado-com-mais-de-32-caracteres-000000' }, {}]) {
    const r = await call('POST', '/webhooks/pagamentos/asaas/1', null, evento(`evt_falso_${Object.keys(h).length}`, 'PAYMENT_RECEIVED', c.provider_ref), h);
    assert.equal(r.status, 401);
  }
  assert.equal((await call('POST', '/webhooks/pagamentos/naoexiste/1', null, {}, {})).status, 404);
  assert.equal(fat.invoiceDetail(1, emissor, f.id).status, 'emitida');
  assert.equal(db.prepare("SELECT COUNT(*) FROM gateway_events WHERE event_id LIKE 'evt_falso_%'").pluck().get(), 0);
  assert.ok(db.prepare("SELECT 1 FROM integration_logs WHERE integration_key = 'gateway_pagamento' AND ok = 0 AND message LIKE 'Webhook recusado%'").get());
});

test('Pagamentos: valor diferente não baixa (divergente); cancelamento exige pessoa com permissão e motivo', async () => {
  const f = nova();
  const c = (await pg.gerarCobranca(1, emissor, f.id, { tipo: 'link' })).list[0];
  assert.equal(fake.calls.filter((x) => x.method === 'POST' && x.url.endsWith('/payments')).at(-1).body.billingType, 'UNDEFINED');
  const r = await call('POST', '/webhooks/pagamentos/asaas/1', null, evento('evt_div_1', 'PAYMENT_RECEIVED', c.provider_ref, 250), { 'asaas-access-token': TOKEN });
  assert.equal(r.json.result, 'valor_divergente');
  assert.equal(fat.invoiceDetail(1, emissor, f.id).status, 'emitida', 'sem baixa');

  const f2 = nova();
  const c2 = (await pg.gerarCobranca(1, emissor, f2.id, { tipo: 'pix' })).list[0];
  await assert.rejects(pg.cancelarCobranca(1, leitor, c2.id, { motivo: 'cliente pediu outro meio' }), { code: 'SEM_PERMISSAO' });
  await assert.rejects(pg.cancelarCobranca(1, lion, c2.id, { motivo: 'cliente pediu outro meio' }), { code: 'SEM_PERMISSAO' });
  await assert.rejects(pg.cancelarCobranca(1, emissor, c2.id, { motivo: 'x' }), { code: 'MOTIVO' });
  const out = await pg.cancelarCobranca(1, emissor, c2.id, { motivo: 'cliente pediu outro meio' });
  assert.equal(out.list[0].status, 'cancelada');
  assert.ok(fake.calls.some((x) => x.method === 'DELETE' && x.url.endsWith(`/payments/${c2.provider_ref}`)));
  assert.equal(db.prepare('SELECT pix_code FROM fin_entries WHERE id = ?').pluck().get(f2.fin_entry_id), null);
  // pagamento que chega depois do cancelamento não baixa sozinho: vai para conciliação
  const late = await call('POST', '/webhooks/pagamentos/asaas/1', null, evento('evt_late_1', 'PAYMENT_RECEIVED', c2.provider_ref), { 'asaas-access-token': TOKEN });
  assert.equal(late.json.result, 'paga_a_conciliar');
  assert.equal(fat.invoiceDetail(1, emissor, f2.id).status, 'emitida');
});

test('Pagamentos: "Atualizar" consulta o gateway e, se pago, segue o mesmo caminho da baixa (uma vez só)', async () => {
  const f = nova();
  const c = (await pg.gerarCobranca(1, emissor, f.id, { tipo: 'pix' })).list[0];
  fake.valor = 300;
  const r = await pg.atualizarCobranca(1, emissor, c.id);
  assert.equal(r.consulta.resultado, 'baixa_registrada');
  assert.equal(fat.invoiceDetail(1, emissor, f.id).status, 'paga');
  await pg.atualizarCobranca(1, emissor, c.id); // de novo: idempotente
  assert.equal(fat.invoiceDetail(1, emissor, f.id).receipts.length, 1);
  await assert.rejects(pg.atualizarCobranca(1, leitor, c.id), { code: 'SEM_PERMISSAO' });
});

test('Pagamentos: isolamento entre empresas (cobrança, webhook e token de cada uma)', async () => {
  const f = nova();
  const c = (await pg.gerarCobranca(1, emissor, f.id, { tipo: 'pix' })).list[0];
  // a empresa 2 não vê nem mexe na cobrança da empresa 1
  await assert.rejects(pg.cancelarCobranca(2, outra, c.id, { motivo: 'tentativa de outra empresa' }), { code: 'NAO_ENCONTRADO' });
  assert.equal((await call('GET', `/api/pagamentos/faturas/${f.id}/cobrancas`, 4)).status, 404);
  // empresa 2 sem chave: bloqueada, mesmo com a empresa 1 configurada
  const f2 = nova(2, outra);
  await assert.rejects(pg.gerarCobranca(2, outra, f2.id, { tipo: 'pix' }), { code: 'SEM_CHAVE' });
  // o token da empresa 1 não vale no webhook da empresa 2, e o evento da empresa 2 não acha a cobrança da 1
  assert.equal((await call('POST', '/webhooks/pagamentos/asaas/2', null, evento('evt_x_1', 'PAYMENT_RECEIVED', c.provider_ref), { 'asaas-access-token': TOKEN })).status, 401);
  ig.saveCredential(2, outra, 'gateway_pagamento', 'webhook_secret', { value: TOKEN2 });
  const r = await call('POST', '/webhooks/pagamentos/asaas/2', null, evento('evt_x_2', 'PAYMENT_RECEIVED', c.provider_ref), { 'asaas-access-token': TOKEN2 });
  assert.equal(r.status, 200);
  assert.equal(r.json.result, 'cobranca_desconhecida');
  assert.equal(fat.invoiceDetail(1, emissor, f.id).status, 'emitida', 'a fatura da empresa 1 não foi baixada pelo webhook da empresa 2');
  assert.equal((await call('POST', '/webhooks/pagamentos/asaas/999', null, {}, { 'asaas-access-token': TOKEN })).status, 404);
});

test('Pagamentos: falha do gateway não simula sucesso (cobrança "falhou", log de erro) e o token gerado só aparece uma vez', async () => {
  const f = nova();
  fake.fail = true;
  await assert.rejects(pg.gerarCobranca(1, emissor, f.id, { tipo: 'pix' }), /Falha simulada/);
  fake.fail = false;
  assert.equal(db.prepare('SELECT status FROM gateway_charges WHERE invoice_id = ? ORDER BY id DESC').pluck().get(f.id), 'falhou');
  assert.equal(fat.invoiceDetail(1, emissor, f.id).status, 'emitida');
  const t = await call('POST', '/api/pagamentos/config/token-webhook', 1, {});
  assert.equal(t.status, 200);
  assert.ok(t.json.token.length >= 32);
  const tok = t.json.token;
  for (const url of ['/api/pagamentos/config', '/api/integracoes/gateway_pagamento']) assert.ok(!(await call('GET', url, 1)).text.includes(tok));
  assert.equal((await call('POST', '/api/pagamentos/config/token-webhook', 2, {})).status, 403);
  // o token novo passa a valer e o antigo não
  assert.equal((await call('POST', '/webhooks/pagamentos/asaas/1', null, evento('evt_old', 'PAYMENT_OVERDUE', 'pay_nada'), { 'asaas-access-token': TOKEN })).status, 401);
  assert.equal((await call('POST', '/webhooks/pagamentos/asaas/1', null, evento('evt_new', 'PAYMENT_OVERDUE', 'pay_nada'), { 'asaas-access-token': tok })).status, 200);
});
