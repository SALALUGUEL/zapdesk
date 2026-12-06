// ---------------------------------------------------------------------------
// Sessões de login guardadas só como hash (SHA-256).
// O navegador continua com o token original no cookie; o banco guarda apenas
// o hash. Quem copiar o banco (ou um backup) não consegue entrar como ninguém.
// ---------------------------------------------------------------------------
import crypto from 'node:crypto';
import { migration } from './migrate.js';

/** Hash do token de sessão (o que fica no banco). */
export const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

// 008: converte as sessões que já existiam (ninguém é deslogado)
migration('008_session_hash', (db) => {
  const rows = db.prepare('SELECT token FROM sessions').all();
  const upd = db.prepare('UPDATE sessions SET token = ? WHERE token = ?');
  for (const r of rows) upd.run(hashToken(r.token), r.token);
});

/**
 * O pedido veio da própria página do ZapDesk? (proteção contra CSRF)
 * Sem Origin/Referer (apps, curl) = aceito: o cookie SameSite=Lax já não vai em pedidos de outros sites.
 */
export function sameOrigin(headers = {}) {
  const src = headers.origin || headers.referer;
  if (!src) return true;
  let host;
  try { host = new URL(src).host.toLowerCase(); } catch { return false; }
  const allowed = [headers.host, ...String(headers['x-forwarded-host'] || '').split(',')]
    .map((h) => String(h || '').trim().toLowerCase()).filter(Boolean);
  return allowed.includes(host);
}
