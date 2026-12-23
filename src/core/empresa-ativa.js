import express from 'express';
import { db } from '../db.js';
import { migration, hasColumn } from './migrate.js';
import { audit, companyOf } from './tenancy.js';
import { can, PermissionError } from './permissions.js';
import { nomeDeTela } from './email-empresa-203.js'; // 205 (P-204b)

// ---------------------------------------------------------------------------
// Empresa ativa (multi-CNPJ) e login do licenciado — migração 111 (SAL CORE multiempresa, rodada 2).
//
// - Cada usuário continua tendo UMA empresa de origem (users.company_id).
// - A matriz pode liberar a ele o acesso a outras empresas do sistema (user_companies), com o papel que ele terá lá
//   (administrador ou atendente). As permissões avulsas e o "superadmin" valem só na empresa de origem.
// - A empresa ativa fica na SESSÃO (sessions.active_company_id). auth() lê a sessão e troca req.user.company_id, por isso
//   companyOf(req.user) — usado por todas as rotas — passa a respeitar a empresa escolhida, sempre entre as liberadas.
//   Acesso retirado ou empresa desativada: a sessão volta sozinha para a empresa de origem.
// - O atendimento do WhatsApp/chat do site é da empresa principal (ATD_COMPANY = 1): as tabelas de conversa (src/db.js)
//   não têm company_id. Quem está com outra empresa ativa (o licenciado, ou alguém da matriz trabalhando no licenciado)
//   recebe 403 nas rotas do atendimento e o tempo real (socket.io) recusa a conexão. Ver docs/EMPRESAS.md.
// ---------------------------------------------------------------------------

export const ATD_COMPANY = 1;
export const atendimentoDaEmpresa = (companyId) => Number(companyId) === ATD_COMPANY;

migration('111_empresa_ativa', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS user_companies (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'agent',      -- papel do usuário NESTA empresa: admin | agent
    granted_by INTEGER,
    granted_at INTEGER NOT NULL,
    revoked_by INTEGER,
    revoked_at INTEGER,                      -- acesso retirado (fica o histórico)
    PRIMARY KEY (user_id, company_id)
  )`);
  d.exec('CREATE INDEX IF NOT EXISTS idx_user_companies_company ON user_companies(company_id)');
  if (!hasColumn('sessions', 'active_company_id')) d.exec('ALTER TABLE sessions ADD COLUMN active_company_id INTEGER');
});

/** Garante sessions.active_company_id (idempotente). Usada pela migração de reparo e pelo teste. */
export function garantirColunaEmpresaAtiva(d = db) {
  if (!hasColumn('sessions', 'active_company_id')) d.exec('ALTER TABLE sessions ADD COLUMN active_company_id INTEGER');
}
// 161: em produção a 111 constava como aplicada e a coluna não existia (login aceito, painel sem abrir: "no such column").
migration('161_sessions_active_company_reparo', (d) => garantirColunaEmpresaAtiva(d));
// 161b: roda também em todo start (o banco de produção tinha a migração 111 registrada sem a coluna); nunca derruba a subida
try { garantirColunaEmpresaAtiva(db); } catch (e) { console.error('empresa-ativa: reparo da coluna falhou:', e.message); }

/** Lê a empresa ativa da sessão; se a coluna faltar, recria e tenta de novo (login nunca cai por isso). */
function empresaAtivaDaSessao(tokenHash) {
  const q = () => Number(db.prepare('SELECT active_company_id FROM sessions WHERE token = ?').get(tokenHash)?.active_company_id) || 0;
  try { return q(); } catch (e) {
    if (!/no such column/i.test(String(e?.message))) throw e;
    garantirColunaEmpresaAtiva(db);
    return q();
  }
}

const now = () => Math.floor(Date.now() / 1000);
const err = (status, code, msg) => Object.assign(new Error(msg), { status, code });
const homeOf = (u) => Number(u?.home_company_id ?? u?.company_id) || 1;
const companyRow = (id) => db.prepare('SELECT id, name, active FROM companies WHERE id = ?').get(Number(id));

/** Empresa de origem ativa? (empresa de licenciado suspenso/encerrado fica inativa: a conta não entra). A principal sempre entra. */
export function contaLiberada(user) {
  const home = Number(user?.company_id) || 1;
  if (home === ATD_COMPANY) return true;
  const c = companyRow(home);
  return !c || c.active === 1;
}

/**
 * Chamado por auth() depois de conferir a sessão. Devolve o usuário com a empresa ativa da sessão aplicada
 * (company_id, role, permissions), ou null se a empresa de origem foi desativada.
 */
export function aplicarEmpresaAtiva(u, tokenHash) {
  if (!u) return u;
  if (!contaLiberada(u)) return null;
  const home = Number(u.company_id) || 1;
  const base = { ...u, company_id: home, home_company_id: home, atendimento: atendimentoDaEmpresa(home) };
  if (!tokenHash) return base;
  const want = empresaAtivaDaSessao(tokenHash);
  if (!want || want === home) return base;
  const acc = accessRow(u.id, want);
  if (!acc) { db.prepare('UPDATE sessions SET active_company_id = NULL WHERE token = ?').run(tokenHash); return base; }
  return { ...base, company_id: want, role: acc.role === 'admin' ? 'admin' : 'agent', is_superadmin: 0, permissions: '[]', atendimento: atendimentoDaEmpresa(want) };
}

function accessRow(userId, companyId) {
  return db.prepare(`SELECT a.role FROM user_companies a JOIN companies c ON c.id = a.company_id
    WHERE a.user_id = ? AND a.company_id = ? AND a.revoked_at IS NULL AND c.active = 1`).get(Number(userId), Number(companyId)) || null;
}

/** Empresas em que a pessoa pode trabalhar: a de origem e as liberadas (ativas). */
export function empresasDo(user) {
  const home = homeOf(user);
  const h = companyRow(home);
  const out = [{ id: home, name: h ? nomeDeTela(home, h.name) : `Empresa ${home}`, role: db.prepare('SELECT role FROM users WHERE id = ?').get(user.id)?.role === 'admin' ? 'admin' : 'agent', origem: true }];
  for (const r of db.prepare(`SELECT c.id, c.name, a.role FROM user_companies a JOIN companies c ON c.id = a.company_id
    WHERE a.user_id = ? AND a.revoked_at IS NULL AND c.active = 1 AND c.id <> ? ORDER BY c.name`).all(user.id, home)) {
    out.push({ id: r.id, name: nomeDeTela(r.id, r.name), role: r.role === 'admin' ? 'admin' : 'agent', origem: false });
  }
  return out;
}

export function estado(user) {
  const ativa = companyOf(user);
  const empresas = empresasDo(user);
  return { ativa: empresas.find((e) => e.id === ativa) || { id: ativa, name: companyRow(ativa)?.name || '' }, origem: homeOf(user), empresas, atendimento: atendimentoDaEmpresa(ativa), pode_liberar: podeLiberar({ type: 'user', user }) };
}

let resetSockets = () => {};
/** server.js registra como derrubar o tempo real de uma sessão (para ela reconectar já com a empresa nova). */
export function setSocketReset(fn) { resetSockets = typeof fn === 'function' ? fn : () => {}; }

/** Troca a empresa ativa desta sessão. Só para pessoas e só entre as empresas liberadas. Registrado na auditoria. */
export function trocar(actor, tokenHash, companyId) {
  if (actor?.type !== 'user' || !actor.user?.id || !tokenHash) throw new PermissionError('Só pessoas trocam a empresa ativa');
  const u = actor.user;
  const to = Number(companyId);
  const home = homeOf(u);
  const from = companyOf(u);
  if (!to) throw err(400, 'EMPRESA_OBRIGATORIA', 'Escolha a empresa');
  // Sem acesso = 404 (não revela se a empresa existe)
  if (to !== home && !accessRow(u.id, to)) throw err(404, 'NAO_ENCONTRADO', 'Empresa não encontrada entre as suas');
  if (to === from) return { ok: true, ativa: to, mudou: false };
  db.prepare('UPDATE sessions SET active_company_id = ? WHERE token = ?').run(to === home ? null : to, tokenHash);
  const detail = { de: from, para: to, origem: home };
  audit(from, { type: 'user', id: u.id }, 'empresa_ativa.trocada', 'company', to, detail);
  if (to !== from) audit(to, { type: 'user', id: u.id }, 'empresa_ativa.trocada', 'company', to, detail);
  try { resetSockets(tokenHash); } catch { /* nunca impede a troca */ }
  return { ok: true, ativa: to, mudou: true };
}

// ------------------------------------------------------------- acessos (quem libera: a matriz)

/** Liberar acesso a outra empresa: pessoa com "empresas.acessos" trabalhando na empresa principal (ou superadmin na de origem). */
export function podeLiberar(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) return false;
  const naMatriz = companyOf(actor.user) === ATD_COMPANY || !!actor.user.is_superadmin;
  return naMatriz && can(actor, 'empresas.acessos');
}
function liberador(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas liberam acesso a outra empresa. O Lion não faz isto.');
  if (!podeLiberar(actor)) throw new PermissionError('Sem permissão: liberar acesso a outra empresa (só na empresa principal, com "Empresas: liberar acesso")');
  return actor.user;
}

export function listarAcessos(actor) {
  liberador(actor);
  const acessos = db.prepare(`SELECT a.user_id, a.company_id, a.role, a.granted_at, a.revoked_at, u.name AS user_name, u.username, u.company_id AS origem_id,
      co.name AS origem_nome, c.name AS empresa_nome, c.active AS empresa_ativa, g.name AS liberado_por
    FROM user_companies a JOIN users u ON u.id = a.user_id JOIN companies c ON c.id = a.company_id
    LEFT JOIN companies co ON co.id = u.company_id LEFT JOIN users g ON g.id = a.granted_by
    ORDER BY a.revoked_at IS NOT NULL, c.name, u.name`).all();
  // 205 (P-204b): o nome técnico de nascença ("Empresa principal") não aparece; vale o nome fantasia do CNPJ
  return {
    acessos: acessos.map((a) => ({ ...a, origem_nome: a.origem_id ? nomeDeTela(a.origem_id, a.origem_nome) : a.origem_nome, empresa_nome: nomeDeTela(a.company_id, a.empresa_nome) })),
    empresas: db.prepare('SELECT id, name FROM companies WHERE active = 1 ORDER BY id = 1 DESC, name').all().map((e) => ({ ...e, name: nomeDeTela(e.id, e.name) })),
    usuarios: db.prepare(`SELECT u.id, u.name, u.username, u.company_id, c.name AS empresa FROM users u LEFT JOIN companies c ON c.id = u.company_id
      WHERE u.active = 1 ORDER BY u.name`).all().map((x) => ({ ...x, empresa: x.company_id ? nomeDeTela(x.company_id, x.empresa) : x.empresa })),
  };
}

export function liberar(actor, b = {}) {
  const g = liberador(actor);
  const userId = Number(b.user_id);
  const cid = Number(b.company_id);
  const role = b.role === 'admin' ? 'admin' : 'agent';
  const target = db.prepare('SELECT id, company_id, active FROM users WHERE id = ?').get(userId);
  if (!target || !target.active) throw err(404, 'NAO_ENCONTRADO', 'Usuário não encontrado');
  const c = companyRow(cid);
  if (!c) throw err(404, 'NAO_ENCONTRADO', 'Empresa não encontrada');
  if (!c.active) throw err(400, 'EMPRESA_INATIVA', 'Empresa inativa: ative-a antes de liberar acesso');
  if ((Number(target.company_id) || 1) === cid) throw err(400, 'EMPRESA_DE_ORIGEM', 'Esta já é a empresa de origem do usuário');
  const t = now();
  db.prepare(`INSERT INTO user_companies (user_id, company_id, role, granted_by, granted_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, company_id) DO UPDATE SET role = excluded.role, granted_by = excluded.granted_by, granted_at = excluded.granted_at, revoked_by = NULL, revoked_at = NULL`)
    .run(userId, cid, role, g.id, t);
  const detail = { usuario: userId, empresa: cid, papel: role };
  audit(ATD_COMPANY, { type: 'user', id: g.id }, 'empresa_ativa.acesso_liberado', 'user', userId, detail);
  audit(cid, { type: 'user', id: g.id }, 'empresa_ativa.acesso_liberado', 'user', userId, detail);
  return { ok: true };
}

export function retirar(actor, userId, companyId) {
  const g = liberador(actor);
  const r = db.prepare('UPDATE user_companies SET revoked_at = ?, revoked_by = ? WHERE user_id = ? AND company_id = ? AND revoked_at IS NULL')
    .run(now(), g.id, Number(userId), Number(companyId));
  if (!r.changes) throw err(404, 'NAO_ENCONTRADO', 'Acesso não encontrado');
  // As sessões que estavam nesta empresa voltam para a de origem (e o tempo real reconecta)
  for (const s of db.prepare('SELECT token FROM sessions WHERE user_id = ? AND active_company_id = ?').all(Number(userId), Number(companyId))) {
    db.prepare('UPDATE sessions SET active_company_id = NULL WHERE token = ?').run(s.token);
    try { resetSockets(s.token); } catch { /* segue */ }
  }
  const detail = { usuario: Number(userId), empresa: Number(companyId) };
  audit(ATD_COMPANY, { type: 'user', id: g.id }, 'empresa_ativa.acesso_retirado', 'user', userId, detail);
  audit(Number(companyId), { type: 'user', id: g.id }, 'empresa_ativa.acesso_retirado', 'user', userId, detail);
  return { ok: true };
}

// ------------------------------------------------------------- portão do atendimento

/**
 * Rotas do núcleo do atendimento (src/server.js) que leem tabelas SEM company_id (conversas, mensagens, setores,
 * respostas rápidas, etiquetas, chat interno, configurações gerais, backup, WhatsApp). Ficam só para quem está com a
 * empresa principal ativa.
 */
const ATENDIMENTO = ['/api/chats', '/api/requests', '/api/contacts', '/api/groups', '/api/wa-groups', '/api/supervisor', '/api/reports',
  '/api/logins', '/api/tags', '/api/broadcasts', '/api/canal-oficial', '/api/mcp', '/api/system', '/api/avisos', '/api/webchat',
  '/api/scheduled', '/api/backup', '/api/departments', '/api/team', '/api/team-groups', '/api/quick-replies', '/api/encaminhamento',
  '/api/settings', '/api/whatsapp', '/api/media-key', '/api/presence', '/api/me/presence',
  '/api/atendimento', // /api/atendimento: SLA, filas, motivos (100), horários por canal e etiquetas por equipe (112)
  '/api/flow']; // 116: LION FLOW — o robô só roda no WhatsApp/site da principal e o modelo lê setores e o menu (sem company_id)

export function rotaDoAtendimento(url) {
  const p = String(url || '').split('?')[0].replace(/\/+$/, '');
  // (PUT /api/users/:id/departments já confere a empresa do usuário: 404 fora dela — migração 105)
  if (p === '/api/reports.csv') return true;
  return ATENDIMENTO.some((x) => p === x || p.startsWith(`${x}/`));
}

/** true quando o pedido deve ser recusado: rota do atendimento com outra empresa ativa. */
export function foraDoAtendimento(user, url) {
  return !!user && !atendimentoDaEmpresa(companyOf(user)) && rotaDoAtendimento(url);
}
export const MSG_ATENDIMENTO = 'O atendimento do WhatsApp e do chat do site é da empresa principal. Troque a empresa ativa no topo para usá-lo.';

// ------------------------------------------------------------- rotas

export function empresaAtivaRouter({ auth, sessionOf }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (e) {
      const status = e.status || 400;
      if (status >= 500) console.error('Empresa ativa:', e.message);
      res.status(status).json({ error: e.message || 'Erro', code: e.code || null });
    }
  };
  r.get('/', auth, wrap((req) => estado(req.user)));
  r.post('/', auth, wrap((req) => trocar(actor(req), sessionOf(req), req.body?.company_id)));
  r.get('/acessos', auth, wrap((req) => listarAcessos(actor(req))));
  r.post('/acessos', auth, wrap((req) => liberar(actor(req), req.body || {})));
  r.delete('/acessos/:userId/:companyId', auth, wrap((req) => retirar(actor(req), req.params.userId, req.params.companyId)));
  return r;
}
