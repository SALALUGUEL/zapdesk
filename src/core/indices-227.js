// ---------------------------------------------------------------------------
// LOTES CONTÁBEIS COM VOLUME (frente 227, P-225b) — índice medido (migração 227_indices). Só CREATE INDEX IF NOT EXISTS:
// nada é apagado nem alterado, e nenhuma consulta muda de resultado (o índice só muda o caminho que o banco percorre).
// Medido sobre a base fictícia do ensaio de carga da 212 acrescida de 51.181 lançamentos contábeis (gerados pela regra
// do sistema, 24 meses) e de 480 lotes mensais (24 gerados pela regra do sistema, cada um repetido em 20 versões; o
// arquivo de cada lote tem de 4 a 7 MB), sem ANALYZE, cronometrando a lista e conferindo o plano com EXPLAIN QUERY PLAN.
// Mesmo padrão da 137, da 212, da 216 e da 225; importado logo depois da 225 em src/lion/index.js.
// Relatório: docs/DESEMPENHO-216.md, seção "Frente 227".
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { migration } from './migrate.js';

const hasTable = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const hasCol = (t, c) => hasTable(t) && db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c);

/** Nome do índice que a lista de lotes usa (src/contabil-lotes.js, listBatches — lá o nome está escrito, não importado: ver o comentário de lá). */
export const IDX_LOTES_RESTO = 'idx227_acc_batches_resto';
/**
 * As colunas do lote que ficam DEPOIS do arquivo (zip) na linha da tabela. O banco guarda a linha em sequência: para ler
 * uma coluna que vem depois do arquivo ele percorre o arquivo inteiro (4 a 7 MB por lote), mesmo sem devolvê-lo. Com estas
 * colunas num índice, a lista as lê do índice e não passa pelo arquivo (200 lotes: 0,46 s → 0,002 s).
 */
export const COLUNAS_DEPOIS_DO_ZIP = ['entries', 'lines', 'debit_cents', 'credit_cents', 'reason', 'created_by', 'created_at', 'sent_at', 'sent_by', 'sent_date', 'sent_via', 'sent_note', 'replaced_by_id', 'replaced_at'];

// [nome, tabela, colunas, colunas exigidas]. Tabela/coluna ausente (instalação antiga) = pula.
export const INDICES_227 = [
  [IDX_LOTES_RESTO, 'acc_export_batches', `(id, ${COLUNAS_DEPOIS_DO_ZIP.join(', ')})`, COLUNAS_DEPOIS_DO_ZIP],
];

migration('227_indices', (d) => {
  for (const [name, table, cols, need] of INDICES_227) {
    if (!hasTable(table) || need.some((c) => !hasCol(table, c))) continue;
    d.exec(`CREATE INDEX IF NOT EXISTS ${name} ON ${table}${cols}`);
  }
});
