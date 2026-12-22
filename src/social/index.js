import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { db, DATA_DIR } from '../db.js';
import { recordMessage, getChat } from '../chats.js';
import { cred } from '../core/segredos.js';
import { verifySignature, verifyChallenge } from '../wa/webhook.js';

// Instagram (direct) e Messenger (Página do Facebook) dentro do ZapDesk, pela API oficial da Meta.
// Fica DESLIGADO até as quatro credenciais SOCIAL_* serem cadastradas (Ajustes › Canal oficial ou .env).
// Endereços das conversas: <id>@fb (Messenger) e <id>@ig (Instagram). Só endpoints documentados.
// Regra da Meta: só se responde dentro de 24 horas da última mensagem do cliente; fora disso o envio é recusado aqui,
// com aviso em português, e nada é simulado.

const MEDIA_DIR = path.join(DATA_DIR, 'media');
fs.mkdirSync(MEDIA_DIR, { recursive: true });

export const isSocialChat = (id) => /@(fb|ig)$/.test(String(id || ''));
const channelOf = (id) => (String(id).endsWith('@ig') ? 'ig' : 'fb');
const idOf = (jid) => String(jid).replace(/@(fb|ig)$/, '');
const WINDOW_SECONDS = 24 * 3600;

export class SocialError extends Error {
  constructor(msg, extra = {}) { super(msg); this.name = 'SocialError'; Object.assign(this, extra); }
}

const cfg = () => ({
  pageId: cred('SOCIAL_PAGE_ID'),
  token: cred('SOCIAL_PAGE_TOKEN'),
  appSecret: cred('SOCIAL_APP_SECRET'),
  verifyToken: cred('SOCIAL_VERIFY_TOKEN'),
  publicUrl: String(cred('PUBLIC_URL') || '').replace(/\/+$/, ''),
  base: String(process.env.SOCIAL_GRAPH_BASE_URL || 'https://graph.facebook.com').replace(/\/+$/, ''),
  version: process.env.SOCIAL_GRAPH_VERSION || 'v23.0',
});
export const socialEnabled = () => { const c = cfg(); return !!(c.pageId && c.token && c.appSecret && c.verifyToken); };

async function graph(method, route, { body, query } = {}) {
  const c = cfg();
  if (!c.token) throw new SocialError('Instagram/Messenger não configurado', { code: 'nao-configurado' });
  const qs = query ? `?${new URLSearchParams(query)}` : '';
  const res = await fetch(`${c.base}/${c.version}/${route}${qs}`, {
    method,
    headers: { Authorization: `Bearer ${c.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = json?.error || {};
    throw new SocialError(`A Meta recusou o envio${e.message ? `: ${e.message}` : ''}`, { code: e.code ?? res.status, status: res.status });
  }
  return json;
}

function assertWindow(jid) {
  const last = db.prepare('SELECT MAX(ts) AS ts FROM messages WHERE chat_id = ? AND from_me = 0').get(jid)?.ts || 0;
  if (!last || Math.floor(Date.now() / 1000) - last > WINDOW_SECONDS) {
    throw new SocialError('Passaram mais de 24 horas desde a última mensagem do cliente. A Meta só permite responder por aqui dentro desse prazo.', { code: 'janela-24h' });
  }
}
const sentKey = (jid, res) => {
  if (!res?.message_id) throw new SocialError('A Meta não devolveu o identificador da mensagem', { code: 'sem-id' });
  return { key: { id: res.message_id, remoteJid: jid, fromMe: true } };
};

export async function sendText(jid, text) {
  assertWindow(jid);
  const c = cfg();
  const res = await graph('POST', `${c.pageId}/messages`, { body: { recipient: { id: idOf(jid) }, messaging_type: 'RESPONSE', message: { text: String(text).slice(0, 1000) } } });
  return sentKey(jid, res);
}

// Link temporário assinado para a Meta buscar o arquivo (10 minutos).
const linkKey = () => crypto.createHash('sha256').update(`zapdesk-social-media|${cfg().appSecret}`).digest();
const sig = (name, exp) => crypto.createHmac('sha256', linkKey()).update(`${name}|${exp}`).digest('hex');
export function mediaLink(file) {
  const exp = Math.floor(Date.now() / 1000) + 600;
  const name = path.basename(file);
  return `${cfg().publicUrl}/webhooks/meta-social/arquivo/${exp}/${sig(name, exp)}/${encodeURIComponent(name)}`;
}
export function resolveMediaLink(exp, signature, name) {
  const file = path.basename(String(name || ''));
  const e = Number(exp);
  if (!file || !e || e < Math.floor(Date.now() / 1000)) return null;
  const want = Buffer.from(sig(file, e));
  const got = Buffer.from(String(signature || ''));
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  const full = path.join(MEDIA_DIR, file);
  return fs.existsSync(full) ? full : null;
}

export async function sendMedia(jid, { file, mime = '', caption }) {
  assertWindow(jid);
  const c = cfg();
  if (!c.publicUrl) throw new SocialError('PUBLIC_URL não configurada: a Meta precisa de um link público para buscar o arquivo', { code: 'sem-url' });
  const type = mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : 'file';
  const res = await graph('POST', `${c.pageId}/messages`, { body: { recipient: { id: idOf(jid) }, messaging_type: 'RESPONSE', message: { attachment: { type, payload: { url: mediaLink(file), is_reusable: false } } } } });
  const key = sentKey(jid, res);
  if (caption) await sendText(jid, caption).catch(() => {}); // a legenda segue como texto
  return key;
}

// ---------------------------------------------------------------------------
// Recebimento
// ---------------------------------------------------------------------------
const ATT_TYPES = { image: 'image', video: 'video', audio: 'audio', file: 'document' };
const EXT = { image: '.jpg', video: '.mp4', audio: '.m4a', file: '' };

async function saveAttachment(att, mid, idx) {
  const url = att?.payload?.url;
  if (!url || !(process.env.SOCIAL_GRAPH_BASE_URL ? /^https?:\/\// : /^https:\/\//).test(url)) return null; // http só nos testes
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(30000) }); // o link da Meta expira: baixa na hora, sem enviar o token
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > 50 * 1024 * 1024) return null;
    const name = `soc-${crypto.createHash('sha1').update(`${mid}:${idx}`).digest('hex').slice(0, 20)}${EXT[att.type] ?? ''}`;
    fs.writeFileSync(path.join(MEDIA_DIR, name), buf);
    return name;
  } catch { return null; }
}

async function profileName(userId) {
  try {
    const r = await graph('GET', userId, { query: { fields: 'name,username' } });
    return r.name || r.username || null;
  } catch { return null; }
}

async function handleMessaging(channel, ev, stats) {
  const m = ev.message;
  if (!m?.mid) { stats.ignored++; return; } // leitura, entrega, reação etc.
  const echo = !!m.is_echo;
  const other = String(echo ? ev.recipient?.id : ev.sender?.id || '');
  if (!other) { stats.ignored++; return; }
  const chatId = `${other}@${channel}`;
  const atts = Array.isArray(m.attachments) ? m.attachments : [];
  let type = 'text'; let mediaFile = null; let body = m.text ?? null;
  if (atts.length) {
    const a = atts[0];
    if (ATT_TYPES[a.type]) {
      type = ATT_TYPES[a.type];
      mediaFile = await saveAttachment(a, m.mid, 0);
    } else if (a.type === 'location') {
      type = 'other'; body = body || `📍 Localização: ${a.payload?.coordinates?.lat}, ${a.payload?.coordinates?.long}`;
    } else type = 'other';
  }
  if (!body && !mediaFile && type === 'text') { stats.ignored++; return; }
  const exists = !!getChat(chatId);
  const name = !echo && !exists ? await profileName(other) : null;
  recordMessage({
    chatId, phone: null, name, incoming: !echo,
    message: {
      id: m.mid, from_me: echo ? 1 : 0, type, body, media_file: mediaFile,
      quoted_id: m.reply_to?.mid || null, ts: Math.floor((Number(ev.timestamp) || Date.now()) / 1000),
      ...(echo ? { status: 2 } : {}),
    },
  });
  stats.processed++;
}

export async function processEvent(payload) {
  const stats = { processed: 0, ignored: 0 };
  const channel = payload?.object === 'instagram' ? 'ig' : payload?.object === 'page' ? 'fb' : null;
  if (!channel) return stats;
  for (const entry of payload.entry || []) {
    for (const ev of entry.messaging || []) {
      try { await handleMessaging(channel, ev, stats); } catch (err) { console.error('Webhook Instagram/Messenger:', err.message); stats.ignored++; }
    }
  }
  return stats;
}

const hits = new Map();
setInterval(() => hits.clear(), 60000).unref();

export function createSocialRouter() {
  const r = express.Router();
  r.use((req, res, next) => {
    const n = (hits.get(req.ip) || 0) + 1; hits.set(req.ip, n);
    if (n > 600) return res.sendStatus(429);
    if (!socialEnabled()) return res.sendStatus(503); // desligado até configurar as credenciais
    next();
  });
  r.get('/', (req, res) => {
    const ch = verifyChallenge(req.query, cfg().verifyToken);
    return ch === null ? res.sendStatus(403) : res.type('text/plain').send(ch);
  });
  r.post('/', async (req, res) => {
    if (!verifySignature(req.rawBody, req.get('x-hub-signature-256'), cfg().appSecret)) return res.sendStatus(401);
    try { await processEvent(req.body); res.sendStatus(200); } catch (err) { console.error('Webhook Instagram/Messenger:', err.message); res.sendStatus(500); }
  });
  r.get('/arquivo/:exp/:sig/:name', (req, res) => {
    const f = resolveMediaLink(req.params.exp, req.params.sig, req.params.name);
    return f ? res.sendFile(f) : res.sendStatus(404);
  });
  return r;
}
