// ---------------------------------------------------------------------------
// Frente 212 (ensaio de uso simultâneo) — UMA operação por vez sobre o mesmo registro, quando a operação conversa com
// um serviço de fora (gateway de pagamento) ENTRE a conferência e a gravação.
//
// O servidor é um processo só e o banco é síncrono: uma rota que confere e grava sem `await` no meio nunca se mistura
// com outra (por isso baixa, fatura, contrato, recibo… em dobro já eram recusados). Onde há `await` no meio — capturar
// ou liberar a caução do cartão, cancelar a cobrança no gateway — dois cliques (ou duas pessoas) passavam pela
// conferência ao mesmo tempo e o gateway recebia a ordem DUAS vezes (ou uma captura e uma liberação da mesma caução).
// `exclusivo(chave, fn)` recusa o segundo pedido com 409 (EM_ANDAMENTO) enquanto o primeiro não termina; a trava é em
// memória (some se o servidor reinicia — e aí o pedido interrompido também morreu) e é sempre solta no fim.
// ---------------------------------------------------------------------------
const emCurso = new Set();

export const MSG_EM_ANDAMENTO = 'Esta operação já está em andamento (outra pessoa ou um segundo clique). Aguarde alguns segundos e atualize a tela antes de tentar de novo.';

/** Roda `fn` se ninguém estiver rodando a mesma `chave`; senão lança 409 EM_ANDAMENTO. Solta a trava mesmo com erro. */
export async function exclusivo(chave, fn, msg = MSG_EM_ANDAMENTO) {
  if (emCurso.has(chave)) throw Object.assign(new Error(msg), { code: 'EM_ANDAMENTO', status: 409 });
  emCurso.add(chave);
  try { return await fn(); } finally { emCurso.delete(chave); }
}

/** Só para teste/diagnóstico: as chaves em andamento agora. */
export const emAndamento = () => [...emCurso];
