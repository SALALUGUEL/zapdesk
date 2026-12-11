import { db, getSetting, setSetting } from './db.js';
import { bus } from './chats.js';
import * as wa from './wa/index.js';
import * as ai from './ai.js';
import { isOpenNow } from './bot.js';

// Fiscalização: nota da IA em cada atendimento finalizado e alertas no WhatsApp do supervisor
// (nota baixa da IA, nota baixa do cliente, cliente esperando demais e resumo diário).

const on = (k) => getSetting(k) === '1';
const num = (k, def) => { const v = Number(getSetting(k)); return Number.isFinite(v) ? v : def; };
const tz = () => getSetting('timezone') || 'America/Cuiaba';
const hhmm = (ts) => new Date(ts * 1000).toLocaleTimeString('pt-BR', { timeZone: tz(), hour: '2-digit', minute: '2-digit' });
const dateBr = (ts) => new Date(ts * 1000).toLocaleString('pt-BR', { timeZone: tz(), day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const mins = (s) => (s == null ? '—' : s < 60 ? `${s}s` : `${Math.round(s / 60)} min`);
const PREVIEW = { image: '[foto]', audio: '[áudio]', video: '[vídeo]', gif: '[gif]', document: '[documento]', sticker: '[figurinha]', other: '[mensagem]' };

/** Número do supervisor como ID do WhatsApp (confere o 9º dígito uma vez e guarda). */
async function supervisorJid() {
  let digits = String(getSetting('sup_phone') || '').replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  const cached = getSetting('sup_jid');
  if (cached && cached.startsWith(digits.slice(0, 4)) && getSetting('sup_jid_for') === digits) return cached;
  const jid = await wa.checkNumber(digits);
  if (!jid) throw new Error('O número do supervisor não tem WhatsApp');
  setSetting('sup_jid', jid);
  setSetting('sup_jid_for', digits);
  return jid;
}

/** Envia ao supervisor. Não aparece no painel (não é conversa de cliente). */
export async function notifySupervisor(text, { force = false } = {}) {
  if (!force && !on('sup_enabled')) return false;
  if (wa.getState().status !== 'conectado') throw new Error('WhatsApp não está conectado');
  const jid = await supervisorJid();
  if (!jid) throw new Error('Cadastre o número do supervisor');
  await wa.sendText(jid, text);
  return true;
}

/** Histórico recente da conversa em texto, para o alerta. */
function history(chatId, { since = 0, limit = 15 } = {}) {
  const rows = db.prepare(`SELECT * FROM (
      SELECT m.*, u.name AS user_name FROM messages m LEFT JOIN users u ON u.id = m.user_id
      WHERE m.chat_id = ? AND m.ts >= ? AND m.type != 'system' ORDER BY m.ts DESC LIMIT ?
    ) ORDER BY ts ASC`).all(chatId, since, limit);
  return rows.map((m) => {
    const who = m.type === 'note' ? `📝 ${m.user_name || 'Equipe'} (nota interna)` : m.from_me ? (m.user_id ? `👤 ${m.user_name}` : '🤖 Robô') : '🙋 Cliente';
    const body = [m.type !== 'text' && m.type !== 'note' ? PREVIEW[m.type] : '', (m.body || '').slice(0, 300)].filter(Boolean).join(' ');
    return `${hhmm(m.ts)} ${who}: ${body}`;
  }).join('\n');
}

function ticketInfo(ticketId) {
  return db.prepare(`SELECT t.*, u.name AS agent, d.name AS department, c.name AS client_name, c.phone
    FROM tickets t LEFT JOIN users u ON u.id = t.assigned_to LEFT JOIN departments d ON d.id = t.department_id
    LEFT JOIN chats c ON c.id = t.chat_id WHERE t.id = ?`).get(ticketId);
}
const clientLabel = (x) => `${x.client_name || 'Cliente'}${x.phone ? ` (+${x.phone})` : ''}`;

function feedbackText(fb) {
  if (!fb) return '';
  const list = (title, items) => (items?.length ? `\n*${title}:*\n${items.map((i) => `• ${i}`).join('\n')}` : '');
  return `\n*Resumo:* ${fb.resumo}${list('A melhorar', fb.pontos_a_melhorar)}${list('Pontos positivos', fb.pontos_positivos)}`;
}

// ---------- nota da IA ao finalizar ----------
export async function evaluate(ticketId, { alert = true } = {}) {
  if (!ai.aiEnabled()) {
    db.prepare("UPDATE tickets SET ai_status = 'sem_chave' WHERE id = ?").run(ticketId);
    return null;
  }
  db.prepare("UPDATE tickets SET ai_status = 'avaliando' WHERE id = ?").run(ticketId);
  try {
    const fb = await ai.evaluateTicket(ticketId);
    if (!fb) {
      db.prepare("UPDATE tickets SET ai_status = 'sem_conversa' WHERE id = ?").run(ticketId);
      return null;
    }
    db.prepare("UPDATE tickets SET ai_score = ?, ai_feedback = ?, ai_status = 'ok' WHERE id = ?").run(fb.nota, JSON.stringify(fb), ticketId);
    const t = ticketInfo(ticketId);
    if (alert && (fb.nota < num('sup_ai_min', 6) || fb.gravidade === 'grave')) {
      await notifySupervisor(
        `⚠️ *Atendimento com nota baixa: ${fb.nota}/10*${fb.gravidade === 'grave' ? ' (grave)' : ''}\n`
        + `*Atendente:* ${t.agent || '—'}\n*Cliente:* ${clientLabel(t)}\n*Setor:* ${t.department || '—'}\n`
        + `*1ª resposta:* ${mins(t.first_response_at ? t.first_response_at - t.opened_at : null)} · *Finalizado:* ${dateBr(t.closed_at)}`
        + `${feedbackText(fb)}\n\n*Últimas mensagens:*\n${history(t.chat_id, { since: t.opened_at })}`,
      ).catch((err) => console.error('Fiscalização (alerta IA):', err.message));
    }
    return fb;
  } catch (err) {
    db.prepare("UPDATE tickets SET ai_status = ? WHERE id = ?").run(`erro: ${String(err.message).slice(0, 120)}`, ticketId);
    console.error('Fiscalização (avaliação):', err.message);
    return null;
  }
}

bus.on('ticket-closed', ({ ticketId }) => {
  if (!on('sup_ai_eval')) return;
  // Pequena espera: deixa a mensagem de encerramento entrar antes de avaliar
  setTimeout(() => evaluate(ticketId).catch(() => {}), 5000);
});

// ---------- nota baixa do cliente ----------
bus.on('rated', ({ ticketId, rating }) => {
  if (rating > num('sup_rating_max', 2)) return;
  const t = ticketInfo(ticketId);
  let fb = null;
  try { fb = JSON.parse(t.ai_feedback || 'null'); } catch { /* sem avaliação */ }
  notifySupervisor(
    `😞 *Cliente deu nota ${rating} de 5*\n*Atendente:* ${t.agent || '—'}\n*Cliente:* ${clientLabel(t)}\n*Setor:* ${t.department || '—'}`
    + `${t.ai_score != null ? `\n*Nota da IA:* ${t.ai_score}/10` : ''}${feedbackText(fb)}\n\n*Últimas mensagens:*\n${history(t.chat_id, { since: t.opened_at })}`,
  ).catch((err) => console.error('Fiscalização (nota do cliente):', err.message));
});

// ---------- cliente esperando demais ----------
setInterval(() => {
  const limitMin = num('sup_wait_minutes', 20);
  if (!on('sup_enabled') || !limitMin || !isOpenNow() || wa.getState().status !== 'conectado') return;
  const limit = Math.floor(Date.now() / 1000) - limitMin * 60;
  const late = db.prepare(`SELECT c.*, u.name AS agent, d.name AS department FROM chats c
    LEFT JOIN users u ON u.id = c.assigned_to LEFT JOIN departments d ON d.id = c.department_id
    WHERE c.waiting_since IS NOT NULL AND c.waiting_since < ? AND c.sup_alerted = 0 AND c.status != 'fechada' AND c.bot_state IS NULL
      AND c.id NOT LIKE '%@g.us' LIMIT 10`).all(limit);
  for (const c of late) {
    db.prepare('UPDATE chats SET sup_alerted = 1 WHERE id = ?').run(c.id);
    const waited = Math.round((Date.now() / 1000 - c.waiting_since) / 60);
    notifySupervisor(
      `⏱ *Cliente esperando há ${waited} min sem resposta*\n*Cliente:* ${c.name || 'Cliente'}${c.phone ? ` (+${c.phone})` : ''}\n`
      + `*Setor:* ${c.department || '—'}\n*Responsável:* ${c.status === 'atendimento' && c.agent ? c.agent : 'ninguém assumiu (na fila)'}\n\n`
      + `*Últimas mensagens:*\n${history(c.id, { limit: 8 })}`,
    ).catch((err) => console.error('Fiscalização (espera):', err.message));
  }
}, 60 * 1000).unref();

// ---------- resumo diário ----------
function localDateHour() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz(), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

export function dailySummary() {
  const since = Math.floor(Date.now() / 1000) - 24 * 3600;
  const tot = db.prepare(`SELECT COUNT(*) AS fin, AVG(rating) AS nota, COUNT(rating) AS av, AVG(ai_score) AS ia,
      AVG(CASE WHEN first_response_at IS NOT NULL THEN first_response_at - opened_at END) AS resp
    FROM tickets WHERE closed_at >= ?`).get(since);
  const opened = db.prepare('SELECT COUNT(*) AS n FROM tickets WHERE opened_at >= ?').get(since).n;
  const byAgent = db.prepare(`SELECT u.name, COUNT(*) AS fin, AVG(t.ai_score) AS ia, AVG(t.rating) AS nota,
      AVG(CASE WHEN t.first_response_at IS NOT NULL THEN t.first_response_at - t.opened_at END) AS resp
    FROM tickets t JOIN users u ON u.id = t.assigned_to WHERE t.closed_at >= ? GROUP BY u.id ORDER BY fin DESC`).all(since);
  const worst = db.prepare(`SELECT t.*, u.name AS agent, c.name AS client_name, c.phone FROM tickets t
    LEFT JOIN users u ON u.id = t.assigned_to LEFT JOIN chats c ON c.id = t.chat_id
    WHERE t.closed_at >= ? AND (t.ai_score < ? OR t.rating <= ?)
    ORDER BY COALESCE(t.ai_score, t.rating * 2) ASC LIMIT 5`).all(since, num('sup_ai_min', 6), num('sup_rating_max', 2));
  const waiting = db.prepare(`SELECT COUNT(*) AS n FROM chats WHERE status != 'fechada' AND bot_state IS NULL AND waiting_since IS NOT NULL`).get().n;
  const r1 = (v) => (v == null ? '—' : Math.round(v * 10) / 10);
  let text = `📊 *Resumo do atendimento (últimas 24h)*\n`
    + `Abertos: ${opened} · Finalizados: ${tot.fin}\n`
    + `1ª resposta média: ${mins(tot.resp == null ? null : Math.round(tot.resp))}\n`
    + `Nota dos clientes: ${r1(tot.nota)} (${tot.av} avaliações) · Nota da IA: ${r1(tot.ia)}/10\n`
    + `Sem resposta agora: ${waiting}`;
  if (byAgent.length) {
    text += `\n\n*Por atendente:*\n${byAgent.map((a) => `• ${a.name}: ${a.fin} finalizados · IA ${r1(a.ia)} · cliente ${r1(a.nota)} · 1ª resp. ${mins(a.resp == null ? null : Math.round(a.resp))}`).join('\n')}`;
  }
  if (worst.length) {
    text += `\n\n*Atendimentos para revisar:*\n${worst.map((w) => `• ${w.agent || '—'} com ${w.client_name || 'cliente'}${w.phone ? ` (+${w.phone})` : ''}: IA ${w.ai_score ?? '—'}/10 · cliente ${w.rating ?? '—'}/5`).join('\n')}`;
  }
  return text;
}

setInterval(() => {
  if (!on('sup_enabled') || !on('sup_daily') || wa.getState().status !== 'conectado') return;
  const { date, hour } = localDateHour();
  if (hour < num('sup_daily_hour', 18) || getSetting('sup_daily_last') === date) return;
  setSetting('sup_daily_last', date);
  notifySupervisor(dailySummary()).catch((err) => console.error('Fiscalização (resumo diário):', err.message));
}, 5 * 60 * 1000).unref();

/** Atendimentos avaliados, para a tela de fiscalização. */
export function recentTickets({ low = false } = {}) {
  const min = num('sup_ai_min', 6);
  const maxRating = num('sup_rating_max', 2);
  return db.prepare(`SELECT t.id, t.chat_id, t.opened_at, t.closed_at, t.rating, t.ai_score, t.ai_feedback, t.ai_status,
      t.first_response_at - t.opened_at AS first_response, u.name AS agent, d.name AS department, c.name AS client_name, c.phone
    FROM tickets t LEFT JOIN users u ON u.id = t.assigned_to LEFT JOIN departments d ON d.id = t.department_id
    LEFT JOIN chats c ON c.id = t.chat_id
    WHERE t.closed_at IS NOT NULL ${low ? 'AND (t.ai_score < @min OR t.rating <= @maxRating)' : ''}
    ORDER BY t.closed_at DESC LIMIT 100`).all({ min, maxRating })
    .map((r) => ({ ...r, ai_feedback: (() => { try { return JSON.parse(r.ai_feedback || 'null'); } catch { return null; } })() }));
}
