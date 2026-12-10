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
  privacy_mode: '1',
  read_receipts: '1', // cliente vê ✓✓ azul quando o atendente abre a conversa // atendente vê só as próprias conversas e a fila do setor
  ai_model: 'economico',
  // Robô de atendimento
  menu_enabled: '1',
  menu_text: 'Olá! Bem-vindo(a) à SAL Aluguel de Carros. Para agilizar seu atendimento, digite o número do setor:',
  msg_dept_chosen: 'Certo! Você será atendido pelo setor *{setor}*. Em instantes iremos lhe atender. 😊',
  // Mensagem de recebimento (usada quando o menu de setores está desligado)
  welcome_enabled: '1',
  msg_welcome: 'Olá! Recebemos sua mensagem. Em instantes iremos lhe atender. 😊',
  // Horário de almoço
  lunch_enabled: '1',
  lunch_start: '12:00',
  lunch_end: '13:00',
  msg_lunch: 'Olá! No momento estamos em horário de almoço (12h às 13h). Recebemos sua mensagem e retornaremos assim que voltarmos. 🍽️',
  // Fim do expediente
  closing_warn_enabled: '1',
  closing_warn_minutes: '15',
  msg_closing_warn: 'Atenção: nosso expediente está se encerrando às 18h. Se precisar de algo mais, envie agora. Após esse horário, retornaremos no próximo dia útil.',
  auto_close_enabled: '1',
  hours_enabled: '1',
  hours: JSON.stringify({ days: [1, 2, 3, 4, 5], start: '08:00', end: '18:00' }),
  timezone: 'America/Cuiaba',
  msg_after_hours: 'Nosso horário de atendimento é de segunda a sexta, das 8h às 18h. Recebemos sua mensagem e responderemos assim que possível.',
  msg_handoff_closed: 'Nosso atendimento humano está fora do horário comercial. Sua mensagem foi registrada e será respondida no próximo dia útil.',
  closing_enabled: '1',
  rating_enabled: '1',
  msg_rating: 'Como você avalia o nosso atendimento? Responda com uma nota de *1* (ruim) a *5* (ótimo).',
  msg_rating_thanks: 'Obrigado pela sua avaliação! 😊',
  wait_alert_minutes: '10',
  // Fiscalização (alertas para o WhatsApp do supervisor)
  sup_enabled: '0',
  sup_phone: '',
  sup_ai_eval: '1',
  sup_ai_min: '6',
  sup_rating_max: '2',
  sup_wait_minutes: '20',
  sup_daily: '1',
  sup_daily_hour: '18',
  msg_closing: 'Atendimento finalizado. Obrigado por falar com a SAL Aluguel de Carros! Se precisar, é só mandar uma nova mensagem.',
};
for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
  db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(key, value);
}
// Texto antigo de "setor escolhido" passa a dizer "em instantes iremos lhe atender" (só se não foi personalizado)
db.prepare('UPDATE settings SET value = ? WHERE key = ? AND value = ?')
  .run(DEFAULT_SETTINGS.msg_dept_chosen, 'msg_dept_chosen', 'Certo! Você será atendido pelo setor *{setor}*. Aguarde um momento, por favor.');

// Migração: nome de quem escreveu (usado em grupos)
if (!db.prepare('PRAGMA table_info(messages)').all().some((c) => c.name === 'author')) {
  db.exec('ALTER TABLE messages ADD COLUMN author TEXT');
}

// Setores (iguais ao menu antigo do MegaZap) e quem atende cada um
db.exec(`
CREATE TABLE IF NOT EXISTS departments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  position INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS user_departments (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, department_id)
);`);
if (db.prepare('SELECT COUNT(*) AS n FROM departments').get().n === 0) {
  ['Comercial', 'Licitação', 'Financeiro', 'Frota (Suporte/Manutenção Veículos)', 'Recursos Humanos', 'Jurídico']
    .forEach((name, i) => db.prepare('INSERT INTO departments (name, position) VALUES (?, ?)').run(name, i + 1));
}
const chatCols = db.prepare('PRAGMA table_info(chats)').all().map((c) => c.name);
if (!chatCols.includes('department_id')) db.exec('ALTER TABLE chats ADD COLUMN department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL');
if (!chatCols.includes('bot_state')) db.exec('ALTER TABLE chats ADD COLUMN bot_state TEXT');
// Espera do cliente, ficha do cliente
for (const [col, type] of [['waiting_since', 'INTEGER'], ['wait_alerted', 'INTEGER NOT NULL DEFAULT 0'], ['doc', 'TEXT'], ['plate', 'TEXT'],
  ['contract', 'TEXT'], ['company', 'TEXT'], ['email', 'TEXT'], ['notes', 'TEXT']]) {
  if (!chatCols.includes(col)) db.exec(`ALTER TABLE chats ADD COLUMN ${col} ${type}`);
}
const msgCols = db.prepare('PRAGMA table_info(messages)').all().map((c) => c.name);
for (const col of ['quoted_id', 'quoted_body', 'reaction']) if (!msgCols.includes(col)) db.exec(`ALTER TABLE messages ADD COLUMN ${col} TEXT`);
// deleted: 1 = apagada para todos pela equipe · 2 = o cliente apagou · 3 = apagada só no ZapDesk
for (const col of ['deleted', 'edited_at', 'forwarded']) if (!msgCols.includes(col)) db.exec(`ALTER TABLE messages ADD COLUMN ${col} INTEGER`);
// Cartões de contato enviados/recebidos: JSON [{ name, phones: ['5565…'] }]
if (!msgCols.includes('contacts')) db.exec('ALTER TABLE messages ADD COLUMN contacts TEXT');
if (!msgCols.includes('send_error')) db.exec('ALTER TABLE messages ADD COLUMN send_error TEXT');
// Status do atendente escolhido por ele: online | ausente | offline
if (!db.prepare('PRAGMA table_info(users)').all().map((c) => c.name).includes('presence')) db.exec("ALTER TABLE users ADD COLUMN presence TEXT NOT NULL DEFAULT 'online'");
if (!db.prepare('PRAGMA table_info(users)').all().map((c) => c.name).includes('phone')) db.exec('ALTER TABLE users ADD COLUMN phone TEXT'); // WhatsApp do atendente (para pôr em grupos)
if (!chatCols.includes('sup_alerted')) db.exec('ALTER TABLE chats ADD COLUMN sup_alerted INTEGER NOT NULL DEFAULT 0');
// Nome digitado pela equipe: não é trocado pelo nome do perfil do WhatsApp
// Controle das mensagens automáticas do dia (almoço, fim de expediente, fora do horário)
for (const col of ['lunch_day', 'warn_day', 'ah_day', 'avatar']) if (!chatCols.includes(col)) db.exec(`ALTER TABLE chats ADD COLUMN ${col} TEXT`);
// Foto de perfil (quando foi buscada) e até onde a equipe já leu (confirmação de leitura)
for (const col of ['avatar_at', 'read_at']) if (!chatCols.includes(col)) db.exec(`ALTER TABLE chats ADD COLUMN ${col} INTEGER`);
// Situação das mensagens enviadas: 2 enviada, 3 entregue, 4 lida, 5 ouvida
if (!msgCols.includes('status')) db.exec('ALTER TABLE messages ADD COLUMN status INTEGER');
if (!chatCols.includes('name_locked')) db.exec('ALTER TABLE chats ADD COLUMN name_locked INTEGER NOT NULL DEFAULT 0');

db.exec(`
-- Cada atendimento (da abertura até finalizar), para relatórios e pesquisa de satisfação
CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  department_id INTEGER,
  opened_at INTEGER NOT NULL,
  first_response_at INTEGER,
  first_response_user INTEGER,
  closed_at INTEGER,
  closed_by INTEGER,
  assigned_to INTEGER,
  rating INTEGER,
  rated_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_tickets_chat ON tickets(chat_id, closed_at);
CREATE INDEX IF NOT EXISTS idx_tickets_closed ON tickets(closed_at);
CREATE TABLE IF NOT EXISTS tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL DEFAULT '#128c7e'
);
CREATE TABLE IF NOT EXISTS chat_tags (
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (chat_id, tag_id)
);
CREATE TABLE IF NOT EXISTS scheduled_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  send_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendente', -- pendente | enviada | cancelada | falhou
  error TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sched_due ON scheduled_messages(status, send_at);
CREATE TABLE IF NOT EXISTS login_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  username TEXT,
  ip TEXT,
  user_agent TEXT,
  ok INTEGER NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_events ON login_events(username, at);`);
const ticketCols = db.prepare('PRAGMA table_info(tickets)').all().map((c) => c.name);
for (const [col, type] of [['ai_score', 'INTEGER'], ['ai_feedback', 'TEXT'], ['ai_status', 'TEXT']]) {
  if (!ticketCols.includes(col)) db.exec(`ALTER TABLE tickets ADD COLUMN ${col} ${type}`);
}
if (db.prepare('SELECT COUNT(*) AS n FROM tags').get().n === 0) {
  [['Licitação', '#1f4f8a'], ['Prefeitura / Órgão público', '#0e6b5c'], ['Empresa', '#6d4bd8'], ['VIP', '#b8860b'], ['Inadimplente', '#b62025']]
    .forEach(([n, c]) => db.prepare('INSERT INTO tags (name, color) VALUES (?, ?)').run(n, c));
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
