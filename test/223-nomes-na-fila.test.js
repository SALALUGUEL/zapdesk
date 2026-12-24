// Frente 223: os dados de exemplo novos do Manual mostraram dois nomes internos em tela (achado do QA de telas).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('223: a fila de decisões mostra o nome do tipo de documento, não o código', () => {
  const src = fs.readFileSync(new URL('../src/governanca.js', import.meta.url), 'utf8');
  assert.ok(!/label: `\$\{x\.type\} · /.test(src), 'o rótulo do documento não pode usar o código do tipo');
  assert.match(src, /DOC_TYPES\[x\.type\]/);
});

test('223: a nota da conferência da migração não cita nome interno de coluna', () => {
  const src = fs.readFileSync(new URL('../src/migracao.js', import.meta.url), 'utf8');
  const nota = src.match(/nota: '([^']+)'/g) || [];
  assert.ok(nota.length > 0);
  for (const n of nota) assert.ok(!/migr_raw/.test(n), n);
});
