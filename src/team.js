import { db } from './db.js';
import { bus } from './chats.js';

// Chat interno da equipe: canal "geral" + conversas diretas "dm:<id menor>:<id maior>"

db.exec(`
CREATE TABLE IF NOT EXISTS team_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_team_channel ON team_messages(channel, id);
CREATE TABLE IF NOT EXISTS team_reads (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  last_id INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, channel)
);`);

export const dmChannel = (a, b) => `dm:${Math.min(a, b)}:${Math.max(a, b)}`;

/** Quem participa do canal (ids), ou null se o usuário não pode acessá-lo. */
export function members(channel, userId) {
  if (channel === 'geral') return db.prepare('SELECT id FROM users WHERE active = 1').all().map((u) => u.id);
  const m = /^dm:(\d+):(\d+)$/.exec(channel);
  if (!m) return null;
  const ids = [Number(m[1]), Number(m[2])];
  if (ids[0] >= ids[1] || !ids.includes(userId)) return null;
  return ids;
}

function unread(userId, channel) {
  const last = db.prepare('SELECT last_id FROM team_reads WHERE user_id = ? AND channel = ?').get(userId, channel)?.last_id || 0;
  return db.prepare('SELECT COUNT(*) AS n FROM team_messages WHERE channel = ? AND id > ? AND (user_id IS NULL OR user_id != ?)')
    .get(channel, last, userId).n;
}

function lastMessage(channel) {
  return db.prepare(`SELECT t.body, t.ts, u.name AS user_name FROM team_messages t
    LEFT JOIN users u ON u.id = t.user_id WHERE t.channel = ? ORDER BY t.id DESC LIMIT 1`).get(channel) || null;
}

/** Lista de canais do usuário: Geral + uma conversa direta com cada colega ativo. */
export function channels(userId) {
  const list = [{ id: 'geral', name: 'Geral (toda a equipe)', kind: 'geral' }];
  for (const u of db.prepare('SELECT id, name FROM users WHERE active = 1 AND id != ? ORDER BY name').all(userId)) {
    list.push({ id: dmChannel(userId, u.id), name: u.name, kind: 'dm', user_id: u.id });
  }
  return list.map((c) => ({ ...c, unread: unread(userId, c.id), last: lastMessage(c.id) }))
    .sort((a, b) => (a.kind === 'geral' ? -1 : b.kind === 'geral' ? 1 : (b.last?.ts || 0) - (a.last?.ts || 0)));
}

export const totalUnread = (userId) => channels(userId).reduce((n, c) => n + c.unread, 0);

export function messages(channel, userId) {
  const rows = db.prepare(`SELECT * FROM (
      SELECT t.*, u.name AS user_name FROM team_messages t LEFT JOIN users u ON u.id = t.user_id
      WHERE t.channel = ? ORDER BY t.id DESC LIMIT 300
    ) ORDER BY id ASC`).all(channel);
  markRead(channel, userId);
  return rows;
}

export function markRead(channel, userId) {
  const max = db.prepare('SELECT MAX(id) AS m FROM team_messages WHERE channel = ?').get(channel).m || 0;
  db.prepare(`INSERT INTO team_reads (user_id, channel, last_id) VALUES (?, ?, ?)
    ON CONFLICT(user_id, channel) DO UPDATE SET last_id = MAX(last_id, excluded.last_id)`).run(userId, channel, max);
}

export function send(channel, user, text) {
  const ids = members(channel, user.id);
  if (!ids) throw new Error('Canal não encontrado');
  const body = String(text || '').trim().slice(0, 4000);
  if (!body) throw new Error('Mensagem vazia');
  const r = db.prepare('INSERT INTO team_messages (channel, user_id, body, ts) VALUES (?, ?, ?, ?)')
    .run(channel, user.id, body, Math.floor(Date.now() / 1000));
  markRead(channel, user.id);
  const message = db.prepare(`SELECT t.*, u.name AS user_name FROM team_messages t
    LEFT JOIN users u ON u.id = t.user_id WHERE t.id = ?`).get(r.lastInsertRowid);
  bus.emit('team', { channel, message, recipients: ids, sender: user });
  return message;
}
