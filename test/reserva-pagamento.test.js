// Reserva com pagamento online (083) — provedor "asaas" do Comercial usando o gateway de src/pagamentos, com fetch
// FALSO (sem rede). Sem chave nada muda (aguardando P-05); pedido não aprovado não gera cobrança; o Lion não aprova
// nem libera pagamento; aprovado gera Pix + link; o webhook do Asaas confirma o pedido UMA vez; isolamento entre
// empresas; a Minha conta do cliente mostra o "Pagar". Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-reserva-pagamento-'));
delete process.env.PAYMENTS_DEMO;

let db, res, pay, pg, ig, fin, server, base;
const admin = { type: 'user', user: { id: 1, name: 'Admin', role: 'admin', company_id: 1 } };
const atendente = { type: 'user', user: { id: 2, name: 'Atendente', role: 'agent', company_id: 1, permissions: '[]' } };
const gerente = { type: 'user', user: { id: 3, name: 'Gerente', role: 'agent', company_id: 1, permissions: '["reservas.aprovar","pagamentos.liberar"]' } };
const outra = { type: 'user', user: { id: 4, name: 'Admin 2', role: 'admin', company_id: 2 } };
const lion = { type: 'lion' };
const CHAVE = '$aact_hmlg_CHAVE_DE_TESTE_nao_real_000000000000000000wxyz';
const TOKEN = 'token-do-webhook-de-teste-reserva-com-mais-de-32-caracteres';
const TOKEN2 = 'token-da-empresa-2-reserva-com-mais-de-32-caracteres-QWE';
const DOC = '52998224725';
const day = 86400;
let modelId; let seq = 0;

const fake = { calls: [], seq: 0 };
function fakeFetch(url, opts = {}) {
  const u = new URL(url);
  const body = opts.body ? JSON.parse(opts.body) : null;
  fake.calls.push({ url: String(url), method: opts.method, body });
  const ok = (data, status = 200) => Promise.resolve({ ok: status < 400, status, json: async () => data });
  const p = u.pathname.replace(/^\/v3/, '');
  if (p === '/customers' && opts.method === 'GET') return ok({ data: [] });
  if (p === '/customers' && opts.method === 'POST') return ok({ id: 'cus_reserva_1' });
  if (p === '/payments' && opts.method === 'POST') { fake.seq += 1; return ok({ id: `pay_res_${fake.seq}`, status: 'PENDING', invoiceUrl: `https://sandbox.asaas.com/i/res${fake.seq}` }); }
  if (/^\/payments\/[^/]+\/pixQrCode$/.test(p)) return ok({ encodedImage: 'iVBORw0KGgo=', payload: '00020126580014br.gov.bcb.pix-RESERVA', expirationDate: '2099-12-31 23:59:59' });
  return ok({ errors: [{ description: 'rota não prevista no teste' }] }, 404);
}
const asaasCalls = () => fake.calls.filter((c) => c.method === 'POST' && /\/payments$/.test(new URL(c.url).pathname)).length;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  const cat = await import('../src/lion/catalog.js');
  res = await import('../src/lion/reservations.js');
  pay = await import('../src/lion/payments.js');
  pg = await import('../src/pagamentos/index.js');
  ig = await import('../src/integracoes.js');
  fin = await import('../src/financeiro.js');
  pg.setFetch(fakeFetch);
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c, role] of [[1, 1, 'admin'], [2, 1, 'agent'], [3, 1, 'agent'], [4, 2, 'admin']]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u${id}`, role, c);
  const popular = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get().id;
  modelId = cat.saveModel(1, null, { category_id: popular, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 50 });
  cat.saveKmPrices(1, popular, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  app.use('/webhooks/pagamentos', pg.pagamentosWebhookRouter());
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

const T = () => Math.floor(Date.now() / 1000) + 3 * day + (seq++) * 7 * day;
const pedido = (extra = {}) => { const t = T(); return res.createRequest(1, atendente, { customer_name: 'Maria Cliente', customer_doc: DOC, customer_phone: '65999990000', customer_email: 'maria@exemplo.com', model_id: modelId, start_at: t, end_at: t + 3 * day, km_package: '300', protection: 'prata', ...extra }); };
const aprovado = (extra) => { const r = pedido(extra); res.decide(1, gerente, r.id, 'aprovar', 'Documentos conferidos'); return res.getRequest(1, r.id); };
const webhook = async (empresa, ev, token = TOKEN) => {
  const r = await fetch(`${base}/webhooks/pagamentos/asaas/${empresa}`, { method: 'POST', headers: { 'content-type': 'application/json', 'asaas-access-token': token }, body: JSON.stringify(ev) });
  return { status: r.status, json: await r.json() };
};
const evento = (id, event, ref, value) => ({ id, event, payment: { object: 'payment', id: ref, value, netValue: value - 1, status: 'RECEIVED', billingType: 'PIX', paymentDate: '2026-12-19', externalReference: 'x' } });
const conta = { audience: 'cliente', doc: DOC };

test('sem a chave do Asaas: nada muda para o cliente e a equipe vê "pagamento online aguardando P-05"', async () => {
  const st = pay.paymentStatus(1);
  assert.equal(st.provider, 'desativado');
  assert.equal(st.configured, 'asaas', 'padrão: Asaas (só liga com a chave)');
  assert.match(st.label, /aguardando a chave do Asaas/);
  assert.match(st.aviso, /aguardando a integração de pagamento/); assert.doesNotMatch(st.aviso, /P-05/); // 195
  const r = aprovado();
  await assert.rejects(() => pay.createCheckout(1, gerente, r.id), { code: 'SEM_GATEWAY' });
  assert.equal(asaasCalls(), 0, 'nenhuma chamada ao Asaas');
  assert.equal(res.getRequest(1, r.id).status, 'aprovada');
  const m = pay.minhasReservas(1, conta);
  assert.equal(m.online, false);
  assert.ok(m.list.length >= 1 && m.list.every((x) => x.pay === null));
});

test('com a chave: pedido NÃO aprovado não gera cobrança; o Lion não aprova nem libera pagamento', async () => {
  ig.saveCredential(1, admin, 'gateway_pagamento', 'api_key', { value: CHAVE });
  ig.saveCredential(1, admin, 'gateway_pagamento', 'webhook_secret', { value: TOKEN });
  assert.equal(pay.paymentStatus(1).provider, 'asaas');
  const r = pedido();
  await assert.rejects(() => pay.createCheckout(1, gerente, r.id), { code: 'CHECKOUT_BLOQUEADO' });
  assert.throws(() => res.decide(1, lion, r.id, 'aprovar', 'aprovado pelo robô'), { code: 'SEM_PERMISSAO' });
  await assert.rejects(() => pay.createCheckout(1, lion, r.id), { code: 'SOMENTE_HUMANO' });
  await assert.rejects(() => pay.createCheckout(1, atendente, r.id), { code: 'SEM_PERMISSAO' });
  assert.equal(asaasCalls(), 0);
  assert.equal(db.prepare('SELECT COUNT(*) FROM payments WHERE request_id = ?').pluck().get(r.id), 0);
});

test('pedido aprovado sem CPF/CNPJ: explica o que falta e não chama o Asaas', async () => {
  const r = aprovado({ customer_doc: '' });
  await assert.rejects(() => pay.createCheckout(1, gerente, r.id), { code: 'CPF_OBRIGATORIO' });
  assert.equal(asaasCalls(), 0);
});

let pago;
test('aprovado por funcionário: gera link (Pix ou cartão) + Pix copia e cola, com o valor APROVADO', async () => {
  const r = aprovado();
  const p = await pay.createCheckout(1, gerente, r.id);
  assert.equal(p.provider, 'asaas');
  assert.equal(p.status, 'pendente');
  assert.equal(p.amount_cents, r.approved_total_cents);
  assert.match(p.checkout_url, /^https:\/\/sandbox\.asaas\.com\//);
  assert.match(p.pix_payload, /br\.gov\.bcb\.pix/);
  assert.equal(p.environment, 'sandbox');
  const post = fake.calls.find((c) => c.method === 'POST' && /\/payments$/.test(c.url));
  assert.equal(post.body.billingType, 'UNDEFINED');
  assert.equal(post.body.value, r.approved_total_cents / 100);
  assert.match(post.body.externalReference, new RegExp(`^sal:1:reserva:${r.id}:pagamento:${p.id}$`));
  assert.equal(res.getRequest(1, r.id).status, 'aguardando_pagamento');
  // repetir não cria outra cobrança
  const again = await pay.createCheckout(1, gerente, r.id);
  assert.equal(again.id, p.id);
  assert.equal(asaasCalls(), 1);
  // Minha conta: o cliente vê "Pagar" (Pix + link) só do próprio pedido
  const m = pay.minhasReservas(1, conta);
  const it = m.list.find((x) => x.code === r.code);
  assert.equal(it.status, 'aguardando_pagamento');
  assert.equal(it.pay.link, p.checkout_url);
  assert.equal(it.pay.pix, p.pix_payload);
  assert.equal(it.pay.sandbox, true);
  assert.equal(pay.minhasReservas(1, { audience: 'cliente', doc: '11144477735' }).list.length, 0, 'outro CPF não vê');
  assert.equal(pay.minhasReservas(1, { audience: 'fornecedor', doc: DOC }).list.length, 0);
  const f = fin.myFinance(1, conta).items.find((x) => x.id === `r${r.id}`);
  assert.equal(f.pix_code, p.pix_payload);
  assert.equal(f.pay_link, p.checkout_url);
  pago = { r, p };
});

test('webhook do Asaas confirma o pedido UMA vez (idempotente e auditado)', async () => {
  const { r, p } = pago;
  const ev = evento('evt_res_pago_1', 'PAYMENT_RECEIVED', p.provider_ref, p.amount_cents / 100);
  let w = await webhook(1, ev);
  assert.equal(w.status, 200);
  assert.equal(w.json.result, 'reserva_confirmado');
  assert.equal(res.getRequest(1, r.id).status, 'confirmada');
  assert.equal(db.prepare('SELECT status FROM payments WHERE id = ?').pluck().get(p.id), 'pago');
  w = await webhook(1, ev);
  assert.equal(w.json.duplicate, true);
  w = await webhook(1, evento('evt_res_pago_2', 'PAYMENT_CONFIRMED', p.provider_ref, p.amount_cents / 100));
  assert.equal(w.json.result, 'reserva_pagamento_pago', 'segundo aviso do mesmo pagamento não muda nada');
  assert.equal(db.prepare("SELECT COUNT(*) FROM reservation_events WHERE request_id = ? AND action = 'pagamento_confirmado'").pluck().get(r.id), 1);
  assert.equal(db.prepare("SELECT COUNT(*) FROM audit_log WHERE company_id = 1 AND actor_type = 'gateway' AND action = 'pagamento.webhook_confirmado' AND entity = 'payment' AND entity_id = ?").pluck().get(String(p.id)), 1, 'auditado uma vez');
  assert.equal(pay.minhasReservas(1, conta).list.find((x) => x.code === r.code).pay, null, 'pago: some o botão');
  // token errado é recusado
  assert.equal((await webhook(1, evento('evt_res_falso', 'PAYMENT_RECEIVED', p.provider_ref, 1), 'token-errado-com-mais-de-32-caracteres-xxxxxxxx')).status, 401);
});

test('valor diferente não confirma; estorno cancela a reserva confirmada', async () => {
  const r = aprovado();
  const p = await pay.createCheckout(1, gerente, r.id);
  let w = await webhook(1, evento('evt_res_div', 'PAYMENT_RECEIVED', p.provider_ref, p.amount_cents / 100 - 10));
  assert.equal(w.json.result, 'reserva_valor_divergente');
  assert.equal(res.getRequest(1, r.id).status, 'aguardando_pagamento');
  w = await webhook(1, evento('evt_res_ok', 'PAYMENT_RECEIVED', p.provider_ref, p.amount_cents / 100));
  assert.equal(w.json.result, 'reserva_confirmado');
  w = await webhook(1, evento('evt_res_estorno', 'PAYMENT_REFUNDED', p.provider_ref, p.amount_cents / 100));
  assert.equal(w.json.result, 'reserva_reembolsado');
  assert.equal(res.getRequest(1, r.id).status, 'cancelada');
});

test('isolamento entre empresas: outra empresa não confirma nem enxerga o pedido', async () => {
  const r = aprovado();
  const p = await pay.createCheckout(1, gerente, r.id);
  ig.saveCredential(2, outra, 'gateway_pagamento', 'webhook_secret', { value: TOKEN2 });
  assert.equal((await webhook(2, evento('evt_x_1', 'PAYMENT_RECEIVED', p.provider_ref, p.amount_cents / 100))).status, 401, 'token da empresa 1 na URL da 2: recusado');
  const w = await webhook(2, evento('evt_x_2', 'PAYMENT_RECEIVED', p.provider_ref, p.amount_cents / 100), TOKEN2);
  assert.equal(w.status, 200);
  assert.equal(w.json.result, 'cobranca_desconhecida');
  assert.equal(res.getRequest(1, r.id).status, 'aguardando_pagamento');
  await assert.rejects(() => pay.createCheckout(2, outra, r.id), { code: 'NAO_ENCONTRADO' });
  assert.equal(pay.minhasReservas(2, conta).list.length, 0);
});
