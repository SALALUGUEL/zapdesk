// Frente 181 — telas com lista vazia. A passada no navegador (iPhone 13 e 1366×768, banco vazio, 164 telas/abas das
// frentes 167–179) achou um estouro: em Frota › Veículos sem nenhum carro, o texto do estado vazio não quebrava
// (a célula herdava "white-space: nowrap" da 1ª coluna) e a tela inteira rolava de lado no celular.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('181: Frota › lista vazia — a célula do estado vazio quebra o texto (sem rolagem lateral no celular)', () => {
  const css = fs.readFileSync(new URL('../public/css/frota.css', import.meta.url), 'utf8');
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /<td data-fr-empty><\/td>/, 'a lista vazia continua usando a célula marcada');
  const nowrap = css.indexOf('#frList .ds-table td:first-child { white-space: nowrap; }');
  const normal = css.search(/#frList \.ds-table td\[data-fr-empty\]:first-child\s*\{\s*white-space:\s*normal;?\s*\}/);
  assert.ok(nowrap >= 0, 'regra da 1ª coluna (placa) sem quebra continua lá');
  assert.ok(normal > nowrap, 'a exceção do estado vazio vem depois e é mais específica');
});

// Com o servidor de verdade: JSON malformado não devolve mais HTML em inglês com a pilha de erro.
import { subir } from './e2e-servidor.js';

test('181: corpo JSON inválido responde 400 em português, em JSON, sem pilha de erro nem caminho do servidor', async () => {
  const S = await subir('181-json');
  try {
    for (const corpo of ['null', '{"username":', '"x"', '5']) {
      const res = await fetch(`${S.base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: corpo });
      const txt = await res.text();
      assert.equal(res.status, 400, corpo);
      assert.match(res.headers.get('content-type') || '', /application\/json/, corpo);
      const j = JSON.parse(txt);
      assert.equal(j.code, 'JSON_INVALIDO');
      assert.match(j.error, /formato válido/);
      assert.doesNotMatch(txt, /SyntaxError|node_modules|at JSON\.parse|Unexpected/, 'sem detalhe interno');
    }
    // corpo grande demais (limite de 1 MB): 413 em português
    const grande = await fetch(`${S.base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'a'.repeat(1100000) }) });
    assert.equal(grande.status, 413);
    assert.equal((await grande.json()).code, 'CORPO_GRANDE');
    // o caminho normal continua igual: login errado segue 401 com a mensagem de sempre
    const ok = await S.post('/api/login', { username: 'ninguem', password: 'x' });
    assert.ok([400, 401].includes(ok.status), JSON.stringify(ok.body));
    assert.notEqual(ok.body.code, 'JSON_INVALIDO');
  } finally { await S.stop(); }
});
