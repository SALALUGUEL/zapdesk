import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR, getSetting, setSetting } from '../db.js';

// Credenciais do canal oficial. Ordem de prioridade: variável de ambiente (.env do servidor) e, se não houver,
// o valor cadastrado no painel, guardado CIFRADO (AES-256-GCM) no banco. O valor nunca volta para a tela nem vai
// para o log. A chave mestra vem de ZAPDESK_SECRET_KEY ou de um arquivo 0600 criado em data/.

export const NOMES = [
  'WA_META_ACCESS_TOKEN', 'WA_META_PHONE_NUMBER_ID', 'WA_META_WABA_ID', 'WA_META_APP_SECRET', 'WA_META_VERIFY_TOKEN',
  'WA_D360_API_KEY', 'WA_D360_WEBHOOK_SECRET',
  'TELNYX_API_KEY', 'TELNYX_PUBLIC_KEY', 'TELNYX_WHATSAPP_NUMBER', 'TELNYX_WABA_ID', 'PUBLIC_URL',
];
const PUBLICOS = new Set(['PUBLIC_URL', 'TELNYX_WHATSAPP_NUMBER']); // não são segredos: a tela pode mostrá-los

let master = null;
function masterKey() {
  if (master) return master;
  if (process.env.ZAPDESK_SECRET_KEY) { master = crypto.createHash('sha256').update(process.env.ZAPDESK_SECRET_KEY).digest(); return master; }
  const file = path.join(DATA_DIR, '.secret-key');
  try { master = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'hex'); } catch { master = null; }
  if (!master || master.length !== 32) {
    master = crypto.randomBytes(32);
    fs.writeFileSync(file, master.toString('hex'), { mode: 0o600 });
  }
  return master;
}

export function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', masterKey(), iv);
  const ct = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), ct.toString('base64')].join(':');
}
export function decrypt(blob) {
  try {
    const [v, iv, tag, ct] = String(blob).split(':');
    if (v !== 'v1') return '';
    const d = crypto.createDecipheriv('aes-256-gcm', masterKey(), Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
  } catch { return ''; }
}

const key = (nome) => `cred_${nome}`;
/** Valor da credencial: ambiente primeiro, depois o cadastrado no painel. */
export function cred(nome) {
  if (process.env[nome]) return process.env[nome];
  if (!NOMES.includes(nome)) return '';
  const blob = getSetting(key(nome));
  return blob ? decrypt(blob) : '';
}

export function salvarCred(nome, valor) {
  if (!NOMES.includes(nome)) throw new Error('Credencial desconhecida');
  const v = String(valor ?? '').trim();
  if (!v || v.length > 4000 || /[\r\n]/.test(v)) throw new Error('Valor inválido');
  setSetting(key(nome), encrypt(v));
}
export function removerCred(nome) {
  if (!NOMES.includes(nome)) throw new Error('Credencial desconhecida');
  setSetting(key(nome), '');
}

/** Estado de cada credencial, sem revelar segredos. */
export function listarCreds() {
  return NOMES.map((nome) => {
    const env = !!process.env[nome];
    const painel = !!getSetting(key(nome));
    return { nome, configurado: env || painel, origem: env ? 'servidor' : painel ? 'painel' : null, valor: PUBLICOS.has(nome) && (env || painel) ? cred(nome) : null };
  });
}
