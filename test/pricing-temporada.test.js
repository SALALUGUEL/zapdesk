// Precificação rodada 2 (migração 110): temporadas/feriados da Precificação aplicados na COTAÇÃO como opção da
// empresa (rent_temporada_cotacao, desligada por padrão). Desligada = preço E hash da proposta idênticos aos de sempre;
// ligada sem temporada no período = idênticos também; ligada com temporada = ajuste pela média dos % das diárias.
// Ligar só por pessoa com precos.aprovar (Lion nunca); isolamento entre empresas.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-pricing110-'));
let db, P, cat, resv, cfg, prec, M;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const precos = U(2, 'agent', 1, '["precos.ver","precos.aprovar"]');
const tabela = U(3, 'agent', 1, '["precos.gerenciar"]');
const lion = { type: 'lion' };
const ts = (isoDay, h = 10) => Math.floor(Date.parse(`${isoDay}T${String(h).padStart(2, '0')}:00:00-04:00`) / 1000);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  P = await import('../src/lion/pricing.js');
  cat = await import('../src/lion/catalog.js');
  resv = await import('../src/lion/reservations.js');
  cfg = await import('../src/rent/config.js');
  prec = await import('../src/precificacao.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, perms, role] of [[1, '[]', 'admin'], [2, precos.user.permissions], [3, tabela.user.permissions]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, 1, ?)").run(id, `U${id}`, `u${id}`, role || 'agent', perms);
  // tabela de preços de TESTE (valores fictícios)
  const catId = Number(db.prepare("INSERT INTO vehicle_categories (company_id, code, name, daily_cents, active) VALUES (1, 'TST', 'Teste', 10000, 1)").run().lastInsertRowid);
  const mid = cat.saveModel(1, null, { category_id: catId, brand: 'Marca', model: 'Modelo', daily_cents: 10000, units: 5 });
  cat.saveKmPrices(1, catId, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 6000 });
  M = db.prepare('SELECT * FROM vehicle_models WHERE id = ?').get(mid);
  // 183: este arquivo confere preços exatos de tabela; a tarifa por calendário (padrão do dono, ligada por padrão) fica DESLIGADA aqui
  for (const c of db.prepare('SELECT id FROM companies').all()) db.prepare('INSERT INTO tarifa_calendario (company_id, ativo, updated_at) VALUES (?, 0, 0) ON CONFLICT(company_id) DO UPDATE SET ativo = 0').run(c.id);
});

const input = (start, end) => ({ model_id: M.id, start_at: ts(start), end_at: ts(end), km_package: '100', protection: null, fees: [] });

test('motor puro: sem season (ou soma zero) o resultado é idêntico; com season ajusta pela média e não fica negativo', () => {
  const p = { days: 4, dailyCents: 10000, kmPackage: '100', kmPrices: { 100: 2000 } };
  const base = P.calculateQuote(p);
  assert.deepEqual(P.calculateQuote({ ...p, season: undefined }), base);
  assert.deepEqual(P.calculateQuote({ ...p, season: { dayPcts: [0, 0, 0, 0], hits: [] } }), base, 'tudo zero = nada muda (nem chave nova)');
  assert.equal(P.seasonAdjustment(null, 40000, 4), null);
  const q = P.calculateQuote({ ...p, season: { dayPcts: [20, 20, 0, 0], hits: [{ id: 1, name: 'Feriado', pct: 20, days: 2 }] } });
  assert.equal(q.rental.baseCents, 40000);
  assert.equal(q.rental.season.cents, 4000, '40.000 × (20+20) ÷ (100 × 4)');
  assert.equal(q.rental.cents, 44000);
  assert.equal(q.discount.baseCents, 44000 + 8000, 'o desconto progressivo vale sobre a locação já ajustada + km');
  assert.equal(q.totalCents, 44000 + 8000 - q.discount.cents);
  const neg = P.seasonAdjustment({ dayPcts: [-150] }, 10000, 1);
  assert.equal(neg.cents, -10000, 'nunca deixa a locação negativa');
});

test('mesmo critério de data da Precificação (seasonHits), inclusive virada de ano e categoria', () => {
  const seasons = [
    { id: 1, name: 'Fim de ano', recurring: 1, start_date: '2025-12-20', end_date: '2026-01-05', pct: 15, category_id: null, active: 1 },
    { id: 2, name: 'Evento SUV', recurring: 0, start_date: '2026-07-10', end_date: '2026-07-12', pct: 10, category_id: 99, active: 1 },
  ];
  for (const d of ['2026-12-19', '2026-12-31', '2027-01-03', '2027-01-06', '2026-07-11']) {
    for (const catId of [1, 99]) {
      const a = prec.seasonAdjust(seasons, d, catId).pct;
      const b = P.seasonDayPcts(seasons, [d], catId).dayPcts[0];
      assert.equal(b, a, `${d} cat ${catId}`);
    }
  }
});

test('opção desligada (padrão): cotação e hash idênticos mesmo com temporada cadastrada', () => {
  assert.equal(cfg.temporadaCotacaoOn(1), false);
  const i = input('2026-12-24', '2026-12-28');
  const before = cat.quoteFromCatalog(1, i);
  const h0 = resv.quoteHash(i, before);
  prec.createSeason(1, precos, { name: 'Natal (teste)', kind: 'feriado', start_date: '2026-12-24', end_date: '2026-12-25', recurring: 1, pct: '30' });
  const after = cat.quoteFromCatalog(1, i);
  assert.deepEqual(after, before);
  assert.equal(resv.quoteHash(i, after), h0, 'desligada = hash idêntico');
  assert.equal(after.rental.season, undefined);
});

test('ligar só com precos.aprovar (Lion e precos.gerenciar não); auditado', () => {
  assert.throws(() => cfg.setOption(1, lion, 'rent_temporada_cotacao', true), { code: 'SEM_PERMISSAO' });
  assert.throws(() => cfg.setOption(1, tabela, 'rent_temporada_cotacao', true), { code: 'SEM_PERMISSAO' });
  const o = cfg.setOption(1, precos, 'rent_temporada_cotacao', true);
  assert.equal(o.rent_temporada_cotacao.on, true);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'locacao.opcao' AND detail LIKE '%rent_temporada_cotacao%'").get());
});

test('ligada: sem temporada no período = idêntico; com temporada = ajuste nas diárias que caem nela; outra empresa não afetada', () => {
  const fora = input('2026-03-10', '2026-03-13');
  cfg.setOption(1, precos, 'rent_temporada_cotacao', false);
  const offQ = cat.quoteFromCatalog(1, fora);
  cfg.setOption(1, precos, 'rent_temporada_cotacao', true);
  const onQ = cat.quoteFromCatalog(1, fora);
  assert.deepEqual(onQ, offQ);
  assert.equal(resv.quoteHash(fora, onQ), resv.quoteHash(fora, offQ));
  const i = input('2026-12-23', '2026-12-27'); // 4 diárias: 23, 24, 25, 26 → 24 e 25 na temporada de 30%
  const q = cat.quoteFromCatalog(1, i);
  assert.ok(q.rental.season, 'temporada aplicada');
  assert.deepEqual(q.rental.season.dayPcts, [0, 30, 30, 0]);
  assert.equal(q.rental.season.cents, Math.round((q.rental.baseCents * 60) / 400));
  assert.equal(q.rental.cents, q.rental.baseCents + q.rental.season.cents);
  assert.equal(q.rental.season.hits[0].name, 'Natal (teste)');
  cfg.setOption(1, precos, 'rent_temporada_cotacao', false);
  assert.equal(cat.quoteFromCatalog(1, i).rental.season, undefined, 'desligar volta ao preço de sempre');
  assert.equal(cfg.temporadaCotacaoOn(2), false, 'opção é por empresa');
});
