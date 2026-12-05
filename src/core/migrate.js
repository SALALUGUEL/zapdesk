import { db } from '../db.js';

// ---------------------------------------------------------------------------
// Migrações versionadas.
// Cada migração roda UMA vez, dentro de uma transação, e fica registrada em
// schema_migrations. Nunca edite uma migração já publicada: crie outra.
// (As tabelas antigas do atendimento continuam criadas em db.js, como antes.)
// ---------------------------------------------------------------------------

db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at INTEGER NOT NULL
)`);

const registry = [];

/** Registra uma migração. `up` recebe o banco e roda dentro de transação. */
export function migration(id, up) {
  if (registry.some((m) => m.id === id)) throw new Error(`Migração repetida: ${id}`);
  registry.push({ id, up });
}

/** Aplica as migrações pendentes, em ordem de registro. */
export function runMigrations() {
  const done = new Set(db.prepare('SELECT id FROM schema_migrations').all().map((r) => r.id));
  const applied = [];
  for (const m of registry) {
    if (done.has(m.id)) continue;
    db.transaction(() => {
      m.up(db);
      db.prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)').run(m.id, Math.floor(Date.now() / 1000));
    })();
    applied.push(m.id);
  }
  if (applied.length) console.log('Migrações aplicadas:', applied.join(', '));
  return applied;
}

export const hasColumn = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col);
