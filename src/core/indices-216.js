// ---------------------------------------------------------------------------
// DESEMPENHO COM DOIS ANOS DE DADOS (frente 216, P-212e) — índices medidos (migração 216_indices). Só
// CREATE INDEX IF NOT EXISTS: nada é apagado nem alterado, e nenhuma consulta muda de resultado (o índice só muda o
// caminho que o banco percorre). Escolhidos sobre a base fictícia do ensaio de carga da 212 (3.000 clientes, 150 carros,
// ~2 anos de movimento), cronometrando cada consulta das telas que levavam de 0,3 a 0,8 s e conferindo o plano com
// EXPLAIN QUERY PLAN — sem ANALYZE, como na produção. Mesmo padrão da 137 e da 212; importado logo depois da 212 em
// src/lion/index.js. Relatório: docs/DESEMPENHO-216.md.
// Índice com EXPRESSÃO (como o idx137_fin_competencia): o banco só o usa quando a consulta escreve a MESMA expressão —
// por isso as consultas não foram reescritas.
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { migration } from './migrate.js';

const hasTable = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const hasCol = (t, c) => hasTable(t) && db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c);

// [nome, tabela, colunas, colunas exigidas]. Tabela/coluna ausente (instalação antiga) = pula.
export const INDICES_216 = [
  // Fiscal › Reforma tributária, apuração e RBT12: faturas do CNPJ por mês de competência (antes: todas as faturas do
  // CNPJ, 24 vezes por tela — 0,6 s) e, no regime de caixa, por mês do pagamento. (Em src/fiscal.js a ordenação
  // virou "ORDER BY +i.number": sem o "+", o banco preferia o índice único (CNPJ, número), que já vem em ordem, e lia
  // todas as faturas do CNPJ para cada mês.)
  ['idx216_invoices_competencia', 'invoices', "(company_id, entity_id, COALESCE(competence, substr(issue_date, 1, 7)))", ['entity_id', 'competence', 'issue_date']],
  // regime de caixa do Fiscal e "recebido no mês" do painel do Lion (faturas pagas no mês)
  ['idx216_invoices_pago_mes', 'invoices', '(company_id, status, substr(paid_at, 1, 7), entity_id)', ['status', 'paid_at', 'entity_id']],
  // Indicadores (BI): faturas que venceram no período (inadimplência) e faturas pagas no período (recebido)
  ['idx216_invoices_venc', 'invoices', '(company_id, due_date)', ['due_date']],
  ['idx216_invoices_pago', 'invoices', '(company_id, status, paid_at)', ['status', 'paid_at']],
  // painel do Lion: contratos emitidos/aceitos/assinados/cancelados no período e "contratos emitidos" — sem ler a linha
  // inteira do contrato (o texto congelado do contrato pesa ~10 KB por linha)
  ['idx216_contracts_datas', 'contracts', '(company_id, created_at, accepted_at, signed_at, cancelled_at)', ['created_at', 'accepted_at', 'signed_at', 'cancelled_at']],
  ['idx216_contracts_status', 'contracts', '(company_id, status, reservation_id, accepted_at, signed_at)', ['status', 'reservation_id', 'accepted_at', 'signed_at']],
  // painel do Lion › integrações: última atividade de cada integração no registro de auditoria
  ['idx216_audit_action_at', 'audit_log', '(company_id, action, at)', ['action', 'at']],
  // alertas da frota: checklist do motorista aguardando conferência, por carro
  ['idx216_insp_pendente', 'fleet_inspections', '(vehicle_id, review_status, source)', ['vehicle_id', 'review_status', 'source']],
  // painel do Lion: pedidos aprovados no período
  ['idx216_resv_aprovado', 'reservation_requests', '(company_id, approved_at)', ['approved_at']],
  // inadimplência (conceito único, 171): cobranças do cliente pelo cadastro — a lista de inadimplentes confere 500
  // clientes, um a um
  ['idx216_fin_customer', 'fin_entries', '(company_id, customer_id)', ['customer_id']],
  // rentabilidade/custo total do carro mês a mês: multas e OS concluídas do período
  ['idx216_fines_data', 'fleet_fines', '(company_id, infraction_date)', ['infraction_date']],
  ['idx216_fwo_concluida', 'fleet_work_orders', '(company_id, status, finished_date)', ['status', 'finished_date']],
];

migration('216_indices', (d) => {
  for (const [name, table, cols, need] of INDICES_216) {
    if (!hasTable(table) || need.some((c) => !hasCol(table, c))) continue;
    d.exec(`CREATE INDEX IF NOT EXISTS ${name} ON ${table}${cols}`);
  }
});
