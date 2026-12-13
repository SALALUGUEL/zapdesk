// Credenciais cadastradas pelo painel: cifradas no banco, ambiente tem prioridade, valor nunca listado.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-seg-'));
let seg, db, tx;
before(async () => {
  ({ db } = await import('../src/db.js'));
  seg = await import('../src/core/segredos.js');
  tx = await import('../src/wa/telnyx.js');
});

test('valor fica cifrado no banco e é recuperado pelo sistema', () => {
  seg.salvarCred('TELNYX_API_KEY', 'KEYsegredo123');
  const guardado = db.prepare("SELECT value FROM settings WHERE key = 'cred_TELNYX_API_KEY'").get().value;
  assert.ok(guardado.startsWith('v1:'));
  assert.ok(!guardado.includes('KEYsegredo123'));
  assert.equal(seg.cred('TELNYX_API_KEY'), 'KEYsegredo123');
  assert.equal(tx.cfg().token, 'KEYsegredo123', 'o perfil usa o valor do painel');
});

test('a listagem nunca devolve o segredo; só mostra valor de itens não secretos', () => {
  seg.salvarCred('TELNYX_WHATSAPP_NUMBER', '+556536261030');
  const l = seg.listarCreds();
  const k = l.find((c) => c.nome === 'TELNYX_API_KEY');
  assert.equal(k.configurado, true);
  assert.equal(k.origem, 'painel');
  assert.equal(k.valor, null);
  assert.ok(!JSON.stringify(l).includes('KEYsegredo123'));
  assert.equal(l.find((c) => c.nome === 'TELNYX_WHATSAPP_NUMBER').valor, '+556536261030');
});

test('variável de ambiente tem prioridade sobre o painel', () => {
  process.env.TELNYX_API_KEY = 'DOAMBIENTE';
  assert.equal(seg.cred('TELNYX_API_KEY'), 'DOAMBIENTE');
  assert.equal(seg.listarCreds().find((c) => c.nome === 'TELNYX_API_KEY').origem, 'servidor');
  delete process.env.TELNYX_API_KEY;
});

test('nomes fora da lista, valores vazios ou com quebra de linha são recusados; remover apaga', () => {
  assert.throws(() => seg.salvarCred('QUALQUER_COISA', 'x'), /desconhecida/);
  assert.throws(() => seg.salvarCred('TELNYX_API_KEY', '   '), /inválido/);
  assert.throws(() => seg.salvarCred('TELNYX_API_KEY', 'a\nb'), /inválido/);
  seg.removerCred('TELNYX_API_KEY');
  assert.equal(seg.cred('TELNYX_API_KEY'), '');
});

test('blob adulterado não decifra; chave mestra fica em arquivo restrito', () => {
  seg.salvarCred('TELNYX_PUBLIC_KEY', 'abc');
  const row = db.prepare("SELECT value FROM settings WHERE key = 'cred_TELNYX_PUBLIC_KEY'").get().value.split(':');
  row[3] = Buffer.from('lixo').toString('base64');
  assert.equal(seg.decrypt(row.join(':')), '');
  const f = path.join(process.env.DATA_DIR, '.secret-key');
  assert.ok(fs.existsSync(f));
  assert.equal(fs.statSync(f).mode & 0o077, 0);
});
