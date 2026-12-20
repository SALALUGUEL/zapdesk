// Frente 136 — UX dos módulos SAL PEOPLE / LEGAL / DOCS / governança: padrão visual (docs/UX-PADRAO.md).
// Testes estáticos (sem rede, sem navegador): CSS próprio ligado e com cache-busting, nenhum alert/confirm/prompt
// nativo nas telas reformadas, scripts válidos, ficha do colaborador em abas e Configurações por grupos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const MODULOS = ['rh', 'rh-pessoal', 'rh-gestao', 'juridico', 'juridico-gestao', 'compliance', 'seguranca', 'ged', 'governanca', 'alcadas', 'diretoria', 'tarefas', 'qualidade', 'integracoes', 'migracao', 'email', 'empresas'];

test('136: public/css/pessoas.css existe, é ligado logo depois do ds.css e tem cache-busting', () => {
  assert.ok(fs.existsSync(path.join(root, 'public/css/pessoas.css')));
  const html = read('public/index.html');
  const ds = html.indexOf('href="/css/ds.css"'); const pe = html.indexOf('href="/css/pessoas.css"');
  assert.ok(ds > 0 && pe > ds, 'link do pessoas.css depois do ds.css');
  assert.match(read('src/server.js'), /\.replace\('href="\/css\/pessoas\.css"', `href="\/css\/pessoas\.css\?v=\$\{BUILD\}"`\)/);
});

test('136: telas reformadas não usam alert/confirm/prompt nativos (usam dsToast/dsConfirm/dsPrompt)', () => {
  for (const m of MODULOS) {
    const src = read(`public/${m}.js`).split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    const hits = src.match(/(?<![\w.$])(alert|confirm|prompt)\(/g) || [];
    assert.deepEqual(hits, [], `${m}.js ainda chama ${hits.join(', ')}`);
  }
});

test('136: scripts dos módulos e app.js passam no node --check', () => {
  for (const m of [...MODULOS, 'app']) execFileSync(process.execPath, ['--check', path.join(root, `public/${m}.js`)]);
});

test('136: pessoas.css só usa tokens para cor de fundo/texto de situação (funciona no escuro)', () => {
  const css = read('public/css/pessoas.css');
  // as cores fixas antigas das etiquetas (fr-al) que sumiam no escuro não voltam aqui
  for (const fixa of ['#fdecea', '#fff4e0', '#eef2f6']) assert.ok(!css.includes(fixa), `cor fixa ${fixa}`);
  assert.match(css, /\.fr-al\.fr-al-late \{ background: var\(--p-danger-bg\); color: var\(--danger\); \}/);
});

test('136: ficha do colaborador em abas e Configurações organizadas por grupos com descrição', () => {
  const rh = read('public/rh.js');
  for (const k of ['dados', 'docs', 'ferias', 'afast', 'dp', 'hist']) assert.ok(rh.includes(`data-rhsec="${k}"`), `seção ${k}`);
  assert.ok(rh.includes('id="rhDpEmp"') && rh.includes('id="rhTrocas"'), 'contêineres usados por rh-pessoal.js e trocas de cargo continuam');
  const app = read('public/app.js');
  assert.match(app, /const ADM_GROUPS = \[/);
  // toda aba de Configurações do index.html tem grupo, título e descrição
  const panes = [...read('public/index.html').matchAll(/<button data-pane="(pane\w+)"/g)].map((x) => x[1]);
  assert.ok(panes.length >= 15);
  const bloco = app.slice(app.indexOf('const ADM_GROUPS = ['), app.indexOf('function admGroupsInit'));
  for (const p of panes) assert.match(bloco, new RegExp(`${p}: \\['[^']+', '[^']{10,}'\\]`), `aba ${p} sem título/descrição`);
});
