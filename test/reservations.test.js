// Testes do fluxo de reserva, aprovação humana, checkout e webhook. Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-test-'));
process.env.PAYMENTS_DEMO = '1';
process.env.PAYMENT_WEBHOOK_SECRET_DEMO = 'segredo-de-teste';

let db, cat, res, pay, ten;
const admin = { type: 'user', user: { id: 1, name: 'Admin', role: 'admin', company_id: 1 } };
const agent = { type: 'user', user: { id: 2, name: 'Atendente', role: 'agent', company_id: 1, permissions: '[]' } };
const approver = { type: 'user', user: { id: 3, name: 'Gerente', role: 'agent', company_id: 1, permissions: '["reservas.aprovar","pagamentos.liberar"]' } };
const lion = { type: 'lion' };
let modelId;
const day = 86400;
const T0 = Math.floor(Date.UTC(2027, 0, 10, 12) / 1000);
const input = (extra = {}) => ({ customer_name: 'Maria Cliente', customer_phone: '65999990000', model_id: modelId, start_at: T0, end_at: T0 + 5 * day, km_package: '300', protection: 'prata', ...extra });

const sign = (body) => crypto.createHmac('sha256', 'segredo-de-teste').update(body).digest('hex');
function webhook(obj, { badSig = false } = {}) {
  const raw = Buffer.from(JSON.stringify(obj));
  return pay.handleWebhook('demo', raw, { 'x-signature': badSig ? 'x'.repeat(64) : sign(raw) }, obj);
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  cat = await import('../src/lion/catalog.js');
  res = await import('../src/lion/reservations.js');
  pay = await import('../src/lion/payments.js');
  ten = await import('../src/core/tenancy.js');
  const popular = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get().id;
  // 50 carros: estes testes cuidam de aprovação e pagamento; as vagas da categoria têm testes próprios (lion-correcoes)
  modelId = cat.saveModel(1, null, { category_id: popular, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 50 });
  cat.saveKmPrices(1, popular, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
  ten.setCompanySetting(1, 'payment_provider', 'demo');
  // 183: este arquivo confere preços exatos de tabela; a tarifa por calendário (padrão do dono, ligada por padrão) fica DESLIGADA aqui
  for (const c of db.prepare('SELECT id FROM companies').all()) db.prepare('INSERT INTO tarifa_calendario (company_id, ativo, updated_at) VALUES (?, 0, 0) ON CONFLICT(company_id) DO UPDATE SET ativo = 0').run(c.id);
});

test('cotação no servidor usa SOMENTE o cadastro (ignora preço vindo do navegador)', () => {
  const q = res.quote(1, agent, { ...input(), daily_cents: 1, totalCents: 1 });
  assert.equal(q.days, 5);
  assert.equal(q.rental.cents, 5 * 15000);
  assert.equal(q.km.franchiseKm, 1500);
  assert.equal(q.discount.pct, 8);
  assert.equal(q.protection.cents, Math.round(7000000 * 0.00115 * 5));
});

test('9. aprovação humana obrigatória: Lion cria pedido mas não aprova; atendente sem permissão não aprova', () => {
  const r = res.createRequest(1, lion, input());
  assert.equal(r.status, 'solicitada');
  assert.equal(r.origin, 'lion');
  assert.throws(() => res.decide(1, lion, r.id, 'aprovar', 'ok pelo robô'), { code: 'SEM_PERMISSAO' });
  assert.throws(() => res.decide(1, agent, r.id, 'aprovar', 'tentando aprovar'), { code: 'SEM_PERMISSAO' });
  assert.throws(() => res.decide(1, approver, r.id, 'aprovar', ''), { code: 'JUSTIFICATIVA_OBRIGATORIA' });
  const ok = res.decide(1, approver, r.id, 'aprovar', 'Documentos conferidos');
  assert.equal(ok.status, 'aprovada');
  assert.equal(ok.approved_version, 1);
  assert.equal(ok.approved_by, 3);
  const ev = db.prepare("SELECT * FROM reservation_events WHERE request_id = ? AND action = 'decisao_aprovar'").get(r.id);
  assert.equal(ev.actor_id, '3');
  assert.equal(ev.justification, 'Documentos conferidos');
  assert.equal(ev.version, 1);
  // decisão não pode ser repetida em pedido já aprovado
  assert.throws(() => res.decide(1, approver, r.id, 'rejeitar', 'mudei de ideia'), { code: 'STATUS_INVALIDO' });
});

test('decisões: rejeitar, pedir documentos, pedir correção, devolver para revisão', () => {
  const r = res.createRequest(1, agent, input());
  assert.equal(res.decide(1, approver, r.id, 'pedir_documentos', 'Falta CNH').status, 'docs_pendentes');
  assert.equal(res.decide(1, approver, r.id, 'pedir_correcao', 'Período errado').status, 'correcao');
  assert.equal(res.decide(1, approver, r.id, 'devolver_revisao', 'Revisar').status, 'em_analise');
  assert.equal(res.decide(1, approver, r.id, 'rejeitar', 'Sem disponibilidade').status, 'rejeitada');
  assert.throws(() => res.decide(1, approver, r.id, 'aprovar', 'tarde demais'), { code: 'STATUS_INVALIDO' });
});

test('10. checkout bloqueado antes da aprovação e depois de alteração da proposta', async () => {
  const r = res.createRequest(1, agent, input());
  await assert.rejects(() => pay.createCheckout(1, approver, r.id), { code: 'CHECKOUT_BLOQUEADO' });
  res.decide(1, approver, r.id, 'aprovar', 'Aprovado');
  // atendente sem permissão de liberar pagamento
  await assert.rejects(() => pay.createCheckout(1, agent, r.id), { code: 'SEM_PERMISSAO' });
  // Lion não pode alterar proposta aprovada
  assert.throws(() => res.updateProposal(1, lion, r.id, { km_package: '1000' }), { code: 'SEM_PERMISSAO' });
  // humano altera → nova versão, aprovação cai
  const changed = res.updateProposal(1, agent, r.id, { km_package: '1000' });
  assert.equal(changed.version, 2);
  assert.equal(changed.status, 'solicitada');
  assert.equal(changed.approved_version, null);
  await assert.rejects(() => pay.createCheckout(1, approver, r.id), { code: 'CHECKOUT_BLOQUEADO' });
  // aprovação expirada também bloqueia
  res.decide(1, approver, r.id, 'aprovar', 'nova versão ok');
  db.prepare('UPDATE reservation_requests SET approval_expires_at = 1 WHERE id = ?').run(r.id);
  await assert.rejects(() => pay.createCheckout(1, approver, r.id), { code: 'APROVACAO_EXPIRADA' });
});

test('checkout desativado quando não há gateway configurado', async () => {
  ten.setCompanySetting(1, 'payment_provider', 'desativado');
  const r = res.createRequest(1, agent, input());
  res.decide(1, approver, r.id, 'aprovar', 'Aprovado');
  await assert.rejects(() => pay.createCheckout(1, approver, r.id), { code: 'SEM_GATEWAY' });
  ten.setCompanySetting(1, 'payment_provider', 'demo');
});

test('11. pagamento confirmado SOMENTE por webhook assinado, idempotente e com valor certo', async () => {
  const r = res.createRequest(1, agent, input());
  res.decide(1, approver, r.id, 'aprovar', 'Aprovado');
  const p = await pay.createCheckout(1, approver, r.id);
  assert.equal(p.amount_cents, r.total_cents);
  assert.equal(res.getRequest(1, r.id).status, 'aguardando_pagamento');
  // assinatura inválida
  assert.equal(webhook({ event_id: 'e0', ref: p.provider_ref, status: 'paid', amount_cents: p.amount_cents }, { badSig: true }).status, 401);
  // valor divergente não confirma
  const w1 = webhook({ event_id: 'e1', ref: p.provider_ref, status: 'paid', amount_cents: p.amount_cents - 1 });
  assert.equal(w1.body.result, 'valor_divergente');
  assert.equal(res.getRequest(1, r.id).status, 'aguardando_pagamento');
  // evento correto confirma
  const w2 = webhook({ event_id: 'e2', ref: p.provider_ref, status: 'paid', amount_cents: p.amount_cents });
  assert.equal(w2.body.result, 'confirmado');
  assert.equal(res.getRequest(1, r.id).status, 'confirmada');
  // o mesmo evento de novo não reprocessa
  const w3 = webhook({ event_id: 'e2', ref: p.provider_ref, status: 'paid', amount_cents: p.amount_cents });
  assert.equal(w3.body.duplicate, true);
  // referência desconhecida
  assert.equal(webhook({ event_id: 'e9', ref: 'demo_naoexiste', status: 'paid', amount_cents: 100 }).body.result, 'pagamento_desconhecido');
});

test('cobrança antiga não confirma se a proposta mudou: o dinheiro vai para conciliação', async () => {
  const r = res.createRequest(1, agent, input());
  res.decide(1, approver, r.id, 'aprovar', 'Aprovado');
  const p = await pay.createCheckout(1, approver, r.id);
  res.updateProposal(1, agent, r.id, { protection: 'ouro' });
  const w = webhook({ event_id: 'e-old', ref: p.provider_ref, status: 'paid', amount_cents: p.amount_cents });
  assert.equal(w.body.result, 'pago_a_conciliar');
  assert.equal(db.prepare('SELECT status FROM payments WHERE id = ?').get(p.id).status, 'pago_a_conciliar');
  assert.notEqual(res.getRequest(1, r.id).status, 'confirmada');
});

test('12. isolamento entre empresas', () => {
  db.prepare("INSERT INTO companies (id, name, slug, created_at) VALUES (2, 'Outra Locadora', 'outra', 0)").run();
  cat.seedCompany(2);
  const other = { type: 'user', user: { id: 99, name: 'Admin 2', role: 'admin', company_id: 2 } };
  const r1 = res.createRequest(1, agent, input());
  // empresa 2 não enxerga nem decide pedido da empresa 1
  assert.throws(() => res.getRequest(2, r1.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => res.decide(2, other, r1.id, 'aprovar', 'invasão'), { code: 'NAO_ENCONTRADO' });
  assert.equal(res.listRequests(2).length, 0);
  // nem cota com veículo da empresa 1
  assert.throws(() => res.quote(2, other, input()), { code: 'VEICULO_NAO_ENCONTRADO' });
  // catálogo separado
  assert.equal(cat.getCatalog(2).models.length, 0);
  assert.ok(cat.getCatalog(1).models.length > 0);
  assert.throws(() => cat.saveKmPrices(2, db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 LIMIT 1").get().id, 0, { 100: 1 }), { code: 'CATEGORIA_INVALIDA' });
});

test('proteção: taxa fora da faixa comercial é recusada', () => {
  assert.throws(() => cat.saveProtection(1, 'bronze', { rate_ppm: 500 }), { code: 'TAXA_FORA_DA_FAIXA' });
  assert.throws(() => cat.saveProtection(1, 'ouro', { rate_ppm: 2000 }), { code: 'TAXA_FORA_DA_FAIXA' });
  cat.saveProtection(1, 'prata', { rate_ppm: 1200 });
  assert.equal(db.prepare("SELECT rate_ppm FROM protection_plans WHERE company_id = 1 AND code = 'prata'").get().rate_ppm, 1200);
});
