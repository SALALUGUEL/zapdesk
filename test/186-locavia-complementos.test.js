// Frente 186 — lacunas das telas do LOCAVIA (src/locavia-186.js): origem/voucher e aviso de feriado da reserva,
// ocorrências negativas, condutor principal, fornecedor PF/PJ com "gerar cliente", relatório de pessoas, tabela de
// infrações, órgão e recurso da multa, histórico de km e km em lote, restrição em lote, itens do contrato com
// fornecedor e pagamentos abertos por fornecedor. Em todos: permissão, outra empresa, unidade e Lion fora.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-186-'));

let db, L, unA, unB, rid, ridB, ridOutra, carA, carB, carRua, carOutra, fineA, fineB, cust;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const atendente = U(2); // padrão: reservas.ver/criar, crm.ver/editar, frota.ver
const semNada = U(3, 'agent', 1, '["-reservas.ver","-reservas.criar","-crm.ver","-crm.editar","-frota.ver"]');
const outra = U(5, 'admin', 2);
const restrito = U(6, 'agent', 1, '["frota.editar","financeiro.ver","fornecedores.aprovar"]');
const lion = { type: 'lion' };
const now = () => Math.floor(Date.now() / 1000);
const code = (fn) => { try { fn(); return 'OK'; } catch (e) { return e.code || e.name; } };
const stat = (fn) => { try { fn(); return 200; } catch (e) { return e.status || (e.name === 'PermissionError' ? 403 : 400); } };
const ts = (iso) => Date.parse(`${iso}T12:00:00-04:00`) / 1000;

function resv(c, { unit = null, company = 1, start = '2027-03-10', end = '2027-03-12' } = {}) {
  const t = now();
  return Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, customer_name, customer_doc, customer_phone, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at, start_at, end_at, unit_id)
    VALUES (?, ?, 'aprovada', ?, '52998224725', '65999990000', '{}', '{}', 'h', 51000, 'user', ?, ?, ?, ?, ?)`).run(company, c, `Cliente ${c}`, t, t, ts(start), ts(end), unit).lastInsertRowid);
}
const car = (plate, { unit = null, company = 1, status = 'disponivel', km = 1000 } = {}) => Number(db.prepare('INSERT INTO fleet_vehicles (company_id, plate, brand, model, km, status, unit_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
  .run(company, plate, 'Fiat', 'Mobi', km, status, unit, now(), now()).lastInsertRowid);
const fineOf = (plate, vid, company = 1) => Number(db.prepare("INSERT INTO fleet_fines (company_id, plate, vehicle_id, ait, organ, infraction_date, code, status, charge, created_at, updated_at) VALUES (?, ?, ?, 'A1', 'SEMOB', '2027-01-05', '745-50', 'aberta', 'definir', ?, ?)")
  .run(company, plate, vid, now(), now()).lastInsertRowid);

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  L = await import('../src/locavia-186.js');
  const t = now();
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, co, role] of [[1, 1, 'admin'], [2, 1, 'agent'], [3, 1, 'agent'], [5, 2, 'admin'], [6, 1, 'agent']]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u186_${id}`, role, co);
  const un = (nome, cod) => Number(db.prepare('INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, ?, ?, 1, ?, ?)').run(nome, cod, t, t).lastInsertRowid);
  unA = un('Matriz 186', 'A186'); unB = un('Filial 186', 'B186');
  db.prepare('INSERT OR IGNORE INTO user_units (user_id, unit_id) VALUES (6, ?)').run(unA);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (6, 1, 1, 0)').run();
  rid = resv('R186A', { unit: unA }); ridB = resv('R186B', { unit: unB }); ridOutra = resv('R186X', { company: 2 });
  carA = car('LVA1A11', { unit: unA }); carB = car('LVB2B22', { unit: unB }); carRua = car('LVC3C33', { unit: unA, status: 'alugado' }); carOutra = car('LVX9X99', { company: 2 });
  fineA = fineOf('LVA1A11', carA); fineB = fineOf('LVB2B22', carB);
  cust = Number(db.prepare("INSERT INTO customers (company_id, type, name, doc, stage, consent_marketing, created_at, updated_at, city) VALUES (1, 'pf', 'Maria 186', '11144477735', 'cliente', 0, ?, ?, 'Cuiabá')").run(t, t).lastInsertRowid);
});

test('186 tabelas da empresa: só quem gerencia locações cadastra; nome repetido e outra empresa', () => {
  assert.equal(stat(() => L.saveLookup(1, atendente, 'origem_reserva', null, { name: 'Balcão' })), 403);
  assert.equal(stat(() => L.saveLookup(1, lion, 'origem_reserva', null, { name: 'Balcão' })), 403);
  const o = L.saveLookup(1, admin, 'origem_reserva', null, { name: 'Balcão' });
  assert.equal(code(() => L.saveLookup(1, admin, 'origem_reserva', null, { name: 'balcão' })), 'JA_EXISTE');
  assert.equal(code(() => L.saveLookup(1, admin, 'nao_existe', null, { name: 'x' })), 'NAO_ENCONTRADO');
  assert.equal(stat(() => L.saveLookup(2, outra, 'origem_reserva', o.id, { name: 'Roubo' })), 404);
  assert.equal(L.listLookups(2, outra, 'origem_reserva').length, 0);
  assert.equal(L.listLookups(1, atendente, 'origem_reserva')[0].name, 'Balcão');
  assert.equal(stat(() => L.listLookups(1, semNada, 'origem_reserva')), 403);
});

test('186 reserva: origem comercial e voucher; unidade, empresa, permissão e Lion', () => {
  const o = L.listLookups(1, admin, 'origem_reserva')[0];
  const x = L.saveReservationExtra(1, atendente, rid, { origin_id: o.id, voucher: '  VCH-123  ' });
  assert.equal(x.origin_name, 'Balcão'); assert.equal(x.voucher, 'VCH-123');
  assert.equal(L.saveReservationExtra(1, atendente, rid, { voucher: 'VCH-9' }).origin_id, o.id, 'campo não enviado não muda');
  assert.equal(code(() => L.saveReservationExtra(1, atendente, rid, { origin_id: 99999 })), 'OPCAO_INVALIDA');
  L.saveLookup(1, admin, 'origem_reserva', o.id, { name: 'Balcão', active: 0 });
  assert.equal(L.saveReservationExtra(1, atendente, rid, { origin_id: o.id }).origin_id, o.id, 'origem já gravada continua valendo depois de desativada');
  assert.equal(code(() => L.saveReservationExtra(1, atendente, ridB, { origin_id: o.id })), 'OPCAO_INVALIDA', 'origem desativada não entra em reserva nova');
  assert.equal(stat(() => L.reservationExtra(1, semNada, rid)), 403, 'sem reservas.ver');
  const restritoResv = U(6, 'agent', 1, '["reservas.ver","reservas.criar"]');
  assert.equal(stat(() => L.reservationExtra(1, restritoResv, ridB)), 404, 'reserva de outra unidade');
  assert.equal(L.reservationExtra(1, restritoResv, rid).voucher, 'VCH-9');
  assert.equal(stat(() => L.reservationExtra(1, admin, ridOutra)), 404, 'reserva de outra empresa');
  assert.equal(stat(() => L.saveReservationExtra(1, lion, rid, { voucher: 'x' })), 403, 'o Lion não grava');
  assert.equal(L.reservationExtra(1, lion, rid).can_edit, false);
});

test('186 aviso de feriado: retirada ou devolução em feriado cadastrado pela empresa', () => {
  assert.deepEqual(L.reservationExtra(1, atendente, rid).holidays, []);
  db.prepare("INSERT INTO legal_holidays (company_id, date, kind, description, created_at, expediente) VALUES (1, '2027-03-12', 'municipal', 'Feriado de teste', ?, 1)").run(now());
  const h = L.reservationExtra(1, atendente, rid).holidays;
  assert.equal(h.length, 1); assert.equal(h[0].when, 'devolucao'); assert.match(h[0].text, /12\/03\/2027.*Feriado de teste/);
  assert.equal(L.holidayWarnings(2, ts('2027-03-12'), null).length, 0, 'feriado de uma empresa não vale na outra');
});

test('186 ocorrências negativas: motivo tabelado, relatório por motivo, CSV/PDF e escopo', () => {
  const m = L.saveLookup(1, admin, 'ocorrencia_negativa', null, { name: 'Achou caro' });
  assert.equal(code(() => L.createOccurrence(1, atendente, { kind: 'preco', reason_id: 999 })), 'OPCAO_INVALIDA');
  assert.equal(code(() => L.createOccurrence(1, atendente, { kind: 'zzz', reason_id: m.id })), 'VALOR_INVALIDO');
  assert.equal(code(() => L.createOccurrence(1, atendente, { kind: 'preco', reason_id: m.id, occurred_on: '2999-01-01' })), 'DATA_INVALIDA');
  assert.equal(stat(() => L.createOccurrence(1, lion, { kind: 'preco', reason_id: m.id })), 403);
  assert.equal(stat(() => L.createOccurrence(1, atendente, { kind: 'preco', reason_id: m.id, request_id: ridOutra })), 404);
  L.createOccurrence(1, atendente, { kind: 'preco', reason_id: m.id, customer_name: '=cmd()' });
  const o = L.createOccurrence(1, atendente, { kind: 'cancelamento', reason_id: m.id, request_id: ridB, customer_id: cust });
  assert.equal(o.customer_name, 'Maria 186');
  const r = L.listOccurrences(1, atendente, {});
  assert.equal(r.list.length, 2); assert.deepEqual(r.by_reason, [{ name: 'Achou caro', total: 2 }]);
  assert.equal(L.listOccurrences(1, atendente, { kind: 'preco' }).list.length, 1);
  assert.equal(L.listOccurrences(1, U(6, 'agent', 1, '["reservas.ver"]'), {}).list.length, 1, 'restrito não vê a ocorrência da reserva de outra unidade');
  assert.equal(L.listOccurrences(2, outra, {}).list.length, 0);
  const csv = L.occurrencesFile(1, atendente, {}, 'csv').content;
  assert.match(csv, /Achou caro/); assert.match(csv, /'=cmd\(\)/, 'fórmula neutralizada no CSV');
  assert.equal(L.occurrencesFile(1, atendente, {}, 'pdf').content.subarray(0, 4).toString(), '%PDF');
  assert.equal(stat(() => L.occurrencesFile(1, lion, {}, 'csv')), 403);
});

test('186 condutor principal: um só por cliente', () => {
  const t = now();
  const d = (n, active = 1) => Number(db.prepare("INSERT INTO customer_drivers (company_id, customer_id, name, active, created_at) VALUES (1, ?, ?, ?, ?)").run(cust, n, active, t).lastInsertRowid);
  const d1 = d('João'); const d2 = d('Ana'); const d3 = d('Inativo', 0);
  L.setMainDriver(1, atendente, cust, d1);
  const list = L.setMainDriver(1, atendente, cust, d2);
  assert.deepEqual(list.filter((x) => x.is_main).map((x) => x.name), ['Ana']);
  assert.equal(list[0].name, 'Ana', 'o principal vem primeiro');
  assert.equal(code(() => L.setMainDriver(1, atendente, cust, d3)), 'CONDUTOR_INATIVO');
  assert.equal(stat(() => L.setMainDriver(2, outra, cust, d1)), 404);
  assert.equal(stat(() => L.setMainDriver(1, semNada, cust, d1)), 403);
  assert.equal(stat(() => L.setMainDriver(1, lion, cust, d1)), 403);
});

test('186 fornecedor pela equipe: PF e PJ, documento conferido, dados fiscais de registro e gerar cliente', () => {
  assert.equal(stat(() => L.createSupplier(1, atendente, { person_type: 'pf', doc: '52998224725', name: 'Zé' })), 403);
  assert.equal(code(() => L.createSupplier(1, admin, { person_type: 'pf', doc: '11111111111', name: 'Zé' })), 'DOC_INVALIDO');
  assert.equal(code(() => L.createSupplier(1, admin, { person_type: 'pj', doc: '52998224725', name: 'Zé' })), 'DOC_INVALIDO');
  const pf = L.createSupplier(1, admin, { person_type: 'pf', doc: '529.982.247-25', name: 'Zé Mecânico', phone: '(65) 99999-0000', tax_regime: 'MEI' });
  assert.equal(pf.person_type, 'pf'); assert.equal(pf.status, 'aprovado'); assert.equal(pf.tax_regime, 'MEI');
  assert.equal(code(() => L.createSupplier(1, admin, { person_type: 'pf', doc: '52998224725', name: 'Outro' })), 'DOC_DUPLICADO');
  const pj = L.createSupplier(1, admin, { person_type: 'pj', doc: '11.222.333/0001-81', name: 'Oficina LTDA', state_registration: '123' });
  assert.equal(L.updateSupplier(1, admin, pj.id, { municipal_registration: '77', email: 'a@b.com' }).state_registration, '123', 'campo não enviado é mantido');
  assert.equal(code(() => L.updateSupplier(1, admin, pj.id, { email: 'errado' })), 'EMAIL_INVALIDO');
  assert.equal(stat(() => L.getSupplier(2, outra, pj.id)), 404);
  const g = L.supplierToCustomer(1, admin, pj.id);
  assert.equal(g.created, true);
  assert.equal(db.prepare('SELECT type, doc FROM customers WHERE id = ?').get(g.customer_id).doc, '11222333000181');
  const g2 = L.supplierToCustomer(1, admin, pj.id);
  assert.equal(g2.created, false); assert.equal(g2.customer_id, g.customer_id, 'não duplica o cliente');
  assert.equal(L.getSupplier(1, admin, pj.id).customer_id, g.customer_id);
  assert.equal(stat(() => L.supplierToCustomer(1, lion, pj.id)), 403);
  assert.equal(db.prepare("SELECT COUNT(*) FROM fin_entries WHERE company_id = 1").pluck().get(), 0, 'cadastro não gera lançamento financeiro');
});

test('186 relatório de pessoas: filtros, CSV e PDF, permissão por tipo', () => {
  assert.equal(L.peopleReport(1, atendente, { kind: 'clientes', city: 'cuiab' }).list.some((c) => c.name === 'Maria 186'), true);
  assert.equal(L.peopleReport(1, atendente, { kind: 'clientes', type: 'pj' }).list.every((c) => c.tipo === 'PJ'), true);
  assert.equal(L.peopleReport(1, atendente, { kind: 'condutores' }).list.find((d) => d.name === 'Ana').principal, 'Sim');
  assert.equal(stat(() => L.peopleReport(1, atendente, { kind: 'fornecedores' })), 403, 'fornecedores só para quem cuida deles');
  assert.equal(L.peopleReport(1, admin, { kind: 'fornecedores', type: 'pf' }).total, 1);
  assert.equal(L.peopleReport(2, outra, { kind: 'clientes' }).total, 0);
  assert.match(L.peopleFile(1, admin, { kind: 'fornecedores' }, 'csv').content, /Oficina LTDA;PJ;11\.222\.333\/0001-81/);
  assert.equal(L.peopleFile(1, atendente, { kind: 'clientes' }, 'pdf').content.subarray(0, 4).toString(), '%PDF');
  assert.equal(stat(() => L.peopleReport(1, semNada, {})), 403);
});

test('186 multas: tabela de infrações, órgão ligado ao fornecedor e recurso com datas e resultado', () => {
  assert.equal(stat(() => L.saveInfraction(1, atendente, null, { code: '745-50', description: 'Velocidade' })), 403);
  const i = L.saveInfraction(1, admin, null, { code: '745-50', description: 'Velocidade até 20%', severity: 'media', points: 4, amount: '130,16' });
  assert.equal(i.amount_cents, 13016);
  assert.equal(code(() => L.saveInfraction(1, admin, null, { code: '745-50', description: 'x' })), 'JA_EXISTE');
  assert.equal(L.listInfractions(2, outra).length, 0);
  assert.equal(L.fineExtra(1, admin, fineA).infraction.points, 4, 'a multa acha a infração pelo código');
  const sup = db.prepare('SELECT id FROM suppliers WHERE company_id = 1 LIMIT 1').pluck().get();
  assert.equal(L.setFineOrgan(1, admin, fineA, sup).organ_supplier.id, sup);
  assert.equal(stat(() => L.setFineOrgan(1, admin, fineA, 99999)), 404);
  assert.equal(code(() => L.saveAppeal(1, admin, fineA, null, { instance: 'jari' })), 'DATA_INVALIDA');
  assert.equal(code(() => L.saveAppeal(1, admin, fineA, null, { instance: 'jari', filed_on: '2027-02-10', deadline_on: '2027-02-01' })), 'DATA_INVALIDA');
  let x = L.saveAppeal(1, admin, fineA, null, { instance: 'jari', filed_on: '2027-02-10', deadline_on: '2027-03-10', protocol: 'P-1' });
  assert.equal(x.appeals[0].result, 'em_julgamento');
  x = L.saveAppeal(1, admin, fineA, x.appeals[0].id, { result: 'deferido', decided_on: '2027-04-01' });
  assert.equal(x.appeals[0].result_label, 'Deferido'); assert.equal(x.appeals[0].protocol, 'P-1');
  assert.equal(code(() => L.saveAppeal(1, admin, fineA, x.appeals[0].id, { result: 'indeferido', decided_on: '2027-01-01' })), 'DATA_INVALIDA');
  assert.equal(db.prepare('SELECT status FROM fleet_fines WHERE id = ?').pluck().get(fineA), 'aberta', 'o recurso não muda a situação nem a cobrança da multa');
  assert.equal(stat(() => L.fineExtra(1, restrito, fineB)), 404, 'multa de carro de outra unidade');
  assert.equal(L.fineExtra(1, restrito, fineA).appeals.length, 1);
  assert.equal(stat(() => L.fineExtra(2, outra, fineA)), 404);
  assert.equal(stat(() => L.saveAppeal(1, lion, fineA, null, { instance: 'jari', filed_on: '2027-02-10' })), 403);
});

test('186 km em lote: só disponível, nunca desce, tudo ou nada, histórico e unidade', () => {
  assert.equal(code(() => L.kmBatch(1, admin, { items: [{ vehicle_id: carA, km: 900 }] })), 'KM_MENOR');
  assert.equal(code(() => L.kmBatch(1, admin, { items: [{ vehicle_id: carA, km: 1500 }, { vehicle_id: carRua, km: 2000 }] })), 'SITUACAO_INVALIDA');
  assert.equal(db.prepare('SELECT km FROM fleet_vehicles WHERE id = ?').pluck().get(carA), 1000, 'erro em um carro desfaz o lote inteiro');
  assert.equal(stat(() => L.kmBatch(1, restrito, { items: [{ vehicle_id: carB, km: 5000 }] })), 404, 'carro de outra unidade');
  assert.equal(stat(() => L.kmBatch(1, admin, { items: [{ vehicle_id: carOutra, km: 5000 }] })), 404, 'carro de outra empresa');
  assert.equal(stat(() => L.kmBatch(1, atendente, { items: [{ vehicle_id: carA, km: 1500 }] })), 403);
  assert.equal(stat(() => L.kmBatch(1, lion, { items: [{ vehicle_id: carA, km: 1500 }] })), 403);
  const r = L.kmBatch(1, restrito, { items: [{ vehicle_id: carA, km: '1500' }, { vehicle_id: carB, km: '' }], note: 'conferência do pátio' });
  assert.equal(r.updated, 1);
  const h = L.kmHistory(1, admin, carA);
  assert.equal(h.vehicle.km, 1500); assert.equal(h.list[0].km_before, 1000); assert.equal(h.list[0].km_after, 1500); assert.equal(h.list[0].note, 'conferência do pátio');
  assert.equal(stat(() => L.kmHistory(1, restrito, carB)), 404);
  assert.deepEqual(L.fleetForBatch(1, restrito).map((v) => v.plate).sort(), ['LVA1A11', 'LVC3C33']);
});

test('186 restrição em lote: aplica e remove com motivo; tudo ou nada', () => {
  assert.equal(code(() => L.restrictBatch(1, admin, { vehicle_ids: [carA], restriction: 'oficina' })), 'MOTIVO');
  assert.equal(code(() => L.restrictBatch(1, admin, { vehicle_ids: [carA], restriction: 'zzz', reason: 'teste' })), 'VALOR_INVALIDO');
  assert.equal(stat(() => L.restrictBatch(1, restrito, { vehicle_ids: [carA, carB], restriction: 'oficina', reason: 'revisão geral' })), 404);
  assert.equal(db.prepare('SELECT restriction FROM fleet_vehicles WHERE id = ?').pluck().get(carA), null);
  assert.equal(L.restrictBatch(1, admin, { vehicle_ids: [carA, carB, carA], restriction: 'preparacao_venda', reason: 'vai para venda' }).updated, 2);
  assert.equal(db.prepare('SELECT restriction_reason FROM fleet_vehicles WHERE id = ?').pluck().get(carB), 'vai para venda');
  L.restrictBatch(1, admin, { vehicle_ids: [carA], restriction: '', reason: 'desistiu da venda' });
  assert.equal(db.prepare('SELECT restriction FROM fleet_vehicles WHERE id = ?').pluck().get(carA), null);
  assert.equal(stat(() => L.restrictBatch(1, lion, { vehicle_ids: [carA], restriction: 'oficina', reason: 'teste' })), 403);
});

test('186 contrato com fornecedor: itens com quantidade e valor unitário', () => {
  const t = now();
  const k = Number(db.prepare("INSERT INTO legal_third_contracts (company_id, number, kind, counterparty, object, auto_renew, status, created_at, updated_at) VALUES (1, 'CT-186', 'fornecedor', 'Oficina LTDA', 'Peças', 0, 'vigente', ?, ?)").run(t, t).lastInsertRowid);
  assert.equal(stat(() => L.saveContractItem(1, atendente, k, null, { description: 'Óleo' })), 403);
  assert.equal(code(() => L.saveContractItem(1, admin, k, null, { description: 'Óleo', qty: '0' })), 'VALOR_INVALIDO');
  let r = L.saveContractItem(1, admin, k, null, { kind: 'material', description: 'Óleo 5W30', unit: 'L', qty: '2,5', unit_value: '40,00' });
  assert.equal(r.list[0].total_cents, 10000);
  r = L.saveContractItem(1, admin, k, null, { kind: 'servico', description: 'Alinhamento', unit_value: '1.200,00' });
  assert.equal(r.total_cents, 130000);
  r = L.saveContractItem(1, admin, k, r.list[0].id, { active: 0 });
  assert.equal(r.total_cents, 120000, 'item inativo sai do total e não é apagado'); assert.equal(r.list.length, 2);
  assert.equal(stat(() => L.contractItems(2, outra, k)), 404);
  assert.equal(L.listThirdContracts(1, admin).find((c) => c.id === k).items, 1);
  assert.equal(stat(() => L.saveContractItem(1, lion, k, null, { description: 'x' })), 403);
});

test('186 pagamentos abertos por fornecedor: só em aberto, saldo, total por fornecedor, unidade e empresa', () => {
  const t = now();
  const e = (doc, name, amount, due, { status = 'aberto', paid = null, unit = null, company = 1, audience = 'fornecedor' } = {}) => db.prepare(`INSERT INTO fin_entries (company_id, audience, doc, name, description, amount_cents, due_date, status, paid_cents, visible, source, unit_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'Conta', ?, ?, ?, ?, 0, 'manual', ?, ?, ?)`).run(company, audience, doc, name, amount, due, status, paid, unit, t, t);
  e('11222333000181', 'Oficina LTDA', 10000, '2020-01-10', { unit: unA });
  e('11222333000181', 'Oficina LTDA', 5000, '2999-01-10', { paid: 2000, unit: unB });
  e('11222333000181', 'Oficina LTDA', 7000, '2999-01-10', { status: 'pago' });
  e('52998224725', 'Zé Mecânico', 3000, '2999-02-01', { unit: unA });
  e('11144477735', 'Cliente', 9000, '2999-02-01', { audience: 'cliente' });
  e('11222333000181', 'Oficina LTDA', 99999, '2999-01-10', { company: 2 });
  const r = L.openPayables(1, admin, {});
  assert.equal(r.total_cents, 10000 + 3000 + 3000);
  assert.deepEqual(r.suppliers.map((s) => [s.fornecedor, s.open_cents, s.overdue_cents]), [['Oficina LTDA', 13000, 10000], ['Zé Mecânico', 3000, 0]]);
  assert.equal(L.openPayables(1, admin, { from: '2999-01-01' }).total_cents, 6000);
  assert.equal(L.openPayables(1, admin, { q: 'zé' }).list.length, 1);
  assert.equal(L.openPayables(1, restrito, {}).total_cents, 13000, 'restrito vê só as contas das unidades dele');
  assert.equal(L.openPayables(2, outra, {}).total_cents, 99999);
  assert.equal(stat(() => L.openPayables(1, atendente, {})), 403);
  assert.match(L.openPayablesFile(1, admin, {}, 'csv').content, /Oficina LTDA;11\.222\.333\/0001-81;Conta;;10\/01\/2020;Vencido;100,00/);
  assert.equal(L.openPayablesFile(1, admin, {}, 'pdf').content.subarray(0, 4).toString(), '%PDF');
});

test('186 dinheiro digitado: "80.000" é oitenta mil, "130,16" e "1.200,00"', () => {
  assert.equal(L.cents('80.000'), 8000000); assert.equal(L.cents('130,16'), 13016); assert.equal(L.cents('1.200,00'), 120000); assert.equal(L.cents('150.50'), 15050);
  assert.equal(L.cents(''), null); assert.equal(code(() => L.cents('abc')), 'VALOR_INVALIDO');
});

// ---------------------------------------------------------------- impressos (bloco 2)
const pdfOk = (f) => f.content.subarray(0, 4).toString() === '%PDF';

test('186 impresso do fechamento da locação: PDF, permissão, unidade, outra empresa e Lion', async () => {
  const crypto = await import('node:crypto');
  const lines = JSON.stringify([{ key: 'km', kind: 'cobranca', label: 'Km excedente', amount_cents: 5000 }, { key: 'c', kind: 'credito', label: 'Devolução antecipada', amount_cents: 1000 }]);
  const mk = (r, company = 1) => Number(db.prepare(`INSERT INTO rent_closings (company_id, reservation_id, status, returned_at, days_contracted, days_charged, lines_json, charges_cents, credits_cents, net_cents, sha256, closed_by, closed_at)
    VALUES (?, ?, 'fechado', ?, 2, 2, ?, 5000, 1000, 4000, ?, 1, ?)`).run(company, r, now(), lines, crypto.createHash('sha256').update(lines).digest('hex'), now()).lastInsertRowid);
  const a = mk(rid); const b = mk(ridB); const o = mk(ridOutra, 2);
  const f = L.closingPdf(1, admin, a);
  assert.ok(pdfOk(f)); assert.match(f.filename, /^fechamento-.*\.pdf$/);
  assert.ok(pdfOk(L.closingPdf(1, restrito, a)));
  assert.equal(stat(() => L.closingPdf(1, restrito, b)), 404, 'fechamento de reserva de outra unidade');
  assert.equal(stat(() => L.closingPdf(1, admin, o)), 404, 'fechamento de outra empresa');
  assert.equal(stat(() => L.closingPdf(1, semNada, a)), 403);
  assert.equal(stat(() => L.closingPdf(1, lion, a)), 403);
});

test('186 impresso da OS e listagem de OS: PDF/CSV, permissão, unidade e outra empresa', async () => {
  const ORD = await import('../src/frota/ordens.js');
  const mec = U(1, 'admin');
  const wa = ORD.createOrder(1, mec, { vehicle_id: carA, kind: 'corretiva', km: '90000', problem: '=Troca de pastilhas', supplier_name: 'Oficina LTDA' });
  const wb = ORD.createOrder(1, mec, { vehicle_id: carB, kind: 'corretiva', km: '90000', problem: 'Alinhamento' });
  const frotista = U(6, 'agent', 1, '["manutencao.ver"]'); // restrito à unidade A
  assert.ok(pdfOk(L.orderPdf(1, admin, wa.id)));
  assert.ok(pdfOk(L.orderPdf(1, frotista, wa.id)));
  assert.equal(stat(() => L.orderPdf(1, frotista, wb.id)), 404, 'OS de carro de outra unidade');
  assert.equal(stat(() => L.orderPdf(2, outra, wa.id)), 404, 'OS de outra empresa');
  assert.equal(stat(() => L.orderPdf(1, atendente, wa.id)), 403);
  assert.equal(stat(() => L.orderPdf(1, lion, wa.id)), 403);
  const csv = L.ordersFile(1, admin, {}, 'csv').content;
  assert.match(csv, /'=Troca de pastilhas/, 'fórmula neutralizada');
  assert.match(csv, /Alinhamento/);
  assert.doesNotMatch(L.ordersFile(1, frotista, {}, 'csv').content, /Alinhamento/, 'restrito não leva OS de outra unidade');
  assert.ok(pdfOk(L.ordersFile(1, admin, {}, 'pdf')));
  assert.equal(stat(() => L.ordersFile(1, atendente, {}, 'csv')), 403);
});

test('186 lista de NF de entrada (CSV/PDF), preventiva e planos em PDF: permissão e empresa', () => {
  const t = now();
  const nf = (company, num) => db.prepare(`INSERT INTO p170_nf_entries (company_id, entry_date, issue_date, bookkeeping_date, number, series, supplier_doc, supplier_name, doc_cents, created_at, updated_at)
    VALUES (?, '2026-12-20', '2026-12-18', '2026-12-20', ?, '1', '11222333000181', 'Autopeças Exemplo', 48000, ?, ?)`).run(company, num, t, t);
  nf(1, '1234'); nf(2, '9999');
  const csv = L.nfFile(1, admin, {}, 'csv').content;
  assert.match(csv, /1234;1;Autopeças Exemplo;11\.222\.333\/0001-81;20\/12\/2026;18\/12\/2026;[^;]*;480,00/);
  assert.doesNotMatch(csv, /9999/);
  assert.ok(pdfOk(L.nfFile(1, admin, {}, 'pdf')));
  assert.equal(stat(() => L.nfFile(1, atendente, {}, 'csv')), 403);
  assert.equal(stat(() => L.nfFile(1, lion, {}, 'csv')), 403);
  assert.ok(pdfOk(L.pmAgendaPdf(1, admin, { days: 30 })));
  assert.ok(pdfOk(L.pmPlansPdf(1, admin)));
  assert.equal(stat(() => L.pmAgendaPdf(1, semNada, {})), 403);
  assert.equal(stat(() => L.pmPlansPdf(1, lion)), 403);
});

test('186 multas a vencer em 5 dias: só não pagas, com vencimento, da unidade e da empresa', () => {
  const d = (n) => new Date(Date.now() - 4 * 3600e3 + n * 86400e3).toISOString().slice(0, 10);
  db.prepare('UPDATE fleet_fines SET payment_due = ?, amount_cents = 13016 WHERE id = ?').run(d(3), fineA);
  db.prepare('UPDATE fleet_fines SET payment_due = ?, amount_cents = 20000 WHERE id = ?').run(d(-2), fineB);
  const r = L.finesDueSoon(1, admin);
  assert.deepEqual(r.list.map((f) => [f.id, f.overdue]).sort(), [[fineA, false], [fineB, true]].sort());
  assert.equal(r.total_cents, 33016);
  assert.deepEqual(L.finesDueSoon(1, restrito).list.map((f) => f.id), [fineA]);
  db.prepare("UPDATE fleet_fines SET paid_at = '2026-12-01' WHERE id = ?").run(fineA);
  assert.equal(L.finesDueSoon(1, admin).list.some((f) => f.id === fineA), false);
  db.prepare('UPDATE fleet_fines SET payment_due = ? WHERE id = ?').run(d(30), fineB);
  assert.equal(L.finesDueSoon(1, admin).list.length, 0);
  assert.equal(L.finesDueSoon(2, outra).list.length, 0);
  assert.equal(stat(() => L.finesDueSoon(1, semNada)), 403);
});
