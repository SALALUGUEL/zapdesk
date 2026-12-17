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

// ---------------------------------------------------------------------------
// Escopo por unidade nos demais módulos — migração 072.
// Só ADICIONA a coluna unit_id (unidade, opcional) onde o registro não tinha como se ligar a uma unidade:
//  - fin_accounts (contas e caixas, 046) — as movimentações e o extrato seguem a conta;
//  - fin_entries (cobranças e pagamentos do Financeiro, 035) — sem unidade, vale a do carro da placa;
//  - invoices e receipts (faturas e recibos, 043) — sem unidade, a fatura vale pela placa e o recibo pela fatura;
//  - purchases (requisições e pedidos de compra, 049) — sem unidade, vale a do local de entrega.
// hr_employees.unit_id (050) e stock_locations.unit_id (049) já existiam.
// As tabelas são criadas pelos módulos carregados antes deste arquivo (src/lion/index.js); a checagem
// de existência só protege bancos de teste que não carregam todos os módulos.
// ---------------------------------------------------------------------------
migration('072_unidade_modulos', (d) => {
  const exists = (t) => !!d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
  for (const t of ['fin_accounts', 'fin_entries', 'invoices', 'receipts', 'purchases']) {
    if (!exists(t)) continue;
    if (!hasColumn(t, 'unit_id')) d.exec(`ALTER TABLE ${t} ADD COLUMN unit_id INTEGER`);
    d.exec(`CREATE INDEX IF NOT EXISTS idx_${t}_unit ON ${t}(company_id, unit_id)`);
  }
});
