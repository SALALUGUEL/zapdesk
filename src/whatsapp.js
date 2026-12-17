import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  normalizeMessageContent,
  getContentType,
  downloadMediaMessage,
  jidNormalizedUser,
  isPnUser,
  isLidUser,
  isJidGroup,
  isJidBroadcast,
  isJidStatusBroadcast,
  proto,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { setGlobalDispatcher, EnvHttpProxyAgent } from 'undici';
import pino from 'pino';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, getSetting } from './db.js';
import { bus, recordMessage, importHistoryMessage, registrarGrupos } from './chats.js';
import { isWebChat, webSend } from './webchat.js';
import { db } from './db.js';
import { useSafeAuthState } from './wa-auth.js';
import { registroSaude, hooksDeLog } from './saude-whatsapp.js';
import { logIntegration } from './core/integracoes-log.js';

const AUTH_DIR = path.join(DATA_DIR, 'whatsapp-auth');
const MEDIA_DIR = path.join(DATA_DIR, 'media');
// Se o servidor estiver atrás de um proxy (HTTPS_PROXY), a conexão passa por ele
const PROXY = process.env.HTTPS_PROXY || process.env.https_proxy;
const proxyAgent = PROXY ? new HttpsProxyAgent(PROXY) : undefined; // conexão do WhatsApp
if (PROXY) setGlobalDispatcher(new EnvHttpProxyAgent()); // download/envio de fotos, áudios e arquivos
const logger = pino({ level: process.env.WA_LOG_LEVEL || 'warn', hooks: hooksDeLog(registroSaude) }); // conta falhas de descriptografia (relatório de saúde)

let sock = null;
let state = { status: 'desconectado', qr: null, me: null };
const contactNames = new Map(); // nomes dos contatos vindos do histórico
let historyImported = 0;
const sentCache = new Map(); // usado pelo WhatsApp para reenviar mensagens que falharam

function setState(patch) {
  state = { ...state, ...patch };
  bus.emit('wa:status', state);
}
export const getState = () => state;

// Mensagens enviadas ficam guardadas no banco por 7 dias: quando o celular de alguém não
// consegue abrir a mensagem ("Aguardando mensagem"), o WhatsApp pede de novo e reenviamos —
// mesmo que o ZapDesk tenha sido reiniciado/atualizado nesse meio-tempo.
db.exec('CREATE TABLE IF NOT EXISTS wa_sent (id TEXT PRIMARY KEY, msg BLOB NOT NULL, ts INTEGER NOT NULL)');
const pruneSent = () => db.prepare('DELETE FROM wa_sent WHERE ts < ?').run(Math.floor(Date.now() / 1000) - 7 * 86400);
pruneSent();
setInterval(pruneSent, 6 * 3600 * 1000).unref();
function rememberSent(msg) {
  if (!msg?.key?.id || !msg.message) return;
  sentCache.set(msg.key.id, msg.message);
  if (sentCache.size > 1000) sentCache.delete(sentCache.keys().next().value);
  try {
    db.prepare('INSERT OR REPLACE INTO wa_sent (id, msg, ts) VALUES (?, ?, ?)')
      .run(msg.key.id, Buffer.from(proto.Message.encode(msg.message).finish()), Math.floor(Date.now() / 1000));
  } catch (err) { logger.warn({ err }, 'falha ao guardar mensagem enviada'); }
}
function sentMessage(id) {
  if (sentCache.has(id)) return sentCache.get(id);
  const row = db.prepare('SELECT msg FROM wa_sent WHERE id = ?').get(id);
  if (!row) return undefined;
  try { return proto.Message.decode(row.msg); } catch { return undefined; }
}
/**
 * "Reenvia a chave" do grupo: na próxima mensagem, todos os celulares do grupo recebem a chave
 * de novo. Resolve quem trocou/reinstalou o celular e parou de receber as mensagens do grupo.
 */
export async function resetGroupKeys(jid) {
  requireConnected();
  if (!isJidGroup(jid)) throw new Error('Esta conversa não é um grupo');
  await sock.authState.keys.set({ 'sender-key-memory': { [jid]: null } });
}

let authStore = null;
let stopping = false;
let reconnectTimer = null;
const CLOSE_REASON = {
  401: 'o aparelho foi desconectado pelo celular (Aparelhos conectados) ou a sessão ficou inválida',
  403: 'o WhatsApp bloqueou o acesso deste número',
  408: 'a internet do servidor caiu por um tempo',
  428: 'a conexão caiu',
  440: 'o WhatsApp Web foi aberto em outro lugar com esta mesma sessão',
  500: 'sessão com problema',
  515: 'reinício normal pedido pelo WhatsApp',
};
/** Guarda a sessão antiga ao lado (em vez de apagar) — ajuda a entender o que aconteceu. */
function retireAuth() {
  if (!fs.existsSync(AUTH_DIR)) return;
  const dest = `${AUTH_DIR}.old-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  try { fs.renameSync(AUTH_DIR, dest); } catch { fs.rmSync(AUTH_DIR, { recursive: true, force: true }); return; }
  // fica só com as 3 mais recentes
  const parent = path.dirname(AUTH_DIR);
  const olds = fs.readdirSync(parent).filter((f) => f.startsWith(`${path.basename(AUTH_DIR)}.old-`)).sort();
  for (const f of olds.slice(0, -3)) fs.rmSync(path.join(parent, f), { recursive: true, force: true });
}

export function markStatus(id, status) {
  bus.emit('wa:ack', { id, status }); // recibo para a caixa de saída (src/encaminhamento.js)
  const row = db.prepare('SELECT chat_id, status FROM messages WHERE id = ? AND from_me = 1').get(id);
  if (!row || (row.status || 0) >= status) return;
  db.prepare('UPDATE messages SET status = ?, send_error = NULL WHERE id = ?').run(status, id);
  bus.emit('msg-status', { messageId: id, chatId: row.chat_id, status });
}
const SEND_ERRORS = {
  463: 'o WhatsApp recusou: sessão com este contato desatualizada',
  479: 'o WhatsApp recusou a mensagem (sessão do aparelho desatualizada)',
  421: 'o número da empresa está temporariamente limitado pelo WhatsApp',
  403: 'sem permissão para mandar para este contato/grupo',
  404: 'contato não encontrado no WhatsApp',
};
export function markSendError(id, code) {
  bus.emit('wa:ack', { id, status: -1, code }); // recusa: a caixa de saída decide se tenta de novo
  const row = db.prepare('SELECT chat_id, status FROM messages WHERE id = ? AND from_me = 1').get(id);
  if (!row || (row.status || 0) >= 3) return; // já foi entregue: ignora
  const msg = `${SEND_ERRORS[code] || 'o WhatsApp não aceitou a mensagem'}${code ? ` (código ${code})` : ''}`;
  logger.warn({ id, code }, 'mensagem recusada pelo WhatsApp');
  db.prepare('UPDATE messages SET status = -1, send_error = ? WHERE id = ?').run(msg, id);
  bus.emit('msg-status', { messageId: id, chatId: row.chat_id, status: -1, error: msg });
}

/** Desliga com calma (antes de reiniciar o servidor): termina de gravar a sessão. */
export async function stopWhatsApp() {
  stopping = true;
  clearTimeout(reconnectTimer);
  try { sock?.end(undefined); } catch { /* já fechado */ }
  await authStore?.flush();
}

export async function startWhatsApp() {
  if (stopping) return;
  fs.mkdirSync(AUTH_DIR, { recursive: true });
  authStore = await useSafeAuthState(AUTH_DIR, logger);
  const { state: auth, saveCreds } = authStore;

  let version;
  try {
    ({ version } = await fetchLatestBaileysVersion());
  } catch {
    /* usa a versão embutida na biblioteca */
  }

  setState({ status: 'conectando', qr: null });
  sock = makeWASocket({
    auth,
    version,
    logger,
    agent: proxyAgent,
    fetchAgent: proxyAgent, // envio de arquivos
    emitOwnEvents: false, // as mensagens enviadas pelo painel são gravadas por nós mesmos
    markOnlineOnConnect: false, // o celular continua recebendo notificações
    syncFullHistory: true, // ao conectar, o WhatsApp manda as conversas antigas (importadas como fechadas)
    getMessage: async (key) => sentMessage(key.id),
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (u) => {
    if (u.qr) {
      setState({ status: 'aguardando_qr', qr: await QRCode.toDataURL(u.qr) });
    }
    if (u.connection === 'open') {
      setState({ status: 'conectado', qr: null, me: sock.user?.id?.split(':')[0] || null });
      registroSaude.abriu();
      logIntegration(1, 'whatsapp', true, 'Conectado'); // M23: Central de integrações (nunca lança erro)
      authStore.backupCreds().catch((err) => logger.warn({ err }, 'falha ao copiar a sessão'));
      // Depois de reiniciar, manda a chave dos grupos de novo para todos (quem trocou de celular volta a receber).
      // A mesma lista de grupos vai para o painel e para Setores (sincronizarGrupos).
      try {
        const groups = Object.keys((await sincronizarGrupos()) || {});
        if (groups.length) await sock.authState.keys.set({ 'sender-key-memory': Object.fromEntries(groups.map((g) => [g, null])) });
      } catch (err) { logger.warn({ err }, 'falha ao renovar chaves dos grupos'); }
    }
    if (u.connection === 'close') {
      if (stopping) return; // servidor desligando: não reconecta
      const code = u.lastDisconnect?.error?.output?.statusCode;
      const lastClose = { code: code || null, reason: CLOSE_REASON[code] || u.lastDisconnect?.error?.message || 'desconhecido', at: Math.floor(Date.now() / 1000) };
      registroSaude.queda(lastClose);
      // M23: Central de integrações. O reinício normal pedido pelo WhatsApp (515) não é erro.
      logIntegration(1, 'whatsapp', code === DisconnectReason.restartRequired, `Desconectou: ${lastClose.reason}${code ? ` (código ${code})` : ''}`);
      logger.warn({ code, err: u.lastDisconnect?.error?.message }, 'WhatsApp desconectou');
      await authStore.flush().catch(() => {});
      if (code === DisconnectReason.loggedOut) {
        // Desconectado pelo celular: guarda a sessão antiga e gera novo QR
        retireAuth();
        setState({ status: 'desconectado', qr: null, me: null, lastClose });
      } else {
        setState({ status: 'reconectando', qr: null, lastClose });
      }
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => startWhatsApp().catch((e) => logger.error(e)), code === DisconnectReason.loggedOut ? 1000 : 3000);
    }
  });

  // Histórico: chega em lotes logo depois de ler o QR Code
  sock.ev.on('messaging-history.set', async ({ contacts = [], chats = [], messages = [] }) => {
    for (const c of contacts) {
      const n = c.name || c.notify || c.verifiedName;
      if (n && c.id) contactNames.set(jidNormalizedUser(c.id), n);
    }
    for (const c of chats) if (c.name && c.id) contactNames.set(jidNormalizedUser(c.id), c.name);
    let count = 0;
    for (const msg of messages) {
      try {
        if (await handleIncoming(msg, { history: true })) count++;
      } catch (err) {
        logger.error({ err }, 'erro ao importar histórico');
      }
    }
    if (count) {
      historyImported += count;
      logger.warn(`Histórico: ${count} mensagens importadas (total ${historyImported})`);
      setState({ history: historyImported });
    }
  });

  // Tiques das mensagens enviadas (enviada / entregue / lida pelo cliente)
  sock.ev.on('messages.update', (updates) => {
    for (const { key, update } of updates) {
      if (!key?.fromMe || update?.status == null) continue;
      if (update.status === 0) { markSendError(key.id, update.messageStubParameters?.[0]); continue; } // WhatsApp recusou
      markStatus(key.id, update.status);
    }
  });
  // Confirmação do servidor do WhatsApp (✓): a biblioteca não avisa quando dá certo, só quando dá erro
  sock.ws.on('CB:ack,class:message', (node) => {
    const { id, error } = node.attrs || {};
    if (!id) return;
    if (error) markSendError(id, error);
    else markStatus(id, 2);
  });

  sock.ev.on('messages.upsert', async ({ messages }) => {
    for (const msg of messages) {
      try {
        await handleIncoming(msg);
      } catch (err) {
        logger.error({ err }, 'erro ao processar mensagem');
      }
    }
  });
}

export async function logoutWhatsApp() {
  try {
    await sock?.logout();
  } catch {
    retireAuth();
  }
}

/** Descobre o ID da conversa e o telefone (o WhatsApp às vezes usa IDs "LID" no lugar do número). */
async function resolveContact(key) {
  let pn = [key.remoteJid, key.remoteJidAlt].find((j) => j && isPnUser(j));
  if (!pn && isLidUser(key.remoteJid)) {
    try {
      pn = await sock.signalRepository?.lidMapping?.getPNForLID(key.remoteJid);
    } catch {
      /* sem mapeamento ainda */
    }
  }
  const chatId = jidNormalizedUser(pn || key.remoteJid);
  const phone = pn ? jidNormalizedUser(pn).split('@')[0] : null;
  return { chatId, phone };
}

function mimeExt(mime = '') {
  const sub = mime.split(';')[0].split('/')[1] || 'bin';
  return { jpeg: 'jpg', 'ogg': 'ogg', mpeg: 'mp3', quicktime: 'mov', plain: 'txt' }[sub] || sub.replace(/[^a-z0-9]/gi, '').slice(0, 8);
}

async function handleIncoming(msg, { history = false } = {}) {
  const jid = msg.key?.remoteJid;
  if (!jid || !msg.message) return;
  const isGroup = isJidGroup(jid);
  if (isGroup && getSetting('include_groups') !== '1') return;
  if (isJidBroadcast(jid) || isJidStatusBroadcast(jid) || jid.endsWith('@newsletter')) return;

  const content = normalizeMessageContent(msg.message);
  const ctype = getContentType(content);
  if (!ctype) return;

  let type = 'other';
  let body = null;
  let contacts = null;
  let mediaName = null;
  let media = null;

  switch (ctype) {
    case 'conversation':
      type = 'text'; body = content.conversation; break;
    case 'extendedTextMessage':
      type = 'text'; body = content.extendedTextMessage.text; break;
    case 'imageMessage':
      type = 'image'; body = content.imageMessage.caption || null; media = content.imageMessage; break;
    case 'videoMessage':
      type = content.videoMessage.gifPlayback ? 'gif' : 'video'; body = content.videoMessage.caption || null; media = content.videoMessage; break;
    case 'ptvMessage': // vídeo redondinho (recado em vídeo)
      type = 'video'; media = content.ptvMessage; break;
    case 'audioMessage':
      type = 'audio'; media = content.audioMessage; break;
    case 'documentMessage':
      type = 'document'; body = content.documentMessage.caption || null;
      mediaName = content.documentMessage.fileName || 'arquivo'; media = content.documentMessage; break;
    case 'stickerMessage':
      type = 'sticker'; media = content.stickerMessage; break;
    case 'locationMessage': {
      const l = content.locationMessage;
      type = 'text'; body = `📍 Localização: https://maps.google.com/?q=${l.degreesLatitude},${l.degreesLongitude}`; break;
    }
    case 'contactMessage':
    case 'contactsArrayMessage': {
      const list = ctype === 'contactMessage' ? [content.contactMessage] : (content.contactsArrayMessage.contacts || []);
      const cards = list.map(parseVcard).filter((c) => c.name || c.phones.length);
      type = 'contact';
      body = cards.length ? cards.map((c) => `👤 ${c.name || 'Contato'}${c.phones[0] ? ` · +${c.phones[0]}` : ''}`).join('\n') : '👤 Contato';
      contacts = JSON.stringify(cards);
      break;
    }
    case 'reactionMessage': {
      // Reação (👍❤️😂…) numa mensagem: mostra junto da mensagem original
      const r = content.reactionMessage;
      const target = r?.key?.id;
      if (target && !history) {
        const changed = db.prepare('UPDATE messages SET reaction = ? WHERE id = ?').run(r.text || null, target).changes;
        if (changed) bus.emit('reaction', { messageId: target, chatId: db.prepare('SELECT chat_id FROM messages WHERE id = ?').get(target)?.chat_id, reaction: r.text || null });
      }
      return;
    }
    case 'protocolMessage': {
      // Cliente apagou (REVOKE = 0) ou editou (MESSAGE_EDIT = 14) uma mensagem
      const pm = content.protocolMessage;
      const target = pm?.key?.id;
      if (!target || history) return;
      const row = db.prepare('SELECT chat_id FROM messages WHERE id = ?').get(target);
      if (!row) return;
      if (pm.type === 0) {
        db.prepare("UPDATE messages SET deleted = CASE WHEN from_me = 1 THEN 1 ELSE 2 END WHERE id = ? AND IFNULL(deleted, 0) = 0").run(target);
      } else if (pm.type === 14 && pm.editedMessage) {
        const em = normalizeMessageContent(pm.editedMessage);
        const text = em?.conversation || em?.extendedTextMessage?.text || em?.imageMessage?.caption || em?.videoMessage?.caption || em?.documentMessage?.caption;
        if (text == null) return;
        db.prepare('UPDATE messages SET body = ?, edited_at = ? WHERE id = ?').run(text, Math.floor(Date.now() / 1000), target);
      } else return;
      bus.emit('msg-update', { chatId: row.chat_id, message: db.prepare('SELECT m.*, u.name AS user_name FROM messages m LEFT JOIN users u ON u.id = m.user_id WHERE m.id = ?').get(target) });
      return;
    }
    case 'senderKeyDistributionMessage':
    case 'messageContextInfo':
      return; // reações, apagadas, etc. — ignoradas nesta versão
    default:
      type = 'other'; body = `[${ctype}]`;
  }

  let mediaFile = null;
  let downloadFailed = false;
  if (media && !history) { // histórico: não baixa fotos/áudios antigos (economiza espaço)
    rememberMedia(msg);
    try {
      mediaFile = await downloadTo(msg, media);
    } catch (err) {
      downloadFailed = true;
      logger.warn({ err: err?.message }, 'falha ao baixar mídia (vai tentar de novo)');
    }
  }

  // Mensagem citada (respondendo a outra)
  const ctx = content[ctype]?.contextInfo;
  let quotedId = null;
  let quotedBody = null;
  if (ctx?.stanzaId) {
    quotedId = ctx.stanzaId;
    const q = normalizeMessageContent(ctx.quotedMessage);
    quotedBody = (q?.conversation || q?.extendedTextMessage?.text || q?.imageMessage?.caption || q?.videoMessage?.caption
      || q?.documentMessage?.fileName || (q?.imageMessage ? '📷 Imagem' : q?.audioMessage ? '🎤 Áudio' : q ? 'Mensagem' : '') || '').slice(0, 300);
  }
  const fromMe = !!msg.key.fromMe;
  let chatId, phone, name = null, author = null;
  if (isGroup) {
    chatId = jid;
    phone = null;
    name = await groupName(jid);
    author = fromMe ? null : msg.pushName || null;
  } else {
    ({ chatId, phone } = await resolveContact(msg.key));
    // Conversa com o supervisor (alertas da fiscalização) não entra no painel
    if (getSetting('sup_enabled') === '1' && chatId === getSetting('sup_jid')) return;
    name = fromMe ? null : msg.pushName || null;
    if (history) name = contactNames.get(chatId) || contactNames.get(jidNormalizedUser(msg.key.remoteJid)) || name;
  }
  if (history) {
    return importHistoryMessage({
      chatId, phone, name,
      message: {
        id: msg.key.id, from_me: fromMe ? 1 : 0, type, body, media_file: null, media_name: mediaName,
        author, quoted_id: quotedId, quoted_body: quotedBody, ts: Number(msg.messageTimestamp) || 0,
      },
    });
  }
  recordMessage({
    chatId,
    phone,
    name,
    incoming: !fromMe,
    message: {
      id: msg.key.id,
      from_me: fromMe ? 1 : 0,
      type,
      body,
      media_file: mediaFile,
      media_name: mediaName,
      contacts,
      author,
      quoted_id: quotedId,
      quoted_body: quotedBody,
      ts: Number(msg.messageTimestamp) || Math.floor(Date.now() / 1000),
    },
  });
  if (downloadFailed) retryDownload(msg.key.id);
}

// ---------- baixar fotos/áudios/arquivos recebidos (com novas tentativas) ----------
// A mensagem original fica guardada 7 dias para poder baixar de novo se a primeira tentativa
// falhar (internet oscilou, servidor reiniciando…) ou se a pessoa clicar em "Baixar de novo".
db.exec('CREATE TABLE IF NOT EXISTS wa_media (id TEXT PRIMARY KEY, msg BLOB NOT NULL, ts INTEGER NOT NULL)');
db.prepare('DELETE FROM wa_media WHERE ts < ?').run(Math.floor(Date.now() / 1000) - 7 * 86400);
function rememberMedia(msg) {
  try {
    db.prepare('INSERT OR REPLACE INTO wa_media (id, msg, ts) VALUES (?, ?, ?)')
      .run(msg.key.id, Buffer.from(proto.WebMessageInfo.encode(msg).finish()), Math.floor(Date.now() / 1000));
  } catch (err) { logger.warn({ err: err?.message }, 'falha ao guardar mensagem com mídia'); }
}
async function downloadTo(msg, media) {
  const buffer = await downloadMediaMessage(msg, 'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage });
  if (!buffer?.length) throw new Error('arquivo vazio');
  const file = `${msg.key.id.replace(/[^a-zA-Z0-9_-]/g, '')}.${mimeExt(media.mimetype)}`;
  fs.writeFileSync(path.join(MEDIA_DIR, file), buffer);
  return file;
}
/** Baixa de novo a mídia de uma mensagem recebida. Devolve a mensagem atualizada. */
export async function redownload(id) {
  requireConnected();
  const row = db.prepare('SELECT msg FROM wa_media WHERE id = ?').get(id);
  if (!row) throw new Error('Não dá mais para baixar este arquivo (passou de 7 dias ou chegou antes desta função existir). Peça para o cliente mandar de novo.');
  const msg = proto.WebMessageInfo.decode(row.msg);
  const content = normalizeMessageContent(msg.message);
  const media = content?.[getContentType(content)];
  const file = await downloadTo(msg, media);
  db.prepare('UPDATE messages SET media_file = ? WHERE id = ?').run(file, id);
  const message = db.prepare('SELECT m.*, u.name AS user_name FROM messages m LEFT JOIN users u ON u.id = m.user_id WHERE m.id = ?').get(id);
  if (message) bus.emit('msg-update', { chatId: message.chat_id, message });
  return message;
}
function retryDownload(id, attempt = 0) {
  const waits = [15, 60, 300]; // segundos
  if (attempt >= waits.length) return;
  setTimeout(async () => {
    try {
      if (db.prepare('SELECT media_file FROM messages WHERE id = ?').get(id)?.media_file) return;
      await redownload(id);
      logger.warn({ id }, 'mídia baixada na nova tentativa');
    } catch { retryDownload(id, attempt + 1); }
  }, waits[attempt] * 1000).unref();
}

const groupNames = new Map();
async function groupName(jid) {
  if (!groupNames.has(jid)) {
    try {
      groupNames.set(jid, `👥 ${(await sock.groupMetadata(jid)).subject}`);
    } catch {
      return null;
    }
  }
  return groupNames.get(jid);
}

/**
 * Lista os grupos da conta direto do WhatsApp e grava no painel e na lista dos setores.
 * Não espera mensagem chegar: antes, um grupo só aparecia depois da primeira mensagem que o ZapDesk conseguia ler.
 */
export async function sincronizarGrupos() {
  if (!sock || state.status !== 'conectado') return null;
  const grupos = await sock.groupFetchAllParticipating();
  for (const [jid, g] of Object.entries(grupos || {})) groupNames.set(jid, `👥 ${g?.subject || 'Grupo sem nome'}`);
  registrarGrupos(grupos);
  return grupos;
}
// A lista também se atualiza sozinha a cada hora (grupo novo em que a conta entrou, grupo renomeado)
setInterval(() => {
  sincronizarGrupos().catch((err) => logger.warn({ err: err?.message }, 'não deu para atualizar a lista de grupos'));
}, 60 * 60 * 1000).unref();

function requireConnected() {
  if (!sock || state.status !== 'conectado') throw new Error('WhatsApp não está conectado');
}

/** Envia texto; quoted = { id, from_me, body } da mensagem citada (opcional). */
export async function sendText(jid, text, quoted) {
  if (isWebChat(jid)) return webSend(jid); // chat do site: o visitante busca a mensagem gravada
  requireConnected();
  const options = quoted
    ? { quoted: { key: { remoteJid: jid, id: quoted.id, fromMe: !!quoted.from_me }, message: { conversation: quoted.body || '' } } }
    : undefined;
  const sent = await sock.sendMessage(jid, { text }, options);
  rememberSent(sent);
  return sent;
}

/** Envia arquivo já salvo em data/media. */
export async function sendMedia(jid, { file, mime, name, caption, quoted }) {
  if (isWebChat(jid)) return webSend(jid);
  requireConnected();
  const buffer = fs.readFileSync(path.join(MEDIA_DIR, file));
  let content;
  if (mime.startsWith('image/')) content = { image: buffer, caption, mimetype: mime };
  else if (mime.startsWith('video/')) content = { video: buffer, caption, mimetype: mime };
  else if (mime.startsWith('audio/')) content = { audio: buffer, mimetype: mime };
  else content = { document: buffer, mimetype: mime, fileName: name, caption };
  const options = quoted ? { quoted: { key: { remoteJid: jid, id: quoted.id, fromMe: !!quoted.from_me }, message: { conversation: quoted.body || '' } } } : undefined;
  const sent = await sock.sendMessage(jid, content, options);
  rememberSent(sent);
  return sent;
}

// ---------- cartões de contato (vCard) ----------
function parseVcard(c) {
  const v = String(c?.vcard || '');
  const fn = (/^FN[^:]*:(.*)$/m.exec(v) || [])[1]?.trim();
  const phones = [];
  for (const line of v.split(/\r?\n/)) {
    if (!/^(item\d+\.)?TEL/i.test(line)) continue;
    const waid = (/waid=(\d+)/i.exec(line) || [])[1];
    const num = waid || line.split(':').pop().replace(/\D/g, '');
    if (num && !phones.includes(num)) phones.push(num);
  }
  return { name: fn || c?.displayName || '', phones };
}
const fmtIntl = (d) => (d.startsWith('55') && d.length >= 12 ? `+55 ${d.slice(2, 4)} ${d.slice(4, -4)}-${d.slice(-4)}` : `+${d}`);
function buildVcard({ name, phone }) {
  const safe = String(name || phone).replace(/[\r\n;]/g, ' ').trim();
  return `BEGIN:VCARD\nVERSION:3.0\nFN:${safe}\nN:;${safe};;;\nTEL;type=CELL;type=VOICE;waid=${phone}:${fmtIntl(phone)}\nEND:VCARD`;
}
/** Envia um ou mais cartões de contato. people = [{ name, phone (só dígitos com DDI) }] */
export async function sendContacts(jid, people) {
  if (isWebChat(jid)) return webSend(jid);
  requireConnected();
  const contacts = people.map((p) => ({ displayName: p.name || p.phone, vcard: buildVcard(p) }));
  const displayName = people.length === 1 ? (people[0].name || people[0].phone) : `${people.length} contatos`;
  const sent = await sock.sendMessage(jid, { contacts: { displayName, contacts } });
  rememberSent(sent);
  return sent;
}

/** Apaga para todos uma mensagem enviada pela empresa (o WhatsApp só deixa até ~2 dias depois). */
export async function deleteForEveryone(jid, id) {
  if (isWebChat(jid)) return; // o visitante deixa de ver na próxima atualização
  requireConnected();
  await sock.sendMessage(jid, { delete: { remoteJid: jid, fromMe: true, id } });
}
/** Edita o texto de uma mensagem enviada pela empresa (o WhatsApp só deixa até 15 minutos depois). */
export async function editMessage(jid, id, text) {
  if (isWebChat(jid)) return;
  requireConnected();
  await sock.sendMessage(jid, { text, edit: { remoteJid: jid, fromMe: true, id } });
}

/** Busca a foto de perfil do contato e guarda em data/media (null se ele esconde a foto). */
export async function fetchAvatar(chatId) {
  if (isWebChat(chatId)) return null;
  if (!sock || state.status !== 'conectado') return undefined;
  let url = null;
  try { url = await sock.profilePictureUrl(chatId, 'image'); } catch { url = null; }
  const now = Math.floor(Date.now() / 1000);
  if (!url) {
    db.prepare('UPDATE chats SET avatar = NULL, avatar_at = ? WHERE id = ?').run(now, chatId);
    return null;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`foto: HTTP ${res.status}`);
  const file = `av-${chatId.replace(/[^a-zA-Z0-9]/g, '')}.jpg`;
  fs.writeFileSync(path.join(MEDIA_DIR, file), Buffer.from(await res.arrayBuffer()));
  db.prepare('UPDATE chats SET avatar = ?, avatar_at = ? WHERE id = ?').run(`${file}?v=${now}`, now, chatId);
  return file;
}

/** Marca mensagens do cliente como lidas no WhatsApp (✓✓ azul no celular dele). */
export async function markRead(keys) {
  keys = keys.filter((k) => !isWebChat(k.remoteJid));
  if (!sock || state.status !== 'conectado' || !keys.length) return;
  await sock.readMessages(keys);
}

/** Confere se o número tem WhatsApp e devolve o ID correto (resolve o 9º dígito). */
export async function checkNumber(digits) {
  requireConnected();
  const [result] = await sock.onWhatsApp(`${digits}@s.whatsapp.net`);
  if (!result?.exists) return null;
  return jidNormalizedUser(result.jid);
}

/** Alternativa ao QR Code: gera um código de 8 letras para digitar no celular. */
export async function requestPairingCode(digits) {
  if (!sock || state.status !== 'aguardando_qr') throw new Error('Aguarde o status "Ler QR Code" para gerar o código');
  return sock.requestPairingCode(digits);
}

/** Lista os grupos de que o número participa. */
export async function listGroups() {
  requireConnected();
  const groups = await sock.groupFetchAllParticipating();
  return Object.values(groups).map((g) => ({ id: g.id, name: g.subject, size: g.participants?.length || 0, me_admin: g.participants?.some((p) => isMe(p) && p.admin) || false }))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

// ---------- membros dos grupos do WhatsApp ----------
const bare = (j) => String(j || '').split('@')[0].split(':')[0];
function isMe(p) {
  const mine = [sock?.user?.id, sock?.user?.lid].filter(Boolean).map(bare);
  return [p.id, p.lid, p.phoneNumber, p.jid].filter(Boolean).some((j) => mine.includes(bare(j)));
}
/** Telefone do participante (os grupos novos às vezes só mostram um código interno "@lid"). */
function participantPhone(p) {
  const pn = [p.phoneNumber, p.jid, p.id].find((j) => j && String(j).endsWith('@s.whatsapp.net'));
  return pn ? bare(pn) : null;
}
export async function groupInfo(jid) {
  requireConnected();
  if (!isJidGroup(jid)) throw new Error('Esta conversa não é um grupo');
  const g = await sock.groupMetadata(jid);
  groupNames.set(jid, `👥 ${g.subject}`);
  const names = db.prepare('SELECT id, phone, name FROM chats WHERE phone IS NOT NULL').all();
  const byPhone = new Map(names.map((c) => [c.phone, c.name]));
  return {
    id: g.id, name: g.subject, desc: g.desc || '', owner: g.owner || null,
    me_admin: g.participants.some((p) => isMe(p) && p.admin),
    participants: g.participants.map((p) => {
      const phone = participantPhone(p);
      return { id: p.id, phone, name: (phone && byPhone.get(phone)) || p.notify || p.name || null, admin: p.admin || null, me: isMe(p) };
    }).sort((a, b) => (b.admin ? 1 : 0) - (a.admin ? 1 : 0) || String(a.name || a.phone || '').localeCompare(String(b.name || b.phone || ''), 'pt-BR')),
  };
}
const GROUP_ERRORS = {
  403: 'a pessoa não permite ser adicionada por quem não é contato dela',
  408: 'a pessoa saiu do grupo há pouco tempo',
  409: 'já está no grupo',
  401: 'a pessoa bloqueou o número da empresa',
  404: 'número não encontrado',
  500: 'o grupo está cheio',
};
/**
 * Adiciona / remove / promove participantes. `people` = números (só dígitos) ou ids de participantes.
 * Quem não puder ser adicionado direto (privacidade) recebe o link de convite no privado, se inviteOnFail.
 */
export async function groupParticipants(jid, people, action, { inviteOnFail = true } = {}) {
  requireConnected();
  if (!isJidGroup(jid)) throw new Error('Esta conversa não é um grupo');
  if (!['add', 'remove', 'promote', 'demote'].includes(action)) throw new Error('Ação inválida');
  const meta = await sock.groupMetadata(jid);
  if (!meta.participants.some((p) => isMe(p) && p.admin)) throw new Error('O número da empresa precisa ser administrador do grupo para fazer isso');
  const results = [];
  const targets = [];
  for (const raw of people) {
    const s = String(raw || '').trim();
    if (!s) continue;
    if (s.includes('@')) { targets.push({ input: s, jid: s }); continue; }
    let digits = s.replace(/\D/g, '');
    if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
    if (digits.length < 12) { results.push({ input: s, ok: false, error: 'número incompleto (coloque o DDD)' }); continue; }
    const [r] = await sock.onWhatsApp(`${digits}@s.whatsapp.net`);
    if (!r?.exists) { results.push({ input: s, ok: false, error: 'este número não tem WhatsApp' }); continue; }
    targets.push({ input: s, jid: jidNormalizedUser(r.jid) });
  }
  if (targets.length) {
    const res = await sock.groupParticipantsUpdate(jid, targets.map((x) => x.jid), action);
    let inviteCode = null;
    for (const tg of targets) {
      const r = res.find((x) => bare(x.jid) === bare(tg.jid)) || res[targets.indexOf(tg)] || {};
      const code = Number(r.status || 200);
      if (code === 200) { results.push({ input: tg.input, ok: true }); continue; }
      const item = { input: tg.input, ok: false, error: GROUP_ERRORS[code] || `não foi possível (código ${code})` };
      if (action === 'add' && code === 403 && inviteOnFail && tg.jid.endsWith('@s.whatsapp.net')) {
        try {
          inviteCode ||= await sock.groupInviteCode(jid);
          await sock.sendMessage(tg.jid, { text: `Olá! Você foi convidado para o grupo *${meta.subject}*. Toque no link para entrar:\nhttps://chat.whatsapp.com/${inviteCode}` });
          item.invited = true;
        } catch { /* sem convite */ }
      }
      results.push(item);
    }
  }
  return results;
}
/** Link de convite do grupo (para copiar e mandar). */
export async function groupInviteLink(jid) {
  requireConnected();
  return `https://chat.whatsapp.com/${await sock.groupInviteCode(jid)}`;
}
