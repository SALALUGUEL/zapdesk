// Saída (check-out) e devolução (check-in) ligadas à reserva e ao contrato (migração 070, src/frota/checkout.js).

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-checkout-'));

let db, cat, res, crm, ct, f, vi, ck, perms;
const admin = { type: 'user', user: { id: 1, name: 'Admin', role: 'admin', company_id: 1 } };
const agent = { type: 'user', user: { id: 2, name: 'Atendente', role: 'agent', company_id: 1, permissions: '[]' } };
const manager = { type: 'user', user: { id: 3, name: 'Gerente', role: 'agent', company_id: 1, permissions: '["reservas.aprovar","pagamentos.liberar","docs.validar","contratos.emitir","frota.editar"]' } };
const lion = { type: 'lion' };
const day = 86400;
const T0 = Math.floor(Date.now() / 1000) + 2 * day;
let modelId; let cust; let plateN = 0;

function approvedReservation() {
  const r = res.createRequest(1, agent, { customer_name: cust.name, customer_doc: cust.doc, customer_phone: '65999990000', model_id: modelId, start_at: T0, end_at: T0 + 3 * day, km_package: '300', protection: 'prata' });
  db.prepare('UPDATE reservation_requests SET customer_id = ? WHERE id = ?').run(cust.id, r.id);
  res.decide(1, manager, r.id, 'aprovar', 'ok, conferido');
  return res.getRequest(1, r.id);
}
const car = (category = 'Popular') => f.createVehicle(1, manager, { plate: `QCK${plateN++}A${String(10 + plateN).slice(-2)}`, brand: 'Fiat', model: 'Mobi', km: 10000, category });
const openUseOf = (vehicleId) => db.prepare('SELECT * FROM fleet_uses WHERE vehicle_id = ? AND returned_at IS NULL ORDER BY id DESC LIMIT 1').get(vehicleId);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  cat = await import('../src/lion/catalog.js');
  res = await import('../src/lion/reservations.js');
  crm = await import('../src/crm/customers.js');
  ct = await import('../src/contracts/store.js');
  f = await import('../src/frota/store.js');
  vi = await import('../src/frota/vistoria.js');
  ck = await import('../src/frota/checkout.js');
  perms = await import('../src/core/permissions.js');
  for (const [id, name] of [[1, 'Admin'], [2, 'Atendente'], [3, 'Gerente']]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role) VALUES (?, ?, ?, 'x', 'agent')").run(id, name, `u${id}`);
  const popular = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get();
  modelId = cat.saveModel(1, null, { category_id: popular.id, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 50 });
  cat.saveKmPrices(1, popular.id, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
  cust = crm.createCustomer(1, agent, { name: 'Cliente Retirada', doc: '52998224725', phone: '65988887777', street: 'Rua A', number: '1', city: 'Cuiabá', state: 'MT', cnh_number: '01234567890', cnh_expires: '2030-01-01' });
});

test('padrão: vínculo NÃO obrigatório (operação atual continua); o Lion não registra saída', () => {
  assert.equal(ck.checkoutConfig(1).exige_reserva, false);
  const v = car();
  const d = ck.startLinkedUse(1, manager, v.id, { kind: 'locacao', customer_name: 'Cliente de balcão' });
  assert.equal(d.status, 'locado');
  const u = openUseOf(v.id);
  assert.equal(u.reservation_id, null);
  assert.equal(u.link_justification, null);
  f.endUse(1, manager, u.id, { km_in: 10100 });
  assert.throws(() => ck.startLinkedUse(1, lion, v.id, { customer_name: 'X' }), (e) => e instanceof perms.PermissionError);
  assert.equal(openUseOf(v.id), undefined, 'nada foi registrado pelo Lion');
});

test('saída ligada à reserva: sugere o pedido, completa os dados e liga o contrato; reserva não muda de estado', () => {
  const r = approvedReservation();
  const k = ct.issueContract(1, manager, r.id, { override_reason: 'teste da retirada' });
  const v = car();
  const cands = ck.candidates(1, { vehicleId: v.id });
  const c = cands.find((x) => x.id === r.id);
  assert.ok(c, 'o pedido aprovado aparece para escolher');
  assert.equal(c.contract.number, k.number);
  assert.equal(c.same_category, true);
  assert.equal(c.customer_name, 'Cliente Retirada');
  ck.startLinkedUse(1, manager, v.id, { kind: 'locacao', reservation_id: r.id, km_out: 10050 });
  const u = openUseOf(v.id);
  assert.equal(u.reservation_id, r.id);
  assert.equal(u.contract_id, k.id, 'o contrato ativo do pedido é ligado sozinho');
  assert.equal(u.customer_name, 'Cliente Retirada');
  assert.equal(u.doc, '52998224725');
  assert.equal(u.contract_ref, k.number);
  assert.ok(u.end_date, 'devolução prevista vem do pedido');
  assert.equal(u.customer_id, cust.id);
  assert.equal(f.vehicleDetail(1, v.id).uses[0].reservation_code, r.code);
  assert.equal(f.vehicleDetail(1, v.id).uses[0].contract_number, k.number);
  // situação calculada: em andamento; o pedido continua "aprovada" (sem estados novos no fluxo comercial)
  const s = ck.reservationCheckouts(1, r.id);
  assert.equal(s.situacao, 'em_andamento');
  assert.equal(res.getRequest(1, r.id).status, 'aprovada');
  assert.ok(!ck.candidates(1, {}).some((x) => x.id === r.id), 'pedido já retirado sai das sugestões');
  // o mesmo pedido não sai em dois carros de locação ao mesmo tempo (carro substituto pode)
  const v2 = car();
  assert.throws(() => ck.startLinkedUse(1, manager, v2.id, { kind: 'locacao', reservation_id: r.id }), { code: 'RESERVA_JA_RETIRADA' });
  ck.startLinkedUse(1, manager, v2.id, { kind: 'substituto', reservation_id: r.id });
  f.endUse(1, manager, openUseOf(v2.id).id, {});

  // vistorias da saída e da devolução ficam ligadas à saída e aparecem na reserva e no contrato
  vi.createInspection(1, manager, v.id, { kind: 'saida', km: 10050, fuel: 8, items: JSON.stringify({ lataria: { s: 'ok' } }) });
  f.endUse(1, manager, u.id, { km_in: 10480 });
  vi.createInspection(1, manager, v.id, { kind: 'devolucao', km: 10480, fuel: 6, items: JSON.stringify({ lataria: { s: 'avaria', n: 'risco' } }) });
  const fim = ck.reservationCheckouts(1, r.id);
  assert.equal(fim.situacao, 'concluida');
  const main = fim.uses.find((x) => x.id === u.id);
  assert.equal(main.km_rodados, 430);
  assert.deepEqual(main.inspections.map((i) => [i.kind, i.km, i.fuel_label]), [['saida', 10050, 'Cheio'], ['devolucao', 10480, '3/4']]);
  const byContract = ck.contractCheckouts(1, k.id);
  assert.equal(byContract.situacao, 'concluida');
  assert.ok(byContract.uses.some((x) => x.id === u.id));
  assert.equal(res.getRequest(1, r.id).status, 'aprovada');
});

test('vínculo pelo contrato; validações: contrato de outro pedido, cancelado, pedido não aprovado', () => {
  const r = approvedReservation();
  const k = ct.issueContract(1, manager, r.id, { override_reason: 'teste da retirada' });
  const other = approvedReservation();
  const v = car();
  assert.throws(() => ck.startLinkedUse(1, manager, v.id, { reservation_id: other.id, contract_id: k.id }), { code: 'VINCULO_INVALIDO' });
  const pend = res.createRequest(1, agent, { customer_name: 'Sem aprovação', model_id: modelId, start_at: T0, end_at: T0 + day, km_package: '300' });
  assert.throws(() => ck.startLinkedUse(1, manager, v.id, { reservation_id: pend.id }), { code: 'RESERVA_NAO_APROVADA' });
  assert.throws(() => ck.startLinkedUse(1, manager, v.id, { contract_id: 999999 }), { code: 'NAO_ENCONTRADO' });
  ck.startLinkedUse(1, manager, v.id, { contract_id: k.id });
  const u = openUseOf(v.id);
  assert.equal(u.reservation_id, r.id, 'o pedido vem do contrato');
  assert.equal(u.contract_id, k.id);
  f.endUse(1, manager, u.id, {});
  ct.cancelContract(1, manager, k.id, 'teste de cancelamento');
  assert.throws(() => ck.startLinkedUse(1, manager, v.id, { contract_id: k.id }), { code: 'CONTRATO_CANCELADO' });
  assert.equal(ck.reservationCheckouts(1, r.id).situacao, 'concluida');
  assert.throws(() => ck.reservationCheckouts(2, r.id), { code: 'NAO_ENCONTRADO' }, 'isolamento entre empresas');
});

test('obrigatório por empresa: saída de locação sem reserva exige justificativa; uso interno não', () => {
  assert.throws(() => ck.saveCheckoutConfig(1, manager, { exige_reserva: true }), (e) => e instanceof perms.PermissionError);
  assert.equal(ck.saveCheckoutConfig(1, admin, { exige_reserva: true }).exige_reserva, true);
  assert.equal(ck.checkoutConfig(2).exige_reserva, false, 'vale só para a empresa que ligou');
  const v = car();
  assert.throws(() => ck.startLinkedUse(1, manager, v.id, { kind: 'locacao', customer_name: 'Balcão' }), { code: 'JUSTIFICATIVA_OBRIGATORIA' });
  assert.throws(() => ck.startLinkedUse(1, manager, v.id, { kind: 'locacao', customer_name: 'Balcão', link_justification: 'curta' }), { code: 'JUSTIFICATIVA_OBRIGATORIA' });
  ck.startLinkedUse(1, manager, v.id, { kind: 'locacao', customer_name: 'Balcão', link_justification: 'Cliente antigo do LOCAVIA, contrato em papel' });
  const u = openUseOf(v.id);
  assert.equal(u.link_justification, 'Cliente antigo do LOCAVIA, contrato em papel');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'frota.saida_sem_reserva' AND entity_id = ?").get(String(u.id)));
  f.endUse(1, manager, u.id, {});
  ck.startLinkedUse(1, manager, v.id, { kind: 'uso_interno' });
  f.endUse(1, manager, openUseOf(v.id).id, {});
  // com o pedido escolhido não precisa justificar
  const r = approvedReservation();
  ck.startLinkedUse(1, manager, v.id, { kind: 'locacao', reservation_id: r.id });
  assert.equal(openUseOf(v.id).link_justification, null);
  f.endUse(1, manager, openUseOf(v.id).id, {});
  ck.saveCheckoutConfig(1, admin, { exige_reserva: false });
});

test('reserva de carro ligada ao pedido passa o vínculo para a saída', () => {
  const r = approvedReservation();
  const v = car();
  ck.startLinkedUse(1, manager, v.id, { kind: 'reserva', reservation_id: r.id, start_date: f.today() });
  assert.equal(ck.reservationCheckouts(1, r.id).situacao, 'aguardando', 'reserva de carro ainda não é retirada');
  ck.startLinkedUse(1, manager, v.id, { kind: 'locacao' });
  const u = openUseOf(v.id);
  assert.equal(u.kind, 'locacao');
  assert.equal(u.reservation_id, r.id);
  assert.equal(u.customer_name, 'Cliente Retirada');
  assert.equal(ck.reservationCheckouts(1, r.id).situacao, 'em_andamento');
});

// 192 (homologação pela tela): a troca de carro do mesmo pedido não fechava pela tela — o pedido sumia do campo
// "Pedido de reserva / contrato" assim que tinha a primeira saída, embora a regra já aceitasse o segundo carro.
test('192: pedido que já teve saída aparece no grupo "troca de carro ou substituto" (nunca nas sugestões) até o fechamento', () => {
  const r = approvedReservation();
  const v1 = car(); const v2 = car();
  assert.ok(!ck.swapCandidates(1, { vehicleId: v1.id }).some((x) => x.id === r.id), 'sem saída ainda: é sugestão comum, não troca');
  ck.startLinkedUse(1, manager, v1.id, { kind: 'locacao', reservation_id: r.id, km_out: 10010 });
  assert.ok(!ck.candidates(1, { vehicleId: v2.id }).some((x) => x.id === r.id), 'continua fora das sugestões comuns');
  const comCarroNaRua = ck.swapCandidates(1, { vehicleId: v2.id }).find((x) => x.id === r.id);
  assert.ok(comCarroNaRua, 'aparece para ligar o segundo carro');
  assert.equal(comCarroNaRua.ja_saiu, true);
  assert.equal(comCarroNaRua.na_rua, v1.plate, 'avisa qual carro ainda está com o cliente (o segundo sai como substituto)');
  f.endUse(1, manager, openUseOf(v1.id).id, { km_in: 10100 });
  const devolvido = ck.swapCandidates(1, { vehicleId: v2.id }).find((x) => x.id === r.id);
  assert.equal(devolvido.na_rua, null);
  ck.startLinkedUse(1, manager, v2.id, { kind: 'locacao', reservation_id: r.id, km_out: 10000 });
  assert.equal(openUseOf(v2.id).reservation_id, r.id, 'o segundo carro fica ligado ao mesmo pedido');
  f.endUse(1, manager, openUseOf(v2.id).id, { km_in: 10200 });
  // pedido fechado sai da lista
  db.exec("CREATE TABLE IF NOT EXISTS rent_closings (id INTEGER PRIMARY KEY, company_id INTEGER, reservation_id INTEGER, status TEXT)");
  const cols = db.prepare('PRAGMA table_info(rent_closings)').all().filter((c) => c.notnull && c.dflt_value == null && !c.pk).map((c) => c.name);
  db.prepare(`INSERT INTO rent_closings (${cols.join(', ')}) VALUES (${cols.map((c) => (c === 'company_id' ? '1' : c === 'reservation_id' ? String(r.id) : c === 'status' ? "'fechado'" : /_json|sha256/.test(c) ? "'[]'" : '0')).join(', ')})`).run();
  assert.ok(!ck.swapCandidates(1, { vehicleId: v2.id }).some((x) => x.id === r.id), 'fechado: não aceita mais carro');
});
