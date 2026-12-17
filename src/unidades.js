import { migration, hasColumn } from './core/migrate.js';

// ---------------------------------------------------------------------------
// Escopo por unidade (Missão M07) — migração 059.
// Só ADICIONA: a unidade do carro (fleet_vehicles.unit_id → units.id da migração 042)
// e a marca "restrito às suas unidades" por funcionário (user_unit_scope). As unidades
// de cada funcionário continuam em user_units (042). As regras ficam em src/core/escopo.js;
// a administração, em src/empresas.js. Documentação: docs/EMPRESAS.md
// Carregado em src/lion/index.js depois da Frota (030) e das empresas/unidades (042).
// ---------------------------------------------------------------------------

migration('059_unidades_escopo', (d) => {
  if (!hasColumn('fleet_vehicles', 'unit_id')) d.exec('ALTER TABLE fleet_vehicles ADD COLUMN unit_id INTEGER');
  d.exec(`
  CREATE INDEX IF NOT EXISTS idx_fleet_vehicles_unit ON fleet_vehicles(company_id, unit_id);
  CREATE TABLE IF NOT EXISTS user_unit_scope (
    user_id INTEGER PRIMARY KEY,
    company_id INTEGER NOT NULL,
    restricted INTEGER NOT NULL DEFAULT 0,   -- 1 = só vê os carros (e registros deles) das suas unidades
    updated_by INTEGER, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_user_unit_scope_company ON user_unit_scope(company_id, restricted);`);
});
