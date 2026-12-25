// ---------------------------------------------------------------------------
// 225 (P-219e, P-224a) — CONSULTA PREPARADA UMA VEZ. `db.prepare(sql)` dentro de um laço (uma vez por linha da lista)
// custa tempo e memória do SQLite (fora da memória que o Node vigia — foi o que a frente 224 achou em
// src/frota/garantia.js). `preparada(sql)` devolve sempre a mesma consulta preparada para o mesmo texto: o resultado não muda,
// só deixa de ser preparada de novo. O texto tem de ser FIXO (sem valor colado nele); os valores entram por `?`.
// Não guarda resultado nenhum: cada chamada lê o banco de novo.
// ---------------------------------------------------------------------------
import { db } from '../db.js';

const preparadas = new Map();
/** Consulta preparada uma vez por processo (pluck = devolve só a primeira coluna). */
export function preparada(sql, pluck = false) {
  const k = pluck ? `\u0001${sql}` : sql;
  let s = preparadas.get(k);
  if (!s) { s = db.prepare(sql); if (pluck) s.pluck(); preparadas.set(k, s); }
  return s;
}
