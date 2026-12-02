import { EventEmitter } from 'node:events';
import { db } from './db.js';

// Avisa o servidor (Socket.io) sobre mudanças em conversas e mensagens
export const bus = new EventEmitter();

const PREVIEW = {
  image: '📷 Imagem',
  audio: '🎤 Áudio',
  video: '🎬 Vídeo',
  document: '📄 Documento',
  sticker: '🏷️ Figurinha',
  other: 'Mensagem',
};

export function getChat(id) {
  return db.prepare(`
    SELECT c.*, u.name AS assigned_name
    FROM chats c LEFT JOIN users u ON u.id = c.assigned_to
    WHERE c.id = ?`).get(id);
}

export function getMessage(id) {
  return db.prepare(`
    SELECT m.*, u.name AS user_name
    FROM messages m LEFT JOIN users u ON u.id = m.user_id
    WHERE m.id = ?`).get(id);
}

/**
 * Grava uma mensagem e atualiza a conversa.
 * incoming = mensagem do cliente (reabre conversa fechada e soma não lidas).
 */
export function recordMessage({ chatId, phone, name, incoming, message }) {
  const tx = db.transaction(() => {
    db.prepare(`INSERT OR IGNORE INTO chats (id, phone, name, status, last_at) VALUES (?, ?, ?, 'fila', ?)`)
      .run(chatId, phone || null, name || null, message.ts);

    const res = db.prepare(`
      INSERT OR IGNORE INTO messages (id, chat_id, from_me, user_id, type, body, media_file, media_name, author, ts)
      VALUES (@id, @chat_id, @from_me, @user_id, @type, @body, @media_file, @media_name, @author, @ts)`).run({
      chat_id: chatId,
      user_id: null,
      body: null,
      media_file: null,
      media_name: null,
      author: null,
      ...message,
    });
    if (res.changes === 0) return false; // mensagem repetida

    const preview = message.body || PREVIEW[message.type] || '';
    db.prepare(`
      UPDATE chats SET
        last_message = ?,
        last_at = MAX(COALESCE(last_at, 0), ?),
        phone = COALESCE(phone, ?),
        name = CASE WHEN ? IS NOT NULL THEN ? ELSE name END
      WHERE id = ?`).run(preview.slice(0, 200), message.ts, phone || null, name || null, name || null, chatId);

    if (incoming) {
      db.prepare(`
        UPDATE chats SET
          unread = unread + 1,
          status = CASE WHEN status = 'fechada' THEN 'fila' ELSE status END,
          assigned_to = CASE WHEN status = 'fechada' THEN NULL ELSE assigned_to END
        WHERE id = ?`).run(chatId);
    }
    return true;
  });

  if (!tx()) return null;
  const result = { chat: getChat(chatId), message: getMessage(message.id) };
  bus.emit('message', result);
  return result;
}

export function updateChat(chatId, fields) {
  const allowed = ['status', 'assigned_to', 'unread', 'name'];
  const keys = Object.keys(fields).filter((k) => allowed.includes(k));
  if (keys.length === 0) return getChat(chatId);
  db.prepare(`UPDATE chats SET ${keys.map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`)
    .run({ ...fields, id: chatId });
  const chat = getChat(chatId);
  bus.emit('chat', chat);
  return chat;
}

/** Mensagem interna (não vai para o cliente), ex.: "Fulano assumiu a conversa". */
export function systemNote(chatId, text) {
  const id = `sys-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  db.prepare(`INSERT INTO messages (id, chat_id, from_me, type, body, ts) VALUES (?, ?, 1, 'system', ?, ?)`)
    .run(id, chatId, text, Math.floor(Date.now() / 1000));
  bus.emit('message', { chat: getChat(chatId), message: getMessage(id) });
}
