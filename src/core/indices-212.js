// ---------------------------------------------------------------------------
// ENSAIO DE CARGA (frente 212) — índices medidos (migração 212_indices). Só CREATE INDEX IF NOT EXISTS: nada é apagado
// nem alterado. Escolhidos no ensaio de carga (docs/ENSAIO-CARGA-212.md): base fictícia com 3.000 clientes, 150 carros e
// ~2 anos de movimento (20 mil locações, contratos e faturas, 27 mil lançamentos, 300 mil mensagens, 360 mil registros de
// auditoria), cronometrando CADA consulta de cada rota GET e conferindo o plano com EXPLAIN QUERY PLAN — sem ANALYZE,
// como na produção. Mesmo padrão da 137 (src/core/indices-137.js); importado logo depois dela em src/lion/index.js.
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { migration } from './migrate.js';

const hasTable = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const hasCol = (t, c) => hasTable(t) && db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c);

// [nome, tabela, colunas, colunas exigidas]. Tabela/coluna ausente (instalação antiga) = pula.
export const INDICES_212 = [
  // Faturamento › A faturar e "gerar fatura" do RAC: faturas anteriores da MESMA locação/contrato (antes: varria todas
  // as faturas da empresa para cada locação — 7,5 s para montar a lista com 20 mil faturas)
  ['idx212_invoices_resv', 'invoices', '(reservation_id)', ['reservation_id']],
  ['idx212_invoices_contract', 'invoices', '(contract_id)', ['contract_id']],
  ['idx212_invoices_contract_number', 'invoices', '(contract_number)', ['contract_number']],
  // fatura de uma cobrança do Financeiro (composição do RAC, conferência de integridade, visão 360º do cliente)
  ['idx212_invoices_fin', 'invoices', '(fin_entry_id)', ['fin_entry_id']],
  // lista de faturas e exportação (mais recentes primeiro) e painéis por data de emissão
  ['idx212_invoices_issue', 'invoices', '(company_id, issue_date, id)', ['issue_date']],
  // Reservas › Lista, Mapa e Kanban (174): saída/devolução de cada reserva. Sem ele o banco, para achar a última devolução
  // de CADA reserva, percorria todas as saídas da empresa (0,6 s por tela com 20 mil locações; 0,04 s com o índice)
  ['idx212_fleet_use_resv_ret', 'fleet_uses', '(company_id, reservation_id, returned_at)', ['reservation_id', 'returned_at']],
  // lista de contratos (mais recentes primeiro: sem o índice o banco ordenava 20 mil contratos inteiros, com o texto)
  ['idx212_contracts_created', 'contracts', '(company_id, created_at)', ['created_at']],
  // contratos de um cliente (visão 360º, relatório LGPD, relacionamento)
  ['idx212_contracts_customer', 'contracts', '(company_id, customer_id)', ['customer_id']],
];

migration('212_indices', (d) => {
  for (const [name, table, cols, need] of INDICES_212) {
    if (!hasTable(table) || need.some((c) => !hasCol(table, c))) continue;
    d.exec(`CREATE INDEX IF NOT EXISTS ${name} ON ${table}${cols}`);
  }
});
