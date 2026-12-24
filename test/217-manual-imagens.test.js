// Frente 217 — Manual: conferência das imagens (P-206e), dados de exemplo (P-206d) e conferidor sem falso alarme (P-214b).
// O que lê docs/ ou scripts/ pula quando a pasta não existe (a imagem de produção não leva essas pastas).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const ler = (p) => fs.readFileSync(path.join(RAIZ, p), 'utf8');
const existe = (p) => fs.existsSync(path.join(RAIZ, p));
const indice = JSON.parse(ler('public/manual/indice.json'));
const modulos = indice.modulos.map((id) => JSON.parse(ler(`public/manual/${id}.json`)));
const imagensDe = (c) => [...(c.imagens || []), ...(c.tarefas || []).flatMap((t) => t.imagens || [])];
const todas = modulos.flatMap((m) => (m.capitulos || []).flatMap((c) => imagensDe(c).map((i) => ({ ...i, onde: `${m.id}/${c.id}` }))));

test('217: o texto das imagens chama cada janela pelo nome que aparece na tela', () => {
  // nomes que o texto usava e que não são o título da janela (o título de verdade vem depois da vírgula no comentário)
  const ERRADOS = [
    'Janela Compliance e segurança', // Compliance e riscos
    'Janela Integrações',            // Central de integrações
    'Janela Migração',               // Migração de dados
    'Janela Licenciados',            // Licenciados e franquias
    'Janela Patrimônio da frota',    // Patrimônio da frota, OS e compras
    'Janela RH',                     // RH e departamento pessoal
  ];
  const ruins = [];
  for (const i of todas) for (const e of ERRADOS) if (new RegExp(`${e}[,.]`).test(`${i.alt} ${i.legenda}`) && !`${i.alt} ${i.legenda}`.includes(`${e}, OS e compras`)) ruins.push(`${i.arquivo}: ${e}`);
  assert.deepEqual(ruins, []);
});

test('217: texto alternativo sem número de documento, sem nome de botão colado em contador e diferente da legenda', () => {
  const ruins = [];
  for (const i of todas) {
    if (i.alt === i.legenda) ruins.push(`${i.arquivo}: alt igual à legenda`);
    if (/\d{3}\.\d{3}\.\d{3}-\d{2}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|\b\d{11}\b|\b\d{14}\b/.test(`${i.alt} ${i.legenda}`)) ruins.push(`${i.arquivo}: CPF/CNPJ no texto`);
    if (/[a-zãõçéí]\d+ item\(ns\)|RES-\d{4}-\d+/.test(`${i.alt} ${i.legenda}`)) ruins.push(`${i.arquivo}: número que muda no texto`);
  }
  assert.deepEqual(ruins, []);
});

// 223 (P-217b): as 17 telas que apareciam vazias ganharam dado fictício e imagem nova; o texto não pode mais dizer "vazia".
test('217/223: as 17 telas que apareciam vazias mostram dado de exemplo, e o texto alternativo diz isso', () => {
  const VAZIAS = ['comercial-contratos-a-vencer', 'comercial-loc-prorrogacoes', 'comercial-loc-trocas', 'disparos-novo-disparo', 'financeiro-rateio', 'juridico-notificacoes',
    'licenciados-indicadores', 'licenciados-lista', 'licenciados-regras', 'licenciados-territorios', 'migracao-conferencia-locavia', 'migracao-conferencia', 'migracao-historico',
    'migracao-lotes', 'patfrota-nf-entrada', 'patfrota-venda', 'solicitacoes-fornecedores'];
  for (const v of VAZIAS) {
    const usos = todas.filter((i) => i.arquivo === `${v}.webp`);
    assert.ok(usos.length, `${v}.webp não está mais no Manual: tire da lista deste teste`);
    for (const i of usos) {
      assert.doesNotMatch(i.alt, /vazi[ao]/, `${v}.webp: a imagem tem dado de exemplo; o texto alternativo não pode dizer que está vazia`);
      assert.match(i.alt, /exemplo/, `${v}.webp: o texto alternativo precisa dizer o que há de exemplo na imagem`);
    }
  }
});

test('217: dados de exemplo das capturas sem nome nem CNPJ que pareça de verdade', { skip: !existe('scripts/manual-capturas-dados.mjs') }, () => {
  const dados = ler('scripts/manual-capturas-dados.mjs');
  for (const cnpj of ['19131243000197', '45723174000110']) assert.ok(!dados.includes(cnpj), `CNPJ ${cnpj} voltou ao roteiro de dados`);
  assert.match(dados, /SAL Locadora\/g, 'Locadora Exemplo'/, 'a mensagem sugerida da régua precisa trocar o nome da empresa pelo fictício');
  assert.match(dados, /frente 217/);
});

test('217: conferidor — reticências valem por um trecho que muda', { skip: !existe('scripts/manual-conferir.mjs') }, async () => {
  const { achaComCuringa } = await import(pathToFileURL(path.join(RAIZ, 'scripts/manual-conferir.mjs')).href);
  assert.equal(achaComCuringa('… `Este cliente é da carteira de ${dono}. Você está restrito` …', 'Este cliente é da carteira de …'), true);
  assert.equal(achaComCuringa('Encerramento da reserva ${codigo} — a receber ${valor}', 'Encerramento da reserva … — a receber …'), true);
  assert.equal(achaComCuringa('Encerramento do contrato — a receber', 'Encerramento da reserva … — a receber …'), false);
  assert.equal(achaComCuringa('qualquer texto', 'sem reticências'), false, 'sem "…" não é curinga');
  assert.equal(achaComCuringa(`começo ${'x'.repeat(300)} fim`, 'começo … fim'), false, 'o trecho no lugar do "…" é curto');
});

test('217: conferidor — a lista de ênfases só tem frase que está em negrito no capítulo indicado', { skip: !existe('scripts/manual-conferir-enfase.json') || !existe('scripts/manual-conferir.mjs') }, async () => {
  const { negritos, lerEnfases, titulosDoManual } = await import(pathToFileURL(path.join(RAIZ, 'scripts/manual-conferir.mjs')).href);
  const enfases = lerEnfases();
  assert.ok(enfases.size >= 20, 'a lista de ênfases sumiu');
  const ruins = [];
  for (const [chave, frases] of enfases) {
    const [mod, cap] = chave.split('/');
    const c = modulos.find((m) => m.id === mod)?.capitulos.find((x) => x.id === cap);
    if (!c) { ruins.push(`${chave}: capítulo não existe`); continue; }
    const nomes = new Set(negritos(c).map((n) => n.nome));
    for (const [frase, motivo] of frases) {
      if (!nomes.has(frase)) ruins.push(`${chave}: "${frase}" não está mais em negrito no capítulo`);
      if (!String(motivo || '').trim()) ruins.push(`${chave}: "${frase}" sem motivo`);
    }
  }
  assert.deepEqual(ruins, []);
  assert.ok(titulosDoManual(modulos).has('Por função / perfil'));
});

test('217: registro da conferência — uma linha por imagem, com veredito', { skip: !existe('docs/MANUAL-IMAGENS-217.md') }, () => {
  const VEREDITOS = ['certa', 'legenda corrigida', 'recapturada', 'problema que ficou'];
  const linhas = ler('docs/MANUAL-IMAGENS-217.md').split('## Imagem por imagem')[1].split('\n').filter((l) => /^\| [a-z0-9-]+\.webp \|/.test(l)).map((l) => l.split('|').map((x) => x.trim()));
  const noDoc = new Map(linhas.map((l) => [l[1], l[3]]));
  const naPasta = fs.readdirSync(path.join(RAIZ, 'public/manual/img')).filter((f) => f.endsWith('.webp'));
  assert.equal(linhas.length, noDoc.size, 'imagem repetida no registro');
  for (const [arq, ver] of noDoc) assert.ok(VEREDITOS.includes(ver), `${arq}: veredito "${ver}"`);
  // imagem nova depois da frente 217 não precisa entrar no registro; as que ele cita têm de existir ou ter saído do Manual
  const usadas = new Set(todas.map((i) => i.arquivo));
  for (const arq of noDoc.keys()) assert.ok(naPasta.includes(arq) || !usadas.has(arq), `${arq} está no registro e no Manual, mas não na pasta`);
  assert.ok(noDoc.size >= 300, 'o registro cobre as 300 imagens conferidas');
});
