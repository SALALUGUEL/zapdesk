import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR } from '../db.js';
import { bus } from '../chats.js';
import { cred } from '../core/segredos.js';
import { MetaError, UnsupportedByProvider, toDigits } from './cloud.js';

// Provedor oficial via Telnyx (WhatsApp Business Platform, com Coexistence). Sem mensalidade: paga por mensagem.
// Só usa endpoints documentados da Telnyx. Nada aqui roda enquanto `wa_provider` não for 'telnyx'.
//
// Credenciais SOMENTE por variáveis de ambiente (.env do servidor):
//   TELNYX_API_KEY           chave de API (Authorization: Bearer)
//   TELNYX_WHATSAPP_NUMBER   número do WhatsApp em formato internacional, ex.: +556536261030
//   TELNYX_PUBLIC_KEY        chave pública (base64) para conferir a assinatura Ed25519 dos webhooks
//   PUBLIC_URL               endereço público do ZapDesk (a Telnyx baixa os arquivos enviados a partir dele)
//   TELNYX_BASE_URL          opcional (padrão https://api.telnyx.com; usado nos testes)

const MEDIA_DIR = path.join(DATA_DIR, 'media');
const env = (k) => cred(k);
export const REQUIRED_ENV = ['TELNYX_API_KEY', 'TELNYX_WHATSAPP_NUMBER', 'TELNYX_PUBLIC_KEY', 'PUBLIC_URL'];
export const missingConfig = () => REQUIRED_ENV.filter((k) => !env(k));
export const configured = () => !!(env('TELNYX_API_KEY') && env('TELNYX_WHATSAPP_NUMBER'));
export const cfg = () => ({
  id: 'telnyx', token: env('TELNYX_API_KEY'), number: env('TELNYX_WHATSAPP_NUMBER'), publicKey: env('TELNYX_PUBLIC_KEY'),
  publicUrl: env('PUBLIC_URL').replace(/\/+$/, ''), base: (env('TELNYX_BASE_URL') || 'https://api.telnyx.com').replace(/\/+$/, ''),
});

export const capabilities = () => ({
  text: true, media: true, templates: true,
  readReceipts: false,    // a documentação da Telnyx não descreve "marcar como lida"
  groups: false, numberCheck: false, editMessage: false, deleteForEveryone: false, pairingCode: false, history: true,
});

let state = { status: 'desconectado', qr: null, me: null, provider: 'telnyx', detail: 'não configurado', auth: null, check: null };
function setState(patch) { state = { ...state, ...patch }; bus.emit('wa:status', state); }
export const getState = () => state;

let sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const _setSleep = (fn) => { sleep = fn; };

/** Envios repetem só no 429 (limite de taxa); em 5xx ou queda de rede o resultado é incerto e repetir poderia duplicar. */
async function call(method, routePath, { body, retry = 'any', raw = false, absolute = false } = {}) {
  const c = cfg();
  if (!c.token) throw new MetaError('Credencial do provedor não configurada', { code: 'sem-token' });
  const url = absolute ? routePath : `${c.base}/${routePath.replace(/^\/+/, '')}`;
  const headers = { Authorization: `Bearer ${c.token}` };
  let payload;
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  for (let attempt = 1; ; attempt++) {
    let res;
    try { res = await fetch(url, { method, headers, body: payload, signal: AbortSignal.timeout(20000) }); }
    catch (err) {
      if (retry === 'any' && attempt < 3) { await sleep(300 * 2 ** (attempt - 1)); continue; }
      throw new MetaError(`Sem resposta do provedor: ${err.message}`, { retryable: retry === 'any' });
    }
    if (res.ok) {
      if (raw) return { buffer: Buffer.from(await res.arrayBuffer()), mime: res.headers.get('content-type') || '' };
      const t = await res.text();
      try { return t ? JSON.parse(t) : null; } catch { return null; }
    }
    const t = await res.text();
    let json = null; try { json = t ? JSON.parse(t) : null; } catch { json = null; }
    const e = json?.errors?.[0];
    const message = e?.detail || e?.title || json?.error || `Provedor respondeu HTTP ${res.status}`;
    const retryable = res.status === 429 || (retry === 'any' && res.status >= 500);
    if (retryable && attempt < 3) { await sleep(300 * 2 ** (attempt - 1)); continue; }
    if (res.status === 401 || res.status === 403) setState({ status: 'desconectado', detail: 'credencial recusada pelo provedor', auth: 'recusada' });
    throw new MetaError(message, { status: res.status, code: e?.code ?? null, retryable });
  }
}

const plus = (jid) => `+${toDigits(jid)}`;
const sentKey = (jid, res) => {
  const id = res?.data?.id;
  if (!id) throw new MetaError('O provedor não devolveu o identificador da mensagem', { code: 'sem-id' });
  return { key: { id, remoteJid: jid, fromMe: true } };
};
const send = (jid, whatsapp_message) => call('POST', 'v2/messages/whatsapp', { retry: 'rate-limit', body: { from: cfg().number, to: plus(jid), whatsapp_message } });

export async function sendText(jid, text) {
  return sentKey(jid, await send(jid, { type: 'text', text: { body: text, preview_url: false } }));
}

// ---- link temporário e assinado para a Telnyx baixar o arquivo (vale 10 minutos) ----
const linkKey = () => crypto.createHash('sha256').update(`zapdesk-media|${cfg().token}`).digest();
const sig = (file, exp) => crypto.createHmac('sha256', linkKey()).update(`${file}|${exp}`).digest('hex');
export function mediaLink(file) {
  const exp = Math.floor(Date.now() / 1000) + 600;
  const name = path.basename(file);
  return `${cfg().publicUrl}/webhooks/whatsapp/arquivo/${exp}/${sig(name, exp)}/${encodeURIComponent(name)}`;
}
/** Confere o link e devolve o caminho do arquivo, ou null. */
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

export async function sendMedia(jid, { file, mime, name, caption }) {
  const link = mediaLink(file);
  let msg;
  if (mime.startsWith('image/')) msg = { type: 'image', image: { link, ...(caption ? { caption } : {}) } };
  else if (mime.startsWith('video/')) msg = { type: 'video', video: { link, ...(caption ? { caption } : {}) } };
  else if (mime.startsWith('audio/')) msg = { type: 'audio', audio: { link } };
  else msg = { type: 'document', document: { link, filename: name || file, ...(caption ? { caption } : {}) } };
  return sentKey(jid, await send(jid, msg));
}

export async function sendTemplate(jid, { name, language = 'pt_BR', components } = {}) {
  return sentKey(jid, await send(jid, { type: 'template', template: { name, language: { policy: 'deterministic', code: language }, ...(components ? { components } : {}) } }));
}

export async function listTemplates() {
  const waba = env('TELNYX_WABA_ID');
  if (!waba) throw new MetaError('TELNYX_WABA_ID não configurado', { code: 'sem-waba' });
  const res = await call('GET', `v2/whatsapp/message_templates?waba_id=${encodeURIComponent(waba)}`);
  return (res?.data || []).map((t) => ({ name: t.name, status: t.status, category: t.category, language: t.language }));
}

export const getPhoneInfo = async () => null;
export async function markRead() { /* sem equivalente documentado */ }
export const checkNumber = () => { throw new UnsupportedByProvider('consulta de número'); };

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'video/mp4': 'mp4', 'application/pdf': 'pdf' };
/**
 * Baixa mídia recebida. `ref` é o endereço (url) que a Telnyx já entrega pronto, ou o id da Meta (busca pelo endpoint de mídia).
 */
export async function downloadMedia(ref, mime, messageId) {
  const c = cfg();
  const isUrl = /^https?:\/\//.test(String(ref));
  const out = isUrl
    ? await call('GET', ref, { raw: true, absolute: true })
    : await call('GET', `v2/whatsapp/media/${encodeURIComponent(c.number)}/${encodeURIComponent(ref)}`, { raw: true });
  if (!out.buffer.length) throw new MetaError('arquivo vazio', { code: 'vazio' });
  const m = (mime || out.mime || '').split(';')[0];
  const filename = `${String(messageId).replace(/[^\w.-]/g, '_')}.${EXT[m] || 'bin'}`;
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
  fs.writeFileSync(path.join(MEDIA_DIR, filename), out.buffer);
  return filename;
}

/** Confere credenciais e o estado da Coexistence com uma leitura (não altera estado). */
export async function check() {
  const missing = missingConfig();
  if (!configured()) return { ok: false, kind: 'configuracao', detail: 'não configurado', missing };
  try {
    const res = await call('GET', `v2/whatsapp/phone_numbers/${encodeURIComponent(cfg().number)}`);
    const p = res?.data || {};
    return { ok: true, me: p.phone_number || cfg().number, coexistence: p.coexistence_state ?? null, noApp: p.is_on_biz_app ?? null, syncDeadline: p.sync_deadline ?? null, quality: p.quality_rating || null, missing };
  } catch (err) {
    const auth = err.status === 401 || err.status === 403;
    return { ok: false, kind: auth ? 'autenticacao' : 'provedor', status: err.status || 0, code: err.code ?? null, detail: err.message, expired: false, missing };
  }
}

export async function start() {
  if (!configured()) { setState({ status: 'desconectado', me: null, detail: 'não configurado', check: null }); return state; }
  const r = await check();
  const stamp = { at: Math.floor(Date.now() / 1000), ok: r.ok, kind: r.kind || null, status: r.status || 0, code: r.code ?? null };
  if (r.ok) setState({ status: 'conectado', me: r.me, detail: null, auth: null, check: stamp, coexistence: r.coexistence });
  else setState({ status: 'desconectado', me: null, detail: r.detail, auth: r.kind === 'autenticacao' ? 'recusada' : null, check: stamp });
  return state;
}
export async function stop() { setState({ status: 'desconectado', detail: 'parado' }); }

// ---------------------------------------------------------------------------
// Webhook: assinatura Ed25519 e tradução para o formato interno
// ---------------------------------------------------------------------------
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
/** Confere telnyx-signature-ed25519 sobre `${timestamp}|${corpo}`. Rejeita assinatura com mais de 5 minutos. */
export function verifyWebhook(rawBody, signature, timestamp, publicKeyB64) {
  try {
    if (!Buffer.isBuffer(rawBody) || !signature || !timestamp || !publicKeyB64) return false;
    if (Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300) return false;
    const raw = Buffer.from(publicKeyB64, 'base64');
    if (raw.length !== 32) return false;
    const key = crypto.createPublicKey({ key: Buffer.concat([SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
    return crypto.verify(null, Buffer.concat([Buffer.from(`${timestamp}|`), rawBody]), key, Buffer.from(signature, 'base64'));
  } catch { return false; }
}
