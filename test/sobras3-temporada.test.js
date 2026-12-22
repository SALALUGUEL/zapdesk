// Sobras rodada 3 (frente 115) — temporada (opção rent_temporada_cotacao da 110) também na PRORROGAÇÃO, na DEVOLUÇÃO
// ANTECIPADA e na TROCA DE CATEGORIA (src/rent/locacoes.js frozenTotal). Desligada: valores, detalhe e hash idênticos
// aos de sempre. Ligada: diárias da proposta usam o % congelado; diárias a mais usam as temporadas cadastradas agora.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-sobras3-temp-'));
let db, cat, res, crm, L, T, C, prec, P, perms;
const U = (id, role, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id: 1, permissions } });
const agent = U(2, 'agent');
const manager = U(3, 'agent', '["reservas.aprovar","precos.aprovar","precos.ver"]');
const lion = { type: 'lion' };
const ts = (isoDay, h = 10) => Math.floor(Date.parse(`${isoDay}T${String(h).padStart(2, '0')}:00:00-04:00`) / 1000);
let mA, mB, catA, catB, cust;

function approved(start, end, model = mA) {
  const r = res.createRequest(1, agent, { customer_name: cust.name, customer_doc: cust.doc, customer_phone: '65999990000', model_id: model, start_at: ts(start), end_at: ts(end), km_package: '100' });
  db.prepare('UPDATE reservation_requests SET customer_id = ? WHERE id = ?').run(cust.id, r.id);
  res.decide(1, manager, r.id, 'aprovar', 'ok, conferido');
  return res.getRequest(1, r.id);
}
const row = (id) => db.prepare('SELECT * FROM reservation_requests WHERE id = ?').get(id);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  cat = await import('../src/lion/catalog.js');
  res = await import('../src/lion/reservations.js');
  crm = await import('../src/crm/customers.js');
  L = await import('../src/rent/locacoes.js');
  T = await import('../src/rent/troca.js');
  C = await import('../src/rent/config.js');
  prec = await import('../src/precificacao.js');
  P = await import('../src/lion/pricing.js');
  perms = await import('../src/core/permissions.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, p] of [[2, agent.user.permissions], [3, manager.user.permissions]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', 'agent', 1, ?)").run(id, `U${id}`, `u${id}`, p);
  db.prepare('UPDATE vehicle_models SET active = 0 WHERE company_id = 1').run();
  // tabela de TESTE (valores fictícios)
  catA = Number(db.prepare("INSERT INTO vehicle_categories (company_id, code, name, daily_cents, active) VALUES (1, 'T115A', 'Teste A', 10000, 1)").run().lastInsertRowid);
  catB = Number(db.prepare("INSERT INTO vehicle_categories (company_id, code, name, daily_cents, active) VALUES (1, 'T115B', 'Teste B', 20000, 1)").run().lastInsertRowid);
  mA = cat.saveModel(1, null, { category_id: catA, brand: 'Marca', model: 'A', daily_cents: 10000, units: 5 });
  mB = cat.saveModel(1, null, { category_id: catB, brand: 'Marca', model: 'B', daily_cents: 20000, units: 5 });
  cat.saveKmPrices(1, catA, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 6000 });
  cat.saveKmPrices(1, catB, 0, { 1: 0, 100: 3000, 300: 5000, 1000: 7000 });
  cust = crm.createCustomer(1, agent, { name: 'Cliente 115', doc: '52998224725', phone: '65988887777', street: 'Rua A', number: '1', city: 'Cuiabá', state: 'MT', cnh_number: '01234567890', cnh_expires: '2035-01-01' });
  // 183: este arquivo confere preços exatos de tabela; a tarifa por calendário (padrão do dono, ligada por padrão) fica DESLIGADA aqui
  for (const c of db.prepare('SELECT id FROM companies').all()) db.prepare('INSERT INTO tarifa_calendario (company_id, ativo, updated_at) VALUES (?, 0, 0) ON CONFLICT(company_id) DO UPDATE SET ativo = 0').run(c.id);
});

test('desligada (padrão): prorrogação, troca e devolução antecipada idênticas mesmo com temporada cadastrada', () => {
  assert.equal(C.temporadaCotacaoOn(1), false);
  const r = approved('2027-12-20', '2027-12-23');
  const hash = row(r.id).quote_hash;
  const ext0 = L.requestExtension(1, agent, r.id, { new_end_at: ts('2027-12-27') }, { simulate: true });
  const tr0 = T.requestChange(1, agent, r.id, { model_id: mB, effective_at: r.start_at }, { simulate: true });
  const q = L.effectiveQuote(row(r.id));
  const ft0 = L.frozenTotal(1, q, 2, { startAt: r.start_at, categoryId: catA });
  prec.createSeason(1, manager, { name: 'Natal (teste)', kind: 'feriado', start_date: '2027-12-24', end_date: '2027-12-25', recurring: 1, pct: '30' });
  const ext1 = L.requestExtension(1, agent, r.id, { new_end_at: ts('2027-12-27') }, { simulate: true });
  assert.deepEqual(ext1, ext0, 'detalhe e valor idênticos (nem chave nova)');
  assert.equal(ext1.detail.season_old_cents, undefined);
  assert.deepEqual(T.requestChange(1, agent, r.id, { model_id: mB, effective_at: r.start_at }, { simulate: true }), tr0);
  assert.deepEqual(L.frozenTotal(1, q, 2, { startAt: r.start_at, categoryId: catA }), ft0);
  // pedido gravado: a prorrogação desligada grava o mesmo calc_json e não toca no hash da proposta
  const e = L.requestExtension(1, agent, r.id, { new_end_at: ts('2027-12-27') });
  const { reservation, new_end_at, availability, ...calc0 } = ext0;
  assert.deepEqual(JSON.parse(db.prepare('SELECT calc_json FROM rent_extensions WHERE id = ?').get(e.id).calc_json), calc0);
  assert.equal(row(r.id).quote_hash, hash);
  L.cancelExtension(1, agent, e.id, 'teste');
});

test('ligada: prorrogação cobra a temporada nas diárias a mais (preço da proposta, % da temporada cadastrada)', () => {
  const r = approved('2028-12-20', '2028-12-23'); // proposta sem temporada (20, 21, 22)
  const off = L.requestExtension(1, agent, r.id, { new_end_at: ts('2028-12-27') }, { simulate: true });
  assert.throws(() => C.setOption(1, lion, 'rent_temporada_cotacao', true), (e) => e instanceof perms.PermissionError);
  C.setOption(1, manager, 'rent_temporada_cotacao', true);
  const on = L.requestExtension(1, agent, r.id, { new_end_at: ts('2028-12-27') }, { simulate: true });
  assert.deepEqual(on.detail.season_new_day_pcts, [0, 0, 0, 0, 30, 30, 0], 'diárias 24 e 25 na temporada');
  assert.equal(on.detail.season_old_cents, 0);
  // conferência com o motor: 7 diárias com a temporada − 3 diárias sem
  const q = L.effectiveQuote(row(r.id));
  const base = { dailyCents: 10000, kmPackage: '100', kmPrices: { 100: 2000 }, maxDiscountPct: cat.pricingSettings(1).max_discount_pct };
  const b = P.calculateQuote({ ...base, days: 7, season: { dayPcts: [0, 0, 0, 0, 30, 30, 0] } });
  const a = P.calculateQuote({ ...base, days: 3 });
  assert.equal(on.amount_cents, b.totalCents - a.totalCents);
  assert.equal(on.detail.season_new_cents, 6000, '70.000 × 60 ÷ 700');
  assert.ok(on.amount_cents > off.amount_cents);
  assert.equal(q.rental.season, undefined, 'a proposta não muda');
  assert.equal(C.temporadaCotacaoOn(2), false, 'outra empresa não afetada');
});

test('ligada: devolução antecipada usa o % congelado da proposta; troca aplica a temporada dos dois lados', () => {
  const r = approved('2028-12-23', '2028-12-27'); // ligada: proposta com [0, 30, 30, 0]
  const q = L.effectiveQuote(row(r.id));
  assert.deepEqual(q.rental.season.dayPcts, [0, 30, 30, 0]);
  const ctx = { startAt: r.start_at, categoryId: catA };
  const full = L.frozenTotal(1, q, 4, ctx);
  assert.equal(full.totalCents, q.totalCents, 'o total congelado de 4 diárias bate com a proposta');
  // mudar a temporada depois NÃO muda as diárias da proposta (congeladas)
  const sid = db.prepare("SELECT id FROM price_seasons WHERE company_id = 1 AND name = 'Natal (teste)'").get().id;
  prec.updateSeason(1, manager, sid, { name: 'Natal (teste)', kind: 'feriado', start_date: '2027-12-24', end_date: '2027-12-25', recurring: 1, pct: '50' });
  assert.equal(L.frozenTotal(1, q, 4, ctx).totalCents, full.totalCents);
  const two = L.frozenTotal(1, q, 2, ctx);
  assert.deepEqual(two.season.dayPcts, [0, 30], 'devolução antecipada no 2º dia: % congelado');
  C.setOption(1, manager, 'rent_temporada_cotacao', false);
  const twoOff = L.frozenTotal(1, q, 2, ctx);
  assert.equal(twoOff.season, undefined);
  assert.ok(two.totalCents > twoOff.totalCents);
  C.setOption(1, manager, 'rent_temporada_cotacao', true);
  const tr = T.requestChange(1, agent, r.id, { model_id: mB, effective_at: r.start_at }, { simulate: true });
  assert.ok(tr.detail.old_season_cents > 0 && tr.detail.new_season_cents > 0);
  assert.equal(tr.old_total_cents, full.totalCents);
  C.setOption(1, manager, 'rent_temporada_cotacao', false);
  const trOff = T.requestChange(1, agent, r.id, { model_id: mB, effective_at: r.start_at }, { simulate: true });
  assert.equal(trOff.detail.old_season_cents, undefined, 'desligada: detalhe de sempre');
});
