// Frente 141 (SAL FLEET r2): pendências da frota calculadas em lote (alertsOf + extraAlerts) nas listas da Frota,
// da Manutenção e do painel Comercial. O resultado tem de ser IDÊNTICO ao cálculo carro a carro, com muito menos
// consultas ao banco. Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f141-lote-'));
let db, f, g, ordens;
const admin = { type: 'user', user: { id: 1, name: 'Admin', role: 'admin', company_id: 1, permissions: '[]' } };
const day = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** INSERT genérico: preenche as colunas NOT NULL sem padrão que o teste não informou. */
function ins(table, row) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  const data = { ...row };
  for (const c of cols) {
    if (c.pk || c.name in data || !c.notnull || c.dflt_value != null) continue;
    data[c.name] = /INT/i.test(c.type) ? 0 : 'x';
  }
  const k = Object.keys(data);
  return Number(db.prepare(`INSERT INTO ${table} (${k.join(', ')}) VALUES (${k.map(() => '?').join(', ')})`).run(...k.map((x) => data[x])).lastInsertRowid);
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  f = await import('../src/frota/store.js');
  g = await import('../src/frota/gestao.js');
  ordens = await import('../src/frota/ordens.js');
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (1, 'Admin', 'f141a', 'x', 'admin', 1)").run();
  const t = Math.floor(Date.now() / 1000);
  const d = day();
  // plano preventivo que casa com os Argos
  g.savePlan(1, admin, null, { name: 'Argo', brand: 'Fiat', model: 'argo', items: [{ name: 'Óleo e filtro', every_km: 10000, every_months: 12 }, { name: 'Correia', every_km: 50000 }] });
  const oleo = db.prepare("SELECT id FROM fleet_pm_items WHERE name = 'Óleo e filtro'").pluck().get();
  const recall = ins('fleet_recalls', { company_id: 1, title: 'Airbag', brand: 'Fiat', status: 'ativa', created_at: t, updated_at: t });
  for (let i = 0; i < 60; i += 1) {
    const brand = i % 3 ? 'Fiat' : 'VW';
    const v = f.createVehicle(1, admin, { plate: `TST${i % 10}A${String(i).padStart(2, '0')}`, brand, model: brand === 'Fiat' ? 'Argo' : 'Gol', km: 20000 + i * 900,
      last_rev_km: i % 4 ? 15000 + i * 700 : '', last_rev_date: i % 4 ? addDays(d, -300 - i) : '', ipva_due: i % 5 === 0 ? addDays(d, (i % 7) - 3) : '', insurance_due: i % 6 === 0 ? addDays(d, 10) : '' });
    if (i % 2 === 0) { // saída em aberto, algumas atrasadas
      const u = ins('fleet_uses', { company_id: 1, vehicle_id: v.id, kind: 'locacao', customer_name: `Cliente ${i}`, start_date: addDays(d, -10), end_date: addDays(d, i % 4 ? 2 : -2), km_out: 20000 + i * 900 - 500, created_at: t, updated_at: t });
      if (i % 8 === 0) ins('fleet_deposits', { company_id: 1, use_id: u, vehicle_id: v.id, method: 'cartao', status: i % 16 === 0 ? 'expirada' : 'autorizada', amount_cents: 100000, expires_at: t + 3600, created_at: t, updated_at: t });
    }
    if (i % 3 === 1) ins('fleet_services', { company_id: 1, vehicle_id: v.id, kind: 'preventiva', status: 'feita', date: addDays(d, -100 - i), km: 12000 + i * 500, pm_item_id: oleo, created_at: t, updated_at: t });
    if (i % 5 === 1) ins('fleet_services', { company_id: 1, vehicle_id: v.id, kind: 'preventiva', status: 'agendada', date: addDays(d, 5), pm_item_id: oleo, created_at: t, updated_at: t });
    if (i % 4 === 1) ins('fleet_vehicle_docs', { company_id: 1, vehicle_id: v.id, kind: 'tacografo', due_date: addDays(d, (i % 9) - 4), status: 'ativo', created_at: t, updated_at: t });
    if (i % 7 === 2) ins('fleet_keys', { company_id: 1, vehicle_id: v.id, label: 'Reserva', status: i % 14 === 2 ? 'extraviada' : 'retirada', holder_name: 'Pedro', expected_back: addDays(d, -1), created_at: t, updated_at: t });
    if (i % 6 === 3) ins('fleet_recall_vehicles', { company_id: 1, recall_id: recall, vehicle_id: v.id, status: i % 12 === 3 ? 'pendente' : 'agendado', scheduled_date: addDays(d, 3), created_at: t, updated_at: t });
    if (i % 5 === 2) ins('fleet_tires', { company_id: 1, code: `P${i}`, status: 'montado', vehicle_id: v.id, position: 'de', mounted_km: 1000, last_tread_um: i % 10 === 2 ? 1500 : 2500, tread_min_um: 1600, created_at: t, updated_at: t });
    if (i % 9 === 4) ins('fleet_inspections', { company_id: 1, vehicle_id: v.id, kind: 'saida', source: 'motorista', review_status: 'pendente', created_at: t });
    if (i % 10 === 5) {
      ins('fleet_warranties', { company_id: 1, vehicle_id: v.id, description: 'Bomba de combustível', category: 'motor', start_date: addDays(d, -30), months: 12, status: 'ativa', created_at: t, updated_at: t });
      ins('fleet_work_orders', { company_id: 1, vehicle_id: v.id, number: 100 + i, plate: v.plate, status: 'aberta', opened_date: d, problem: 'Bomba de combustível falhando', created_by: 1, created_at: t, updated_at: t });
    }
  }
});

/** Conta as consultas preparadas enquanto fn roda. */
function counting(fn) {
  const orig = db.prepare.bind(db);
  let n = 0;
  db.prepare = (sql) => { n += 1; return orig(sql); };
  try { const out = fn(); return { out, n }; } finally { db.prepare = orig; }
}
const timed = (fn, rounds = 3) => { const t0 = process.hrtime.bigint(); for (let i = 0; i < rounds; i += 1) fn(); return Number(process.hrtime.bigint() - t0) / 1e6 / rounds; };

test('lista de veículos: pendências em lote dão exatamente o mesmo resultado, com muito menos consultas', () => {
  f.setAlertBatching(false);
  const antes = counting(() => f.listVehicles(1));
  f.setAlertBatching(true);
  const depois = counting(() => f.listVehicles(1));
  assert.equal(antes.out.length, 60);
  assert.deepEqual(depois.out, antes.out);
  // os dados de teste exercitam todas as fontes de pendência
  const kinds = new Set(antes.out.flatMap((v) => v.alerts.map((a) => a.kind)));
  for (const k of ['revisao', 'ipva_due', 'insurance_due', 'devolucao', 'caucao', 'preventiva', 'documento', 'chave', 'recall', 'pneu', 'vistoria', 'garantia']) assert.ok(kinds.has(k), `faltou pendência do tipo ${k}`);
  assert.ok(depois.n * 5 < antes.n, `consultas: ${antes.n} → ${depois.n}`);
  console.log(`  [141] consultas da lista de 60 carros: ${antes.n} carro a carro → ${depois.n} em lote`);
});

test('painéis: resumo da Frota (painel Comercial/selo) e revisões da Manutenção idênticos com e sem lote; tempo antes/depois', () => {
  f.setAlertBatching(false);
  const s0 = f.fleetSummary(1); const r0 = ordens.revisionAlerts(1);
  const ms0 = timed(() => f.fleetSummary(1));
  f.setAlertBatching(true);
  const s1 = f.fleetSummary(1); const r1 = ordens.revisionAlerts(1);
  const ms1 = timed(() => f.fleetSummary(1));
  assert.deepEqual(s1, s0);
  assert.deepEqual(r1, r0);
  assert.ok(s1.pendencias > 0);
  console.log(`  [141] fleetSummary com 60 carros: ${ms0.toFixed(1)} ms carro a carro → ${ms1.toFixed(1)} ms em lote`);
});

test('fora da lista (ficha de um carro) o cálculo continua carro a carro e igual ao da lista', () => {
  const lista = f.listVehicles(1);
  for (const v of lista.slice(0, 15)) {
    const det = f.vehicleDetail(1, v.id);
    assert.deepEqual(det.alerts, v.alerts);
    assert.deepEqual(det.next_revision, v.next_revision);
  }
  assert.equal(f.currentAlertBatch(), null); // o lote não vaza para fora da lista
});

test('restrito às unidades: a lista em lote só calcula os carros dele e não muda o resultado', () => {
  const u = Number(db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Centro', 1, 0, 0)").run().lastInsertRowid);
  const ids = db.prepare('SELECT id FROM fleet_vehicles WHERE company_id = 1 ORDER BY id LIMIT 7').pluck().all();
  db.prepare(`UPDATE fleet_vehicles SET unit_id = ? WHERE id IN (${ids.join(',')})`).run(u);
  f.setAlertBatching(false);
  const a = f.listVehicles(1, { scope: [u] });
  f.setAlertBatching(true);
  const b = f.listVehicles(1, { scope: [u] });
  assert.equal(b.length, 7);
  assert.deepEqual(b, a);
});
