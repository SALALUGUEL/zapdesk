import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, getSetting } from '../db.js';
import { bus } from '../chats.js';
import { cred } from '../core/segredos.js';

// Provedores oficiais da WhatsApp Business Platform (Cloud API). Dois perfis com a MESMA lógica:
//   meta  : Cloud API direto na Graph API da Meta
//   d360  : 360dialog (mesma API, outra URL, autenticação e algumas rotas)
// Só usa endpoints documentados. Nada aqui roda enquanto o provedor ativo for o Baileys.
// O perfil vem da configuração `wa_provider` ('d360' usa a 360dialog; qualquer outro valor usa o perfil meta).
//
// Credenciais SOMENTE por variáveis de ambiente (arquivo .env do servidor), nunca no banco nem no chat.
//
// Meta:
//   WA_META_ACCESS_TOKEN     token de acesso da conta
//   WA_META_PHONE_NUMBER_ID  identificador do número (não é o telefone)
//   WA_META_WABA_ID          identificador da conta WhatsApp Business (modelos)
//   WA_META_APP_SECRET       segredo do app (assinatura dos webhooks)
//   WA_META_VERIFY_TOKEN     texto combinado para verificar o webhook
//   WA_META_GRAPH_VERSION    opcional (padrão v23.0)
//   WA_META_BASE_URL         opcional (padrão https://graph.facebook.com; usado nos testes)
// 360dialog:
//   WA_D360_API_KEY          chave de API do canal (cabeçalho D360-API-KEY)
//   WA_D360_WEBHOOK_SECRET   segredo combinado: a 360dialog NÃO assina os webhooks, então ela envia este valor
//                            num cabeçalho que cadastramos na configuração do webhook
//   WA_D360_WEBHOOK_HEADER   opcional: nome desse cabeçalho (padrão x-zapdesk-secret)
//   WA_D360_BASE_URL         opcional (padrão https://waba-v2.360dialog.io)

const MEDIA_DIR = path.join(DATA_DIR, 'media');
fs.mkdirSync(MEDIA_DIR, { recursive: true });

const env = (k) => cred(k);
export const profileId = () => (getSetting('wa_provider') === 'd360' ? 'd360' : 'meta');

/** Variáveis que cada perfil exige (só os NOMES; nunca os valores). */
export const REQUIRED_ENV = {
  meta: ['WA_META_ACCESS_TOKEN', 'WA_META_PHONE_NUMBER_ID', 'WA_META_WABA_ID', 'WA_META_APP_SECRET', 'WA_META_VERIFY_TOKEN'],
  d360: ['WA_D360_API_KEY', 'WA_D360_WEBHOOK_SECRET'],
};

export function cfg(id = profileId()) {
  if (id === 'd360') {
    return {
      id, token: env('WA_D360_API_KEY'), phoneId: '', wabaId: '', appSecret: '', verifyToken: '',
      webhookSecret: env('WA_D360_WEBHOOK_SECRET'), webhookHeader: (env('WA_D360_WEBHOOK_HEADER') || 'x-zapdesk-secret').toLowerCase(),
      version: '', base: (env('WA_D360_BASE_URL') || 'https://waba-v2.360dialog.io').replace(/\/+$/, ''),
    };
  }
  return {
    id, token: env('WA_META_ACCESS_TOKEN'), phoneId: env('WA_META_PHONE_NUMBER_ID'), wabaId: env('WA_META_WABA_ID'),
    appSecret: env('WA_META_APP_SECRET'), verifyToken: env('WA_META_VERIFY_TOKEN'), webhookSecret: '', webhookHeader: '',
    version: env('WA_META_GRAPH_VERSION') || 'v23.0', base: (env('WA_META_BASE_URL') || 'https://graph.facebook.com').replace(/\/+$/, ''),
  };
}
export const configured = (id = profileId()) => { const c = cfg(id); return id === 'd360' ? !!c.token : !!(c.token && c.phoneId); };
/** Nomes das variáveis que ainda faltam para o perfil. */
export const missingConfig = (id = profileId()) => REQUIRED_ENV[id].filter((k) => !env(k));

/** Rotas de cada perfil (a 360dialog não usa versão nem identificador do número no caminho). */
const prefix = (c) => (c.id === 'd360' ? c.base : `${c.base}/${c.version}`);
const route = {
  messages: (c) => (c.id === 'd360' ? 'messages' : `${c.phoneId}/messages`),
  media: (c) => (c.id === 'd360' ? 'media' : `${c.phoneId}/media`),
  mediaInfo: (c, mediaId) => String(mediaId),
  templates: (c) => (c.id === 'd360' ? 'v1/configs/templates?limit=100' : `${c.wabaId}/message_templates?limit=100&fields=name,status,category,language`),
  probe: (c) => (c.id === 'd360' ? 'v1/configs/webhook' : `${c.phoneId}?fields=display_phone_number,verified_name,quality_rating,messaging_limit_tier,code_verification_status`),
};
const authHeaders = (c) => (c.id === 'd360' ? { 'D360-API-KEY': c.token } : { Authorization: `Bearer ${c.token}` });

/** O que este provedor consegue fazer (o painel e o robô consultam isto, em vez de supor). */
export const capabilities = () => ({
  text: true, media: true, templates: true, readReceipts: true,
  groups: false,          // Groups API: depende de conta oficial e não foi validada para número em coexistência
  numberCheck: false,     // a Cloud API não tem consulta "este número tem WhatsApp?"
  editMessage: false, deleteForEveryone: false, pairingCode: false, history: true,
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
let state = { status: 'desconectado', qr: null, me: null, provider: 'meta', detail: 'não configurado', auth: null, check: null };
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
async function call(method, routePath, { body, form, retry = 'any', id } = {}) {
  const c = cfg(id);
  if (!c.token) throw new MetaError('Credencial do provedor não configurada', { code: 'sem-token' });
  const url = /^https?:\/\//.test(routePath) ? routePath : `${prefix(c)}/${routePath.replace(/^\/+/, '')}`;
  const headers = { ...authHeaders(c) };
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
      throw new MetaError(`Sem resposta do provedor: ${err.message}`, { retryable: retry === 'any' });
    }
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    if (res.ok) return json;

    // A Meta responde { error: { message, code } }; a 360dialog pode responder { error: "texto" } ou { meta: {...} }
    const e = json?.error;
    const message = (typeof e === 'string' ? e : e?.message) || json?.meta?.developer_message || `Provedor respondeu HTTP ${res.status}`;
    const code = (typeof e === 'object' ? e?.code : null) ?? null;
    const retryableStatus = res.status === 429 || (retry === 'any' && res.status >= 500);
    if (retryableStatus && attempt < maxTries) { await sleep(300 * 2 ** (attempt - 1)); continue; }
    if (!id || id === profileId()) {
      if (code === 190) setState({ status: 'desconectado', detail: 'token expirado ou inválido', auth: 'expirado' });
      else if (res.status === 401 || res.status === 403) setState({ status: 'desconectado', detail: 'credencial recusada pelo provedor', auth: 'recusada' });
    }
    throw new MetaError(message, { status: res.status, code, retryable: retryableStatus });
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
  const res = await call('POST', route.messages(c), {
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
  const res = await call('POST', route.media(c), { form, retry: 'rate-limit' });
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
  const res = await call('POST', route.messages(c), {
    retry: 'rate-limit',
    body: { messaging_product: 'whatsapp', recipient_type: 'individual', to, type, [type]: media, ...ctx(quoted) },
  });
  return sentKey(jid, res);
}

/** Mensagem com modelo aprovado (obrigatória fora da janela de 24 horas). components segue o formato da Meta. */
export async function sendTemplate(jid, { name, language = 'pt_BR', components } = {}) {
  const c = cfg();
  const res = await call('POST', route.messages(c), {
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
  if (c.id === 'meta' && !c.wabaId) throw new MetaError('WA_META_WABA_ID não configurado', { code: 'sem-waba' });
  const res = await call('GET', route.templates(c));
  const list = c.id === 'd360' ? res?.waba_templates : res?.data;
  return (list || []).map((t) => ({ name: t.name, status: t.status, category: t.category, language: t.language }));
}

/** Qualidade e limite de envio do número (só a Meta informa; a 360dialog não expõe isto neste canal). */
export async function getPhoneInfo() {
  const c = cfg();
  if (c.id === 'd360') return null;
  return call('GET', route.probe(c));
}

/** Marca como lida (a Meta marca também as anteriores da conversa). */
export async function markRead(keys = []) {
  const last = [...keys].reverse().find((k) => k?.id && !k.fromMe);
  if (!last || !configured()) return;
  const c = cfg();
  await call('POST', route.messages(c), { retry: 'rate-limit', body: { messaging_product: 'whatsapp', status: 'read', message_id: last.id } });
}

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'video/mp4': 'mp4', 'video/3gpp': '3gp', 'application/pdf': 'pdf' };
/** Baixa uma mídia recebida para data/media. Devolve o nome do arquivo. */
export async function downloadMedia(mediaId, mime, messageId) {
  const c = cfg();
  const info = await call('GET', route.mediaInfo(c, mediaId));
  if (!info?.url) throw new MetaError('O provedor não devolveu o endereço da mídia', { code: 'sem-url' });
  let target = info.url;
  if (c.id === 'd360') { // a 360dialog manda trocar o endereço da Meta pelo dela (o link vale 5 minutos)
    const u = new URL(info.url);
    target = `${c.base}${u.pathname}${u.search}`;
  }
  const res = await fetch(target, { headers: authHeaders(c), signal: AbortSignal.timeout(30000) });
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
/**
 * Confere as credenciais com uma chamada de LEITURA. Não altera o estado nem avisa o painel:
 * pode ser usada antes de ligar o canal (homologação).
 */
export async function check(id = profileId()) {
  const missing = missingConfig(id);
  if (!configured(id)) return { ok: false, kind: 'configuracao', detail: 'não configurado', missing };
  try {
    const c = cfg(id);
    const res = await call('GET', route.probe(c), { id });
    return id === 'd360'
      ? { ok: true, webhookUrl: res?.url || null, missing }
      : { ok: true, me: res?.display_phone_number || null, quality: res?.quality_rating || null, tier: res?.messaging_limit_tier || null, name: res?.verified_name || null, missing };
  } catch (err) {
    const auth = err.code === 190 || err.status === 401 || err.status === 403;
    return { ok: false, kind: auth ? 'autenticacao' : 'provedor', status: err.status || 0, code: err.code ?? null, detail: err.code === 190 ? 'token expirado ou inválido' : err.message, expired: err.code === 190, missing };
  }
}

export async function start() {
  const id = profileId();
  if (!configured(id)) { setState({ status: 'desconectado', me: null, detail: 'não configurado', provider: id, check: null }); return state; }
  const r = await check(id);
  const stamp = { at: Math.floor(Date.now() / 1000), ok: r.ok, kind: r.kind || null, status: r.status || 0, code: r.code ?? null };
  if (r.ok) setState({ status: 'conectado', me: r.me || null, detail: null, quality: r.quality || null, tier: r.tier || null, webhookUrl: r.webhookUrl || null, provider: id, auth: null, check: stamp });
  else setState({ status: 'desconectado', me: null, detail: r.detail, provider: id, auth: r.kind === 'autenticacao' ? (r.expired ? 'expirado' : 'recusada') : null, check: stamp });
  return state;
}
export async function stop() { setState({ status: 'desconectado', detail: 'parado' }); }
