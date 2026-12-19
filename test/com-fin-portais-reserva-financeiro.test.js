// Pagamento online de reserva lançado como recebido no Financeiro (119, src/fin-reserva-online.js).
// Gateway "demo" (sem rede, assinatura HMAC) e o evento do Asaas entregue direto a confirmarPeloGateway (o que o
// webhook de src/pagamentos faz depois de conferir o token). Confere: um lançamento só por pagamento (mesmo com
// eventos repetidos ou dois eventos de pagamento), estorno revertendo, pago a conciliar anotado, isolamento entre
// empresas, falha no lançamento não desfaz a confirmação, e a migração 119 lança os antigos. Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-cfp-resfin-'));
process.env.PAYMENTS_DEMO = '1';
process.env.PAYMENT_WEBHOOK_SECRET_DEMO = 'segredo-de-teste-do-demo-119';
delete process.env.DOCS_ENCRYPTION_KEY;

let db, res, pay, cat, ten, rf, fin;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const agent = U(2);
const gerente = U(3, 'agent', 1, '["reservas.aprovar","pagamentos.liberar"]');
const day = 86400;
const CPF = '52998224725';
let modelId; let seq = 0;

const hook = (body) => {
  const raw = Buffer.from(JSON.stringify(body));
  const sig = crypto.createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET_DEMO).update(raw).digest('hex');
  return pay.handleWebhook('demo', raw, { 'x-signature': sig }, body);
};
const entriesOf = (pid, cid = 1) => db.prepare("SELECT * FROM fin_entries WHERE company_id = ? AND source = 'reserva_online' AND source_ref = ?").all(cid, `pagamento:${pid}`);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  res = await import('../src/lion/reservations.js');
  pay = await import('../src/lion/payments.js');
  cat = await import('../src/lion/catalog.js');
  ten = await import('../src/core/tenancy.js');
  rf = await import('../src/fin-reserva-online.js');
  fin = await import('../src/financeiro.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [agent, gerente]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `u${a.user.id}`, a.user.role, a.user.company_id);
    db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(a.user.permissions, a.user.id);
  }
  ten.setCompanySetting(1, 'payment_provider', 'demo');
  const popular = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get().id;
  modelId = cat.saveModel(1, null, { category_id: popular, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 50 });
  cat.saveKmPrices(1, popular, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
});

async function aguardando() {
  const t = Math.floor(Date.now() / 1000) + 3 * day + (seq++) * 7 * day;
  const r = res.createRequest(1, agent, { customer_name: 'Cliente Online', customer_doc: CPF, customer_phone: '65999990000', model_id: modelId, start_at: t, end_at: t + 3 * day, km_package: '300', protection: 'prata' });
  res.decide(1, gerente, r.id, 'aprovar', 'conferido');
  const p = await pay.createCheckout(1, gerente, r.id);
  return { r, p };
}

test('gateway confirma: UM lançamento a receber já pago no Financeiro (fora do site), idempotente', async () => {
  const { r, p } = await aguardando();
  assert.equal(entriesOf(p.id).length, 0, 'antes do pagamento nada é lançado');
  const w = hook({ event_id: `pago-${p.id}`, ref: p.provider_ref, status: 'paid', amount_cents: p.amount_cents });
  assert.equal(w.body.result, 'confirmado');
  const [e] = entriesOf(p.id);
  assert.ok(e, 'lançou');
  assert.equal(e.audience, 'cliente');
  assert.equal(e.status, 'pago');
  assert.equal(e.amount_cents, p.amount_cents);
  assert.equal(e.paid_cents, p.amount_cents);
  assert.equal(e.doc, CPF);
  assert.equal(e.ref, r.code);
  assert.equal(e.visible, 0, 'a Minha conta já mostra a reserva paga');
  assert.match(e.paid_at, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(e.description, new RegExp(r.code));
  // aparece na lista de pagos do Financeiro e conta no "recebido no mês"
  assert.ok(fin.listEntries(1, { status: 'pago' }).some((x) => x.id === e.id));
  assert.ok(fin.summary(1).recebido_mes_cents >= p.amount_cents);
  // mesmo evento de novo e outro evento de pagamento: nada novo
  assert.equal(hook({ event_id: `pago-${p.id}`, ref: p.provider_ref, status: 'paid', amount_cents: p.amount_cents }).body.duplicate, true);
  hook({ event_id: `pago2-${p.id}`, ref: p.provider_ref, status: 'paid', amount_cents: p.amount_cents });
  assert.equal(entriesOf(p.id).length, 1);
  assert.ok(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'financeiro.reserva_online_recebida' AND entity_id = ?").pluck().get(String(e.id)) >= 1);
});

test('estorno no gateway reverte o lançamento (cancelado, anotado) uma vez só', async () => {
  const { p } = await aguardando();
  hook({ event_id: `pago-${p.id}`, ref: p.provider_ref, status: 'paid', amount_cents: p.amount_cents });
  assert.equal(hook({ event_id: `estorno-${p.id}`, ref: p.provider_ref, status: 'refunded', amount_cents: p.amount_cents }).body.result, 'reembolsado');
  const [e] = entriesOf(p.id);
  assert.equal(e.status, 'cancelado');
  assert.match(e.notes, /Estornado no gateway/);
  hook({ event_id: `estorno2-${p.id}`, ref: p.provider_ref, status: 'refunded', amount_cents: p.amount_cents });
  assert.equal((entriesOf(p.id)[0].notes.match(/Estornado no gateway/g) || []).length, 1);
});

test('estorno depois de a equipe mexer no lançamento: não desfaz, só anota', async () => {
  const { p } = await aguardando();
  hook({ event_id: `pago-${p.id}`, ref: p.provider_ref, status: 'paid', amount_cents: p.amount_cents });
  const [e0] = entriesOf(p.id);
  db.prepare("UPDATE fin_entries SET status = 'aberto' WHERE id = ?").run(e0.id);
  hook({ event_id: `estorno-${p.id}`, ref: p.provider_ref, status: 'refunded', amount_cents: p.amount_cents });
  const [e] = entriesOf(p.id);
  assert.equal(e.status, 'aberto');
  assert.match(e.notes, /situação mantida/);
});

test('dinheiro que chega sem pedido ativo: lançado como recebido e anotado "a conciliar"', async () => {
  const { r, p } = await aguardando();
  res.cancelRequest(1, agent, r.id, 'cliente desistiu antes de pagar');
  const w = hook({ event_id: `pago-${p.id}`, ref: p.provider_ref, status: 'paid', amount_cents: p.amount_cents });
  assert.equal(w.body.result, 'pago_a_conciliar');
  const [e] = entriesOf(p.id);
  assert.equal(e.status, 'pago');
  assert.match(e.notes, /A CONCILIAR/);
});

test('falha, valor divergente e cobrança cancelada não lançam nada', async () => {
  const a = await aguardando();
  assert.equal(hook({ event_id: `div-${a.p.id}`, ref: a.p.provider_ref, status: 'paid', amount_cents: a.p.amount_cents - 100 }).body.result, 'valor_divergente');
  assert.equal(entriesOf(a.p.id).length, 0);
  const b = await aguardando();
  assert.equal(hook({ event_id: `f-${b.p.id}`, ref: b.p.provider_ref, status: 'failed', amount_cents: b.p.amount_cents }).body.result, 'falhou');
  assert.equal(entriesOf(b.p.id).length, 0);
});

test('Asaas (evento normalizado pelo webhook de src/pagamentos): forma e data do gateway, só na empresa certa', async () => {
  const { r, p } = await aguardando();
  db.prepare("UPDATE payments SET provider = 'asaas', provider_ref = ? WHERE id = ?").run(`pay_119_${p.id}`, p.id);
  // a empresa 2 não acha a cobrança da 1
  assert.equal(pay.confirmarPeloGateway(2, 'asaas', { eventoId: 'evt-x', acao: 'paga', ref: `pay_119_${p.id}`, valorCents: p.amount_cents }), null);
  assert.equal(entriesOf(p.id, 2).length, 0);
  const out = pay.confirmarPeloGateway(1, 'asaas', { eventoId: 'evt-119', acao: 'paga', ref: `pay_119_${p.id}`, valorCents: p.amount_cents, forma: 'pix', pagoEm: '2026-12-18' });
  assert.equal(out, 'reserva_confirmado');
  const [e] = entriesOf(p.id);
  assert.equal(e.method, 'pix');
  assert.equal(e.paid_at, '2026-12-18');
  assert.match(e.notes, /Asaas/);
  assert.equal(res.getRequest(1, r.id).status, 'confirmada');
});

test('erro no lançamento NÃO desfaz a confirmação da reserva (fica registrado na auditoria)', async () => {
  const { r, p } = await aguardando();
  // força conflito: tabela fin_entries indisponível só para este insert (gatilho que recusa)
  db.exec("CREATE TEMP TRIGGER t119_recusa BEFORE INSERT ON fin_entries WHEN NEW.source = 'reserva_online' BEGIN SELECT RAISE(ABORT, 'falha simulada'); END");
  try {
    const w = hook({ event_id: `pago-${p.id}`, ref: p.provider_ref, status: 'paid', amount_cents: p.amount_cents });
    assert.equal(w.body.result, 'confirmado');
  } finally { db.exec('DROP TRIGGER IF EXISTS t119_recusa'); }
  assert.equal(res.getRequest(1, r.id).status, 'confirmada');
  assert.equal(entriesOf(p.id).length, 0);
  assert.equal(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'financeiro.reserva_online_falhou' AND entity_id = ?").pluck().get(String(p.id)), 1);
});

test('migração 119: pagamentos confirmados antes entram uma vez (estornados não)', async () => {
  const a = await aguardando();
  const b = await aguardando();
  // simula pagamentos antigos (antes do gancho existir)
  db.prepare("UPDATE payments SET status = 'pago', paid_at = ? WHERE id = ?").run(Math.floor(Date.now() / 1000), a.p.id);
  db.prepare("UPDATE payments SET status = 'reembolsado' WHERE id = ?").run(b.p.id);
  db.prepare("DELETE FROM schema_migrations WHERE id = '119_fin_reserva_online'").run();
  const { runMigrations } = await import('../src/core/migrate.js');
  runMigrations();
  assert.equal(entriesOf(a.p.id).length, 1);
  assert.equal(entriesOf(b.p.id).length, 0);
  db.prepare("DELETE FROM schema_migrations WHERE id = '119_fin_reserva_online'").run();
  runMigrations();
  assert.equal(entriesOf(a.p.id).length, 1, 'rodar de novo não duplica');
  assert.equal(typeof rf.lancarRecebido, 'function');
});
