// ---------------------------------------------------------------------------
// Verificação em duas etapas (2FA) da equipe — Missão M20.
//  - OPCIONAL por pessoa: cada um liga para si no menu do perfil (🔐 Segurança). Vem DESLIGADA para todos.
//  - Quem NÃO ligou entra exatamente como antes (usuário e senha). Nada muda no login dessas pessoas.
//  - TOTP (RFC 6238): HMAC-SHA1, passo de 30 s, 6 dígitos, aceita ±1 passo (relógio do celular adiantado/
//    atrasado). Só node:crypto, sem biblioteca nova. Um código já usado não vale de novo (último passo guardado).
//  - O segredo (base32) fica CIFRADO no banco com a mesma chave dos documentos (encrypt/decrypt de
//    src/crm/documents.js). Os 10 códigos de recuperação ficam só como hash (SHA-256 com sal), cada um vale 1 vez.
//  - Tentativas erradas: 5 em 15 min bloqueiam a verificação por 15 min (só a da pessoa, não a senha).
//  - O administrador pode ZERAR a 2FA de outra pessoa (perdeu o celular), digitando a PRÓPRIA senha e confirmando;
//    fica na auditoria. A empresa pode EXIGIR 2FA (dos administradores ou de todos).
//  DECISÃO DO DONO (dez/2026, migração 082): a regra PADRÃO passou a ser "Exigir dos administradores" para quem
//    ainda não tinha escolhido (quem escolheu explicitamente mantém). Quem a regra alcança e ainda não tem 2FA:
//    o LOGIN leva à CONFIGURAÇÃO OBRIGATÓRIA (QR/segredo → confirmar código → códigos de recuperação) e só então
//    abre a sessão. Carência curta, contada e auditada: dá para ADIAR no máximo GRACE_MAX vezes, todas dentro de
//    GRACE_DAYS dias desde o 1º adiamento; esgotado, só entra configurando. Ninguém fica trancado (a configuração
//    acontece na própria tela de login), mas também ninguém pula para sempre.
//  VÁLVULA DE EMERGÊNCIA: ZAPDESK_2FA_EMERGENCIA_OFF=1 no ambiente SUSPENDE a exigência (não desliga a 2FA de
//    quem já tem): aviso no log ao subir e a cada login que passou por causa dela, com registro na auditoria.
//  O login do Lion/automações (tokens) e o do portal de clientes/motoristas não passam por aqui: nada muda neles.
// Documentação: docs/COMPLIANCE.md
// ---------------------------------------------------------------------------
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { db } from '../db.js';
import { encrypt, decrypt } from '../crm/documents.js';
import { audit, companySetting, setCompanySetting } from './tenancy.js';
import { ValidationError } from './validate.js';

export const STEP_SECONDS = 30;
export const DIGITS = 6;
export const WINDOW = 1;
export const MAX_FAILS = 5;
export const LOCK_SECONDS = 15 * 60;
export const RECOVERY_COUNT = 10;
export const ISSUER = 'ZapDesk SAL';
export const POLICIES = { '': 'Não exigir (cada pessoa decide)', admins: 'Exigir dos administradores', todos: 'Exigir de toda a equipe' };
/** Regra para a empresa que nunca escolheu (decisão do dono, dez/2026). */
export const DEFAULT_POLICY = 'admins';
/** Carência: adiar a configuração obrigatória no máximo 3 vezes, dentro de 7 dias desde o 1º adiamento. */
export const GRACE_MAX = 3;
export const GRACE_DAYS = 7;
export const EMERGENCY_ENV = 'ZAPDESK_2FA_EMERGENCIA_OFF';
/** Válvula de emergência ligada? (suspende só a EXIGÊNCIA; quem tem 2FA continua precisando do código) */
export const emergencyOff = () => String(process.env[EMERGENCY_ENV] || '').trim() === '1';
if (emergencyOff()) console.warn(`⚠️  ${EMERGENCY_ENV}=1: a EXIGÊNCIA de verificação em duas etapas está SUSPENSA (válvula de emergência). Quem já tem 2FA continua usando. Tire a variável assim que resolver.`);

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const hasTable = () => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user_2fa'").get();

// ============================================================== base32 (RFC 4648, sem "=")
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Encode(buf) {
  let bits = 0; let value = 0; let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(str) {
  const s = String(str || '').toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0; let value = 0; const out = [];
  for (const ch of s) {
    const i = B32.indexOf(ch);
    if (i < 0) throw fail('SEGREDO_INVALIDO', 'Segredo inválido');
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

// ============================================================== HOTP / TOTP
/** HOTP (RFC 4226) com HMAC-SHA1 e truncamento dinâmico. */
export function hotp(key, counter, digits = DIGITS) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', key).update(msg).digest();
  const off = h[h.length - 1] & 0x0f;
  const bin = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}
/** Número do passo de 30 s para um instante (em ms). */
export const timeStep = (ms = Date.now()) => Math.floor(ms / 1000 / STEP_SECONDS);
/** TOTP (RFC 6238) do instante `ms`. */
export const totp = (key, ms = Date.now(), digits = DIGITS) => hotp(key, timeStep(ms), digits);
/**
 * Confere um código TOTP com janela ±window. Devolve { step } do passo que bateu, { replay: true } se o código
 * só bate num passo já usado (≤ lastStep), ou null.
 */
export function matchTotp(key, code, { ms = Date.now(), window = WINDOW, lastStep = 0 } = {}) {
  const c = String(code || '').replace(/\D/g, '');
  if (c.length !== DIGITS) return null;
  const cur = timeStep(ms);
  let replay = false;
  for (let d = -window; d <= window; d++) {
    const step = cur + d;
    const expected = Buffer.from(hotp(key, step));
    if (crypto.timingSafeEqual(expected, Buffer.from(c))) {
      if (step <= lastStep) { replay = true; continue; }
      return { step };
    }
  }
  return replay ? { replay: true } : null;
}
export function otpauthUri(secretB32, account) {
  const label = encodeURIComponent(`${ISSUER}:${account}`);
  return `otpauth://totp/${label}?secret=${secretB32}&issuer=${encodeURIComponent(ISSUER)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
}

// ============================================================== armazenamento
const aad = (userId) => `2fa:${userId}`;
const seal = (userId, keyBuf) => encrypt(keyBuf, aad(userId)).toString('base64');
const unseal = (userId, b64) => decrypt(Buffer.from(b64, 'base64'), aad(userId));
const row = (userId) => (hasTable() ? db.prepare('SELECT * FROM user_2fa WHERE user_id = ?').get(Number(userId)) : null);
function ensureRow(user) {
  db.prepare('INSERT OR IGNORE INTO user_2fa (user_id, company_id, updated_at) VALUES (?, ?, ?)').run(user.id, Number(user.company_id) || 1, now());
  return row(user.id);
}

/** A pessoa ligou a 2FA? Qualquer erro (tabela ainda não criada) = não ligou: o login segue como sempre. */
export function isEnabled(userId) {
  try { return !!row(userId)?.enabled; } catch { return false; }
}

// ---------- tentativas erradas ----------
function lockedFor(r) { return r?.locked_until && r.locked_until > now() ? r.locked_until - now() : 0; }
function registerFail(userId) {
  const r = row(userId); const t = now();
  const fresh = !r.fail_first_at || t - r.fail_first_at > LOCK_SECONDS;
  const count = fresh ? 1 : r.fail_count + 1;
  const locked = count >= MAX_FAILS ? t + LOCK_SECONDS : null;
  db.prepare('UPDATE user_2fa SET fail_count = ?, fail_first_at = ?, locked_until = ?, updated_at = ? WHERE user_id = ?')
    .run(locked ? 0 : count, locked ? null : (fresh ? t : r.fail_first_at), locked, t, userId);
  return { count, locked: !!locked, left: Math.max(0, MAX_FAILS - count) };
}
function resetFails(userId) { db.prepare('UPDATE user_2fa SET fail_count = 0, fail_first_at = NULL, locked_until = NULL, updated_at = ? WHERE user_id = ?').run(now(), userId); }
const lockError = (secs) => fail('2FA_BLOQUEADO', `Muitas tentativas com código errado. Por segurança, aguarde ${Math.max(1, Math.ceil(secs / 60))} min e tente de novo (ou peça ao administrador para zerar a sua verificação em duas etapas).`, 429);

// ---------- códigos de recuperação ----------
const RC_ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem 0/O/1/I
const normRecovery = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const hashRecovery = (salt, code) => crypto.createHash('sha256').update(`${salt}:${normRecovery(code)}`).digest('hex');
function newRecoveryCodes(userId) {
  const t = now();
  db.prepare('UPDATE user_2fa_recovery SET revoked_at = ? WHERE user_id = ? AND used_at IS NULL AND revoked_at IS NULL').run(t, userId);
  const ins = db.prepare('INSERT INTO user_2fa_recovery (user_id, salt, code_hash, created_at) VALUES (?, ?, ?, ?)');
  const codes = [];
  for (let i = 0; i < RECOVERY_COUNT; i++) {
    let s = ''; for (let j = 0; j < 10; j++) s += RC_ALPHA[crypto.randomInt(RC_ALPHA.length)];
    const code = `${s.slice(0, 5)}-${s.slice(5)}`;
    const salt = crypto.randomBytes(8).toString('hex');
    ins.run(userId, salt, hashRecovery(salt, code), t);
    codes.push(code);
  }
  return codes;
}
const recoveryLeft = (userId) => (hasTable() ? db.prepare('SELECT COUNT(*) AS n FROM user_2fa_recovery WHERE user_id = ? AND used_at IS NULL AND revoked_at IS NULL').get(userId).n : 0);
function useRecovery(userId, code) {
  const n = normRecovery(code);
  if (n.length !== 10) return false;
  for (const r of db.prepare('SELECT id, salt, code_hash FROM user_2fa_recovery WHERE user_id = ? AND used_at IS NULL AND revoked_at IS NULL').all(userId)) {
    if (crypto.timingSafeEqual(Buffer.from(hashRecovery(r.salt, n)), Buffer.from(r.code_hash))) {
      const ok = db.prepare('UPDATE user_2fa_recovery SET used_at = ? WHERE id = ? AND used_at IS NULL').run(now(), r.id).changes === 1;
      return ok;
    }
  }
  return false;
}

/**
 * Confere o segundo fator de quem tem a 2FA ligada: código de 6 dígitos do aplicativo OU um código de recuperação
 * (XXXXX-XXXXX, vale uma vez). Devolve { method: 'totp' | 'recovery' } ou lança erro (com status 401/429).
 */
export function checkCode(userId, code, ms = Date.now()) {
  const r = row(userId);
  if (!r?.enabled) throw fail('2FA_DESLIGADA', 'A verificação em duas etapas não está ligada');
  const lock = lockedFor(r);
  if (lock) throw lockError(lock);
  const raw = String(code || '').trim();
  if (!raw) throw fail('CODIGO_2FA_OBRIGATORIO', 'Digite o código de 6 dígitos do aplicativo autenticador', 401);
  const digits = raw.replace(/\s/g, '');
  if (/^\d{6}$/.test(digits)) {
    const m = matchTotp(unseal(userId, r.secret_enc), digits, { ms, lastStep: r.last_step });
    if (m?.step) {
      db.prepare('UPDATE user_2fa SET last_step = ?, updated_at = ? WHERE user_id = ?').run(m.step, now(), userId);
      resetFails(userId);
      return { method: 'totp' };
    }
    const f = registerFail(userId);
    if (f.locked) throw lockError(LOCK_SECONDS);
    if (m?.replay) throw fail('CODIGO_2FA_REUSADO', 'Este código já foi usado. Espere o aplicativo mostrar o próximo (a cada 30 segundos) e digite o novo.', 401);
    throw fail('CODIGO_2FA_ERRADO', `Código incorreto. Confira se o relógio do celular está certo.${f.left && f.left <= 2 ? ` Restam ${f.left} tentativa(s) antes do bloqueio temporário.` : ''}`, 401);
  }
  if (useRecovery(userId, raw)) {
    resetFails(userId);
    return { method: 'recovery' };
  }
  const f = registerFail(userId);
  if (f.locked) throw lockError(LOCK_SECONDS);
  throw fail('CODIGO_2FA_ERRADO', 'Código incorreto (use os 6 dígitos do aplicativo ou um código de recuperação ainda não usado)', 401);
}

// ---------- carência (adiar a configuração obrigatória) ----------
const hasGraceCols = () => { try { return db.prepare('PRAGMA table_info(user_2fa)').all().some((c) => c.name === 'grace_used'); } catch { return false; } };
/** Quantos adiamentos ainda restam e até quando valem. */
export function graceInfo(userId, t = now()) {
  const r = hasGraceCols() ? row(userId) : null;
  const used = Number(r?.grace_used || 0);
  const first = r?.grace_first_at || null;
  const until = first ? first + GRACE_DAYS * 86400 : null;
  const expired = !!(until && t > until);
  return { max: GRACE_MAX, dias: GRACE_DAYS, usados: used, restantes: expired ? 0 : Math.max(0, GRACE_MAX - used), ate: until, expirou: expired };
}
function useGrace(user, meta) {
  const g = graceInfo(user.id);
  if (!g.restantes) throw fail('ADIAMENTO_ESGOTADO', `Os adiamentos acabaram (${GRACE_MAX} vezes ou ${GRACE_DAYS} dias). Configure a verificação em duas etapas agora para entrar — leva 2 minutos.`, 403);
  ensureRow(user);
  const t = now();
  db.prepare('UPDATE user_2fa SET grace_used = grace_used + 1, grace_first_at = COALESCE(grace_first_at, ?), updated_at = ? WHERE user_id = ?').run(t, t, user.id);
  const after = graceInfo(user.id);
  audit(cidOf(user), who(user), 'seguranca.2fa_adiada', 'user', user.id, { usados: after.usados, restantes: after.restantes, ate: after.ate, ip: meta.ip || null });
  return after;
}
const setupMessage = (user, g, meta) => {
  const quem = getPolicy(cidOf(user)) === 'todos' ? 'de toda a equipe' : 'dos administradores';
  const base = `A empresa exige a verificação em duas etapas ${quem}. Configure agora (leva 2 minutos, com o aplicativo autenticador do celular).`;
  if (meta.context === 'add') return `${base} Entre por esta conta na tela de login para configurar.`;
  return g.restantes ? `${base} Se não der agora, você pode adiar mais ${g.restantes} vez(es)${g.ate ? ' até ' + new Date(g.ate * 1000).toLocaleDateString('pt-BR') : ` (por até ${GRACE_DAYS} dias)`}.` : `${base} Os adiamentos acabaram.`;
};

/**
 * Passo do login (POST /api/login e "Entrar com outra conta").
 *  - Quem NÃO tem 2FA e a regra da empresa não alcança → { ok: true } (o login é exatamente o de sempre).
 *  - Quem tem 2FA → exige `body.code` (6 dígitos ou código de recuperação).
 *  - Quem a regra alcança e ainda não tem 2FA → CONFIGURAÇÃO OBRIGATÓRIA na própria tela de login, sem sessão até
 *    terminar: body.setup = 'iniciar' (gera o segredo; resposta 200 SEM sessão), body.setup_code (confirma, liga e
 *    abre a sessão, devolvendo os códigos de recuperação uma única vez) ou body.adiar (consome 1 adiamento da carência).
 *    Válvula de emergência ligada → entra sem configurar, com aviso no log e na auditoria.
 * Devolve { ok: true, extra? } (abre a sessão) ou { ok: false, status, body } (não abre).
 */
export function loginSecondFactor(user, body = {}, meta = {}) {
  if (!user) return { ok: true };
  if (!isEnabled(user.id)) {
    let required = false;
    try { required = setupRequired(user); } catch { required = false; }
    if (!required) return { ok: true };
    if (emergencyOff()) {
      console.warn(`⚠️  ${EMERGENCY_ENV}=1: ${user.username || `usuário ${user.id}`} entrou sem a verificação em duas etapas exigida pela empresa.`);
      try { audit(cidOf(user), who(user), 'seguranca.2fa_exigencia_suspensa', 'user', user.id, { motivo: `${EMERGENCY_ENV}=1`, ip: meta.ip || null }); } catch { /* auditoria nunca derruba o login */ }
      return { ok: true };
    }
    const actor = { type: 'user', user };
    const g = graceInfo(user.id);
    const setupFail = (err) => ({ ok: false, status: err.status || 400, body: { error: err.message, code: err.code, need_2fa_setup: true, adiar: graceInfo(user.id) } });
    if (meta.context !== 'add') {
      try {
        if (body.setup_code != null && body.setup_code !== '') {
          const r = confirmEnrollment(actor, body.setup_code);
          return { ok: true, extra: { twofa_ligada: true, recovery_codes: r.recovery_codes } };
        }
        if (body.setup === 'iniciar') {
          const s = startEnrollment(actor, body.password);
          return { ok: false, status: 200, body: { need_2fa_setup: true, setup: s, adiar: g } };
        }
        if (body.adiar === true || body.adiar === 'true' || body.adiar === 1 || body.adiar === '1') {
          const after = useGrace(user, meta);
          return { ok: true, extra: { twofa_adiada: true, adiar: after } };
        }
      } catch (err) { return setupFail(err); }
    }
    return { ok: false, status: 403, body: { error: setupMessage(user, g, meta), code: '2FA_CONFIGURAR', need_2fa_setup: true, adiar: g, policy: getPolicy(cidOf(user)) } };
  }
  const code = body.code ?? body.totp ?? '';
  try {
    const r = checkCode(user.id, code);
    if (r.method === 'recovery') {
      audit(Number(user.company_id) || 1, { type: 'user', id: user.id }, 'seguranca.2fa_recuperacao_usada', 'user', user.id, { restantes: recoveryLeft(user.id), ip: meta.ip || null });
    }
    return { ok: true, method: r.method };
  } catch (err) {
    return { ok: false, status: err.status || 401, body: { error: err.message, code: err.code, need_2fa: true } };
  }
}

// ============================================================== autoatendimento (perfil)
function checkPassword(userId, password) {
  const u = db.prepare('SELECT id, password_hash FROM users WHERE id = ? AND active = 1').get(Number(userId));
  if (!u || !password || !bcrypt.compareSync(String(password), u.password_hash)) throw fail('SENHA_ERRADA', 'Senha incorreta', 401);
}
const who = (user) => ({ type: 'user', id: user.id });
const cidOf = (user) => Number(user.company_id) || 1;
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw fail('SEM_PERMISSAO', 'Somente pessoas da equipe usam a verificação em duas etapas', 403);
  return actor.user;
}

/** Regra da empresa. Nunca escolheu (sem registro) → DEFAULT_POLICY; escolheu "Não exigir" ('') → mantém. */
export function getPolicy(companyId) {
  const raw = companySetting(companyId, 'seguranca_2fa_exigir', null);
  const v = raw == null ? DEFAULT_POLICY : String(raw);
  return POLICIES[v] != null ? v : DEFAULT_POLICY;
}
export function setPolicy(companyId, actor, value) {
  const u = human(actor);
  if (u.role !== 'admin') throw fail('SEM_PERMISSAO', 'Só o administrador muda esta regra', 403);
  const v = String(value ?? '');
  if (POLICIES[v] == null) throw fail('VALOR_INVALIDO', 'Opção inválida');
  setCompanySetting(companyId, 'seguranca_2fa_exigir', v);
  audit(companyId, who(u), 'seguranca.2fa_regra', 'company', companyId, { exigir: v || 'nao' });
  return { policy: v, label: POLICIES[v] };
}
/** A regra da empresa alcança esta pessoa? (administrador = role admin ou superadministrador) */
export function policyApplies(user) {
  const p = getPolicy(cidOf(user));
  return p === 'todos' || (p === 'admins' && (user.role === 'admin' || !!user.is_superadmin));
}
/** A regra da empresa pede 2FA desta pessoa e ela ainda não ligou? (o login leva à configuração obrigatória) */
export function setupRequired(user) {
  if (isEnabled(user.id)) return false;
  return policyApplies(user);
}

/** Imagem do QR code (data URL) para o otpauth:// — null se não der para gerar (a chave em texto continua). */
export async function qrDataUrl(uri) {
  try { const QRCode = (await import('qrcode')).default; return await QRCode.toDataURL(uri, { margin: 1, width: 220 }); } catch { return null; }
}

export function status(actor) {
  const u = human(actor);
  const r = row(u.id);
  return {
    enabled: !!r?.enabled, enabled_at: r?.enabled_at || null, pending: !!(r && !r.enabled && r.pending_enc),
    recovery_left: r?.enabled ? recoveryLeft(u.id) : 0, policy: getPolicy(cidOf(u)), policy_label: POLICIES[getPolicy(cidOf(u))],
    setup_required: setupRequired(u), locked_seconds: lockedFor(r),
    adiar: setupRequired(u) ? graceInfo(u.id) : null, emergencia: emergencyOff(),
  };
}

/** 1º passo para ligar: confere a senha e gera um segredo PENDENTE (só vale depois de confirmar com um código). */
export function startEnrollment(actor, password) {
  const u = human(actor);
  if (!hasTable()) throw fail('INDISPONIVEL', 'Atualização do banco pendente', 503);
  const r0 = row(u.id);
  if (r0?.enabled) throw fail('2FA_JA_LIGADA', 'A verificação em duas etapas já está ligada. Para trocar de celular, desligue e ligue de novo.', 409);
  if (lockedFor(r0)) throw lockError(lockedFor(r0));
  try { checkPassword(u.id, password); } catch (err) { if (r0) registerFail(u.id); throw err; }
  ensureRow(u);
  const key = crypto.randomBytes(20);
  db.prepare('UPDATE user_2fa SET pending_enc = ?, pending_at = ?, updated_at = ? WHERE user_id = ?').run(seal(u.id, key), now(), now(), u.id);
  const account = db.prepare('SELECT username FROM users WHERE id = ?').get(u.id)?.username || String(u.id);
  const secret = base32Encode(key);
  return { secret, secret_grouped: secret.match(/.{1,4}/g).join(' '), uri: otpauthUri(secret, account), issuer: ISSUER, account, digits: DIGITS, period: STEP_SECONDS };
}

/** 2º passo: confere um código do aplicativo com o segredo pendente, liga e devolve os 10 códigos de recuperação (uma vez só). */
export function confirmEnrollment(actor, code, ms = Date.now()) {
  const u = human(actor);
  const r = row(u.id);
  if (!r?.pending_enc) throw fail('SEM_CONFIGURACAO', 'Comece de novo: clique em "Ligar" e digite a sua senha', 400);
  if (r.enabled) throw fail('2FA_JA_LIGADA', 'A verificação em duas etapas já está ligada', 409);
  if (lockedFor(r)) throw lockError(lockedFor(r));
  if (r.pending_at && now() - r.pending_at > 30 * 60) throw fail('CONFIGURACAO_EXPIRADA', 'A configuração expirou (30 min). Comece de novo.', 400);
  const key = unseal(u.id, r.pending_enc);
  const m = matchTotp(key, code, { ms, lastStep: 0 });
  if (!m?.step) {
    const f = registerFail(u.id);
    if (f.locked) throw lockError(LOCK_SECONDS);
    throw fail('CODIGO_2FA_ERRADO', 'Código incorreto. Confira se o aplicativo leu o QR code/segredo certo e se o relógio do celular está certo.', 401);
  }
  const t = now();
  let codes;
  db.transaction(() => {
    db.prepare('UPDATE user_2fa SET secret_enc = pending_enc, pending_enc = NULL, pending_at = NULL, enabled = 1, enabled_at = ?, disabled_at = NULL, last_step = ?, fail_count = 0, fail_first_at = NULL, locked_until = NULL, updated_at = ? WHERE user_id = ?')
      .run(t, m.step, t, u.id);
    codes = newRecoveryCodes(u.id);
  })();
  audit(cidOf(u), who(u), 'seguranca.2fa_ligada', 'user', u.id, null);
  return { enabled: true, recovery_codes: codes };
}

function turnOff(userId, t = now()) {
  db.prepare('UPDATE user_2fa SET enabled = 0, secret_enc = NULL, pending_enc = NULL, pending_at = NULL, disabled_at = ?, last_step = 0, fail_count = 0, fail_first_at = NULL, locked_until = NULL, updated_at = ? WHERE user_id = ?').run(t, t, userId);
  db.prepare('UPDATE user_2fa_recovery SET revoked_at = ? WHERE user_id = ? AND used_at IS NULL AND revoked_at IS NULL').run(t, userId);
}

/** Desligar a própria 2FA: senha + código (do aplicativo ou de recuperação). */
export function disable(actor, { password, code } = {}) {
  const u = human(actor);
  const r = row(u.id);
  if (!r?.enabled) throw fail('2FA_DESLIGADA', 'A verificação em duas etapas já está desligada', 409);
  if (lockedFor(r)) throw lockError(lockedFor(r));
  try { checkPassword(u.id, password); } catch (err) { registerFail(u.id); throw err; }
  checkCode(u.id, code);
  turnOff(u.id);
  audit(cidOf(u), who(u), 'seguranca.2fa_desligada', 'user', u.id, null);
  return { enabled: false };
}

/** Gerar novos códigos de recuperação (os antigos deixam de valer): senha + código. */
export function regenerateCodes(actor, { password, code } = {}) {
  const u = human(actor);
  const r = row(u.id);
  if (!r?.enabled) throw fail('2FA_DESLIGADA', 'Ligue a verificação em duas etapas primeiro', 409);
  if (lockedFor(r)) throw lockError(lockedFor(r));
  try { checkPassword(u.id, password); } catch (err) { registerFail(u.id); throw err; }
  checkCode(u.id, code);
  const codes = newRecoveryCodes(u.id);
  audit(cidOf(u), who(u), 'seguranca.2fa_novos_codigos', 'user', u.id, null);
  return { recovery_codes: codes };
}

// ============================================================== administrador
/** Quem da equipe tem 2FA ligada (sem segredo nenhum). */
export function teamStatus(companyId) {
  const t = hasTable();
  return db.prepare(`SELECT u.id, u.name, u.username, u.role${t ? ', f.enabled, f.enabled_at, f.locked_until' : ''} FROM users u
    ${t ? 'LEFT JOIN user_2fa f ON f.user_id = u.id' : ''} WHERE u.active = 1 AND u.company_id = ? ORDER BY u.name`).all(companyId)
    .map((x) => ({ id: x.id, name: x.name, username: x.username, role: x.role, enabled: !!x.enabled, enabled_at: x.enabled_at || null, locked: !!(x.locked_until && x.locked_until > now()), recovery_left: x.enabled ? recoveryLeft(x.id) : 0 }));
}
export function teamCounts(companyId) {
  const list = teamStatus(companyId);
  const on = list.filter((x) => x.enabled).length;
  return { total: list.length, com_2fa: on, pct: list.length ? Math.round((on / list.length) * 100) : 0, admins_sem_2fa: list.filter((x) => x.role === 'admin' && !x.enabled).length };
}

/**
 * Zerar a 2FA de outra pessoa (perdeu/trocou o celular). Só o administrador da mesma empresa, digitando a PRÓPRIA
 * senha e confirmando. Desliga a 2FA e invalida os códigos de recuperação; a pessoa entra só com a senha e liga de novo.
 */
export function adminReset(companyId, actor, targetId, { password, confirm, reason } = {}) {
  const u = human(actor);
  if (u.role !== 'admin') throw fail('SEM_PERMISSAO', 'Só o administrador zera a verificação em duas etapas de outra pessoa', 403);
  if (confirm !== true && confirm !== 'true' && confirm !== 1 && confirm !== '1') throw fail('CONFIRMACAO_OBRIGATORIA', 'Confirme que quer zerar a verificação em duas etapas desta pessoa', 400);
  checkPassword(u.id, password);
  const target = db.prepare('SELECT id, name, company_id FROM users WHERE id = ?').get(Number(targetId));
  if (!target || (Number(target.company_id) || 1) !== companyId) throw fail('NAO_ENCONTRADO', 'Usuário não encontrado', 404);
  if (target.id === u.id) throw fail('USE_SEU_PERFIL', 'Para a sua própria conta, use 🔐 Segurança no seu perfil', 400);
  const r = row(target.id);
  if (!r?.enabled && !r?.pending_enc && !r?.locked_until) throw fail('2FA_DESLIGADA', 'Esta pessoa não tem a verificação em duas etapas ligada', 409);
  turnOff(target.id);
  audit(companyId, who(u), 'seguranca.2fa_zerada_pelo_admin', 'user', target.id, { alvo: target.name, motivo: String(reason || '').slice(0, 200) || null });
  return { ok: true, user_id: target.id, enabled: false };
}
