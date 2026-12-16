// Rentabilidade por carro: receita (locação rateada + financeiro com placa), custos (manutenção, fornecedor,
// multa não cobrada, custo fixo), ocupação, alertas e permissão.
// Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-rent-'));

let f, r, fin, db;
const ACTOR = { type: 'user', user: { id: 1, role: 'admin' } };
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const day = (n) => new Date(Date.parse(`${today()}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  f = await import('../src/frota/store.js');
  r = await import('../src/frota/rentabilidade.js');
  fin = await import('../src/financeiro.js');
});

test('calcula receita, custos, ocupação e resultado por placa', () => {
  const a = f.createVehicle(1, ACTOR, { plate: 'AAA1A11', brand: 'Fiat', model: 'Mobi', purchase_date: day(-200), fixed_monthly: '900,00', purchase: '60.000,00' });
  const b = f.createVehicle(1, ACTOR, { plate: 'BBB2B22', brand: 'VW', model: 'Gol', purchase_date: day(-200) });
  assert.equal(a.purchase_cents, 6000000);
  // A: locação de 20 dias dentro do período por R$ 2.000 + uma que começou antes do período (60 dias, metade dentro)
  f.startUse(1, ACTOR, a.id, { customer_name: 'Cliente 1', start_date: day(-50), end_date: day(-31), km_out: 1000, amount: '2.000,00' });
  let u = db.prepare('SELECT id FROM fleet_uses WHERE vehicle_id = ? AND returned_at IS NULL').get(a.id);
  f.endUse(1, ACTOR, u.id, { returned_at: day(-31), km_in: 3000 });
  f.startUse(1, ACTOR, b.id, { customer_name: 'Cliente 2', start_date: day(-119), end_date: day(-60), amount: '3000' });
  u = db.prepare('SELECT id FROM fleet_uses WHERE vehicle_id = ? AND returned_at IS NULL').get(b.id);
  f.endUse(1, ACTOR, u.id, { returned_at: day(-60) });
  f.addService(1, ACTOR, a.id, { kind: 'corretiva', date: day(-10), cost: '500' });
  f.addService(1, ACTOR, a.id, { kind: 'pneus', status: 'agendada', date: day(5), cost: '800' }); // agendada não conta
  fin.createEntry(1, ACTOR, { doc: '52998224725', description: 'Franquia de avaria', amount: '400', due_date: day(-5), plate: 'aaa-1a11' });
  fin.createEntry(1, ACTOR, { audience: 'fornecedor', doc: '11222333000181', description: 'Funilaria', amount: '250', due_date: day(-4), plate: 'AAA1A11' });
  assert.throws(() => fin.createEntry(1, ACTOR, { doc: '52998224725', description: 'x', amount: '1', plate: 'XX' }), /Placa inválida/);
  const t = Math.floor(Date.now() / 1000);
  db.prepare(`INSERT INTO fleet_fines (company_id, plate, vehicle_id, infraction_date, amount_cents, charge, status, created_at, updated_at) VALUES
    (1, 'AAA1A11', ?, ?, 13000, 'nao_cobrar', 'encerrada', ?, ?), (1, 'AAA1A11', ?, ?, 20000, 'cobrar', 'encerrada', ?, ?)`).run(a.id, day(-20), t, t, a.id, day(-15), t, t);

  const res = r.profitability(1, { preset: '90' });
  const A = res.list.find((x) => x.plate === 'AAA1A11');
  const B = res.list.find((x) => x.plate === 'BBB2B22');
  assert.equal(A.active_days, 90);
  assert.equal(A.rented_days, 20);
  assert.equal(A.revenue_uses_cents, 200000);
  assert.equal(A.revenue_fin_cents, 40000);
  assert.equal(A.maintenance_cents, 50000);
  assert.equal(A.supplier_cents, 25000);
  assert.equal(A.fines_cents, 13000);
  assert.equal(A.fines_pending_cents, 20000);
  assert.equal(A.fixed_cents, 270000);
  assert.equal(A.result_cents, 240000 - 50000 - 25000 - 13000 - 270000);
  assert.equal(A.km, 2000);
  assert.ok(A.flags.some((x) => /prejuízo/.test(x.text)));
  assert.ok(A.flags.some((x) => /Ocupação baixa/.test(x.text)));
  // B: locação de 60 dias, 30 dentro do período → metade do valor
  assert.equal(B.rented_days, 30);
  assert.equal(B.revenue_uses_cents, 150000);
  assert.equal(B.missing.fixed, true);
  assert.equal(res.list[0].plate, 'BBB2B22', 'ordenado pelo resultado');
  assert.equal(res.totals.prejuizo, 1);
  // período de 30 dias: só a manutenção, a franquia e o custo fixo de A
  const r30 = r.profitability(1, { preset: '30' }).list.find((x) => x.plate === 'AAA1A11');
  assert.equal(r30.revenue_uses_cents, 0);
  assert.equal(r30.rented_days, 0);
  assert.throws(() => r.profitability(1, { from: day(0), to: day(-5) }), /Período inválido/);
});

test('saída sem valor: avisa que falta lançar', () => {
  const c = f.createVehicle(1, ACTOR, { plate: 'CCC3C33', purchase_date: day(-100) });
  f.startUse(1, ACTOR, c.id, { customer_name: 'Cliente 3', start_date: day(-5) });
  const C = r.profitability(1, { preset: '30' }).list.find((x) => x.plate === 'CCC3C33');
  assert.equal(C.rented_days, 6);
  assert.equal(C.missing.revenue, true);
  assert.throws(() => f.startUse(1, ACTOR, c.id, { customer_name: 'X', amount: 'abc' }), /Valor da locação inválido|já está com/);
});

test('valor da locação aceita os formatos comuns', () => {
  const d = f.createVehicle(1, ACTOR, { plate: 'DDD4D44', fixed_monthly: '1.234,56' });
  assert.equal(d.fixed_monthly_cents, 123456);
  assert.equal(f.updateVehicle(1, ACTOR, d.id, { fixed_monthly: '1234.5' }).fixed_monthly_cents, 123450);
  assert.equal(f.updateVehicle(1, ACTOR, d.id, { fixed_monthly: '2.000' }).fixed_monthly_cents, 200000);
  assert.equal(f.updateVehicle(1, ACTOR, d.id, { fixed_monthly: 900 }).fixed_monthly_cents, 90000);
  assert.throws(() => f.updateVehicle(1, ACTOR, d.id, { fixed_monthly: '4000.0000000000005e10' }), /inválido/);
});
