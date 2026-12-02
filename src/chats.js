import { EventEmitter } from 'node:events';
import { db, getSetting } from './db.js';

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
    SELECT c.*, u.name AS assigned_name, d.name AS department_name
    FROM chats c LEFT JOIN users u ON u.id = c.assigned_to
    LEFT JOIN departments d ON d.id = c.department_id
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
  let opened = false; // conversa nova ou reaberta pelo cliente (dispara o robô)
  const tx = db.transaction(() => {
    const created = db.prepare(`INSERT OR IGNORE INTO chats (id, phone, name, status, last_at) VALUES (?, ?, ?, 'fila', ?)`)
      .run(chatId, phone || null, name || null, message.ts).changes > 0;
    const before = db.prepare('SELECT status FROM chats WHERE id = ?').get(chatId);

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
      const recent = message.ts > Date.now() / 1000 - 600; // ignora histórico antigo sincronizado
      opened = recent && (created || before.status === 'fechada');
      if (opened) {
        // Volta ao início: cliente escolhe o setor de novo (se o menu estiver ligado)
        const menu = getSetting('menu_enabled') === '1' && !chatId.endsWith('@g.us');
        db.prepare('UPDATE chats SET department_id = NULL, bot_state = ? WHERE id = ?').run(menu ? 'awaiting' : null, chatId);
      }
    }
    return true;
  });

  if (!tx()) return null;
  const result = { chat: getChat(chatId), message: getMessage(message.id) };
  bus.emit('message', result);
  if (incoming) bus.emit('incoming', { ...result, opened });
  return result;
}

export function updateChat(chatId, fields) {
  const allowed = ['status', 'assigned_to', 'unread', 'name', 'department_id', 'bot_state'];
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
