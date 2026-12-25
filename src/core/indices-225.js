// ---------------------------------------------------------------------------
// LISTAS DE RH, JURÍDICO, PATRIMÔNIO, COMPRAS E ALIENAÇÃO COM VOLUME (frente 225, P-219e e P-224a) — índices medidos
// (migração 225_indices). Só CREATE INDEX IF NOT EXISTS: nada é apagado nem alterado, e nenhuma consulta muda de
// resultado (o índice só muda o caminho que o banco percorre). Medidos sobre a base fictícia do ensaio de carga da 212
// acrescida de 3.000 colaboradores, 10.000 processos, 20.000 bens, 10.000 compras e 6.000 contratos de alienação, sem
// ANALYZE (como na produção), cronometrando cada lista e conferindo o plano com EXPLAIN QUERY PLAN. Mesmo padrão da
// 137, da 212 e da 216; importado logo depois da 216 em src/lion/index.js. Relatório: docs/DESEMPENHO-216.md, seção
// "Frente 225".
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { migration } from './migrate.js';

const hasTable = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const hasCol = (t, c) => hasTable(t) && db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c);

// [nome, tabela, colunas, colunas exigidas]. Tabela/coluna ausente (instalação antiga) = pula.
export const INDICES_225 = [
  // Compras › Reposição, Alertas, resumo e a abertura do módulo: "este item do estoque tem compra em aberto?" — só havia
  // índice pela compra; para cada item do estoque o banco lia todos os itens de compra (Reposição: 27 s com 5.000 itens
  // e 30.000 itens de compra)
  ['idx225_purchase_items_item', 'purchase_items', '(item_id)', ['item_id']],
  // Jurídico › Processos: próximo prazo em aberto e próxima audiência de cada processo da lista (antes: todos os prazos
  // e todas as audiências lidos para cada um dos 2.000 processos)
  ['idx225_ld_case', 'legal_deadlines', '(case_id, status, due_date)', ['case_id', 'status', 'due_date']],
  ['idx225_lh_case', 'legal_hearings', '(case_id, status, date, time)', ['case_id', 'status', 'date', 'time']],
  // Jurídico › Notificações › clientes com conta vencida: a última notificação de cada CPF/CNPJ
  ['idx225_ln_doc', 'legal_notices', '(company_id, doc, id)', ['doc']],
  // Cadastros LOCAVIA › contratos com fornecedor: quantos itens ativos cada contrato tem (o índice que existia começa
  // pela empresa, e a contagem procura só pelo contrato)
  ['idx225_sci_contract', 'lv186_supplier_contract_items', '(contract_id, active)', ['contract_id', 'active']],
  // Alienação: veículos de cada contrato (placas da lista e a regra de quem é restrito a unidades)
  ['idx225_alien_v_contract', 'p170_alien_vehicles', '(contract_id)', ['contract_id']],
  // Compras › Movimentações: quanto de cada saída já foi devolvido (antes: todas as movimentações lidas para cada saída da lista)
  ['idx225_stock_mov_reverses', 'stock_movements', '(reverses_id)', ['reverses_id']],
];

migration('225_indices', (d) => {
  for (const [name, table, cols, need] of INDICES_225) {
    if (!hasTable(table) || need.some((c) => !hasCol(table, c))) continue;
    d.exec(`CREATE INDEX IF NOT EXISTS ${name} ON ${table}${cols}`);
  }
});
