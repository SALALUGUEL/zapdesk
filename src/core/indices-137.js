// ---------------------------------------------------------------------------
// SAL CORE + QUALITY (frente 137) — índices medidos (migração 137_indices). Só CREATE INDEX IF NOT EXISTS: nada é
// apagado nem alterado. Escolhidos medindo as rotas mais usadas num banco sintético grande (20 mil clientes e
// conversas, 300 mil mensagens e registros de auditoria, 60 mil lançamentos, 20 mil faturas, 1.500 carros, 15 mil OS)
// com EXPLAIN QUERY PLAN: cada índice tira uma varredura completa de uma consulta de lista, painel ou relatório.
// Este arquivo é importado por ÚLTIMO em src/lion/index.js: a migração roda depois de todas as tabelas existirem.
// Documentação: docs/ARQUITETURA.md (seção "Índices e desempenho (137)").
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { migration } from './migrate.js';

const hasTable = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const hasCol = (t, c) => hasTable(t) && db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c);

// [nome, tabela, colunas/expressão, colunas exigidas]. Tabela/coluna ausente (instalação antiga) = pula.
export const INDICES_137 = [
  // CRM: lista de clientes (ordem por atualização + contagens por cliente sem varrer pedidos e oportunidades)
  ['idx137_customers_updated', 'customers', '(company_id, updated_at)', ['updated_at']],
  ['idx137_resv_customer', 'reservation_requests', '(customer_id)', ['customer_id']],
  ['idx137_opp_customer', 'opportunities', '(customer_id, stage)', ['customer_id']],
  // painéis (pedidos por período de criação: Comercial, Diretoria, BI)
  ['idx137_resv_created', 'reservation_requests', '(company_id, created_at)', ['created_at']],
  // auditoria: lista mais recente, filtros por entidade/ação e históricos de cada registro
  ['idx137_audit_company_id', 'audit_log', '(company_id, id)', []],
  ['idx137_audit_entity', 'audit_log', '(company_id, entity, entity_id)', ['entity', 'entity_id']],
  ['idx137_audit_action', 'audit_log', '(company_id, action)', ['action']],
  // Frota: OS em aberto de cada carro (pendências da lista de veículos e do painel)
  ['idx137_fwo_vehicle_status', 'fleet_work_orders', '(vehicle_id, status)', ['vehicle_id']],
  // Frota: saída em aberto de cada carro (situação na lista de veículos, painel e pendências)
  ['idx137_fleet_use_open', 'fleet_uses', '(vehicle_id, returned_at, start_date)', ['vehicle_id', 'returned_at']],
  // atendimento: listas Fila/Todas/Fechadas/Web ordenadas pela última mensagem
  ['idx137_chats_last', 'chats', '(last_at)', ['last_at']],
  ['idx137_chats_status_last', 'chats', '(status, last_at)', ['status', 'last_at']],
  // Caixa: saldo da conta numa data (cobre a soma sem ler a tabela)
  ['idx137_fin_mov_saldo', 'fin_movements', '(account_id, date, amount_cents)', ['account_id', 'date']],
  // Rentabilidade/BI/Diretoria: lançamentos do Financeiro pela competência (vencimento ou data de criação em Cuiabá).
  // A expressão é IGUAL à de src/frota/rentabilidade.js: se mudar lá, mude aqui (senão o índice deixa de ser usado).
  ['idx137_fin_competencia', 'fin_entries', "(company_id, COALESCE(due_date, date(created_at, 'unixepoch', '-4 hours')))", ['due_date', 'created_at']],
  // Contabilidade: balancete/DRE/razão somam as linhas sem ler a tabela
  ['idx137_acc_lines_cover', 'acc_lines', '(entry_id, removed_at, account_id, debit_cents, credit_cents)', ['removed_at']],
];

migration('137_indices', (d) => {
  for (const [name, table, cols, need] of INDICES_137) {
    if (!hasTable(table) || need.some((c) => !hasCol(table, c))) continue;
    d.exec(`CREATE INDEX IF NOT EXISTS ${name} ON ${table}${cols}`);
  }
});
