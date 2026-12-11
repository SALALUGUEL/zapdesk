import crypto from 'node:crypto';
import express from 'express';
import { db, getSetting } from '../db.js';
import { bus, recordMessage } from '../chats.js';
import { migration } from '../core/migrate.js';
import { markStatus, markSendError } from '../whatsapp.js';
import * as meta from './meta.js';

// Webhook da WhatsApp Business Platform (Cloud API). Fica desligado enquanto o provedor ativo não for "meta":
// responde 503 e a Meta tenta de novo depois. Todo evento é conferido por assinatura e processado uma só vez.

migration('019_wa_webhook_eventos', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS wa_webhook_events (
    event_id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    received_at INTEGER NOT NULL
  )`);
});

const pruneEvents = () => { try { db.prepare('DELETE FROM wa_webhook_events WHERE received_at < ?').run(Math.floor(Date.now() / 1000) - 14 * 86400); } catch { /* tabela ainda não criada */ } };
setInterval(pruneEvents, 6 * 3600 * 1000).unref();

/** Registra o evento. Devolve false se já foi processado antes (repetição da Meta). */
function firstTime(eventId, kind) {
  return db.prepare('INSERT OR IGNORE INTO wa_webhook_events (event_id, kind, received_at) VALUES (?, ?, ?)')
    .run(eventId, kind, Math.floor(Date.now() / 1000)).changes > 0;
}

/** Executa fn só na primeira vez. Se fn falhar, libera o evento para a nova tentativa da Meta não ser tratada como repetição. */
async function once(eventId, kind, stats, fn) {
  if (!firstTime(eventId, kind)) { stats.duplicates++; return; }
  try { await fn(); } catch (err) {
    db.prepare('DELETE FROM wa_webhook_events WHERE event_id = ?').run(eventId);
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Assinatura e verificação
// ---------------------------------------------------------------------------
/** Confere o cabeçalho X-Hub-Signature-256 (HMAC SHA-256 do corpo bruto com o segredo do app). */
export function verifySignature(rawBody, header, secret) {
  if (!secret || !header || !Buffer.isBuffer(rawBody)) return false;
  const m = /^sha256=([0-9a-f]{64})$/i.exec(String(header).trim());
  if (!m) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest();
  const given = Buffer.from(m[1], 'hex');
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

/** Verificação inicial do webhook (GET com hub.challenge). */
export function verifyChallenge(query, verifyToken) {
  if (!verifyToken || query['hub.mode'] !== 'subscribe') return null;
  const a = Buffer.from(String(query['hub.verify_token'] || ''));
  const b = Buffer.from(verifyToken);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return String(query['hub.challenge'] ?? '');
}

// ---------------------------------------------------------------------------
// Tradução dos eventos para o formato do ZapDesk
// ---------------------------------------------------------------------------
const chatIdOf = (waId) => `${String(waId).replace(/\D/g, '')}@s.whatsapp.net`; // mesmo formato do Baileys: o histórico continua na mesma conversa
const MEDIA_TYPES = { image: 'image', video: 'video', audio: 'audio', document: 'document', sticker: 'sticker' };

/** Converte uma mensagem recebida. Devolve { type, body, media } ou null se for algo que ignoramos. */
export function parseInbound(m) {
  const t = m.type;
  if (t === 'text') return { type: 'text', body: m.text?.body ?? '' };
  if (t === 'button') return { type: 'text', body: m.button?.text || m.button?.payload || '' };
  if (t === 'interactive') {
    const r = m.interactive?.button_reply || m.interactive?.list_reply;
    if (!r) return null;
    // as opções do menu são numéricas: o identificador é o número que o robô espera
    return { type: 'text', body: /^\d+$/.test(r.id || '') ? r.id : (r.title || '') };
  }
  if (MEDIA_TYPES[t]) {
    const x = m[t] || {};
    return { type: MEDIA_TYPES[t], body: x.caption || null, media: { id: x.id, mime: x.mime_type, name: x.filename || null } };
  }
  if (t === 'location') return { type: 'other', body: `📍 Localização: ${m.location?.latitude}, ${m.location?.longitude}` };
  if (t === 'contacts') return { type: 'contact', body: null };
  if (t === 'reaction' || t === 'unsupported' || t === 'system') return null;
  return { type: 'other', body: null };
}

async function handleInbound(m, contacts, stats) {
  const id = m.id;
  if (!id) return;
  if (m.type === 'reaction') {
    const target = m.reaction?.message_id;
    if (!target) { stats.ignored++; return; }
    await once(`r:${id}`, 'reaction', stats, async () => {
      const changed = db.prepare('UPDATE messages SET reaction = ? WHERE id = ?').run(m.reaction.emoji || null, target).changes;
      if (changed) bus.emit('reaction', { messageId: target, chatId: db.prepare('SELECT chat_id FROM messages WHERE id = ?').get(target)?.chat_id, reaction: m.reaction.emoji || null });
      stats.processed++;
    });
    return;
  }
  const parsed = parseInbound(m);
  if (!parsed) { stats.ignored++; return; }
  await once(`m:${id}`, 'message', stats, async () => {
    let mediaFile = null;
    if (parsed.media?.id) {
      try { mediaFile = await meta.downloadMedia(parsed.media.id, parsed.media.mime, id); }
      catch (err) { console.error('Webhook WhatsApp: mídia não baixada:', err.message); } // a mensagem entra mesmo assim
    }
    const profile = contacts.find((c) => c.wa_id === m.from)?.profile?.name || null;
    recordMessage({
      chatId: chatIdOf(m.from),
      phone: String(m.from).replace(/\D/g, ''),
      name: profile,
      incoming: true,
      message: {
        id, from_me: 0, type: parsed.type, body: parsed.body, media_file: mediaFile, media_name: parsed.media?.name || null,
        quoted_id: m.context?.id || null, ts: Number(m.timestamp) || Math.floor(Date.now() / 1000),
      },
    });
    stats.processed++;
  });
}

/** Mensagem enviada pelo aplicativo WhatsApp Business no celular (Coexistence). */
async function handleEcho(e, stats) {
  const id = e.id;
  if (!id || !e.to) return;
  const parsed = parseInbound({ ...e, from: e.to });
  if (!parsed) { stats.ignored++; return; }
  await once(`e:${id}`, 'echo', stats, async () => {
    recordMessage({
      chatId: chatIdOf(e.to),
      phone: String(e.to).replace(/\D/g, ''),
      name: null,
      incoming: false,
      message: { id, from_me: 1, type: parsed.type, body: parsed.body, author: null, ts: Number(e.timestamp) || Math.floor(Date.now() / 1000), status: 2 },
    });
    stats.processed++;
  });
}

const STATUS_CODES = { sent: 2, delivered: 3, read: 4, played: 5 };
async function handleStatus(s, stats) {
  if (!s.id || !s.status) return;
  if (s.status !== 'failed' && !STATUS_CODES[s.status]) { stats.ignored++; return; }
  await once(`s:${s.id}:${s.status}`, 'status', stats, async () => {
    if (s.status === 'failed') markSendError(s.id, s.errors?.[0]?.code ?? null);
    else markStatus(s.id, STATUS_CODES[s.status]);
    stats.processed++;
  });
}

/** Processa o corpo do webhook (já com a assinatura conferida). */
export async function processWebhook(body) {
  const stats = { processed: 0, duplicates: 0, ignored: 0 };
  for (const entry of body?.entry || []) {
    for (const change of entry.changes || []) {
      const v = change.value || {};
      if (change.field === 'messages') {
        for (const m of v.messages || []) await handleInbound(m, v.contacts || [], stats);
        for (const s of v.statuses || []) await handleStatus(s, stats);
      } else if (change.field === 'smb_message_echoes') {
        for (const e of v.message_echoes || []) await handleEcho(e, stats);
      } else {
        stats.ignored++; // outros campos (histórico, estado do app, qualidade...) entram nas próximas fases
      }
    }
  }
  return stats;
}

// ---------------------------------------------------------------------------
// Rota HTTP
// ---------------------------------------------------------------------------
export function createWebhookRouter() {
  const router = express.Router();
  const active = () => getSetting('wa_provider') === 'meta';

  router.get('/', (req, res) => {
    const challenge = verifyChallenge(req.query, meta.cfg().verifyToken);
    if (challenge === null) return res.sendStatus(403);
    res.type('text/plain').send(challenge);
  });

  router.post('/', async (req, res) => {
    const { appSecret } = meta.cfg();
    if (!appSecret) return res.status(503).json({ error: 'webhook não configurado' });
    if (!verifySignature(req.rawBody, req.get('x-hub-signature-256'), appSecret)) return res.sendStatus(401);
    if (!active()) return res.status(503).json({ error: 'canal oficial desligado' }); // a Meta repete depois
    try {
      const stats = await processWebhook(req.body);
      res.json({ ok: true, ...stats });
    } catch (err) {
      console.error('Webhook WhatsApp: erro:', err);
      res.sendStatus(500); // a Meta repete; os eventos já gravados não se duplicam
    }
  });
  return router;
}
