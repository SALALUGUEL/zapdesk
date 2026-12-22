// Frente 201 — os formatadores de exibição são UM arquivo só (public/formato-201.js), usado pela tela e pelo servidor
// (ex.: subtítulo dos resultados da busca global). Só exibição: nada aqui grava nem muda o que é buscado.
import '../../public/formato-201.js';
export const fmtTel = globalThis.fmtTel;
export const fiscalCompBr = globalThis.fiscalCompBr;
export const permNome = globalThis.permNome; // 202 (P-201c): nome da permissão sem o número da frente, na planilha da matriz
