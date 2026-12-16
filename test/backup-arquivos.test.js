// Backup dos arquivos: incremental, cifrado (mídias), chaves de recuperação e restauração pelo script.
// Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-bkarq-'));
process.env.DATA_DIR = DIR;
delete process.env.DOCS_ENCRYPTION_KEY;

let a, docs;
const sent = new Map();
const fakeFetch = async (url, opt) => {
  const p = JSON.parse(opt.headers['Dropbox-API-Arg']).path;
  sent.set(p, Buffer.from(opt.body));
  return { ok: true, status: 200, text: async () => '' };
};

before(async () => {
  await import('../src/db.js');
  await import('../src/lion/index.js');
  a = await import('../src/backup-arquivos.js');
  docs = await import('../src/crm/documents.js');
  a.setDropbox({ token: async () => 'tok', connected: () => true, fetch: fakeFetch });
  fs.mkdirSync(path.join(DIR, 'vistorias'), { recursive: true });
  fs.writeFileSync(path.join(DIR, 'media', 'foto1.jpg'), 'conteudo-da-foto');
  fs.writeFileSync(path.join(DIR, 'media', 'audio.ogg'), 'conteudo-do-audio');
  fs.writeFileSync(path.join(DIR, 'vistorias', 'v1.bin'), docs.encrypt(Buffer.from('foto vistoria'), 'vistoria:v1.bin'));
});

test('envia só o que é novo, cifra as mídias e não reenvia', async () => {
  const r = await a.syncFiles();
  assert.equal(r.sent, 3);
  assert.equal(r.ok, true);
  assert.ok(sent.has('/arquivos/media/foto1.jpg.zde'));
  assert.ok(sent.has('/arquivos/vistorias/v1.bin'));
  assert.equal(sent.get('/arquivos/media/foto1.jpg.zde').includes(Buffer.from('conteudo-da-foto')), false); // cifrado
  assert.equal((await a.syncFiles()).sent, 0);
  fs.writeFileSync(path.join(DIR, 'media', 'foto1.jpg'), 'foto-alterada-maior');
  fs.writeFileSync(path.join(DIR, 'media', 'nova.png'), 'png');
  assert.equal((await a.syncFiles()).sent, 2);
  const st = a.filesStatus();
  assert.equal(st.pending, 0);
  assert.equal(st.folders.find((f) => f.dir === 'media').files, 3);
});

test('limite por rodada: o resto fica para a próxima', async () => {
  for (let i = 0; i < 5; i++) fs.writeFileSync(path.join(DIR, 'media', `lote${i}.jpg`), `x${i}`);
  const r = await a.syncFiles({ limit: { files: 2, bytes: 1e9, ms: 60000 } });
  assert.equal(r.sent, 2);
  assert.equal(r.remaining, 3);
  assert.equal((await a.syncFiles()).sent, 3);
});

test('falha do Dropbox não marca como enviado', async () => {
  fs.writeFileSync(path.join(DIR, 'media', 'falha.jpg'), 'f');
  a.setDropbox({ fetch: async () => ({ ok: false, status: 507, text: async () => 'insufficient_space' }) });
  const r = await a.syncFiles();
  assert.equal(r.ok, false);
  assert.match(r.last_error, /507/);
  assert.equal(a.filesStatus().pending, 1);
  a.setDropbox({ fetch: fakeFetch });
  assert.equal((await a.syncFiles()).sent, 1);
});

test('chaves de recuperação e restauração pelo script', () => {
  const kit = a.recoveryKit();
  const key = /DOCS_ENCRYPTION_KEY=([0-9a-f]{64})/.exec(kit)?.[1];
  assert.ok(key);
  assert.equal(key, fs.readFileSync(path.join(DIR, 'docs.key'), 'utf8').trim());
  assert.match(kit, /ZAPDESK_SECRET_KEY_HEX=|não encontrada/);
  const down = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-down-'));
  for (const [p, buf] of sent) { const f = path.join(down, p.replace(/^\/arquivos\//, '')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buf); }
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-rest-'));
  const out = execFileSync(process.execPath, ['src/tools/restaurar-arquivos.mjs', down, dest], { env: { ...process.env, DOCS_ENCRYPTION_KEY: key }, encoding: 'utf8' });
  assert.match(out, /erros: 0/);
  assert.equal(fs.readFileSync(path.join(dest, 'media', 'foto1.jpg'), 'utf8'), 'foto-alterada-maior');
  assert.equal(docs.decrypt(fs.readFileSync(path.join(dest, 'vistorias', 'v1.bin')), 'vistoria:v1.bin').toString(), 'foto vistoria');
});
