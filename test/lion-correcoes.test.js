// Correções da análise do Lion: disponibilidade por categoria, cobrança, validade, conversa e API.
// WhatsApp, IA e gateway simulados. Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import { fixarRelogio } from './apoio-relogio.js';

// 189: RELÓGIO FIXO (test/apoio-relogio.js). Os pedidos deste arquivo usam períodos absolutos a partir de 01/06/2027 (BASE)
// e a conversa do bot usa datas relativas a hoje: quando "hoje + 10 a 25 dias" alcança aqueles períodos (meados de 2027) os
// carros já estão ocupados pelos outros testes, e depois disso os períodos fixos ficam no passado.
fixarRelogio('2026-12-22T10:00:00-04:00');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-lion-fix-'));
process.env.PAYMENTS_DEMO = '1';
process.env.PAYMENT_WEBHOOK_SECRET_DEMO = 'segredo-de-teste';

const DAY = 86400;
// Períodos dos testes de cobrança e pedidos: 2027, isolados uns dos outros (cada teste usa um k)
const BASE = Date.UTC(2027, 5, 1, 12) / 1000;
const P = (k) => ({ start_at: BASE + k * 10 * DAY, end_at: BASE + k * 10 * DAY + 5 * DAY });
// Datas do bot são relativas a hoje (horário de Cuiabá), como na conversa real
const ymd = (n) => new Date(Date.now() - 4 * 3600000 + n * DAY * 1000).toISOString().slice(0, 10);
const msg = (body, type = 'text') => ({ body, type });
const sign = (raw) => crypto.createHmac('sha256', 'segredo-de-teste').update(raw).digest('hex');

let db, cat, ten, res, pay, botMod, routes, dash, lion;
let popular, van, modelPopular, modelVan;
let atendente, gerente, colega;
let proximo = null; let capturado = ''; const enviados = [];

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  cat = await import('../src/lion/catalog.js');
  ten = await import('../src/core/tenancy.js');
  res = await import('../src/lion/reservations.js');
  pay = await import('../src/lion/payments.js');
  botMod = await import('../src/lion/agent.js');
  routes = await import('../src/lion/routes.js');
  dash = await import('../src/lion/dashboard.js');

  const catId = (code) => db.prepare('SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = ?').get(code).id;
  popular = catId('popular');
  van = catId('van_16');
  modelPopular = cat.saveModel(1, null, { category_id: popular, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 1 });
  modelVan = cat.saveModel(1, null, { category_id: van, brand: 'Renault', model: 'Master', year: 2025, market_value_cents: 20000000, daily_cents: 30000, units: 2 });
  cat.saveKmPrices(1, popular, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
  cat.saveKmPrices(1, van, 0, { 1: 0, 100: 5000, 300: 8000, 1000: 12000 });
  ten.setCompanySetting(1, 'payment_provider', 'demo');
  ten.setCompanySetting(1, 'lion_enabled', '1');
  ten.setCompanySetting(1, 'lion_default_km', '100');

  const mk = (name, username, perms) => Number(db.prepare('INSERT INTO users (name, username, password_hash, role, permissions, company_id) VALUES (?, ?, ?, ?, ?, 1)')
    .run(name, username, 'x', 'agent', JSON.stringify(perms)).lastInsertRowid);
  const ator = (id, name, perms) => ({ type: 'user', user: { id, name, role: 'agent', permissions: JSON.stringify(perms), company_id: 1 } });
  atendente = ator(mk('Atendente', 'atendente', []), 'Atendente', []);
  gerente = ator(mk('Gerente', 'gerente', ['reservas.aprovar', 'pagamentos.liberar']), 'Gerente', ['reservas.aprovar', 'pagamentos.liberar']);
  colega = ator(mk('Colega', 'colega', []), 'Colega', []);

  lion = botMod.createLion({
    send: async (_id, texto) => { enviados.push(texto); },
    extract: async (texto) => { capturado = texto; return typeof proximo === 'function' ? proximo() : proximo; },
    note: () => {},
    aiOn: () => true,
    hold: () => {},
    release: () => {},
  });
});

const input = (extra = {}) => ({ customer_name: 'Maria Cliente', customer_phone: '65999990000', model_id: modelPopular, ...P(0), km_package: '300', ...extra });
const webhook = (obj) => {
  const raw = JSON.stringify(obj);
  return pay.handleWebhook('demo', raw, { 'x-signature': sign(raw) }, obj);
};
const slots = (o = {}) => ({ retirada_data: '', retirada_hora: '', devolucao_data: '', devolucao_hora: '', opcao_veiculo: 0, km: '', protecao: '', quer_atendente: false, confirmou: false, ...o });
const ultimo = () => enviados[enviados.length - 1];
const contaPedidos = (chatId) => db.prepare('SELECT COUNT(*) AS n FROM reservation_requests WHERE chat_id = ?').get(chatId).n;
const novoChat = (id) => {
  db.prepare("INSERT OR IGNORE INTO chats (id, phone, name, status) VALUES (?, ?, 'Cliente Teste', 'fila')").run(id, id.split('@')[0]);
  return { id, bot_state: 'lion', assigned_to: null, status: 'fila', name: 'Cliente Teste', phone: id.split('@')[0] };
};
async function ateCotacao(chat, dias) {
  await lion.start(chat, 1);
  proximo = slots({ retirada_data: ymd(dias), retirada_hora: '09:00', devolucao_data: ymd(dias + 5), devolucao_hora: '09:00' });
  await lion.handle(chat, msg('quero um carro'));
  await lion.handle(chat, msg('1')); // opção 1 = Popular
}

// ---------- disponibilidade por CATEGORIA (sem placa) ----------

test('disponibilidade é por categoria: a van tem 2 vagas e a terceira não é aprovada', () => {
  assert.equal(res.categoryCapacity(1, van), 2);
  const a = res.createRequest(1, atendente, input({ model_id: modelVan, ...P(0) }));
  const b = res.createRequest(1, atendente, input({ model_id: modelVan, ...P(0) }));
  const c = res.createRequest(1, atendente, input({ model_id: modelVan, ...P(0) }));
  res.decide(1, gerente, a.id, 'aprovar', 'Conferido');
  res.decide(1, gerente, b.id, 'aprovar', 'Conferido');
  assert.throws(() => res.decide(1, gerente, c.id, 'aprovar', 'Conferido'), { code: 'SEM_DISPONIBILIDADE' });
  assert.equal(res.getRequest(1, c.id).status, 'solicitada', 'continua para análise, sem reservar');
  // período que começa na hora em que o anterior termina: não se sobrepõe, cabe
  const depois = res.createRequest(1, atendente, input({ model_id: modelVan, start_at: BASE + 5 * DAY, end_at: BASE + 7 * DAY }));
  assert.equal(res.decide(1, gerente, depois.id, 'aprovar', 'Conferido').status, 'aprovada');
  // outra categoria não é afetada pela lotação da van
  const outra = res.createRequest(1, atendente, input({ ...P(0) }));
  assert.equal(res.decide(1, gerente, outra.id, 'aprovar', 'Conferido').status, 'aprovada');
});

test('pedido cancelado libera a vaga da categoria', () => {
  const x = res.createRequest(1, atendente, input({ ...P(1) }));
  res.decide(1, gerente, x.id, 'aprovar', 'Conferido');
  const y = res.createRequest(1, atendente, input({ ...P(1) }));
  assert.throws(() => res.decide(1, gerente, y.id, 'aprovar', 'Conferido'), { code: 'SEM_DISPONIBILIDADE' });
  res.cancelRequest(1, atendente, x.id, 'Cliente desistiu');
  assert.equal(res.decide(1, gerente, y.id, 'aprovar', 'Conferido').status, 'aprovada');
});

// ---------- cobrança ----------

test('checkout em duplicidade: duas chamadas ao mesmo tempo geram um único link de cobrança', async () => {
  const r = res.createRequest(1, atendente, input({ model_id: modelVan, ...P(2) }));
  res.decide(1, gerente, r.id, 'aprovar', 'Conferido');
  const resultados = await Promise.allSettled([pay.createCheckout(1, gerente, r.id), pay.createCheckout(1, gerente, r.id)]);
  const certos = resultados.filter((x) => x.status === 'fulfilled');
  const falhos = resultados.filter((x) => x.status === 'rejected');
  assert.equal(certos.length, 1);
  assert.equal(falhos.length, 1);
  assert.equal(falhos[0].reason.code, 'CHECKOUT_EM_ANDAMENTO');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM payments WHERE request_id = ? AND status = 'pendente'").get(r.id).n, 1);
  assert.ok(certos[0].value.checkout_url, 'o link só vale depois que o gateway respondeu');
});

test('pagamento de pedido cancelado vai para conciliação, não confirma, e avisa o financeiro', async () => {
  const r = res.createRequest(1, atendente, input({ ...P(3) }));
  res.decide(1, gerente, r.id, 'aprovar', 'Conferido');
  const p = await pay.createCheckout(1, gerente, r.id);
  res.cancelRequest(1, atendente, r.id, 'Cliente desistiu');
  const avisos = [];
  pay.setPaymentAlerts((ids, payload) => avisos.push({ ids, payload }));
  const w = webhook({ event_id: 'conc-1', ref: p.provider_ref, status: 'paid', amount_cents: p.amount_cents });
  assert.equal(w.body.result, 'pago_a_conciliar');
  assert.equal(res.getRequest(1, r.id).status, 'cancelada');
  assert.equal(db.prepare('SELECT status FROM payments WHERE id = ?').get(p.id).status, 'pago_a_conciliar');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(avisos.length, 1);
  assert.match(avisos[0].payload.title, /sem pedido ativo/);
  assert.ok(avisos[0].ids.includes(gerente.user.id), 'quem libera pagamentos recebe o aviso');
  assert.ok(!avisos[0].ids.includes(atendente.user.id), 'atendente sem permissão não recebe');
  const painel = dash.dashboard(1, { period: '30d' });
  assert.ok(painel.agora.pagamentos_a_conciliar >= 1, 'o painel mostra o que falta conciliar');
});

test('estorno de pedido confirmado cancela o pedido e libera a vaga', async () => {
  const r = res.createRequest(1, atendente, input({ ...P(4) }));
  res.decide(1, gerente, r.id, 'aprovar', 'Conferido');
  const p = await pay.createCheckout(1, gerente, r.id);
  assert.equal(webhook({ event_id: 'pago-4', ref: p.provider_ref, status: 'paid', amount_cents: p.amount_cents }).body.result, 'confirmado');
  assert.equal(webhook({ event_id: 'estorno-4', ref: p.provider_ref, status: 'refunded', amount_cents: p.amount_cents }).body.result, 'reembolsado');
  assert.equal(res.getRequest(1, r.id).status, 'cancelada');
  assert.equal(db.prepare('SELECT status FROM payments WHERE id = ?').get(p.id).status, 'reembolsado');
  const outro = res.createRequest(1, atendente, input({ ...P(4) }));
  assert.equal(res.decide(1, gerente, outro.id, 'aprovar', 'Conferido').status, 'aprovada', 'a vaga voltou');
});

test('estorno de dinheiro que estava em conciliação fecha a pendência sem mexer na reserva confirmada', async () => {
  // A: pedido cancelado; o dinheiro chega e vai para conciliação
  const a = res.createRequest(1, atendente, input({ ...P(10) }));
  res.decide(1, gerente, a.id, 'aprovar', 'Conferido');
  const pa = await pay.createCheckout(1, gerente, a.id);
  res.cancelRequest(1, atendente, a.id, 'Cliente desistiu');
  assert.equal(webhook({ event_id: 'conc-10a', ref: pa.provider_ref, status: 'paid', amount_cents: pa.amount_cents }).body.result, 'pago_a_conciliar');
  // B: outro pedido do mesmo período, pago e confirmado
  const b = res.createRequest(1, atendente, input({ ...P(10) }));
  res.decide(1, gerente, b.id, 'aprovar', 'Conferido');
  const pb = await pay.createCheckout(1, gerente, b.id);
  assert.equal(webhook({ event_id: 'conc-10b', ref: pb.provider_ref, status: 'paid', amount_cents: pb.amount_cents }).body.result, 'confirmado');
  // Devolver o dinheiro de A fecha a pendência, mas não cancela B
  assert.equal(webhook({ event_id: 'conc-10c', ref: pa.provider_ref, status: 'refunded', amount_cents: pa.amount_cents }).body.result, 'reembolsado');
  assert.equal(db.prepare('SELECT status FROM payments WHERE id = ?').get(pa.id).status, 'reembolsado');
  assert.equal(res.getRequest(1, b.id).status, 'confirmada', 'a reserva confirmada por outro pagamento continua confirmada');
});

test('conciliação: só quem libera pagamento fecha, com nota; a reserva não muda', async () => {
  const a = res.createRequest(1, atendente, input({ ...P(11) }));
  res.decide(1, gerente, a.id, 'aprovar', 'Conferido');
  const pa = await pay.createCheckout(1, gerente, a.id);
  res.cancelRequest(1, atendente, a.id, 'Cliente desistiu');
  assert.equal(webhook({ event_id: 'conc-11a', ref: pa.provider_ref, status: 'paid', amount_cents: pa.amount_cents }).body.result, 'pago_a_conciliar');
  assert.ok(db.prepare("SELECT 1 FROM reservation_events WHERE request_id = ? AND action = 'pagamento_a_conciliar'").get(a.id), 'o histórico do pedido registra a chegada do dinheiro');
  assert.ok(pay.conciliacaoPendente(1).some((x) => x.id === pa.id), 'aparece na lista de conciliação');
  assert.throws(() => pay.resolverConciliacao(1, atendente, pa.id, 'devolvido por PIX em 07/12'), { code: 'SEM_PERMISSAO' });
  assert.throws(() => pay.resolverConciliacao(1, { type: 'lion' }, pa.id, 'devolvido por PIX em 07/12'), { code: 'SOMENTE_HUMANO' });
  assert.throws(() => pay.resolverConciliacao(1, gerente, pa.id, 'curta'), { code: 'JUSTIFICATIVA_OBRIGATORIA' });
  const feito = pay.resolverConciliacao(1, gerente, pa.id, 'Devolvido por PIX em 07/12, comprovante no financeiro');
  assert.equal(feito.status, 'conciliado');
  assert.equal(pay.conciliacaoPendente(1).some((x) => x.id === pa.id), false, 'sai da lista');
  assert.throws(() => pay.resolverConciliacao(1, gerente, pa.id, 'tentando de novo pela segunda vez'), { code: 'PAGAMENTO_NAO_CONCILIAVEL' });
  assert.equal(res.getRequest(1, a.id).status, 'cancelada', 'a reserva não muda');
  const nota = db.prepare("SELECT justification FROM reservation_events WHERE request_id = ? AND action = 'pagamento_conciliado'").get(a.id);
  assert.equal(nota.justification, 'Devolvido por PIX em 07/12, comprovante no financeiro');
});

test('conciliado não confirma nada; estorno depois da nota fecha a cobrança sem mexer na reserva', async () => {
  const a = res.createRequest(1, atendente, input({ ...P(12) }));
  res.decide(1, gerente, a.id, 'aprovar', 'Conferido');
  const pa = await pay.createCheckout(1, gerente, a.id);
  res.cancelRequest(1, atendente, a.id, 'Cliente desistiu');
  webhook({ event_id: 'conc-12a', ref: pa.provider_ref, status: 'paid', amount_cents: pa.amount_cents });
  pay.resolverConciliacao(1, gerente, pa.id, 'Cliente pagou em duplicidade, devolução agendada');
  assert.equal(webhook({ event_id: 'conc-12b', ref: pa.provider_ref, status: 'paid', amount_cents: pa.amount_cents }).body.result, 'pagamento_conciliado', 'um novo aviso de pagamento não reabre a cobrança');
  assert.equal(webhook({ event_id: 'conc-12c', ref: pa.provider_ref, status: 'refunded', amount_cents: pa.amount_cents }).body.result, 'reembolsado');
  assert.equal(db.prepare('SELECT status FROM payments WHERE id = ?').get(pa.id).status, 'reembolsado');
  assert.equal(res.getRequest(1, a.id).status, 'cancelada');
});

test('rotas HTTP da conciliação: permissão, nota obrigatória e cobrança já resolvida', async () => {
  let quem = null;
  const app = express();
  app.use(express.json());
  app.use('/api/lion', routes.lionRouter({ auth: (req, _res, next) => { req.user = quem; next(); }, sendText: async () => {}, recordOutgoing: () => {} }));
  const server = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  try {
    const base = `http://127.0.0.1:${server.address().port}/api/lion/payments`;
    const a = res.createRequest(1, atendente, input({ ...P(13) }));
    res.decide(1, gerente, a.id, 'aprovar', 'Conferido');
    const pa = await pay.createCheckout(1, gerente, a.id);
    res.cancelRequest(1, atendente, a.id, 'Cliente desistiu');
    webhook({ event_id: 'http-13', ref: pa.provider_ref, status: 'paid', amount_cents: pa.amount_cents });
    const conciliar = (id, justificativa) => fetch(`${base}/${id}/conciliar`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ justification: justificativa }) });

    quem = atendente.user;
    let r = await fetch(`${base}/conciliacao`);
    assert.equal(r.status, 403);
    assert.equal((await r.json()).code, 'SEM_PERMISSAO');
    assert.equal((await conciliar(pa.id, 'Devolvido por PIX em 07/12')).status, 403);

    quem = gerente.user;
    r = await fetch(`${base}/conciliacao`);
    assert.equal(r.status, 200);
    assert.ok((await r.json()).some((x) => x.id === pa.id));
    r = await conciliar(pa.id, 'curta');
    assert.equal(r.status, 400);
    assert.equal((await r.json()).code, 'JUSTIFICATIVA_OBRIGATORIA');
    r = await conciliar(pa.id, 'Devolvido por PIX em 07/12');
    assert.equal(r.status, 200);
    assert.equal((await r.json()).status, 'conciliado');
    r = await conciliar(pa.id, 'Devolvido por PIX em 07/12');
    assert.equal(r.status, 409);
    assert.equal((await r.json()).code, 'PAGAMENTO_NAO_CONCILIAVEL');
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

// ---------- validade da aprovação ----------

test('aprovação vencida vira expirada, cancela a cobrança aberta e libera a vaga; pagamento tardio vai para conciliação', async () => {
  const r = res.createRequest(1, atendente, input({ ...P(5) }));
  res.decide(1, gerente, r.id, 'aprovar', 'Conferido');
  const p = await pay.createCheckout(1, gerente, r.id);
  db.prepare('UPDATE reservation_requests SET approval_expires_at = ? WHERE id = ?').run(Math.floor(Date.now() / 1000) - 60, r.id);
  res.sweepExpired();
  assert.equal(res.getRequest(1, r.id).status, 'expirada');
  assert.equal(db.prepare('SELECT status FROM payments WHERE id = ?').get(p.id).status, 'cancelado');
  const w = webhook({ event_id: 'tarde-5', ref: p.provider_ref, status: 'paid', amount_cents: p.amount_cents });
  assert.equal(w.body.result, 'pago_a_conciliar');
  assert.equal(res.getRequest(1, r.id).status, 'expirada', 'pagamento tardio não ressuscita o pedido');
  const outro = res.createRequest(1, atendente, input({ ...P(5) }));
  assert.equal(res.decide(1, gerente, outro.id, 'aprovar', 'Conferido').status, 'aprovada');
});

test('cobrança só é liberada para pedido aprovado e dentro da validade', async () => {
  const r = res.createRequest(1, atendente, input({ ...P(8) }));
  res.decide(1, gerente, r.id, 'aprovar', 'Conferido');
  db.prepare('UPDATE reservation_requests SET approval_expires_at = ? WHERE id = ?').run(Math.floor(Date.now() / 1000) - 60, r.id);
  await assert.rejects(() => pay.createCheckout(1, gerente, r.id), { code: 'APROVACAO_EXPIRADA' });
});

// ---------- provedor e decisão com nomes herdados do JavaScript ----------

test('nomes herdados ("constructor") não quebram provedor nem decisão', () => {
  ten.setCompanySetting(1, 'payment_provider', 'constructor');
  assert.equal(pay.paymentStatus(1).provider, 'desativado');
  assert.equal(pay.handleWebhook('constructor', '{}', {}, {}).status, 404);
  const r = res.createRequest(1, atendente, input({ ...P(9) }));
  assert.throws(() => res.decide(1, gerente, r.id, 'constructor', 'teste'), { code: 'DECISAO_INVALIDA' });
  ten.setCompanySetting(1, 'payment_provider', 'demo');
});

// ---------- API: custos, erros, cancelamento ----------

test('custos e valor de mercado do veículo só aparecem para quem edita preços', () => {
  cat.saveModel(1, modelPopular, { acquisition_cents: 4500000, monthly_cost_cents: 90000 });
  const consulta = routes.catalogFor(1, atendente.user);
  const m = consulta.models.find((x) => x.id === modelPopular);
  assert.equal(m.brand, 'Fiat');
  assert.equal(m.acquisition_cents, undefined);
  assert.equal(m.monthly_cost_cents, undefined);
  assert.equal(m.market_value_cents, undefined);
  const edita = routes.catalogFor(1, { ...atendente.user, permissions: JSON.stringify(['precos.gerenciar']) });
  assert.equal(edita.models.find((x) => x.id === modelPopular).acquisition_cents, 4500000);
});

test('erro inesperado vira "erro interno" sem detalhes; erro previsto mostra a mensagem', () => {
  const interno = routes.errorPayload(new Error('SQLITE: detalhe do banco'));
  assert.equal(interno.status, 500);
  assert.equal(interno.body.code, 'ERRO_INTERNO');
  assert.doesNotMatch(JSON.stringify(interno.body), /detalhe do banco/);
  const sqlite = routes.errorPayload(Object.assign(new Error('UNIQUE constraint failed'), { code: 'SQLITE_CONSTRAINT_UNIQUE' }));
  assert.equal(sqlite.status, 500);
  const previsto = routes.errorPayload(Object.assign(new Error('Pedido não encontrado'), { code: 'NAO_ENCONTRADO', status: 404 }));
  assert.equal(previsto.status, 404);
  assert.equal(previsto.body.error, 'Pedido não encontrado');
});

test('cancelar pedido: só quem criou ou quem aprova reservas', () => {
  const r = res.createRequest(1, atendente, input({ ...P(6) }));
  assert.throws(() => res.cancelRequest(1, colega, r.id, 'quero cancelar'), { code: 'SEM_PERMISSAO' });
  assert.equal(res.cancelRequest(1, gerente, r.id, 'Cancelado pela gerência').status, 'cancelada');
});

test('cotação só vai para conversa individual (grupo e lista não recebem)', () => {
  const grupo = res.createRequest(1, atendente, input({ ...P(7), chat_id: '120363000000000000@g.us' }));
  assert.equal(grupo.chat_id, null);
  const lista = res.createRequest(1, atendente, input({ ...P(7), chat_id: '1234@broadcast' }));
  assert.equal(lista.chat_id, null);
  const individual = res.createRequest(1, atendente, input({ ...P(7), chat_id: '5565988880000@s.whatsapp.net' }));
  assert.equal(individual.chat_id, '5565988880000@s.whatsapp.net');
  assert.equal(res.isIndividualChat('123@lid'), true);
  assert.equal(res.isIndividualChat('visitante@web'), true);
  assert.equal(res.isIndividualChat('120363000000000000@g.us'), false);
});

test('pedido exige data e hora de retirada e de devolução', () => {
  assert.throws(() => res.createRequest(1, atendente, { customer_name: 'Sem data', model_id: modelPopular, days: 5, km_package: '300' }), { code: 'PERIODO_OBRIGATORIO' });
});

test('data que não existe (31/02) é recusada; hora inválida usa o horário padrão', () => {
  assert.equal(botMod.toTs('2027-02-31', '10:00'), null);
  assert.equal(botMod.toTs('2027-13-01', '10:00'), null);
  assert.ok(botMod.toTs('2028-02-29', '10:00') > 0, '2028 é bissexto');
  assert.equal(botMod.toTs('2027-03-01', '25:99'), botMod.toTs('2027-03-01', '10:00'));
});

test('atualização parcial preserva os demais campos (proteção, categoria e veículo)', () => {
  cat.saveProtection(1, 'bronze', { active: false });
  cat.saveProtection(1, 'bronze', { rate_ppm: 1100 });
  const bronze = db.prepare("SELECT rate_ppm, active FROM protection_plans WHERE company_id = 1 AND code = 'bronze'").get();
  assert.equal(bronze.rate_ppm, 1100);
  assert.equal(bronze.active, 0, 'não reativa a proteção desativada');
  cat.saveCategory(1, van, { daily_cents: 30000 });
  cat.saveCategory(1, van, { name: 'Van 16 lugares' });
  const cv = db.prepare('SELECT name, daily_cents, passengers FROM vehicle_categories WHERE id = ?').get(van);
  assert.equal(cv.name, 'Van 16 lugares');
  assert.equal(cv.daily_cents, 30000, 'renomear não zera a diária');
  assert.equal(cv.passengers, 16);
  cat.saveModel(1, modelVan, { units: 3 });
  const mv = db.prepare('SELECT brand, units FROM vehicle_models WHERE id = ?').get(modelVan);
  assert.equal(mv.brand, 'Renault');
  assert.equal(mv.units, 3);
});

// ---------- conversa com o Lion ----------

test('bot: duas mensagens quase juntas criam um pedido só', async () => {
  const chat = novoChat('5565911110001@s.whatsapp.net');
  await ateCotacao(chat, 10);
  const antes = contaPedidos(chat.id);
  proximo = async () => { await new Promise((resolve) => setTimeout(resolve, 40)); return slots({ confirmou: true }); };
  await Promise.all([lion.handle(chat, msg('pode confirmar tudo')), lion.handle(chat, msg('sim'))]);
  assert.equal(contaPedidos(chat.id) - antes, 1);
});

test('bot: se o preço mudou antes do SIM, mostra a nova cotação e só cria depois de confirmar', async () => {
  const chat = novoChat('5565911110002@s.whatsapp.net');
  await ateCotacao(chat, 12);
  const antes = contaPedidos(chat.id);
  cat.saveKmPrices(1, popular, 0, { 1: 0, 100: 2500, 300: 4000, 1000: 7000 });
  try {
    proximo = slots();
    await lion.handle(chat, msg('sim'));
    assert.match(ultimo(), /atualizados/);
    assert.equal(contaPedidos(chat.id), antes, 'ainda não criou');
    await lion.handle(chat, msg('sim'));
    assert.equal(contaPedidos(chat.id) - antes, 1);
  } finally {
    cat.saveKmPrices(1, popular, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
  }
});

test('bot: categoria sem carro livre no período não é oferecida', async () => {
  const ini = botMod.toTs(ymd(20), '09:00');
  const fim = botMod.toTs(ymd(25), '09:00');
  const ocupa = res.createRequest(1, atendente, input({ model_id: modelPopular, start_at: ini, end_at: fim }));
  res.decide(1, gerente, ocupa.id, 'aprovar', 'Conferido');
  const chat = novoChat('5565911110003@s.whatsapp.net');
  await lion.start(chat, 1);
  proximo = slots({ retirada_data: ymd(20), retirada_hora: '09:00', devolucao_data: ymd(25), devolucao_hora: '09:00' });
  await lion.handle(chat, msg('quero um carro'));
  assert.doesNotMatch(ultimo(), /Fiat Mobi/, 'o Mobi já está reservado nessas datas');
  assert.match(ultimo(), /Renault Master/, 'a van tem vaga livre e continua na lista');
});

test('bot: a IA recebe as mensagens mais recentes da conversa, não as mais antigas', async () => {
  const chat = novoChat('5565911110004@s.whatsapp.net');
  await lion.start(chat, 1);
  const agora = Math.floor(Date.now() / 1000);
  for (let i = 0; i < 70; i++) {
    db.prepare("INSERT INTO messages (id, chat_id, from_me, type, body, ts) VALUES (?, ?, 0, 'text', ?, ?)").run(`hist-${i}-${chat.id}`, chat.id, `mensagem ${i}`, agora + i);
  }
  proximo = slots();
  await lion.handle(chat, msg('mensagem 70'));
  assert.match(capturado, /mensagem 69/);
  assert.doesNotMatch(capturado, /mensagem 0\b/);
  assert.doesNotMatch(capturado, /mensagem 9\b/);
});

// ---------- índices do banco ----------

test('migração 013: uma só cobrança em aberto por pedido (índice único)', () => {
  const idx = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'uq_payments_pendente'").get();
  assert.ok(idx, 'índice uq_payments_pendente existe');
  const cols = db.prepare('PRAGMA table_info(reservation_requests)').all().map((c) => c.name);
  assert.ok(cols.includes('start_at') && cols.includes('end_at'), 'período gravado em colunas');
});

// Último teste do arquivo: altera unidades de modelos já criados acima.
test('migração 014: 100 carros por modelo troca só o padrão 1 da empresa 1', async () => {
  const { aplicarFrota100 } = await import('../src/lion/suggested-prices.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  const popular = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get().id;
  const ins = db.prepare(`INSERT INTO vehicle_models (company_id, category_id, brand, model, year, version, passengers, market_value_cents, daily_cents, units, active, created_at, updated_at)
    VALUES (?, ?, 'Teste', ?, 2025, 'v', 5, 1000, 1000, ?, 1, 0, 0)`);
  const padrao = ins.run(1, popular, 'Padrao', 1).lastInsertRowid;
  const ajustado = ins.run(1, popular, 'Ajustado', 2).lastInsertRowid;
  const outra = ins.run(2, popular, 'Outra', 1).lastInsertRowid;
  aplicarFrota100(db);
  const units = (id) => db.prepare('SELECT units FROM vehicle_models WHERE id = ?').get(id).units;
  assert.equal(units(padrao), 100, 'modelo com 1 unidade passa a 100');
  assert.equal(units(ajustado), 2, 'unidade ajustada à mão fica como está');
  assert.equal(units(outra), 1, 'outra empresa não muda');
});
