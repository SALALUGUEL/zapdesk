import { db, getSetting } from './db.js';
import { bus, getChat, recordMessage, updateChat, systemNote } from './chats.js';
import * as wa from './whatsapp.js';

// Robô de atendimento: menu de setores, aviso fora do horário e mensagem de encerramento.

export const departments = (onlyActive = true) =>
  db.prepare(`SELECT * FROM departments ${onlyActive ? 'WHERE active = 1' : ''} ORDER BY position, id`).all();

export function menuText() {
  const list = departments().map((d) => `*${d.position}* - ${d.name}`).join('\n');
  return `${getSetting('menu_text') || ''}\n\n${list}`.trim();
}

/** Está dentro do horário de atendimento? (fuso configurado, padrão Cuiabá) */
export function isOpenNow(date = new Date()) {
  if (getSetting('hours_enabled') !== '1') return true;
  let cfg;
  try { cfg = JSON.parse(getSetting('hours')); } catch { return true; }
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: getSetting('timezone') || 'America/Cuiaba', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).map((p) => [p.type, p.value]));
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
  const now = `${parts.hour}:${parts.minute}`;
  return (cfg.days || []).includes(day) && now >= (cfg.start || '00:00') && now < (cfg.end || '23:59');
}

/** Envia uma mensagem automática e grava na conversa como "Automático". */
export async function sendAuto(chatId, text) {
  if (!text?.trim()) return;
  try {
    const sent = await wa.sendText(chatId, text);
    recordMessage({
      chatId,
      incoming: false,
      message: { id: sent.key.id, from_me: 1, type: 'text', body: text, author: 'Automático', ts: Math.floor(Date.now() / 1000) },
    });
  } catch (err) {
    console.error('Falha ao enviar mensagem automática:', err.message);
  }
}

const attempts = new Map(); // tentativas inválidas no menu, por conversa

function queue(chatId, departmentId) {
  attempts.delete(chatId);
  // A espera conta a partir da escolha do setor (o tempo no menu não é culpa da equipe)
  db.prepare('UPDATE chats SET waiting_since = ?, wait_alerted = 0, sup_alerted = 0 WHERE id = ?').run(Math.floor(Date.now() / 1000), chatId);
  const chat = updateChat(chatId, { bot_state: null, department_id: departmentId, status: 'fila', assigned_to: null });
  bus.emit('queued', { chat }); // avisa os atendentes do setor
  return chat;
}

bus.on('incoming', async ({ chat, message, opened, ratingReply }) => {
  if (chat.id.endsWith('@g.us')) return;
  try {
    if (ratingReply) {
      // Nota da pesquisa de satisfação: grava no último atendimento finalizado
      const rating = Number(message.body.trim());
      const t = db.prepare('SELECT id FROM tickets WHERE chat_id = ? AND closed_at IS NOT NULL ORDER BY closed_at DESC LIMIT 1').get(chat.id);
      if (t) db.prepare('UPDATE tickets SET rating = ?, rated_at = ? WHERE id = ?').run(rating, Math.floor(Date.now() / 1000), t.id);
      if (t) bus.emit('rated', { ticketId: t.id, rating, chatId: chat.id });
      updateChat(chat.id, { bot_state: null });
      systemNote(chat.id, `Cliente avaliou o atendimento com nota ${rating}`);
      await sendAuto(chat.id, getSetting('msg_rating_thanks'));
      return;
    }
    if (opened) {
      if (!isOpenNow()) await sendAuto(chat.id, getSetting('msg_after_hours'));
      if (chat.bot_state === 'awaiting') await sendAuto(chat.id, menuText());
      return;
    }
    if (chat.bot_state !== 'awaiting') return;

    const choice = /^\s*\*?(\d{1,2})\b/.exec(message.body || '');
    const dept = choice && departments().find((d) => d.position === Number(choice[1]));
    if (dept) {
      queue(chat.id, dept.id);
      systemNote(chat.id, `Cliente escolheu o setor ${dept.name}`);
      await sendAuto(chat.id, (getSetting('msg_dept_chosen') || '').replaceAll('{setor}', dept.name));
      return;
    }
    const n = (attempts.get(chat.id) || 0) + 1;
    attempts.set(chat.id, n);
    if (n >= 3) {
      queue(chat.id, null);
      systemNote(chat.id, 'Cliente não escolheu um setor; conversa enviada para a fila geral');
      await sendAuto(chat.id, 'Tudo bem! Vou te encaminhar para um de nossos atendentes. Aguarde um momento, por favor.');
    } else {
      await sendAuto(chat.id, `Não entendi. Por favor, responda só com o número do setor.\n\n${menuText()}`);
    }
  } catch (err) {
    console.error('Erro no robô:', err);
  }
});

/** Mensagem de encerramento ao finalizar (se ligada). */
export async function onClose(chatId) {
  attempts.delete(chatId);
  if (chatId.endsWith('@g.us')) return;
  if (getSetting('closing_enabled') === '1') await sendAuto(chatId, getSetting('msg_closing'));
  if (getSetting('rating_enabled') === '1') {
    await sendAuto(chatId, getSetting('msg_rating'));
    updateChat(chatId, { bot_state: 'rating' }); // a próxima resposta (1 a 5) vira a nota
  }
}

/** Atendente respondeu: o robô para de esperar a escolha do setor. */
export function humanTookOver(chatId) {
  attempts.delete(chatId);
  const chat = getChat(chatId);
  if (chat?.bot_state) updateChat(chatId, { bot_state: null });
}
