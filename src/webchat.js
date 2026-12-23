// ---------------------------------------------------------------------------
// Chat do site (Missão 004 — primeiro canal além do WhatsApp).
//
// O visitante abre uma janelinha (iframe do próprio ZapDesk, colocada no site
// pelo script /webchat.js ou aberta direto pelo link /webchat). A conversa
// entra na MESMA fila dos atendentes, com id "<código>@web". As respostas do
// atendente passam pelas mesmas funções de envio do WhatsApp (whatsapp.js
// desvia para cá quando o id termina em @web) e o visitante as busca a cada
// poucos segundos.
//
// Segurança:
//  - Desligado por padrão. Só pode ser colocado nos sites autorizados
//    (frame-ancestors); o link direto funciona em qualquer navegador.
//  - O visitante recebe um código secreto (guardado só como hash) e precisa
//    dele para ler e mandar mensagens da própria conversa.
//  - Limites de uso por IP e por conversa; texto até 2000 caracteres.
//  - LGPD: o visitante aceita o aviso antes de começar; IP e navegador são
//    apagados depois de 180 dias.
// ---------------------------------------------------------------------------
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db, getSetting, setSetting, DATA_DIR } from './db.js';
import { recordMessage, systemNote, bus } from './chats.js';
import { origensDePartida } from './core/dados-empresa-214.js'; // 214 (P-211c)

const MEDIA_DIR = path.join(DATA_DIR, 'media');
const now = () => Math.floor(Date.now() / 1000);
export const MAX_TEXT = 2000;
const SESSION_KEEP_DAYS = 180;

db.exec(`CREATE TABLE IF NOT EXISTS webchat_sessions (
  chat_id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL, phone TEXT, email TEXT, page TEXT,
  ip TEXT, ua TEXT,
  consent_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL,
  msg_count INTEGER NOT NULL DEFAULT 0
)`);

export const isWebChat = (id) => String(id || '').endsWith('@web');
const hash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max);

export class WebchatError extends Error {
  constructor(msg, status = 400, code = 'WEBCHAT') { super(msg); this.status = status; this.code = code; }
}

// ------------------------------------------------------------------ ajustes
const DEFAULTS = {
  webchat_enabled: '0',
  webchat_title: 'Fale com a gente',
  webchat_greeting: 'Olá! 👋 Mande sua mensagem que um atendente já responde por aqui.',
  webchat_color: '#B62025', // 163: vermelho oficial do Manual da Marca SAL (antes #b8312b)
  // 214 (P-211c): o site autorizado de partida é o da empresa (Dados da empresa › site); sem site cadastrado, o de sempre
  get webchat_origins() { return origensDePartida(1); },
};
const setting = (k) => getSetting(k) ?? DEFAULTS[k];

/** Endereços de site autorizados a mostrar o chat (um por linha). */
export function allowedOrigins() {
  return String(setting('webchat_origins') || '').split(/[\s,]+/).map((o) => o.trim().replace(/\/+$/, '')).filter((o) => /^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(o));
}

export function webchatSettings() {
  return {
    enabled: setting('webchat_enabled') === '1',
    title: setting('webchat_title'),
    greeting: setting('webchat_greeting'),
    color: /^#[0-9a-f]{6}$/i.test(setting('webchat_color')) ? setting('webchat_color') : DEFAULTS.webchat_color,
    origins: allowedOrigins(),
  };
}

export function saveWebchatSettings(b = {}) {
  if (b.enabled !== undefined) setSetting('webchat_enabled', b.enabled ? '1' : '0');
  if (typeof b.title === 'string') setSetting('webchat_title', clean(b.title, 60) || DEFAULTS.webchat_title);
  if (typeof b.greeting === 'string') setSetting('webchat_greeting', clean(b.greeting, 500));
  if (typeof b.color === 'string') {
    if (!/^#[0-9a-f]{6}$/i.test(b.color)) throw new WebchatError('Cor inválida (use o formato #RRGGBB)');
    setSetting('webchat_color', b.color);
  }
  if (b.origins !== undefined) {
    const list = (Array.isArray(b.origins) ? b.origins : String(b.origins).split(/[\s,]+/)).map((o) => String(o).trim().replace(/\/+$/, '')).filter(Boolean);
    const bad = list.find((o) => !/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(o));
    if (bad) throw new WebchatError(`Endereço inválido: "${bad}". Use o formato https://www.seusite.com.br`);
    setSetting('webchat_origins', list.join('\n'));
  }
  return webchatSettings();
}

// ------------------------------------------------------- limites de uso
const buckets = new Map();
/** true se passou do limite (n pedidos por janela de `win` segundos). */
function limited(key, n, win) {
  const t = now();
  const b = (buckets.get(key) || []).filter((x) => x > t - win);
  if (b.length >= n) { buckets.set(key, b); return true; }
  b.push(t); buckets.set(key, b);
  if (buckets.size > 5000) for (const [k, v] of buckets) if (!v.length || v[v.length - 1] < t - 3600) buckets.delete(k);
  return false;
}
export const _resetLimits = () => buckets.clear();

function requireEnabled() {
  if (setting('webchat_enabled') !== '1') throw new WebchatError('O chat do site está desligado no momento.', 503, 'DESLIGADO');
}

// ---------------------------------------------------------------- visitante
/** Começa uma conversa. Devolve o código secreto do visitante (só ele guarda). */
export function startSession({ name, phone, email, consent, page, ip, ua } = {}) {
  requireEnabled();
  if (limited(`start:${ip}`, 5, 600)) throw new WebchatError('Muitas conversas abertas daqui. Tente de novo em alguns minutos.', 429, 'LIMITE');
  const n = clean(name, 80);
  if (n.length < 2) throw new WebchatError('Informe seu nome.');
  if (!consent) throw new WebchatError('Para continuar, aceite o aviso de privacidade.');
  const ph = clean(phone, 20).replace(/\D/g, '');
  if (ph && (ph.length < 10 || ph.length > 13)) throw new WebchatError('WhatsApp inválido: use DDD + número.');
  const em = clean(email, 120);
  if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) throw new WebchatError('E-mail inválido.');
  const token = crypto.randomBytes(24).toString('base64url');
  const th = hash(token);
  const chatId = `w${th.slice(0, 20)}@web`;
  const t = now();
  db.prepare(`INSERT INTO webchat_sessions (chat_id, token_hash, name, phone, email, page, ip, ua, consent_at, created_at, last_seen)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(chatId, th, n, ph || null, em || null, clean(page, 300) || null, clean(ip, 64) || null, clean(ua, 200) || null, t, t, t);
  return { token, name: n };
}

function sessionFor(token) {
  if (!token || String(token).length < 20) throw new WebchatError('Conversa não encontrada. Comece de novo.', 401, 'SESSAO');
  const s = db.prepare('SELECT * FROM webchat_sessions WHERE token_hash = ?').get(hash(token));
  if (!s) throw new WebchatError('Conversa não encontrada. Comece de novo.', 401, 'SESSAO');
  return s;
}

/** Mensagem do visitante: entra na fila como qualquer mensagem de cliente. */
export function visitorSend(token, text) {
  requireEnabled();
  const s = sessionFor(token);
  const body = clean(text, MAX_TEXT + 1);
  if (!body) throw new WebchatError('Mensagem vazia.');
  if (body.length > MAX_TEXT) throw new WebchatError(`Mensagem muito longa (máximo ${MAX_TEXT} caracteres).`);
  if (limited(`send:${s.chat_id}`, 20, 60)) throw new WebchatError('Calma! Muitas mensagens seguidas. Espere um pouquinho.', 429, 'LIMITE');
  const first = s.msg_count === 0;
  const id = `webin-${crypto.randomBytes(9).toString('hex')}`;
  const res = recordMessage({ chatId: s.chat_id, phone: null, name: s.name, incoming: true, message: { id, from_me: 0, type: 'text', body, ts: now() } });
  db.prepare('UPDATE webchat_sessions SET msg_count = msg_count + 1, last_seen = ? WHERE chat_id = ?').run(now(), s.chat_id);
  if (first) {
    const info = [`🌐 Conversa iniciada pelo chat do site por ${s.name}`];
    if (s.phone) info.push(`WhatsApp informado: ${s.phone}`);
    if (s.email) info.push(`E-mail: ${s.email}`);
    if (s.page) info.push(`Página: ${s.page}`);
    systemNote(s.chat_id, info.join(' · '));
  }
  return { id, ts: res?.message?.ts || now() };
}

/** Mensagens da conversa depois do cursor (rowid). Marca como lidas as do atendente. */
export function visitorMessages(token, after = 0) {
  const s = sessionFor(token);
  db.prepare('UPDATE webchat_sessions SET last_seen = ? WHERE chat_id = ?').run(now(), s.chat_id);
  const rows = db.prepare(`SELECT m.rowid AS cursor, m.id, m.from_me, m.type, m.body, m.media_file, m.media_name, m.deleted, m.ts, u.name AS user_name
    FROM messages m LEFT JOIN users u ON u.id = m.user_id
    WHERE m.chat_id = ? AND m.rowid > ? AND m.type != 'system' ORDER BY m.rowid LIMIT 200`).all(s.chat_id, Number(after) || 0);
  const list = rows.map((m) => ({
    cursor: m.cursor, id: m.id, mine: !m.from_me, type: m.type, ts: m.ts,
    body: m.deleted ? null : m.body, deleted: !!m.deleted,
    media: m.media_file && !m.deleted ? { name: m.media_name || null, url: `/webchat/api/media/${encodeURIComponent(m.id)}` } : null,
    from: m.from_me ? (m.user_name ? m.user_name.split(' ')[0] : 'Atendimento') : null,
  }));
  // o visitante viu: mensagens do atendente ficam "lidas" (✓✓ azul no painel)
  for (const m of rows) {
    if (!m.from_me) continue;
    const r = db.prepare('UPDATE messages SET status = 4 WHERE id = ? AND COALESCE(status, 0) < 4 AND from_me = 1').run(m.id);
    if (r.changes) bus.emit('msg-status', { messageId: m.id, chatId: s.chat_id, status: 4 });
  }
  const chat = db.prepare('SELECT status FROM chats WHERE id = ?').get(s.chat_id);
  return { name: s.name, status: chat?.status || 'nova', messages: list };
}

/** Arquivo mandado pelo atendente (só para o dono da conversa). */
export function visitorMedia(token, messageId) {
  const s = sessionFor(token);
  const m = db.prepare('SELECT media_file, media_name, deleted FROM messages WHERE id = ? AND chat_id = ?').get(String(messageId), s.chat_id);
  if (!m?.media_file || m.deleted) throw new WebchatError('Arquivo não encontrado.', 404, 'NAO_ENCONTRADO');
  const full = path.join(MEDIA_DIR, path.basename(m.media_file));
  if (!fs.existsSync(full)) throw new WebchatError('Arquivo não encontrado.', 404, 'NAO_ENCONTRADO');
  return { full, name: m.media_name || path.basename(m.media_file) };
}

// ------------------------------------------- envio pelo atendente (via whatsapp.js)
/**
 * "Envia" para o visitante: a mensagem fica gravada pelo chamador e o visitante a busca.
 * Devolve um objeto no mesmo formato do WhatsApp ({ key: { id } }).
 */
export function webSend(jid) {
  const s = db.prepare('SELECT chat_id FROM webchat_sessions WHERE chat_id = ?').get(jid);
  if (!s) throw new Error('Esta conversa do site não existe mais');
  const id = `web-${crypto.randomBytes(9).toString('hex')}`;
  // aceita pelo servidor (✓) logo depois de gravada
  setTimeout(() => {
    try {
      const r = db.prepare('UPDATE messages SET status = 2 WHERE id = ? AND COALESCE(status, 0) < 2').run(id);
      if (r.changes) bus.emit('msg-status', { messageId: id, chatId: jid, status: 2 });
    } catch { /* banco fechado (testes) */ }
  }, 300).unref?.();
  return { key: { id, remoteJid: jid, fromMe: true } };
}

/** Apaga/edita: o visitante passa a ver a versão nova na próxima busca. */
export const webNoop = () => {};

// ------------------------------------------------------------- limpeza (LGPD)
export function cleanupSessions(nowS = now()) {
  return db.prepare('UPDATE webchat_sessions SET ip = NULL, ua = NULL WHERE last_seen < ? AND (ip IS NOT NULL OR ua IS NOT NULL)').run(nowS - SESSION_KEEP_DAYS * 86400).changes;
}
setInterval(() => { try { cleanupSessions(); } catch (err) { console.error('Chat do site (limpeza):', err.message); } }, 24 * 3600 * 1000).unref();

/** Dados que o visitante deixou (para mostrar ao atendente). */
export const sessionInfo = (chatId) => db.prepare('SELECT name, phone, email, page, created_at, last_seen FROM webchat_sessions WHERE chat_id = ?').get(chatId) || null;
