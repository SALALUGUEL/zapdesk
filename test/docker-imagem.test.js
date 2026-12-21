// Os testes também rodam DENTRO do build da imagem Docker (Dockerfile: COPY src, public, test; npm ci --omit=dev).
// Lá não existem docs/, sal/, deploy/ nem as devDependencies: um teste que lê esses arquivos sem conferir se existem
// derruba o build e a atualização de produção não é aplicada (aconteceu na frente 148). Esta trava pega isso.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('testes não leem docs/, sal/ nem deploy/ sem conferir se existem (não vão para a imagem Docker)', () => {
  const ruins = [];
  for (const f of fs.readdirSync('test').filter((n) => n.endsWith('.js'))) {
    const src = fs.readFileSync(`test/${f}`, 'utf8');
    const linhas = src.split('\n');
    linhas.forEach((l, i) => {
      if (!/readFileSync|readdirSync/.test(l) || !/['"`](\.\/)?(docs|sal|deploy)\//.test(l)) return;
      const antes = linhas.slice(Math.max(0, i - 4), i + 1).join('\n');
      if (!/existsSync/.test(antes)) ruins.push(`${f}:${i + 1}`);
    });
  }
  assert.deepEqual(ruins, []);
});
