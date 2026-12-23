// E-mail de saída (SMTP) — usado para mandar o código de acesso do portal por e-mail.
// Configurado em Ajustes › Portal do site › "E-mail para códigos". A senha fica cifrada no banco
// (mesma chave dos documentos do CRM) e nunca volta para a tela: o painel só sabe se ela existe.
import nodemailer from 'nodemailer';
import { getSetting, setSetting } from '../db.js';
import { encrypt, decrypt } from './docs-crypto.js'; // 116: mesma cifra de src/crm/documents.js, sem importar o CRM
import { isEmail, ValidationError } from './validate.js';
import { logIntegration } from './integracoes-log.js';
import { vaultGet, vaultSet, vaultRevoke, vaultStatus } from './cofre-instalacao.js';
import { montarEmail } from './mailer-marca.js'; // frente 173: versão HTML com a marca SAL
import { nomeMarca } from './dados-empresa-214.js'; // 214 (P-211c): nome do remetente de partida

const AAD = 'smtp_pass';
let transport = null; // recriado quando os ajustes mudam
let fake = null;       // testes

export function _setMailer(fn) { fake = fn; transport = null; }

/** Senha no lugar antigo (ajuste `smtp_pass`, cifrado). Lida só como fallback e pela migração 116. */
export function legacyPass() {
  const v = getSetting('smtp_pass');
  if (!v) return '';
  try { return decrypt(Buffer.from(v, 'base64'), AAD).toString('utf8'); } catch { return ''; }
}
// 116: a senha fica no cofre da Central de integrações; sem linha no cofre (ou ilegível), lê o lugar antigo.
export function readPass() { // só módulos do servidor (nenhuma rota devolve)
  const v = vaultGet('email_smtp', 'password');
  if (v.estado === 'ok') return v.valor;
  if (v.estado === 'revogada') return '';
  return legacyPass();
}
/** Onde está a senha, sem o valor (Central de integrações). */
export const passStatus = () => vaultStatus('email_smtp', 'password', { legacySet: !!getSetting('smtp_pass') });

export function mailSettings() {
  const port = Number(getSetting('smtp_port') || 465);
  return {
    host: getSetting('smtp_host') || '', port, secure: (getSetting('smtp_secure') ?? (port === 465 ? '1' : '0')) === '1',
    user: getSetting('smtp_user') || '', from: getSetting('smtp_from') || '', from_name: getSetting('smtp_from_name') || nomeMarca(1),
    has_password: passStatus().configured,
    html_marca: getSetting('smtp_html_marca') !== '0', // 173: versão HTML com o logo SAL (padrão ligado)
  };
}

export const mailConfigured = () => {
  if (fake) return true;
  const s = mailSettings();
  return !!(s.host && s.from && (!s.user || s.has_password));
};

export function saveMailSettings(b = {}, userId = null) {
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
  if (b.html_marca !== undefined) setSetting('smtp_html_marca', b.html_marca ? '1' : '0'); // 173
  if (b.from_name !== undefined) setSetting('smtp_from_name', String(b.from_name || '').replace(/[\r\n"<>]/g, '').trim().slice(0, 80));
  // senha: vazio = mantém a atual; clear_password = apaga
  // 116: grava/apaga no cofre e limpa o lugar antigo.
  if (b.clear_password) { vaultRevoke('email_smtp', 'password', userId, 'Senha do SMTP'); setSetting('smtp_pass', ''); }
  else if (b.password) {
    if (vaultSet('email_smtp', 'password', String(b.password), userId, 'Senha do SMTP')) setSetting('smtp_pass', '');
    else setSetting('smtp_pass', encrypt(Buffer.from(String(b.password), 'utf8'), AAD).toString('base64')); // sem cofre: como antes
  }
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

// 106: anexos opcionais (retrocompatível: quem não passa `attachments` manda o mesmo e-mail de antes).
export const MAX_ATTACHMENTS = 5;
export const MAX_ATTACHMENTS_BYTES = 10 * 1024 * 1024; // soma dos anexos (servidores costumam recusar acima de ~10-25 MB)
/** Confere e normaliza os anexos: [{ filename, content: Buffer, contentType? }]. Lança ValidationError em português. */
export function cleanAttachments(list) {
  if (list == null) return null;
  if (!Array.isArray(list)) throw new ValidationError('ANEXO_INVALIDO', 'Anexos inválidos');
  if (!list.length) return null;
  if (list.length > MAX_ATTACHMENTS) throw new ValidationError('ANEXO_INVALIDO', `No máximo ${MAX_ATTACHMENTS} anexos por e-mail`);
  let total = 0;
  const out = list.map((a) => {
    const content = Buffer.isBuffer(a?.content) ? a.content : (typeof a?.content === 'string' ? Buffer.from(a.content, 'utf8') : null);
    if (!content) throw new ValidationError('ANEXO_INVALIDO', 'Anexo sem conteúdo');
    const filename = String(a.filename || 'anexo').replace(/[\r\n"\\/<>:*?|]+/g, '_').trim().slice(0, 120) || 'anexo';
    const contentType = /^[a-z]+\/[a-z0-9.+-]+$/i.test(String(a.contentType || '')) ? String(a.contentType) : 'application/octet-stream';
    total += content.length;
    return { filename, content, contentType };
  });
  if (total > MAX_ATTACHMENTS_BYTES) throw new ValidationError('ANEXO_GRANDE', 'Os anexos passam de 10 MB');
  return out;
}

/**
 * Monta a mensagem que vai ao SMTP (opções do nodemailer). 173: com a marca SAL ligada e remetente/empresa SAL, sai
 * em multipart/alternative — o MESMO texto + uma versão HTML simples com o logo oficial (PNG por cid). Sem a marca
 * (desligada nos ajustes, empresa ≠ 1 ou Pantanal no remetente/emissor), sai só o texto, como antes.
 * 172 (P-68): remetente com nome próprio ("Compras — SAL"), resposta e cópia para o e-mail do setor (opcionais).
 */
const extrasEnvio = ({ fromName, replyTo, cc } = {}) => ({ ...(fromName ? { fromName: String(fromName).slice(0, 80) } : {}), ...(replyTo && isEmail(replyTo) ? { replyTo } : {}), ...(cc && isEmail(cc) ? { cc } : {}) });
export function buildMessage({ to, subject, text, attachments, companyId = 1, emissor = [], fromName, replyTo, cc }) {
  const files = cleanAttachments(attachments);
  const s = mailSettings();
  const extra = extrasEnvio({ fromName, replyTo, cc });
  const nome = extra.fromName || s.from_name;
  const m = montarEmail({ text, companyId, emissor: [nome, s.from, ...[].concat(emissor || [])], ligado: s.html_marca, rodape: s.from_name, nomeEmissor: [].concat(emissor || []).filter(Boolean)[0] || '' }); // 179: emissor de outra marca com logo próprio sai com o logo dele
  const all = [...(files || []), ...m.inline];
  return { from: { name: nome, address: s.from }, to, subject, text: m.text, ...(m.html ? { html: m.html } : {}), ...(extra.replyTo ? { replyTo: extra.replyTo } : {}), ...(extra.cc ? { cc: extra.cc } : {}), ...(all.length ? { attachments: all } : {}) };
}

/**
 * Envia um e-mail (texto; com a marca SAL também em HTML) com anexos opcionais. Lança erro em português se não der.
 * `companyId`/`emissor` (opcionais): empresa e nomes de quem emite (ex.: razão social do CNPJ) — Pantanal fica sem a marca SAL.
 * `fromName`/`replyTo`/`cc` (opcionais, 172): nome do remetente e e-mail do setor.
 */
export async function sendMail({ to, subject, text, attachments, companyId = 1, emissor = [], fromName, replyTo, cc }) {
  if (!isEmail(to)) throw new ValidationError('EMAIL_INVALIDO', 'E-mail de destino inválido');
  const files = cleanAttachments(attachments);
  const extra = extrasEnvio({ fromName, replyTo, cc });
  if (fake) {
    const message = buildMessage({ to, subject, text, attachments, companyId, emissor, fromName, replyTo, cc });
    return fake(files ? { to, subject, text, attachments: files, ...extra } : { to, subject, text, ...extra }, message); // 173: 2º argumento = mensagem montada
  }
  if (!mailConfigured()) throw Object.assign(new Error('O envio de e-mail não está configurado (Ajustes › Portal do site).'), { code: 'EMAIL_DESLIGADO' });
  try {
    await getTransport().sendMail(buildMessage({ to, subject, text, attachments, companyId, emissor, fromName, replyTo, cc }));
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
