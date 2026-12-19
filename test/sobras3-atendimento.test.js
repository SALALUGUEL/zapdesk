// Sobras rodada 3 (frente 115) — Atendimento: a etiqueta de outra equipe (tags.department_id, migração 112) fica
// escondida também no CARTÃO da conversa (lista, cabeçalho, respostas de /api/chats e tempo real), não só no filtro e
// no seletor. Nada muda no banco (a etiqueta continua na conversa); gestor/administrador/atendente sem setor veem tudo.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-sobras3-atd-'));
let db, ac, chats, server, base;
const U = (id, role = 'agent', permissions = '[]') => ({ id, name: `U${id}`, role, company_id: 1, permissions });
const admin = U(1, 'admin');
const ana = U(2); // setor A
const bia = U(3); // setor B
const gerente = U(5, 'agent', '["atendimento.gerir"]');
const semSetor = U(6);
const CHAT = '556599990000@s.whatsapp.net';
let A, B, tGeral, tA, tB;

before(async () => {
  ({ db } = await import('../src/db.js'));
  chats = await import('../src/chats.js');
  await import('../src/lion/index.js');
  ac = await import('../src/atendimento-canais.js');
  for (const u of [admin, ana, bia, gerente, semSetor]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, 1)").run(u.id, u.name, `s3a${u.id}`, u.role);
    db.prepare('UPDATE users SET role = ?, permissions = ? WHERE id = ?').run(u.role, u.permissions, u.id);
  }
  [A, B] = db.prepare('SELECT id FROM departments ORDER BY position LIMIT 2').all().map((d) => d.id);
  db.prepare('INSERT OR IGNORE INTO user_departments (user_id, department_id) VALUES (2, ?), (3, ?)').run(A, B);
  const ins = (name, dep) => Number(db.prepare('INSERT INTO tags (name, color, department_id) VALUES (?, ?, ?)').run(name, '#123456', dep).lastInsertRowid);
  tGeral = ins('Geral115', null); tA = ins('EquipeA115', A); tB = ins('EquipeB115', B);
  db.prepare("INSERT INTO chats (id, phone, name, status, last_at, unread) VALUES (?, '556599990000', 'Cliente', 'fila', 1, 0)").run(CHAT);
  for (const t of [tGeral, tA, tB]) db.prepare('INSERT INTO chat_tags (chat_id, tag_id) VALUES (?, ?)').run(CHAT, t);
  // mini app com o mesmo middleware que src/server.js põe em /api/chats
  const express = (await import('express')).default;
  const app = express();
  const users = { 1: admin, 2: ana, 3: bia, 5: gerente, 6: semSetor };
  const auth = (req, res, next) => { req.user = users[req.get('x-user')]; return req.user ? next() : res.status(401).json({}); };
  app.use('/api/chats', ac.etiquetasDoCartao);
  app.get('/api/chats', auth, (req, res) => res.json([chats.getChat(CHAT)]));
  app.get('/api/chats/:id', auth, (req, res) => res.json(chats.getChat(req.params.id)));
  app.get('/api/chats/:id/messages', auth, (req, res) => res.json({ chat: chats.getChat(req.params.id), messages: [{ id: 'm1', body: 'oi' }] }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const get = async (url, user) => (await fetch(base + url, { headers: { 'x-user': String(user) } })).json();
const names = (c) => c.tags.map((t) => t.name).sort();

test('cartaoPara: atendente do setor A não vê a etiqueta da equipe B; gestor, admin e sem setor veem todas; não muta', () => {
  const c = chats.getChat(CHAT);
  assert.deepEqual(names(ac.cartaoPara(ana, c)), ['EquipeA115', 'Geral115']);
  assert.deepEqual(names(ac.cartaoPara(bia, c)), ['EquipeB115', 'Geral115']);
  for (const u of [admin, gerente, semSetor]) assert.equal(ac.cartaoPara(u, c), c, `${u.name} vê tudo (mesmo objeto)`);
  assert.equal(c.tags.length, 3, 'o objeto original (compartilhado no tempo real) não muda');
  assert.equal(ac.cartaoPara(null, c), c);
  assert.equal(ac.cartaoPara(ana, null), null);
  assert.equal(db.prepare('SELECT COUNT(*) FROM chat_tags WHERE chat_id = ?').pluck().get(CHAT), 3, 'nada muda no banco');
});

test('respostas de /api/chats (lista, conversa, { chat, messages }) saem sem a etiqueta de outra equipe', async () => {
  assert.deepEqual(names((await get('/api/chats', 2))[0]), ['EquipeA115', 'Geral115']);
  assert.deepEqual(names(await get(`/api/chats/${CHAT}`, 2)), ['EquipeA115', 'Geral115']);
  const m = await get(`/api/chats/${CHAT}/messages`, 2);
  assert.deepEqual(names(m.chat), ['EquipeA115', 'Geral115']);
  assert.equal(m.messages[0].body, 'oi', 'o resto da resposta fica igual');
  assert.equal((await get(`/api/chats/${CHAT}`, 5)).tags.length, 3, 'gestor vê todas');
  assert.equal((await get(`/api/chats/${CHAT}`, 1)).tags.length, 3, 'administrador vê todas');
});

test('marcar etiquetas pelo cartão filtrado continua preservando a etiqueta da outra equipe', () => {
  const vis = ac.cartaoPara(ana, chats.getChat(CHAT)).tags.map((t) => t.id);
  ac.setChatTags(ana, CHAT, vis.filter((id) => id !== tGeral));
  assert.deepEqual(db.prepare('SELECT tag_id FROM chat_tags WHERE chat_id = ? ORDER BY tag_id').pluck().all(CHAT), [tA, tB]);
});

test('src/server.js usa o filtro na lista/respostas e no tempo real', () => {
  const src = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.match(src, /app\.use\('\/api\/chats', atdc\.etiquetasDoCartao\)/);
  assert.match(src, /s\.emit\('chat', atdc\.cartaoPara\(s\.data\.user, privacy\.viewFor/);
  assert.match(src, /s\.emit\('message', \{ \.\.\.data, chat: atdc\.cartaoPara\(s\.data\.user, data\.chat\) \}\)/);
});
