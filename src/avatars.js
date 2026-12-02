import { db } from './db.js';
import { bus, getChat } from './chats.js';
import * as wa from './whatsapp.js';

// Fotos de perfil dos contatos: busca aos poucos e atualiza a cada 7 dias
const WEEK = 7 * 24 * 3600;
const busy = new Set();

export async function refreshAvatar(chatId, { force = false } = {}) {
  if (!chatId || chatId.endsWith('@g.us') || chatId.endsWith('@lid') || busy.has(chatId)) return;
  const c = db.prepare('SELECT avatar_at FROM chats WHERE id = ?').get(chatId);
  if (!c || (!force && c.avatar_at && c.avatar_at > Date.now() / 1000 - WEEK)) return;
  busy.add(chatId);
  try {
    const r = await wa.fetchAvatar(chatId);
    if (r !== undefined) bus.emit('chat', getChat(chatId));
  } catch (err) {
    console.error('Foto de perfil:', err.message);
    db.prepare('UPDATE chats SET avatar_at = ? WHERE id = ?').run(Math.floor(Date.now() / 1000) - WEEK + 3600, chatId); // tenta de novo em 1h
  } finally {
    busy.delete(chatId);
  }
}

// Cliente mandou mensagem: confere a foto
bus.on('incoming', ({ chat }) => { refreshAvatar(chat.id).catch(() => {}); });

// Aos poucos, busca as fotos das conversas que ainda não têm (as mais recentes primeiro)
setInterval(async () => {
  if (wa.getState().status !== 'conectado') return;
  const rows = db.prepare(`SELECT id FROM chats WHERE id NOT LIKE '%@g.us' AND id NOT LIKE '%@lid'
    AND (avatar_at IS NULL OR avatar_at < ?) ORDER BY last_at DESC LIMIT 5`).all(Math.floor(Date.now() / 1000) - WEEK);
  for (const r of rows) { await refreshAvatar(r.id); await new Promise((ok) => setTimeout(ok, 1500)); }
}, 60 * 1000).unref();
