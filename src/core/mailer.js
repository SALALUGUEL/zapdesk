// E-mail de saída (SMTP) — usado para mandar o código de acesso do portal por e-mail.
// Configurado em Ajustes › Portal do site › "E-mail para códigos". A senha fica cifrada no banco
// (mesma chave dos documentos do CRM) e nunca volta para a tela: o painel só sabe se ela existe.
import nodemailer from 'nodemailer';
import { getSetting, setSetting } from '../db.js';
import { encrypt, decrypt } from '../crm/documents.js';
import { isEmail, ValidationError } from './validate.js';
import { logIntegration } from './integracoes-log.js';

const AAD = 'smtp_pass';
let transport = null; // recriado quando os ajustes mudam
let fake = null;       // testes

export function _setMailer(fn) { fake = fn; transport = null; }

function readPass() {
  const v = getSetting('smtp_pass');
  if (!v) return '';
  try { return decrypt(Buffer.from(v, 'base64'), AAD).toString('utf8'); } catch { return ''; }
}

export function mailSettings() {
  const port = Number(getSetting('smtp_port') || 465);
  return {
    host: getSetting('smtp_host') || '', port, secure: (getSetting('smtp_secure') ?? (port === 465 ? '1' : '0')) === '1',
    user: getSetting('smtp_user') || '', from: getSetting('smtp_from') || '', from_name: getSetting('smtp_from_name') || 'SAL Aluguel de Carros',
    has_password: !!getSetting('smtp_pass'),
  };
}

export const mailConfigured = () => {
  if (fake) return true;
  const s = mailSettings();
  return !!(s.host && s.from && (!s.user || s.has_password));
};

export function saveMailSettings(b = {}) {
  const host = b.host !== undefined ? String(b.host || '').trim().toLowerCase() : undefined;
  if (host !== undefined) {
    if (host && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) throw new ValidationError('SMTP_HOST', 'Servidor SMTP inválido. Exemplo: email-ssl.com.br');
    setSetting('smtp_host', host);
  }
  if (b.port !== undefined) {
    const p = Number(b.port);
    if (!Number.isInteger(p) || p < 1 || p > 65535) throw new ValidationError('SMTP_PORTA', 'Porta SMTP inválida (normalmente 465 ou 587)');
    setSetting('smtp_port', String(p));
  }
  if (b.secure !== undefined) setSetting('smtp_secure', b.secure ? '1' : '0');
  if (b.user !== undefined) setSetting('smtp_user', String(b.user || '').trim().slice(0, 160));
  if (b.from !== undefined) {
    const f = String(b.from || '').trim().toLowerCase();
    if (f && !isEmail(f)) throw new ValidationError('SMTP_REMETENTE', 'E-mail do remetente inválido');
    setSetting('smtp_from', f);
  }
  if (b.from_name !== undefined) setSetting('smtp_from_name', String(b.from_name || '').replace(/[\r\n"<>]/g, '').trim().slice(0, 80));
  // senha: vazio = mantém a atual; clear_password = apaga
  if (b.clear_password) setSetting('smtp_pass', '');
  else if (b.password) setSetting('smtp_pass', encrypt(Buffer.from(String(b.password), 'utf8'), AAD).toString('base64'));
  transport = null;
  return mailSettings();
}

function getTransport() {
  if (transport) return transport;
  const s = mailSettings();
  transport = nodemailer.createTransport({
    host: s.host, port: s.port, secure: s.secure, requireTLS: !s.secure,
    auth: s.user ? { user: s.user, pass: readPass() } : undefined,
    connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000,
  });
  return transport;
}

/**
 * Só confere a conexão e o login no servidor SMTP (transport.verify()), SEM enviar e-mail. Usa um transporte
 * próprio, descartável, com prazos curtos (Central de integrações › Testar conexão agora). Lança erro em português.
 */
export async function verifyMail(timeoutMs = 10000) {
  if (fake) return { ok: true };
  if (!mailConfigured()) throw Object.assign(new Error('O envio de e-mail não está configurado.'), { code: 'EMAIL_DESLIGADO' });
  const s = mailSettings();
  const t = nodemailer.createTransport({
    host: s.host, port: s.port, secure: s.secure, requireTLS: !s.secure,
    auth: s.user ? { user: s.user, pass: readPass() } : undefined,
    connectionTimeout: timeoutMs, greetingTimeout: timeoutMs, socketTimeout: timeoutMs,
  });
  try {
    await t.verify();
    return { ok: true };
  } catch (err) {
    const m = String(err?.message || err);
    throw new Error(/auth|535|534|credential|password/i.test(m) ? 'O servidor de e-mail recusou o usuário ou a senha.'
      : /ENOTFOUND|EAI_AGAIN/i.test(m) ? 'Servidor SMTP não encontrado. Confira o endereço.'
        : /ETIMEDOUT|ECONNREFUSED|ECONNRESET|timeout/i.test(m) ? 'Não foi possível conectar ao servidor de e-mail (porta bloqueada ou servidor fora do ar).'
          : `Falha ao conferir o servidor de e-mail: ${m.slice(0, 160)}`);
  } finally {
    try { t.close(); } catch { /* nada */ }
  }
}

/** Envia um e-mail de texto simples. Lança erro com mensagem em português se não der. */
export async function sendMail({ to, subject, text }) {
  if (!isEmail(to)) throw new ValidationError('EMAIL_INVALIDO', 'E-mail de destino inválido');
  if (fake) return fake({ to, subject, text });
  if (!mailConfigured()) throw Object.assign(new Error('O envio de e-mail não está configurado (Ajustes › Portal do site).'), { code: 'EMAIL_DESLIGADO' });
  const s = mailSettings();
  try {
    await getTransport().sendMail({ from: { name: s.from_name, address: s.from }, to, subject, text });
  } catch (err) {
    transport = null;
    const m = String(err?.message || err);
    const msg = /auth|535|534|credential|password/i.test(m) ? 'O servidor de e-mail recusou o usuário ou a senha.'
      : /ENOTFOUND|EAI_AGAIN/i.test(m) ? 'Servidor SMTP não encontrado. Confira o endereço.'
        : /ETIMEDOUT|ECONNREFUSED|ECONNRESET|timeout/i.test(m) ? 'Não foi possível conectar ao servidor de e-mail (porta bloqueada ou servidor fora do ar).'
          : `Falha ao enviar e-mail: ${m.slice(0, 200)}`;
    logIntegration(1, 'email_smtp', false, msg); // M23: Central de integrações (sem o destinatário)
    throw Object.assign(new Error(msg), { code: 'EMAIL_FALHOU', detail: m });
  }
  logIntegration(1, 'email_smtp', true, 'E-mail enviado', { dedupe: 3600 });
  return { sent: true };
}
