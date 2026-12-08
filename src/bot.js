import { db, getSetting } from './db.js';
import { bus, getChat, recordMessage, updateChat, systemNote } from './chats.js';
import * as wa from './whatsapp.js';
import { handleOptOut } from './broadcast.js';
import { createLion, lionSettings, LION_AUTHOR } from './lion/agent.js';
import { extractQuoteRequest, aiEnabled } from './ai.js';
import { activeFlow, recordVisits } from './flow/store.js';
import { startFlow, stepFlow } from './flow/engine.js';
import { createManutencao, INTAKE_MANUTENCAO } from './manutencao.js';

// Robô de atendimento: menu de setores, aviso fora do horário e mensagem de encerramento.

export const departments = (onlyActive = true) =>
  db.prepare(`SELECT * FROM departments ${onlyActive ? 'WHERE active = 1' : ''} ORDER BY position, id`).all();

export function menuText() {
  const list = departments().map((d) => `*${d.position}* - ${d.name}`).join('\n');
  return `${getSetting('menu_text') || ''}\n\n${list}`.trim();
}

/** Data e hora local (fuso configurado, padrão Cuiabá). */
export function localNow(date = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: getSetting('timezone') || 'America/Cuiaba', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).map((x) => [x.type, x.value]));
  return { day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), hm: `${p.hour}:${p.minute}`, ymd: `${p.year}-${p.month}-${p.day}` };
}
function hoursCfg() {
  try { return JSON.parse(getSetting('hours')) || {}; } catch { return {}; }
}
const minus = (hm, mins) => { const [h, m] = hm.split(':').map(Number); const t = Math.max(0, h * 60 + m - mins); return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };

/** Está dentro do horário de atendimento? */
export function isOpenNow(date = new Date()) {
  if (getSetting('hours_enabled') !== '1') return true;
  const cfg = hoursCfg();
  const { day, hm } = localNow(date);
  return (cfg.days || []).includes(day) && hm >= (cfg.start || '00:00') && hm < (cfg.end || '23:59');
}

/** Está no horário de almoço? (só em dia/horário de atendimento) */
export function isLunchNow(date = new Date()) {
  if (getSetting('lunch_enabled') !== '1' || !isOpenNow(date)) return false;
  const { hm } = localNow(date);
  return hm >= (getSetting('lunch_start') || '12:00') && hm < (getSetting('lunch_end') || '13:00');
}

/** Manda uma mensagem automática no máximo uma vez por dia por conversa (coluna = lunch_day | warn_day | ah_day). */
async function oncePerDay(chatId, column, text) {
  const today = localNow().ymd;
  const done = db.prepare(`UPDATE chats SET ${column} = ? WHERE id = ? AND COALESCE(${column}, '') != ?`).run(today, chatId, today).changes;
  if (done) await sendAuto(chatId, text);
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

// 🔧 Agendamento de manutenção: o setor "Agendar manutenção" coleta os dados e gera o protocolo
export const manutencao = createManutencao({
  send: (chatId, text) => sendAuto(chatId, text),
  note: (chatId, text) => systemNote(chatId, text),
  update: (chatId, fields) => updateChat(chatId, fields),
  queue: (chatId, deptId) => queue(chatId, deptId),
  menu: (chatId) => sendAuto(chatId, menuText()),
  forward: (jid, text) => wa.sendText(jid, text),
  // ficha do cliente no CRM (a conversa do WhatsApp ou do site vira cliente, como já acontece no atendimento).
  // Importado só na hora de usar: o módulo de clientes registra migrações e não pode carregar antes do módulo comercial.
  cliente: async (chatId) => {
    try {
      const { customerForChat } = await import('./crm/customers.js');
      return customerForChat(1, { type: 'system' }, getChat(chatId))?.id ?? null;
    } catch (err) { console.error('Manutenção: ficha do cliente não ligada:', err.message); return null; }
  },
});

// 🦁 Lion: cotação automática no setor escolhido em Comercial › Configurações (desligado por padrão)
export const lion = createLion({
  send: async (chatId, text) => {
    const sent = await wa.sendText(chatId, text);
    recordMessage({ chatId, incoming: false, message: { id: sent.key.id, from_me: 1, type: 'text', body: text, author: LION_AUTHOR, ts: Math.floor(Date.now() / 1000) } });
  },
  extract: extractQuoteRequest,
  note: (chatId, text) => systemNote(chatId, text),
  aiOn: aiEnabled,
  hold: (chatId, deptId) => {
    attempts.delete(chatId);
    db.prepare('UPDATE chats SET waiting_since = NULL, wait_alerted = 0, sup_alerted = 0 WHERE id = ?').run(chatId);
    updateChat(chatId, { bot_state: 'lion', department_id: deptId, status: 'fila', assigned_to: null });
  },
  release: (chatId) => {
    const c = getChat(chatId);
    if (c && c.bot_state === 'lion' && !c.assigned_to && c.status !== 'fechada') queue(chatId, c.department_id);
  },
});

// ---------------- LION FLOW (fluxo publicado no editor) ----------------
const flowCtx = () => ({ isOpen: getSetting('hours_enabled') !== '1' || isOpenNow(), isLunch: isLunchNow() });
function saveFlowAnswer(chatId, { field, value }) {
  if (field === 'name') updateChat(chatId, { name: value });
  else if (field === 'notes') db.prepare("UPDATE chats SET notes = TRIM(COALESCE(notes, '') || char(10) || ?) WHERE id = ?").run(value, chatId);
  else if (['email', 'doc', 'company'].includes(field)) db.prepare(`UPDATE chats SET ${field} = ? WHERE id = ?`).run(field === 'doc' ? value.replace(/\D/g, '') : value, chatId);
}
async function applyFlow(chat, af, out) {
  recordVisits(af.versionId, out.visits);
  if (out.save) saveFlowAnswer(chat.id, out.save);
  for (const r of out.replies) await sendAuto(chat.id, r);
  if (out.choices.length) systemNote(chat.id, `Robô: ${out.choices.join(' › ')}`);
  if (out.state) {
    db.prepare('UPDATE chats SET flow_state = ? WHERE id = ?').run(JSON.stringify({ ...out.state, v: af.versionId }), chat.id);
    return;
  }
  db.prepare('UPDATE chats SET flow_state = NULL WHERE id = ?').run(chat.id);
  const a = out.action || { type: 'queue', department_id: null };
  const dept = a.department_id ? departments(false).find((d) => d.id === a.department_id) : null;
  if (a.type === 'lion' && await lion.start(chat, dept?.id ?? null)) return;
  if (dept?.intake === INTAKE_MANUTENCAO) { // caminho do fluxo que leva ao setor de manutenção: mesmas perguntas do menu
    systemNote(chat.id, `Robô encaminhou para o setor ${dept.name}`);
    await manutencao.start(chat, dept);
    return;
  }
  queue(chat.id, dept?.id ?? null);
  systemNote(chat.id, dept ? `Robô encaminhou para o setor ${dept.name}` : 'Robô encaminhou para a fila geral');
  if (dept && (a.type === 'lion' || !a.has_text)) await sendAuto(chat.id, (getSetting('msg_dept_chosen') || '').replaceAll('{setor}', dept.name));
}

bus.on('incoming', async ({ chat, message, opened, ratingReply }) => {
  if (chat.id.endsWith('@g.us')) return;
  try {
    if (!ratingReply && await handleOptOut(chat, message, opened)) return; // respondeu SAIR a um disparo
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
    if (!opened && await lion.handle(chat, message)) return; // conversa com o Lion
    if (!opened && await manutencao.handle(chat, message)) return; // agendamento de manutenção em andamento
    const closedNow = getSetting('hours_enabled') === '1' && !isOpenNow();
    const lunch = isLunchNow();
    if (opened) {
      if (closedNow) await oncePerDay(chat.id, 'ah_day', getSetting('msg_after_hours'));
      else if (lunch) await oncePerDay(chat.id, 'lunch_day', getSetting('msg_lunch'));
      if (chat.bot_state === 'awaiting') {
        const af = activeFlow();
        if (af) await applyFlow(chat, af, startFlow(af.flow, flowCtx()));
        else await sendAuto(chat.id, menuText());
      }
      else if (!closedNow && !lunch && getSetting('welcome_enabled') === '1') await sendAuto(chat.id, getSetting('msg_welcome'));
      return;
    }
    // Conversa já aberta: fora do horário ou no almoço, avisa uma vez (sem repetir a cada mensagem)
    if (chat.bot_state !== 'awaiting') {
      if (closedNow) await oncePerDay(chat.id, 'ah_day', getSetting('msg_after_hours'));
      else if (lunch) await oncePerDay(chat.id, 'lunch_day', getSetting('msg_lunch'));
      return;
    }

    // Fluxo publicado no LION FLOW: o motor decide o próximo passo
    const af = activeFlow();
    const fstate = af && chat.flow_state ? (() => { try { return JSON.parse(chat.flow_state); } catch { return null; } })() : null;
    if (af && fstate && fstate.v === af.versionId) {
      await applyFlow(chat, af, stepFlow(af.flow, fstate, message.type === 'text' ? message.body : '', flowCtx()));
      return;
    }
    if (af) {
      // fluxo publicado (ou trocado de versão) enquanto o cliente estava no menu: recomeça pela versão no ar,
      // para que o robô siga sempre exatamente o fluxo publicado
      await applyFlow(chat, af, startFlow(af.flow, flowCtx()));
      return;
    }
    const choice = /^\s*\*?(\d{1,2})\b/.exec(message.body || '');
    const dept = choice && departments().find((d) => d.position === Number(choice[1]));
    if (dept) {
      if (dept.intake === INTAKE_MANUTENCAO) { // setor de agendamento: o robô coleta os dados da manutenção
        attempts.delete(chat.id);
        systemNote(chat.id, `Cliente escolheu o setor ${dept.name}`);
        await manutencao.start(chat, dept);
        return;
      }
      if (dept.id === lionSettings().department_id && await lion.start(chat, dept.id)) {
        systemNote(chat.id, `Cliente escolheu o setor ${dept.name}`);
        return;
      }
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
  lion.end(chatId);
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
  lion.end(chatId);
  db.prepare('UPDATE chats SET flow_state = NULL WHERE id = ? AND flow_state IS NOT NULL').run(chatId);
  const chat = getChat(chatId);
  if (chat?.bot_state) updateChat(chatId, { bot_state: null });
}

// ---------------- fim do expediente ----------------
// Alguns minutos antes do fim: avisa quem está sendo atendido. No horário de fim: encerra as conversas abertas.
const openChats = () => db.prepare(`SELECT id FROM chats WHERE status != 'fechada' AND id NOT LIKE '%@g.us'`).all().map((c) => c.id);
export async function endOfDayTick() {
  if (getSetting('hours_enabled') !== '1') return;
  const cfg = hoursCfg();
  const { day, hm, ymd } = localNow();
  if (!(cfg.days || []).includes(day)) return;
  const end = cfg.end || '18:00';
  const warnMin = Number(getSetting('closing_warn_minutes') || 0);
  if (getSetting('closing_warn_enabled') === '1' && warnMin > 0 && hm >= minus(end, warnMin) && hm < end) {
    const since = Math.floor(Date.now() / 1000) - 10 * 3600; // só quem falou hoje
    for (const id of openChats()) {
      const c = db.prepare('SELECT last_at, bot_state FROM chats WHERE id = ?').get(id);
      if (c.last_at >= since && c.bot_state !== 'rating') await oncePerDay(id, 'warn_day', getSetting('msg_closing_warn'));
    }
  }
  if (getSetting('auto_close_enabled') === '1' && hm >= end && getSetting('auto_closed_day') !== ymd) {
    db.prepare("INSERT INTO settings (key, value) VALUES ('auto_closed_day', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(ymd);
    const now = Math.floor(Date.now() / 1000);
    for (const id of openChats()) {
      attempts.delete(id);
      updateChat(id, { status: 'fechada', unread: 0, bot_state: null });
      db.prepare('UPDATE chats SET waiting_since = NULL, wait_alerted = 0 WHERE id = ?').run(id);
      db.prepare('UPDATE tickets SET closed_at = ? WHERE chat_id = ? AND closed_at IS NULL').run(now, id);
      systemNote(id, 'Conversa encerrada automaticamente no fim do expediente');
    }
  }
}
setInterval(() => endOfDayTick().catch((err) => console.error('Erro no fim do expediente:', err)), 30 * 1000).unref();
