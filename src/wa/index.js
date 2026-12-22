import { getSetting } from '../db.js';
import { isWebChat } from '../webchat.js';
import * as baileys from '../whatsapp.js';
import * as cloud from './cloud.js';
import * as telnyx from './telnyx.js';
import * as social from '../social/index.js';

const meta = new Proxy({}, { get: (_, k) => (getSetting('wa_provider') === 'telnyx' ? telnyx : cloud)[k] });

// Ponto único de acesso ao WhatsApp. O resto do sistema importa DAQUI e não conhece o provedor.
//
// Provedor ativo = configuração `wa_provider`:
//   (vazio) ou 'baileys' : conexão atual (padrão; nada muda)
//   'meta'               : API oficial (Cloud API direto na Meta)
//   'd360'               : API oficial via 360dialog (mesma lógica, outro perfil em cloud.js)
//   'telnyx'             : API oficial via Telnyx, sem mensalidade (telnyx.js)
//
// Tudo o que ainda não foi levado para o provedor oficial continua sendo o do Baileys (reexportado abaixo).
// Conversas do chat do site (@web) nunca passam pelo provedor oficial.

export * from '../whatsapp.js';
export { UnsupportedByProvider, MetaError } from './cloud.js';

export const activeProvider = () => { const p = getSetting('wa_provider'); return p === 'meta' || p === 'd360' || p === 'telnyx' ? p : 'baileys'; };
const oficial = () => activeProvider() !== 'baileys';

export const capabilities = () => (oficial() ? meta.capabilities() : {
  text: true, media: true, templates: false, readReceipts: true, groups: true, numberCheck: true,
  editMessage: true, deleteForEveryone: true, pairingCode: true, history: true,
});

export const getState = () => (oficial() ? meta.getState() : baileys.getState());
export const startWhatsApp = () => (oficial() ? meta.start() : baileys.startWhatsApp());
export const stopWhatsApp = () => (oficial() ? meta.stop() : baileys.stopWhatsApp());

export function sendText(jid, text, quoted) {
  if (social.isSocialChat(jid)) return social.sendText(jid, text);
  if (!oficial() || isWebChat(jid)) return baileys.sendText(jid, text, quoted);
  return meta.sendText(jid, text, quoted);
}
export function sendMedia(jid, opts) {
  if (social.isSocialChat(jid)) return social.sendMedia(jid, opts);
  if (!oficial() || isWebChat(jid)) return baileys.sendMedia(jid, opts);
  return meta.sendMedia(jid, opts);
}
export function markRead(keys) {
  const ks = (keys || []).filter((k) => !social.isSocialChat(k.remoteJid)); // Instagram/Messenger não têm recibo de leitura
  return oficial() ? meta.markRead(ks.filter((k) => !isWebChat(k.remoteJid)).map((k) => ({ id: k.id, fromMe: k.fromMe }))) : baileys.markRead(ks);
}
/** Mensagem com modelo aprovado (só no provedor oficial). */
export function sendTemplate(jid, tpl) {
  if (!oficial()) throw new cloud.UnsupportedByProvider('modelos de mensagem');
  return meta.sendTemplate(jid, tpl);
}
export function checkNumber(digits) {
  if (!oficial()) return baileys.checkNumber(digits);
  // A Cloud API não consulta se o número tem WhatsApp: devolve o endereço e o envio mostra o resultado real.
  const d = String(digits || '').replace(/\D/g, '');
  return Promise.resolve(d.length >= 8 ? `${d}@s.whatsapp.net` : null);
}
