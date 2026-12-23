// Frente 211 — na lista da Auditoria, o registro de um ajuste mostra o NOME COMUM da área alterada ("Opções — chat do
// site"), não o nome interno ("Opções nº chat_do_site"). Achado do QA de telas (código interno em texto) depois que os
// dados de exemplo passaram a alterar o chat do site. Só apresentação: o que está gravado não muda.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-211j-'));
const { registroLegivel, entidadeLegivel } = await import('../src/core/auditoria-leitura.js');
test.after(() => fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }));

test('211: área do ajuste em nome comum; registro com número continua com "nº"', () => {
  assert.equal(registroLegivel('settings', 'chat_do_site'), 'chat do site');
  assert.equal(registroLegivel('settings', 'geral'), 'gerais');
  assert.equal(registroLegivel('settings', 'fiscalizacao'), 'fiscalização');
  assert.equal(registroLegivel('settings', 'avisos'), 'avisos automáticos');
  assert.equal(registroLegivel('settings', 'encaminhamento:3'), 'encaminhamento (setor nº 3)');
  for (const area of ['chat_do_site', 'geral', 'fiscalizacao', 'avisos', 'encaminhamento:3']) {
    assert.doesNotMatch(registroLegivel('settings', area), /_/, 'sem nome interno com sublinhado');
  }
  assert.equal(registroLegivel('reservation', 12), null);
  assert.equal(registroLegivel('reservation', '12'), null);
  assert.equal(registroLegivel('settings', null), null);
  assert.equal(entidadeLegivel('settings'), 'Opções');
});

test('211: a tela usa o nome da área quando o servidor manda, e o servidor manda em cada linha', () => {
  const raiz = new URL('..', import.meta.url);
  const tela = fs.readFileSync(new URL('public/seguranca.js', raiz), 'utf8');
  assert.match(tela, /a\.entity_ref \? ` — \$\{esc\(a\.entity_ref\)\}` : \(a\.entity_id \? ` nº \$\{esc\(a\.entity_id\)\}` : ''\)/);
  const servidor = fs.readFileSync(new URL('src/seguranca.js', raiz), 'utf8');
  assert.match(servidor, /a\.entity_ref = registroLegivel\(a\.entity, a\.entity_id\)/);
});
