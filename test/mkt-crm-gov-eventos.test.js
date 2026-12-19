// SAL CONNECT (109): eventos adicionais nos webhooks de saída — reserva.cancelada, contrato.aceito (link e papel),
// veiculo.retirado e multa.registrada. Confere: vai só para destinos inscritos da MESMA empresa, sem dado pessoal
// (CPF, telefone) nos dados, contato só com "incluir contato", e falha no webhook nunca quebra a operação.
// Sem rede: fetch e DNS falsos. Rodar: npm test
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-mcg-eventos-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, wh, ev, res, cat, crm, ct, f, ck, multas;
const U = (id, role = 'agent', company_id = 1, permissions = []) => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions: JSON.stringify(permissions) } });
const admin = U(1, 'admin');
const agent = U(2, 'agent', 1, []);
const outra = U(4, 'admin', 2);
const day = 86400;
const T0 = Math.floor(Date.now() / 1000) + 3 * day;
const CPF = '52998224725';
const EVENTS = ['reserva.cancelada', 'contrato.aceito', 'veiculo.retirado', 'multa.registrada'];
let modelId; let cust; let epAll; let epContato; let epOutra; let plateN = 0;

const deliveries = (event, endpointId = null) => db.prepare(`SELECT * FROM wh_deliveries WHERE event = ? ${endpointId ? 'AND endpoint_id = ?' : ''} ORDER BY id`).all(...[event, endpointId].filter((x) => x != null));
const lastPayload = (event, endpointId) => { const d = deliveries(event, endpointId).pop(); return d ? JSON.parse(d.payload) : null; };
const noPersonal = (dados) => {
  const s = JSON.stringify(dados);
  assert.doesNotMatch(s, new RegExp(CPF), 'sem CPF');
  assert.doesNotMatch(s, /65988887777|65999990000/, 'sem telefone');
  assert.doesNotMatch(s, /Cliente Evento/, 'sem nome');
  assert.equal(dados.contato, undefined, 'sem contato no destino sem "incluir contato"');
};

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  wh = await import('../src/webhooks-saida.js');
  ev = await import('../src/core/eventos.js');
  res = await import('../src/lion/reservations.js');
  cat = await import('../src/lion/catalog.js');
  crm = await import('../src/crm/customers.js');
  ct = await import('../src/contracts/store.js');
  f = await import('../src/frota/store.js');
  ck = await import('../src/frota/checkout.js');
  multas = await import('../src/frota/multas.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [admin, agent, outra]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `u${a.user.id}`, a.user.role, a.user.company_id);
    db.prepare('UPDATE users SET role = ?, company_id = ?, permissions = ? WHERE id = ?').run(a.user.role, a.user.company_id, a.user.permissions, a.user.id);
  }
  wh.setTestDeps({ lookup: async () => [{ address: '93.184.216.34', family: 4 }], fetch: async () => new Response('ok', { status: 200 }) });
  epAll = wh.createEndpoint(1, admin, { name: 'BI', url: 'https://bi.example.com/hook', events: EVENTS });
  epContato = wh.createEndpoint(1, admin, { name: 'CRM', url: 'https://crm.example.com/hook', events: EVENTS, include_contact: true });
  epOutra = wh.createEndpoint(2, outra, { name: 'Outra', url: 'https://outra.example.com/hook', events: EVENTS });
  const popular = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get();
  modelId = cat.saveModel(1, null, { category_id: popular.id, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 50 });
  cat.saveKmPrices(1, popular.id, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
  cust = crm.createCustomer(1, agent, { name: 'Cliente Evento', doc: CPF, phone: '65988887777', street: 'Rua A', number: '1', city: 'Cuiabá', state: 'MT', cnh_number: '01234567890', cnh_expires: '2030-01-01' });
});
after(() => { wh?.setTestDeps(); ev?.setPublicador(wh.emitEvent, wh.temInscrito); });
beforeEach(() => { ev.setPublicador(wh.emitEvent, wh.temInscrito); });

const newReservation = () => res.createRequest(1, agent, { customer_name: cust.name, customer_doc: CPF, customer_phone: '65999990000', model_id: modelId, start_at: T0, end_at: T0 + 3 * day, km_package: '300', protection: 'prata' });
function issued() {
  const r = newReservation();
  db.prepare('UPDATE reservation_requests SET customer_id = ? WHERE id = ?').run(cust.id, r.id);
  res.decide(1, admin, r.id, 'aprovar', 'conferido');
  return { r, k: ct.issueContract(1, admin, r.id, { override_reason: 'teste dos eventos' }) };
}

test('catálogo: os 4 eventos novos existem, com descrição e campos', () => {
  const cat2 = Object.fromEntries(wh.catalogo().map((e) => [e.nome, e]));
  for (const e of EVENTS) { assert.ok(cat2[e], e); assert.ok(cat2[e].descricao); assert.ok(Object.keys(cat2[e].campos).length >= 4); }
});

test('reserva.cancelada: situação anterior e datas; sem dado pessoal; contato só com "incluir contato"; outra empresa não recebe', () => {
  const r = newReservation();
  assert.equal(deliveries('reserva.cancelada').length, 0);
  assert.throws(() => res.cancelRequest(1, agent, r.id, ''), /motivo/i);
  assert.equal(deliveries('reserva.cancelada').length, 0, 'cancelamento recusado não publica');
  res.cancelRequest(1, agent, r.id, 'cliente desistiu');
  const p = lastPayload('reserva.cancelada', epAll.id);
  assert.equal(p.dados.reserva_id, r.id);
  assert.equal(p.dados.codigo, r.code);
  assert.equal(p.dados.situacao_anterior, 'solicitada');
  assert.match(p.dados.cancelada_em, /^\d{4}-\d{2}-\d{2}T/);
  noPersonal(p.dados);
  assert.deepEqual(lastPayload('reserva.cancelada', epContato.id).dados.contato, { nome: 'Cliente Evento', telefone: '65999990000' });
  assert.equal(deliveries('reserva.cancelada', epOutra.id).length, 0);
  // o Lion não cancela (e nada é publicado)
  const r2 = newReservation();
  assert.throws(() => res.cancelRequest(1, { type: 'lion' }, r2.id, 'teste'));
  assert.equal(deliveries('reserva.cancelada').filter((d) => JSON.parse(d.payload).dados.reserva_id === r2.id).length, 0);
});

test('contrato.aceito: pelo link (uma vez só) e assinado em papel', () => {
  const { r, k } = issued();
  const { token } = ct.createAcceptLink(1, admin, k.id);
  assert.throws(() => ct.acceptByToken(token, { doc: '11144477735', agree: true }));
  assert.equal(deliveries('contrato.aceito').length, 0, 'documento errado não publica');
  ct.acceptByToken(token, { doc: CPF, agree: true, ip: '200.1.2.3', ua: 'Teste' });
  const p = lastPayload('contrato.aceito', epAll.id);
  assert.equal(p.dados.contrato_id, k.id);
  assert.equal(p.dados.numero, k.number);
  assert.equal(p.dados.reserva_id, r.id);
  assert.equal(p.dados.forma, 'link');
  assert.match(p.dados.aceito_em, /^\d{4}-/);
  noPersonal(p.dados);
  assert.doesNotMatch(JSON.stringify(p), /200\.1\.2\.3/, 'IP do aceite não vai');
  assert.equal(lastPayload('contrato.aceito', epContato.id).dados.contato.nome, 'Cliente Evento');
  const n = deliveries('contrato.aceito').length;
  assert.throws(() => ct.acceptByToken(token, { doc: CPF, agree: true }));
  assert.equal(deliveries('contrato.aceito').length, n, 'aceite repetido não publica de novo');
  // papel
  const b = issued();
  const doc = Number(db.prepare("INSERT INTO customer_documents (company_id, customer_id, type, mime, size, sha256, key_id, created_at) VALUES (1, ?, 'contrato_assinado', 'image/png', 1, 'x', 'k', ?)")
    .run(cust.id, Math.floor(Date.now() / 1000)).lastInsertRowid);
  ct.markSigned(1, admin, b.k.id, doc);
  const q = lastPayload('contrato.aceito', epAll.id);
  assert.equal(q.dados.contrato_id, b.k.id);
  assert.equal(q.dados.forma, 'papel');
  noPersonal(q.dados);
  assert.equal(deliveries('contrato.aceito', epOutra.id).length, 0);
});

test('veiculo.retirado: saída ligada à reserva já com reserva/contrato; reserva de carro não publica; uso interno sem contato', () => {
  const { r, k } = issued();
  const v = f.createVehicle(1, admin, { plate: `RET${plateN++}A11`, brand: 'Fiat', model: 'Mobi', km: 5000 });
  ck.startLinkedUse(1, admin, v.id, { kind: 'locacao', reservation_id: r.id, customer_name: 'Cliente Evento', phone: '65988887777', km_out: 5000 });
  const u = db.prepare('SELECT * FROM fleet_uses WHERE vehicle_id = ? AND returned_at IS NULL').get(v.id);
  const p = lastPayload('veiculo.retirado', epAll.id);
  assert.equal(p.dados.veiculo_id, v.id);
  assert.equal(p.dados.placa, v.plate);
  assert.equal(p.dados.saida_id, u.id);
  assert.equal(p.dados.tipo, 'locacao');
  assert.equal(p.dados.km_saida, 5000);
  assert.equal(p.dados.reserva_id, r.id);
  assert.equal(p.dados.contrato_id, k.id);
  noPersonal(p.dados);
  assert.equal(lastPayload('veiculo.retirado', epContato.id).dados.contato.nome, 'Cliente Evento');
  assert.equal(deliveries('veiculo.retirado').filter((d) => JSON.parse(d.payload).dados.saida_id === u.id).length, 2, 'um por destino, sem repetir');
  // "reserva de carro" não é retirada
  const v2 = f.createVehicle(1, admin, { plate: `RET${plateN++}A11`, brand: 'Fiat', model: 'Mobi', km: 100 });
  const n = deliveries('veiculo.retirado').length;
  ck.startLinkedUse(1, admin, v2.id, { kind: 'reserva', customer_name: 'Cliente Evento', start_date: '2099-01-01' });
  assert.equal(deliveries('veiculo.retirado').length, n);
  // uso interno: sem contato nem para quem inclui contato
  const v3 = f.createVehicle(1, admin, { plate: `RET${plateN++}A11`, brand: 'Fiat', model: 'Mobi', km: 100 });
  ck.startLinkedUse(1, admin, v3.id, { kind: 'uso_interno', customer_name: 'Funcionário', link_justification: 'uso interno da equipe' });
  assert.equal(lastPayload('veiculo.retirado', epContato.id).dados.contato, undefined);
  assert.equal(deliveries('veiculo.retirado', epOutra.id).length, 0);
});

test('multa.registrada: placa, AIT, valor, prazo e a saída em que ocorreu; contato só com "incluir contato"', () => {
  const v = f.createVehicle(1, admin, { plate: `MUL${plateN++}A11`, brand: 'Fiat', model: 'Mobi', km: 100 });
  ck.startLinkedUse(1, admin, v.id, { kind: 'locacao', customer_name: 'Cliente Evento', phone: '65988887777', doc: CPF, start_date: '2026-01-01', link_justification: 'locação antiga sem pedido' });
  const fine = multas.createFine(1, admin, { plate: v.plate, infraction_date: '2026-01-05', ait: 'AB123456', organ: 'DETRAN-MT', code: '74550', amount: '195,23', notified_at: '2026-01-20' });
  const p = lastPayload('multa.registrada', epAll.id);
  assert.equal(p.dados.multa_id, fine.id);
  assert.equal(p.dados.placa, v.plate);
  assert.equal(p.dados.ait, 'AB123456');
  assert.equal(p.dados.data_infracao, '2026-01-05');
  assert.equal(p.dados.prazo_indicacao, fine.indication_due);
  assert.equal(p.dados.cliente_identificado, true);
  assert.ok(p.dados.saida_id);
  noPersonal(p.dados);
  assert.equal(lastPayload('multa.registrada', epContato.id).dados.contato.nome, 'Cliente Evento');
  assert.match(lastPayload('multa.registrada', epContato.id).dados.contato.telefone, /65988887777$/);
  assert.equal(deliveries('multa.registrada', epOutra.id).length, 0);
});

test('webhook com defeito nunca quebra cancelamento, aceite, saída nem multa', () => {
  ev.setPublicador(() => { throw new Error('fila quebrada'); }, () => true);
  const r = newReservation();
  assert.equal(res.cancelRequest(1, agent, r.id, 'cliente desistiu').status, 'cancelada');
  const { k } = issued();
  const { token } = ct.createAcceptLink(1, admin, k.id);
  assert.equal(ct.acceptByToken(token, { doc: CPF, agree: true }).ok, true);
  const v = f.createVehicle(1, admin, { plate: `ERR${plateN++}A11`, brand: 'Fiat', model: 'Mobi', km: 100 });
  assert.ok(ck.startLinkedUse(1, admin, v.id, { kind: 'locacao', customer_name: 'X', link_justification: 'teste de defeito no webhook' }).id);
  assert.ok(multas.createFine(1, admin, { plate: v.plate, infraction_date: '2026-02-01' }).id);
  ev.setPublicador(wh.emitEvent, () => { throw new Error('consulta quebrada'); });
  assert.ok(multas.createFine(1, admin, { plate: v.plate, infraction_date: '2026-02-02' }).id);
});
