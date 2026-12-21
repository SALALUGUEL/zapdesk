// Frente 174 — Reservas: tipo da reserva e veículo separado (conflitos, categoria, Lion bloqueado), mapa de reservas
// com filtros empresa/grupo/modelo/veículo, kanban de entregas e devoluções, exportação CSV/PDF, permissões (403/404),
// isolamento entre empresas e escopo de unidade.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-174r-'));
let db, R, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const atendente = U(2); // reservas.ver/criar por padrão
const semPerm = U(3, 'agent', 1, '["-reservas.ver","-reservas.criar"]');
const outra = U(5, 'admin', 2);
const restrito = U(6, 'agent', 1, '["reservas.ver","reservas.criar"]');
const lion = { type: 'lion' };
const now = () => Math.floor(Date.now() / 1000);
const DAY = 86400;
const isoCuiaba = (ts) => new Date((ts - 4 * 3600) * 1000).toISOString().slice(0, 10);
let cat, cat2, model, model2, v1, v2, v3, vOutra, ent1, ent2, unA, unB;

function resv(code, { status = 'confirmada', start, end, category = cat, modelId = model, unit = null, company = 1 } = {}) {
  return Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, customer_name, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at, start_at, end_at, category_id, model_id, unit_id)
    VALUES (?, ?, ?, ?, '{}', '{}', 'h', 30000, 'user', ?, ?, ?, ?, ?, ?, ?)`).run(company, code, status, `Cliente ${code}`, now(), now(), start, end, category, modelId, unit).lastInsertRowid);
}
function saida(rid, vehicleId, { returned = null, start, end } = {}) {
  db.prepare(`INSERT INTO fleet_uses (company_id, vehicle_id, kind, customer_name, start_date, end_date, returned_at, reservation_id, created_at, updated_at) VALUES (1, ?, 'locacao', 'Cli', ?, ?, ?, ?, ?, ?)`)
    .run(vehicleId, start, end, returned, rid, now(), now());
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  R = await import('../src/reservas-174.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [5, 2], [6, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, c);
  const t = now();
  cat = Number(db.prepare("INSERT INTO vehicle_categories (company_id, code, name) VALUES (1, 'T174A', 'Econômico 174')").run().lastInsertRowid);
  cat2 = Number(db.prepare("INSERT INTO vehicle_categories (company_id, code, name) VALUES (1, 'T174B', 'SUV 174')").run().lastInsertRowid);
  model = Number(db.prepare("INSERT INTO vehicle_models (company_id, category_id, brand, model, units, created_at, updated_at) VALUES (1, ?, 'Fiat', 'Mobi', 3, ?, ?)").run(cat, t, t).lastInsertRowid);
  model2 = Number(db.prepare("INSERT INTO vehicle_models (company_id, category_id, brand, model, units, created_at, updated_at) VALUES (1, ?, 'Jeep', 'Renegade', 1, ?, ?)").run(cat2, t, t).lastInsertRowid);
  const emp = await import('../src/empresas.js');
  ent1 = (emp.defaultEntity(1) || { id: Number(db.prepare("INSERT INTO legal_entities (company_id, razao, cnpj, active, is_default, created_at, updated_at) VALUES (1, 'SAL Matriz', '11222333000181', 1, 1, ?, ?)").run(t, t).lastInsertRowid) }).id;
  ent2 = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, cnpj, active, is_default, created_at, updated_at) VALUES (1, 'SAL Filial', '11444777000161', 1, 0, ?, ?)").run(t, t).lastInsertRowid);
  unA = Number(db.prepare("INSERT INTO units (company_id, entity_id, name, code, active, created_at, updated_at) VALUES (1, ?, 'Cuiabá', 'CBA', 1, ?, ?)").run(ent1, t, t).lastInsertRowid);
  unB = Number(db.prepare("INSERT INTO units (company_id, entity_id, name, code, active, created_at, updated_at) VALUES (1, ?, 'Várzea', 'VG', 1, ?, ?)").run(ent2, t, t).lastInsertRowid);
  const car = (plate, category, model2txt, unit, company = 1) => Number(db.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, category, unit_id, status, created_at, updated_at) VALUES (?, ?, 'Fiat', ?, ?, ?, 'disponivel', ?, ?)").run(company, plate, model2txt, category, unit, t, t).lastInsertRowid);
  v1 = car('AAA1A11', 'Econômico 174', 'Mobi', unA);
  v2 = car('BBB2B22', 'Econômico 174', 'Mobi', unB);
  v3 = car('CCC3C33', 'SUV 174', 'Renegade', unA);
  vOutra = car('DDD4D44', 'Econômico 174', 'Mobi', null, 2);
  // restrito à unidade Cuiabá
  db.prepare('INSERT OR IGNORE INTO user_units (user_id, unit_id) VALUES (6, ?)').run(unA);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (6, 1, 1, 0)').run();
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: atendente.user, 3: semPerm.user, 5: outra.user, 6: restrito.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/reservas-174', R.reservas174Router({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/reservas-174`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });

test('veículo da reserva: por veículo exige placa; separa o carro sem mudar a proposta; conflito e outra categoria recusados', () => {
  const s = now() + 10 * DAY;
  const a = resv('R174-A', { start: s, end: s + 3 * DAY, unit: unA });
  const before = db.prepare('SELECT version, quote_hash, status FROM reservation_requests WHERE id = ?').get(a);
  assert.throws(() => R.setReservationVehicle(1, atendente, a, { kind: 'veiculo' }), /escolha a placa/);
  const disp = R.availableVehicles(1, atendente, { reservation_id: a });
  assert.ok(disp.list.some((v) => v.id === v1 && v.livre));
  assert.ok(!disp.list.some((v) => v.id === v3), 'SUV não aparece na pesquisa da categoria');
  assert.ok(!disp.list.some((v) => v.id === vOutra), 'carro de outra empresa não aparece');
  const out = R.setReservationVehicle(1, atendente, a, { kind: 'veiculo', vehicle_id: v1 });
  assert.equal(out.vehicle.plate, 'AAA1A11');
  assert.equal(out.kind, 'veiculo');
  const after = db.prepare('SELECT version, quote_hash, status FROM reservation_requests WHERE id = ?').get(a);
  assert.deepEqual(after, before, 'proposta, versão e situação não mudam');
  assert.ok(db.prepare("SELECT 1 FROM reservation_events WHERE request_id = ? AND action = 'veiculo_definido'").get(a));
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'reserva.veiculo' AND entity_id = ?").get(String(a)));
  // outra reserva no mesmo período não pega o mesmo carro
  const b = resv('R174-B', { start: s + DAY, end: s + 2 * DAY, unit: unA });
  assert.throws(() => R.setReservationVehicle(1, atendente, b, { vehicle_id: v1 }), (e) => e.code === 'VEICULO_OCUPADO' && e.status === 409);
  const d2 = R.availableVehicles(1, atendente, { reservation_id: b });
  assert.equal(d2.list.find((v) => v.id === v1).livre, false);
  assert.match(d2.list.find((v) => v.id === v1).conflicts[0].texto, /R174-A/);
  // carro de outra categoria: recusado (troca de categoria é outro fluxo)
  assert.throws(() => R.setReservationVehicle(1, atendente, b, { vehicle_id: v3 }), (e) => e.code === 'OUTRA_CATEGORIA');
  // manutenção agendada no período conta como conflito
  db.prepare("INSERT INTO fleet_services (company_id, vehicle_id, kind, status, date, description, created_at, updated_at) VALUES (1, ?, 'revisao', 'agendada', ?, 'Revisão', ?, ?)").run(v2, isoCuiaba(s + DAY), now(), now());
  assert.throws(() => R.setReservationVehicle(1, atendente, b, { vehicle_id: v2 }), /Manutenção agendada/);
  // tirar o carro volta para "por grupo"
  const g = R.setReservationVehicle(1, atendente, a, { kind: 'grupo', vehicle_id: null });
  assert.equal(g.vehicle, null);
});

test('veículo: Lion e quem não tem reservas.criar não definem; outra empresa não acha o pedido; carro já saiu não troca', async () => {
  const s = now() + 20 * DAY;
  const a = resv('R174-C', { start: s, end: s + DAY, unit: unA });
  assert.throws(() => R.setReservationVehicle(1, lion, a, { vehicle_id: v1 }), (e) => e.status === 403);
  const r1 = await call(3, `/reservas/${a}/veiculo`, { method: 'PUT', body: JSON.stringify({ vehicle_id: v1 }) });
  assert.equal(r1.status, 403);
  const r2 = await call(5, `/reservas/${a}/veiculo`, { method: 'PUT', body: JSON.stringify({ vehicle_id: vOutra }) });
  assert.equal(r2.status, 404);
  // carro de outra empresa
  assert.throws(() => R.setReservationVehicle(1, atendente, a, { vehicle_id: vOutra }), (e) => e.status === 404);
  saida(a, v2, { start: isoCuiaba(s), end: isoCuiaba(s + DAY) });
  assert.throws(() => R.setReservationVehicle(1, atendente, a, { vehicle_id: v1 }), (e) => e.code === 'JA_SAIU');
  const r3 = await call(2, `/reservas/${a}/veiculo`, { method: 'PUT', body: JSON.stringify({ vehicle_id: v1 }) });
  assert.equal(r3.status, 409);
});

test('kanban: entregas (aguardando, confirmadas, pendentes, concluídas, canceladas) e devoluções (previstas, aguardando fechamento, concluídas)', () => {
  const t = now();
  const fut = resv('K-CONF', { status: 'confirmada', start: t + 3 * DAY, end: t + 5 * DAY });
  const agu = resv('K-AGU', { status: 'aprovada', start: t + 3 * DAY, end: t + 5 * DAY });
  const pend = resv('K-PEND', { status: 'confirmada', start: t - 3600, end: t + 2 * DAY });
  const canc = resv('K-CANC', { status: 'cancelada', start: t + 2 * DAY, end: t + 4 * DAY });
  const analise = resv('K-ANA', { status: 'solicitada', start: t + 2 * DAY, end: t + 4 * DAY });
  const saiuAberto = resv('K-COM', { status: 'confirmada', start: t - DAY, end: t + 2 * DAY });
  saida(saiuAberto, v1, { start: isoCuiaba(t - DAY), end: isoCuiaba(t + 2 * DAY) });
  const devolvido = resv('K-DEV', { status: 'confirmada', start: t - 2 * DAY, end: t + DAY });
  saida(devolvido, v2, { start: isoCuiaba(t - 2 * DAY), end: isoCuiaba(t + DAY), returned: isoCuiaba(t) });
  const fechado = resv('K-FEC', { status: 'confirmada', start: t - 3 * DAY, end: t + DAY });
  saida(fechado, v3, { start: isoCuiaba(t - 3 * DAY), end: isoCuiaba(t + DAY), returned: isoCuiaba(t) });
  db.prepare(`INSERT INTO rent_closings (company_id, reservation_id, status, returned_at, days_contracted, days_charged, lines_json, charges_cents, credits_cents, net_cents, contracted_cents, paid_cents, sha256, closed_by, closed_at)
    VALUES (1, ?, 'fechado', ?, 3, 3, '[]', 0, 0, 0, 0, 0, 'x', 1, ?)`).run(fechado, t, t);
  const from = isoCuiaba(t - 4 * DAY); const to = isoCuiaba(t + 6 * DAY);
  const ent = R.reservationKanban(1, admin, { filtro: 'entregas', from, to });
  const col = (k, key) => k.columns.find((c) => c.key === key).items.map((x) => x.code);
  assert.ok(col(ent, 'confirmadas').includes('K-CONF'));
  assert.ok(col(ent, 'aguardando').includes('K-AGU'));
  assert.ok(col(ent, 'pendentes').includes('K-PEND'));
  assert.ok(col(ent, 'concluidas').includes('K-COM') && col(ent, 'concluidas').includes('K-DEV'));
  assert.ok(col(ent, 'canceladas').includes('K-CANC'));
  assert.ok(!ent.columns.some((c) => c.items.some((x) => x.code === 'K-ANA')), 'pedido em análise não é reserva no quadro');
  const dev = R.reservationKanban(1, admin, { filtro: 'devolucoes', from, to });
  assert.ok(col(dev, 'previstas').includes('K-COM'));
  assert.ok(col(dev, 'aguardando_fechamento').includes('K-DEV'));
  assert.ok(col(dev, 'concluidas').includes('K-FEC'));
  void pend; void agu; void canc; void analise; void fut;
  // outra empresa não vê nada disso
  const o = R.reservationKanban(2, outra, { filtro: 'entregas', from, to });
  assert.equal(o.columns.reduce((s, c) => s + c.items.length, 0), 0);
});

test('mapa de reservas: linhas por carro e por categoria; filtros empresa, grupo, modelo e veículo', () => {
  const t = now() + 40 * DAY;
  const a = resv('M-1', { start: t, end: t + 2 * DAY, unit: unA });
  R.setReservationVehicle(1, admin, a, { kind: 'veiculo', vehicle_id: v1 });
  resv('M-2', { start: t, end: t + DAY, unit: unB });
  resv('M-3', { start: t, end: t + DAY, unit: unA, category: cat2, modelId: model2 });
  const from = isoCuiaba(t);
  const m = R.reservationMap(1, admin, { from, days: 7 });
  const lane = m.lanes.find((l) => l.kind === 'veiculo' && l.label.startsWith('AAA1A11'));
  assert.ok(lane && lane.items.some((x) => x.code === 'M-1'));
  assert.ok(m.lanes.some((l) => l.kind === 'categoria' && l.items.some((x) => x.code === 'M-2')));
  const codes = (q) => R.reservationMap(1, admin, { from, days: 7, ...q }).lanes.flatMap((l) => l.items.map((x) => x.code));
  assert.deepEqual(codes({ entity_id: ent2 }), ['M-2']);
  assert.ok(codes({ entity_id: ent1 }).includes('M-1') && codes({ entity_id: ent1 }).includes('M-3'));
  assert.deepEqual(codes({ category_id: cat2 }), ['M-3']);
  assert.deepEqual(codes({ model_id: model2 }), ['M-3']);
  assert.deepEqual(codes({ vehicle_id: v1 }), ['M-1']);
  assert.equal(m.dates.length, 7);
});

test('exportação: CSV (separador ;, fórmula neutralizada) e PDF; auditada; sem reservas.ver → 403', async () => {
  const t = now() + 60 * DAY;
  resv('=EXP-1', { start: t, end: t + DAY });
  const from = isoCuiaba(t);
  const csv = await call(1, `/lista.csv?from=${from}&to=${from}`);
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  const raw = Buffer.from(await csv.arrayBuffer());
  assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'BOM para o Excel abrir com acento');
  const body = raw.toString('utf8');
  assert.match(body, /Código;Situação;Cliente/);
  assert.match(body, /'=EXP-1/);
  const pdf = await call(1, `/lista.pdf?from=${from}&to=${from}`);
  assert.equal(pdf.status, 200);
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
  assert.ok(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'reservas.exportadas'").pluck().get() >= 2);
  assert.equal((await call(3, `/lista.csv?from=${from}`)).status, 403);
  assert.equal((await call(3, '/mapa')).status, 403);
  assert.equal((await call(3, '/kanban')).status, 403);
  assert.throws(() => R.reservationMap(1, lion, {}), (e) => e.status === 403);
  const meta = await (await call(2, '/meta')).json();
  assert.ok(meta.entities.length >= 2 && meta.kanban.entregas.pendentes);
});

test('escopo de unidade: restrito vê os pedidos e os carros da sua unidade (e os pedidos sem unidade)', () => {
  const t = now() + 80 * DAY;
  resv('S-CBA', { start: t, end: t + DAY, unit: unA });
  resv('S-VG', { start: t, end: t + DAY, unit: unB });
  resv('S-SEM', { start: t, end: t + DAY });
  const from = isoCuiaba(t);
  const codes = R.queryReservations(1, restrito, { from, to: from }).list.map((x) => x.code).sort();
  assert.deepEqual(codes, ['S-CBA', 'S-SEM']);
  const vg = db.prepare("SELECT id FROM reservation_requests WHERE code = 'S-VG'").pluck().get();
  assert.throws(() => R.setReservationVehicle(1, restrito, vg, { vehicle_id: v1 }), (e) => e.status === 404);
  const cba = db.prepare("SELECT id FROM reservation_requests WHERE code = 'S-CBA'").pluck().get();
  assert.throws(() => R.setReservationVehicle(1, restrito, cba, { vehicle_id: v2 }), (e) => e.status === 404, 'carro de outra unidade');
  const disp = R.availableVehicles(1, restrito, { reservation_id: cba });
  assert.ok(disp.list.every((v) => v.unit_id === unA));
});
