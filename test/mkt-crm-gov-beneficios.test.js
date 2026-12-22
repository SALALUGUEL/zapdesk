// Marketing (109): benefício aprovado (cupom ou indicação) lançado direto na fatura por escolha de quem emite;
// origem do lead e cupom no pedido de reserva e na ficha 360º do CRM.
// Confere: só benefício aprovado e do próprio cliente; nunca acima do valor aprovado pela alçada; sem duplicar;
// cancelar a fatura libera o benefício; permissões (403), isolamento entre empresas e o Lion bloqueado.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-mcg-benef-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, fat, mkt, mg, mb, emp, c360, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const emissor = U(2, 'agent', 1, '["faturamento.ver","faturamento.emitir"]');
const gestor = U(3, 'agent', 1, '["marketing.gerenciar","marketing.ver"]');
const aprovador = U(4, 'agent', 1, '["marketing.ver","marketing.desconto.aprovar"]');
const atendente = U(5); // padrão: reservas.ver, crm.ver… sem faturamento nem marketing
const outra = U(6, 'admin', 2);
const semNada = U(7, 'agent', 1, '[]');
const lion = { type: 'lion' };
const t0 = Math.floor(Date.now() / 1000);
const CPF = '52998224725';
const CPF2 = '11144477735';
const item = (unit) => [{ description: 'Diárias', qty: 1, unit }];
const deny = (fn) => assert.throws(fn, (e) => e.status === 403);

function customer(cid, name, doc, phone) {
  return Number(db.prepare("INSERT INTO customers (company_id, type, name, doc, phone, created_at, updated_at) VALUES (?, 'pf', ?, ?, ?, ?, ?)").run(cid, name, doc, phone, t0, t0).lastInsertRowid);
}
let rn = 0;
function reservation(cid, customerId, chatId = null) {
  rn++;
  return Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, origin, customer_name, customer_phone, chat_id, customer_id, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at)
    VALUES (?, ?, 'solicitada', 'atendente', 'Cliente', NULL, ?, ?, '{}', '{}', 'h', 100000, 'user', ?, ?)`).run(cid, `RES-B${rn}`, chatId, customerId, t0, t0).lastInsertRowid);
}
function contract(cid, customerId) {
  rn++;
  const rid = reservation(cid, customerId);
  // 189: contrato DEPOIS da indicação pelo relógio de AGORA. Era t0 + 10 (10 s depois da carga do arquivo): quando a suíte
  // levava mais de 10 s para chegar aqui (servidor lento ou ocupado), o contrato ficava "antes" da indicação, a indicação
  // não virava "convertida" e o teste falhava — sem defeito no código. (Mesmo caso já corrigido na 137 em marketing-crescimento.)
  const quando = Math.floor(Date.now() / 1000) + 10;
  return Number(db.prepare(`INSERT INTO contracts (company_id, number, reservation_id, reservation_version, reservation_hash, customer_id, template_version, status, data_json, html, sha256, total_cents, created_by, created_at, updated_at)
    VALUES (?, ?, ?, 1, 'h', ?, 1, 'aceito', '{}', '<p></p>', 'x', 100000, 1, ?, ?)`).run(cid, `CT-B${rn}`, rid, customerId, quando, quando).lastInsertRowid);
}
let ana; let beto; let rAna;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  fat = await import('../src/faturamento.js');
  mkt = await import('../src/marketing.js');
  mg = await import('../src/marketing-crescimento.js');
  mb = await import('../src/marketing-beneficios.js');
  emp = await import('../src/empresas.js');
  c360 = await import('../src/crm/c360.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [admin, emissor, gestor, aprovador, atendente, outra, semNada]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `u${a.user.id}`, a.user.role, a.user.company_id);
    db.prepare('UPDATE users SET role = ?, company_id = ?, permissions = ? WHERE id = ?').run(a.user.role, a.user.company_id, a.user.permissions, a.user.id);
  }
  emp.defaultEntity(1);
  emp.createEntity(2, outra, { razao: 'Outra Locadora Ltda', cnpj: '11444777000161' });
  ana = customer(1, 'Ana Cupom', CPF, '5565990001111');
  beto = customer(1, 'Beto Indicado', CPF2, '5565990002222');
  db.prepare("INSERT OR IGNORE INTO chats (id, phone, name, status, last_at) VALUES ('5565990001111@s.whatsapp.net', '5565990001111', 'Ana', 'fechada', ?)").run(t0);
  rAna = reservation(1, ana, '5565990001111@s.whatsapp.net');
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = Object.fromEntries([admin, emissor, gestor, aprovador, atendente, outra, semNada].map((a) => [a.user.id, a.user]));
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/marketing', mb.marketingBeneficiosRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const get = (u, url) => fetch(`${base}${url}`, { headers: { 'x-user': String(u) } });

test('109: migração aditiva e nenhuma permissão nova (usa faturamento.emitir, HUMAN_ONLY)', async () => {
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'mkt_benefit_launches'").get());
  const perms = await import('../src/core/permissions.js');
  assert.ok(perms.HUMAN_ONLY.has('faturamento.emitir'));
});

test('cupom aprovado pela alçada vira desconto na fatura (até o valor aprovado), sem duplicar; cancelar libera', () => {
  mkt.createCoupon(1, gestor, { code: 'NATAL', kind: 'valor', value: '50,00', valid_from: '2020-01-01', valid_until: '2099-12-31' });
  const use = mkt.registerUse(1, gestor, { code: 'NATAL', reservation_id: rAna, base: '300,00' });
  // ainda "sugerido": não aparece
  assert.equal(mb.availableBenefits(1, emissor, { doc: CPF }).list.length, 0);
  assert.throws(() => fat.issueInvoice(1, emissor, { customer_doc: CPF, items: item('400,00'), beneficio: `cupom:${use.id}` }), { code: 'BENEFICIO_INDISPONIVEL' });
  mkt.decideUse(1, aprovador, use.id, { status: 'aplicado' });
  const disp = mb.availableBenefits(1, emissor, { doc: CPF });
  assert.equal(disp.customer.id, ana);
  assert.equal(disp.list.length, 1); assert.equal(disp.list[0].ref, `cupom:${use.id}`); assert.equal(disp.list[0].approved_cents, 5000);
  // só pessoas com faturamento.emitir; o Lion nunca
  deny(() => mb.availableBenefits(1, gestor, { doc: CPF }));
  deny(() => mb.availableBenefits(1, lion, { doc: CPF }));
  deny(() => fat.issueInvoice(1, lion, { customer_doc: CPF, items: item('400,00'), beneficio: `cupom:${use.id}` }));
  // outro cliente não usa o benefício da Ana
  assert.throws(() => fat.issueInvoice(1, emissor, { customer_doc: CPF2, items: item('400,00'), beneficio: `cupom:${use.id}` }), { code: 'BENEFICIO_INDISPONIVEL' });
  // benefício maior/igual à fatura: recusado (não zera a fatura)
  assert.throws(() => fat.issueInvoice(1, emissor, { customer_doc: CPF, items: item('50,00'), beneficio: `cupom:${use.id}` }), { code: 'BENEFICIO_MAIOR_QUE_A_FATURA' });
  const before = db.prepare('SELECT COUNT(*) FROM invoices').pluck().get();
  // emite com desconto manual + benefício
  const x = fat.issueInvoice(1, emissor, { customer_doc: CPF, items: item('400,00'), discount: '10,00', beneficio: `cupom:${use.id}` });
  assert.equal(x.subtotal_cents, 40000); assert.equal(x.discount_cents, 6000); assert.equal(x.total_cents, 34000);
  assert.match(x.internal_notes, /Benefício lançado: Cupom/);
  assert.equal(db.prepare('SELECT amount_cents FROM fin_entries WHERE id = ?').pluck().get(x.fin_entry_id), 34000, 'a cobrança nasce com o desconto');
  assert.equal(db.prepare('SELECT COUNT(*) FROM invoices').pluck().get(), before + 1, 'as recusas não gastaram número de fatura');
  const l = mb.benefitLaunches(1, emissor, { invoice_id: x.id });
  assert.equal(l.length, 1); assert.equal(l[0].status, 'lancado'); assert.equal(l[0].discount_cents, 5000);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'marketing.beneficio_lancado_fatura'").get());
  // não duplica
  assert.equal(mb.availableBenefits(1, emissor, { doc: CPF }).list.length, 0);
  assert.throws(() => fat.issueInvoice(1, emissor, { customer_doc: CPF, items: item('400,00'), beneficio: `cupom:${use.id}` }), { code: 'BENEFICIO_JA_LANCADO' });
  // cancelou a fatura: volta a ficar disponível
  fat.cancelInvoice(1, emissor, x.id, 'emitida com valor errado');
  assert.equal(mb.benefitLaunches(1, emissor, { invoice_id: x.id })[0].status, 'liberado');
  assert.equal(mb.availableBenefits(1, emissor, { doc: CPF }).list.length, 1);
  const y = fat.issueInvoice(1, emissor, { customer_doc: CPF, items: item('300,00'), beneficio: `cupom:${use.id}` });
  assert.equal(y.total_cents, 25000);
});

test('uso de cupom sem valor aprovado (sem valor base) não pode ser lançado', () => {
  mkt.createCoupon(1, gestor, { code: 'SEMBASE', kind: 'pct', value: '10', valid_from: '2020-01-01', valid_until: '2099-12-31' });
  const use = mkt.registerUse(1, gestor, { code: 'SEMBASE', customer_id: ana });
  mkt.decideUse(1, admin, use.id, { status: 'aplicado' });
  const b = mb.availableBenefits(1, emissor, { doc: CPF }).list.find((x) => x.ref === `cupom:${use.id}`);
  assert.equal(b.disponivel, false);
  assert.throws(() => fat.issueInvoice(1, emissor, { customer_doc: CPF, items: item('400,00'), beneficio: `cupom:${use.id}` }), { code: 'BENEFICIO_SEM_VALOR' });
});

test('indicação: benefício aprovado do INDICADOR em R$ e em %; vira "concedido" com a fatura; cancelar volta a "aprovado"', () => {
  mg.saveProgram(1, gestor, { active: 1, benefit_kind: 'valor', benefit_value: '40,00', conditions: 'vale na próxima locação' });
  const ref = mg.createReferral(1, gestor, { referrer_customer_id: ana, referred_customer_id: beto });
  contract(1, beto);
  mg.syncReferrals(1);
  assert.equal(mb.availableBenefits(1, emissor, { doc: CPF }).list.filter((x) => x.kind === 'indicacao').length, 0, 'convertida mas não aprovada');
  mg.approveBenefit(1, aprovador, ref.id, {});
  const b = mb.availableBenefits(1, emissor, { doc: CPF }).list.find((x) => x.ref === `indicacao:${ref.id}`);
  assert.equal(b.approved_cents, 4000);
  assert.equal(mb.availableBenefits(1, emissor, { doc: CPF2 }).list.length, 0, 'o indicado não recebe o benefício do indicador');
  const x = fat.issueInvoice(1, emissor, { customer_doc: CPF, items: item('200,00'), beneficio: `indicacao:${ref.id}` });
  assert.equal(x.total_cents, 16000);
  let r = db.prepare('SELECT * FROM mkt_referrals WHERE id = ?').get(ref.id);
  assert.equal(r.status, 'beneficio_concedido'); assert.match(r.note, /fatura nº/); assert.equal(r.granted_by, emissor.user.id);
  fat.cancelInvoice(1, emissor, x.id, 'cliente pediu outra data');
  r = db.prepare('SELECT * FROM mkt_referrals WHERE id = ?').get(ref.id);
  assert.equal(r.status, 'beneficio_aprovado'); assert.equal(r.granted_by, null);
  // percentual: sobre o subtotal
  const carla = customer(1, 'Carla Indicada', '39053344705', '5565990003333');
  mg.saveProgram(1, gestor, { active: 1, benefit_kind: 'pct', benefit_value: '10' });
  const ref2 = mg.createReferral(1, gestor, { referrer_customer_id: ana, referred_customer_id: carla });
  contract(1, carla);
  mg.syncReferrals(1);
  mg.approveBenefit(1, aprovador, ref2.id, {});
  const z = fat.issueInvoice(1, emissor, { customer_doc: CPF, items: item('500,00'), beneficio: `indicacao:${ref2.id}` });
  assert.equal(z.discount_cents, 5000); assert.equal(z.total_cents, 45000);
});

test('isolamento: a outra empresa não vê nem usa os benefícios desta', () => {
  assert.equal(mb.availableBenefits(2, outra, { doc: CPF }).customer, null);
  const any = db.prepare("SELECT ref_id FROM mkt_benefit_launches WHERE kind = 'cupom' LIMIT 1").pluck().get();
  assert.throws(() => fat.issueInvoice(2, outra, { customer_doc: CPF, customer_name: 'X', items: item('400,00'), beneficio: `cupom:${any}` }), (e) => /BENEFICIO/.test(e.code));
  assert.equal(mb.benefitLaunches(2, outra, {}).length, 0);
  assert.throws(() => fat.issueInvoice(1, emissor, { customer_doc: CPF, items: item('400,00'), beneficio: 'qualquer:1' }), { code: 'BENEFICIO_INVALIDO' });
});

test('origem e cupom no pedido de reserva (rota) e na ficha 360º do CRM', async () => {
  // o pedido em que o cupom foi registrado ganhou a origem do cupom (098)
  const d = mb.reservationMarketing(1, atendente, rAna);
  assert.equal(d.origem.herdada_de, 'pedido'); assert.equal(d.origem.coupon_code, 'NATAL');
  assert.ok(d.cupons.some((c) => c.coupon_code === 'NATAL'));
  // pedido sem origem própria herda a da conversa
  const r2 = reservation(1, ana, '5565990001111@s.whatsapp.net');
  mkt.setOrigin(1, gestor, { subject_type: 'conversa', subject_id: '5565990001111@s.whatsapp.net', channel: 'instagram' });
  const d2 = mb.reservationMarketing(1, gestor, r2);
  assert.equal(d2.origem.channel, 'instagram'); assert.equal(d2.origem.herdada_de, 'conversa');
  assert.deepEqual(d2.cupons, []);
  // permissões e isolamento pela rota
  assert.equal((await get(atendente.user.id, `/api/marketing/pedidos/${rAna}/marketing`)).status, 200);
  // (todo funcionário tem reservas.ver por padrão; quem não pode é o Lion e a outra empresa)
  assert.equal((await get(outra.user.id, `/api/marketing/pedidos/${rAna}/marketing`)).status, 404);
  assert.equal((await get(semNada.user.id, `/api/marketing/beneficios/disponiveis?doc=${CPF}`)).status, 403);
  assert.equal((await get(emissor.user.id, `/api/marketing/beneficios/disponiveis?doc=${CPF}`)).status, 200);
  deny(() => mb.reservationMarketing(1, lion, rAna));
  // ficha 360º: origem com utm e os cupons do cliente (inclusive o do pedido)
  const ficha = c360.customer360(1, admin, ana);
  assert.ok(ficha.origem);
  assert.ok(Array.isArray(ficha.cupons));
  assert.ok(ficha.cupons.some((c) => c.coupon_code === 'NATAL'), 'cupom registrado no pedido aparece');
  assert.ok(ficha.cupons.some((c) => c.coupon_code === 'SEMBASE'), 'cupom registrado no cliente aparece');
  // sem permissão de Marketing, a ficha não mostra origem nem cupons
  const semMkt = c360.customer360(1, atendente, ana);
  assert.equal(semMkt.origem, undefined); assert.equal(semMkt.cupons, undefined);
});
