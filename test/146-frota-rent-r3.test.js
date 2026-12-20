// Frente 146 (SAL FLEET/RENT r3, migração 146_reserva_contrato_publico):
//  1) previsão de término da OS (expected_return) no calendário da Frota e auditoria de/para;
//  2) remarcar manutenção agendada pelo calendário (permissão, escopo de unidade, conflito, auditoria);
//  3) contrato público → pedido de reserva "Aguardando análise" (HUMAN_ONLY, cliente ligado, vigência, unidade, auditoria);
//  4) "Desfazer" no funil do CRM (mesma rota auditada) e ação opcional no dsToast. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f146-'));
let db, f, cal, rv, crm, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const frotista = U(2, 'agent', 1, '["frota.editar"]');
const atendente = U(3); // padrão: vê a frota, cria reservas
const oficina = U(4, 'agent', 1, '["manutencao.ver","manutencao.editar"]');
const outra = U(5, 'admin', 2);
const restrito = U(6, 'agent', 1, '["frota.editar","licitacoes.ver","licitacoes.editar"]');
const licitante = U(7, 'agent', 1, '["licitacoes.ver","licitacoes.editar"]');
const soVeLic = U(8, 'agent', 1, '["licitacoes.ver"]');
const lion = { type: 'lion' };
const day = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
let unitA, unitB, c1, c2, c3, cOutra, catId, modelId, orgao, orgaoOutra, conVig, conSem, conEnc, conOutra;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  f = await import('../src/frota/store.js');
  cal = await import('../src/frota/calendario.js');
  rv = await import('../src/licitacoes/reserva.js');
  crm = await import('../src/crm/customers.js');
  const { frotaRouter } = await import('../src/frota/routes.js');
  const { manutencaoRouter } = await import('../src/frota/ordens.js');
  const { licitacoesRouter } = await import('../src/licitacoes/routes.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2], [6, 1], [7, 1], [8, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `f146u${id}`, c);
  const unit = (name) => Number(db.prepare('INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, ?, 1, 0, 0)').run(name).lastInsertRowid);
  unitA = unit('Centro'); unitB = unit('Aeroporto');
  db.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (6, ?)').run(unitA);
  db.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (6, 1, 1, 0)').run();
  c1 = f.createVehicle(1, admin, { plate: 'RTA1A11', brand: 'Fiat', model: 'Mobi', category: 'Econômico', unit_id: unitA, km: 1000 });
  c2 = f.createVehicle(1, admin, { plate: 'RTB2B22', brand: 'Fiat', model: 'Argo', category: 'Econômico', unit_id: unitB, km: 2000 });
  c3 = f.createVehicle(1, admin, { plate: 'RTC3C33', brand: 'Jeep', model: 'Renegade', category: 'SUV', unit_id: unitA, km: 3000 });
  cOutra = f.createVehicle(2, outra, { plate: 'OUT1R46', brand: 'VW', model: 'Gol', category: 'Econômico' });
  // Tabela de preços (Comercial) para a cotação do pedido
  catId = Number(db.prepare("INSERT INTO vehicle_categories (company_id, code, name, active, position, daily_cents) VALUES (1, 'F146', 'Frota 146', 1, 0, 10000)").run().lastInsertRowid);
  modelId = Number(db.prepare("INSERT INTO vehicle_models (company_id, category_id, brand, model, year, daily_cents, units, active, created_at, updated_at) VALUES (1, ?, 'Fiat', 'Cronos', 2025, 12000, 3, 1, 0, 0)").run(catId).lastInsertRowid);
  db.prepare("INSERT INTO km_prices (company_id, category_id, model_id, package, price_cents) VALUES (1, ?, 0, '100', 1500)").run(catId);
  // órgão = cliente PJ do CRM
  const cust = (cid, name, doc, type = 'pj') => Number(db.prepare('INSERT INTO customers (company_id, type, name, doc, phone, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0)').run(cid, type, name, doc, '6533330000').lastInsertRowid);
  orgao = cust(1, 'Secretaria de Saúde de MT', '04441389000161');
  orgaoOutra = cust(2, 'Prefeitura Outra', '11222333000181');
  const con = (cid, organ, status, customer, start, end) => Number(db.prepare('INSERT INTO gov_contracts (company_id, organ, number, status, customer_id, start_date, end_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0)').run(cid, organ, `${organ.slice(0, 3)}-146`, status, customer, start, end).lastInsertRowid);
  const d = day();
  conVig = con(1, 'Secretaria de Saúde de MT', 'vigente', orgao, addDays(d, -30), addDays(d, 300));
  conSem = con(1, 'Câmara Municipal', 'vigente', null, addDays(d, -30), addDays(d, 300));
  conEnc = con(1, 'Detran', 'encerrado', orgao, addDays(d, -400), addDays(d, -10));
  conOutra = con(2, 'Prefeitura Outra', 'vigente', orgaoOutra, addDays(d, -30), addDays(d, 300));
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: frotista.user, 3: atendente.user, 4: oficina.user, 5: outra.user, 6: restrito.user, 7: licitante.user, 8: soVeLic.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/frota', frotaRouter({ auth }));
  app.use('/api/manutencao', manutencaoRouter({ auth }));
  app.use('/api/licitacoes', licitacoesRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) } });
const json = (o) => JSON.stringify(o);
const audits = (action) => db.prepare('SELECT * FROM audit_log WHERE action = ? ORDER BY id').all(action);
const novaOS = (vid, prev, started) => Number(db.prepare(`INSERT INTO fleet_work_orders (company_id, number, vehicle_id, plate, kind, status, problem, opened_date, started_date, expected_return, created_by, created_at, updated_at)
  VALUES (1, (SELECT COALESCE(MAX(number), 0) + 1 FROM fleet_work_orders WHERE company_id = 1), ?, (SELECT plate FROM fleet_vehicles WHERE id = ?), 'corretiva', 'em_execucao', 'Barulho no motor', ?, ?, ?, 1, 0, 0)`).run(vid, vid, started, started, prev).lastInsertRowid);
const agendada = (vid, date, cid = 1) => Number(db.prepare("INSERT INTO fleet_services (company_id, vehicle_id, kind, status, date, created_at, updated_at) VALUES (?, ?, 'revisao', 'agendada', ?, 0, 0)").run(cid, vid, date).lastInsertRowid);

// ======================================================================= 1) previsão de término da OS no calendário
test('calendário: OS em execução ocupa o carro até a previsão; sem previsão até hoje ("sem previsão"); previsão vencida = atrasada até hoje', async () => {
  const d = day();
  const comPrev = novaOS(c1.id, addDays(d, 4), addDays(d, -2));
  const semPrev = novaOS(c2.id, null, addDays(d, -1));
  const vencida = novaOS(c3.id, addDays(d, -1), addDays(d, -5));
  const x = await (await call(3, `/api/frota/calendario?from=${d}&days=10`)).json();
  const ev = (vid, woId) => x.vehicles.find((v) => v.id === vid).events.find((e) => e.detail?.work_order_id === woId);
  const a = ev(c1.id, comPrev);
  assert.equal(a.end, addDays(d, 4)); assert.equal(a.starts_before, true); assert.equal(a.late, false);
  assert.match(a.label, /previsão \d{2}\/\d{2}\/\d{4}/); assert.equal(a.detail.expected_return, addDays(d, 4));
  const b = ev(c2.id, semPrev);
  assert.equal(b.end, d); assert.equal(b.no_forecast, true); assert.match(b.label, /sem previsão/);
  const c = ev(c3.id, vencida);
  assert.equal(c.end, d); assert.equal(c.late, true); assert.match(c.label, /previsão era/);
  // o carro conta em manutenção na categoria até a previsão
  const eco = x.categories.find((g) => g.name === 'Econômico');
  assert.equal(eco.cells.find((k) => k.date === addDays(d, 3)).manutencao, 1);
  assert.equal(eco.cells.find((k) => k.date === addDays(d, 5)).manutencao, 0);
  assert.match(x.note, /previsão de término/);
  db.prepare("UPDATE fleet_work_orders SET status = 'concluida' WHERE id IN (?, ?, ?)").run(comPrev, semPrev, vencida);
});

test('previsão de término: só quem edita a OS altera; auditada com de/para; o Lion não mexe', async () => {
  const d = day();
  const wo = novaOS(c1.id, null, d);
  let r = await call(3, `/api/manutencao/os/${wo}`, { method: 'PUT', body: json({ expected_return: addDays(d, 3) }) });
  assert.equal(r.status, 403); // atendente padrão não edita OS
  r = await call(2, `/api/manutencao/os/${wo}`, { method: 'PUT', body: json({ expected_return: addDays(d, 3) }) });
  assert.equal(r.status, 403); // frota.editar não basta
  r = await call(4, `/api/manutencao/os/${wo}`, { method: 'PUT', body: json({ expected_return: addDays(d, 3) }) });
  assert.equal(r.status, 200, await r.clone().text());
  const a = audits('manutencao.os_editada').at(-1);
  assert.deepEqual(JSON.parse(a.detail).previsao, { de: null, para: addDays(d, 3) });
  r = await call(4, `/api/manutencao/os/${wo}`, { method: 'PUT', body: json({ expected_return: '' }) }); // volta a "sem previsão"
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(audits('manutencao.os_editada').at(-1).detail).previsao, { de: addDays(d, 3), para: null });
  r = await call(5, `/api/manutencao/os/${wo}`, { method: 'PUT', body: json({ expected_return: addDays(d, 3) }) });
  assert.equal(r.status, 404); // outra empresa
  const { updateOrder } = await import('../src/frota/ordens.js');
  assert.throws(() => updateOrder(1, lion, wo, { expected_return: addDays(d, 2) }), { code: 'SEM_PERMISSAO' });
  // o calendário diz quem pode alterar
  assert.equal((await (await call(4, `/api/frota/calendario?from=${d}&days=3`)).json()).can_os_edit, true);
  assert.equal((await (await call(2, `/api/frota/calendario?from=${d}&days=3`)).json()).can_os_edit, false);
  db.prepare("UPDATE fleet_work_orders SET status = 'concluida' WHERE id = ?").run(wo);
});

// ======================================================================= 2) remarcar manutenção agendada
test('remarcar: só manutenção agendada é móvel no calendário; locação/reserva com cliente não', async () => {
  const d = day();
  const s = agendada(c1.id, addDays(d, 2));
  db.prepare("INSERT INTO fleet_uses (company_id, vehicle_id, kind, customer_name, start_date, end_date, created_at, updated_at) VALUES (1, ?, 'reserva', 'Cliente Reserva', ?, ?, 0, 0)").run(c1.id, addDays(d, 6), addDays(d, 7));
  const x = await (await call(2, `/api/frota/calendario?from=${d}&days=10`)).json();
  assert.equal(x.can_move, true);
  const v = x.vehicles.find((y) => y.id === c1.id);
  assert.equal(v.events.find((e) => e.detail?.service_id === s).movable, true);
  assert.ok(!v.events.find((e) => e.kind === 'reserva').movable);
  // quem só vê a frota não remarca
  assert.equal((await (await call(3, `/api/frota/calendario?from=${d}&days=3`)).json()).can_move, false);
});

test('remarcar: muda a data, audita de/para; data passada, origem desatualizada e situação conferidas', async () => {
  const d = day();
  const s = db.prepare("SELECT id FROM fleet_services WHERE vehicle_id = ? AND status = 'agendada'").pluck().get(c1.id);
  let r = await call(2, `/api/frota/servicos/${s}/remarcar`, { method: 'PUT', body: json({ date: addDays(d, 3), from: addDays(d, 2) }) });
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal((await r.json()).date, addDays(d, 3));
  assert.equal(db.prepare('SELECT date FROM fleet_services WHERE id = ?').pluck().get(s), addDays(d, 3));
  const a = JSON.parse(audits('frota.manutencao_remarcada').at(-1).detail);
  assert.deepEqual([a.service, a.de, a.para, a.forcado], [s, addDays(d, 2), addDays(d, 3), undefined]);
  assert.equal(Number(audits('frota.manutencao_remarcada').at(-1).actor_id), 2);
  // outra pessoa já tinha mudado: a origem não bate
  r = await call(2, `/api/frota/servicos/${s}/remarcar`, { method: 'PUT', body: json({ date: addDays(d, 4), from: addDays(d, 2) }) });
  assert.equal(r.status, 409); assert.equal((await r.json()).code, 'MUDOU');
  r = await call(2, `/api/frota/servicos/${s}/remarcar`, { method: 'PUT', body: json({ date: addDays(d, -1) }) });
  assert.equal(r.status, 400); assert.equal((await r.json()).code, 'DATA_PASSADA');
  r = await call(2, `/api/frota/servicos/${s}/remarcar`, { method: 'PUT', body: json({ date: 'ontem' }) });
  assert.equal(r.status, 400);
  const feita = Number(db.prepare("INSERT INTO fleet_services (company_id, vehicle_id, kind, status, date, created_at, updated_at) VALUES (1, ?, 'corretiva', 'feita', ?, 0, 0)").run(c1.id, addDays(d, -3)).lastInsertRowid);
  r = await call(2, `/api/frota/servicos/${feita}/remarcar`, { method: 'PUT', body: json({ date: addDays(d, 1) }) });
  assert.equal(r.status, 409); assert.equal((await r.json()).code, 'SITUACAO_INVALIDA');
});

test('remarcar: conflito conferido no servidor (reserva do carro no dia); só remarca com forcar, auditado com o conflito', async () => {
  const d = day();
  const s = db.prepare("SELECT id FROM fleet_services WHERE vehicle_id = ? AND status = 'agendada'").pluck().get(c1.id);
  let r = await call(2, `/api/frota/servicos/${s}/remarcar`, { method: 'PUT', body: json({ date: addDays(d, 6), from: addDays(d, 3) }) });
  assert.equal(r.status, 409);
  const e = await r.json();
  assert.equal(e.code, 'CONFLITO'); assert.match(e.error, /Cliente Reserva/);
  assert.equal(db.prepare('SELECT date FROM fleet_services WHERE id = ?').pluck().get(s), addDays(d, 3), 'não mudou');
  r = await call(2, `/api/frota/servicos/${s}/remarcar`, { method: 'PUT', body: json({ date: addDays(d, 6), from: addDays(d, 3), forcar: true }) });
  assert.equal(r.status, 200);
  const a = JSON.parse(audits('frota.manutencao_remarcada').at(-1).detail);
  assert.equal(a.forcado, true); assert.ok(a.conflitos.some((t) => /Cliente Reserva/.test(t)));
  // a própria manutenção não conta como conflito; outra manutenção agendada no mesmo dia, sim
  const s2 = agendada(c1.id, addDays(d, 8));
  r = await call(2, `/api/frota/servicos/${s2}/remarcar`, { method: 'PUT', body: json({ date: addDays(d, 6) }) });
  assert.equal(r.status, 409);
  r = await call(2, `/api/frota/servicos/${s2}/remarcar`, { method: 'PUT', body: json({ date: addDays(d, 9) }) });
  assert.equal(r.status, 200);
});

test('remarcar: sem frota.editar = 403; restrito fora da unidade e outra empresa = 404; Lion nunca', async () => {
  const d = day();
  const s2 = agendada(c2.id, addDays(d, 2)); // carro da unidade B
  let r = await call(3, `/api/frota/servicos/${s2}/remarcar`, { method: 'PUT', body: json({ date: addDays(d, 3) }) });
  assert.equal(r.status, 403);
  r = await call(6, `/api/frota/servicos/${s2}/remarcar`, { method: 'PUT', body: json({ date: addDays(d, 3) }) });
  assert.equal(r.status, 404);
  assert.throws(() => cal.rescheduleService(1, restrito, s2, { date: addDays(d, 3) }), { status: 404 });
  r = await call(5, `/api/frota/servicos/${s2}/remarcar`, { method: 'PUT', body: json({ date: addDays(d, 3) }) });
  assert.equal(r.status, 404);
  assert.throws(() => cal.rescheduleService(1, lion, s2, { date: addDays(d, 3) }), { code: 'SEM_PERMISSAO' });
  const sOutra = agendada(cOutra.id, addDays(d, 2), 2);
  assert.throws(() => cal.rescheduleService(1, admin, sOutra, { date: addDays(d, 3) }), { status: 404 });
  // restrito remarca o carro da sua unidade
  const s3 = agendada(c3.id, addDays(d, 2));
  r = await call(6, `/api/frota/servicos/${s3}/remarcar`, { method: 'PUT', body: json({ date: addDays(d, 4) }) });
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal(db.prepare('SELECT date FROM fleet_services WHERE id = ?').pluck().get(sOutra), addDays(d, 2));
});

// ======================================================================= 3) contrato público → pedido de reserva
const corpo = (extra = {}) => ({ model_id: modelId, category_id: catId, km_package: '100', start_date: addDays(day(), 5), start_time: '09:00', end_date: addDays(day(), 8), end_time: '09:00', ...extra });

test('gerar reserva: opções do contrato (cliente ligado, modelos, pacotes) e bloqueios explicados', async () => {
  let r = await call(7, `/api/licitacoes/contratos/${conVig}/reserva`);
  assert.equal(r.status, 200, await r.clone().text());
  const o = await r.json();
  assert.equal(o.can_generate, true); assert.equal(o.customer.id, orgao);
  assert.ok(o.models.some((m) => m.id === modelId && m.category_id === catId));
  assert.ok(o.km_packages.some((k) => k.value === 'livre'));
  assert.equal(o.unit_required, false);
  const sem = await (await call(7, `/api/licitacoes/contratos/${conSem}/reserva`)).json();
  assert.equal(sem.can_generate, false); assert.match(sem.blocker, /Ligue o órgão/);
  const enc = await (await call(7, `/api/licitacoes/contratos/${conEnc}/reserva`)).json();
  assert.equal(enc.can_generate, false); assert.match(enc.blocker, /vigente/);
  assert.equal((await (await call(6, `/api/licitacoes/contratos/${conVig}/reserva`)).json()).unit_required, true);
});

test('gerar reserva: cria pedido "Aguardando análise" com cliente = órgão e referência ao contrato; auditado; nada de locação', async () => {
  const antes = { usos: db.prepare('SELECT COUNT(*) FROM fleet_uses').pluck().get(), contratos: db.prepare('SELECT COUNT(*) FROM contracts').pluck().get() };
  const r = await call(7, `/api/licitacoes/contratos/${conVig}/reserva`, { method: 'POST', body: json(corpo({ notes: 'Motorista da secretaria', unit_id: unitB })) });
  assert.equal(r.status, 200, await r.clone().text());
  const out = await r.json();
  assert.equal(out.reservation.status, 'solicitada');
  const row = db.prepare('SELECT * FROM reservation_requests WHERE id = ?').get(out.reservation.id);
  assert.equal(row.company_id, 1); assert.equal(row.customer_id, orgao); assert.equal(row.gov_contract_id, conVig); assert.equal(row.unit_id, unitB);
  assert.equal(row.customer_name, 'Secretaria de Saúde de MT'); assert.equal(row.customer_doc, '04441389000161');
  assert.equal(row.category_id, catId); assert.equal(row.model_id, modelId); assert.equal(row.created_by_type, 'user'); assert.equal(row.created_by_id, '7');
  assert.equal(row.start_at, Date.parse(`${addDays(day(), 5)}T09:00:00-04:00`) / 1000);
  assert.match(row.notes, /contrato público/); assert.match(row.notes, /Motorista da secretaria/);
  assert.equal(row.approved_by, null);
  const a = audits('contrato_publico.reserva_gerada').at(-1);
  assert.equal(Number(a.entity_id), conVig); assert.equal(Number(a.actor_id), 7); assert.equal(JSON.parse(a.detail).reserva, row.id);
  assert.ok(audits('reserva.criado').some((x) => Number(x.entity_id) === row.id));
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_uses').pluck().get(), antes.usos, 'não cria saída de carro');
  assert.equal(db.prepare('SELECT COUNT(*) FROM contracts').pluck().get(), antes.contratos, 'não cria contrato definitivo');
  assert.equal(out.reservations[0].code, row.code);
  assert.equal(rv.reservationsOf(1, conVig).length, 1);
});

test('gerar reserva: sem cliente ligado, contrato não vigente, fora da vigência, modelo de outra categoria e período inválido', async () => {
  const d = day();
  const err = async (id, body, status, code) => { const r = await call(7, `/api/licitacoes/contratos/${id}/reserva`, { method: 'POST', body: json(body) }); assert.equal(r.status, status, await r.clone().text()); assert.equal((await r.json()).code, code); };
  await err(conSem, corpo(), 409, 'SEM_CLIENTE');
  await err(conEnc, corpo(), 409, 'CONTRATO_NAO_VIGENTE');
  await err(conVig, corpo({ start_date: addDays(d, -40) }), 400, 'FORA_DA_VIGENCIA');
  await err(conVig, corpo({ end_date: addDays(d, 400) }), 400, 'FORA_DA_VIGENCIA');
  await err(conVig, corpo({ end_date: addDays(d, 5), end_time: '08:00' }), 400, 'PERIODO_INVALIDO');
  await err(conVig, corpo({ start_time: '25:00' }), 400, 'HORA_INVALIDA');
  await err(conVig, corpo({ category_id: catId + 999 }), 400, 'MODELO_INVALIDO');
  await err(conVig, corpo({ km_package: '' }), 400, 'PACOTE_KM_INVALIDO');
  // cliente anonimizado (LGPD) conta como sem cliente
  db.prepare('UPDATE customers SET anonymized_at = 1 WHERE id = ?').run(orgao);
  await err(conVig, corpo(), 409, 'SEM_CLIENTE');
  db.prepare('UPDATE customers SET anonymized_at = NULL WHERE id = ?').run(orgao);
});

test('gerar reserva: permissão (licitacoes.editar, só pessoas), Lion nunca, outra empresa 404, restrito escolhe uma das suas unidades', async () => {
  let r = await call(8, `/api/licitacoes/contratos/${conVig}/reserva`, { method: 'POST', body: json(corpo()) });
  assert.equal(r.status, 403); // só vê licitações
  r = await call(8, `/api/licitacoes/contratos/${conVig}/reserva`);
  assert.equal(r.status, 403);
  r = await call(3, `/api/licitacoes/contratos/${conVig}/reserva`, { method: 'POST', body: json(corpo()) });
  assert.equal(r.status, 403); // atendente cria reserva, mas não mexe em licitação
  assert.throws(() => rv.generateReservation(1, lion, conVig, corpo()), { code: 'SEM_PERMISSAO' });
  assert.throws(() => rv.reservationOptions(1, lion, conVig), { code: 'SEM_PERMISSAO' });
  const { HUMAN_ONLY } = await import('../src/core/permissions.js');
  assert.ok(HUMAN_ONLY.has('licitacoes.editar'));
  r = await call(5, `/api/licitacoes/contratos/${conVig}/reserva`, { method: 'POST', body: json(corpo()) });
  assert.equal(r.status, 404); // contrato de outra empresa
  assert.throws(() => rv.generateReservation(2, outra, conVig, corpo()), { status: 404 });
  r = await call(6, `/api/licitacoes/contratos/${conVig}/reserva`, { method: 'POST', body: json(corpo()) });
  assert.equal(r.status, 400); assert.equal((await r.json()).code, 'UNIDADE_OBRIGATORIA');
  r = await call(6, `/api/licitacoes/contratos/${conVig}/reserva`, { method: 'POST', body: json(corpo({ unit_id: unitB })) });
  assert.equal(r.status, 404);
  r = await call(6, `/api/licitacoes/contratos/${conVig}/reserva`, { method: 'POST', body: json(corpo({ unit_id: unitA })) });
  assert.equal(r.status, 200, await r.clone().text());
  // escopo: o restrito só vê, no contrato, os pedidos das suas unidades (o da unidade B fica de fora)
  const meus = (await (await call(6, `/api/licitacoes/contratos/${conVig}/reserva`)).json()).reservations;
  assert.equal(meus.length, 1);
  assert.equal(db.prepare('SELECT unit_id FROM reservation_requests WHERE id = ?').pluck().get(meus[0].id), unitA);
  assert.equal((await (await call(7, `/api/licitacoes/contratos/${conVig}/reserva`)).json()).reservations.length, 2);
  // a outra empresa gera no contrato dela, com o cliente dela, sem enxergar os da empresa 1
  const o = await (await call(5, `/api/licitacoes/contratos/${conOutra}/reserva`)).json();
  assert.equal(o.customer.id, orgaoOutra); assert.ok(!o.models.some((m) => m.id === modelId)); assert.equal(o.reservations.length, 0);
});

// ======================================================================= 4) Desfazer no funil + ação no dsToast
test('desfazer no funil: volta a etapa pela mesma gravação auditada (inclusive voltar para Perdido com o motivo já gravado)', () => {
  const oid = crm.saveOpportunity(1, admin, null, { customer_id: orgao, title: 'Frota para a secretaria', stage: 'novo' });
  crm.saveOpportunity(1, admin, oid, { stage: 'perdido', lost_reason: 'Preço' });
  crm.saveOpportunity(1, admin, oid, { stage: 'proposta' });  // moveu
  crm.saveOpportunity(1, admin, oid, { stage: 'perdido' });   // desfazer: o que o botão manda (só a etapa)
  const o = db.prepare('SELECT stage, lost_reason FROM opportunities WHERE id = ?').get(oid);
  assert.deepEqual(o, { stage: 'perdido', lost_reason: 'Preço' });
  const trilha = audits('crm.oportunidade_etapa').filter((a) => Number(a.entity_id) === oid).map((a) => JSON.parse(a.detail));
  assert.deepEqual(trilha.map((t) => [t.de, t.para]), [['novo', 'perdido'], ['perdido', 'proposta'], ['proposta', 'perdido']]);
});

test('telas: dsToast aceita ação opcional (retrocompatível); funil com Desfazer ~8 s; calendário arrasta só manutenção; sem handler inline', () => {
  const ds = fs.readFileSync('public/ds.js', 'utf8');
  assert.match(ds, /opts\.acao && opts\.acao\.texto && typeof opts\.acao\.fn === 'function'/);
  assert.match(ds, /d\.matches\(':modal'\)/); // aviso dentro do diálogo modal do topo: o Desfazer clica mesmo com a tela aberta
  const ux = fs.readFileSync('public/comercial-ux.js', 'utf8');
  assert.match(ux, /window\.cxFunilDesfazer = /); assert.match(ux, /DESFAZER_MS = 8000/); assert.match(ux, /\/api\/crm\/opportunities\/\$\{id\}`, \{ method: 'PUT', body: \{ stage: antes \} \}/);
  const app = fs.readFileSync('public/app.js', 'utf8');
  assert.match(app, /window\.cxFunilDesfazer\?\.\(s, antes, after\)/);
  assert.match(app, /window\.lcReserva\?\.\(c, \$\('#lcConRes'\)\)/);
  const r2 = fs.readFileSync('public/frota-r2.js', 'utf8');
  assert.match(r2, /e\.movable && e\.kind === 'manutencao' && \(\(c\.data\?\.can_move && e\.detail\?\.service_id\)/); // 148: + OS aprovada (can_os_move)
  assert.match(r2, /\/remarcar`/); assert.match(r2, /data-cal-remarcar/);
  const lic = fs.readFileSync('public/licitacoes-tender.js', 'utf8');
  for (const [nome, src] of [['ds', ds], ['comercial-ux', ux], ['frota-r2', r2], ['licitacoes-tender', lic]]) {
    assert.doesNotMatch(src, /\son(click|change|submit|input|load|error)\s*=\s*["']/i, `${nome}: handler inline (CSP)`);
    assert.doesNotMatch(src, /document\.write\(/, `${nome}: document.write (CSP)`);
  }
  const html = fs.readFileSync('public/index.html', 'utf8');
  assert.match(html, /href="\/css\/frota-r3\.css"/);
  assert.match(fs.readFileSync('src/server.js', 'utf8'), /href="\/css\/frota-r3\.css\?v=/);
});
