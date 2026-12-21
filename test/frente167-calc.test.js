// Frente 167 — cálculos puros do Contrato Master Fleet/CaaS (src/fleet-master/calc.js): renovação (mês cheio,
// mensal com pró-rata do mês quebrado, específico), alongar, pró-rata 30 dias × dias do mês, devolução antecipada,
// franquia de km (acumular, cobrar no encerramento, km livre), serviços adicionais (incluído, flexível, % e diária),
// taxa administrativa (valor/%), vencimento (1º vencimento, dia fixo, nº de dias, fim de semana).
// Rodar: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../src/fleet-master/calc.js';

test('167 calc: datas normalizadas (ISO e DD/MM/AAAA) e inválidas viram null', () => {
  assert.equal(C.normDt('2026-06-11'), '2026-06-11T00:00');
  assert.equal(C.normDt('2026-06-11T09:25'), '2026-06-11T09:25');
  assert.equal(C.normDt('11/06/2026 09:25'), '2026-06-11T09:25');
  assert.equal(C.normDt('2026-02-30'), null);
  assert.equal(C.normDt('xx'), null);
  assert.equal(C.normDt('2026-06-11', '23:59'), '2026-06-11T23:59');
});

test('167 calc: fim do período por tipo de renovação (manual 19)', () => {
  assert.equal(C.periodEnd('2026-06-01T10:00', 'mes_cheio'), '2026-07-01T10:00');
  assert.equal(C.periodEnd('2026-01-31T10:00', 'mes_cheio'), '2026-02-28T10:00');
  assert.equal(C.periodEnd('2026-06-11T09:00', 'mensal'), '2026-06-30T23:59');
  assert.equal(C.periodEnd('2026-06-11T09:00', 'mensal', null, { alongar: true }), '2026-07-31T23:59');
  assert.equal(C.periodEnd('2026-06-01T00:00', 'mensal', null, { alongar: true }), '2026-06-30T23:59', 'começando no dia 1º não alonga');
  assert.equal(C.periodEnd('2026-06-01T10:00', 'especifico', 15), '2026-06-16T10:00');
  assert.throws(() => C.periodEnd('2026-06-01T10:00', 'especifico', 0), /período/);
  assert.equal(C.nextStart('2026-06-30T23:59', 'mensal'), '2026-07-01T00:00');
  assert.equal(C.nextStart('2026-07-01T10:00', 'mes_cheio'), '2026-07-01T10:00');
});

test('167 calc: pró-rata do mês quebrado (mensal) e período inteiro', () => {
  const quebrado = C.periodCharge({ start_at: '2026-06-11T00:00', end_at: '2026-06-30T23:59', period_cents: 300000 }, { renewal_type: 'mensal', prorata_base: '30' });
  assert.equal(quebrado.rule, 'pro_rata_mes');
  assert.equal(quebrado.days, 20);
  assert.equal(quebrado.cents, 200000); // 300000 / 30 × 20
  const inteiro = C.periodCharge({ start_at: '2026-07-01T00:00', end_at: '2026-07-31T23:59', period_cents: 300000 }, { renewal_type: 'mensal' });
  assert.equal(inteiro.rule, 'periodo_inteiro');
  assert.equal(inteiro.cents, 300000);
  const diasMes = C.periodCharge({ start_at: '2026-06-11T00:00', end_at: '2026-06-30T23:59', period_cents: 300000 }, { renewal_type: 'mensal', prorata_base: 'mes' });
  assert.equal(diasMes.cents, 200000); // junho tem 30 dias
  const fev = C.periodCharge({ start_at: '2026-02-15T00:00', end_at: '2026-02-28T23:59', period_cents: 280000 }, { renewal_type: 'mensal', prorata_base: 'mes' });
  assert.equal(fev.cents, 140000); // 280000 / 28 × 14
  const cheio = C.periodCharge({ start_at: '2026-06-01T10:00', end_at: '2026-07-01T10:00', period_cents: 300000 }, { renewal_type: 'mes_cheio' });
  assert.equal(cheio.cents, 300000);
});

test('167 calc: devolução antecipada cobra pró-rata pelos dias usados e nunca mais que o período', () => {
  const r = C.periodCharge({ start_at: '2026-07-01T10:00', end_at: '2026-08-01T10:00', period_cents: 300000 }, { renewal_type: 'mes_cheio', until: '2026-07-16T10:00' });
  assert.equal(r.rule, 'pro_rata_devolucao');
  assert.equal(r.days, 15);
  assert.equal(r.cents, 150000);
  const quase = C.periodCharge({ start_at: '2026-07-01T10:00', end_at: '2026-08-01T10:00', period_cents: 300000 }, { until: '2026-08-01T09:00' });
  assert.ok(quase.cents <= 300000);
});

test('167 calc: franquia de km — excedente, km livre, acumular e cobrar no encerramento', () => {
  assert.deepEqual(C.kmCharge({ start_km: 10000, end_km: 11500, franchise_km: 1000, km_cents: 150, charge_excess: true }),
    { driven: 1500, franchise: 1000, carry_in: 0, excess_km: 500, carry_out: 0, cents: 75000, deferred: false });
  assert.equal(C.kmCharge({ start_km: 0, end_km: 5000, franchise_km: 0, km_cents: 150, charge_excess: true }).cents, 0, 'sem franquia = km livre');
  assert.equal(C.kmCharge({ start_km: 0, end_km: 5000, franchise_km: 1000, km_cents: 150, charge_excess: false }).cents, 0, 'parâmetro desligado não cobra');
  const acum = C.kmCharge({ start_km: 0, end_km: 600, franchise_km: 1000, km_cents: 150, accumulate: true, charge_excess: true });
  assert.equal(acum.carry_out, 400);
  const prox = C.kmCharge({ start_km: 600, end_km: 2000, franchise_km: 1000, km_cents: 150, accumulate: true, carry_in: 400, charge_excess: true });
  assert.equal(prox.excess_km, 0);
  const enc = C.kmCharge({ start_km: 0, end_km: 3000, franchise_km: 1000, km_cents: 150, charge_excess: true, defer: true });
  assert.equal(enc.cents, 0); assert.equal(enc.deferred, true);
});

test('167 calc: serviços adicionais (incluído, valor × qtde, %, por diária, flexível em parcelas)', () => {
  assert.equal(C.serviceCharge({ included: 1, unit_cents: 5000 }).charge, false);
  assert.equal(C.serviceCharge({ unit_cents: 5000, qty: 2 }).cents, 10000);
  assert.equal(C.serviceCharge({ pct_e2: 1000 }, { period_cents: 300000 }).cents, 30000);
  assert.equal(C.serviceCharge({ unit_cents: 1000, qty: 1, per_daily: 1 }, { days: 15 }).cents, 15000);
  const p1 = C.serviceCharge({ unit_cents: 5000, qty: 1, flexible: 1, times_total: 2, times_charged: 1 });
  assert.equal(p1.cents, 5000); assert.match(p1.note, /parcela 2 de 2/);
  assert.equal(C.serviceCharge({ unit_cents: 5000, flexible: 1, times_total: 2, times_charged: 2 }).charge, false);
});

test('167 calc: taxa administrativa (valor ou %) só sobre base positiva', () => {
  assert.equal(C.adminFee('valor', 2500, 100000), 2500);
  assert.equal(C.adminFee('pct', 1000, 100000), 10000);
  assert.equal(C.adminFee('nenhuma', 1000, 100000), 0);
  assert.equal(C.adminFee('pct', 1000, 0), 0);
});

test('167 calc: vencimento — 1º vencimento, dia fixo, nº de dias e fim de semana', () => {
  assert.equal(C.dueDate('2026-06-10', { first: true, first_due_date: '2026-06-20' }), '2026-06-20');
  assert.equal(C.dueDate('2026-06-10', { first: false, first_due_date: '2026-06-20', due_days: 5 }), '2026-06-15');
  assert.equal(C.dueDate('2026-06-10', { fixed_due_day: 5 }), '2026-07-05'); // 05/07/2026 é domingo; a regra padrão é manter
  assert.equal(C.dueDate('2026-06-10', { fixed_due_day: 5, weekend: 'postergar' }), '2026-07-06');
});

test('167 calc: dia fixo e regra de fim de semana', () => {
  assert.equal(C.dueDate('2026-06-10', { fixed_due_day: 15 }), '2026-06-15');
  assert.equal(C.dueDate('2026-06-20', { fixed_due_day: 15 }), '2026-07-15');
  assert.equal(C.dueDate('2026-01-31', { fixed_due_day: 31, weekend: 'manter' }), '2026-01-31');
  assert.equal(C.weekendAdjust('2026-07-04', 'antecipar'), '2026-07-03'); // sábado → sexta
  assert.equal(C.weekendAdjust('2026-07-05', 'postergar'), '2026-07-06'); // domingo → segunda
  assert.equal(C.weekendAdjust('2026-07-05', 'manter'), '2026-07-05');
});
