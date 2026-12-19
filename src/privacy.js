import { db, getSetting } from './db.js';
import { bus, getChat, updateChat, systemNote, ensureTicket } from './chats.js';

// Modo privado: cada atendente vê só as conversas dele e a fila do(s) seu(s) setor(es).
// Para ver a conversa de outra pessoa, pede ("Solicitar conversa") e o dono ou um administrador libera.

db.exec(`
CREATE TABLE IF NOT EXISTS chat_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  from_user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user INTEGER,
  status TEXT NOT NULL DEFAULT 'pendente', -- pendente | aprovada | recusada
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  decided_by INTEGER
);
CREATE INDEX IF NOT EXISTS idx_chat_requests_status ON chat_requests(status);`);

export const privacyOn = () => getSetting('privacy_mode') === '1';
const userDepts = (userId) => db.prepare('SELECT department_id FROM user_departments WHERE user_id = ?').all(userId).map((r) => r.department_id);

/** O usuário pode abrir esta conversa? */
export function canSee(user, chat) {
  if (!chat || !user) return false;
  if (user.role === 'admin' || !privacyOn()) return true;
  // Grupo com equipe definida: só quem acompanha o grupo vê
  if (chat.members?.length) return chat.members.includes(user.id);
  if (chat.assigned_to === user.id && chat.status !== 'fila') return true;
  if (chat.status === 'fila') {
    const d = userDepts(user.id);
    return !d.length || !chat.department_id || d.includes(chat.department_id);
  }
  return false;
}

/** Versão "trancada" da conversa: só o necessário para mostrar na lista e pedir acesso. */
export function lockedView(chat) {
  return {
    id: chat.id, name: chat.name, phone: chat.phone, status: chat.status, bot_state: chat.bot_state,
    assigned_to: chat.assigned_to, assigned_name: chat.assigned_name,
    department_id: chat.department_id, department_name: chat.department_name,
    last_at: chat.last_at, last_message: null, unread: 0, tags: [], locked: true,
  };
}
export const viewFor = (user, chat) => (canSee(user, chat) ? chat : lockedView(chat));

const admins = () => db.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1 AND COALESCE(company_id, 1) = 1").all().map((u) => u.id); // 111: conversas são da empresa principal
const activeUser = (id) => (id ? db.prepare('SELECT id, name FROM users WHERE id = ? AND active = 1').get(id) : null);

function requestRow(id) {
  return db.prepare(`SELECT r.*, f.name AS from_name, t.name AS to_name, c.name AS chat_name, c.phone AS chat_phone
    FROM chat_requests r JOIN users f ON f.id = r.from_user LEFT JOIN users t ON t.id = r.to_user
    JOIN chats c ON c.id = r.chat_id WHERE r.id = ?`).get(id);
}

/** Quem decide o pedido: o dono atual (ou o último que atendeu); sem dono, os administradores. */
const deciders = (r) => (r.to_user ? [r.to_user, ...admins()] : admins());

/** Conversa ocupada = em atendimento com outro atendente ativo. Devolve o nome dele ou null. */
export function busyWith(user, chat) {
  if (chat?.status !== 'atendimento' || !chat.assigned_to || chat.assigned_to === user.id) return null;
  return activeUser(chat.assigned_to)?.name || null;
}
/** Conversa finalizada (ou sem dono ativo): o atendente assume direto, sem pedir liberação. */
export function canTakeDirect(user, chat) {
  if (!chat || chat.status === 'fila') return false;
  return !busyWith(user, chat);
}
export function takeChat(user, chat) {
  db.prepare("UPDATE chat_requests SET status = 'recusada', decided_at = ?, decided_by = ? WHERE chat_id = ? AND status = 'pendente'")
    .run(Math.floor(Date.now() / 1000), user.id, chat.id);
  const updated = updateChat(chat.id, { status: 'atendimento', assigned_to: user.id, bot_state: null });
  ensureTicket(chat.id);
  systemNote(chat.id, `${user.name} iniciou um novo atendimento`);
  return updated;
}

export function requestChat(user, chatId) {
  const chat = getChat(chatId);
  if (!chat) throw new Error('Conversa não encontrada');
  if (canSee(user, chat)) throw new Error('Você já pode abrir esta conversa');
  if (canTakeDirect(user, chat)) return { taken: true, chat: takeChat(user, chat) };
  const open = db.prepare("SELECT id FROM chat_requests WHERE chat_id = ? AND from_user = ? AND status = 'pendente'").get(chat.id, user.id);
  if (open) return requestRow(open.id);
  const owner = activeUser(chat.assigned_to);
  const id = db.prepare('INSERT INTO chat_requests (chat_id, from_user, to_user, created_at) VALUES (?, ?, ?, ?)')
    .run(chat.id, user.id, owner?.id ?? null, Math.floor(Date.now() / 1000)).lastInsertRowid;
  const r = requestRow(id);
  bus.emit('chat-request', { request: r, recipients: [...new Set(deciders(r))].filter((u) => u !== user.id) });
  return r;
}

export function pendingFor(user) {
  const rows = db.prepare("SELECT id FROM chat_requests WHERE status = 'pendente' ORDER BY id").all().map((r) => requestRow(r.id));
  return rows.filter((r) => r && (user.role === 'admin' || r.to_user === user.id));
}

export function myPending(user) {
  return db.prepare("SELECT chat_id FROM chat_requests WHERE from_user = ? AND status = 'pendente'").all(user.id).map((r) => r.chat_id);
}

export function decide(user, requestId, approve) {
  const r = requestRow(requestId);
  if (!r || r.status !== 'pendente') throw new Error('Pedido não encontrado ou já respondido');
  if (user.role !== 'admin' && r.to_user !== user.id) throw new Error('Só quem está com a conversa ou um administrador pode responder');
  db.prepare('UPDATE chat_requests SET status = ?, decided_at = ?, decided_by = ? WHERE id = ?')
    .run(approve ? 'aprovada' : 'recusada', Math.floor(Date.now() / 1000), user.id, r.id);
  if (approve) {
    // Outros pedidos da mesma conversa perdem o efeito
    db.prepare("UPDATE chat_requests SET status = 'recusada', decided_at = ?, decided_by = ? WHERE chat_id = ? AND status = 'pendente'")
      .run(Math.floor(Date.now() / 1000), user.id, r.chat_id);
    updateChat(r.chat_id, { status: 'atendimento', assigned_to: r.from_user, bot_state: null });
    systemNote(r.chat_id, `${user.name} liberou a conversa para ${r.from_name}`);
  }
  const done = requestRow(r.id);
  bus.emit('chat-request-decided', { request: done, decider: user.name });
  return done;
}
