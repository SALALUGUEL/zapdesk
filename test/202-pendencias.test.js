// Frente 202 — coerência de sal/PENDENCIAS.md (o arquivo que responde "o que falta, e de quem depende?").
//  • cada pendência (P-xx) aparece em EXATAMENTE uma das quatro listas de situação: aberta com o dono, aberta com
//    terceiros, aberta com o desenvolvimento ou resolvida (a "definição" é a linha de tabela cuja 1ª célula é o código);
//  • todo código citado em qualquer lugar do arquivo (inclusive no "Histórico por frente") está numa dessas listas;
//  • as contagens do quadro-resumo batem com as listas; o histórico continua lá.
// sal/ NÃO entra na imagem do servidor (o Dockerfile copia só src/, public/ e test/): lá este teste é PULADO.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const ARQ = new URL('../sal/PENDENCIAS.md', import.meta.url);
const TEM = fs.existsSync(ARQ);
const pular = TEM ? {} : { skip: 'sal/PENDENCIAS.md não existe nesta cópia (imagem do servidor)' };
const TXT = TEM ? fs.readFileSync(ARQ, 'utf8') : '';
const CODIGO = /P-\d{1,3}(?:-\d{2}|[a-z])?/g;
const SECOES = { dono: 'Abertas — dependem do dono', terceiros: 'Abertas — dependem de terceiros', dev: 'Abertas — desenvolvimento', resolvidas: 'Resolvidas' };
const HISTORICO = 'Histórico por frente';

/** Texto de uma seção de 2º nível ("## Título" até o próximo "## "). */
function secao(titulo) {
  const linhas = TXT.split('\n');
  const i = linhas.findIndex((l) => l.trim() === `## ${titulo}`);
  assert.ok(i >= 0, `seção "## ${titulo}" existe`);
  let j = linhas.findIndex((l, k) => k > i && /^## /.test(l));
  if (j < 0) j = linhas.length;
  return linhas.slice(i + 1, j);
}
/** Códigos definidos numa seção: linhas de tabela cuja 1ª célula é só o código (em negrito ou não). */
function definidos(titulo) {
  const out = [];
  for (const l of secao(titulo)) {
    const m = /^\|\s*\*{0,2}(P-\d{1,3}(?:-\d{2}|[a-z])?)\*{0,2}\s*\|/.exec(l);
    if (m) out.push(m[1]);
  }
  return out;
}

test('202: PENDENCIAS.md tem as cinco seções, na ordem, e o quadro-resumo com a data', pular, () => {
  const titulos = TXT.split('\n').filter((l) => /^## /.test(l)).map((l) => l.slice(3).trim());
  assert.deepEqual(titulos, ['Quadro-resumo', SECOES.dono, SECOES.terceiros, SECOES.dev, SECOES.resolvidas, HISTORICO]);
  assert.match(secao('Quadro-resumo').join('\n'), /\*\*\d{2}\/\d{2}\/\d{4}\*\*/, 'o quadro-resumo diz a data da situação');
});

test('202: cada pendência está em exatamente uma lista de situação; nenhuma citada fica de fora', pular, () => {
  const onde = new Map();
  for (const [chave, titulo] of Object.entries(SECOES)) {
    const lista = definidos(titulo);
    assert.ok(lista.length > 0, `a lista "${titulo}" tem pendências`);
    for (const c of lista) onde.set(c, [...(onde.get(c) || []), chave]);
  }
  const repetidos = [...onde].filter(([, v]) => v.length > 1).map(([c, v]) => `${c} (${v.join(', ')})`);
  assert.deepEqual(repetidos, [], 'pendência definida em mais de uma lista (ou duas vezes na mesma)');
  const citados = new Set(TXT.match(CODIGO) || []);
  assert.ok(citados.size >= 250, `códigos citados no arquivo: ${citados.size}`);
  const semLista = [...citados].filter((c) => !onde.has(c));
  assert.deepEqual(semLista, [], 'pendência citada no arquivo (ou no histórico) sem linha em nenhuma lista de situação');
  // o histórico não define situação: só as quatro listas contam
  const noHistorico = new Set(secao(HISTORICO).join('\n').match(CODIGO) || []);
  assert.ok(noHistorico.size >= 250, 'o histórico por frente continua no arquivo, com os códigos originais');
  for (const c of noHistorico) assert.ok(onde.has(c), `${c} do histórico tem situação`);
});

test('202: as contagens do quadro-resumo batem com as listas', pular, () => {
  const quadro = secao('Quadro-resumo').join('\n');
  const n = (rotulo) => { const m = new RegExp(`^\\|\\s*\\*{0,2}${rotulo}\\*{0,2}\\s*\\|\\s*\\*{0,2}(\\d+)\\*{0,2}\\s*\\|`, 'm').exec(quadro); assert.ok(m, `linha "${rotulo}" no quadro-resumo`); return Number(m[1]); };
  const cont = Object.fromEntries(Object.entries(SECOES).map(([k, t]) => [k, definidos(t).length]));
  assert.equal(n(SECOES.dono), cont.dono, 'abertas com o dono');
  assert.equal(n(SECOES.terceiros), cont.terceiros, 'abertas com terceiros');
  assert.equal(n(SECOES.dev), cont.dev, 'abertas com o desenvolvimento');
  assert.equal(n(SECOES.resolvidas), cont.resolvidas, 'resolvidas');
  assert.equal(n('Total de pendências'), cont.dono + cont.terceiros + cont.dev + cont.resolvidas, 'total');
  // os grupos dentro de "dependem do dono" somam a lista do dono, e cada grupo bate com a sua tabela
  const grupos = [['Ações do dono \\(com passo a passo\\)', '### 1. Ações do dono'], ['Decisões do dono', '### 2. Decisões do dono'], ['Contratações e credenciais', '### 3. Contratações e credenciais'],
    ['Adiadas pelo dono', '### 4. Adiadas pelo dono'], ['Tarefas da equipe', '### 5. Tarefas da equipe'], ['Testes com aparelho ou conta real', '### 6. Testes com aparelho ou conta real']];
  const dono = secao(SECOES.dono);
  let soma = 0;
  for (const [rotulo, titulo] of grupos) {
    const i = dono.findIndex((l) => l.startsWith(titulo));
    assert.ok(i >= 0, `grupo "${titulo}" na seção do dono`);
    let j = dono.findIndex((l, k) => k > i && /^### /.test(l)); if (j < 0) j = dono.length;
    const qtd = dono.slice(i, j).filter((l) => /^\|\s*\*{0,2}P-\d/.test(l)).length;
    assert.equal(n(rotulo), qtd, `grupo ${titulo}`);
    soma += qtd;
  }
  assert.equal(soma, cont.dono, 'os seis grupos somam a lista do dono');
});

test('202: resolvida tem data e prova; aberta com o dono diz o que acontece enquanto não decide', pular, () => {
  for (const l of secao(SECOES.resolvidas).filter((x) => /^\|\s*\*{0,2}P-\d/.test(x))) {
    const c = l.split('|').map((x) => x.trim());
    assert.match(c[2], /\d{2}\/\d{2}\/\d{4}|\d{2}(?: e \d{2})?\/\d{2}\/\d{4}/, `resolvida com data: ${c[1]}`);
    assert.ok(c[3].length >= 8, `resolvida com prova: ${c[1]}`);
  }
  for (const titulo of [SECOES.dono, SECOES.terceiros, SECOES.dev]) {
    for (const l of secao(titulo).filter((x) => /^\|\s*\*{0,2}P-\d/.test(x))) {
      const c = l.split('|').map((x) => x.trim());
      assert.ok(c[2].length >= 15 && c[3].length >= 5, `aberta com descrição e situação de hoje: ${c[1]}`);
    }
  }
  // passo a passo numerado das ações manuais mais importantes
  const dono = secao(SECOES.dono).join('\n');
  for (const c of ['P-14', 'P-75', 'P-178b', 'P-05', 'P-76', 'P-16', 'P-196b']) assert.match(dono, new RegExp(`\\*\\*[^*\\n]*\\(${c}[^)]*\\)\\*\\*[^\\n]*\\n1\\. `), `passo a passo numerado da ${c}`);
});
