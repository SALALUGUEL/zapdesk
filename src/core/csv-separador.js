// Separador de um arquivo CSV (; , ou tab) — o mesmo critério para todos os leitores de planilha do sistema.
//
// Nasceu na frente 209, no leitor da migração (src/caixa.js): o separador sai das 20 primeiras linhas com texto, não só da
// primeira. Relatório exportado costuma trazer uma linha de cabeçalho antes dos títulos ("Relatório de clientes, emitido
// em …"): a vírgula dessa linha fazia o arquivo inteiro, separado por ponto e vírgula, ser lido como uma coluna só. Vale o
// separador que aparece o MESMO número de vezes em mais linhas (fora de aspas), pesado por esse número; empate → o da
// primeira linha; nenhum separador → ponto e vírgula.
// Frente 214 (P-209e): os leitores de RH, combustível, contabilidade, orçamento e Fleet passaram a usar esta função
// (antes cada um olhava só a primeira linha). `candidatos` mantém o que cada leitor já aceitava.
export function separadorCsv(text, candidatos = [';', ',', '\t']) {
  const linhas = []; let ini = 0;
  while (linhas.length < 20 && ini < text.length) { let fim = text.indexOf('\n', ini); if (fim < 0) fim = text.length; const l = text.slice(ini, fim); if (l.trim()) linhas.push(l); ini = fim + 1; }
  const conta = (l, sep) => { let n = 0; let q = false; for (const ch of l) { if (ch === '"') q = !q; else if (!q && ch === sep) n++; } return n; };
  const cand = candidatos.map((sep, ordem) => {
    const porLinha = linhas.map((l) => conta(l, sep));
    const freq = new Map(); for (const n of porLinha) if (n) freq.set(n, (freq.get(n) || 0) + 1);
    let peso = 0; for (const [n, vezes] of freq) peso = Math.max(peso, n * vezes);
    return { sep, peso, primeira: porLinha[0] || 0, ordem };
  });
  cand.sort((a, b) => b.peso - a.peso || b.primeira - a.primeira || a.ordem - b.ordem);
  return cand[0].peso ? cand[0].sep : ';';
}
