// Apoio dos testes: ESPERA DE CONDIÇÃO. Não é um teste (não termina em .test.js).
//
// 211 (P-189b): alguns testes esperavam um tempo FIXO e curto para algo acontecer ("espere 6,5 s e confira"). Passa numa
// máquina livre e falha num servidor mais lento, sem defeito nenhum no código. Aqui a espera é pela CONDIÇÃO: volta assim
// que ela vale (mais rápido que a espera fixa) e só desiste depois de um teto folgado.
//
//   await ate(() => fila.length === 1, 'o aviso chegou');              // espera a condição (teto de 30 s)
//   const n = await estavel(() => mensagens().length);                  // espera o valor parar de mudar
//
// Espera NEGATIVA ("nada pode acontecer") continua sendo tempo fixo — não há condição a esperar — e não falha por
// lentidão: servidor lento não faz aparecer o que não devia.
import { performance } from 'node:perf_hooks';

const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Espera `cond()` devolver um valor verdadeiro e o devolve. Confere a cada `passoMs`; desiste (com erro que diz o que
 * se esperava) depois de `tetoMs`. `cond` pode ser assíncrona. Usa o relógio monotônico: não depende do relógio fixo.
 */
export async function ate(cond, oQue = 'a condição esperada', { tetoMs = 30000, passoMs = 20 } = {}) {
  const t0 = performance.now();
  for (;;) {
    const v = await cond();
    if (v) return v;
    if (performance.now() - t0 > tetoMs) throw new Error(`tempo esgotado (${Math.round(tetoMs / 1000)} s) esperando: ${oQue}`);
    await pausa(passoMs);
  }
}

/**
 * Espera o valor de `ler()` parar de mudar: devolve quando `vezes` leituras seguidas (a cada `passoMs`) dão o mesmo
 * resultado. Para "deixa chegar o resto da resposta" sem adivinhar quanto tempo o resto leva.
 */
export async function estavel(ler, { vezes = 3, passoMs = 25, tetoMs = 30000 } = {}) {
  const t0 = performance.now();
  let ultimo = JSON.stringify(await ler()); let iguais = 1;
  while (iguais < vezes) {
    if (performance.now() - t0 > tetoMs) throw new Error(`tempo esgotado (${Math.round(tetoMs / 1000)} s) esperando o valor parar de mudar`);
    await pausa(passoMs);
    const agora = JSON.stringify(await ler());
    if (agora === ultimo) iguais += 1; else { ultimo = agora; iguais = 1; }
  }
  return JSON.parse(ultimo ?? 'null');
}
