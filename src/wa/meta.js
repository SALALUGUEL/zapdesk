import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../db.js';
import { bus } from '../chats.js';

// Provedor oficial: WhatsApp Business Platform (Cloud API da Meta).
// Só usa endpoints documentados. Nada aqui roda enquanto o provedor ativo for o Baileys.
//
// Credenciais SOMENTE por variáveis de ambiente (arquivo .env do servidor), nunca no banco nem no chat:
//   WA_META_ACCESS_TOKEN     token de acesso da conta
//   WA_META_PHONE_NUMBER_ID  identificador do número (não é o telefone)
//   WA_META_WABA_ID          identificador da conta WhatsApp Business (modelos)
//   WA_META_APP_SECRET       segredo do app (assinatura dos webhooks)
//   WA_META_VERIFY_TOKEN     texto combinado para verificar o webhook
//   WA_META_GRAPH_VERSION    opcional (padrão v23.0)
//   WA_META_BASE_URL         opcional (padrão https://graph.facebook.com; usado nos testes e na 360dialog)

const MEDIA_DIR = path.join(DATA_DIR, 'media');
fs.mkdirSync(MEDIA_DIR, { recursive: true });

export const cfg = () => ({
  token: process.env.WA_META_ACCESS_TOKEN || '',
  phoneId: process.env.WA_META_PHONE_NUMBER_ID || '',
  wabaId: process.env.WA_META_WABA_ID || '',
  appSecret: process.env.WA_META_APP_SECRET || '',
  verifyToken: process.env.WA_META_VERIFY_TOKEN || '',
  version: process.env.WA_META_GRAPH_VERSION || 'v23.0',
  base: (process.env.WA_META_BASE_URL || 'https://graph.facebook.com').replace(/\/+$/, ''),
});
export const configured = () => { const c = cfg(); return !!(c.token && c.phoneId); };

/** O que este provedor consegue fazer (o painel e o robô consultam isto, em vez de supor). */
export const capabilities = () => ({
  text: true, media: true, templates: true, readReceipts: true,
  groups: false,          // Groups API: depende de conta oficial e não foi validada para número em coexistência
  numberCheck: false,     // a Cloud API não tem consulta "este número tem WhatsApp?"
  editMessage: false, deleteForEveryone: false, pairingCode: false, history: false,
});

export class MetaError extends Error {
  constructor(message, { status = 0, code = null, retryable = false } = {}) {
    super(message);
    this.name = 'MetaError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}
export class UnsupportedByProvider extends Error {
  constructor(op) { super(`Recurso indisponível neste provedor: ${op}`); this.name = 'UnsupportedByProvider'; }
}

// ---------------------------------------------------------------------------
// Estado
// ---------------------------------------------------------------------------
let state = { status: 'desconectado', qr: null, me: null, provider: 'meta', detail: 'não configurado' };
function setState(patch) {
  state = { ...state, ...patch };
  bus.emit('wa:status', state);
}
export const getState = () => state;

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------
let sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Só para testes: troca a espera entre tentativas. */
export const _setSleep = (fn) => { sleep = fn; };

/**
 * Chama a Graph API.
 * retry 'any'        : leituras (GET). Repete em falha de rede, 429 e 5xx.
 * retry 'rate-limit' : envios. Repete SÓ no 429 (a Meta recusou antes de processar). Em 5xx ou queda de rede o
 *                      resultado é incerto e repetir poderia mandar a mensagem duas vezes, então falha e deixa
 *                      a decisão para a caixa de saída.
 */
async function call(method, route, { body, form, retry = 'any' } = {}) {
  const c = cfg();
  if (!c.token) throw new MetaError('Token da Meta não configurado', { code: 'sem-token' });
  const url = `${c.base}/${c.version}/${route.replace(/^\/+/, '')}`;
  const headers = { Authorization: `Bearer ${c.token}` };
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }

  const maxTries = 3;
  for (let attempt = 1; ; attempt++) {
    let res;
    try {
      res = await fetch(url, { method, headers, body: payload, signal: AbortSignal.timeout(20000) });
    } catch (err) {
      if (retry === 'any' && attempt < maxTries) { await sleep(300 * 2 ** (attempt - 1)); continue; }
      throw new MetaError(`Sem resposta da Meta: ${err.message}`, { retryable: retry === 'any' });
    }
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    if (res.ok) return json;

    const e = json?.error || {};
    const retryableStatus = res.status === 429 || (retry === 'any' && res.status >= 500);
    if (retryableStatus && attempt < maxTries) { await sleep(300 * 2 ** (attempt - 1)); continue; }
    const code = e.code ?? null;
    if (code === 190) setState({ status: 'desconectado', detail: 'token expirado ou inválido' }); // alerta no painel
    throw new MetaError(e.message || `Meta respondeu HTTP ${res.status}`, { status: res.status, code, retryable: retryableStatus });
  }
}

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
/** "5565999990000@s.whatsapp.net" -> "5565999990000" */
export function toDigits(jid) {
  const s = String(jid || '');
  if (!s.endsWith('@s.whatsapp.net')) throw new UnsupportedByProvider(`destino ${s || '(vazio)'}`);
  const d = s.replace(/@.*/, '').replace(/\D/g, '');
  if (d.length < 8) throw new MetaError('Número inválido', { code: 'numero-invalido' });
  return d;
}
const sentKey = (jid, res) => {
  const id = res?.messages?.[0]?.id;
  if (!id) throw new MetaError('A Meta não devolveu o identificador da mensagem', { code: 'sem-id' });
  return { key: { id, remoteJid: jid, fromMe: true } }; // mesmo formato que o resto do sistema já espera
};
const ctx = (quoted) => (quoted?.id ? { context: { message_id: quoted.id } } : {});

// ---------------------------------------------------------------------------
// Operações
// ---------------------------------------------------------------------------
export async function sendText(jid, text, quoted) {
  const c = cfg();
  const res = await call('POST', `${c.phoneId}/messages`, {
    retry: 'rate-limit',
    body: { messaging_product: 'whatsapp', recipient_type: 'individual', to: toDigits(jid), type: 'text', text: { body: text, preview_url: false }, ...ctx(quoted) },
  });
  return sentKey(jid, res);
}

export async function uploadMedia({ buffer, mime, name }) {
  const c = cfg();
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', mime);
  form.append('file', new Blob([buffer], { type: mime }), name || 'arquivo');
  const res = await call('POST', `${c.phoneId}/media`, { form, retry: 'rate-limit' });
  if (!res?.id) throw new MetaError('A Meta não devolveu o identificador da mídia', { code: 'sem-id' });
  return res.id;
}

/** Envia arquivo já salvo em data/media (mesma assinatura do provedor atual). */
export async function sendMedia(jid, { file, mime, name, caption, quoted }) {
  const c = cfg();
  const to = toDigits(jid);
  const buffer = fs.readFileSync(path.join(MEDIA_DIR, file));
  const mediaId = await uploadMedia({ buffer, mime, name: name || file });
  let type = 'document';
  let media = { id: mediaId, filename: name || file, ...(caption ? { caption } : {}) };
  if (mime.startsWith('image/')) { type = 'image'; media = { id: mediaId, ...(caption ? { caption } : {}) }; }
  else if (mime.startsWith('video/')) { type = 'video'; media = { id: mediaId, ...(caption ? { caption } : {}) }; }
  else if (mime.startsWith('audio/')) { type = 'audio'; media = { id: mediaId }; } // áudio não aceita legenda
  const res = await call('POST', `${c.phoneId}/messages`, {
    retry: 'rate-limit',
    body: { messaging_product: 'whatsapp', recipient_type: 'individual', to, type, [type]: media, ...ctx(quoted) },
  });
  return sentKey(jid, res);
}

/** Mensagem com modelo aprovado (obrigatória fora da janela de 24 horas). components segue o formato da Meta. */
export async function sendTemplate(jid, { name, language = 'pt_BR', components } = {}) {
  const c = cfg();
  const res = await call('POST', `${c.phoneId}/messages`, {
    retry: 'rate-limit',
    body: {
      messaging_product: 'whatsapp', to: toDigits(jid), type: 'template',
      template: { name, language: { code: language }, ...(components ? { components } : {}) },
    },
  });
  return sentKey(jid, res);
}

export async function listTemplates() {
  const c = cfg();
  if (!c.wabaId) throw new MetaError('WA_META_WABA_ID não configurado', { code: 'sem-waba' });
  const res = await call('GET', `${c.wabaId}/message_templates?limit=100&fields=name,status,category,language`);
  return res?.data || [];
}

/** Qualidade e limite de envio do número. */
export async function getPhoneInfo() {
  const c = cfg();
  return call('GET', `${c.phoneId}?fields=display_phone_number,verified_name,quality_rating,messaging_limit_tier,code_verification_status`);
}

/** Marca como lida (a Meta marca também as anteriores da conversa). */
export async function markRead(keys = []) {
  const last = [...keys].reverse().find((k) => k?.id && !k.fromMe);
  if (!last || !configured()) return;
  const c = cfg();
  await call('POST', `${c.phoneId}/messages`, { retry: 'rate-limit', body: { messaging_product: 'whatsapp', status: 'read', message_id: last.id } });
}

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'video/mp4': 'mp4', 'video/3gpp': '3gp', 'application/pdf': 'pdf' };
/** Baixa uma mídia recebida para data/media. Devolve o nome do arquivo. */
export async function downloadMedia(mediaId, mime, messageId) {
  const info = await call('GET', `${mediaId}`);
  if (!info?.url) throw new MetaError('A Meta não devolveu o endereço da mídia', { code: 'sem-url' });
  const res = await fetch(info.url, { headers: { Authorization: `Bearer ${cfg().token}` }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new MetaError(`mídia: HTTP ${res.status}`, { status: res.status });
  const buffer = Buffer.from(await res.arrayBuffer());
  if (!buffer.length) throw new MetaError('arquivo vazio', { code: 'vazio' });
  const ext = EXT[(mime || info.mime_type || '').split(';')[0]] || 'bin';
  const file = `${String(messageId).replace(/[^a-zA-Z0-9_-]/g, '')}.${ext}`;
  fs.writeFileSync(path.join(MEDIA_DIR, file), buffer);
  return file;
}

// ---------------------------------------------------------------------------
// Ciclo de vida (mesmos nomes do provedor atual)
// ---------------------------------------------------------------------------
export async function start() {
  if (!configured()) { setState({ status: 'desconectado', me: null, detail: 'não configurado' }); return state; }
  try {
    const info = await getPhoneInfo();
    setState({ status: 'conectado', me: info?.display_phone_number || null, detail: null, quality: info?.quality_rating || null, tier: info?.messaging_limit_tier || null });
  } catch (err) {
    setState({ status: 'desconectado', me: null, detail: err.code === 190 ? 'token expirado ou inválido' : `erro: ${err.message}` });
  }
  return state;
}
export async function stop() { setState({ status: 'desconectado', detail: 'parado' }); }
