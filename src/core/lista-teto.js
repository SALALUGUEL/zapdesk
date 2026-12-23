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
