// ---------------------------------------------------------------------------
// Frente 215 (P-212c) — listas com TETO que não avisavam. Várias telas pedem "até N registros" ao banco (LIMIT fixo) e
// mostravam os N primeiros como se fossem todos. `comTotal` monta a resposta que deixa a tela dizer "Mostrando X de Y":
//   { list, total, limite, cortada }   (mesmos nomes da lista do Financeiro — frentes 212/214)
// - `brutas`   o que o banco devolveu com o LIMIT (antes do filtro de unidade feito em JavaScript) — a lista ou a quantidade;
// - `visiveis` o que a pessoa enxerga (igual a `brutas` quando não há filtro de unidade depois do banco);
// - `contar`   função que conta TODOS os registros do mesmo filtro — só é chamada quando a lista bateu no teto;
// - `restrito` a pessoa só enxerga algumas unidades e esse filtro é feito depois do banco: o total do banco contaria
//              registros de outras unidades, então NÃO é informado (total = null) — a tela diz só que a lista foi cortada.
// Só leitura; nada aqui grava nem muda o que cada lista já devolvia em `list`.
// ---------------------------------------------------------------------------
export function comTotal({ brutas, visiveis = brutas, teto, contar, restrito = false }) {
  const vieram = typeof brutas === 'number' ? brutas : brutas.length; // aceita a lista ou só a quantidade
  if (vieram < teto) return { list: visiveis, total: visiveis.length, limite: teto, cortada: false };
  if (restrito) return { list: visiveis, total: null, limite: teto, cortada: true };
  const total = Number(contar()) || 0;
  return { list: visiveis, total, limite: teto, cortada: total > visiveis.length };
}

/** Só os campos de contagem (para acrescentar a uma resposta que já tem `list`). */
export const soTotal = ({ total, limite, cortada }) => ({ total, limite, cortada });

// ---------------------------------------------------------------------------
// Frente 219 (P-215a) — as DEMAIS listas de tela com teto (recibos, lançamentos contábeis, abastecimentos, pedágios,
// Fleet, governança, qualidade, RH, jurídico, patrimônio, compras). As funções dessas listas devolvem um ARRAY usado por
// outras partes do código; para não mudar o formato, a contagem viaja "pendurada" no array (símbolo, não aparece no
// JSON nem em Object.keys) e a ROTA a põe ao lado de `list`:
//   const rows = comTeto(`SELECT ... ORDER BY ...`, args, 500);   // a consulta SEM o LIMIT; devolve as linhas (até 500)
//   return levarTeto(rows, rows.map(formatar));                    // .map/.filter criam outro array: repassa a contagem
//   r.get('/x', ..., (req) => { const list = listar(...); return { list, ...tetoDe(list) }; });
// A contagem (SELECT COUNT(*) da mesma consulta) só roda quando a lista bateu no teto. Se a função ainda filtra em
// JavaScript depois do banco (ex.: "só com alerta"), o total do banco não vale para a lista filtrada: cortada → total nulo.
// ---------------------------------------------------------------------------
import { db } from '../db.js';

const MARCA = Symbol.for('sal.lista.teto');
const marcar = (lista, info) => { Object.defineProperty(lista, MARCA, { value: info, enumerable: false, configurable: true }); return lista; };

/** Roda `sql` (sem LIMIT) com o teto e devolve as linhas, com a contagem pendurada (ver tetoDe). Teto 0 = sem teto. */
export function comTeto(sql, args, teto) {
  const n = Math.floor(Number(teto));
  if (!(n > 0)) { const todas = db.prepare(sql).all(...args); return marcar(todas, { total: todas.length, limite: null, cortada: false }); } // teto 0 = todas (exportação)
  const rows = db.prepare(`${sql} LIMIT ${n}`).all(...args);
  return marcar(rows, soTotal(comTotal({ brutas: rows, teto: n, contar: () => db.prepare(`SELECT COUNT(*) FROM (${sql})`).pluck().get(...args) })));
}
/** Repassa a contagem de `de` para `para` (a lista depois de .map/.filter). Lista que encolheu em JavaScript: ver acima. */
export function levarTeto(de, para) {
  const info = de?.[MARCA];
  if (!info || !Array.isArray(para)) return para;
  if (para.length === de.length) return marcar(para, info);
  return marcar(para, info.cortada ? { total: null, limite: info.limite, cortada: true } : { total: para.length, limite: info.limite, cortada: false });
}
/** { total, limite, cortada } da lista (ou {} quando a lista não veio de comTeto) — para a rota espalhar ao lado de `list`. */
export const tetoDe = (lista) => (lista?.[MARCA] ? { ...lista[MARCA] } : {});
/** Resposta padrão de rota: { list, total, limite, cortada } (os três últimos só quando a lista veio de comTeto). */
export const comLista = (lista, extra = {}) => ({ list: lista, ...tetoDe(lista), ...extra });

// ---------------------------------------------------------------------------
// Frente 221 (P-219a) — FILAS montadas de VÁRIAS origens, cada uma com o seu teto, e filtradas por pessoa em JavaScript
// (fila de decisões da Governança e das Alçadas, A faturar). Não há um "total" que valha para a fila inteira: quando
// alguma origem bate no teto dela, a fila sai marcada `cortada` com `total: null` e o nome das origens (`origens`).
//   const o = observarCortes(() => consultaDaOrigem());   // dentro dela: ateTeto(500, db.prepare('... LIMIT 500').all(cid))
//   if (o.cortes.length) origens.push('Ordens de serviço');
//   return marcarFila(lista, origens, 500);
// ---------------------------------------------------------------------------
const observadores = [];
/** Anota (para quem estiver observando) que uma consulta de origem devolveu o teto inteiro. Devolve as mesmas linhas. */
export function ateTeto(teto, rows) { if (rows.length >= teto) for (const o of observadores) o.push(teto); return rows; }
/** Roda `fn` e devolve { valor, cortes } — `cortes` = tetos das consultas de origem que vieram cheias durante `fn`. */
export function observarCortes(fn) {
  const cortes = [];
  observadores.push(cortes);
  try { return { valor: fn(), cortes }; } finally { observadores.splice(observadores.lastIndexOf(cortes), 1); }
}
/** Pendura na fila a informação de corte: nenhuma origem cheia = fila inteira (total = tamanho); senão, sem total. */
export function marcarFila(lista, origens, limite, extra = {}) {
  const o = [...new Set(origens)];
  return marcar(lista, o.length ? { total: null, limite, cortada: true, origens: o, ...extra } : { total: lista.length, limite, cortada: false });
}

// ---------------------------------------------------------------------------
// Frente 222 (P-221a) — duas pequenas ajudas para as últimas listas com teto.
//   juntarTeto(lista, a, b)        lista montada de DUAS (ou mais) consultas com comTeto, cada uma com o seu teto
//                                  (condutores de clientes + condutores avulsos): o total é a soma dos totais.
//   filtrarComTeto(sql, args, teto, manter)
//                                  quando ainda há filtro em JavaScript que não dá para escrever na consulta (ex.: placa
//                                  digitada pelo cliente → carro → unidade): lê tudo, filtra e SÓ ENTÃO corta. O total é
//                                  exato (o do que a pessoa enxerga). Sem `manter`, é o comTeto de sempre. Só para
//                                  consultas de conjunto pequeno por natureza (pedidos ainda sem chamado, etc.).
// ---------------------------------------------------------------------------
export function juntarTeto(lista, ...partes) {
  const infos = partes.map((p) => p?.[MARCA]).filter(Boolean);
  if (!infos.length) return lista;
  const cortada = infos.some((i) => i.cortada);
  const semTotal = infos.some((i) => i.total == null);
  const limite = infos.reduce((s, i) => s + (Number(i.limite) || 0), 0) || null;
  return marcar(lista, { total: cortada && semTotal ? null : infos.reduce((s, i) => s + (Number(i.total) || 0), 0), limite, cortada });
}
export function filtrarComTeto(sql, args, teto, manter = null) {
  if (!manter) return comTeto(sql, args, teto);
  const todas = db.prepare(sql).all(...args).filter(manter);
  const n = Math.floor(Number(teto));
  if (!(n > 0)) return marcar(todas, { total: todas.length, limite: null, cortada: false });
  return marcar(todas.slice(0, n), { total: todas.length, limite: n, cortada: todas.length > n });
}
