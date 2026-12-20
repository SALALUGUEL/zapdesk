import { db } from '../db.js';
import { migration, hasColumn } from './migrate.js';

// ---------------------------------------------------------------------------
// Multiempresa (multi-tenant).
// Toda tabela dos módulos novos tem company_id e toda consulta filtra por ele.
// A empresa do usuário vem do login (users.company_id) — nunca do navegador.
// A empresa 1 é a instalação atual (SAL / Pantanal); os dados antigos ficam nela.
// ---------------------------------------------------------------------------

migration('001_companies', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS companies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  )`);
  d.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (1, 'Empresa principal', 'principal', ?)").run(Math.floor(Date.now() / 1000));
  if (!hasColumn('users', 'company_id')) d.exec('ALTER TABLE users ADD COLUMN company_id INTEGER NOT NULL DEFAULT 1');
  if (!hasColumn('users', 'is_superadmin')) d.exec('ALTER TABLE users ADD COLUMN is_superadmin INTEGER NOT NULL DEFAULT 0');
  // Permissões extras por usuário (JSON, ex.: ["reservas.aprovar"])
  if (!hasColumn('users', 'permissions')) d.exec("ALTER TABLE users ADD COLUMN permissions TEXT NOT NULL DEFAULT '[]'");
  d.exec(`CREATE TABLE IF NOT EXISTS company_settings (
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    value TEXT,
    PRIMARY KEY (company_id, key)
  )`);
  d.exec(`CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    actor_type TEXT NOT NULL,          -- user | lion | system | gateway
    actor_id TEXT,
    action TEXT NOT NULL,
    entity TEXT, entity_id TEXT,
    detail TEXT,                       -- JSON sem dados sensíveis
    at INTEGER NOT NULL
  )`);
  d.exec('CREATE INDEX IF NOT EXISTS idx_audit_company ON audit_log(company_id, at)');
});

export function companySetting(companyId, key, fallback = null) {
  const r = db.prepare('SELECT value FROM company_settings WHERE company_id = ? AND key = ?').get(companyId, key);
  return r ? r.value : fallback;
}
export function setCompanySetting(companyId, key, value) {
  db.prepare('INSERT INTO company_settings (company_id, key, value) VALUES (?, ?, ?) ON CONFLICT(company_id, key) DO UPDATE SET value = excluded.value')
    .run(companyId, key, value == null ? null : String(value));
}

/** Registro de auditoria. Nunca grave senhas, tokens, documentos ou dados de cartão em `detail`. */
export function audit(companyId, actor, action, entity, entityId, detail) {
  // 137: aceita também o ator no formato das rotas ({ type: 'user', user }) — antes esses registros ficavam sem a pessoa (actor_id nulo)
  const actorId = actor?.id ?? actor?.user?.id;
  db.prepare('INSERT INTO audit_log (company_id, actor_type, actor_id, action, entity, entity_id, detail, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(companyId, actor?.type || 'system', actorId != null ? String(actorId) : null, action, entity || null, entityId != null ? String(entityId) : null,
      detail ? JSON.stringify(detail) : null, Math.floor(Date.now() / 1000));
}

/** Empresa do usuário logado. */
export const companyOf = (user) => Number(user?.company_id) || 1;
