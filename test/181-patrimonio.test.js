// Frente 181 — segunda parte da revisão de defeitos (Patrimônio 170 e taxas 169). Dados FICTÍCIOS.
//  1. P-180e: sinistro com dois caminhos de cobrança do cliente (aba Faturamento da 170, em rascunho × "Cobrar o cliente"
//     com lançamento, fluxo antigo): um bloqueia o outro com 409 (sem conta a receber em dobro).
//  2. Alienação: funcionário restrito às suas unidades não lê anexo nem altera contrato com carro de outra unidade (404).
//  3. Alienação: contrato com balão/veículo inválido não fica gravado pela metade (reenviar não cria contrato em dobro).
//  4. Taxas do veículo: taxa com um valor inválido não fica gravada pela metade (reenviar não duplica os valores).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-181-pat-'));
let db, B, AL, SN, SIN, F, CAD, unA, unB;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const restrito = U(6, 'agent', 1, '["frota.ver","frota.editar","frota.alienacao"]');
const CNPJ = '11222333000181';
const CPF = '52998224725';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
let seq = 0;
const carro = (extra = {}) => { seq += 1; return F.createVehicle(1, admin, { plate: `PTC${seq % 10}C${String(seq).padStart(2, '0')}`, brand: 'Fiat', model: 'Argo', km: 10000, ...extra }); };

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  B = await import('../src/frota/p170-base.js');
  AL = await import('../src/frota/alienacao.js');
  SN = await import('../src/frota/sinistros-170.js');
  SIN = await import('../src/frota/sinistros.js');
  F = await import('../src/frota/store.js');
  CAD = await import('../src/frota/cadastro-locavia.js');
  for (const id of [1, 6]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', 1)").run(id, `U${id}`, `u181p${id}`);
  const t = Math.floor(Date.now() / 1000);
  unA = Number(db.prepare("INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, 'Cuiabá 181', 'C181', 1, ?, ?)").run(t, t).lastInsertRowid);
  unB = Number(db.prepare("INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, 'Várzea 181', 'V181', 1, ?, ?)").run(t, t).lastInsertRowid);
  db.prepare('INSERT OR IGNORE INTO user_units (user_id, unit_id) VALUES (6, ?)').run(unA);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (6, 1, 1, 0)').run();
});

const sinistro = () => SIN.createClaim(1, admin, { vehicle_id: carro().id, kind: 'colisao', occurred_date: today(), description: 'Batida leve', customer_name: 'Cliente Teste', driver_doc: CPF });
const fatura = (c, target = 'cliente') => SN.addBilling(1, admin, c.id, { target, name: 'Cliente Teste', doc: CPF, value: '1000', due_date: today(), confirm_cents: 100000 });
const recebiveis = (c) => db.prepare("SELECT COUNT(*) FROM fin_entries WHERE company_id = 1 AND audience = 'cliente' AND status <> 'cancelado' AND (source_ref = ? OR id IN (SELECT fin_entry_id FROM p170_fin_drafts WHERE origin = 'sinistro' AND origin_id = ?))").pluck().get(`sin:${c.id}`, c.id);

test('181 (P-180e): faturamento do cliente em rascunho (170) bloqueia o lançamento do fluxo antigo, e libera ao cancelar', () => {
  const c = sinistro();
  const d = fatura(c);
  const bid = db.prepare('SELECT id FROM p170_claim_billings WHERE claim_id = ?').pluck().get(c.id);
  assert.ok(d && bid);
  assert.throws(() => SIN.chargeCustomer(1, admin, c.id, { amount: '1000', lancamento: 1, due_date: today() }), (e) => e.code === 'JA_GERADO' && e.status === 409 && /Faturamento do sinistro/.test(e.message));
  // registrar a decisão SEM o lançamento continua valendo (não cria conta)
  SIN.chargeCustomer(1, admin, c.id, { amount: '1000' });
  assert.equal(recebiveis(c), 0);
  // rascunho aprovado: continua bloqueado; só existe UMA conta a receber
  B.approveDrafts(1, admin, [db.prepare('SELECT draft_id FROM p170_claim_billings WHERE id = ?').pluck().get(bid)]);
  assert.throws(() => SIN.chargeCustomer(1, admin, c.id, { amount: '1000', lancamento: 1, due_date: today() }), (e) => e.code === 'JA_GERADO');
  assert.equal(recebiveis(c), 1);
  // outro sinistro: cancelado o faturamento em rascunho, o fluxo antigo volta a poder lançar
  const c2 = sinistro();
  fatura(c2);
  const b2 = db.prepare('SELECT id FROM p170_claim_billings WHERE claim_id = ?').pluck().get(c2.id);
  SN.cancelBilling(1, admin, c2.id, b2, { reason: 'vai cobrar pelo outro botão' });
  const out = SIN.chargeCustomer(1, admin, c2.id, { amount: '1000', lancamento: 1, due_date: today() });
  assert.ok(out.charge_fin_entry);
  assert.equal(recebiveis(c2), 1);
});

test('181 (P-180e): lançamento do fluxo antigo bloqueia o faturamento do cliente na 170; terceiro continua podendo', () => {
  const c = sinistro();
  SIN.chargeCustomer(1, admin, c.id, { amount: '1000', lancamento: 1, due_date: today() });
  assert.throws(() => fatura(c, 'cliente'), (e) => e.code === 'JA_LANCADA' && e.status === 409 && /Cobrar o cliente/.test(e.message));
  assert.equal(db.prepare("SELECT COUNT(*) FROM p170_fin_drafts WHERE origin = 'sinistro' AND origin_id = ?").pluck().get(c.id), 0);
  assert.equal(recebiveis(c), 1);
  // cobrar um TERCEIRO não é a mesma cobrança: segue permitido
  fatura(c, 'terceiro');
  assert.equal(db.prepare("SELECT COUNT(*) FROM p170_fin_drafts WHERE origin = 'sinistro' AND origin_id = ? AND status = 'rascunho'").pluck().get(c.id), 1);
  // faturamento do terceiro não trava o fluxo antigo do cliente em outro sinistro
  const c2 = sinistro();
  fatura(c2, 'terceiro');
  SIN.chargeCustomer(1, admin, c2.id, { amount: '500', lancamento: 1, due_date: today() });
});

test('181 (P-180e): lançamento antigo cancelado no Financeiro libera o faturamento do cliente na 170', async () => {
  const fin = await import('../src/financeiro.js');
  const c = sinistro();
  const out = SIN.chargeCustomer(1, admin, c.id, { amount: '1000', lancamento: 1, due_date: today() });
  fin.updateEntry(1, admin, out.charge_fin_entry.id, { status: 'cancelado' });
  fatura(c, 'cliente');
  assert.equal(db.prepare("SELECT COUNT(*) FROM p170_fin_drafts WHERE origin = 'sinistro' AND origin_id = ? AND status = 'rascunho'").pluck().get(c.id), 1);
});

test('181: alienação — restrito às suas unidades não lê anexo nem altera contrato com carro de outra unidade', () => {
  const tp = AL.saveType(1, admin, null, { name: 'CDC 181', nature_principal: 'Financiamento', nature_interest: 'Juros' });
  const vB = carro({ unit_id: unB });
  const vA = carro({ unit_id: unA });
  assert.equal(db.prepare('SELECT unit_id FROM fleet_vehicles WHERE id = ?').pluck().get(vB.id), unB);
  const c = AL.createContract(1, admin, { type_id: tp.id, number: 'CT-181-B', amortization: 'price', supplier_doc: CNPJ, supplier_name: 'Banco Teste', n_installments: 12, first_due: '2027-01-10', rate: '1,5', payment_method: 'boleto', vehicles: [{ vehicle_id: vB.id, value: '60000' }] });
  const file = AL.addFile(1, admin, c.id, { buffer: PDF, originalname: 'contrato.pdf' });
  const nf = (e) => e.code === 'NAO_ENCONTRADO' && e.status === 404;
  assert.throws(() => AL.contractDetail(1, restrito, c.id), nf, 'a ficha já era 404');
  assert.throws(() => AL.readFile(1, restrito, c.id, file.id), nf, 'o anexo (contrato de financiamento) também');
  assert.throws(() => AL.addFile(1, restrito, c.id, { buffer: PDF, originalname: 'x.pdf' }), nf);
  assert.throws(() => AL.setBalloons(1, restrito, c.id, [{ n: 6, due_date: '2027-06-10', value: '5000' }]), nf);
  assert.throws(() => AL.removeVehicle(1, restrito, c.id, c.vehicles[0].id), nf);
  assert.throws(() => AL.addVehicles(1, restrito, c.id, { vehicle_id: vA.id }), nf);
  AL.generatePayments(1, admin, c.id);
  for (const d of B.liveDrafts(1, 'alienacao', c.id)) db.prepare("UPDATE p170_fin_drafts SET status = 'descartado' WHERE id = ?").run(d.id);
  assert.throws(() => AL.closeContract(1, restrito, c.id), nf);
  assert.equal(db.prepare('SELECT status FROM p170_alien_contracts WHERE id = ?').pluck().get(c.id), 'pagamento_gerado');
  assert.equal(db.prepare('SELECT COUNT(*) FROM p170_alien_balloons WHERE contract_id = ?').pluck().get(c.id), 0);
  assert.equal(db.prepare('SELECT COUNT(*) FROM p170_alien_vehicles WHERE contract_id = ? AND removed_at IS NULL').pluck().get(c.id), 1);
  // contrato só com carro da unidade dele: continua alcançando
  const c2 = AL.createContract(1, admin, { type_id: tp.id, number: 'CT-181-A', amortization: 'price', vehicles: [{ vehicle_id: vA.id, value: '50000' }] });
  const f2 = AL.addFile(1, admin, c2.id, { buffer: PDF, originalname: 'contrato.pdf' });
  assert.equal(AL.readFile(1, restrito, c2.id, f2.id).mime, 'application/pdf');
  assert.equal(AL.setBalloons(1, restrito, c2.id, [{ n: 6, due_date: '2027-06-10', value: '5000' }]).length, 1);
  // sem restrição de unidade nada mudou
  assert.equal(AL.readFile(1, admin, c.id, file.id).mime, 'application/pdf');
});

test('181: alienação — contrato com balão ou veículo inválido não fica gravado pela metade', () => {
  const tp = db.prepare("SELECT id FROM p170_alien_types WHERE company_id = 1 AND name = 'CDC 181'").pluck().get();
  const n0 = db.prepare('SELECT COUNT(*) FROM p170_alien_contracts WHERE company_id = 1').pluck().get();
  assert.throws(() => AL.createContract(1, admin, { type_id: tp, number: 'CT-181-X', balloons: [{ n: 6, due_date: 'data errada', value: '5000' }] }), /vencimento|data/i);
  assert.throws(() => AL.createContract(1, admin, { type_id: tp, number: 'CT-181-X', vehicles: [{ vehicle_id: 999999 }] }), /veículo não encontrado/);
  assert.equal(db.prepare('SELECT COUNT(*) FROM p170_alien_contracts WHERE company_id = 1').pluck().get(), n0, 'nenhum contrato pela metade');
  assert.equal(db.prepare("SELECT COUNT(*) FROM p170_alien_contracts WHERE number = 'CT-181-X'").pluck().get(), 0);
});

test('181: taxas do veículo — taxa com um valor inválido não fica gravada pela metade (reenvio não duplica)', () => {
  const v = carro();
  const tipo = CAD.saveTaxType(1, admin, null, { name: 'IPVA 181', kind: 'ipva' });
  const ok = { type_id: tipo.id, supplier_name: 'SEFAZ-MT', supplier_doc: '03507415000144', amount: '1.234,56', due_date: '2027-03-10' };
  const n0 = db.prepare('SELECT COUNT(*) FROM fleet_taxes WHERE company_id = 1').pluck().get();
  assert.throws(() => CAD.createTax(1, admin, { vehicle_id: v.id, issue_date: '2027-01-05', exercise_year: 2027, values: [ok, { ...ok, due_date: '' }] }), /vencimento/i);
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_taxes WHERE company_id = 1').pluck().get(), n0, 'a taxa não ficou gravada');
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_tax_values WHERE type_id = ?').pluck().get(tipo.id), 0, 'nem o primeiro valor');
  // corrigiu e reenviou: uma taxa só, dois valores
  const tax = CAD.createTax(1, admin, { vehicle_id: v.id, issue_date: '2027-01-05', exercise_year: 2027, values: [ok, { ...ok, due_date: '2027-04-10' }] });
  assert.equal(tax.values.length, 2);
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_tax_values WHERE type_id = ?').pluck().get(tipo.id), 2);
  assert.equal(CAD.listTaxes(1, admin, { vehicle_id: v.id }).length, 2);
});

test('181: listas malformadas (balões, veículos, terceiros) respondem com mensagem em português, não com o erro interno', () => {
  const tp = db.prepare("SELECT id FROM p170_alien_types WHERE company_id = 1 AND name = 'CDC 181'").pluck().get();
  const c = AL.createContract(1, admin, { type_id: tp, number: 'CT-181-L' });
  const pt = (code) => (e) => e.code === code && e.status === 400 && !/Cannot read|is not a function|undefined/.test(e.message);
  assert.throws(() => AL.setBalloons(1, admin, c.id, 'x'), pt('BALAO_INVALIDO'));
  assert.throws(() => AL.setBalloons(1, admin, c.id, [null]), pt('BALAO_INVALIDO'));
  assert.throws(() => AL.updateContract(1, admin, c.id, { balloons: [5] }), pt('BALAO_INVALIDO'));
  assert.throws(() => AL.addVehicles(1, admin, c.id, { vehicles: [null] }), pt('VEICULO_INVALIDO'));
  const s = sinistro();
  assert.throws(() => SN.setPeople(1, admin, s.id, 'terceiro', [null]), pt('NOME_OBRIGATORIO'));
});

test('181: valores do Patrimônio — "80.000" é oitenta mil reais (não R$ 80,00) na quitação e nos valores do contrato', () => {
  assert.equal(B.cents('80.000'), 8000000);
  assert.equal(B.cents('1.234.567'), 123456700);
  assert.equal(B.cents('80.000,50'), 8000050);
  assert.equal(B.cents('1234.56'), 123456, 'ponto decimal continua decimal');
  assert.equal(B.cents('80.5'), 8050);
  assert.equal(B.cents(80.5), 8050);
  assert.equal(B.cents('R$ 1.500'), 150000);
  const tp = db.prepare("SELECT id FROM p170_alien_types WHERE company_id = 1 AND name = 'CDC 181'").pluck().get();
  const c = AL.createContract(1, admin, { type_id: tp, number: 'CT-181-Q', supplier_doc: CNPJ, supplier_name: 'Banco Teste', payment_method: 'boleto', vehicles: [{ vehicle_id: carro().id, value: '60.000' }] });
  assert.equal(c.vehicles[0].value_cents, 6000000);
  const q = AL.payoff(1, admin, c.id, { date: '2027-03-01', value: '80.000' });
  assert.equal(q.status, 'quitado');
  assert.equal(q.payoff_cents, 8000000);
  const d = B.liveDrafts(1, 'alienacao', c.id);
  assert.equal(d.length, 1);
  assert.equal(d[0].amount_cents, 8000000, 'o rascunho da quitação sai com o valor certo');
  // quitar de novo é recusado (sem segunda conta)
  assert.throws(() => AL.payoff(1, admin, c.id, { date: '2027-03-02', value: '80.000' }), (e) => e.status === 409);
  assert.equal(B.liveDrafts(1, 'alienacao', c.id).length, 1);
});
