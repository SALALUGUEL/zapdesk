// ---------------------------------------------------------------------------
// Presença da equipe (online / ausente / offline) SEPARADA POR EMPRESA (rodada 2 do SAL CORE, 108).
// O servidor (src/server.js) continua com o MESMO evento "presence" e o MESMO formato de lista; só que cada pessoa
// recebe a lista das pessoas da sua empresa (companyOf), e não a de todas as empresas da plataforma.
// Sem mudança para a empresa 1 com usuários sem company_id (contam como empresa 1, como em companyOf).
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { companyOf } from './tenancy.js';

export const PRESENCES = ['online', 'ausente', 'offline'];

/** Lista de presença da empresa. connected = Set dos ids com o ZapDesk aberto. companyId null = todas (uso interno). */
export function presenceFor(connected, companyId = null) {
  const byCompany = companyId != null;
  return db.prepare(`SELECT id, name, presence FROM users WHERE active = 1${byCompany ? ' AND COALESCE(NULLIF(company_id, 0), 1) = ?' : ''} ORDER BY name`)
    .all(...(byCompany ? [Number(companyId)] : []))
    .map((u) => ({ id: u.id, name: u.name, status: connected.has(u.id) ? (PRESENCES.includes(u.presence) ? u.presence : 'online') : 'offline', chosen: u.presence }));
}

/** Envia "presence" a cada socket com a lista da empresa dele (uma consulta por empresa). */
export function emitPresenceByCompany(sockets) {
  const list = [...sockets];
  const connected = new Set(list.map((s) => s.data.user.id));
  const cache = new Map();
  for (const s of list) {
    const c = companyOf(s.data.user);
    if (!cache.has(c)) cache.set(c, presenceFor(connected, c));
    s.emit('presence', cache.get(c));
  }
}
