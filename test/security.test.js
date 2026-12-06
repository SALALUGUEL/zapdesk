// Testes da Missão 014: sessões guardadas como hash e bloqueio de pedidos de outros sites. Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-sec-'));

let db, sec;
const OLD = 'a'.repeat(64);

before(async () => {
  ({ db } = await import('../src/db.js'));
  // sessão "antiga" (de antes da atualização), gravada com o token puro
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, active) VALUES (1, 'Admin', 'admin', 'x', 'admin', 1)").run();
  db.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, 1, ?)').run(OLD, Date.now());
  await import('../src/lion/index.js');
  sec = await import('../src/core/sessions.js');
});

test('sessões antigas viram hash sem deslogar ninguém', () => {
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE token = ?').get(OLD).n, 0);
  const row = db.prepare('SELECT user_id FROM sessions WHERE token = ?').get(sec.hashToken(OLD));
  assert.equal(row.user_id, 1);
  assert.match(sec.hashToken('x'), /^[a-f0-9]{64}$/);
  assert.notEqual(sec.hashToken('x'), 'x');
});

test('CSRF: aceita a própria página e bloqueia outros sites', () => {
  const host = 'atendimento.exemplo.com.br';
  assert.equal(sec.sameOrigin({ host, origin: `https://${host}` }), true);
  assert.equal(sec.sameOrigin({ host, referer: `https://${host}/#chat` }), true);
  assert.equal(sec.sameOrigin({ host }), true); // sem Origin (apps/curl)
  assert.equal(sec.sameOrigin({ host: 'zapdesk:3000', 'x-forwarded-host': host, origin: `https://${host}` }), true);
  assert.equal(sec.sameOrigin({ host, origin: 'https://site-malicioso.com' }), false);
  assert.equal(sec.sameOrigin({ host, origin: `https://${host}.malicioso.com` }), false);
  assert.equal(sec.sameOrigin({ host, origin: 'null' }), false);
});
