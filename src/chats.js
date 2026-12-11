import { EventEmitter } from 'node:events';
import { db, getSetting } from './db.js';

// Avisa o servidor (Socket.io) sobre mudanças em conversas e mensagens
export const bus = new EventEmitter();

const PREVIEW = {
  contact: '👤 Contato',
  image: '📷 Imagem',
  audio: '🎤 Áudio',
  video: '🎬 Vídeo',
  gif: '🎞️ GIF',
  document: '📄 Documento',
  sticker: '🏷️ Figurinha',
  other: 'Mensagem',
};

/** Junta as etiquetas da conversa ([{id, name, color}]). */
// Grupos do WhatsApp: atendentes que acompanham o grupo dentro do ZapDesk (vários ao mesmo tempo)
db.exec(`CREATE TABLE IF NOT EXISTS chat_members (
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (chat_id, user_id)
)`);
export const chatMembers = (chatId) => db.prepare('SELECT m.user_id FROM chat_members m JOIN users u ON u.id = m.user_id AND u.active = 1 WHERE m.chat_id = ?').all(chatId).map((r) => r.user_id);
export function setChatMembers(chatId, ids) {
  db.transaction(() => {
    db.prepare('DELETE FROM chat_members WHERE chat_id = ?').run(chatId);
    const ins = db.prepare('INSERT OR IGNORE INTO chat_members (chat_id, user_id) VALUES (?, ?)');
    for (const id of ids) ins.run(chatId, id);
  })();
}

export function withTags(chat) {
  if (!chat) return chat;
  chat.tags = db.prepare('SELECT t.id, t.name, t.color FROM chat_tags ct JOIN tags t ON t.id = ct.tag_id WHERE ct.chat_id = ? ORDER BY t.name').all(chat.id);
  if (chat.id.endsWith('@g.us')) chat.members = chatMembers(chat.id);
  return chat;
}

export function getChat(id) {
  return withTags(db.prepare(`
    SELECT c.*, u.name AS assigned_name, d.name AS department_name
    FROM chats c LEFT JOIN users u ON u.id = c.assigned_to
    LEFT JOIN departments d ON d.id = c.department_id
    WHERE c.id = ?`).get(id));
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
/**
 * Grava uma mensagem antiga (histórico que o WhatsApp manda ao conectar o aparelho).
 * Não dispara robô, notificações nem contagem de espera. Conversas novas entram como "fechadas".
 */
export function importHistoryMessage({ chatId, phone, name, message }) {
  db.prepare(`INSERT OR IGNORE INTO chats (id, phone, name, status, last_at, unread) VALUES (?, ?, ?, 'fechada', ?, 0)`)
    .run(chatId, phone || null, name || null, message.ts);
  const res = db.prepare(`
    INSERT OR IGNORE INTO messages (id, chat_id, from_me, user_id, type, body, media_file, media_name, author, quoted_id, quoted_body, contacts, ts)
    VALUES (@id, @chat_id, @from_me, NULL, @type, @body, @media_file, @media_name, @author, @quoted_id, @quoted_body, @contacts, @ts)`).run({
    chat_id: chatId, body: null, media_file: null, media_name: null, author: null, quoted_id: null, quoted_body: null, contacts: null, ...message,
  });
  if (res.changes === 0) return false;
  const preview = (message.body || PREVIEW[message.type] || '').slice(0, 200);
  db.prepare(`UPDATE chats SET
      last_message = CASE WHEN ? >= COALESCE(last_at, 0) THEN ? ELSE last_message END,
      last_at = MAX(COALESCE(last_at, 0), ?),
      phone = COALESCE(phone, ?),
      name = COALESCE(name, ?)
    WHERE id = ?`).run(message.ts, preview, message.ts, phone || null, name || null, chatId);
  return true;
}

/**
 * Grupos em que a conta do ZapDesk está (a lista que o próprio WhatsApp manda, sem esperar mensagem).
 * Entram como conversa fechada, para aparecerem no painel e na lista de grupos dos setores.
 * Conversa que já existe mantém status e mensagens; o nome só muda se a equipe não tiver renomeado.
 * Devolve quantos grupos são novos.
 */
export function registrarGrupos(grupos) {
  const ins = db.prepare("INSERT OR IGNORE INTO chats (id, phone, name, status, last_at) VALUES (?, NULL, ?, 'fechada', 0)");
  const ren = db.prepare('UPDATE chats SET name = ? WHERE id = ? AND name_locked = 0');
  let novos = 0;
  db.transaction(() => {
    for (const [id, g] of Object.entries(grupos || {})) {
      if (!id.endsWith('@g.us')) continue;
      const nome = `👥 ${g?.subject || 'Grupo sem nome'}`;
      if (ins.run(id, nome).changes > 0) novos++;
      ren.run(nome, id);
    }
  })();
  return novos;
}

/** Garante um atendimento aberto para a conversa (conversas antigas não tinham). */
export function ensureTicket(chatId, ts = Math.floor(Date.now() / 1000)) {
  const open = db.prepare('SELECT id FROM tickets WHERE chat_id = ? AND closed_at IS NULL ORDER BY id DESC LIMIT 1').get(chatId);
  if (open) return open.id;
  return db.prepare('INSERT INTO tickets (chat_id, opened_at) VALUES (?, ?)').run(chatId, ts).lastInsertRowid;
}

export function recordMessage({ chatId, phone, name, incoming, message }) {
  let opened = false; // conversa nova ou reaberta pelo cliente (dispara o robô)
  let ratingReply = false;
  const tx = db.transaction(() => {
    const created = db.prepare(`INSERT OR IGNORE INTO chats (id, phone, name, status, last_at) VALUES (?, ?, ?, 'fila', ?)`)
      .run(chatId, phone || null, name || null, message.ts).changes > 0;
    const before = db.prepare('SELECT status, bot_state FROM chats WHERE id = ?').get(chatId);

    const res = db.prepare(`
      INSERT OR IGNORE INTO messages (id, chat_id, from_me, user_id, type, body, media_file, media_name, author, quoted_id, quoted_body, contacts, ts)
      VALUES (@id, @chat_id, @from_me, @user_id, @type, @body, @media_file, @media_name, @author, @quoted_id, @quoted_body, @contacts, @ts)`).run({
      chat_id: chatId,
      user_id: null,
      contacts: null,
      body: null,
      media_file: null,
      media_name: null,
      author: null,
      quoted_id: null,
      quoted_body: null,
      ...message,
    });
    if (res.changes === 0) return false; // mensagem repetida

    const preview = message.body || PREVIEW[message.type] || '';
    db.prepare(`
      UPDATE chats SET
        last_message = ?,
        last_at = MAX(COALESCE(last_at, 0), ?),
        phone = COALESCE(phone, ?),
        name = CASE WHEN ? IS NOT NULL AND name_locked = 0 THEN ? ELSE name END
      WHERE id = ?`).run(preview.slice(0, 200), message.ts, phone || null, name || null, name || null, chatId);

    // Resposta da pesquisa de satisfação (nota 1 a 5) não reabre a conversa
    if (incoming && before.status === 'fechada' && before.bot_state === 'rating' && /^\s*[1-5]\s*$/.test(message.body || '')) {
      ratingReply = true;
      return true;
    }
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
        db.prepare('UPDATE tickets SET closed_at = ? WHERE chat_id = ? AND closed_at IS NULL').run(message.ts, chatId);
        db.prepare('INSERT INTO tickets (chat_id, opened_at) VALUES (?, ?)').run(chatId, message.ts);
      } else if (before.bot_state === 'rating') {
        db.prepare('UPDATE chats SET bot_state = NULL WHERE id = ?').run(chatId);
      }
      // Cliente esperando resposta desde...
      db.prepare('UPDATE chats SET wait_alerted = CASE WHEN waiting_since IS NULL THEN 0 ELSE wait_alerted END, sup_alerted = CASE WHEN waiting_since IS NULL THEN 0 ELSE sup_alerted END, waiting_since = COALESCE(waiting_since, ?) WHERE id = ?')
        .run(message.ts, chatId);
    } else if (message.from_me && (message.user_id || !message.author)) {
      // Atendente respondeu (pelo painel ou pelo celular): para de contar a espera
      db.prepare('UPDATE chats SET waiting_since = NULL, wait_alerted = 0, sup_alerted = 0 WHERE id = ?').run(chatId);
      if (message.user_id) {
        ensureTicket(chatId, message.ts);
        db.prepare('UPDATE tickets SET first_response_at = ?, first_response_user = ? WHERE chat_id = ? AND closed_at IS NULL AND first_response_at IS NULL')
          .run(message.ts, message.user_id, chatId);
      }
    }
    return true;
  });

  if (!tx()) return null;
  const result = { chat: getChat(chatId), message: getMessage(message.id) };
  bus.emit('message', result);
  if (incoming) bus.emit('incoming', { ...result, opened, ratingReply });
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
