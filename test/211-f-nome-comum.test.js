// Frente 211 (P-201b) — identificador de integração que aparece na tela vem com o NOME COMUM ao lado
// ("Primeiro nome do cliente — {nome}"), sem mudar o identificador (é o que a pessoa copia ou o que o outro sistema
// recebe). Cobre: avisos automáticos, variáveis da régua de cobrança, eventos dos Webhooks de saída, permissões do
// Dropbox e as variáveis das mensagens do Marketing. Rodar: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');

test('P-201b: avisos automáticos — cada variável com o nome comum; as variáveis são as que o servidor troca', () => {
  const html = ler('public/index.html');
  const nota = html.match(/<p class="muted small-note">No texto, use \(copie[^<]*<\/p>/)?.[0] || '';
  assert.ok(nota, 'a nota das variáveis dos avisos existe');
  for (const [nome, v] of [['Primeiro nome do cliente', '{nome}'], ['Veículo', '{veiculo}'], ['Placa', '{placa}'], ['Data', '{data}'], ['Revisão', '{revisao}'], ['Número do contrato', '{contrato}'], ['Protocolo da solicitação', '{protocolo}'], ['Tipo da solicitação', '{tipo}'], ['Dias de espera', '{dias}'], ['Endereço para abrir', '{link}']]) {
    assert.ok(nota.includes(`${nome} — ${v}`), `"${nome} — ${v}" na nota dos avisos`);
  }
  assert.doesNotMatch(nota, /, \{[a-z_]+\}[,.]/, 'nenhuma variável solta, sem nome ao lado');
  // o identificador não mudou: toda variável citada na tela é usada pelos textos padrão do servidor
  const servidor = ler('src/avisos.js');
  for (const v of nota.match(/\{[a-z_]+\}/g)) assert.ok(servidor.includes(v), `${v} existe nos avisos do servidor`);
});

test('P-201b: régua de cobrança — nome comum para TODAS as variáveis que o servidor manda', async () => {
  const tela = ler('public/cobranca.js');
  const mapa = tela.match(/const NOME_VAR = (\{[^\n]*\});/)?.[1];
  assert.ok(mapa, 'mapa de nomes das variáveis');
  const NOME_VAR = new Function(`return ${mapa};`)();
  const vars = ler('src/cobranca.js').match(/export const VARS = (\[[^\]]*\]);/)?.[1];
  for (const v of new Function(`return ${vars};`)()) assert.ok(NOME_VAR[v] && NOME_VAR[v].length > 3, `variável ${v} da régua tem nome comum`);
  assert.match(tela, /cfg\.vars\.map\(\(v\) => `\$\{esc\(NOME_VAR\[v\] \|\| 'Campo'\)\} — \$\{esc\(v\)\}`\)/, 'a tela escreve "Nome — {variavel}"');
  assert.doesNotMatch(tela, /Variáveis: \$\{cfg\.vars\.map\(esc\)/, 'a lista crua saiu');
});

test('P-201b: Webhooks de saída — o evento aparece com a descrição ao lado, e todo evento tem descrição', () => {
  const tela = ler('public/atendimento-avancado.js');
  assert.match(tela, /\$\{esc\(e\.descricao\)\} — <code>\$\{esc\(e\.nome\)\}<\/code>/, 'ao escolher os eventos: "Descrição — evento"');
  assert.match(tela, /ev\.list\.find\(\(x\) => x\.nome === e\)\?\.descricao/, 'na lista de destinos: descrição ao lado do evento');
  const fonte = ler('src/webhooks-saida.js');
  const bloco = fonte.slice(fonte.indexOf('EVENTOS = {'), fonte.indexOf('export function catalogo'));
  const nomes = [...bloco.matchAll(/^  '([a-z_0-9]+\.[a-z_0-9.]+)':\s*\{/gm)].map((m) => m[1]);
  const comDescricao = [...bloco.matchAll(/^  '([a-z_0-9]+\.[a-z_0-9.]+)':\s*\{\s*descricao:\s*'[^'\n]{5,}/gm)].map((m) => m[1]);
  assert.ok(nomes.length >= 5, `catálogo com ${nomes.length} eventos`);
  assert.deepEqual(nomes.filter((n) => !comDescricao.includes(n)), [], 'evento sem descrição (apareceria só o código na tela)');
});

test('P-201b: Dropbox e Marketing — nome comum ao lado, identificador igual', () => {
  const html = ler('public/index.html');
  for (const [nome, id] of [['ver os nomes de arquivos e pastas', 'files.metadata.read'], ['ler os arquivos', 'files.content.read'], ['gravar arquivos', 'files.content.write']]) {
    const vezes = html.split(id).length - 1; const comNome = html.split(`${nome} — ${id}`).length - 1;
    assert.ok(vezes >= 2 && vezes === comNome, `${id}: ${comNome} de ${vezes} vezes com o nome comum ao lado`);
  }
  assert.match(html, /\(Endereço da avaliação — \{link\}\)/);
  assert.match(html, /\(Primeiro nome — \{primeiro_nome\}\)/);
  const mk = ler('public/marketing-crescimento.js');
  assert.match(mk, /\(Primeiro nome — \{primeiro_nome\} · Nome completo — \{nome\}\)/);
  assert.match(mk, /Endereço onde o cliente dá a nota — \{link\}, obrigatório · Número do contrato — \{contrato\}/);
  assert.match(ler('src/marketing-crescimento.js'), /message\.includes\('\{link\}'\)/, 'o servidor continua exigindo {link}');
});
