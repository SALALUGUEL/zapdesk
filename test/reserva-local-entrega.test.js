// Local de entrega/retirada no pedido de reserva (Missão 074, migração 074 em src/lion/reservations.js)
// e as sugestões da logística a partir dele (src/frota/logistica.js).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-reserva-local-'));

let db, cat, res, f, ck, lg, perms, routes, server, base;
const U = (id, role, company_id, permissions = '[]', name = `U${id}`) => ({ type: 'user', user: { id, name, role, company_id, permissions } });
const agent = U(2, 'agent', 1, '[]', 'Atendente');
const manager = U(3, 'agent', 1, '["reservas.aprovar","pagamentos.liberar","docs.validar","contratos.emitir","frota.editar"]', 'Gerente');
const gestorLog = U(4, 'agent', 1, '["logistica.ver","logistica.gerenciar"]', 'Logística');
const outra = U(5, 'admin', 2, '[]', 'Admin da outra');
const lion = { type: 'lion' };
const day = 86400;
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const T0 = Math.floor(Date.parse(`${new Date(Date.now() - 4 * 3600 * 1000 + 2 * day * 1000).toISOString().slice(0, 10)}T13:00:00Z`) / 1000); // daqui a 2 dias, 09:00 em Cuiabá
let modelId; let unitA; let unitB; let unitOutra; let plateN = 0;

const novoPedido = (extra = {}) => res.createRequest(1, agent, { customer_name: 'Cliente Entrega', customer_phone: '65999990000', model_id: modelId, start_at: T0, end_at: T0 + 3 * day, km_package: '300', ...extra });
const aprovado = (extra = {}) => { const r = novoPedido(extra); return res.decide(1, manager, r.id, 'aprovar', 'ok, conferido'); };
const car = () => f.createVehicle(1, manager, { plate: `QLE${plateN++}A${String(10 + plateN).slice(-2)}`, brand: 'Fiat', model: 'Mobi', km: 10000, category: 'Popular' });
const sugestoes = (rid) => lg.suggestions(1, gestorLog, { from: today(), days: 7 }).list.filter((s) => s.reservation_id === rid);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  cat = await import('../src/lion/catalog.js');
  res = await import('../src/lion/reservations.js');
  f = await import('../src/frota/store.js');
  ck = await import('../src/frota/checkout.js');
  lg = await import('../src/frota/logistica.js');
  perms = await import('../src/core/permissions.js');
  routes = await import('../src/lion/routes.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const u of [agent, manager, gestorLog, outra]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(u.user.id, u.user.name, `u${u.user.id}`, u.user.role, u.user.company_id);
  const popular = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get();
  modelId = cat.saveModel(1, null, { category_id: popular.id, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 50 });
  cat.saveKmPrices(1, popular.id, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
  const unit = (cid, name) => Number(db.prepare('INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (?, ?, 1, 0, 0)').run(cid, name).lastInsertRowid);
  unitA = unit(1, 'Loja Centro'); unitB = unit(1, 'Loja Aeroporto'); unitOutra = unit(2, 'Loja da Outra');

  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 2: agent.user, 5: outra.user };
  const auth = (req, res2, next) => { const u = users[req.get('x-user')]; if (!u) return res2.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/lion', routes.lionRouter({ auth, sendText: async () => {}, recordOutgoing: () => {} }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (user, url, body) => fetch(base + url, { method: body ? 'PUT' : 'GET', headers: { 'x-user': String(user), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });

test('migração 074 só acrescenta colunas; pedido antigo continua sem local', () => {
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '074_reserva_local_entrega'").get());
  const cols = db.prepare('PRAGMA table_info(reservation_requests)').all().map((c) => c.name);
  for (const c of res.LOCAL_COLUMNS) assert.ok(cols.includes(c), c);
  const r = novoPedido();
  const d = res.requestDetail(1, r.id);
  assert.equal(d.local.filled, false);
  assert.equal(d.local.pickup.mode, null);
  assert.deepEqual(d.local_units.map((u) => u.name).sort(), ['Loja Aeroporto', 'Loja Centro'], 'só as unidades da empresa');
});

test('campos: modo, unidade, endereço, referência, mapa, horário e taxa informada; validações', () => {
  const r = novoPedido({ pickup_mode: 'endereco', pickup_address: 'Rua das Flores, 100 - Centro', pickup_unit_id: unitA, delivery_fee: '50,00' });
  assert.equal(r.pickup_mode, 'endereco', 'o atendente já pode informar ao criar');
  assert.equal(r.delivery_fee_cents, 5000);
  const d = res.updateLocal(1, agent, r.id, {
    pickup_reference: 'Portão azul', pickup_map_url: 'https://maps.google.com/?q=-15.6,-56.1', pickup_time: '8:30',
    return_mode: 'loja', return_unit_id: unitB, local_notes: 'Ligar antes',
  });
  assert.equal(d.local.pickup.mode_label, 'Entrega no endereço do cliente');
  assert.equal(d.local.pickup.unit_name, 'Loja Centro');
  assert.equal(d.local.pickup.time, '08:30');
  assert.equal(d.local.pickup.reference, 'Portão azul');
  assert.equal(d.local.return.mode_label, 'Devolução na loja/unidade');
  assert.equal(d.local.return.unit_name, 'Loja Aeroporto');
  assert.equal(d.local.delivery_fee_label, 'R$ 50,00');
  assert.equal(d.total_cents, r.total_cents, 'a taxa informada não entra no total calculado');
  assert.ok(d.events.some((e) => e.action === 'local_alterado' && /Entrega no endereço/.test(e.justification)));

  assert.throws(() => res.updateLocal(1, agent, r.id, { pickup_mode: 'drone' }), { code: 'MODO_INVALIDO' });
  assert.throws(() => res.updateLocal(1, agent, r.id, { return_mode: 'endereco' }), { code: 'ENDERECO_OBRIGATORIO' });
  assert.throws(() => res.updateLocal(1, agent, r.id, { pickup_address: '', pickup_map_url: '' }), { code: 'ENDERECO_OBRIGATORIO' });
  assert.throws(() => res.updateLocal(1, agent, r.id, { pickup_map_url: 'javascript:alert(1)' }), { code: 'MAPA_INVALIDO' });
  assert.throws(() => res.updateLocal(1, agent, r.id, { pickup_time: '25:00' }), { code: 'HORARIO_INVALIDO' });
  assert.throws(() => res.updateLocal(1, agent, r.id, { delivery_fee: '-3' }), { code: 'TAXA_INVALIDA' });
  assert.throws(() => res.updateLocal(1, agent, r.id, { pickup_unit_id: unitOutra }), { code: 'UNIDADE_INVALIDA' }, 'unidade de outra empresa');
  // só endereço pelo link do mapa também vale
  assert.equal(res.updateLocal(1, agent, r.id, { return_mode: 'endereco', return_map_url: 'https://maps.app.goo.gl/abc' }).local.return.mode, 'endereco');
  // nada mudou = nenhum evento novo
  const n = res.requestDetail(1, r.id).events.length;
  res.updateLocal(1, agent, r.id, { pickup_time: '08:30' });
  assert.equal(res.requestDetail(1, r.id).events.length, n);
});

test('o Lion não registra local (não há ferramenta de edição de pedido para ele) e não aprova nada', () => {
  const r = novoPedido();
  assert.throws(() => res.updateLocal(1, lion, r.id, { pickup_mode: 'loja' }), (e) => e instanceof perms.PermissionError);
  const pelo = res.createRequest(1, lion, { customer_name: 'Pelo Lion', model_id: modelId, start_at: T0, end_at: T0 + day, km_package: '300', pickup_mode: 'endereco', pickup_address: 'Rua X' });
  assert.equal(pelo.pickup_mode, null, 'campos de local enviados pelo Lion são ignorados');
  assert.equal(pelo.status, 'solicitada');
});

test('pedido aprovado: local preenchido sem mexer na proposta travada (hash, versão, aprovação) e registrado no histórico', () => {
  const r = aprovado();
  const antes = res.getRequest(1, r.id);
  assert.equal(antes.status, 'aprovada');
  const d = res.updateLocal(1, agent, r.id, { pickup_mode: 'endereco', pickup_address: 'Av. Brasil, 500', pickup_time: '09:15', return_mode: 'endereco', return_address: 'Av. Brasil, 500', delivery_fee_cents: 3000 });
  const depois = res.getRequest(1, r.id);
  for (const k of ['status', 'version', 'quote_hash', 'approved_hash', 'approved_version', 'approved_total_cents', 'approval_expires_at', 'input_json', 'quote_json', 'total_cents']) {
    assert.equal(depois[k], antes[k], `${k} não muda`);
  }
  assert.equal(res.quoteHash(JSON.parse(depois.input_json), JSON.parse(depois.quote_json)), antes.approved_hash, 'o hash recalculado continua o aprovado');
  assert.doesNotThrow(() => res.assertCheckoutAllowed(depois), 'o checkout continua liberado');
  assert.equal(db.prepare('SELECT COUNT(*) FROM reservation_versions WHERE request_id = ?').pluck().get(r.id), 1, 'nenhuma versão nova');
  const ev = d.events.find((e) => e.action === 'local_alterado');
  assert.ok(ev, 'histórico');
  assert.equal(ev.actor_name, 'Atendente');
  assert.match(ev.justification, /Fora da proposta aprovada/);
  // pedido confirmado também aceita; cancelado não
  db.prepare("UPDATE reservation_requests SET status = 'confirmada' WHERE id = ?").run(r.id);
  assert.equal(res.updateLocal(1, agent, r.id, { pickup_time: '10:00' }).local.pickup.time, '10:00');
  const c = novoPedido();
  res.cancelRequest(1, agent, c.id, 'cliente desistiu');
  assert.throws(() => res.updateLocal(1, agent, c.id, { pickup_mode: 'loja' }), { code: 'PEDIDO_FECHADO' });
});

test('logística: sugestão com endereço, horário combinado e unidade; "na loja" não sugere; tarefa aceita fica ligada ao pedido', () => {
  const r = aprovado({ pickup_mode: 'endereco', pickup_address: 'Rua do Cliente, 42', pickup_reference: 'ao lado da padaria', pickup_map_url: 'https://maps.google.com/?q=1,2', pickup_time: '07:45', pickup_unit_id: unitA, delivery_fee: '80', return_mode: 'loja', return_unit_id: unitB });
  const sug = sugestoes(r.id);
  assert.deepEqual(sug.map((s) => s.kind), ['entrega'], 'devolução na loja: sem retirada sugerida');
  const s = sug[0];
  assert.equal(s.place, 'Rua do Cliente, 42 — ref.: ao lado da padaria');
  assert.equal(s.time, '07:45', 'horário combinado no lugar da hora da reserva');
  assert.equal(s.unit_name, 'Loja Centro');
  assert.equal(s.map_url, 'https://maps.google.com/?q=1,2');
  assert.match(s.notes, /Mapa: https:\/\/maps\.google\.com/);
  assert.match(s.notes, /Taxa de entrega informada: R\$ 80,00/);
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_logistics WHERE reservation_id = ?').pluck().get(r.id), 0, 'nada é agendado sozinho');
  // a equipe aceita a sugestão
  const t = lg.createLogTask(1, gestorLog, { kind: s.kind, date: s.date, time: s.time, place: s.place, notes: s.notes, reservation_id: s.reservation_id, customer_name: s.customer_name });
  assert.equal(t.reservation_id, r.id);
  assert.equal(t.place, 'Rua do Cliente, 42 — ref.: ao lado da padaria');
  assert.equal(sugestoes(r.id).length, 0, 'aceita, sai das sugestões');
  assert.deepEqual(res.requestDetail(1, r.id).logistica.map((x) => [x.id, x.kind]), [[t.id, 'entrega']], 'o pedido mostra a tarefa ligada');
  // pedido sem local continua sugerindo os dois (sem local), como antes
  const semLocal = aprovado();
  assert.deepEqual(sugestoes(semLocal.id).map((x) => x.kind).sort(), ['entrega', 'retirada']);
  assert.ok(sugestoes(semLocal.id).every((x) => x.place === null));
});

test('devolução prevista da saída ligada ao pedido sugere a retirada no endereço (uma só, com placa) e liga a tarefa ao pedido', () => {
  const r = aprovado({ return_mode: 'endereco', return_address: 'Condomínio Sol, casa 7', return_time: '18:00', return_unit_id: unitB });
  const v = car();
  ck.startLinkedUse(1, manager, v.id, { kind: 'locacao', reservation_id: r.id, km_out: 10010 });
  const sug = sugestoes(r.id);
  assert.equal(sug.length, 1, 'sem duplicar a retirada da reserva e da saída; e sem entrega (o carro já saiu)');
  const s = sug[0];
  assert.equal(s.source, 'frota');
  assert.equal(s.kind, 'retirada');
  assert.equal(s.vehicle_id, v.id);
  assert.equal(s.place, 'Condomínio Sol, casa 7');
  assert.equal(s.time, '18:00');
  assert.equal(s.unit_name, 'Loja Aeroporto');
  assert.equal(s.reservation_code, r.code);
  const t = lg.createLogTask(1, gestorLog, { kind: 'retirada', date: s.date, time: s.time, place: s.place, vehicle_id: s.vehicle_id, reservation_id: s.reservation_id });
  assert.equal(t.reservation_id, r.id);
  assert.equal(sugestoes(r.id).length, 0);
  // saída ligada a pedido com devolução na loja: nada a buscar
  const r2 = aprovado({ return_mode: 'loja', return_unit_id: unitA });
  const v2 = car();
  ck.startLinkedUse(1, manager, v2.id, { kind: 'locacao', reservation_id: r2.id });
  assert.equal(lg.suggestions(1, gestorLog, { from: today(), days: 7 }).list.filter((x) => x.vehicle_id === v2.id).length, 0);
});

test('isolamento entre empresas: outra empresa não vê nem altera o local; rota HTTP', async () => {
  const r = aprovado({ pickup_mode: 'endereco', pickup_address: 'Rua Isolada, 1' });
  assert.throws(() => res.updateLocal(2, outra, r.id, { pickup_mode: 'loja' }), { code: 'NAO_ENCONTRADO' });
  assert.equal(res.getRequest(1, r.id).pickup_mode, 'endereco');
  assert.ok(lg.suggestions(2, outra, { from: today(), days: 7 }).list.every((s) => s.reservation_id !== r.id), 'sugestões só da própria empresa');
  assert.equal(res.requestDetail(2, (await novoPedidoOutra()).id).local_units.map((u) => u.name).join(), 'Loja da Outra');

  const ok = await call(2, `/api/lion/reservations/${r.id}/local`, { pickup_time: '11:00', pickup_unit_id: unitA });
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.local.pickup.time, '11:00');
  assert.equal(body.version, 1);
  const nega = await call(5, `/api/lion/reservations/${r.id}/local`, { pickup_time: '12:00' });
  assert.equal(nega.status, 404);
  assert.equal(res.getRequest(1, r.id).pickup_time, '11:00');
  const ruim = await call(2, `/api/lion/reservations/${r.id}/local`, { pickup_unit_id: unitOutra });
  assert.equal(ruim.status, 400);
});

async function novoPedidoOutra() {
  const pop = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 2 AND code = 'popular'").get();
  const catId = pop?.id ?? Number(db.prepare("INSERT INTO vehicle_categories (company_id, code, name, active) VALUES (2, 'popular', 'Popular', 1)").run().lastInsertRowid);
  const m = cat.saveModel(2, null, { category_id: catId, brand: 'VW', model: 'Gol', year: 2025, market_value_cents: 6000000, daily_cents: 12000, units: 5 });
  cat.saveKmPrices(2, catId, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
  return res.createRequest(2, outra, { customer_name: 'Cliente Outra', model_id: m, start_at: T0, end_at: T0 + day, km_package: '300' });
}
