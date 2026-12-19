import fs from 'node:fs';
import path from 'node:path';
import { db, getSetting, DATA_DIR } from './db.js';
import { bus, recordMessage, systemNote, updateChat } from './chats.js';
import * as wa from './wa/index.js';

// ---------------------------------------------------------------------------
// Disparos: mensagens em massa (Feliz Natal, Ano Novo, promoções...) para os clientes.
// Envia devagar, com intervalos aleatórios, só no horário permitido e com pausas,
// para o WhatsApp não bloquear o número.
// ---------------------------------------------------------------------------

db.exec(`
CREATE TABLE IF NOT EXISTS broadcasts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  bodies TEXT NOT NULL,                 -- JSON: lista de versões do texto (sorteia uma por cliente)
  media_file TEXT, media_name TEXT, media_mime TEXT,
  audience TEXT NOT NULL,               -- JSON: { type: 'all'|'tags'|'recent', tags: [], days }
  send_at INTEGER NOT NULL,
  min_delay INTEGER NOT NULL DEFAULT 25,
  max_delay INTEGER NOT NULL DEFAULT 60,
  hour_start INTEGER NOT NULL DEFAULT 8,
  hour_end INTEGER NOT NULL DEFAULT 20,
  batch_size INTEGER NOT NULL DEFAULT 40,
  batch_pause INTEGER NOT NULL DEFAULT 10, -- minutos
  daily_limit INTEGER NOT NULL DEFAULT 400,
  optout_footer INTEGER NOT NULL DEFAULT 1,
  repeat_yearly INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'agendado', -- agendado | enviando | pausado | concluido | cancelado
  pause_reason TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  started_at INTEGER, finished_at INTEGER
);
CREATE TABLE IF NOT EXISTS broadcast_recipients (
  broadcast_id INTEGER NOT NULL REFERENCES broadcasts(id) ON DELETE CASCADE,
  chat_id TEXT NOT NULL,
  name TEXT, phone TEXT,
  status TEXT NOT NULL DEFAULT 'pendente', -- pendente | enviando | enviada | falhou | pulada
  error TEXT,
  sent_at INTEGER,
  PRIMARY KEY (broadcast_id, chat_id)
);
CREATE INDEX IF NOT EXISTS idx_brec_status ON broadcast_recipients(broadcast_id, status);
CREATE INDEX IF NOT EXISTS idx_brec_chat ON broadcast_recipients(chat_id, sent_at);
CREATE TABLE IF NOT EXISTS broadcast_optout (
  chat_id TEXT PRIMARY KEY,
  at INTEGER NOT NULL
);
`);

// Acompanhamento da resposta do WhatsApp (entregue / lida / recusada) por mensagem do disparo
const recCols = db.prepare('PRAGMA table_info(broadcast_recipients)').all().map((c) => c.name);
if (!recCols.includes('message_id')) db.exec('ALTER TABLE broadcast_recipients ADD COLUMN message_id TEXT');
if (!recCols.includes('delivered_at')) db.exec('ALTER TABLE broadcast_recipients ADD COLUMN delivered_at INTEGER');
if (!recCols.includes('read_at')) db.exec('ALTER TABLE broadcast_recipients ADD COLUMN read_at INTEGER');
db.exec('CREATE INDEX IF NOT EXISTS idx_brec_msg ON broadcast_recipients(message_id)');

const now = () => Math.floor(Date.now() / 1000);
const MEDIA_DIR = path.join(DATA_DIR, 'media');
export const OPTOUT_FOOTER = '\n\n_Para não receber mais estas mensagens, responda SAIR._';
const OPTOUT_WORDS = /^\s*(sair|parar|pare|stop|cancelar|descadastrar|remover)\s*[.!]*\s*$/i;

const tz = () => getSetting('timezone') || 'America/Cuiaba';
function localParts(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz(), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24 };
}

// ---------- público (quem recebe) ----------
// Segmento do CRM como público (src/crm/segmentos.js): server.js liga o resolvedor. Ele devolve as conversas do
// WhatsApp do segmento (já sem quem respondeu SAIR); as travas abaixo (SAIR, equipe) continuam valendo igual.
let segmentResolver = null;
/** fn(companyId, segmentId, audience) → lista de chat_id (JIDs). Sem resolvedor, segmento = ninguém. audience.require_consent (098, envio de campanha do Marketing) = só quem autorizou marketing. */
export function setSegmentResolver(fn) { segmentResolver = typeof fn === 'function' ? fn : null; }
function audienceSql(aud) {
  const where = [
    "c.id LIKE '%@s.whatsapp.net'",
    'c.phone IS NOT NULL',
    'c.id NOT IN (SELECT chat_id FROM broadcast_optout)',
    // não manda para os números da própria equipe
    "c.phone NOT IN (SELECT phone FROM users WHERE phone IS NOT NULL AND phone != '')",
  ];
  const params = {};
  if (aud?.type === 'tags' && aud.tags?.length) {
    const ids = aud.tags.map(Number).filter(Boolean);
    where.push(`c.id IN (SELECT chat_id FROM chat_tags WHERE tag_id IN (${ids.join(',') || 0}))`);
  }
  if (aud?.type === 'segment') {
    let ids = [];
    try { ids = segmentResolver ? segmentResolver(Number(aud.company_id) || 1, Number(aud.segment_id), aud) : []; } catch { ids = []; }
    params.seg = JSON.stringify(ids);
    where.push('c.id IN (SELECT value FROM json_each(@seg))');
  }
  if (aud?.type === 'recent') {
    params.since = now() - Math.max(1, Number(aud.days) || 365) * 86400;
    where.push('c.last_at >= @since');
  }
  if (aud?.excludeTags?.length) {
    const ids = aud.excludeTags.map(Number).filter(Boolean);
    if (ids.length) where.push(`c.id NOT IN (SELECT chat_id FROM chat_tags WHERE tag_id IN (${ids.join(',')}))`);
  }
  return { sql: `FROM chats c WHERE ${where.join(' AND ')}`, params };
}
export function audienceCount(aud) {
  const { sql, params } = audienceSql(aud);
  return db.prepare(`SELECT COUNT(*) AS n ${sql}`).get(params).n;
}
function freezeRecipients(b) {
  const { sql, params } = audienceSql(JSON.parse(b.audience));
  db.prepare(`INSERT OR IGNORE INTO broadcast_recipients (broadcast_id, chat_id, name, phone)
    SELECT ${Number(b.id)}, c.id, c.name, c.phone ${sql}`).run(params);
}

// ---------- texto ----------
function firstName(name) {
  const n = String(name || '').trim().split(/\s+/)[0] || '';
  return /^[\p{L}'-]{2,}$/u.test(n) ? n.charAt(0).toUpperCase() + n.slice(1).toLowerCase() : '';
}
const titleCase = (s) => String(s || '').trim().toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
export function renderText(template, { name }) {
  const fn = firstName(name);
  return String(template || '')
    .replace(/\{primeiro_nome\}/gi, fn)
    .replace(/\{nome\}/gi, fn ? titleCase(name) : '')
    // sem nome: "Olá, !" vira "Olá!" e "🎄 , que" vira "🎄 que"
    .replace(/,\s*(?=[!.?,])/g, '')
    .replace(/(^|\s),\s*/g, '$1')
    .replace(/ +([,!.?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

async function sendOne(b, r) {
  const bodies = JSON.parse(b.bodies).filter((t) => t.trim());
  let text = renderText(pick(bodies.length ? bodies : ['']), r);
  if (b.optout_footer) text += OPTOUT_FOOTER;
  let sent;
  if (b.media_file && fs.existsSync(path.join(MEDIA_DIR, b.media_file))) {
    sent = await wa.sendMedia(r.chat_id, { file: b.media_file, mime: b.media_mime, name: b.media_name, caption: text });
  } else {
    sent = await wa.sendText(r.chat_id, text);
  }
  const type = !b.media_file ? 'text' : b.media_mime?.startsWith('image/') ? 'image' : b.media_mime?.startsWith('video/') ? 'video' : 'document';
  recordMessage({
    chatId: r.chat_id,
    incoming: false,
    message: { id: sent.key.id, from_me: 1, user_id: null, type, body: text, media_file: b.media_file || null, media_name: b.media_name || null, author: `📣 ${b.name}`, ts: now() },
  });
  return sent.key.id;
}

// ---------- motor de envio ----------
let running = false;
let nextAt = 0;        // próximo envio permitido (ms)
let sinceBatch = 0;    // enviados desde a última pausa
let failStreak = 0;

const sentToday = () => {
  const start = Date.parse(`${localParts().day}T00:00:00${offsetOf()}`) / 1000;
  return db.prepare("SELECT COUNT(*) AS n FROM broadcast_recipients WHERE status = 'enviada' AND sent_at >= ?").get(start).n;
};
function offsetOf() {
  const s = new Intl.DateTimeFormat('en-US', { timeZone: tz(), timeZoneName: 'longOffset' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value || 'GMT-04:00';
  return s.replace('GMT', '') || '+00:00';
}
const randDelay = (b) => {
  const lo = Math.max(10, b.min_delay), hi = Math.max(lo, b.max_delay);
  return (lo + Math.random() * (hi - lo)) * 1000;
};

function setStatus(id, status, extra = {}) {
  const f = { status, ...extra };
  db.prepare(`UPDATE broadcasts SET ${Object.keys(f).map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...f, id });
  bus.emit('broadcast', { id });
}

function finish(b) {
  setStatus(b.id, 'concluido', { finished_at: now(), pause_reason: null });
  if (b.repeat_yearly) {
    // Cria o mesmo disparo para o ano que vem
    const d = new Date(b.send_at * 1000); d.setFullYear(d.getFullYear() + 1);
    db.prepare(`INSERT INTO broadcasts (name, bodies, media_file, media_name, media_mime, audience, send_at, min_delay, max_delay, hour_start, hour_end,
        batch_size, batch_pause, daily_limit, optout_footer, repeat_yearly, created_by, created_at)
      SELECT name, bodies, media_file, media_name, media_mime, audience, ?, min_delay, max_delay, hour_start, hour_end,
        batch_size, batch_pause, daily_limit, optout_footer, 1, created_by, ? FROM broadcasts WHERE id = ?`).run(Math.floor(d.getTime() / 1000), now(), b.id);
  }
}

async function tick() {
  if (running) return;
  running = true;
  try {
    // começa os agendados que chegaram na hora
    for (const b of db.prepare("SELECT * FROM broadcasts WHERE status = 'agendado' AND send_at <= ?").all(now())) {
      freezeRecipients(b);
      setStatus(b.id, 'enviando', { started_at: now() });
    }
    const b = db.prepare("SELECT * FROM broadcasts WHERE status = 'enviando' ORDER BY send_at, id LIMIT 1").get();
    if (!b) return;
    if (wa.getState().status !== 'conectado') return; // espera o WhatsApp voltar
    if (Date.now() < nextAt) return;
    const { hour } = localParts();
    if (hour < b.hour_start || hour >= b.hour_end) return; // fora do horário: continua amanhã
    if (sentToday() >= b.daily_limit) return;              // limite do dia atingido

    const r = db.prepare("SELECT * FROM broadcast_recipients WHERE broadcast_id = ? AND status = 'pendente' ORDER BY rowid LIMIT 1").get(b.id);
    if (!r) return finish(b);
    if (db.prepare('SELECT 1 FROM broadcast_optout WHERE chat_id = ?').get(r.chat_id)) {
      db.prepare("UPDATE broadcast_recipients SET status = 'pulada', error = 'pediu para sair' WHERE broadcast_id = ? AND chat_id = ?").run(b.id, r.chat_id);
      return;
    }
    db.prepare("UPDATE broadcast_recipients SET status = 'enviando' WHERE broadcast_id = ? AND chat_id = ?").run(b.id, r.chat_id);
    try {
      const messageId = await sendOne(b, r);
      // "enviada" = saiu do ZapDesk. Se o WhatsApp recusar depois, vira "falhou" (ver onMessageStatus)
      db.prepare("UPDATE broadcast_recipients SET status = 'enviada', sent_at = ?, message_id = ? WHERE broadcast_id = ? AND chat_id = ?").run(now(), messageId, b.id, r.chat_id);
      failStreak = 0;
    } catch (err) {
      db.prepare("UPDATE broadcast_recipients SET status = 'falhou', error = ? WHERE broadcast_id = ? AND chat_id = ?").run(String(err.message).slice(0, 200), b.id, r.chat_id);
      if (++failStreak >= 5) {
        failStreak = 0;
        setStatus(b.id, 'pausado', { pause_reason: `Pausado sozinho: 5 falhas seguidas (${String(err.message).slice(0, 80)}). Confira o WhatsApp e clique em Continuar.` });
      }
    }
    bus.emit('broadcast', { id: b.id });
    sinceBatch++;
    nextAt = Date.now() + randDelay(b);
    if (b.batch_size > 0 && sinceBatch >= b.batch_size) { sinceBatch = 0; nextAt = Date.now() + b.batch_pause * 60000; }
  } finally {
    running = false;
  }
}

// ---------- resposta do WhatsApp para cada mensagem ----------
let rejectStreak = 0;
function onMessageStatus({ messageId, status, error }) {
  if (!messageId) return;
  const rec = db.prepare('SELECT broadcast_id, chat_id, status FROM broadcast_recipients WHERE message_id = ?').get(messageId);
  if (!rec) return;
  if (status === -1) {
    db.prepare("UPDATE broadcast_recipients SET status = 'falhou', error = ? WHERE broadcast_id = ? AND chat_id = ?")
      .run(`Recusada pelo WhatsApp: ${String(error || 'sem motivo informado').slice(0, 180)}`, rec.broadcast_id, rec.chat_id);
    // Várias recusas seguidas: para o disparo para proteger o número
    if (++rejectStreak >= 5) {
      rejectStreak = 0;
      const b = db.prepare('SELECT status FROM broadcasts WHERE id = ?').get(rec.broadcast_id);
      if (b?.status === 'enviando') setStatus(rec.broadcast_id, 'pausado', { pause_reason: `Pausado sozinho: o WhatsApp recusou 5 mensagens seguidas (${String(error || '').slice(0, 90)}). Veja os detalhes na lista de quem recebe antes de continuar.` });
    }
  } else {
    if (status >= 2) rejectStreak = 0;
    if (status >= 3) db.prepare('UPDATE broadcast_recipients SET delivered_at = COALESCE(delivered_at, ?) WHERE message_id = ?').run(now(), messageId);
    if (status >= 4) db.prepare('UPDATE broadcast_recipients SET read_at = COALESCE(read_at, ?) WHERE message_id = ?').run(now(), messageId);
  }
  bus.emit('broadcast', { id: rec.broadcast_id });
}
bus.on('msg-status', (d) => { try { onMessageStatus(d); } catch (err) { console.error('Disparos (status):', err.message); } });

// Disparos antigos (antes deste acompanhamento): liga cada envio à mensagem gravada na conversa e
// acerta o resultado com o que o WhatsApp respondeu.
function backfillOld() {
  const rows = db.prepare(`SELECT r.broadcast_id, r.chat_id, r.sent_at, b.name FROM broadcast_recipients r JOIN broadcasts b ON b.id = r.broadcast_id
    WHERE r.message_id IS NULL AND r.status = 'enviada' AND r.sent_at IS NOT NULL`).all();
  const find = db.prepare("SELECT id FROM messages WHERE chat_id = ? AND from_me = 1 AND author = ? AND ts BETWEEN ? AND ? ORDER BY ABS(ts - ?) LIMIT 1");
  const set = db.prepare('UPDATE broadcast_recipients SET message_id = ? WHERE broadcast_id = ? AND chat_id = ?');
  for (const r of rows) {
    const m = find.get(r.chat_id, `📣 ${r.name}`, r.sent_at - 120, r.sent_at + 120, r.sent_at);
    if (m) set.run(m.id, r.broadcast_id, r.chat_id);
  }
  syncFromMessages(0);
}
/** Acerta entregue/lida/recusada pelo que o WhatsApp respondeu (desde `since`). */
function syncFromMessages(since) {
  const scope = 'r.message_id IS NOT NULL AND r.sent_at >= ?';
  db.prepare(`UPDATE broadcast_recipients AS r SET status = 'falhou',
      error = 'Recusada pelo WhatsApp: ' || COALESCE((SELECT send_error FROM messages m WHERE m.id = r.message_id), 'sem motivo informado')
    WHERE ${scope} AND r.status = 'enviada' AND EXISTS (SELECT 1 FROM messages m WHERE m.id = r.message_id AND m.status = -1)`).run(since);
  db.prepare(`UPDATE broadcast_recipients AS r SET delivered_at = COALESCE(r.delivered_at, ?)
    WHERE ${scope} AND r.delivered_at IS NULL AND EXISTS (SELECT 1 FROM messages m WHERE m.id = r.message_id AND m.status >= 3)`).run(now(), since);
  db.prepare(`UPDATE broadcast_recipients AS r SET read_at = COALESCE(r.read_at, ?)
    WHERE ${scope} AND r.read_at IS NULL AND EXISTS (SELECT 1 FROM messages m WHERE m.id = r.message_id AND m.status >= 4)`).run(now(), since);
}
setInterval(() => { try { syncFromMessages(now() - 3 * 86400); } catch (err) { console.error('Disparos (conferência):', err.message); } }, 120000).unref();
try { backfillOld(); } catch (err) { console.error('Disparos (acerto dos antigos):', err.message); }

// Mensagem que estava saindo quando o sistema reiniciou: não reenvia (evita mandar duas vezes)
db.prepare("UPDATE broadcast_recipients SET status = 'falhou', error = 'interrompida (sistema reiniciou)' WHERE status = 'enviando'").run();
setInterval(() => tick().catch((err) => console.error('Disparos:', err)), 5000).unref();

// ---------- controle ----------
export function pause(id) {
  const b = db.prepare('SELECT status FROM broadcasts WHERE id = ?').get(id);
  if (b?.status === 'enviando' || b?.status === 'agendado') setStatus(id, 'pausado', { pause_reason: 'Pausado por um administrador.' });
}
export function resume(id) {
  const b = db.prepare('SELECT * FROM broadcasts WHERE id = ?').get(id);
  if (b?.status !== 'pausado') return;
  if (b.started_at) setStatus(id, 'enviando', { pause_reason: null });
  else setStatus(id, 'agendado', { pause_reason: null });
  failStreak = 0;
}
export function cancel(id) {
  const b = db.prepare('SELECT status FROM broadcasts WHERE id = ?').get(id);
  if (b && b.status !== 'concluido') setStatus(id, 'cancelado', { finished_at: now() });
}
export function retryFailed(id) {
  const n = db.prepare("UPDATE broadcast_recipients SET status = 'pendente', error = NULL WHERE broadcast_id = ? AND status = 'falhou'").run(id).changes;
  const b = db.prepare('SELECT status FROM broadcasts WHERE id = ?').get(id);
  if (n && (b.status === 'concluido' || b.status === 'cancelado')) setStatus(id, 'enviando', { finished_at: null, pause_reason: null });
  return n;
}
export function stats(id) {
  const rows = db.prepare('SELECT status, COUNT(*) AS n FROM broadcast_recipients WHERE broadcast_id = ? GROUP BY status').all(id);
  const s = { pendente: 0, enviando: 0, enviada: 0, falhou: 0, pulada: 0 };
  for (const r of rows) s[r.status] = r.n;
  s.total = Object.values(s).reduce((a, x) => a + x, 0);
  // Resposta do WhatsApp: entregues no celular, lidas, e enviadas sem confirmação do WhatsApp há mais de 10 min
  const t = db.prepare(`SELECT
      SUM(CASE WHEN r.delivered_at IS NOT NULL THEN 1 ELSE 0 END) AS entregue,
      SUM(CASE WHEN r.read_at IS NOT NULL THEN 1 ELSE 0 END) AS lida,
      SUM(CASE WHEN r.status = 'enviada' AND r.sent_at < ? AND COALESCE(m.status, 0) < 2 THEN 1 ELSE 0 END) AS sem_confirmacao
    FROM broadcast_recipients r LEFT JOIN messages m ON m.id = r.message_id WHERE r.broadcast_id = ?`).get(now() - 600, id);
  s.entregue = t.entregue || 0; s.lida = t.lida || 0; s.sem_confirmacao = t.sem_confirmacao || 0;
  return s;
}
export function engineInfo() {
  return { next_send_in: Math.max(0, Math.round((nextAt - Date.now()) / 1000)), sent_today: sentToday(), whatsapp: wa.getState().status, hour: localParts().hour };
}
export async function sendTest(b, chatId, name) {
  await sendOne({ ...b, name: `${b.name} (teste)` }, { chat_id: chatId, name });
}

// ---------- "SAIR": cliente pede para não receber mais ----------
/** Chamado pelo robô antes de tudo. Devolve true se era um pedido de saída. */
export async function handleOptOut(chat, message, opened) {
  if (!OPTOUT_WORDS.test(message.body || '')) return false;
  // Só vale para quem recebeu disparo nos últimos 60 dias (não confunde com outras conversas)
  const got = db.prepare("SELECT 1 FROM broadcast_recipients WHERE chat_id = ? AND status = 'enviada' AND sent_at >= ?").get(chat.id, now() - 60 * 86400)
    // 098: quem recebeu o convite automático da pesquisa NPS (Marketing) também pode responder SAIR
    || (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'mkt_nps_invites'").get()
      && db.prepare("SELECT 1 FROM mkt_nps_invites WHERE chat_id = ? AND status = 'enviado' AND sent_at >= ?").get(chat.id, now() - 60 * 86400));
  if (!got) return false;
  db.prepare('INSERT OR REPLACE INTO broadcast_optout (chat_id, at) VALUES (?, ?)').run(chat.id, now());
  systemNote(chat.id, '📣 Cliente pediu para não receber mais disparos (respondeu SAIR).');
  bus.emit('optout', { chatId: chat.id }); // 098: o Marketing registra a revogação do consentimento do cliente
  if (opened) {
    // Não deixa a conversa parada na fila só por causa do "SAIR"
    db.prepare('DELETE FROM tickets WHERE chat_id = ? AND closed_at IS NULL AND first_response_at IS NULL').run(chat.id);
    updateChat(chat.id, { status: 'fechada', assigned_to: null, bot_state: null, unread: 0 });
  }
  db.prepare('UPDATE chats SET waiting_since = NULL, wait_alerted = 0, sup_alerted = 0 WHERE id = ?').run(chat.id);
  try {
    const sent = await wa.sendText(chat.id, 'Pronto! Você não vai mais receber nossas mensagens automáticas. Se precisar de algo, é só chamar aqui. 😊');
    recordMessage({ chatId: chat.id, incoming: false, message: { id: sent.key.id, from_me: 1, type: 'text', body: 'Pronto! Você não vai mais receber nossas mensagens automáticas. Se precisar de algo, é só chamar aqui. 😊', author: 'Automático', ts: now() } });
  } catch { /* sem WhatsApp agora: o pedido já foi registrado */ }
  return true;
}
