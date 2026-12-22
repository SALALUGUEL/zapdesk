// Frente 187 (item 15, src/locavia-187-tarifas.js): várias tarifas de balcão nomeadas, por canal de venda, com km livre
// incluído e ativa/inativa. ADITIVO: sem tarifa escolhida o preço é idêntico ao de sempre; a Tarifa Acordo tem
// precedência; a tarifa por calendário (183) soma por cima; só pessoa escolhe (Lion nunca); canal do vendedor.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-187e-'));

let db, K, L, cat, rs, T183, M, M2, C, canalCorp, canalSite;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const precos = U(2, 'agent', 1, '["precos.gerenciar","reservas.criar"]');
const vendCorp = U(3, 'agent', 1, '["reservas.criar"]');
const vendSemCanal = U(4, 'agent', 1, '["reservas.criar"]');
const outra = U(5, 'admin', 2);
const lion = { type: 'lion' };
const ts = (iso, h = '10:00') => Math.floor(Date.parse(`${iso}T${h}:00-04:00`) / 1000);
const code = (fn) => { try { fn(); return 'OK'; } catch (e) { return e.code || e.name; } };
const stat = (fn) => { try { fn(); return 200; } catch (e) { return e.status || (e.name === 'PermissionError' ? 403 : e.code === 'NAO_ENCONTRADO' ? 404 : 400); } };
// terça a quinta (sem fim de semana) de uma semana sem feriado
const body = (extra = {}) => ({ model_id: M.id, start_at: ts('2027-08-10'), end_at: ts('2027-08-12'), km_package: '100', customer_name: 'Cliente Exemplo', ...extra });

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  K = await import('../src/locavia-187-tarifas.js'); L = await import('../src/locavia-187.js');
  cat = await import('../src/lion/catalog.js'); rs = await import('../src/lion/reservations.js'); T183 = await import('../src/tarifa-calendario-183.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, co, role] of [[1, 1, 'admin'], [2, 1, 'agent'], [3, 1, 'agent'], [4, 1, 'agent'], [5, 2, 'admin']]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u187e_${id}`, role, co);
  C = db.prepare('SELECT id FROM vehicle_categories WHERE company_id = 1 ORDER BY id LIMIT 1').get().id;
  const mk = (nome) => { const id = cat.saveModel(1, null, { category_id: C, brand: 'Marca', model: nome, daily_cents: 15000, market_value_cents: 7000000, units: 3 }); cat.saveKmPrices(1, C, id, { 1: 0, 100: 2000, 300: 4000, 1000: 6000 }); return db.prepare('SELECT * FROM vehicle_models WHERE id = ?').get(id); };
  M = mk('Ficticio 187'); M2 = mk('Outro 187');
  const lk = (name) => Number(db.prepare("INSERT INTO lv186_lookups (company_id, kind, name, active, created_at, updated_at) VALUES (1, 'canal_venda', ?, 1, 0, 0)").run(name).lastInsertRowid);
  canalCorp = lk('Corporativo'); canalSite = lk('Site');
  L.setSellerChannel(1, admin, 3, { channel_id: canalCorp });
});

test('187.15 cadastro: quem gerencia preços cria tarifa nomeada, por canal, com vigência, km livre e ativa/inativa', () => {
  assert.equal(stat(() => K.saveTariff(1, vendCorp, null, { name: 'X' })), 403);
  assert.equal(stat(() => K.saveTariff(1, lion, null, { name: 'X' })), 403);
  assert.equal(stat(() => K.tariffs(1, vendCorp)), 403);
  assert.equal(code(() => K.saveTariff(1, precos, null, {})), 'SEM_NOME');
  assert.equal(code(() => K.saveTariff(1, precos, null, { name: 'X', channel_id: 99999 })), 'OPCAO_INVALIDA');
  assert.equal(code(() => K.saveTariff(1, precos, null, { name: 'X', valid_from: '2027-02-01', valid_to: '2027-01-01' })), 'PERIODO_INVALIDO');
  const t = K.saveTariff(1, precos, null, { name: 'Balcão promocional' });
  assert.equal(t.channel_name, 'Todos os canais'); assert.equal(t.active, true); assert.equal(t.km_livre, false);
  assert.equal(code(() => K.saveTariff(1, precos, null, { name: 'balcão PROMOCIONAL' })), 'JA_EXISTE');
  assert.equal(stat(() => K.tariffDetail(2, outra, t.id)), 404, 'tarifa de outra empresa');
  assert.equal(stat(() => K.saveTariff(2, outra, t.id, { name: 'Y' })), 404);
  assert.equal(stat(() => K.setTariffPrices(2, outra, t.id, { prices: [{ category_id: C, daily: '1,00' }] })), 404);
  assert.equal(code(() => K.setTariffPrices(1, precos, t.id, { prices: [{ category_id: 99999, daily: '10,00' }] })), 'CATEGORIA_INVALIDA');
  assert.equal(code(() => K.setTariffPrices(1, precos, t.id, { prices: [{ category_id: C, daily: '0' }] })), 'VALOR_INVALIDO');
  const d = K.setTariffPrices(1, precos, t.id, { prices: [{ category_id: C, daily: '120,00' }, { category_id: C, model_id: M2.id, daily: '110,00' }] });
  const c = d.categories.find((x) => x.id === C);
  assert.equal(c.daily_cents, 12000); assert.equal(c.models.find((m) => m.id === M2.id).daily_cents, 11000); assert.equal(c.models.find((m) => m.id === M.id).daily_cents, null);
  assert.equal(c.models.find((m) => m.id === M.id).standard_cents, 15000, 'a diária padrão aparece ao lado e não muda');
  assert.equal(db.prepare('SELECT daily_cents FROM vehicle_models WHERE id = ?').pluck().get(M.id), 15000);
  assert.ok(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'precos.tarifa_precos'").pluck().get() >= 1);
});

test('187.15 cotação: sem tarifa é idêntica; com tarifa troca só a diária; Lion nunca escolhe; canal do vendedor', () => {
  const t = db.prepare("SELECT id FROM lv187_tariffs WHERE name = 'Balcão promocional'").pluck().get();
  const base = rs.quote(1, vendCorp, body());
  assert.equal(base.rental.dailyCents, 15000); assert.equal(base.tariff, undefined, 'sem tarifa escolhida não há chave nova');
  const q = rs.quote(1, vendCorp, body({ tariff_id: t }));
  assert.equal(q.rental.dailyCents, 12000, 'preço da categoria na tarifa'); assert.equal(q.tariff.name, 'Balcão promocional');
  assert.equal(q.km.cents, base.km.cents, 'quilometragem igual'); assert.equal(q.discount.pct, base.discount.pct, 'desconto progressivo igual');
  assert.equal(base.totalCents - q.totalCents, Math.round((3000 * 2) * (1 - base.discount.pct / 100)), 'a diferença é só a da diária');
  assert.equal(rs.quote(1, vendCorp, body({ tariff_id: t, model_id: M2.id })).rental.dailyCents, 11000, 'preço do modelo vence o da categoria');
  // Lion: a tarifa enviada é ignorada
  const ql = rs.quote(1, lion, body({ tariff_id: t }));
  assert.equal(ql.rental.dailyCents, 15000); assert.equal(ql.tariff, undefined);
  assert.equal(code(() => rs.quote(1, vendCorp, body({ tariff_id: 99999 }))), 'TARIFA_INVALIDA');
  assert.equal(stat(() => rs.quote(2, outra, body({ tariff_id: t }))), 404, 'tarifa de outra empresa não existe para ela');
  // tarifa de canal
  const corp = K.saveTariff(1, precos, null, { name: 'Corporativa', channel_id: canalCorp });
  K.setTariffPrices(1, precos, corp.id, { prices: [{ category_id: C, daily: '100,00' }] });
  const site = K.saveTariff(1, precos, null, { name: 'Site', channel_id: canalSite });
  K.setTariffPrices(1, precos, site.id, { prices: [{ category_id: C, daily: '90,00' }] });
  assert.equal(rs.quote(1, vendCorp, body({ tariff_id: corp.id })).rental.dailyCents, 10000, 'vendedor do canal Corporativo usa a tarifa do canal');
  assert.equal(code(() => rs.quote(1, vendCorp, body({ tariff_id: site.id }))), 'TARIFA_DE_OUTRO_CANAL');
  assert.equal(code(() => rs.quote(1, vendSemCanal, body({ tariff_id: corp.id }))), 'TARIFA_DE_OUTRO_CANAL');
  assert.equal(rs.quote(1, precos, body({ tariff_id: site.id })).rental.dailyCents, 9000, 'quem gerencia preços escolhe qualquer uma');
  assert.deepEqual(K.availableTariffs(1, vendCorp).map((x) => x.name), ['Balcão promocional', 'Corporativa']);
  assert.deepEqual(K.availableTariffs(1, vendSemCanal).map((x) => x.name), ['Balcão promocional']);
  assert.equal(stat(() => K.availableTariffs(1, lion)), 403);
  // inativa e fora da vigência
  K.saveTariff(1, precos, corp.id, { active: false });
  assert.equal(code(() => rs.quote(1, vendCorp, body({ tariff_id: corp.id }))), 'TARIFA_INATIVA');
  K.saveTariff(1, precos, corp.id, { active: true, valid_to: '2020-01-01' });
  assert.equal(code(() => rs.quote(1, vendCorp, body({ tariff_id: corp.id }))), 'TARIFA_INATIVA');
  K.saveTariff(1, precos, corp.id, { valid_to: '' });
});

test('187.15 pedido gravado mantém a tarifa; Tarifa Acordo tem precedência; calendário 183 soma por cima; km livre incluído', () => {
  const t = db.prepare("SELECT id FROM lv187_tariffs WHERE name = 'Balcão promocional'").pluck().get();
  const r = rs.createRequest(1, vendCorp, body({ tariff_id: t }));
  assert.equal(JSON.parse(r.input_json).tariff_id, t);
  assert.equal(JSON.parse(r.quote_json).rental.dailyCents, 12000);
  // o Lion altera o período: a tarifa escolhida pela pessoa continua; o Lion não troca a tarifa
  const outraTarifa = K.saveTariff(1, precos, null, { name: 'Mais barata' }); K.setTariffPrices(1, precos, outraTarifa.id, { prices: [{ category_id: C, daily: '50,00' }] });
  const r2 = rs.updateProposal(1, lion, r.id, { end_at: ts('2027-08-13'), tariff_id: outraTarifa.id });
  assert.equal(JSON.parse(r2.input_json).tariff_id, undefined, 'tarifa nova vinda do Lion é descartada');
  assert.equal(JSON.parse(r2.quote_json).rental.dailyCents, 15000, 'e volta a valer a tabela padrão (nunca a tarifa que o Lion pediu)');
  const r3 = rs.updateProposal(1, vendCorp, r.id, { tariff_id: t });
  const r4 = rs.updateProposal(1, lion, r.id, { end_at: ts('2027-08-12') });
  assert.equal(JSON.parse(r4.input_json).tariff_id, t, 'sem mexer na tarifa, o Lion mantém a que a pessoa escolheu');
  assert.equal(JSON.parse(r4.quote_json).rental.dailyCents, 12000); assert.ok(r3);
  // Tarifa Acordo tem precedência
  const gancho = () => ({ dailyCents: 9900, maxDiscountPct: 62, agreement: { identifier: 'ACORDO-FICTICIO', mode: 'fixo' } });
  cat.quoteRateHooks.push(gancho);
  try {
    const q = rs.quote(1, vendCorp, body({ tariff_id: t }));
    assert.equal(q.rental.dailyCents, 9900); assert.equal(q.agreement.identifier, 'ACORDO-FICTICIO'); assert.equal(q.tariff, undefined, 'com acordo, a tarifa de balcão não entra');
  } finally { cat.quoteRateHooks.splice(cat.quoteRateHooks.indexOf(gancho), 1); }
  // calendário 183 soma por cima da diária da tarifa (sábado e domingo com 20%)
  T183.salvarConfig(1, admin, { ativo: true, fds_pct: 20, dias_semana: [0, 6] });
  try {
    const fds = { start_at: ts('2027-08-13'), end_at: ts('2027-08-16') }; // sex, sáb, dom
    const semTarifa = rs.quote(1, vendCorp, body(fds)); const comTarifa = rs.quote(1, vendCorp, body({ ...fds, tariff_id: t }));
    assert.equal(semTarifa.rental.calendar.cents, Math.round(15000 * 0.2) * 2);
    assert.equal(comTarifa.rental.calendar.cents, Math.round(12000 * 0.2) * 2, 'o acréscimo de calendário incide sobre a diária da tarifa');
    assert.equal(comTarifa.rental.cents, 12000 * 3 + 2400 * 2);
  } finally { T183.salvarConfig(1, admin, { ativo: false }); }
  // km livre incluído na diária: quilometragem a R$ 0, sem franquia, mesmo com menos de 3 diárias
  const livre = K.saveTariff(1, precos, null, { name: 'Tudo incluído', km_livre: true });
  K.setTariffPrices(1, precos, livre.id, { prices: [{ category_id: C, daily: '200,00' }] });
  const ql = rs.quote(1, vendCorp, body({ tariff_id: livre.id }));
  assert.equal(ql.days, 2); assert.equal(ql.km.package, 'livre'); assert.equal(ql.km.cents, 0); assert.equal(ql.km.franchiseKm, null);
  assert.equal(ql.rental.dailyCents, 20000); assert.equal(ql.tariff.km_livre, true);
  assert.equal(code(() => rs.quote(1, vendCorp, body({ km_package: 'livre' }))), 'KM_LIVRE_MINIMO', 'sem tarifa, o km livre continua exigindo 3 diárias');
  // tarifa sem preço para o veículo: vale a tabela padrão
  const vazia = K.saveTariff(1, precos, null, { name: 'Sem preços' });
  const qv = rs.quote(1, vendCorp, body({ tariff_id: vazia.id }));
  assert.equal(qv.rental.dailyCents, 15000); assert.equal(qv.tariff, undefined);
});
