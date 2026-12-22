// Frente 181 — segunda parte da revisão de defeitos (RAC 169, pessoas do CRM 169, reservas 174). Dados FICTÍCIOS.
//  1. Dinheiro: "150.50" (ponto decimal) na diária da Tarifa Acordo e no limite de crédito virava 100 vezes o valor.
//  2. Escopo de unidade: pessoas do contrato (nome, CPF, telefone, e-mail) de reserva de outra unidade → 404.
//  3. Permissão: tirar o bloqueio manual do cliente ("bloqueado" → "em débito") também é desbloquear (só o administrador).
//  4. LGPD: anonimizar o titular apaga os endereços e contatos dos condutores dele e do condutor avulso que virou ele.
//  5. Reservas: tipo da reserva "constructor"/"toString" não é aceito; filtro de situação repetido não quebra a consulta.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-181-crm-'));
let db, crm, pes, rac, R, server, base, unA, unB, cat, model, cust;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const gerente = U(2, 'agent', 1, '["crm.ver","crm.editar","credito.analisar","precos.acordos","reservas.ver","reservas.criar"]');
const restrito = U(6, 'agent', 1, '["crm.ver","reservas.ver","reservas.criar"]');
const now = () => Math.floor(Date.now() / 1000);
const DAY = 86400;

function resv(code, unit) {
  return Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, customer_name, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at, start_at, end_at, category_id, model_id, unit_id)
    VALUES (1, ?, 'confirmada', ?, '{}', '{}', 'h', 30000, 'user', ?, ?, ?, ?, ?, ?, ?)`).run(code, `Cliente ${code}`, now(), now(), now() + 10 * DAY, now() + 13 * DAY, cat, model, unit).lastInsertRowid);
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  crm = await import('../src/crm/customers.js');
  pes = await import('../src/crm/pessoas-locavia.js');
  rac = await import('../src/rent/rac-locavia.js');
  R = await import('../src/reservas-174.js');
  for (const id of [1, 2, 6]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', 1)").run(id, `U${id}`, `u181c${id}`);
  const t = now();
  cat = Number(db.prepare("INSERT INTO vehicle_categories (company_id, code, name) VALUES (1, 'T181', 'Econômico 181')").run().lastInsertRowid);
  model = Number(db.prepare("INSERT INTO vehicle_models (company_id, category_id, brand, model, units, created_at, updated_at) VALUES (1, ?, 'Fiat', 'Mobi', 3, ?, ?)").run(cat, t, t).lastInsertRowid);
  unA = Number(db.prepare("INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, 'Cuiabá 181', 'C181', 1, ?, ?)").run(t, t).lastInsertRowid);
  unB = Number(db.prepare("INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, 'Várzea 181', 'V181', 1, ?, ?)").run(t, t).lastInsertRowid);
  db.prepare('INSERT OR IGNORE INTO user_units (user_id, unit_id) VALUES (6, ?)').run(unA);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (6, 1, 1, 0)').run();
  cust = crm.createCustomer(1, admin, { name: 'Cliente 181', doc: '52998224725', phone: '65999990001' });
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: gerente.user, 6: restrito.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/rent', rac.racRouter({ auth }));
  app.use('/api/reservas-174', R.reservas174Router({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });

test('181: diária da Tarifa Acordo — "150.50" é R$ 150,50 (não R$ 15.050,00); formatos brasileiros continuam', () => {
  // 182 (P-181a): sem diária de tabela cadastrada para comparar, a diária fixa só é gravada pelo administrador
  const acordo = (daily, identifier) => rac.saveAgreement(1, admin, null, { customer_id: cust.id, identifier, mode: 'diaria', daily, start_date: '2027-01-01' });
  assert.equal(acordo('150.50', 'A-PONTO').daily_cents, 15050);
  assert.equal(acordo('150.5', 'A-PONTO1').daily_cents, 15050);
  assert.equal(acordo(150.5, 'A-NUM').daily_cents, 15050);
  assert.equal(acordo('99,90', 'A-VIRG').daily_cents, 9990);
  assert.equal(acordo('1.234,56', 'A-MILHAR').daily_cents, 123456);
  assert.equal(acordo('1.500', 'A-MIL').daily_cents, 150000, 'ponto de milhar sem centavos continua milhar');
  assert.equal(acordo('R$ 120', 'A-RS').daily_cents, 12000);
  assert.throws(() => acordo('abc', 'A-ERR'), (e) => e.code === 'VALOR_INVALIDO');
  assert.throws(() => acordo('0', 'A-ZERO'), (e) => e.code === 'VALOR_INVALIDO');
});

test('181: limite da análise de crédito — "5000.50" é R$ 5.000,50 (não R$ 500.050,00)', () => {
  const lim = (limit) => { pes.addCreditAnalysis(1, gerente, cust.id, { result: 'aprovado', limit }); return db.prepare('SELECT credit_limit_cents FROM customers WHERE id = ?').pluck().get(cust.id); };
  assert.equal(lim('5000.50'), 500050);
  assert.equal(lim('20.000,00'), 2000000);
  assert.equal(lim('5.000'), 500000);
  assert.equal(lim(1500.5), 150050);
  assert.throws(() => lim('abc'), (e) => e.code === 'VALOR_INVALIDO');
});

test('181: pessoas do contrato — restrito às suas unidades não vê nem altera as de reserva de outra unidade (404)', async () => {
  const rB = resv('R181-B', unB);
  const rA = resv('R181-A', unA);
  rac.saveParty(1, gerente, rB, null, { role: 'condutor_1', name: 'Condutor Reservado', doc: '11144477735', phone: '65999990002', email: 'condutor@example.com' });
  const nf = (e) => e.code === 'NAO_ENCONTRADO' && e.status === 404;
  assert.throws(() => rac.listParties(1, rB, restrito), nf);
  assert.throws(() => rac.saveParty(1, restrito, rB, null, { role: 'condutor_2', name: 'Intruso' }), nf);
  const res = await call(6, `/api/rent/rac/reservas/${rB}/partes`);
  assert.equal(res.status, 404);
  assert.doesNotMatch(JSON.stringify(await res.json()), /Condutor Reservado|11144477735/);
  assert.equal((await call(6, `/api/rent/rac/reservas/${rB}/partes`, { method: 'POST', body: JSON.stringify({ role: 'condutor_2', name: 'Intruso' }) })).status, 404);
  assert.equal(db.prepare('SELECT COUNT(*) FROM rac_parties WHERE reservation_id = ?').pluck().get(rB), 1);
  // da unidade dele: segue normal; sem restrição: vê tudo
  assert.equal(rac.saveParty(1, restrito, rA, null, { role: 'condutor_1', name: 'Condutor da Unidade' }).length, 1);
  assert.equal((await (await call(6, `/api/rent/rac/reservas/${rA}/partes`)).json()).list.length, 1);
  assert.equal((await (await call(2, `/api/rent/rac/reservas/${rB}/partes`)).json()).list.length, 1);
});

test('181: situação do cliente — sair de "bloqueado" para "em débito" também é desbloquear (só o administrador, com motivo)', () => {
  const c = crm.createCustomer(1, admin, { name: 'Cliente Bloqueado 181', doc: '11144477735' });
  const motivo = pes.saveAux(1, gerente, null, { kind: 'motivo_bloqueio', name: 'Inadimplência 181' });
  pes.setSituation(1, gerente, c.id, { situation: 'bloqueado', block_reason_id: motivo.id, reason: 'cheque devolvido' });
  assert.throws(() => pes.setSituation(1, gerente, c.id, { situation: 'em_debito' }), (e) => e.status === 403, 'quem só analisa crédito não tira o bloqueio manual');
  assert.throws(() => pes.setSituation(1, gerente, c.id, { situation: 'em_debito', reason: 'trocando a situação' }), (e) => e.status === 403);
  assert.equal(db.prepare('SELECT situation FROM customers WHERE id = ?').pluck().get(c.id), 'bloqueado');
  assert.throws(() => pes.setSituation(1, admin, c.id, { situation: 'em_debito' }), /motivo/);
  pes.setSituation(1, admin, c.id, { situation: 'em_debito', reason: 'bloqueio manual retirado' });
  assert.equal(db.prepare('SELECT situation FROM customers WHERE id = ?').pluck().get(c.id), 'em_debito');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'crm.cliente_desbloqueado' AND entity_id = ?").get(String(c.id)));
  // quem analisa crédito continua podendo BLOQUEAR quem está em débito (não é desbloqueio)
  pes.setSituation(1, gerente, c.id, { situation: 'bloqueado', block_reason_id: motivo.id, reason: 'voltou a dever' });
  assert.equal(db.prepare('SELECT situation FROM customers WHERE id = ?').pluck().get(c.id), 'bloqueado');
});

test('181: LGPD — anonimizar apaga endereços e contatos dos condutores do titular e do condutor avulso que virou ele', () => {
  const c = crm.createCustomer(1, admin, { name: 'Titular 181', doc: '39053344705', phone: '65999990003' });
  const outro = crm.createCustomer(1, admin, { name: 'Outro Titular 181', doc: '86288366757' });
  const drv = crm.saveDriver(1, c.id, null, { name: 'Condutor do Titular', cpf: '15350946056' });
  const drvOutro = crm.saveDriver(1, outro.id, null, { name: 'Condutor de Outro', cpf: '71460238001' });
  pes.saveAddress(1, admin, null, { driver_id: drv, street: 'Rua do Condutor', city: 'Cuiabá', state: 'MT' });
  pes.saveContact(1, admin, null, { driver_id: drv, name: 'Esposa do condutor', phone: '65999990004', email: 'esposa@example.com' });
  pes.saveAddress(1, admin, null, { driver_id: drvOutro, street: 'Rua de Outro', city: 'Cuiabá', state: 'MT' });
  pes.saveContact(1, admin, null, { driver_id: drvOutro, name: 'Contato de outro', phone: '65999990005' });
  // condutor avulso que virou cliente
  const av = pes.saveCondutor(1, admin, null, { name: 'Avulso 181', cpf: '98765432100' });
  pes.saveAddress(1, admin, null, { condutor_id: av.id, street: 'Rua do Avulso', city: 'Cuiabá', state: 'MT' });
  pes.saveContact(1, admin, null, { condutor_id: av.id, name: 'Mãe do avulso', phone: '65999990006' });
  const g = pes.generateCustomerFromDriver(1, admin, 'avulso', av.id);

  crm.anonymizeCustomer(1, admin, c.id, 'pedido do titular');
  assert.equal(db.prepare('SELECT COUNT(*) FROM crm_addresses WHERE driver_id = ?').pluck().get(drv), 0, 'endereço do condutor apagado');
  assert.equal(db.prepare('SELECT COUNT(*) FROM crm_contacts WHERE driver_id = ?').pluck().get(drv), 0, 'contato do condutor apagado');
  assert.equal(db.prepare('SELECT COUNT(*) FROM crm_addresses WHERE driver_id = ?').pluck().get(drvOutro), 1, 'condutor de outro titular fica');
  assert.equal(db.prepare('SELECT COUNT(*) FROM crm_contacts WHERE driver_id = ?').pluck().get(drvOutro), 1);
  assert.equal(db.prepare('SELECT COUNT(*) FROM crm_addresses WHERE condutor_id = ?').pluck().get(av.id), 1, 'avulso de outro titular ainda não foi tocado');

  crm.anonymizeCustomer(1, admin, g.customer_id, 'pedido do titular');
  assert.equal(db.prepare('SELECT COUNT(*) FROM crm_addresses WHERE condutor_id = ?').pluck().get(av.id), 0);
  assert.equal(db.prepare('SELECT COUNT(*) FROM crm_contacts WHERE condutor_id = ?').pluck().get(av.id), 0);
  const dump = JSON.stringify([db.prepare('SELECT * FROM crm_addresses').all(), db.prepare('SELECT * FROM crm_contacts').all()]);
  assert.doesNotMatch(dump, /Rua do Condutor|Esposa do condutor|esposa@example\.com|Rua do Avulso|Mãe do avulso/);
});

test('181: reservas — tipo "constructor" não é tipo de reserva; filtro de situação repetido responde sem erro', async () => {
  const a = resv('R181-K', unA);
  for (const kind of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    assert.throws(() => R.setReservationVehicle(1, gerente, a, { kind }), (e) => e.code === 'TIPO', kind);
  }
  assert.equal(db.prepare('SELECT reservation_kind FROM reservation_requests WHERE id = ?').pluck().get(a), null);
  assert.equal((await call(2, `/api/reservas-174/reservas/${a}/veiculo`, { method: 'PUT', body: JSON.stringify({ kind: 'constructor' }) })).status, 400);
  assert.equal(R.setReservationVehicle(1, gerente, a, { kind: 'modelo' }).kind, 'modelo');
  // dado antigo gravado com tipo inválido não sai como tipo
  db.prepare("UPDATE reservation_requests SET reservation_kind = 'constructor' WHERE id = ?").run(a);
  assert.equal(R.queryReservations(1, gerente, {}).list.find((x) => x.id === a).kind, 'grupo');
  const r1 = await call(2, '/api/reservas-174/lista?status=confirmada&status=aprovada');
  assert.equal(r1.status, 200);
  assert.equal((await call(2, '/api/reservas-174/lista?status=constructor')).status, 200);
  assert.ok((await (await call(2, '/api/reservas-174/lista?status=constructor')).json()).list.some((x) => x.id === a), 'situação desconhecida = sem filtro');
});
