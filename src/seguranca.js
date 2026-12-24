// ---------------------------------------------------------------------------
// SAL SECURITY + SAL CORE (migração 093): sessões, senhas, perfis de permissão, matriz de acesso, auditoria e
// pedidos LGPD do titular.
//
//  SESSÕES: cada login guarda IP, aparelho (navegador e sistema) e o último uso (sessions.ip, user_agent,
//    last_seen). "Minhas sessões" (menu do nome) lista os aparelhos conectados e encerra um ou todos os outros.
//    O administrador vê as sessões da equipe da empresa e encerra as de alguém. Expiração por INATIVIDADE é
//    configurável por empresa (vem DESLIGADA = comportamento de antes: 30 dias desde o login). Sessão aberta antes
//    da migração (sem last_seen) não expira por inatividade no primeiro uso: o relógio começa ali.
//    sessionAlive() NUNCA lança erro: se algo falhar, a sessão continua valendo (não tranca ninguém).
//  SENHAS: política por empresa — tamanho mínimo (padrão 8), não pode ser igual ao usuário nem uma senha muito
//    comum; vale só quando a senha é CRIADA ou TROCADA (nunca no login: ninguém é trancado por senha antiga).
//    NÃO força trocas periódicas. Bloqueio após tentativas erradas configurável (padrão 5 em 15 min = como antes);
//    o administrador vê quem está bloqueado e DESBLOQUEIA (login_unlocks, auditado).
//  ALERTA DE LOGIN EM APARELHO NOVO: aparelho = navegador + sistema (o IP só vai na mensagem: celular troca de IP o
//    tempo todo). Aparelhos conhecidos ficam em known_devices (semeados com o histórico de logins na migração, para
//    ninguém receber alerta à toa depois da atualização). O primeiro login de uma pessoa não alerta. A mensagem vai
//    pelo WhatsApp do ZapDesk para o celular da PRÓPRIA pessoa (users.phone, o mesmo da 2FA), só se a empresa ligar
//    (vem desligado). Envio é em segundo plano: falha nunca atrapalha o login (fica na auditoria).
//  PERFIS DE PERMISSÃO: modelos prontos (atendente, comercial, financeiro, frota, gestor) e perfis próprios da
//    empresa; "aplicar" troca as permissões avulsas da pessoa pelas do perfil (antes/depois na auditoria).
//    Os modelos são só pontos de partida: o administrador confere antes de aplicar.
//  MATRIZ: usuário × permissão (administrador = todas; padrão do atendente; avulsa), exportável em CSV/XLSX.
//  AUDITORIA: visualizador do audit_log da empresa com filtros (período, pessoa, ação, entidade) e exportação.
//  LGPD — PEDIDOS DO TITULAR (Lei 13.709/2018, art. 18): protocolo, tipo (incisos do art. 18), canal, conferência
//    de identidade, prazo, responsável, resposta e histórico. Prazo LEGAL só para confirmação/acesso completos:
//    "no prazo de até 15 (quinze) dias, contado da data do requerimento do titular" (art. 19, II — fonte:
//    https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm). Para os demais tipos a lei remete a
//    regulamento (art. 18, §5º): o prazo é INTERNO da empresa (padrão 15 dias, configurável) e a tela diz isso.
//    Ações: relatório do titular (o do CRM) e anonimização do cliente (a mesma do CRM: só administrador, com
//    identidade conferida e confirmação). Nada é enviado ao titular pelo sistema.
//  PERMISSÕES: seguranca.ver (auditoria, matriz, sessões da equipe) e lgpd.atender — só pessoas (HUMAN_ONLY).
//    Política, perfis, encerrar sessão de outra pessoa e desbloquear: administrador.
//  RODADA 2 (migração 105): trocar a própria senha exige a senha atual (erro não conta como tentativa de login) e
//    derruba os outros aparelhos; sessão encerrada derruba na hora o socket.io daquela sessão (setSessionKicker);
//    LGPD: portabilidade estruturada (JSON/CSV) e registro de comunicação a quem recebeu os dados (art. 18, § 6º).
// Documentação: docs/SEGURANCA.md
// ---------------------------------------------------------------------------
import express from 'express';
import crypto from 'node:crypto';
import { db } from './db.js';
import { comTeto, levarTeto, comLista, tetoDe } from './core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { migration, hasColumn } from './core/migrate.js';
import { audit, companyOf, companySetting, setCompanySetting } from './core/tenancy.js';
import { PERMISSIONS, HUMAN_ONLY, userPermissions, requirePerm, PermissionError } from './core/permissions.js';
import { ValidationError, isoDate } from './core/validate.js';
import { permNome } from './core/formato-tela.js'; // 202 (P-201c)
import { writeXlsx } from './core/xlsx.js';
import { acaoLegivel, entidadeLegivel, moduloLegivel, detalheItens, detalheTexto, quandoLegivel, registroLegivel } from './core/auditoria-leitura.js'; // 201: leitura comum (só apresentação)

const COOKIE = 'zapdesk_session';
const nowS = () => Math.floor(Date.now() / 1000);
const txt = (v, max = 500) => String(v ?? '').trim().slice(0, max);
const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const hasTable = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const err = (status, code, msg) => Object.assign(new ValidationError(code, msg), { status });

// ------------------------------------------------------------------ aparelho (navegador + sistema)
/** "Chrome no Windows", "Safari no iPhone"… a partir do User-Agent (sem guardar nada além do texto que já vinha). */
export function deviceLabel(ua = '') {
  const s = String(ua || '');
  const os = /iPhone/.test(s) ? 'iPhone' : /iPad/.test(s) ? 'iPad' : /Android/.test(s) ? 'Android' : /Windows/.test(s) ? 'Windows'
    : /Mac OS X|Macintosh/.test(s) ? 'Mac' : /CrOS/.test(s) ? 'Chromebook' : /Linux/.test(s) ? 'Linux' : '';
  const br = /Edg\//.test(s) ? 'Edge' : /OPR\/|Opera/.test(s) ? 'Opera' : /SamsungBrowser/.test(s) ? 'Samsung Internet' : /Firefox\//.test(s) ? 'Firefox'
    : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : /curl|node|undici|okhttp|python/i.test(s) ? 'Programa' : '';
  if (!os && !br) return 'Aparelho desconhecido';
  return `${br || 'Navegador'}${os ? ` no ${os}` : ''}`;
}
const deviceKey = (ua) => hashToken(deviceLabel(ua)).slice(0, 32);

// ------------------------------------------------------------------ migração
migration('093_seguranca', (d) => {
  if (!hasColumn('sessions', 'ip')) d.exec('ALTER TABLE sessions ADD COLUMN ip TEXT');
  if (!hasColumn('sessions', 'user_agent')) d.exec('ALTER TABLE sessions ADD COLUMN user_agent TEXT');
  if (!hasColumn('sessions', 'last_seen')) d.exec('ALTER TABLE sessions ADD COLUMN last_seen INTEGER'); // ms, como created_at
  if (!hasColumn('users', 'perm_profile')) d.exec('ALTER TABLE users ADD COLUMN perm_profile TEXT');
  d.exec(`
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  CREATE TABLE IF NOT EXISTS login_unlocks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    username TEXT NOT NULL,
    by_user INTEGER,
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_login_unlocks ON login_unlocks(username, at);
  CREATE TABLE IF NOT EXISTS known_devices (
    user_id INTEGER NOT NULL,
    device TEXT NOT NULL,
    label TEXT,
    first_at INTEGER NOT NULL,
    last_at INTEGER NOT NULL,
    last_ip TEXT,
    PRIMARY KEY (user_id, device)
  );
  CREATE TABLE IF NOT EXISTS perm_profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    permissions TEXT NOT NULL DEFAULT '[]',
    active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_perm_profiles ON perm_profiles(company_id, active);
  CREATE TABLE IF NOT EXISTS lgpd_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    code TEXT NOT NULL,
    tipo TEXT NOT NULL,
    titular_nome TEXT NOT NULL,
    titular_doc_final TEXT,             -- só os 4 últimos dígitos (conferência); o documento inteiro fica no CRM
    titular_contato TEXT,
    customer_id INTEGER,
    canal TEXT NOT NULL,
    descricao TEXT,
    recebido_em TEXT NOT NULL,          -- AAAA-MM-DD
    prazo TEXT NOT NULL,                -- AAAA-MM-DD
    prazo_base TEXT NOT NULL,           -- legal_art19 | interno
    identidade_conferida INTEGER NOT NULL DEFAULT 0,
    identidade_nota TEXT,
    status TEXT NOT NULL DEFAULT 'recebido',
    responsavel_id INTEGER,
    resposta TEXT,
    concluido_em INTEGER,
    created_by INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (company_id, code)
  );
  CREATE INDEX IF NOT EXISTS idx_lgpd_requests ON lgpd_requests(company_id, status, prazo);
  CREATE TABLE IF NOT EXISTS lgpd_request_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id INTEGER NOT NULL,
    user_id INTEGER,
    kind TEXT NOT NULL,
    note TEXT,
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lgpd_req_ev ON lgpd_request_events(request_id, at);`);
  // Semeia os aparelhos conhecidos com o histórico de logins certos (ninguém recebe alerta à toa depois da atualização)
  const ins = d.prepare(`INSERT INTO known_devices (user_id, device, label, first_at, last_at, last_ip) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, device) DO UPDATE SET last_at = MAX(last_at, excluded.last_at), first_at = MIN(first_at, excluded.first_at)`);
  for (const e of d.prepare('SELECT user_id, user_agent, ip, at FROM login_events WHERE ok = 1 AND user_id IS NOT NULL').iterate()) {
    ins.run(e.user_id, deviceKey(e.user_agent), deviceLabel(e.user_agent), e.at, e.at, e.ip || null);
  }
});

// 105: registro de comunicação aos agentes de tratamento que receberam os dados (LGPD art. 18, § 6º)
migration('105_seguranca_r2', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS lgpd_request_communications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    request_id INTEGER NOT NULL,
    destinatario TEXT NOT NULL,         -- quem recebeu os dados (operador, parceiro, seguradora…)
    procedimento TEXT NOT NULL,         -- correcao | eliminacao | anonimizacao | bloqueio
    situacao TEXT NOT NULL,             -- comunicado | impossivel | esforco_desproporcional
    meio TEXT,                          -- whatsapp | email | carta | telefone | sistema | outro
    comunicado_em TEXT,                 -- AAAA-MM-DD (quando situacao = comunicado)
    justificativa TEXT,                 -- obrigatória quando impossível / esforço desproporcional
    nota TEXT,
    created_by INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lgpd_req_comm ON lgpd_request_communications(company_id, request_id);`);
});

// ------------------------------------------------------------------ política (por empresa)
export const INATIVIDADE_OPCOES = [0, 15, 30, 60, 120, 240, 480, 1440];
const intSetting = (cid, key, def, min, max) => {
  const n = Number(companySetting(cid, key, null));
  return Number.isInteger(n) && n >= min && n <= max ? n : def;
};
export function policy(companyId) {
  const inat = intSetting(companyId, 'seg_inatividade_min', 0, 0, 1440);
  return {
    inatividade_min: INATIVIDADE_OPCOES.includes(inat) ? inat : 0,
    senha_min: intSetting(companyId, 'seg_senha_min', 8, 6, 64),
    tentativas: intSetting(companyId, 'seg_tentativas', 5, 3, 10),
    bloqueio_min: intSetting(companyId, 'seg_bloqueio_min', 15, 5, 60),
    alerta_login: companySetting(companyId, 'seg_alerta_login', '0') === '1',
    lgpd_prazo_interno_dias: intSetting(companyId, 'lgpd_prazo_interno_dias', 15, 1, 90),
  };
}
export function savePolicy(companyId, actor, b = {}) {
  needAdmin(actor);
  const before = policy(companyId);
  const num = (v, min, max, label) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) throw err(400, 'VALOR_INVALIDO', `${label}: de ${min} a ${max}`);
    return n;
  };
  if (b.inatividade_min !== undefined) {
    const n = Number(b.inatividade_min);
    if (!INATIVIDADE_OPCOES.includes(n)) throw err(400, 'VALOR_INVALIDO', 'Inatividade: escolha uma das opções da lista');
    setCompanySetting(companyId, 'seg_inatividade_min', n);
  }
  if (b.senha_min !== undefined) setCompanySetting(companyId, 'seg_senha_min', num(b.senha_min, 6, 64, 'Tamanho mínimo da senha'));
  if (b.tentativas !== undefined) setCompanySetting(companyId, 'seg_tentativas', num(b.tentativas, 3, 10, 'Tentativas antes do bloqueio'));
  if (b.bloqueio_min !== undefined) setCompanySetting(companyId, 'seg_bloqueio_min', num(b.bloqueio_min, 5, 60, 'Minutos de bloqueio'));
  if (b.alerta_login !== undefined) setCompanySetting(companyId, 'seg_alerta_login', b.alerta_login ? '1' : '0');
  if (b.lgpd_prazo_interno_dias !== undefined) setCompanySetting(companyId, 'lgpd_prazo_interno_dias', num(b.lgpd_prazo_interno_dias, 1, 90, 'Prazo interno dos pedidos LGPD (dias)'));
  const after = policy(companyId);
  audit(companyId, { type: 'user', id: actor.user.id }, 'seguranca.politica', 'company', companyId, { antes: before, depois: after });
  return after;
}

// ------------------------------------------------------------------ senha
const COMUNS = new Set(['12345678', '123456789', '1234567890', '12345678910', '87654321', '11111111', '00000000', '88888888', 'senha123', 'senha1234',
  'senhasenha', 'password', 'password1', 'qwerty123', 'qwertyui', 'abc12345', 'abcd1234', 'mudar123', 'trocar123', 'admin123', 'admin1234',
  'iloveyou', 'brasil123', 'zapdesk123', 'cuiaba123']);
/** 176: regras extras da senha NOVA (composição, histórico) registradas por src/sistema-176.js. Vazio = como antes. */
export const passwordRules = [];
/** Confere a senha NOVA (criar/trocar). Lança erro 400 com a explicação. Nunca é chamada no login. */
export function validatePassword(password, { username = '', companyId = 1 } = {}) {
  const p = String(password ?? '');
  const min = policy(companyId).senha_min;
  if (p.length < min) throw err(400, 'SENHA_CURTA', `A senha precisa ter pelo menos ${min} caracteres`);
  if (p.length > 72) throw err(400, 'SENHA_LONGA', 'A senha pode ter no máximo 72 caracteres');
  if (username && p.trim().toLowerCase() === String(username).trim().toLowerCase()) throw err(400, 'SENHA_FRACA', 'A senha não pode ser igual ao usuário');
  if (COMUNS.has(p.toLowerCase()) || /^(.)\1+$/.test(p)) throw err(400, 'SENHA_FRACA', 'Essa senha é muito comum. Escolha outra (uma frase curta funciona bem)');
  for (const regra of passwordRules) regra(p, { username, companyId }); // 176
  return true;
}

// ------------------------------------------------------------------ bloqueio por tentativas
/** Limites de bloqueio da empresa dona do usuário (usuário desconhecido = padrão 5 em 15 min). */
export function lockPolicy(username) {
  try {
    const u = db.prepare('SELECT company_id FROM users WHERE username = ?').get(String(username || ''));
    const p = policy(Number(u?.company_id) || 1);
    return { tentativas: p.tentativas, bloqueio_min: p.bloqueio_min };
  } catch { return { tentativas: 5, bloqueio_min: 15 }; }
}
/** Último desbloqueio feito pelo administrador (segundos) — as falhas antes dele não contam. */
export function lastUnlock(username) {
  try { return db.prepare('SELECT MAX(at) AS t FROM login_unlocks WHERE username = ?').get(String(username || '')).t || 0; } catch { return 0; }
}
function lockedUsers(companyId) {
  const rows = [];
  for (const u of db.prepare('SELECT id, name, username FROM users WHERE company_id = ? AND active = 1').all(companyId)) {
    const lp = lockPolicy(u.username);
    const since = nowS() - lp.bloqueio_min * 60;
    const lastOkId = db.prepare('SELECT MAX(id) AS id FROM login_events WHERE username = ? AND ok = 1').get(u.username).id || 0; // 157: pela ordem do registro (como o login)
    const from = Math.max(since, lastUnlock(u.username));
    const f = db.prepare('SELECT COUNT(*) AS n, MIN(at) AS first FROM login_events WHERE username = ? AND ok = 0 AND at > ? AND id > ?').get(u.username, from, lastOkId);
    if (f.n >= lp.tentativas) rows.push({ user_id: u.id, name: u.name, username: u.username, falhas: f.n, ate: f.first + lp.bloqueio_min * 60 });
  }
  return rows;
}
export function unlockUser(companyId, actor, userId) {
  needAdmin(actor);
  const u = companyUser(companyId, userId);
  db.prepare('INSERT INTO login_unlocks (company_id, username, by_user, at) VALUES (?, ?, ?, ?)').run(companyId, u.username, actor.user.id, nowS());
  audit(companyId, { type: 'user', id: actor.user.id }, 'seguranca.login_desbloqueado', 'user', u.id, {});
  return { ok: true };
}

// ------------------------------------------------------------------ 105: trocar a própria senha
// Errar a senha ATUAL aqui não conta como tentativa de login (não bloqueia a entrada de ninguém): tem um limite
// próprio, só em memória, de 5 erros em 15 minutos por pessoa; depois disso, espera ou pede ao administrador.
const curFails = new Map(); // user_id → [timestamps ms]
const CUR_MAX = 5; const CUR_WIN = 15 * 60000;
export function checkCurrentPassword(user, current, bcrypt) {
  const cid = companyOf(user);
  const list = (curFails.get(user.id) || []).filter((t) => Date.now() - t < CUR_WIN);
  if (list.length >= CUR_MAX) return { ok: false, status: 429, code: 'SENHA_ATUAL_MUITAS', error: 'Muitas tentativas com a senha atual errada. Aguarde 15 minutos ou peça ao administrador para trocar sua senha.' };
  if (!current) return { ok: false, status: 400, code: 'SENHA_ATUAL_OBRIGATORIA', error: 'Para trocar a sua senha, digite também a senha atual' };
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id);
  if (row && bcrypt.compareSync(String(current), row.password_hash)) { curFails.delete(user.id); return { ok: true }; }
  list.push(Date.now()); curFails.set(user.id, list);
  try { audit(cid, { type: 'user', id: user.id }, 'usuario.senha_atual_incorreta', 'user', user.id, { tentativas: list.length }); } catch { /* ignora */ }
  return { ok: false, status: 400, code: 'SENHA_ATUAL_INCORRETA', error: `A senha atual não confere${CUR_MAX - list.length <= 2 ? ` (restam ${CUR_MAX - list.length} tentativa(s))` : ''}` };
}
/** Depois de trocar a própria senha: encerra as OUTRAS sessões (este aparelho continua) e audita. Nunca lança erro. */
export function afterOwnPasswordChange(req) {
  try {
    const cur = currentHash(req) || '';
    const n = db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(req.user.id, cur).changes;
    audit(companyOf(req.user), { type: 'user', id: req.user.id }, 'usuario.senha_trocada', 'user', req.user.id, { outras_sessoes_encerradas: n });
    kick();
    return n;
  } catch { return 0; }
}

// ------------------------------------------------------------------ 105: tempo real derrubado junto com a sessão
// O servidor registra aqui a função que desconecta os sockets cuja sessão deixou de valer (src/server.js).
let sessionKicker = () => 0;
export function setSessionKicker(fn) { sessionKicker = typeof fn === 'function' ? fn : () => 0; }
const kick = () => { try { return sessionKicker(); } catch { return 0; } };

// ------------------------------------------------------------------ sessões
/**
 * A sessão continua valendo? Confere a inatividade (se a empresa ligou) e anota o último uso (no máximo 1 vez por
 * minuto). Sessão vencida por inatividade é apagada. Qualquer erro → true (nunca tranca ninguém por falha aqui).
 */
export function sessionAlive(tokenHash, user, { touch = true } = {}) {
  try {
    const s = db.prepare('SELECT rowid AS id, last_seen FROM sessions WHERE token = ?').get(tokenHash);
    if (!s) return false;
    const ms = Date.now();
    const min = policy(companyOf(user)).inatividade_min;
    if (min > 0 && s.last_seen && ms - s.last_seen > min * 60000) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(tokenHash);
      audit(companyOf(user), { type: 'system' }, 'seguranca.sessao_expirada_inatividade', 'user', user.id, { minutos: min });
      return false;
    }
    if (touch && (!s.last_seen || ms - s.last_seen > 60000)) db.prepare('UPDATE sessions SET last_seen = ? WHERE token = ?').run(ms, tokenHash);
    return true;
  } catch { return true; }
}
/** Anota IP e aparelho numa sessão recém-criada (chamado pelo login). Nunca lança erro. */
export function recordSession(tokenHash, req) {
  try {
    db.prepare('UPDATE sessions SET ip = ?, user_agent = ?, last_seen = ? WHERE token = ?')
      .run(clientIp(req) || null, String(req.headers?.['user-agent'] || '').slice(0, 300) || null, Date.now(), tokenHash);
  } catch { /* colunas ainda não existem: segue */ }
}
const clientIp = (req) => String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || '';
const parseCookie = (header = '', name = COOKIE) => {
  for (const p of String(header || '').split(';')) { const [k, ...v] = p.trim().split('='); if (k === name) { try { return decodeURIComponent(v.join('=')); } catch { return ''; } } }
  return '';
};
const currentHash = (req) => { const t = parseCookie(req.headers.cookie); return t ? hashToken(t) : null; };
const SESSION_DAYS = 30;
const sessionView = (s, cur) => ({
  id: s.id, user_id: s.user_id, user_name: s.user_name, created_at: Math.floor(s.created_at / 1000), last_seen: s.last_seen ? Math.floor(s.last_seen / 1000) : null,
  ip: s.ip || null, aparelho: s.user_agent ? deviceLabel(s.user_agent) : 'Aberta antes da atualização (sem detalhes)', atual: !!cur && s.token === cur,
});
export function mySessions(req) {
  const cur = currentHash(req);
  return db.prepare(`SELECT s.rowid AS id, s.token, s.user_id, s.created_at, s.last_seen, s.ip, s.user_agent FROM sessions s WHERE s.user_id = ? AND s.created_at > ?
    ORDER BY COALESCE(s.last_seen, s.created_at) DESC`).all(req.user.id, Date.now() - SESSION_DAYS * 864e5).map((s) => sessionView(s, cur));
}
export function revokeMine(req, id) {
  const cur = currentHash(req);
  const cid = companyOf(req.user);
  if (id === 'outras') {
    const n = db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(req.user.id, cur || '').changes;
    audit(cid, { type: 'user', id: req.user.id }, 'seguranca.sessoes_encerradas', 'user', req.user.id, { quantas: n, proprias: true });
    kick();
    return { ok: true, encerradas: n };
  }
  const s = db.prepare('SELECT rowid AS id, token FROM sessions WHERE rowid = ? AND user_id = ?').get(Number(id), req.user.id);
  if (!s) throw err(404, 'NAO_ENCONTRADA', 'Sessão não encontrada (talvez já tenha sido encerrada)');
  if (s.token === cur) throw err(400, 'SESSAO_ATUAL', 'Esta é a sessão que você está usando agora. Para sair dela, use "Sair desta conta"');
  db.prepare('DELETE FROM sessions WHERE rowid = ?').run(s.id);
  audit(cid, { type: 'user', id: req.user.id }, 'seguranca.sessao_encerrada', 'user', req.user.id, { sessao: s.id, propria: true });
  kick();
  return { ok: true };
}
export function teamSessions(companyId, actor, req) {
  needPerm(actor, 'seguranca.ver');
  const cur = currentHash(req);
  return db.prepare(`SELECT s.rowid AS id, s.token, s.user_id, u.name AS user_name, s.created_at, s.last_seen, s.ip, s.user_agent FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE u.company_id = ? AND u.active = 1 AND s.created_at > ? ORDER BY u.name, COALESCE(s.last_seen, s.created_at) DESC`)
    .all(companyId, Date.now() - SESSION_DAYS * 864e5).map((s) => sessionView(s, cur));
}
export function revokeTeam(companyId, actor, req, { session_id, user_id } = {}) {
  needAdmin(actor);
  const cur = currentHash(req) || '';
  if (user_id != null) {
    const u = companyUser(companyId, user_id);
    const n = db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(u.id, cur).changes;
    audit(companyId, { type: 'user', id: actor.user.id }, 'seguranca.sessoes_encerradas', 'user', u.id, { quantas: n, por_admin: true });
    kick();
    return { ok: true, encerradas: n };
  }
  const s = db.prepare('SELECT s.rowid AS id, s.token, s.user_id FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.rowid = ? AND u.company_id = ?').get(Number(session_id), companyId);
  if (!s) throw err(404, 'NAO_ENCONTRADA', 'Sessão não encontrada');
  if (s.token === cur) throw err(400, 'SESSAO_ATUAL', 'Esta é a sua sessão atual. Para sair dela, use "Sair desta conta"');
  db.prepare('DELETE FROM sessions WHERE rowid = ?').run(s.id);
  audit(companyId, { type: 'user', id: actor.user.id }, 'seguranca.sessao_encerrada', 'user', s.user_id, { sessao: s.id, por_admin: true });
  kick();
  return { ok: true };
}

// ------------------------------------------------------------------ alerta de login em aparelho novo
let waSender = { connected: () => false, send: async () => { throw new Error('WhatsApp não configurado'); } };
export function setWhatsappSender(s) { waSender = { ...waSender, ...(s || {}) }; }
// 216 (P-212e): formatador criado uma vez (toLocaleString montava um novo a cada linha da exportação); mesmo texto.
const FMT_CUIABA = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtCuiaba = (ms) => FMT_CUIABA.format(new Date(ms));
/**
 * Chamado depois de um login certo (sessão já aberta). Registra o aparelho; se for novo (e não for o 1º login da
 * pessoa), audita e — se a empresa ligou — avisa a própria pessoa pelo WhatsApp. Nunca lança erro nem atrasa o login.
 */
export function afterLogin(user, req) {
  let result = { novo: false, enviado: false };
  try {
    const cid = companyOf(user);
    const ua = String(req.headers?.['user-agent'] || '');
    const ip = clientIp(req);
    const key = deviceKey(ua);
    const label = deviceLabel(ua);
    const t = nowS();
    const any = db.prepare('SELECT COUNT(*) AS n FROM known_devices WHERE user_id = ?').get(user.id).n;
    const known = db.prepare('SELECT 1 FROM known_devices WHERE user_id = ? AND device = ?').get(user.id, key);
    db.prepare(`INSERT INTO known_devices (user_id, device, label, first_at, last_at, last_ip) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, device) DO UPDATE SET last_at = excluded.last_at, last_ip = excluded.last_ip`).run(user.id, key, label, t, t, ip || null);
    if (known || !any) return result;
    result.novo = true;
    audit(cid, { type: 'user', id: user.id }, 'seguranca.login_aparelho_novo', 'user', user.id, { aparelho: label, ip: ip || null });
    const phone = db.prepare('SELECT phone FROM users WHERE id = ?').get(user.id)?.phone;
    if (!policy(cid).alerta_login || !phone) return result;
    const text = `🔐 Novo acesso à sua conta do ZapDesk: ${label}${ip ? `, IP ${ip}` : ''}, em ${fmtCuiaba(Date.now())} (horário de Cuiabá). Se foi você, pode ignorar. Se NÃO foi, troque sua senha agora e avise o administrador.`;
    result.promise = Promise.resolve().then(async () => {
      if (!waSender.connected()) throw new Error('o WhatsApp do ZapDesk está desconectado');
      await waSender.send(phone, text);
      audit(cid, { type: 'system' }, 'seguranca.alerta_login_enviado', 'user', user.id, { para: `•••-${String(phone).slice(-4)}` });
      return true;
    }).catch((e) => {
      try { audit(cid, { type: 'system' }, 'seguranca.alerta_login_falhou', 'user', user.id, { motivo: String(e?.message || e).slice(0, 120) }); } catch { /* ignora */ }
      return false;
    });
  } catch { /* nunca atrapalha o login */ }
  return result;
}

// ------------------------------------------------------------------ helpers de permissão
const isAdmin = (actor) => actor?.type === 'user' && (actor.user?.role === 'admin' || !!actor.user?.is_superadmin);
function needAdmin(actor) { if (!isAdmin(actor)) throw new PermissionError('Apenas administradores'); }
function needPerm(actor, perm) { requirePerm(actor, perm); }
function companyUser(companyId, id) {
  const u = db.prepare('SELECT id, name, username, role, is_superadmin, permissions, active FROM users WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!u) throw err(404, 'NAO_ENCONTRADO', 'Usuário não encontrado');
  return u;
}

// ------------------------------------------------------------------ perfis de permissão
const ver = (p) => p.endsWith('.ver');
/** Modelos prontos (pontos de partida; o administrador confere antes de aplicar). Só permissões que existem. */
export function builtinProfiles() {
  const all = Object.keys(PERMISSIONS);
  const pick = (list) => list.filter((p) => PERMISSIONS[p]);
  const SENSIVEIS = new Set(['empresas.gerenciar', 'integracoes.gerenciar', 'governanca.alcadas', 'licenciamento.ver', 'licenciamento.gerenciar', 'seguranca.ver', 'lgpd.atender', 'compliance.ver', 'compliance.gerenciar', 'rh.ver']);
  return [
    { key: 'atendente', name: 'Atendente', description: 'Atendimento e reservas: só as permissões padrão de todo atendente', permissions: [] },
    { key: 'comercial', name: 'Comercial', description: 'Vendas, reservas, clientes, contratos e marketing', permissions: pick(['reservas.ver', 'reservas.criar', 'reservas.aprovar', 'crm.ver', 'crm.editar', 'docs.ver', 'docs.validar', 'contratos.ver', 'contratos.emitir', 'solicitacoes.ver', 'solicitacoes.atender', 'precos.ver', 'marketing.ver', 'logistica.ver']) },
    { key: 'financeiro', name: 'Financeiro', description: 'Cobranças, pagamentos, faturamento, caixa e consulta à contabilidade e ao fiscal', permissions: pick(['financeiro.ver', 'financeiro.editar', 'faturamento.ver', 'faturamento.emitir', 'pagamentos.liberar', 'contabil.ver', 'fiscal.ver', 'orcamento.ver', 'relatorios.ver', 'compras.solicitar']) },
    { key: 'frota', name: 'Frota', description: 'Veículos, manutenção, sinistros, estoque, entregas e assistência 24h', permissions: pick(['frota.ver', 'frota.editar', 'manutencao.ver', 'manutencao.editar', 'sinistros.ver', 'sinistros.editar', 'estoque.ver', 'estoque.movimentar', 'compras.solicitar', 'logistica.ver', 'logistica.gerenciar', 'assistencia.ver', 'assistencia.atender', 'patrimonio.ver']) },
    // 172 (decisões de 21/12/2026, P-26/P-37/P-59/P-60): padrões por PAPEL, sem atribuir a ninguém — o administrador
    // confere e aplica em "Quem tem acesso a quê". frota.vender fica só com o administrador (que já tem todas).
    { key: 'gerente_financeiro', name: 'Gerente financeiro', description: 'Financeiro completo + negociar acordos, encargos e régua de cobrança', permissions: pick(['financeiro.ver', 'financeiro.editar', 'financeiro.negociar', 'faturamento.ver', 'faturamento.emitir', 'pagamentos.liberar', 'contabil.ver', 'fiscal.ver', 'orcamento.ver', 'relatorios.ver', 'compras.solicitar']) },
    { key: 'gerente_comercial', name: 'Gerente comercial', description: 'Comercial + aprovar restrições do CRM e descontos de cupom/indicação', permissions: pick(['reservas.ver', 'reservas.criar', 'reservas.aprovar', 'crm.ver', 'crm.editar', 'crm.restricao.aprovar', 'docs.ver', 'docs.validar', 'contratos.ver', 'contratos.emitir', 'solicitacoes.ver', 'solicitacoes.atender', 'precos.ver', 'marketing.ver', 'marketing.desconto.aprovar', 'logistica.ver']) },
    { key: 'balcao', name: 'Balcão', description: 'Retirada e devolução: reservas, contratos, bloquear vagas e fechar a locação', permissions: pick(['reservas.ver', 'reservas.criar', 'crm.ver', 'crm.editar', 'docs.ver', 'contratos.ver', 'contratos.emitir', 'frota.ver', 'locacoes.gerenciar', 'locacoes.fechar']) },
    { key: 'diretoria', name: 'Diretoria', description: 'Painel da diretoria e integridade/compliance, só leitura dos demais módulos', permissions: all.filter((p) => ver(p) && !['seguranca.ver', 'rh.ver'].includes(p)).concat(pick(['diretoria.ver', 'compliance.ver'])).filter((p, i, a) => a.indexOf(p) === i) },
    { key: 'crm_somente_ver', name: 'CRM: somente ver', description: 'Vê clientes e reservas, mas não edita o CRM: tira o "CRM: editar" padrão do atendente', permissions: ['-crm.editar'] },
    { key: 'gestor', name: 'Gestor', description: 'Vê todos os módulos e aprova reservas, OS, compras e férias (sem administrar empresas, integrações, alçadas, segurança e RH sensível)', permissions: all.filter((p) => !SENSIVEIS.has(p) && (ver(p) || ['reservas.aprovar', 'manutencao.aprovar', 'compras.aprovar', 'rh.aprovar_ferias', 'docs.validar'].includes(p))) },
  ];
}
export function listProfiles(companyId, actor) {
  needPerm(actor, 'seguranca.ver');
  const custom = db.prepare('SELECT id, name, description, permissions, updated_at FROM perm_profiles WHERE company_id = ? AND active = 1 ORDER BY name').all(companyId)
    .map((p) => ({ key: `p${p.id}`, id: p.id, name: p.name, description: p.description, permissions: safeList(p.permissions), custom: true, updated_at: p.updated_at }));
  return { modelos: builtinProfiles(), proprios: custom };
}
const okPerm = (p) => typeof p === 'string' && (PERMISSIONS[p] || (p.startsWith('-') && PERMISSIONS[p.slice(1)])); // 172: '-x' tira uma permissão padrão
const safeList = (s) => { try { const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a.filter(okPerm) : []; } catch { return []; } };
function profileByKey(companyId, key) {
  const b = builtinProfiles().find((p) => p.key === key);
  if (b) return b;
  const m = /^p(\d+)$/.exec(String(key || ''));
  const p = m && db.prepare('SELECT id, name, permissions FROM perm_profiles WHERE id = ? AND company_id = ? AND active = 1').get(Number(m[1]), companyId);
  if (!p) throw err(404, 'NAO_ENCONTRADO', 'Perfil não encontrado');
  return { key: `p${p.id}`, name: p.name, permissions: safeList(p.permissions) };
}
export function saveProfile(companyId, actor, id, b = {}) {
  needAdmin(actor);
  const name = txt(b.name, 60);
  if (!name) throw err(400, 'NOME_OBRIGATORIO', 'Dê um nome ao perfil');
  const list = [...new Set((Array.isArray(b.permissions) ? b.permissions : []).filter(okPerm))];
  const t = nowS();
  if (id) {
    const cur = db.prepare('SELECT id, permissions FROM perm_profiles WHERE id = ? AND company_id = ? AND active = 1').get(Number(id), companyId);
    if (!cur) throw err(404, 'NAO_ENCONTRADO', 'Perfil não encontrado');
    db.prepare('UPDATE perm_profiles SET name = ?, description = ?, permissions = ?, updated_at = ? WHERE id = ?').run(name, txt(b.description, 200) || null, JSON.stringify(list), t, cur.id);
    audit(companyId, { type: 'user', id: actor.user.id }, 'seguranca.perfil_alterado', 'perm_profile', cur.id, { nome: name, antes: safeList(cur.permissions), depois: list });
    return { id: cur.id };
  }
  const r = db.prepare('INSERT INTO perm_profiles (company_id, name, description, permissions, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(companyId, name, txt(b.description, 200) || null, JSON.stringify(list), actor.user.id, t, t);
  audit(companyId, { type: 'user', id: actor.user.id }, 'seguranca.perfil_criado', 'perm_profile', r.lastInsertRowid, { nome: name, permissoes: list });
  return { id: Number(r.lastInsertRowid) };
}
export function archiveProfile(companyId, actor, id) {
  needAdmin(actor);
  const n = db.prepare('UPDATE perm_profiles SET active = 0, updated_at = ? WHERE id = ? AND company_id = ? AND active = 1').run(nowS(), Number(id), companyId).changes;
  if (!n) throw err(404, 'NAO_ENCONTRADO', 'Perfil não encontrado');
  audit(companyId, { type: 'user', id: actor.user.id }, 'seguranca.perfil_arquivado', 'perm_profile', id, {});
  return { ok: true };
}
/** Aplica o perfil: as permissões avulsas da pessoa passam a ser exatamente as do perfil. */
export function applyProfile(companyId, actor, userId, key) {
  needAdmin(actor);
  const u = companyUser(companyId, userId);
  if (u.role === 'admin' || u.is_superadmin) throw err(400, 'ADMINISTRADOR', 'Administrador já tem todas as permissões; perfil não se aplica');
  const p = profileByKey(companyId, key);
  const before = safeList(u.permissions);
  db.prepare('UPDATE users SET permissions = ?, perm_profile = ? WHERE id = ?').run(JSON.stringify(p.permissions), p.name, u.id);
  audit(companyId, { type: 'user', id: actor.user.id }, 'usuario.perfil_aplicado', 'user', u.id, { perfil: p.name, antes: before, depois: p.permissions });
  return { ok: true, perfil: p.name, permissions: p.permissions };
}

// ------------------------------------------------------------------ matriz usuário × permissão
export function accessMatrix(companyId, actor) {
  needPerm(actor, 'seguranca.ver');
  const users = db.prepare('SELECT id, name, username, role, is_superadmin, permissions, active, perm_profile FROM users WHERE company_id = ? ORDER BY active DESC, name').all(companyId);
  const base = userPermissions({ role: 'agent', permissions: '[]' });
  const perms = Object.keys(PERMISSIONS);
  return {
    permissions: perms.map((p) => ({ key: p, label: PERMISSIONS[p], human_only: HUMAN_ONLY.has(p) })),
    users: users.map((u) => {
      const adm = u.role === 'admin' || !!u.is_superadmin;
      const extra = new Set(safeList(u.permissions));
      const has = userPermissions(u);
      return {
        id: u.id, name: u.name, username: u.username, active: !!u.active, admin: adm, perfil: adm ? 'Administrador' : (u.perm_profile || null),
        total: has.size,
        cells: Object.fromEntries(perms.map((p) => [p, adm ? 'admin' : !has.has(p) ? '' : extra.has(p) ? 'avulsa' : base.has(p) ? 'padrao' : ''])), // 172: permissão tirada ('-x') fica vazia
      };
    }),
  };
}
const CELL = { admin: 'Sim (administrador)', avulsa: 'Sim', padrao: 'Sim (padrão)', '': '' };
// 202 (P-201c): a planilha segue a tela — uma linha por permissão, uma coluna por pessoa. O nome da permissão sai sem o
// número interno da frente ("Segurança (093): ver…" → "Segurança: ver…") e o código fica numa coluna própria.
export function matrixRows(m) {
  const u = m.users;
  return [
    ['Permissão', 'Código interno', ...u.map((x) => x.name)],
    ['Usuário (login)', '', ...u.map((x) => x.username)],
    ['Situação', '', ...u.map((x) => (x.active ? 'Ativo' : 'Inativo'))],
    ['Perfil', '', ...u.map((x) => x.perfil || '')],
    ...m.permissions.map((p) => [permNome(p.label), p.key, ...u.map((x) => CELL[x.cells[p.key]])]),
  ];
}

// ------------------------------------------------------------------ visualizador da auditoria
function auditWhere(companyId, q = {}) {
  const w = ['a.company_id = ?']; const args = [companyId];
  const de = isoDate(q.de); const ate = isoDate(q.ate);
  // datas no horário de Cuiabá (UTC-4, sem horário de verão desde 2019)
  if (de) { w.push('a.at >= ?'); args.push(Math.floor(Date.parse(`${de}T00:00:00-04:00`) / 1000)); }
  if (ate) { w.push('a.at < ?'); args.push(Math.floor(Date.parse(`${ate}T00:00:00-04:00`) / 1000) + 86400); }
  if (q.user_id) { w.push("a.actor_type = 'user' AND a.actor_id = ?"); args.push(String(Number(q.user_id))); }
  if (['user', 'lion', 'system', 'gateway'].includes(q.actor_type)) { w.push('a.actor_type = ?'); args.push(q.actor_type); }
  if (txt(q.acao, 80)) { w.push("a.action LIKE ? ESCAPE '\\'"); args.push(`%${txt(q.acao, 80).replace(/[%_\\]/g, (c) => `\\${c}`)}%`); }
  if (txt(q.entidade, 40)) { w.push('a.entity = ?'); args.push(txt(q.entidade, 40)); }
  if (txt(q.entidade_id, 40)) { w.push('a.entity_id = ?'); args.push(txt(q.entidade_id, 40)); }
  return { where: w.join(' AND '), args };
}
const auditTotal = (where, args) => db.prepare(`SELECT COUNT(*) AS n FROM audit_log a WHERE ${where}`).get(...args).n;
const auditPage = (where, args, limit, offset) => db.prepare(`SELECT a.id, a.actor_type, a.actor_id, u.name AS actor_name, a.action, a.entity, a.entity_id, a.detail, a.at FROM audit_log a
    LEFT JOIN users u ON a.actor_type = 'user' AND u.id = CAST(a.actor_id AS INTEGER) AND u.company_id = a.company_id
    WHERE ${where} ORDER BY a.id DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
export function auditList(companyId, actor, q = {}) {
  needPerm(actor, 'seguranca.ver');
  const { where, args } = auditWhere(companyId, q);
  const limit = Math.min(Math.max(Number(q.limit) || 100, 1), 500);
  const offset = Math.max(Number(q.offset) || 0, 0);
  const total = auditTotal(where, args);
  const list = auditPage(where, args, limit, offset);
  // 201 (P-200b): campos de leitura comum ACRESCENTADOS à resposta (os técnicos continuam iguais; nada é gravado)
  for (const a of list) { a.action_label = acaoLegivel(a.action); a.entity_label = entidadeLegivel(a.entity); a.entity_ref = registroLegivel(a.entity, a.entity_id); a.detail_itens = detalheItens(a.detail); a.quando = quandoLegivel(a.at); }
  return { total, limit, offset, list };
}
export function auditFacets(companyId, actor) {
  needPerm(actor, 'seguranca.ver');
  const acoes = db.prepare("SELECT DISTINCT substr(action, 1, instr(action || '.', '.') - 1) AS m FROM audit_log WHERE company_id = ? ORDER BY m").all(companyId).map((r) => r.m).filter(Boolean);
  const entidades = db.prepare('SELECT DISTINCT entity FROM audit_log WHERE company_id = ? AND entity IS NOT NULL ORDER BY entity').all(companyId).map((r) => r.entity);
  return {
    acoes, entidades,
    // 201: nomes de tela para as listas dos filtros (o valor enviado ao filtro continua sendo o código)
    acoes_label: Object.fromEntries(acoes.map((m) => [m, moduloLegivel(m)])),
    entidades_label: Object.fromEntries(entidades.map((e) => [e, entidadeLegivel(e)])),
    usuarios: db.prepare('SELECT id, name FROM users WHERE company_id = ? ORDER BY name').all(companyId),
  };
}
const ATOR = { user: 'Pessoa', lion: 'Lion (IA)', system: 'Sistema', gateway: 'Gateway' };
export function auditRows(companyId, actor, q = {}) {
  // 216 (P-212e): a exportação pedia a lista em 20 páginas de 500 e, a cada página, CONTAVA de novo todos os registros do
  // filtro e montava os textos de tela (que a planilha não usa). Agora conta uma vez e lê as mesmas linhas (as 10.000
  // mais recentes do filtro, na mesma ordem) numa consulta só. Mesma permissão, mesmo filtro, mesma planilha.
  needPerm(actor, 'seguranca.ver');
  const { where, args } = auditWhere(companyId, q);
  const r = { total: auditTotal(where, args) };
  const all = auditPage(where, args, 10000, 0);
  audit(companyId, { type: 'user', id: actor.user.id }, 'seguranca.auditoria_exportada', 'audit_log', null, { filtros: Object.fromEntries(Object.entries(q).filter(([k, v]) => v && k !== 'formato')), linhas: all.length });
  // 201 (P-200b): colunas de leitura comum primeiro; as técnicas (código da ação, tabela, detalhe gravado) ficam no fim
  return [['Quando (Cuiabá)', 'Quem', 'Tipo de ator', 'Ação', 'Registro', 'Nº do registro', 'Detalhe', 'Ação (código técnico)', 'Registro (código técnico)', 'Detalhe (técnico)'],
    ...all.map((a) => [fmtCuiaba(a.at * 1000).replace(',', ''), a.actor_name || (a.actor_id ? `nº ${a.actor_id}` : ''), ATOR[a.actor_type] || a.actor_type, acaoLegivel(a.action), entidadeLegivel(a.entity), a.entity_id || '', detalheTexto(a.detail), a.action, a.entity || '', a.detail || '']),
    // 212: a exportação traz no máximo 10.000 registros — quando o filtro tem mais, a última linha DIZ isso (antes cortava calada)
    ...(r.total > all.length ? [['ATENÇÃO', `Esta exportação traz os ${all.length.toLocaleString('pt-BR')} registros mais recentes dos ${r.total.toLocaleString('pt-BR')} deste filtro. Para os demais, filtre por período (ou por pessoa/ação) e exporte de novo.`, '', '', '', '', '', '', '', '']] : [])];
}

// ------------------------------------------------------------------ LGPD: pedidos do titular
export const LGPD_TIPOS = {
  confirmacao: 'Confirmação de que tratamos os dados (art. 18, I)',
  acesso: 'Acesso aos dados (art. 18, II)',
  correcao: 'Correção de dados incompletos, inexatos ou desatualizados (art. 18, III)',
  anonimizacao: 'Anonimização, bloqueio ou eliminação de dados desnecessários ou excessivos (art. 18, IV)',
  portabilidade: 'Portabilidade (art. 18, V)',
  eliminacao: 'Eliminação dos dados tratados com consentimento (art. 18, VI)',
  compartilhamento: 'Com quem compartilhamos os dados (art. 18, VII)',
  info_consentimento: 'Possibilidade de não consentir e consequências (art. 18, VIII)',
  revogacao: 'Revogação do consentimento (art. 18, IX)',
  oposicao: 'Oposição ao tratamento (art. 18, § 2º)',
};
export const LGPD_PRAZO_LEGAL = new Set(['confirmacao', 'acesso']); // art. 19, II: até 15 dias do requerimento
export const LGPD_CANAIS = { whatsapp: 'WhatsApp', email: 'E-mail', site: 'Site', presencial: 'Presencial', telefone: 'Telefone', carta: 'Carta', outro: 'Outro' };
export const LGPD_STATUS = { recebido: 'Recebido', em_andamento: 'Em andamento', atendido: 'Atendido', indeferido: 'Indeferido (com justificativa)', cancelado: 'Cancelado' };
const FECHADOS = new Set(['atendido', 'indeferido', 'cancelado']);
const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const todayCuiaba = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
function lgpdEvent(reqId, userId, kind, note) {
  db.prepare('INSERT INTO lgpd_request_events (request_id, user_id, kind, note, at) VALUES (?, ?, ?, ?, ?)').run(reqId, userId || null, kind, note ? String(note).slice(0, 1000) : null, nowS());
}
const lgpdView = (r) => {
  const hoje = todayCuiaba();
  return { ...r, tipo_label: LGPD_TIPOS[r.tipo] || r.tipo, canal_label: LGPD_CANAIS[r.canal] || r.canal, status_label: LGPD_STATUS[r.status] || r.status,
    prazo_label: r.prazo_base === 'legal_art19' ? 'legal (art. 19, II: até 15 dias)' : 'interno da empresa (a lei remete a regulamento — art. 18, § 5º)',
    vencido: !FECHADOS.has(r.status) && r.prazo < hoje, vence_hoje: !FECHADOS.has(r.status) && r.prazo === hoje, aberto: !FECHADOS.has(r.status) };
};
function getLgpd(companyId, id) {
  const r = db.prepare(`SELECT q.*, u.name AS responsavel_nome, c.name AS customer_name FROM lgpd_requests q LEFT JOIN users u ON u.id = q.responsavel_id
    LEFT JOIN customers c ON c.id = q.customer_id AND c.company_id = q.company_id WHERE q.id = ? AND q.company_id = ?`).get(Number(id), companyId);
  if (!r) throw err(404, 'NAO_ENCONTRADO', 'Pedido não encontrado');
  return r;
}
function checkCustomer(companyId, customerId) {
  if (customerId == null || customerId === '') return null;
  if (!hasTable('customers')) throw err(400, 'CLIENTE_INVALIDO', 'Cliente não encontrado');
  const c = db.prepare('SELECT id FROM customers WHERE id = ? AND company_id = ?').get(Number(customerId), companyId);
  if (!c) throw err(400, 'CLIENTE_INVALIDO', 'Cliente não encontrado nesta empresa');
  return c.id;
}
function checkResp(companyId, id) {
  if (id == null || id === '') return null;
  return companyUser(companyId, id).id;
}
export function lgpdMeta(companyId, actor) {
  needPerm(actor, 'lgpd.atender');
  return { tipos: LGPD_TIPOS, prazo_legal: [...LGPD_PRAZO_LEGAL], canais: LGPD_CANAIS, status: LGPD_STATUS, prazo_interno_dias: policy(companyId).lgpd_prazo_interno_dias,
    usuarios: db.prepare('SELECT id, name FROM users WHERE company_id = ? AND active = 1 ORDER BY name').all(companyId), pode_executar: isAdmin(actor),
    procedimentos: LGPD_PROCEDIMENTOS, com_situacao: LGPD_COM_SITUACAO, com_meios: LGPD_COM_MEIOS, // 105
    fonte: 'https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm' };
}
export function lgpdList(companyId, actor, q = {}) {
  needPerm(actor, 'lgpd.atender');
  const w = ['q.company_id = ?']; const args = [companyId];
  if (q.status === 'abertos') w.push("q.status NOT IN ('atendido','indeferido','cancelado')");
  else if (LGPD_STATUS[q.status]) { w.push('q.status = ?'); args.push(q.status); }
  if (LGPD_TIPOS[q.tipo]) { w.push('q.tipo = ?'); args.push(q.tipo); }
  if (txt(q.q, 60)) { w.push('(q.titular_nome LIKE ? OR q.code LIKE ?)'); args.push(`%${txt(q.q, 60)}%`, `%${txt(q.q, 60)}%`); }
  return ((brutas) => levarTeto(brutas, brutas.map(lgpdView)))(comTeto(`SELECT q.*, u.name AS responsavel_nome FROM lgpd_requests q LEFT JOIN users u ON u.id = q.responsavel_id WHERE ${w.join(' AND ')}
    ORDER BY (q.status IN ('atendido','indeferido','cancelado')), q.prazo, q.id DESC`, args, 500));
}
export function lgpdSummary(companyId, actor) {
  needPerm(actor, 'lgpd.atender');
  const hoje = todayCuiaba();
  const r = db.prepare(`SELECT SUM(status NOT IN ('atendido','indeferido','cancelado')) AS abertos, SUM(status NOT IN ('atendido','indeferido','cancelado') AND prazo < ?) AS vencidos
    FROM lgpd_requests WHERE company_id = ?`).get(hoje, companyId);
  return { abertos: r.abertos || 0, vencidos: r.vencidos || 0 };
}
export function lgpdCreate(companyId, actor, b = {}) {
  needPerm(actor, 'lgpd.atender');
  const tipo = String(b.tipo || '');
  if (!LGPD_TIPOS[tipo]) throw err(400, 'TIPO_INVALIDO', 'Escolha o tipo do pedido');
  const nome = txt(b.titular_nome, 120);
  if (!nome) throw err(400, 'TITULAR_OBRIGATORIO', 'Informe o nome do titular');
  const canal = LGPD_CANAIS[b.canal] ? b.canal : null;
  if (!canal) throw err(400, 'CANAL_INVALIDO', 'Informe por onde o pedido chegou');
  const recebido = b.recebido_em ? isoDate(b.recebido_em) : todayCuiaba();
  if (!recebido) throw err(400, 'DATA_INVALIDA', 'Data de recebimento inválida');
  if (recebido > todayCuiaba()) throw err(400, 'DATA_INVALIDA', 'A data de recebimento não pode ser no futuro');
  const legal = LGPD_PRAZO_LEGAL.has(tipo);
  const prazo = addDays(recebido, legal ? 15 : policy(companyId).lgpd_prazo_interno_dias);
  const docFinal = String(b.titular_doc || '').replace(/\D/g, '').slice(-4) || null;
  const customerId = checkCustomer(companyId, b.customer_id);
  const resp = checkResp(companyId, b.responsavel_id);
  const t = nowS();
  const id = db.transaction(() => {
    const n = db.prepare('SELECT COUNT(*) AS n FROM lgpd_requests WHERE company_id = ?').get(companyId).n + 1;
    const code = `LGPD-${String(n).padStart(4, '0')}`;
    const r = db.prepare(`INSERT INTO lgpd_requests (company_id, code, tipo, titular_nome, titular_doc_final, titular_contato, customer_id, canal, descricao, recebido_em, prazo, prazo_base,
      status, responsavel_id, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'recebido', ?, ?, ?, ?)`)
      .run(companyId, code, tipo, nome, docFinal, txt(b.titular_contato, 120) || null, customerId, canal, txt(b.descricao, 2000) || null, recebido, prazo, legal ? 'legal_art19' : 'interno', resp, actor.user.id, t, t);
    lgpdEvent(r.lastInsertRowid, actor.user.id, 'recebido', `${LGPD_TIPOS[tipo]} — prazo ${prazo}`);
    return Number(r.lastInsertRowid);
  })();
  audit(companyId, { type: 'user', id: actor.user.id }, 'lgpd.pedido_registrado', 'lgpd_request', id, { tipo, prazo, customer_id: customerId });
  return lgpdGet(companyId, actor, id);
}
export function lgpdGet(companyId, actor, id) {
  needPerm(actor, 'lgpd.atender');
  const r = lgpdView(getLgpd(companyId, id));
  r.eventos = db.prepare('SELECT e.kind, e.note, e.at, u.name AS user_name FROM lgpd_request_events e LEFT JOIN users u ON u.id = e.user_id WHERE e.request_id = ? ORDER BY e.id').all(r.id);
  // 105: comunicação a quem recebeu os dados (art. 18, § 6º) e exportação estruturada (portabilidade)
  r.comunicacoes = LGPD_COMUNICACAO_TIPOS.has(r.tipo) ? comunicacoes(companyId, r.id) : [];
  r.pede_comunicacao = LGPD_COMUNICACAO_TIPOS.has(r.tipo);
  r.comunicacao_pendente = r.pede_comunicacao && !r.comunicacoes.length;
  r.pode_portabilidade = PORTABILIDADE_TIPOS.has(r.tipo);
  return r;
}
export function lgpdUpdate(companyId, actor, id, b = {}) {
  needPerm(actor, 'lgpd.atender');
  const cur = getLgpd(companyId, id);
  if (FECHADOS.has(cur.status) && !(b.nota && Object.keys(b).length === 1)) throw err(400, 'PEDIDO_ENCERRADO', 'Pedido encerrado: só dá para acrescentar uma nota');
  const sets = []; const args = []; const notes = [];
  if (b.responsavel_id !== undefined) { const r = checkResp(companyId, b.responsavel_id); sets.push('responsavel_id = ?'); args.push(r); notes.push(`responsável: ${r ? companyUser(companyId, r).name : 'ninguém'}`); }
  if (b.customer_id !== undefined) { const c = checkCustomer(companyId, b.customer_id); sets.push('customer_id = ?'); args.push(c); notes.push(c ? `ligado ao cliente #${c}` : 'desligado do cliente'); }
  if (b.identidade_conferida !== undefined) {
    const v = b.identidade_conferida ? 1 : 0;
    if (v && !txt(b.identidade_nota, 300)) throw err(400, 'NOTA_OBRIGATORIA', 'Diga como a identidade foi conferida (ex.: documento com foto pelo WhatsApp do cadastro)');
    sets.push('identidade_conferida = ?', 'identidade_nota = ?'); args.push(v, v ? txt(b.identidade_nota, 300) : null);
    notes.push(v ? `identidade conferida: ${txt(b.identidade_nota, 300)}` : 'identidade desmarcada');
  }
  if (b.resposta !== undefined) { sets.push('resposta = ?'); args.push(txt(b.resposta, 4000) || null); notes.push('resposta atualizada'); }
  if (b.status !== undefined) {
    if (!LGPD_STATUS[b.status]) throw err(400, 'STATUS_INVALIDO', 'Situação inválida');
    const resposta = b.resposta !== undefined ? txt(b.resposta, 4000) : cur.resposta;
    if ((b.status === 'atendido' || b.status === 'indeferido') && !resposta) {
      throw err(400, 'RESPOSTA_OBRIGATORIA', b.status === 'indeferido' ? 'Para indeferir, escreva as razões de fato ou de direito (art. 18, § 4º)' : 'Para concluir, registre a resposta dada ao titular');
    }
    if (b.status === 'atendido' && !(b.identidade_conferida ?? cur.identidade_conferida)) throw err(400, 'IDENTIDADE', 'Confira a identidade do titular antes de concluir o atendimento');
    sets.push('status = ?', 'concluido_em = ?'); args.push(b.status, FECHADOS.has(b.status) ? nowS() : null);
    notes.push(`situação: ${LGPD_STATUS[b.status]}`);
  }
  if (sets.length) db.prepare(`UPDATE lgpd_requests SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).run(...args, nowS(), cur.id);
  if (txt(b.nota, 1000)) notes.push(`nota: ${txt(b.nota, 1000)}`);
  if (!notes.length) throw err(400, 'NADA_A_FAZER', 'Nada para alterar');
  lgpdEvent(cur.id, actor.user.id, b.status || 'atualizado', notes.join(' · '));
  audit(companyId, { type: 'user', id: actor.user.id }, 'lgpd.pedido_atualizado', 'lgpd_request', cur.id, { status: b.status, campos: Object.keys(b) });
  return lgpdGet(companyId, actor, cur.id);
}
/** Anonimiza o cliente ligado ao pedido usando a ação do CRM (só administrador, identidade conferida, confirmação). */
export async function lgpdAnonymize(companyId, actor, id, b = {}) {
  needPerm(actor, 'lgpd.atender');
  needAdmin(actor);
  const cur = getLgpd(companyId, id);
  if (!['anonimizacao', 'eliminacao', 'revogacao', 'oposicao'].includes(cur.tipo)) throw err(400, 'TIPO', 'A anonimização só vale para pedidos de anonimização, eliminação, revogação ou oposição');
  if (FECHADOS.has(cur.status)) throw err(400, 'PEDIDO_ENCERRADO', 'Pedido encerrado');
  if (!cur.customer_id) throw err(400, 'SEM_CLIENTE', 'Ligue o pedido ao cadastro do cliente antes');
  if (!cur.identidade_conferida) throw err(400, 'IDENTIDADE', 'Confira a identidade do titular antes');
  if (b.confirm !== true) throw err(400, 'CONFIRMAR', 'Confirme: a anonimização não pode ser desfeita');
  const crm = await import('./crm/customers.js');
  const r = crm.anonymizeCustomer(companyId, actor, cur.customer_id, `Pedido do titular ${cur.code}`);
  lgpdEvent(cur.id, actor.user.id, 'anonimizado', r.already ? 'cliente já estava anonimizado' : `cliente #${cur.customer_id} anonimizado (faturas, recibos e lançamentos contábeis continuam guardados — guarda legal)`);
  audit(companyId, { type: 'user', id: actor.user.id }, 'lgpd.pedido_anonimizacao', 'lgpd_request', cur.id, { customer_id: cur.customer_id });
  return lgpdGet(companyId, actor, cur.id);
}

// ------------------------------------------------------------------ 105: LGPD — portabilidade (art. 18, V; art. 19, § 3º)
// "portabilidade dos dados a outro fornecedor de serviço ou produto, mediante requisição expressa" (art. 18, V) e cópia
// eletrônica integral "em formato que permita a sua utilização subsequente" (art. 19, § 3º — fonte:
// https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm). Entregamos JSON (estruturado) ou CSV
// (seção;item;campo;valor). Parte do relatório do titular do CRM (src/crm/lgpd.js subjectReport) e acrescenta as faturas.
// NÃO entram (segredo comercial, art. 19, § 3º, e avaliações internas da empresa): anotações e observações internas do
// cadastro, restrições internas, oportunidades de venda e observações internas das faturas. Nada é enviado ao titular pelo sistema.
export const PORTABILIDADE_TIPOS = new Set(['portabilidade', 'acesso']);
const isoTs = (t) => (t ? new Date(Number(t) * 1000).toISOString() : null);
function invoicesOf(companyId, customerId, doc) {
  if (!hasTable('invoices')) return [];
  const digits = String(doc || '').replace(/\D/g, '');
  const byDoc = digits.length >= 11;
  return db.prepare(`SELECT number, issue_date, due_date, status, total_cents, paid_at, paid_method, contract_number, plate, competence, notes, cancelled_at
    FROM invoices WHERE company_id = ? AND (customer_id = ?${byDoc ? " OR REPLACE(REPLACE(REPLACE(REPLACE(customer_doc, '.', ''), '-', ''), '/', ''), ' ', '') = ?" : ''}) ORDER BY issue_date, number`)
    .all(companyId, customerId, ...(byDoc ? [digits] : []))
    .map((f) => ({ numero: f.number, emissao: f.issue_date, vencimento: f.due_date, situacao: f.status, valor_cents: f.total_cents, pago_em: f.paid_at || null,
      forma_pagamento: f.paid_method || null, contrato: f.contract_number || null, placa: f.plate || null, competencia: f.competence || null, observacoes: f.notes || null,
      cancelada_em: isoTs(f.cancelled_at) }));
}
export async function lgpdPortability(companyId, actor, id) {
  needPerm(actor, 'lgpd.atender');
  needAdmin(actor); // o relatório do titular do CRM é só do administrador
  const cur = getLgpd(companyId, id);
  if (!PORTABILIDADE_TIPOS.has(cur.tipo)) throw err(400, 'TIPO', 'A exportação estruturada vale para pedidos de portabilidade ou de acesso');
  if (FECHADOS.has(cur.status) && cur.status !== 'atendido') throw err(400, 'PEDIDO_ENCERRADO', 'Pedido encerrado');
  if (!cur.customer_id) throw err(400, 'SEM_CLIENTE', 'Ligue o pedido ao cadastro do cliente antes');
  if (!cur.identidade_conferida) throw err(400, 'IDENTIDADE', 'Confira a identidade do titular antes');
  const lg = await import('./crm/lgpd.js');
  const r = lg.subjectReport(companyId, actor, cur.customer_id);
  const ts = (o, keys) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, keys.includes(k) ? isoTs(v) : v]));
  const out = {
    formato: 'zapdesk-portabilidade-lgpd/1',
    base_legal: 'Lei 13.709/2018, art. 18, V, e art. 19, § 3º',
    pedido: cur.code,
    gerado_em: new Date().toISOString(),
    controlador: r.controlador ? { razao_social: r.controlador.razao || null, cnpj: r.controlador.cnpj || null, email: r.controlador.email || null, telefone: r.controlador.telefone || null } : null,
    titular: ts(r.titular, ['cadastrado_em', 'atualizado_em', 'anonimizado_em']),
    consentimento_marketing: r.titular.marketing?.autorizado ? { autorizado: true, em: isoTs(r.titular.marketing.em) } : { autorizado: false },
    contatos: r.contatos.map((x) => ts(x, ['desde'])),
    condutores: r.condutores,
    documentos: r.documentos.map((x) => ts(x, ['enviado_em'])),
    reservas: r.reservas.map((x) => ts(x, ['created_at'])),
    pagamentos: r.pagamentos.map((x) => ts(x, ['criado_em', 'pago_em'])),
    contratos: r.contratos.map((x) => ts(x, ['emitido_em', 'aceito_em', 'assinado_em', 'cancelado_em'])),
    faturas: invoicesOf(companyId, cur.customer_id, r.titular.documento),
    conversas_resumo: r.conversas.map((c) => ({ conversa: c.name || null, mensagens: c.messages, midias: c.media, primeira: isoTs(c.first_at), ultima: isoTs(c.last_at) })),
    solicitacoes_manutencao: r.solicitacoes_manutencao.map((x) => ts(x, ['aberta_em', 'encaminhada_em'])),
    avaliacoes_nps: r.avaliacoes_nps.map((x) => ts(x, ['em'])),
  };
  delete out.titular.marketing;
  delete out.titular.observacoes; // observação interna da equipe (não é dado fornecido pelo titular)
  lgpdEvent(cur.id, actor.user.id, 'portabilidade', 'cópia estruturada dos dados gerada (JSON/CSV) para entregar ao titular');
  audit(companyId, { type: 'user', id: actor.user.id }, 'lgpd.portabilidade_gerada', 'lgpd_request', cur.id, { customer_id: cur.customer_id });
  return out;
}
/** Achata a exportação em linhas seção;item;campo;valor (CSV que qualquer planilha ou sistema lê). */
export function portabilityRows(p) {
  const rows = [['secao', 'item', 'campo', 'valor']];
  const flat = (secao, item, obj, prefix = '') => {
    for (const [k, v] of Object.entries(obj || {})) {
      if (v == null || v === '') continue;
      if (typeof v === 'object' && !Array.isArray(v)) flat(secao, item, v, `${prefix}${k}.`);
      else rows.push([secao, item, `${prefix}${k}`, Array.isArray(v) ? JSON.stringify(v) : String(v)]);
    }
  };
  for (const [k, v] of Object.entries(p)) {
    if (Array.isArray(v)) v.forEach((x, i) => (x && typeof x === 'object' ? flat(k, i + 1, x) : rows.push([k, i + 1, 'valor', String(x)])));
    else if (v && typeof v === 'object') flat(k, '', v);
    else if (v != null) rows.push(['pedido', '', k, String(v)]);
  }
  return rows;
}

// ------------------------------------------------------------------ 105: LGPD — comunicação a quem recebeu os dados (art. 18, § 6º)
// "O responsável deverá informar, de maneira imediata, aos agentes de tratamento com os quais tenha realizado uso
// compartilhado de dados a correção, a eliminação, a anonimização ou o bloqueio dos dados, para que repitam idêntico
// procedimento, exceto nos casos em que esta comunicação seja comprovadamente impossível ou implique esforço
// desproporcional" (art. 18, § 6º — fonte acima). O sistema só REGISTRA a comunicação feita pela equipe; nada é enviado.
export const LGPD_COMUNICACAO_TIPOS = new Set(['correcao', 'anonimizacao', 'eliminacao', 'revogacao', 'oposicao']);
export const LGPD_PROCEDIMENTOS = { correcao: 'Correção', eliminacao: 'Eliminação', anonimizacao: 'Anonimização', bloqueio: 'Bloqueio' };
export const LGPD_COM_SITUACAO = { comunicado: 'Comunicado', impossivel: 'Comunicação comprovadamente impossível', esforco_desproporcional: 'Comunicação implicaria esforço desproporcional' };
export const LGPD_COM_MEIOS = { whatsapp: 'WhatsApp', email: 'E-mail', carta: 'Carta', telefone: 'Telefone', sistema: 'Sistema do destinatário', outro: 'Outro' };
const PROC_PADRAO = { correcao: 'correcao', anonimizacao: 'anonimizacao', eliminacao: 'eliminacao', revogacao: 'eliminacao', oposicao: 'bloqueio' };
function comunicacoes(companyId, reqId) {
  return db.prepare(`SELECT c.*, u.name AS created_by_name FROM lgpd_request_communications c LEFT JOIN users u ON u.id = c.created_by
    WHERE c.company_id = ? AND c.request_id = ? ORDER BY c.id`).all(companyId, reqId)
    .map((c) => ({ ...c, procedimento_label: LGPD_PROCEDIMENTOS[c.procedimento] || c.procedimento, situacao_label: LGPD_COM_SITUACAO[c.situacao] || c.situacao, meio_label: LGPD_COM_MEIOS[c.meio] || c.meio || null }));
}
/** Quem costuma receber dados, conforme o que está ligado no sistema (sugestões; a equipe confere e completa). */
export async function lgpdRecipientSuggestions(companyId) {
  const list = ['WhatsApp (Meta Platforms)'];
  try { const { aiEnabled } = await import('./ai.js'); if (aiEnabled()) list.push('Anthropic (IA Claude)'); } catch { /* ignora */ }
  try { const { getSetting } = await import('./db.js'); if (getSetting('dropbox_refresh_token')) list.push('Dropbox (backup)'); } catch { /* ignora */ }
  const { companySetting: cs } = await import('./core/tenancy.js');
  const prov = cs(companyId, 'payment_provider', 'desativado');
  if (prov && prov !== 'desativado' && prov !== 'demo') list.push(`Gateway de pagamento (${prov})`);
  return list;
}
export function lgpdCommunicate(companyId, actor, id, b = {}) {
  needPerm(actor, 'lgpd.atender');
  const cur = getLgpd(companyId, id);
  if (!LGPD_COMUNICACAO_TIPOS.has(cur.tipo)) throw err(400, 'TIPO', 'A comunicação a quem recebeu os dados vale para pedidos de correção, anonimização, eliminação, revogação ou oposição');
  const destinatario = txt(b.destinatario, 160);
  if (!destinatario) throw err(400, 'DESTINATARIO_OBRIGATORIO', 'Informe quem recebeu os dados (ex.: seguradora, contador, gateway de pagamento)');
  const procedimento = b.procedimento || PROC_PADRAO[cur.tipo];
  if (!LGPD_PROCEDIMENTOS[procedimento]) throw err(400, 'PROCEDIMENTO_INVALIDO', 'Procedimento inválido');
  const situacao = String(b.situacao || 'comunicado');
  if (!LGPD_COM_SITUACAO[situacao]) throw err(400, 'SITUACAO_INVALIDA', 'Situação inválida');
  let meio = null; let em = null; let just = null;
  if (situacao === 'comunicado') {
    meio = LGPD_COM_MEIOS[b.meio] ? b.meio : null;
    if (!meio) throw err(400, 'MEIO_OBRIGATORIO', 'Informe por onde a comunicação foi feita');
    em = b.comunicado_em ? isoDate(b.comunicado_em) : todayCuiaba();
    if (!em) throw err(400, 'DATA_INVALIDA', 'Data da comunicação inválida');
    if (em > todayCuiaba()) throw err(400, 'DATA_INVALIDA', 'A data da comunicação não pode ser no futuro');
  } else {
    just = txt(b.justificativa, 1000);
    if (!just || just.length < 15) throw err(400, 'JUSTIFICATIVA_OBRIGATORIA', 'Explique por que a comunicação é impossível ou desproporcional (a lei exige que isso seja comprovado — art. 18, § 6º)');
  }
  const r = db.prepare(`INSERT INTO lgpd_request_communications (company_id, request_id, destinatario, procedimento, situacao, meio, comunicado_em, justificativa, nota, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(companyId, cur.id, destinatario, procedimento, situacao, meio, em, just, txt(b.nota, 500) || null, actor.user.id, nowS());
  lgpdEvent(cur.id, actor.user.id, 'comunicacao', `${LGPD_PROCEDIMENTOS[procedimento]} → ${destinatario}: ${LGPD_COM_SITUACAO[situacao]}${em ? ` em ${em}` : ''}`);
  audit(companyId, { type: 'user', id: actor.user.id }, 'lgpd.comunicacao_registrada', 'lgpd_request', cur.id, { comunicacao: Number(r.lastInsertRowid), procedimento, situacao });
  return lgpdGet(companyId, actor, cur.id);
}

// ------------------------------------------------------------------ rotas (/api/seguranca)
const csv = (rows) => `\ufeff${rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n')}`;
function sendTable(res, rows, base, formato) {
  const stamp = new Date().toISOString().slice(0, 10);
  res.set('Cache-Control', 'no-store');
  if (formato === 'xlsx') {
    res.attachment(`${base}-${stamp}.xlsx`);
    return res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(writeXlsx(rows, base));
  }
  res.attachment(`${base}-${stamp}.csv`);
  return res.type('text/csv; charset=utf-8').send(csv(rows));
}

export function segurancaRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { const out = await fn(req, res); if (!res.headersSent) res.json(out); } catch (e) {
      const status = e.status || 400;
      if (status >= 500 || !e.code) console.error('Segurança:', e);
      res.status(status).json({ error: e.message || 'Erro', code: e.code || null });
    }
  };
  const b = (req) => req.body || {};
  const q = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));

  // --- cada pessoa: minhas sessões ---
  r.get('/minhas-sessoes', auth, wrap((req) => ({ sessoes: mySessions(req), inatividade_min: policy(cid(req)).inatividade_min })));
  r.post('/minhas-sessoes/:id/encerrar', auth, wrap((req) => revokeMine(req, req.params.id)));

  // --- meta / política ---
  r.get('/meta', auth, wrap((req) => {
    const a = actor(req); const p = userPermissions(req.user);
    if (!p.has('seguranca.ver') && !p.has('lgpd.atender')) throw new PermissionError('Sem permissão');
    return { admin: isAdmin(a), pode_ver: p.has('seguranca.ver'), pode_lgpd: p.has('lgpd.atender'), politica: policy(cid(req)), inatividade_opcoes: INATIVIDADE_OPCOES,
      lgpd: p.has('lgpd.atender') ? lgpdSummary(cid(req), a) : null };
  }));
  r.put('/politica', auth, wrap((req) => savePolicy(cid(req), actor(req), b(req))));
  r.get('/bloqueados', auth, wrap((req) => { needPerm(actor(req), 'seguranca.ver'); return { list: lockedUsers(cid(req)) }; }));
  r.post('/bloqueados/:id/desbloquear', auth, wrap((req) => unlockUser(cid(req), actor(req), req.params.id)));

  // --- sessões da equipe ---
  r.get('/sessoes', auth, wrap((req) => ({ sessoes: teamSessions(cid(req), actor(req), req) })));
  r.post('/sessoes/:id/encerrar', auth, wrap((req) => revokeTeam(cid(req), actor(req), req, { session_id: req.params.id })));
  r.post('/usuarios/:id/encerrar-sessoes', auth, wrap((req) => revokeTeam(cid(req), actor(req), req, { user_id: req.params.id })));

  // --- perfis e matriz ---
  r.get('/perfis', auth, wrap((req) => listProfiles(cid(req), actor(req))));
  r.post('/perfis', auth, wrap((req) => saveProfile(cid(req), actor(req), null, b(req))));
  r.put('/perfis/:id', auth, wrap((req) => saveProfile(cid(req), actor(req), req.params.id, b(req))));
  r.post('/perfis/:id/arquivar', auth, wrap((req) => archiveProfile(cid(req), actor(req), req.params.id)));
  r.post('/usuarios/:id/aplicar-perfil', auth, wrap((req) => applyProfile(cid(req), actor(req), req.params.id, b(req).perfil)));
  r.get('/matriz', auth, wrap((req) => accessMatrix(cid(req), actor(req))));
  r.get('/matriz/exportar', auth, wrap((req, res) => {
    const m = accessMatrix(cid(req), actor(req));
    audit(cid(req), { type: 'user', id: req.user.id }, 'seguranca.matriz_exportada', 'users', null, { formato: req.query.formato === 'xlsx' ? 'xlsx' : 'csv' });
    sendTable(res, matrixRows(m), 'matriz-de-acesso', req.query.formato);
  }));

  // --- auditoria ---
  r.get('/auditoria', auth, wrap((req) => auditList(cid(req), actor(req), q(req))));
  r.get('/auditoria/filtros', auth, wrap((req) => auditFacets(cid(req), actor(req))));
  r.get('/auditoria/exportar', auth, wrap((req, res) => sendTable(res, auditRows(cid(req), actor(req), q(req)), 'auditoria', req.query.formato)));

  // --- LGPD: pedidos do titular ---
  r.get('/lgpd/meta', auth, wrap((req) => lgpdMeta(cid(req), actor(req))));
  r.get('/lgpd/pedidos', auth, wrap((req) => comLista(lgpdList(cid(req), actor(req), q(req)), { resumo: lgpdSummary(cid(req), actor(req)) })));
  r.post('/lgpd/pedidos', auth, wrap((req) => lgpdCreate(cid(req), actor(req), b(req))));
  r.get('/lgpd/pedidos/:id', auth, wrap((req) => lgpdGet(cid(req), actor(req), req.params.id)));
  r.put('/lgpd/pedidos/:id', auth, wrap((req) => lgpdUpdate(cid(req), actor(req), req.params.id, b(req))));
  r.post('/lgpd/pedidos/:id/anonimizar', auth, wrap((req) => lgpdAnonymize(cid(req), actor(req), req.params.id, b(req))));
  // 105: portabilidade estruturada (JSON/CSV) e comunicação a quem recebeu os dados (art. 18, § 6º)
  r.get('/lgpd/pedidos/:id/portabilidade', auth, wrap(async (req, res) => {
    const p = await lgpdPortability(cid(req), actor(req), req.params.id);
    const nome = `portabilidade-${p.pedido}`;
    res.set('Cache-Control', 'no-store');
    if (req.query.formato === 'csv') { res.attachment(`${nome}.csv`); return res.type('text/csv; charset=utf-8').send(csv(portabilityRows(p))); }
    res.attachment(`${nome}.json`);
    return res.type('application/json; charset=utf-8').send(JSON.stringify(p, null, 2));
  }));
  r.get('/lgpd/destinatarios', auth, wrap(async (req) => { needPerm(actor(req), 'lgpd.atender'); return { list: await lgpdRecipientSuggestions(cid(req)) }; }));
  r.post('/lgpd/pedidos/:id/comunicacoes', auth, wrap((req) => lgpdCommunicate(cid(req), actor(req), req.params.id, b(req))));
  return r;
}
