// Apoio dos testes: as DATAS SIMULADAS em que a suíte é validada. Não é um teste (não termina em .test.js).
//
// 211 (P-189d): a suíte tinha sido validada em 11 datas (até 06/2030). A lista agora cobre o calendário todo até o fim
// de 2030: uma data por mês (alternando último dia, dia 1º e dia 15, em horários diferentes), as duas pontas de cada
// virada de ano (31/12 às 23:40 e 01/01 à 00:10, hora de Cuiabá) e o 29/02/2028 com o dia seguinte.
// Quem roda: scripts/testes-em-datas.mjs (a suíte inteira ou alguns arquivos em cada data).
const FUSO = '-04:00'; // Cuiabá
const dois = (n) => String(n).padStart(2, '0');
const ultimoDia = (ano, mes) => new Date(Date.UTC(ano, mes, 0)).getUTCDate();

/** Lista de instantes (ISO com fuso), em ordem, sem repetição. `de`/`ate`: anos inteiros. */
export function datasSimuladas({ de = 2027, ate = 2030 } = {}) {
  const lista = [];
  for (let ano = de; ano <= ate; ano++) {
    lista.push(`${ano - 1}-12-31T23:40:00${FUSO}`, `${ano}-01-01T00:10:00${FUSO}`); // virada para este ano
    for (let mes = 1; mes <= 12; mes++) {
      const jeito = (ano * 12 + mes) % 3; // alterna o dia do mês e a hora
      const dia = jeito === 0 ? ultimoDia(ano, mes) : jeito === 1 ? 1 : 15;
      const hora = jeito === 0 ? '18:30:00' : jeito === 1 ? '08:05:00' : '12:00:00';
      lista.push(`${ano}-${dois(mes)}-${dois(dia)}T${hora}${FUSO}`);
    }
    if (ultimoDia(ano, 2) === 29) lista.push(`${ano}-02-29T10:00:00${FUSO}`, `${ano}-03-01T10:00:00${FUSO}`);
  }
  lista.push(`${ate}-12-31T23:40:00${FUSO}`, `${ate + 1}-01-01T00:10:00${FUSO}`); // virada depois do último ano
  return [...new Set(lista)].sort((a, b) => Date.parse(a) - Date.parse(b));
}
