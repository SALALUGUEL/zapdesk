import { db, getSetting } from './db.js';
import { recordMessage, systemNote, ensureTicket } from './chats.js';
import * as wa from './wa/index.js';

// Envia as mensagens agendadas na hora marcada (confere a cada 30 segundos)
let busy = false;

async function tick() {
  if (busy || wa.getState().status !== 'conectado') return; // sem WhatsApp, tenta de novo depois
  busy = true;
  try {
    const due = db.prepare(`SELECT s.*, u.name AS user_name FROM scheduled_messages s LEFT JOIN users u ON u.id = s.user_id
      WHERE s.status = 'pendente' AND s.send_at <= ? ORDER BY s.send_at LIMIT 20`).all(Math.floor(Date.now() / 1000));
    for (const s of due) {
      // Marca antes de enviar para nunca mandar duas vezes
      if (db.prepare("UPDATE scheduled_messages SET status = 'enviando' WHERE id = ? AND status = 'pendente'").run(s.id).changes === 0) continue;
      try {
        const signed = getSetting('sign_messages') === '1' && s.user_name ? `*${s.user_name}:*\n${s.body}` : s.body;
        const sent = await wa.sendText(s.chat_id, signed);
        ensureTicket(s.chat_id);
        recordMessage({
          chatId: s.chat_id,
          incoming: false,
          message: { id: sent.key.id, from_me: 1, user_id: s.user_id, type: 'text', body: s.body, author: 'Agendada', ts: Math.floor(Date.now() / 1000) },
        });
        db.prepare("UPDATE scheduled_messages SET status = 'enviada' WHERE id = ?").run(s.id);
      } catch (err) {
        db.prepare("UPDATE scheduled_messages SET status = 'falhou', error = ? WHERE id = ?").run(String(err.message).slice(0, 200), s.id);
        systemNote(s.chat_id, `Falha ao enviar mensagem agendada: ${err.message}`);
      }
    }
  } finally {
    busy = false;
  }
}

setInterval(() => tick().catch((err) => console.error('Agendamentos:', err)), 30 * 1000).unref();
