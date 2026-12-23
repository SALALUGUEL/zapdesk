// Frente 205 — o que o QA de telas (scripts/qa-telas/, docs/QA-TELAS.md) achou e foi corrigido na raiz. O navegador não
// roda em `npm test`: aqui ficam as travas que não deixam a correção sair.
//  1. public/css/205.css: carregada depois do DS, com a versão trocada a cada publicação, e com as regras de celular
//     (link de texto com 40 px — P-204a —, caixa de marcar que não empurra o texto, campo que não encolhe a 22 px,
//     janela do Financeiro em tela cheia).
//  2. Data e hora na tela sem segundos: nenhum arquivo de tela usa mais a data "por extenso do aparelho".
//  3. Relatório de pessoas (Cadastros LOCAVIA): situação com nome de tela, não o código ("em_debito").
//  4. O roteiro de QA cobre os 13 passos das fichas e fica fora de `npm test` e da imagem do servidor.
// Lê src/, public/ e test/; o que lê de scripts/, docs/ e da raiz é pulado quando o arquivo não existe. Dados FICTÍCIOS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-205-telas-'));
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');
const existe = (rel) => fs.existsSync(path.join(RAIZ, rel));
const U = (id, role, perms = '[]') => ({ type: 'user', id, user: { id, name: `Pessoa Ficticia ${id}`, role, company_id: 1, permissions: perms } });

let db, L;
before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  L = await import('../src/locavia-186.js');
  runMigrations();
});
after(() => fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }));

test('205 folha de estilo: existe, vem depois do DS, troca de versão a cada publicação e só usa as variáveis do DS', () => {
  const html = ler('public/index.html');
  const iDs = html.indexOf('href="/css/ds.css"'); const i205 = html.indexOf('href="/css/205.css"');
  assert.ok(iDs > 0 && i205 > iDs, 'o link da 205.css vem depois do ds.css');
  assert.equal(html.split('href="/css/205.css"').length - 1, 1, 'um link só');
  assert.match(ler('src/server.js'), /\.replace\('href="\/css\/205\.css"', `href="\/css\/205\.css\?v=\$\{BUILD\}"`\)/);
  assert.doesNotMatch(ler('public/css/205.css').replace(/\/\*[\s\S]*?\*\//g, ''), /#[0-9a-fA-F]{3,8}\b(?![^{]*\{)|rgb\(/, 'sem cor solta');
});

test('205 celular: as regras que o QA de telas cobrou continuam na folha', () => {
  const css = ler('public/css/205.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const celular = css.slice(css.indexOf('@media (max-width: 800px)'));
  assert.ok(celular.length > 200, 'as regras valem só no celular');
  const regra = (re, msg) => assert.match(celular, re, msg);
  regra(/\.dlg p button\.link[^{]*\{[^}]*min-height:\s*40px/, 'P-204a: link de texto dentro de parágrafo com 40 px (era 32)');
  regra(/\.dlg td button\.link[^{]*\{[^}]*min-height:\s*40px/, 'link de texto em célula de tabela com 40 px (era 32)');
  regra(/\.dlg a:not\(\.btn\)::after\s*\{[^}]*width:\s*max\(100%, 40px\)[^}]*height:\s*max\(100%, 40px\)/, 'link <a> sozinho: área de toque de 40 × 40 px');
  regra(/#usersTable \.dept-toggle\s*\{[^}]*min-height:\s*40px/, 'Equipe: botões de setor com 40 px (a regra da tabela vencia a da frente 204)');
  regra(/\.rep-filters > label:not\(\.check\):has\([^{]*\{[^}]*min-width:\s*min\(140px, 100%\)/, 'campo com "flex: 1" não encolhe a 22 px');
  regra(/\.dlg \.fc-form \.fc-inline\s*\{[^}]*flex-wrap:\s*wrap/, 'campo de buscar e escolher desce de linha');
  regra(/\.dlg \.bc-vars \.chip\s*\{[^}]*min-height:\s*40px/, 'variáveis do disparo com 40 px');
  // 211 (P-205b): estas duas foram corrigidas NA ORIGEM e o contorno saiu daqui
  const semComentario = (rel) => ler(rel).replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(celular, /input:is\(\[type=checkbox\], \[type=radio\]\)/, 'o contorno da caixa de marcar saiu da 205.css');
  assert.doesNotMatch(celular, /fin-ux\.com-dlg/, 'o contorno da largura do Financeiro saiu da 205.css');
  const pessoas = semComentario('public/css/pessoas.css');
  assert.doesNotMatch(pessoas, /\.rep-filters > label :is\(input, select\)\s*\{[^}]*width:\s*100% !important/, 'pessoas.css: largura total não pega mais a caixa de marcar');
  assert.match(pessoas, /\.rep-filters > label :is\(input:not\(\[type=checkbox\]\):not\(\[type=radio\]\), select\)\s*\{[^}]*width:\s*100% !important/, 'pessoas.css: campo e lista continuam com a largura total no celular');
  assert.match(pessoas, /\.rep-filters > label input:is\(\[type=checkbox\], \[type=radio\]\)\s*\{[^}]*width:\s*auto/, 'pessoas.css: caixa de marcar com a largura dela');
  const fin = semComentario('public/css/financeiro.css');
  assert.match(fin, /@media \(min-width: 801px\) \{ \.fin-ux\.com-dlg \{ width: min\(1200px, 97vw\)/, 'financeiro.css: 97% só no computador');
  assert.doesNotMatch(fin.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, ''), /\.fin-ux\.com-dlg\s*\{[^}]*width/, 'financeiro.css: nenhuma largura da janela fora de @media');
  // as causas continuam onde estavam (folhas de outras frentes): se alguém as tirar, estas regras podem sair também
  assert.match(ler('public/style.css'), /\.dlg p button\.link[^{]*\{[^}]*min-height:\s*32px/, 'a regra antiga de 32 px ainda existe na folha geral');
});

test('205 data e hora na tela sem segundos: as telas usam o formatador do DS (dd/mm/aaaa hh:mm, horário de Cuiabá)', () => {
  const ruins = [];
  for (const f of fs.readdirSync(path.join(RAIZ, 'public')).filter((n) => n.endsWith('.js'))) {
    const linhas = ler(`public/${f}`).split('\n');
    linhas.forEach((l, i) => { if (/new Date\([^()]*(?:\([^()]*\))?[^()]*\)\.toLocaleString\('pt-BR'(?:, \{ timeZone: 'America\/Cuiaba' \})?\)/.test(l)) ruins.push(`${f}:${i + 1}`); });
  }
  assert.deepEqual(ruins, [], 'data com segundos (toLocaleString sem estilo) em arquivo de tela: use dsDateTime()');
  assert.match(ler('public/ds.js'), /window\.dsDateTime = /);
  // relatório impresso da contabilidade (Balancete › Imprimir): "Emitido em" sem segundos
  assert.match(ler('src/contabilidade.js'), /Emitido em \$\{esc\(new Date\(\)\.toLocaleString\('pt-BR', \{ timeZone: 'America\/Cuiaba', dateStyle: 'short', timeStyle: 'short' \}\)\)\}/);
});

test('205 relatório de pessoas: a situação sai com nome de tela, não com o código interno', () => {
  const t = Math.floor(Date.now() / 1000);
  db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (9251, 'Pessoa Ficticia', 'u205b', 'x', 'admin', 1, '[]')").run();
  const ins = db.prepare('INSERT INTO customers (company_id, name, type, doc, stage, situation, created_at, updated_at) VALUES (1, ?, ?, ?, ?, ?, ?, ?)');
  ins.run('Cliente Ficticio Debito', 'pf', '52998224725', 'cliente', 'em_debito', t, t);
  ins.run('Cliente Ficticio Curso', 'pf', '11144477735', 'lead', 'em_curso', t, t);
  ins.run('Cliente Ficticio Lead', 'pf', '12345678909', 'lead', null, t, t);
  const admin = U(9251, 'admin');
  const r = L.peopleReport(1, admin, { kind: 'clientes', q: 'cliente ficticio' });
  const sit = Object.fromEntries(r.list.map((c) => [c.name, c.situacao]));
  assert.equal(sit['Cliente Ficticio Debito'], 'Em débito');
  assert.match(sit['Cliente Ficticio Curso'], /^Em curso/);
  assert.equal(sit['Cliente Ficticio Lead'], 'Lead');
  for (const c of r.list) assert.doesNotMatch(c.situacao, /_|^[a-z]/, `situação de ${c.name} com nome de tela`);
  // o filtro continua pelo código de sempre, e o que está gravado não muda
  assert.equal(L.peopleReport(1, admin, { kind: 'clientes', situation: 'em_debito' }).list.every((c) => c.situation === 'em_debito'), true);
  assert.equal(db.prepare("SELECT situation FROM customers WHERE name = 'Cliente Ficticio Debito'").pluck().get(), 'em_debito');
  for (const s of L.peopleReport(1, admin, { kind: 'fornecedores' }).list) assert.doesNotMatch(s.situacao, /_/);
});

test('205 QA de telas: fora de `npm test` e da imagem do servidor; o roteiro cobre os 13 passos das fichas', (t) => {
  if (existe('package.json')) assert.equal(JSON.parse(ler('package.json')).scripts.test, 'node --test test/*.test.js', '`npm test` roda só test/');
  if (existe('Dockerfile')) assert.doesNotMatch(ler('Dockerfile'), /COPY\s+scripts\b/, 'scripts/ não vai para a imagem do servidor');
  if (!existe('scripts/qa-telas/roteiro.mjs')) return t.skip('scripts/ não existe nesta cópia (imagem do servidor)');
  const roteiro = ler('scripts/qa-telas/roteiro.mjs');
  for (const alvo of ['[data-fr-vtab]', '[data-fm-edit]', '[data-email203^="os:"]', '#assTable', '[data-sn-id=', 'tr[data-cid=', 'tr[data-resv=', 'tr[data-ft=', '#ftNew', '[data-open=', '[data-sub]', 'tr[data-ce-p=', '#finNew', '#lv191TabSel', "'ctbBal'", '[data-al]', '#btnManual'.replace('#btnManual', 'A.manual(')]) {
    assert.ok(roteiro.includes(alvo), `o roteiro abre ${alvo}`);
  }
  const rodar = ler('scripts/qa-telas/rodar.mjs');
  for (const modo of ['computador-claro', 'computador-escuro', 'celular-390-claro', 'celular-390-escuro', 'celular-360-claro', 'celular-360-escuro']) assert.ok(rodar.includes(`'${modo}'`), `modo ${modo}`);
  assert.match(rodar, /width: 1366, height: 768/);
  const medir = ler('scripts/qa-telas/medir.mjs');
  for (const tipo of ['transbordo-pagina', 'transbordo-janela', 'toque', 'texto-cortado', 'imagem-quebrada', 'data-crua', 'telefone-cru', 'codigo-interno']) assert.ok(medir.includes(`'${tipo}'`), `medição ${tipo}`);
  for (const tipo of ['erro-js', 'erro-5xx']) assert.ok(rodar.includes(`'${tipo}'`), `medição ${tipo}`);
  const exc = ler('scripts/qa-telas/excecoes.mjs');
  assert.ok((exc.match(/motivo: '/g) || []).length >= (exc.match(/\{ tipo: '/g) || []).length, 'toda exceção diz o motivo');
  if (existe('docs/QA-TELAS.md')) { const doc = ler('docs/QA-TELAS.md'); assert.match(doc, /node scripts\/qa-telas\/rodar\.mjs/); assert.match(doc, /Como acrescentar uma ficha/); }
});
