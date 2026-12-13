import crypto from 'node:crypto';
import express from 'express';
import { db, getSetting, setSetting } from '../db.js';
import { bus, recordMessage, importHistoryMessage } from '../chats.js';
import { migration } from '../core/migrate.js';
import { markStatus, markSendError } from '../whatsapp.js';
import * as meta from './cloud.js';
import * as telnyx from './telnyx.js';

const impl = () => (getSetting('wa_provider') === 'telnyx' ? telnyx : meta);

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

/** Compara o segredo combinado (360dialog) em tempo constante. */
export function verifySharedSecret(given, secret) {
  if (!secret || !given) return false;
  const a = Buffer.from(String(given));
  const b = Buffer.from(String(secret));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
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
const emitUpdate = (id) => {
  const row = db.prepare('SELECT m.*, u.name AS user_name FROM messages m LEFT JOIN users u ON u.id = m.user_id WHERE m.id = ?').get(id);
  if (row) bus.emit('msg-update', { chatId: row.chat_id, message: row });
};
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
    return { type: MEDIA_TYPES[t], body: x.caption || null, media: { id: x.id, url: x.url || null, mime: x.mime_type, name: x.filename || null } };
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
      try { mediaFile = await impl().downloadMedia(parsed.media.url || parsed.media.id, parsed.media.mime, id); }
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
  if (e.type === 'revoke') {
    const target = e.revoke?.original_message_id;
    await once(`e:${id}`, 'echo', stats, async () => {
      if (target && db.prepare('UPDATE messages SET deleted = 1 WHERE id = ? AND COALESCE(deleted, 0) = 0').run(target).changes) {
        emitUpdate(target);
      }
      stats.processed++;
    });
    return;
  }
  if (e.type === 'edit') {
    const target = e.edit?.original_message_id;
    const novo = e.edit?.message?.text?.body ?? e.text?.body ?? null;
    await once(`e:${id}`, 'echo', stats, async () => {
      if (target && novo !== null && db.prepare('UPDATE messages SET body = ?, edited_at = ? WHERE id = ?').run(novo, Math.floor(Date.now() / 1000), target).changes) {
        emitUpdate(target);
      }
      stats.processed++;
    });
    return;
  }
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

/** Contatos do aplicativo: só renomeia conversas que já existem e que a equipe não renomeou. */
async function handleAppState(items, stats) {
  for (const it of items || []) {
    const phone = it.contact?.phone_number;
    if (it.type !== 'contact' || it.action !== 'add' || !phone || !it.contact?.full_name) { stats.ignored++; continue; }
    const id = chatIdOf(phone);
    const key = `a:${id}:${it.metadata?.timestamp || ''}:${it.action}`;
    await once(key, 'app_state', stats, async () => {
      db.prepare('UPDATE chats SET name = ? WHERE id = ? AND name_locked = 0').run(it.contact.full_name, id);
      stats.processed++;
    });
  }
}

/** Histórico enviado pela Meta depois do onboarding (Coexistence). Entra em conversas fechadas, sem acionar o robô. */
async function handleHistory(items, stats) {
  for (const h of items || []) {
    const meta_ = h.metadata || {};
    if (meta_.progress !== undefined) setSetting('wa_history_progress', String(meta_.progress));
    if (h.errors?.length) {
      setSetting('wa_history_status', h.errors.some((x) => x.code === 2593109) ? 'recusado' : 'erro');
      stats.ignored++; continue;
    }
    setSetting('wa_history_status', Number(meta_.progress) >= 100 ? 'completo' : 'em_andamento');
    for (const t of h.threads || []) {
      for (const m of t.messages || []) {
        const peer = String(t.id || '').replace(/\D/g, '');
        if (!m.id || !peer) { stats.ignored++; continue; }
        const fromMe = String(m.from || '').replace(/\D/g, '') !== peer;
        const parsed = m.type === 'media_placeholder' ? { type: 'other', body: '[mídia do histórico não disponível]' } : parseInbound(m);
        if (!parsed) { stats.ignored++; continue; }
        await once(`h:${m.id}`, 'history', stats, async () => {
          const ok = importHistoryMessage({
            chatId: chatIdOf(peer), phone: peer, name: null,
            message: { id: m.id, from_me: fromMe ? 1 : 0, type: parsed.type, body: parsed.body, ts: Number(m.timestamp) || Math.floor(Date.now() / 1000) },
          });
          const st = { sent: 2, delivered: 3, read: 4, played: 5 }[m.history_context?.status];
          if (ok && fromMe && st) db.prepare('UPDATE messages SET status = ? WHERE id = ?').run(st, m.id);
          stats.processed++;
        });
      }
    }
  }
}

/** Traduz um evento da Telnyx para o formato interno (o mesmo da Meta), para reaproveitar os tratadores. */
const dg = (v) => String(v?.phone_number ?? v ?? '').replace(/\D/g, '');
export function fromTelnyx(body) {
  const d = body?.data;
  const p = d?.payload;
  if (!d || !p) return { entry: [] };
  const wrap = (field, value) => ({ entry: [{ changes: [{ field, value }] }] });
  const b = p.body || {};
  switch (d.event_type) {
    case 'message.received':
      if (p.direction !== 'inbound' || !b.type || b.type === 'edit' || b.type === 'revoke') return { entry: [] };
      return wrap('messages', { contacts: [], messages: [{ ...b, id: b.foreign_id || b.id, from: dg(p.from), timestamp: b.timestamp }] });
    case 'message.echo':
      return wrap('smb_message_echoes', { message_echoes: [{ ...b, id: b.foreign_id || b.id, from: dg(p.from), to: dg(p.to), timestamp: b.timestamp }] });
    case 'message.sent': return wrap('messages', { statuses: [{ id: p.id, status: 'sent' }] });
    case 'message.read': return wrap('messages', { statuses: [{ id: p.id, status: 'read' }] });
    case 'message.finalized': {
      if (p.direction !== 'outbound') return { entry: [] };
      const st = p.to?.[0]?.status;
      if (st === 'delivered') return wrap('messages', { statuses: [{ id: p.id, status: 'delivered' }] });
      if (st === 'delivery_failed' || st === 'sending_failed') return wrap('messages', { statuses: [{ id: p.id, status: 'failed', errors: [{ code: p.errors?.[0]?.code ?? null }] }] });
      return { entry: [] };
    }
    case 'whatsapp.account.update': return wrap('telnyx_account_update', { event: p.event });
    default: return { entry: [] };
  }
}

/** Processa o corpo do webhook (já com a assinatura conferida). */
export async function processWebhook(body) {
  const stats = { processed: 0, duplicates: 0, ignored: 0 };
  setSetting('wa_webhook_last_at', String(Math.floor(Date.now() / 1000)));
  for (const entry of body?.entry || []) {
    for (const change of entry.changes || []) {
      const v = change.value || {};
      if (change.field === 'messages') {
        for (const m of v.messages || []) await handleInbound(m, v.contacts || [], stats);
        for (const s of v.statuses || []) await handleStatus(s, stats);
      } else if (change.field === 'smb_message_echoes') {
        for (const e of v.message_echoes || []) await handleEcho(e, stats);
        if ((v.message_echoes || []).length) setSetting('wa_coexistence_seen_at', String(Math.floor(Date.now() / 1000)));
      } else if (change.field === 'telnyx_account_update') {
        setSetting('wa_coexistence_state', String(v.event || '')); // ACCOUNT_OFFBOARDED, ACCOUNT_RECONNECTED, PARTNER_REMOVED
        stats.processed++;
      } else if (change.field === 'smb_app_state_sync') {
        await handleAppState(v.state_sync, stats);
        setSetting('wa_coexistence_seen_at', String(Math.floor(Date.now() / 1000)));
      } else if (change.field === 'history') {
        await handleHistory(v.history, stats);
        setSetting('wa_coexistence_seen_at', String(Math.floor(Date.now() / 1000)));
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
// limite por IP (600/min): protege o servidor de inundação; a Meta tenta de novo se receber 429
const hits = new Map();
export const _resetWebhookLimit = () => hits.clear();
function overLimit(ip) {
  const m = Math.floor(Date.now() / 60000);
  const h = hits.get(ip);
  if (!h || h.m !== m) { if (hits.size > 5000) hits.clear(); hits.set(ip, { m, n: 1 }); return false; }
  h.n += 1;
  return h.n > 600;
}

export function createWebhookRouter() {
  const router = express.Router();
  router.use((req, res, next) => (overLimit(req.ip) ? res.sendStatus(429) : next()));
  const active = () => ['meta', 'd360', 'telnyx'].includes(getSetting('wa_provider'));

  router.get('/', (req, res) => {
    const challenge = verifyChallenge(req.query, meta.cfg('meta').verifyToken);
    if (challenge === null) return res.sendStatus(403);
    res.type('text/plain').send(challenge);
  });

  // arquivo enviado ao cliente: a Telnyx baixa por um link assinado de 10 minutos
  router.get('/arquivo/:exp/:sig/:name', (req, res) => {
    if (getSetting('wa_provider') !== 'telnyx') return res.sendStatus(404);
    const f = telnyx.resolveMediaLink(req.params.exp, req.params.sig, req.params.name);
    if (!f) return res.sendStatus(404);
    res.sendFile(f);
  });

  router.post('/', async (req, res) => {
    const c = meta.cfg();
    if (getSetting('wa_provider') === 'telnyx') {
      const t = telnyx.cfg();
      if (!t.publicKey) return res.status(503).json({ error: 'webhook não configurado' });
      if (!telnyx.verifyWebhook(req.rawBody, req.get('telnyx-signature-ed25519'), req.get('telnyx-timestamp'), t.publicKey)) return res.sendStatus(401);
      try {
        const stats = await processWebhook(fromTelnyx(req.body));
        return res.json({ ok: true, ...stats });
      } catch (err) { console.error('Webhook WhatsApp (Telnyx): erro:', err); return res.sendStatus(500); }
    }
    if (c.id === 'd360') {
      // a 360dialog não assina: ela envia o segredo combinado num cabeçalho cadastrado na configuração do webhook
      if (!c.webhookSecret) return res.status(503).json({ error: 'webhook não configurado' });
      if (!verifySharedSecret(req.get(c.webhookHeader), c.webhookSecret)) return res.sendStatus(401);
    } else {
      if (!c.appSecret) return res.status(503).json({ error: 'webhook não configurado' });
      if (!verifySignature(req.rawBody, req.get('x-hub-signature-256'), c.appSecret)) return res.sendStatus(401);
    }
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
