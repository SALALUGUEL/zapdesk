// Webhooks de saída (114): o cancelamento da reserva pelo ESTORNO do gateway (src/lion/payments.js) também publica
// reserva.cancelada — uma vez só, com origem 'estorno_gateway', sem dado pessoal, só para a mesma empresa — e não
// publica de novo quando a reserva já não estava confirmada (cancelada por outra via) nem em evento repetido.
// Adaptador "demo" (sem rede) e fetch/DNS falsos dos webhooks de saída. Rodar: npm test
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-fpm-estorno-'));
process.env.PAYMENTS_DEMO = '1';
process.env.PAYMENT_WEBHOOK_SECRET_DEMO = 'segredo-de-teste-do-demo';
delete process.env.DOCS_ENCRYPTION_KEY;

let db, wh, ev, res, pay, cat, ten;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const agent = U(2);
const gerente = U(3, 'agent', 1, '["reservas.aprovar","pagamentos.liberar"]');
const outra = U(4, 'admin', 2);
const day = 86400;
const CPF = '52998224725';
let modelId; let seq = 0; let epAll; let epContato; let epOutra;

const deliveries = (endpointId = null) => db.prepare(`SELECT * FROM wh_deliveries WHERE event = 'reserva.cancelada' ${endpointId ? 'AND endpoint_id = ?' : ''} ORDER BY id`).all(...(endpointId ? [endpointId] : []));
const ofReserva = (id, endpointId) => deliveries(endpointId).map((d) => JSON.parse(d.payload)).filter((p) => p.dados.reserva_id === id);
const hook = (body) => {
  const raw = Buffer.from(JSON.stringify(body));
  const sig = crypto.createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET_DEMO).update(raw).digest('hex');
  return pay.handleWebhook('demo', raw, { 'x-signature': sig }, body);
};

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  wh = await import('../src/webhooks-saida.js');
  ev = await import('../src/core/eventos.js');
  res = await import('../src/lion/reservations.js');
  pay = await import('../src/lion/payments.js');
  cat = await import('../src/lion/catalog.js');
  ten = await import('../src/core/tenancy.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [admin, agent, gerente, outra]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `u${a.user.id}`, a.user.role, a.user.company_id);
    db.prepare('UPDATE users SET role = ?, company_id = ?, permissions = ? WHERE id = ?').run(a.user.role, a.user.company_id, a.user.permissions, a.user.id);
  }
  ten.setCompanySetting(1, 'payment_provider', 'demo');
  wh.setTestDeps({ lookup: async () => [{ address: '93.184.216.34', family: 4 }], fetch: async () => new Response('ok', { status: 200 }) });
  epAll = wh.createEndpoint(1, admin, { name: 'BI', url: 'https://bi.example.com/hook', events: ['reserva.cancelada'] });
  epContato = wh.createEndpoint(1, admin, { name: 'CRM', url: 'https://crm.example.com/hook', events: ['reserva.cancelada'], include_contact: true });
  epOutra = wh.createEndpoint(2, outra, { name: 'Outra', url: 'https://outra.example.com/hook', events: ['reserva.cancelada'] });
  const popular = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get().id;
  modelId = cat.saveModel(1, null, { category_id: popular, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 50 });
  cat.saveKmPrices(1, popular, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
});
after(() => { wh?.setTestDeps(); ev?.setPublicador(wh.emitEvent, wh.temInscrito); });
beforeEach(() => { ev.setPublicador(wh.emitEvent, wh.temInscrito); });

async function pagoConfirmado() {
  const t = Math.floor(Date.now() / 1000) + 3 * day + (seq++) * 7 * day;
  const r = res.createRequest(1, agent, { customer_name: 'Cliente Estorno', customer_doc: CPF, customer_phone: '65999990000', model_id: modelId, start_at: t, end_at: t + 3 * day, km_package: '300', protection: 'prata' });
  res.decide(1, gerente, r.id, 'aprovar', 'conferido');
  const p = await pay.createCheckout(1, gerente, r.id);
  const w = hook({ event_id: `pago-${r.id}`, ref: p.provider_ref, status: 'paid', amount_cents: p.amount_cents });
  assert.equal(w.body.result, 'confirmado');
  assert.equal(res.getRequest(1, r.id).status, 'confirmada');
  return { r, p };
}

test('estorno do gateway cancela a reserva confirmada e publica reserva.cancelada UMA vez (origem estorno_gateway)', async () => {
  const { r, p } = await pagoConfirmado();
  assert.equal(ofReserva(r.id).length, 0, 'confirmar não publica cancelamento');
  const w = hook({ event_id: `estorno-${r.id}`, ref: p.provider_ref, status: 'refunded', amount_cents: p.amount_cents });
  assert.equal(w.body.result, 'reembolsado');
  assert.equal(res.getRequest(1, r.id).status, 'cancelada');
  const [d] = ofReserva(r.id, epAll.id);
  assert.ok(d, 'publicou');
  assert.equal(d.dados.origem, 'estorno_gateway');
  assert.equal(d.dados.situacao_anterior, 'confirmada');
  assert.equal(d.dados.codigo, r.code);
  assert.match(d.dados.cancelada_em, /^\d{4}-\d{2}-\d{2}T/);
  const s = JSON.stringify(d.dados);
  assert.doesNotMatch(s, new RegExp(CPF)); assert.doesNotMatch(s, /65999990000|Cliente Estorno/);
  assert.equal(d.dados.contato, undefined);
  assert.deepEqual(ofReserva(r.id, epContato.id)[0].dados.contato, { nome: 'Cliente Estorno', telefone: '65999990000' }, 'contato só no destino com "incluir contato"');
  assert.equal(ofReserva(r.id, epOutra.id).length, 0, 'outra empresa não recebe');
  // mesmo evento de novo (idempotência do webhook) e outro aviso de estorno do mesmo pagamento: não repete
  assert.equal(hook({ event_id: `estorno-${r.id}`, ref: p.provider_ref, status: 'refunded', amount_cents: p.amount_cents }).body.duplicate, true);
  assert.equal(hook({ event_id: `estorno2-${r.id}`, ref: p.provider_ref, status: 'refunded', amount_cents: p.amount_cents }).body.result, 'ignorado');
  assert.equal(ofReserva(r.id, epAll.id).length, 1, 'uma vez só');
  assert.equal(db.prepare("SELECT COUNT(*) FROM reservation_events WHERE request_id = ? AND action = 'reembolsado'").pluck().get(r.id), 1);
});

test('reserva que já não estava confirmada (cancelada por outra via) não publica de novo no estorno', async () => {
  const { r, p } = await pagoConfirmado();
  // cancelada por outra via (ex.: ajuste direto/rotina) antes do estorno chegar
  db.prepare("UPDATE reservation_requests SET status = 'cancelada' WHERE id = ?").run(r.id);
  const w = hook({ event_id: `estorno-outra-${r.id}`, ref: p.provider_ref, status: 'refunded', amount_cents: p.amount_cents });
  assert.equal(w.body.result, 'reembolsado', 'o pagamento fica reembolsado');
  assert.equal(ofReserva(r.id).length, 0, 'nenhum reserva.cancelada do estorno');
  assert.equal(db.prepare("SELECT COUNT(*) FROM reservation_events WHERE request_id = ? AND action = 'reembolsado'").pluck().get(r.id), 0);
});

test('cancelamento pela equipe continua publicando, agora com origem "equipe"; webhook fora do ar não quebra o estorno', async () => {
  const t = Math.floor(Date.now() / 1000) + 3 * day + (seq++) * 7 * day;
  const r = res.createRequest(1, agent, { customer_name: 'Cliente Equipe', customer_doc: CPF, customer_phone: '65999990001', model_id: modelId, start_at: t, end_at: t + 3 * day, km_package: '300', protection: 'prata' });
  res.cancelRequest(1, agent, r.id, 'cliente desistiu');
  assert.equal(ofReserva(r.id, epAll.id)[0].dados.origem, 'equipe');
  // publicador que explode: o estorno segue
  const { r: r2, p } = await pagoConfirmado();
  ev.setPublicador(() => { throw new Error('fila fora do ar'); }, () => true);
  const w = hook({ event_id: `estorno-falha-${r2.id}`, ref: p.provider_ref, status: 'refunded', amount_cents: p.amount_cents });
  assert.equal(w.body.result, 'reembolsado');
  assert.equal(res.getRequest(1, r2.id).status, 'cancelada');
});

test('catálogo do evento documenta as duas origens', () => {
  const e = wh.catalogo().find((x) => x.nome === 'reserva.cancelada');
  assert.match(e.descricao, /estorno/);
  assert.match(e.campos.origem, /estorno_gateway/);
});
