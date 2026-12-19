// Sobras rodada 5 (frente 121) — página de ajuda (public/ajuda.html) gerada a partir dos docs/ por src/ajuda.js:
// um tópico por módulo listado, título igual ao do documento (sem as marcas internas), sem caminho de código,
// e acessível pelo menu do usuário. Não compara o arquivo inteiro (os docs mudam): confere a estrutura.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { GROUPS, buildHelpHtml, topicFrom, tidy } from '../src/ajuda.js';

const html = fs.readFileSync('public/ajuda.html', 'utf8');

test('ajuda: um tópico por módulo com o título do documento e sem caminhos de código', () => {
  for (const [, names] of GROUPS) {
    for (const n of names) {
      if (!fs.existsSync(`docs/${n}.md`)) continue;
      assert.ok(html.includes(`<section id="${n.toLowerCase()}">`), `tópico ${n}`);
      const t = topicFrom(n, fs.readFileSync(`docs/${n}.md`, 'utf8'));
      assert.ok(t.title.length > 2, n);
    }
  }
  assert.doesNotMatch(html, /\bsrc\/|\btest\/|docs\/[A-Z-]+\.md/);
  assert.match(html, /href="#caixa"/);
});

test('ajuda: geração só com o que está no documento; marcas internas saem do título', () => {
  const t = topicFrom('X', '# 🚗 Módulo de teste (migração 999)\n\nTela de teste para conferir.\nCódigo: `src/x.js`. Testes: `test/x.test.js`.\n\n## Onde fica\n- Menu **Teste**\n\n## API\nrotas\n\n## Uso diário\ntexto');
  assert.equal(t.title, '🚗 Módulo de teste');
  assert.deepEqual(t.intro, ['Tela de teste para conferir.']);
  assert.deepEqual(t.where, ['Menu **Teste**']);
  assert.deepEqual(t.topics, ['Uso diário']);
  assert.equal(tidy('Pneus (migração 101)'), 'Pneus');
  assert.ok(buildHelpHtml('docs').includes('<h1>❓ Ajuda'));
});

test('ajuda: acessível pelo menu do usuário', () => {
  assert.match(fs.readFileSync('public/index.html', 'utf8'), /data-menu="ajuda"/);
  assert.match(fs.readFileSync('public/app.js', 'utf8'), /dataset\.menu === 'ajuda'.*\/ajuda\.html/);
});
