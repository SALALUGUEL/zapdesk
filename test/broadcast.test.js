// Disparos: o resultado segue a resposta do WhatsApp (entregue, lida, recusada). Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-bc-'));

let db, bus, bc;
const T = Math.floor(Date.now() / 1000) - 3600;
const chat = (n) => `55659999900${n}@s.whatsapp.net`;

before(async () => {
  ({ db } = await import('../src/db.js'));
  ({ bus } = await import('../src/chats.js'));
  // disparo "antigo": registrado como enviado, mas o WhatsApp recusou uma das mensagens
  db.exec(`CREATE TABLE IF NOT EXISTS broadcasts (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, bodies TEXT NOT NULL, media_file TEXT, media_name TEXT, media_mime TEXT,
    audience TEXT NOT NULL, send_at INTEGER NOT NULL, min_delay INTEGER NOT NULL DEFAULT 25, max_delay INTEGER NOT NULL DEFAULT 60, hour_start INTEGER NOT NULL DEFAULT 8,
    hour_end INTEGER NOT NULL DEFAULT 20, batch_size INTEGER NOT NULL DEFAULT 40, batch_pause INTEGER NOT NULL DEFAULT 10, daily_limit INTEGER NOT NULL DEFAULT 400,
    optout_footer INTEGER NOT NULL DEFAULT 1, repeat_yearly INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'agendado', pause_reason TEXT, created_by INTEGER,
    created_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER);
    CREATE TABLE IF NOT EXISTS broadcast_recipients (broadcast_id INTEGER NOT NULL, chat_id TEXT NOT NULL, name TEXT, phone TEXT, status TEXT NOT NULL DEFAULT 'pendente',
    error TEXT, sent_at INTEGER, PRIMARY KEY (broadcast_id, chat_id));`);
  db.prepare("INSERT INTO broadcasts (id, name, bodies, audience, send_at, status, created_at) VALUES (1, 'Natal', '[\"Oi\"]', '{}', ?, 'concluido', ?)").run(T, T);
  for (const [n, st, err] of [[1, -1, 'o WhatsApp recusou: sessão com este contato desatualizada (código 463)'], [2, 3, null], [3, 1, null]]) {
    db.prepare("INSERT OR IGNORE INTO chats (id, phone, name, status, last_at) VALUES (?, ?, 'Cliente', 'fechada', ?)").run(chat(n), chat(n).split('@')[0], T);
    db.prepare("INSERT INTO messages (id, chat_id, from_me, type, body, ts, author, status, send_error) VALUES (?, ?, 1, 'text', 'Oi', ?, '📣 Natal', ?, ?)").run(`OLD${n}`, chat(n), T + n, st, err);
    db.prepare("INSERT INTO broadcast_recipients (broadcast_id, chat_id, status, sent_at) VALUES (1, ?, 'enviada', ?)").run(chat(n), T + n);
  }
  bc = await import('../src/broadcast.js');
});

test('disparo antigo: recusadas viram "falhou" com o motivo, entregues são contadas', () => {
  const s = bc.stats(1);
  assert.equal(s.falhou, 1);
  assert.equal(s.enviada, 2);
  assert.equal(s.entregue, 1);
  assert.equal(s.sem_confirmacao, 1, 'mensagem sem confirmação do WhatsApp há mais de 10 min');
  const r = db.prepare('SELECT error FROM broadcast_recipients WHERE chat_id = ?').get(chat(1));
  assert.match(r.error, /Recusada pelo WhatsApp: .*463/);
});

test('novo envio: segue entregue/lida e recusa; 5 recusas seguidas pausam o disparo', () => {
  db.prepare("INSERT INTO broadcasts (id, name, bodies, audience, send_at, status, started_at, created_at) VALUES (2, 'Promo', '[\"Oi\"]', '{}', ?, 'enviando', ?, ?)").run(T, T, T);
  for (let n = 1; n <= 6; n++) {
    db.prepare("INSERT OR IGNORE INTO chats (id, phone, name, status, last_at) VALUES (?, ?, 'Cliente', 'fechada', ?)").run(chat(n), chat(n).split('@')[0], T);
    db.prepare("INSERT INTO messages (id, chat_id, from_me, type, body, ts, status) VALUES (?, ?, 1, 'text', 'Oi', ?, 1)").run(`NEW${n}`, chat(n), T);
    db.prepare("INSERT INTO broadcast_recipients (broadcast_id, chat_id, status, sent_at, message_id) VALUES (2, ?, 'enviada', ?, ?)").run(chat(n), T, `NEW${n}`);
  }
  bus.emit('msg-status', { messageId: 'NEW6', chatId: chat(6), status: 4 });
  let s = bc.stats(2);
  assert.equal(s.entregue, 1); assert.equal(s.lida, 1);
  for (let n = 1; n <= 5; n++) bus.emit('msg-status', { messageId: `NEW${n}`, chatId: chat(n), status: -1, error: 'o número da empresa está temporariamente limitado pelo WhatsApp (código 421)' });
  s = bc.stats(2);
  assert.equal(s.falhou, 5);
  const b = db.prepare('SELECT status, pause_reason FROM broadcasts WHERE id = 2').get();
  assert.equal(b.status, 'pausado');
  assert.match(b.pause_reason, /recusou 5 mensagens seguidas/);
  // "Reenviar falhas" coloca de volta na fila
  assert.equal(bc.retryFailed(2), 5);
});
