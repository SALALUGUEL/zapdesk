// ---------------------------------------------------------------------------
// Procura SEM ACENTO e sem diferença de maiúsculas (frente 209 em Clientes; frente 219 — P-215c — nas demais listas).
// O LIKE do SQLite só ignora maiúsculas de letras SEM acento: "joao" não acha "João" e "JOÃO" não acha "joão".
// `crm_norm` é a função registrada no banco pela frente 209 (nasceu em src/crm/customers.js e passou para cá, igual, para
// as outras listas usarem a MESMA função sem importar o módulo de Clientes): tira os acentos e passa para minúsculas.
// Uso na consulta:  instr(crm_norm(coluna), ?) > 0   com o termo já passado por semAcento().
// Não registra migração nem grava nada; só é preciso importar este arquivo antes de preparar a consulta.
// ---------------------------------------------------------------------------
import { db } from '../db.js';

export const semAcento = (x) => String(x ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/**
 * 220 (P-219d): trecho de consulta "alguma destas colunas contém o termo, sem acento e sem diferença de maiúsculas".
 * Devolve { sql, args } para entrar num OR ao lado dos LIKE que já existem (placa, número e CPF/CNPJ continuam como eram).
 * `cols` são nomes de coluna escritos no código (nunca texto vindo de fora).
 */
export function contemSemAcento(cols, termo) {
  const t = semAcento(String(termo ?? '').trim());
  return { sql: cols.map((c) => `instr(crm_norm(${c}), ?) > 0`).join(' OR '), args: cols.map(() => t) };
}
db.function('crm_norm', { deterministic: true }, (x) => (x == null ? '' : semAcento(x)));
