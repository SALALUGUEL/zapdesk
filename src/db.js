import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = process.env.DATA_DIR || path.resolve('data');
fs.mkdirSync(path.join(DATA_DIR, 'media'), { recursive: true });

export const db = new Database(path.join(DATA_DIR, 'zapdesk.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'agent',      -- 'admin' | 'agent'
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY,                     -- JID do WhatsApp
  phone TEXT,
  name TEXT,
  status TEXT NOT NULL DEFAULT 'fila',     -- 'fila' | 'atendimento' | 'fechada'
  assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
  last_message TEXT,
  last_at INTEGER,
  unread INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  from_me INTEGER NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  type TEXT NOT NULL,                      -- text | image | audio | video | document | sticker | other | system
  body TEXT,
  media_file TEXT,
  media_name TEXT,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, ts);
CREATE TABLE IF NOT EXISTS quick_replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shortcut TEXT NOT NULL,
  text TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
`);

const DEFAULT_SETTINGS = {
  company_context:
    'Somos uma empresa brasileira. Atendemos clientes pelo WhatsApp de forma cordial, objetiva e em português do Brasil.',
  sign_messages: '1',
  include_groups: '0',
  ai_model: 'economico',
};
for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
  db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(key, value);
}

// Migração: nome de quem escreveu (usado em grupos)
if (!db.prepare('PRAGMA table_info(messages)').all().some((c) => c.name === 'author')) {
  db.exec('ALTER TABLE messages ADD COLUMN author TEXT');
}

export function getSetting(key) {
  return db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? null;
}
export function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
}

// Cria o administrador inicial no primeiro start
if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n === 0) {
  const password = process.env.ADMIN_PASSWORD || 'admin123';
  db.prepare("INSERT INTO users (name, username, password_hash, role) VALUES ('Administrador', 'admin', ?, 'admin')")
    .run(bcrypt.hashSync(password, 10));
  console.log(`>> Usuário inicial criado: admin / ${process.env.ADMIN_PASSWORD ? '(senha do ADMIN_PASSWORD)' : 'admin123'} — troque a senha!`);
}
