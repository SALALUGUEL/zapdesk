// Frente 211 (P-206c) — "Abrir esta tela" do Manual na primeira abertura: espera o botão do módulo que chega depois e
// conta a espera da aba a partir de a janela do módulo estar aberta. As esperas de escalonamento dos módulos foram
// encurtadas (nenhuma passa de 5,5 s). O comportamento no navegador é conferido pelos roteiros de scripts/ (fora do
// npm test); aqui fica a trava no código de tela. Rodar: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');

test('P-206c: "Abrir esta tela" espera o botão do módulo enquanto a página é nova, e só então decide que não há acesso', () => {
  const js = ler('public/manual.js');
  const corpo = js.slice(js.indexOf('async function abrirTela()'), js.indexOf('// ------------------------------------------------------------------ "❓ Manual"'));
  assert.ok(corpo.length > 500, 'achou a função abrirTela');
  assert.match(js, /const ESPERA_MODULOS_MS = (\d+);/);
  const limite = Number(js.match(/const ESPERA_MODULOS_MS = (\d+);/)[1]);
  assert.ok(limite >= 8000 && limite <= 15000, 'espera de 8 a 15 s depois de carregar a página');
  // 1) enquanto a página é nova, espera o botão aparecer ANTES de avisar
  const iEspera = corpo.indexOf('await esperar(() => !estaFora()');
  const iAviso = corpo.indexOf('Esta tela não aparece para você nesta empresa');
  assert.ok(iEspera > 0 && iAviso > iEspera, 'a espera do botão vem antes do aviso de falta de acesso');
  assert.match(corpo, /if \(estaFora\(\) && btn && performance\.now\(\) < ESPERA_MODULOS_MS\)/, 'só espera enquanto a página é nova (depois o aviso sai na hora)');
  assert.match(corpo, /if \(estaFora\(\)\) \{ window\.dsToast\?\.\('Esta tela não aparece para você/, 'o aviso de falta de acesso continua existindo');
  // 2) a visibilidade continua a mesma do menu de módulos: o Manual nunca dá acesso
  assert.match(corpo, /btn\.classList\.contains\('hidden'\)/);
  assert.match(corpo, /admin-only/);
  assert.match(corpo, /cartao\.classList\.contains\('hidden'\)/);
  // 3) a espera da aba conta a partir de a janela do módulo estar aberta
  const iJanela = corpo.indexOf('document.getElementById(mi.dlg).open');
  const iAba = corpo.indexOf('await esperar(() => achaAba(id))');
  assert.ok(iJanela > 0 && iAba > iJanela, 'espera a janela do módulo antes de procurar a aba');
  assert.ok(corpo.indexOf('btn.click()') < iJanela, 'clica no botão do módulo e depois espera a janela');
});

test('P-206c: todo módulo do Manual que abre janela informa qual é (a espera da aba depende disso)', () => {
  const indice = JSON.parse(ler('public/manual/indice.json'));
  const ids = (indice.modulos || indice.ordem || []).map((m) => (typeof m === 'string' ? m : m.id));
  assert.ok(ids.length > 20);
  const html = ler('public/index.html');
  const js = fs.readdirSync(path.join(RAIZ, 'public')).filter((n) => n.endsWith('.js')).map((n) => ler(`public/${n}`)).join('\n');
  for (const id of ids) {
    const m = JSON.parse(ler(`public/manual/${id}.json`));
    if (!m.dlg) continue;
    assert.ok(html.includes(`id="${m.dlg}"`) || js.includes(m.dlg), `${id}: a janela ${m.dlg} existe na tela`);
  }
});

test('P-206c: nenhum botão de módulo espera mais de 5,5 s para aparecer depois de a página carregar', () => {
  const lentos = [];
  for (const n of fs.readdirSync(path.join(RAIZ, 'public')).filter((x) => x.endsWith('.js'))) {
    ler(`public/${n}`).split('\n').forEach((l, i) => {
      const m = l.match(/^\s*setTimeout\((refresh|refreshBadge|refresh[A-Z]\w*Badge), (\d+)\);/);
      if (m && Number(m[2]) > 5500) lentos.push(`${n}:${i + 1} (${m[2]} ms)`);
    });
  }
  assert.deepEqual(lentos, [], 'espera de escalonamento acima de 5,5 s (o botão do módulo demora a aparecer)');
  // o Cadastros LOCAVIA aparecia aos 7,8 s
  assert.match(ler('public/locavia-186.js'), /setTimeout\(refresh, 4800\);/);
  assert.match(ler('public/qualidade.js'), /setTimeout\(refreshBadge, 4300\);/);
});
