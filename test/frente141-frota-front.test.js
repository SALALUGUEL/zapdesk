// Frente 141: conferências estáticas do front-end da Frota r2 (sem navegador).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const html = fs.readFileSync('public/index.html', 'utf8');
const js = fs.readFileSync('public/frota-r2.js', 'utf8');
const css = fs.readFileSync('public/css/frota-r2.css', 'utf8');

test('141: frota-r2.css vem logo depois do ds.css e frota-r2.js depois do app.js', () => {
  const ds = html.indexOf('href="/css/ds.css"');
  const r2 = html.indexOf('href="/css/frota-r2.css"');
  assert.ok(ds > 0 && r2 > ds, 'link do frota-r2.css depois do ds.css');
  assert.ok(html.indexOf('src="/frota-r2.js"') > html.indexOf('src="/app.js'), 'script depois do app.js');
  const srv = fs.readFileSync('src/server.js', 'utf8');
  assert.match(srv, /src="\/frota-r2\.js\?v=\$\{BUILD\}"/);
  assert.match(srv, /href="\/css\/frota-r2\.css\?v=\$\{BUILD\}"/);
});

test('141: frota-r2.js é JS válido e só usa diálogos do design system', () => {
  execFileSync(process.execPath, ['--check', 'public/frota-r2.js']);
  assert.doesNotMatch(js, /(^|[^\w.])(alert|confirm|prompt)\(/m, 'sem alert/confirm/prompt nativos');
  for (const f of ['dsConfirm', 'dsPrompt', 'dsToast', 'dsCsv']) assert.ok(js.includes(f), f);
});

test('141: CSS próprio usa tokens; cor fixa só na definição das variáveis --r2-*', () => {
  const regras = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--r2-[\w-]+:\s*#[0-9a-fA-F]{3,8}/g, '');
  assert.doesNotMatch(regras, /#[0-9a-fA-F]{3,8}\b/, 'sem cor hexadecimal fixa fora das variáveis');
});
