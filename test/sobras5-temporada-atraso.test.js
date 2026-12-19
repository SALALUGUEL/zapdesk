// Sobras rodada 5 (frente 121) — temporada (opção rent_temporada_cotacao da 110) nas DIÁRIAS EXTRAS POR ATRASO do
// fechamento (src/rent/fechamento.js). Desligada: conferência e hash idênticos aos de sempre. Ligada: linha própria
// "Temporada nas diárias extras" com o % cadastrado sobre a diária da proposta, só nas diárias de atraso que caem na temporada.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-sobras5-temp-'));
let db, cat, res, crm, F, C, prec, perms;
const U = (id, role, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id: 1, permissions } });
const agent = U(2, 'agent');
const manager = U(3, 'agent', '["reservas.aprovar","precos.aprovar","precos.ver","locacoes.fechar"]');
const lion = { type: 'lion' };
const ts = (isoDay, h = 10) => Math.floor(Date.parse(`${isoDay}T${String(h).padStart(2, '0')}:00:00-04:00`) / 1000);
let mA, catA, cust;

function approved(start, end) {
  const r = res.createRequest(1, agent, { customer_name: cust.name, customer_doc: cust.doc, customer_phone: '65999990000', model_id: mA, start_at: ts(start), end_at: ts(end), km_package: '100' });
  db.prepare('UPDATE reservation_requests SET customer_id = ? WHERE id = ?').run(cust.id, r.id);
  res.decide(1, manager, r.id, 'aprovar', 'ok, conferido');
  return res.getRequest(1, r.id);
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  cat = await import('../src/lion/catalog.js');
  res = await import('../src/lion/reservations.js');
  crm = await import('../src/crm/customers.js');
  F = await import('../src/rent/fechamento.js');
  C = await import('../src/rent/config.js');
  prec = await import('../src/precificacao.js');
  perms = await import('../src/core/permissions.js');
  for (const [id, p] of [[2, agent.user.permissions], [3, manager.user.permissions]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', 'agent', 1, ?)").run(id, `U${id}`, `u${id}`, p);
  db.prepare('UPDATE vehicle_models SET active = 0 WHERE company_id = 1').run();
  // tabela de TESTE (valores fictícios)
  catA = Number(db.prepare("INSERT INTO vehicle_categories (company_id, code, name, daily_cents, active) VALUES (1, 'T121A', 'Teste A', 10000, 1)").run().lastInsertRowid);
  mA = cat.saveModel(1, null, { category_id: catA, brand: 'Marca', model: 'A', daily_cents: 10000, units: 5 });
  cat.saveKmPrices(1, catA, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 6000 });
  cust = crm.createCustomer(1, agent, { name: 'Cliente 121', doc: '52998224725', phone: '65988887777', street: 'Rua A', number: '1', city: 'Cuiabá', state: 'MT', cnh_number: '01234567890', cnh_expires: '2035-01-01' });
});

test('desligada (padrão): diárias extras por atraso idênticas mesmo com temporada cadastrada', () => {
  assert.equal(C.temporadaCotacaoOn(1), false);
  const r = approved('2029-12-20', '2029-12-23');
  const input = { returned_at: ts('2029-12-25') }; // 2 diárias de atraso: 23 e 24
  const p0 = F.previewClosing(1, r.id, input);
  prec.createSeason(1, manager, { name: 'Natal (teste)', kind: 'feriado', start_date: '2029-12-24', end_date: '2029-12-25', recurring: 1, pct: '30' });
  const p1 = F.previewClosing(1, r.id, input);
  assert.deepEqual(p1, p0, 'conferência idêntica (nem linha nova)');
  assert.ok(!p1.lines.some((l) => l.key === 'temporada_extra'));
  const c = F.confirmClosing(1, manager, r.id, { ...input, amounts: {} });
  const linesJson = JSON.stringify(p0.lines.map(({ key, kind, label, qty, unit_cents, suggested_cents, amount_cents, note, reference_cents }) => ({ key, kind, label, qty, unit_cents, suggested_cents, amount_cents, note, reference_cents })));
  assert.equal(c.sha256, crypto.createHash('sha256').update(linesJson).digest('hex'), 'hash igual ao de sempre');
});

test('ligada: só as diárias de atraso que caem na temporada recebem o % sobre a diária da proposta', () => {
  assert.throws(() => C.setOption(1, lion, 'rent_temporada_cotacao', true), (e) => e instanceof perms.PermissionError);
  C.setOption(1, manager, 'rent_temporada_cotacao', true);
  const r = approved('2030-12-20', '2030-12-23'); // proposta sem temporada (20, 21, 22)
  const p = F.previewClosing(1, r.id, { returned_at: ts('2030-12-26') }); // atraso: 23, 24, 25
  const extra = p.lines.find((l) => l.key === 'diarias_extras');
  assert.equal(extra.qty, 3);
  assert.equal(extra.suggested_cents, 30000, 'diária da proposta sem mudança');
  const t = p.lines.find((l) => l.key === 'temporada_extra');
  assert.ok(t, 'linha de temporada');
  assert.equal(t.kind, 'cobranca');
  assert.equal(t.qty, 2);
  assert.deepEqual(t.season_day_pcts, [0, 30, 30]);
  assert.equal(t.suggested_cents, 6000, '2 × 10.000 × 30%');
  assert.match(t.note, /Natal \(teste\) \+30% em 2/);
  // atraso fora da temporada: nenhuma linha
  const r2 = approved('2030-11-10', '2030-11-12');
  assert.ok(!F.previewClosing(1, r2.id, { returned_at: ts('2030-11-14') }).lines.some((l) => l.key === 'temporada_extra'));
  // temporada de desconto vira crédito
  prec.createSeason(1, manager, { name: 'Baixa (teste)', kind: 'temporada', start_date: '2030-11-13', end_date: '2030-11-13', recurring: 0, pct: '-10' });
  const d = F.previewClosing(1, r2.id, { returned_at: ts('2030-11-14') }).lines.find((l) => l.key === 'temporada_extra');
  assert.equal(d.kind, 'credito');
  assert.equal(d.suggested_cents, 1000);
  // confirmar grava a linha no fechamento
  const c = F.confirmClosing(1, manager, r.id, { returned_at: ts('2030-12-26') });
  assert.equal(c.lines.find((l) => l.key === 'temporada_extra').amount_cents, 6000);
  assert.equal(c.intact, true);
  assert.equal(C.temporadaCotacaoOn(2), false, 'outra empresa não afetada');
  C.setOption(1, manager, 'rent_temporada_cotacao', false);
});
