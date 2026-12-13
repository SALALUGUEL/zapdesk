import { migration } from '../core/migrate.js';

migration('021_mcp', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS mcp_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, scope TEXT, tool TEXT, ok INTEGER NOT NULL, ip TEXT, resumo TEXT
  );
  CREATE TABLE IF NOT EXISTS mcp_approvals (
    id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, tool TEXT NOT NULL, args TEXT NOT NULL,
    resumo TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pendente', decided_by TEXT, decided_at INTEGER, result TEXT
  )`);
});

