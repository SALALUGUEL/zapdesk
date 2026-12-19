import { db } from './db.js';
import { bus } from './chats.js';

// Chat interno da equipe: canal "geral", conversas diretas "dm:<id menor>:<id maior>" e grupos "g:<id>"

db.exec(`
CREATE TABLE IF NOT EXISTS team_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_team_channel ON team_messages(channel, id);
CREATE TABLE IF NOT EXISTS team_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS team_group_members (
  group_id INTEGER NOT NULL REFERENCES team_groups(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, user_id)
);
CREATE TABLE IF NOT EXISTS team_reads (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  last_id INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, channel)
);`);

{
  const cols = db.prepare('PRAGMA table_info(team_messages)').all().map((c) => c.name);
  if (!cols.includes('contacts')) db.exec('ALTER TABLE team_messages ADD COLUMN contacts TEXT');
  if (!cols.includes('type')) db.exec('ALTER TABLE team_messages ADD COLUMN type TEXT');
  if (!cols.includes('media_file')) db.exec('ALTER TABLE team_messages ADD COLUMN media_file TEXT');
  if (!cols.includes('media_name')) db.exec('ALTER TABLE team_messages ADD COLUMN media_name TEXT');
}
/** Texto que aparece na lista/notificação quando o anexo vai sem mensagem. */
export function fileLabel(type, name) {
  return { image: '📷 Foto', video: '🎥 Vídeo', audio: '🎤 Áudio' }[type] || `📎 ${name || 'Arquivo'}`;
}

export const dmChannel = (a, b) => `dm:${Math.min(a, b)}:${Math.max(a, b)}`;

/** Quem participa do canal (ids), ou null se o usuário não pode acessá-lo. */
export function members(channel, userId) {
  if (channel === 'geral') return db.prepare('SELECT id FROM users WHERE active = 1 AND COALESCE(company_id, 1) = 1').all().map((u) => u.id); // 111: chat interno da empresa principal
  const g = /^g:(\d+)$/.exec(channel);
  if (g) {
    const ids = groupMemberIds(Number(g[1]));
    return ids.includes(userId) ? ids : null;
  }
  const m = /^dm:(\d+):(\d+)$/.exec(channel);
  if (!m) return null;
  const ids = [Number(m[1]), Number(m[2])];
  if (ids[0] >= ids[1] || !ids.includes(userId)) return null;
  return ids;
}

function unread(userId, channel) {
  const last = db.prepare('SELECT last_id FROM team_reads WHERE user_id = ? AND channel = ?').get(userId, channel)?.last_id || 0;
  return db.prepare('SELECT COUNT(*) AS n FROM team_messages WHERE channel = ? AND id > ? AND (user_id IS NULL OR user_id != ?)')
    .get(channel, last, userId).n;
}

function lastMessage(channel) {
  return db.prepare(`SELECT t.body, t.ts, u.name AS user_name FROM team_messages t
    LEFT JOIN users u ON u.id = t.user_id WHERE t.channel = ? ORDER BY t.id DESC LIMIT 1`).get(channel) || null;
}

/** Lista de canais do usuário: Geral + uma conversa direta com cada colega ativo. */
export function channels(userId) {
  const list = [{ id: 'geral', name: 'Geral (toda a equipe)', kind: 'geral' }];
  for (const g of db.prepare(`SELECT g.id, g.name, g.created_by, (SELECT COUNT(*) FROM team_group_members x JOIN users u ON u.id = x.user_id AND u.active = 1 WHERE x.group_id = g.id) AS n
      FROM team_groups g JOIN team_group_members m ON m.group_id = g.id AND m.user_id = ? ORDER BY g.name`).all(userId)) {
    list.push({ id: `g:${g.id}`, group_id: g.id, name: g.name, kind: 'grupo', members_count: g.n, created_by: g.created_by });
  }
  for (const u of db.prepare('SELECT id, name FROM users WHERE active = 1 AND COALESCE(company_id, 1) = 1 AND id != ? ORDER BY name').all(userId)) { // 111
    list.push({ id: dmChannel(userId, u.id), name: u.name, kind: 'dm', user_id: u.id });
  }
  return list.map((c) => ({ ...c, unread: unread(userId, c.id), last: lastMessage(c.id) }))
    .sort((a, b) => {
      const rank = (c) => ({ geral: 0, grupo: 1 }[c.kind] ?? 2);
      return rank(a) - rank(b) || (b.last?.ts || 0) - (a.last?.ts || 0);
    });
}

export const totalUnread = (userId) => channels(userId).reduce((n, c) => n + c.unread, 0);

export function messages(channel, userId) {
  const rows = db.prepare(`SELECT * FROM (
      SELECT t.*, u.name AS user_name FROM team_messages t LEFT JOIN users u ON u.id = t.user_id
      WHERE t.channel = ? ORDER BY t.id DESC LIMIT 300
    ) ORDER BY id ASC`).all(channel);
  markRead(channel, userId);
  return rows;
}

export function markRead(channel, userId) {
  const max = db.prepare('SELECT MAX(id) AS m FROM team_messages WHERE channel = ?').get(channel).m || 0;
  db.prepare(`INSERT INTO team_reads (user_id, channel, last_id) VALUES (?, ?, ?)
    ON CONFLICT(user_id, channel) DO UPDATE SET last_id = MAX(last_id, excluded.last_id)`).run(userId, channel, max);
}

export function send(channel, user, text, contacts = null, file = null) {
  const ids = members(channel, user.id);
  if (!ids) throw new Error('Canal não encontrado');
  let body = String(text || '').trim().slice(0, 4000);
  if (!body && file) body = fileLabel(file.type, file.name);
  if (!body) throw new Error('Mensagem vazia');
  const r = db.prepare('INSERT INTO team_messages (channel, user_id, body, contacts, type, media_file, media_name, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(channel, user.id, body, contacts ? JSON.stringify(contacts) : null, file?.type || null, file?.file || null, file?.name || null, Math.floor(Date.now() / 1000));
  markRead(channel, user.id);
  const message = db.prepare(`SELECT t.*, u.name AS user_name FROM team_messages t
    LEFT JOIN users u ON u.id = t.user_id WHERE t.id = ?`).get(r.lastInsertRowid);
  bus.emit('team', { channel, message, recipients: ids, sender: user });
  return message;
}

// ---------- grupos do chat interno ----------
function groupMemberIds(groupId) {
  return db.prepare('SELECT m.user_id FROM team_group_members m JOIN users u ON u.id = m.user_id AND u.active = 1 WHERE m.group_id = ?').all(groupId).map((r) => r.user_id);
}
function groupRow(groupId) {
  return db.prepare('SELECT * FROM team_groups WHERE id = ?').get(groupId);
}
/** Quem pode mudar nome/membros: quem criou, qualquer membro administrador ou um administrador do sistema. */
function canManage(group, user) {
  if (!group) return false;
  if (user.role === 'admin' || group.created_by === user.id) return true;
  return groupMemberIds(group.id).includes(user.id);
}
function cleanMembers(list, user) {
  const valid = new Set(db.prepare('SELECT id FROM users WHERE active = 1 AND COALESCE(company_id, 1) = 1').all().map((u) => u.id)); // 111
  const ids = [...new Set((Array.isArray(list) ? list : []).map(Number).filter((id) => valid.has(id)))];
  if (!ids.includes(user.id)) ids.push(user.id); // quem cria/edita sempre fica no grupo
  return ids;
}
const notifyGroup = (userIds) => bus.emit('team-refresh', { users: [...new Set(userIds)] });

export function groupDetails(groupId, user) {
  const g = groupRow(groupId);
  if (!g || (!groupMemberIds(g.id).includes(user.id) && user.role !== 'admin')) throw new Error('Grupo não encontrado');
  return { id: g.id, name: g.name, created_by: g.created_by, members: groupMemberIds(g.id), can_manage: canManage(g, user) };
}
export function createGroup(user, { name, members: list }) {
  const nm = String(name || '').trim().slice(0, 60);
  if (!nm) throw new Error('Dê um nome para o grupo');
  const ids = cleanMembers(list, user);
  if (ids.length < 2) throw new Error('Escolha pelo menos um colega para o grupo');
  const id = db.prepare('INSERT INTO team_groups (name, created_by, created_at) VALUES (?, ?, ?)').run(nm, user.id, Math.floor(Date.now() / 1000)).lastInsertRowid;
  const ins = db.prepare('INSERT OR IGNORE INTO team_group_members (group_id, user_id) VALUES (?, ?)');
  ids.forEach((u) => ins.run(id, u));
  systemNote(id, `${user.name} criou o grupo "${nm}"`);
  notifyGroup(ids);
  return groupDetails(id, user);
}
export function updateGroup(user, groupId, { name, members: list }) {
  const g = groupRow(groupId);
  if (!canManage(g, user)) throw new Error('Você não pode alterar este grupo');
  const before = groupMemberIds(g.id);
  if (name !== undefined) {
    const nm = String(name || '').trim().slice(0, 60);
    if (!nm) throw new Error('Dê um nome para o grupo');
    if (nm !== g.name) { db.prepare('UPDATE team_groups SET name = ? WHERE id = ?').run(nm, g.id); systemNote(g.id, `${user.name} renomeou o grupo para "${nm}"`); }
  }
  if (list !== undefined) {
    const ids = cleanMembers(list, user);
    if (ids.length < 2) throw new Error('O grupo precisa ter pelo menos 2 pessoas');
    const added = ids.filter((id) => !before.includes(id));
    const removed = before.filter((id) => !ids.includes(id));
    const ins = db.prepare('INSERT OR IGNORE INTO team_group_members (group_id, user_id) VALUES (?, ?)');
    added.forEach((u) => ins.run(g.id, u));
    const del = db.prepare('DELETE FROM team_group_members WHERE group_id = ? AND user_id = ?');
    removed.forEach((u) => del.run(g.id, u));
    const names = (ids2) => ids2.map((id) => db.prepare('SELECT name FROM users WHERE id = ?').get(id)?.name).filter(Boolean).join(', ');
    if (added.length) systemNote(g.id, `${user.name} adicionou ${names(added)}`);
    if (removed.length) systemNote(g.id, `${user.name} removeu ${names(removed)}`);
  }
  notifyGroup([...before, ...groupMemberIds(g.id)]);
  return groupDetails(g.id, user);
}
export function leaveGroup(user, groupId) {
  const g = groupRow(groupId);
  const before = g ? groupMemberIds(g.id) : [];
  if (!before.includes(user.id)) throw new Error('Grupo não encontrado');
  db.prepare('DELETE FROM team_group_members WHERE group_id = ? AND user_id = ?').run(g.id, user.id);
  systemNote(g.id, `${user.name} saiu do grupo`);
  if (!groupMemberIds(g.id).length) deleteGroup({ role: 'admin' }, g.id, true);
  notifyGroup(before);
}
export function deleteGroup(user, groupId, silent) {
  const g = groupRow(groupId);
  if (!g || !(user.role === 'admin' || g.created_by === user.id)) throw new Error('Só quem criou o grupo ou um administrador pode apagar');
  const before = groupMemberIds(g.id);
  db.prepare('DELETE FROM team_messages WHERE channel = ?').run(`g:${g.id}`);
  db.prepare('DELETE FROM team_reads WHERE channel = ?').run(`g:${g.id}`);
  db.prepare('DELETE FROM team_groups WHERE id = ?').run(g.id);
  if (!silent) notifyGroup(before);
}
/** Aviso dentro do grupo (sem autor), igual ao WhatsApp: "Fulano adicionou Ciclano" */
function systemNote(groupId, text) {
  const channel = `g:${groupId}`;
  const r = db.prepare('INSERT INTO team_messages (channel, user_id, body, ts) VALUES (?, NULL, ?, ?)').run(channel, `ℹ️ ${text}`, Math.floor(Date.now() / 1000));
  const message = db.prepare('SELECT t.*, NULL AS user_name FROM team_messages t WHERE t.id = ?').get(r.lastInsertRowid);
  bus.emit('team', { channel, message, recipients: groupMemberIds(groupId), sender: null });
}
