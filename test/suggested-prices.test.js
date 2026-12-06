// Tabela de preços sugerida: cota em todas as categorias e nunca sobrescreve o que a empresa cadastrou. Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-sp-'));

let db, sp, cat;
before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  sp = await import('../src/lion/suggested-prices.js');
  cat = await import('../src/lion/catalog.js');
});

test('nos testes automáticos a migração não mexe no catálogo', () => {
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM vehicle_models').get().n, 0);
});

test('preços já cadastrados pela empresa são mantidos', () => {
  db.prepare("UPDATE vehicle_categories SET daily_cents = 99900 WHERE company_id = 1 AND code = 'popular'").run();
  db.prepare("UPDATE fee_types SET cents = 7700, active = 1 WHERE company_id = 1 AND code = 'entrega'").run();
  db.prepare("UPDATE protection_plans SET deductible = 'Franquia própria' WHERE company_id = 1 AND code = 'ouro'").run();
  const out = sp.applySuggestedPrices(db, 1);
  assert.equal(out.models, sp.SUGGESTED_MODELS.length);
  assert.equal(db.prepare("SELECT daily_cents FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get().daily_cents, 99900);
  assert.equal(db.prepare("SELECT cents FROM fee_types WHERE company_id = 1 AND code = 'entrega'").get().cents, 7700);
  const ouro = db.prepare("SELECT deductible, coverages FROM protection_plans WHERE company_id = 1 AND code = 'ouro'").get();
  assert.equal(ouro.deductible, 'Franquia própria');
  assert.match(ouro.coverages, /pneus/);
  // segunda vez não duplica nada
  const again = sp.applySuggestedPrices(db, 1);
  assert.deepEqual(again, { categories: 0, km: 0, models: 0, fees: 0, protections: 0 });
});

test('dá para cotar todos os veículos sugeridos, em todos os pacotes e proteções', () => {
  const models = db.prepare('SELECT id, brand, model FROM vehicle_models WHERE company_id = 1').all();
  for (const m of models) {
    for (const km_package of ['1', '100', '300', '1000']) {
      const q = cat.quoteFromCatalog(1, { model_id: m.id, days: 3, km_package, protection: 'prata', fees: [{ code: 'condutor_adicional' }] });
      assert.ok(q.totalCents > 0, `${m.brand} ${m.model} ${km_package}`);
    }
    const livre = cat.quoteFromCatalog(1, { model_id: m.id, days: 5, km_package: 'livre' });
    assert.ok(livre.totalCents > 0);
  }
  // exemplo conferido à mão: Fiat Mobi, 3 diárias, 300 km/dia, Prata
  const mobi = db.prepare("SELECT id FROM vehicle_models WHERE model = 'Mobi'").get().id;
  const q = cat.quoteFromCatalog(1, { model_id: mobi, days: 3, km_package: '300', protection: 'prata' });
  assert.equal(q.rental.cents, 3 * 14000);
  assert.equal(q.km.cents, 3 * 4000);
  assert.equal(q.discount.pct, 4);
  assert.equal(q.protection.cents, Math.round(7200000 * 0.00115 * 3));
});
