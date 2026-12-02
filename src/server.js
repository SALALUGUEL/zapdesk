import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import { Server as SocketServer } from 'socket.io';
import { db, DATA_DIR, getSetting, setSetting } from './db.js';
import { bus, getChat, getMessage, recordMessage, updateChat, systemNote } from './chats.js';
import * as wa from './whatsapp.js';
import * as ai from './ai.js';
import * as push from './push.js';
import * as team from './team.js';
import * as bot from './bot.js';
import * as backup from './backup.js';

const PORT = Number(process.env.PORT || 3000);
const MEDIA_DIR = path.join(DATA_DIR, 'media');
const COOKIE = 'zapdesk_session';
const SESSION_DAYS = 30;

const app = express();
app.use(express.json({ limit: '1mb' }));

// ---------- autenticação ----------
function parseCookies(header = '') {
  return Object.fromEntries(header.split(';').map((p) => p.trim().split('=')).filter(([k]) => k).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
}
function userFromCookie(header) {
  const token = parseCookies(header)[COOKIE];
  if (!token) return null;
  const minCreated = Date.now() - SESSION_DAYS * 864e5;
  return db.prepare(`
    SELECT u.id, u.name, u.username, u.role FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ? AND u.active = 1 AND s.created_at > ?`).get(token, minCreated) || null;
}
function auth(req, res, next) {
  req.user = userFromCookie(req.headers.cookie);
  if (!req.user) return res.status(401).json({ error: 'Faça login' });
  next();
}
function admin(req, res, next) {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Apenas administradores' });
  next();
}
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((err) => {
  console.error(err);
  res.status(400).json({ error: err.message || 'Erro' });
});

app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  const user = db.prepare('SELECT * FROM users WHERE username = ? AND active = 1').get(String(username || '').trim().toLowerCase());
  if (!user || !bcrypt.compareSync(String(password || ''), user.password_hash)) {
    return res.status(401).json({ error: 'Usuário ou senha incorretos' });
  }
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').run(token, user.id, Date.now());
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure ? '; Secure' : ''}`);
  res.json({ ok: true });
});

app.post('/api/logout', (req, res) => {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; Max-Age=0`);
  res.json({ ok: true });
});

// Setores de um usuário (vazio = atende todos os setores)
const userDepartments = (userId) => db.prepare('SELECT department_id FROM user_departments WHERE user_id = ?').all(userId).map((r) => r.department_id);

app.get('/api/me', auth, (req, res) => res.json({ ...req.user, ai: ai.aiEnabled(), whatsapp: wa.getState(), team_unread: team.totalUnread(req.user.id), departments: userDepartments(req.user.id) }));

// ---------- conversas ----------
app.get('/api/chats', auth, (req, res) => {
  const { filter = 'fila', q = '' } = req.query;
  const where = [];
  const params = { me: req.user.id, q: `%${q}%` };
  // Fila: sem quem ainda está escolhendo setor; atendente com setores vê só os dele (e os sem setor)
  const depts = req.user.role === 'admin' ? [] : userDepartments(req.user.id);
  const deptFilter = depts.length ? `(c.department_id IS NULL OR c.department_id IN (${depts.map(Number).join(',')}))` : '1';
  if (filter === 'fila') where.push(`c.status = 'fila' AND c.bot_state IS NULL AND ${deptFilter}`);
  if (filter === 'minhas') where.push("c.status = 'atendimento' AND c.assigned_to = @me");
  if (filter === 'todas') where.push("c.status != 'fechada'");
  if (filter === 'fechadas') where.push("c.status = 'fechada'");
  if (q) where.push('(c.name LIKE @q OR c.phone LIKE @q OR c.last_message LIKE @q)');
  const rows = db.prepare(`
    SELECT c.*, u.name AS assigned_name, d.name AS department_name FROM chats c
    LEFT JOIN users u ON u.id = c.assigned_to LEFT JOIN departments d ON d.id = c.department_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY c.last_at DESC LIMIT 300`).all(params);
  const counts = db.prepare(`
    SELECT
      SUM(status = 'fila' AND bot_state IS NULL AND ${deptFilter.replaceAll('c.', '')}) AS fila,
      SUM(status = 'atendimento' AND assigned_to = ?) AS minhas,
      SUM(status != 'fechada') AS todas
    FROM chats`).get(req.user.id);
  res.json({ chats: rows, counts });
});

app.get('/api/chats/:id/messages', auth, (req, res) => {
  const chat = getChat(req.params.id);
  if (!chat) return res.status(404).json({ error: 'Conversa não encontrada' });
  const messages = db.prepare(`
    SELECT * FROM (
      SELECT m.*, u.name AS user_name FROM messages m LEFT JOIN users u ON u.id = m.user_id
      WHERE m.chat_id = ? ORDER BY m.ts DESC, m.rowid DESC LIMIT 500
    ) ORDER BY ts ASC`).all(req.params.id);
  if (chat.unread) updateChat(chat.id, { unread: 0 });
  res.json({ chat: getChat(chat.id), messages });
});

const upload = multer({
  storage: multer.diskStorage({
    destination: MEDIA_DIR,
    filename: (req, file, cb) => cb(null, `up-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${path.extname(file.originalname).slice(0, 10)}`),
  }),
  limits: { fileSize: 60 * 1024 * 1024 },
});

app.post('/api/chats/:id/messages', auth, upload.single('file'), wrap(async (req, res) => {
  const chat = getChat(req.params.id);
  if (!chat) throw new Error('Conversa não encontrada');
  const text = String(req.body.text || '').trim();
  if (!text && !req.file) throw new Error('Mensagem vazia');

  const signed = getSetting('sign_messages') === '1' && text ? `*${req.user.name}:*\n${text}` : text;
  let sent;
  let type = 'text';
  if (req.file) {
    const mime = req.file.mimetype || 'application/octet-stream';
    type = mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : 'document';
    sent = await wa.sendMedia(chat.id, { file: req.file.filename, mime, name: req.file.originalname, caption: signed || undefined });
  } else {
    sent = await wa.sendText(chat.id, signed);
  }

  bot.humanTookOver(chat.id);
  // Quem responde assume a conversa, se ninguém tiver assumido
  if (chat.status !== 'atendimento' || !chat.assigned_to) {
    updateChat(chat.id, { status: 'atendimento', assigned_to: req.user.id });
  }

  const result = recordMessage({
    chatId: chat.id,
    incoming: false,
    message: {
      id: sent.key.id,
      from_me: 1,
      user_id: req.user.id,
      type,
      body: text || null,
      media_file: req.file?.filename || null,
      media_name: req.file?.originalname || null,
      ts: Math.floor(Date.now() / 1000),
    },
  });
  res.json(result?.message || getMessage(sent.key.id));
}));

app.post('/api/chats/new', auth, wrap(async (req, res) => {
  let digits = String(req.body.phone || '').replace(/\D/g, '');
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`; // número brasileiro sem DDI
  if (digits.length < 12) throw new Error('Informe o número com DDD');
  const jid = await wa.checkNumber(digits);
  if (!jid) throw new Error('Este número não tem WhatsApp');
  db.prepare(`INSERT OR IGNORE INTO chats (id, phone, name, status, last_at) VALUES (?, ?, ?, 'atendimento', ?)`)
    .run(jid, jid.split('@')[0], req.body.name || null, Math.floor(Date.now() / 1000));
  const chat = updateChat(jid, { status: 'atendimento', assigned_to: req.user.id });
  res.json(chat);
}));

app.get('/api/groups', auth, wrap(async (req, res) => res.json(await wa.listGroups())));
app.post('/api/groups/open', auth, wrap(async (req, res) => {
  const group = (await wa.listGroups()).find((g) => g.id === req.body.id);
  if (!group) throw new Error('Grupo não encontrado');
  db.prepare(`INSERT OR IGNORE INTO chats (id, name, status, last_at) VALUES (?, ?, 'fila', ?)`)
    .run(group.id, `👥 ${group.name}`, Math.floor(Date.now() / 1000));
  res.json(updateChat(group.id, { status: 'atendimento', assigned_to: req.user.id }));
}));

app.post('/api/chats/:id/assign', auth, (req, res) => {
  const chat = getChat(req.params.id);
  if (!chat) return res.status(404).json({ error: 'Conversa não encontrada' });
  if (req.body.department_id !== undefined) {
    const dept = db.prepare('SELECT * FROM departments WHERE id = ?').get(req.body.department_id);
    if (!dept) return res.status(400).json({ error: 'Setor inválido' });
    updateChat(chat.id, { status: 'fila', assigned_to: null, department_id: dept.id, bot_state: null });
    systemNote(chat.id, `${req.user.name} transferiu para o setor ${dept.name}`);
    bus.emit('queued', { chat: getChat(chat.id) });
    return res.json(getChat(chat.id));
  }
  const userId = req.body.user_id === undefined ? req.user.id : req.body.user_id;
  if (userId === null) {
    updateChat(chat.id, { status: 'fila', assigned_to: null });
    systemNote(chat.id, `${req.user.name} devolveu a conversa para a fila`);
  } else {
    const target = db.prepare('SELECT id, name FROM users WHERE id = ? AND active = 1').get(userId);
    if (!target) return res.status(400).json({ error: 'Usuário inválido' });
    updateChat(chat.id, { status: 'atendimento', assigned_to: target.id, bot_state: null });
    systemNote(chat.id, target.id === req.user.id ? `${req.user.name} assumiu a conversa` : `${req.user.name} transferiu para ${target.name}`);
  }
  res.json(getChat(chat.id));
});

app.post('/api/chats/:id/close', auth, wrap(async (req, res) => {
  const chat = getChat(req.params.id);
  if (!chat) throw new Error('Conversa não encontrada');
  updateChat(chat.id, { status: 'fechada', unread: 0, bot_state: null });
  systemNote(chat.id, `${req.user.name} finalizou o atendimento`);
  if (req.body?.silent !== true) await bot.onClose(chat.id);
  res.json(getChat(chat.id));
}));

// ---------- backup ----------
app.get('/api/backup', auth, admin, (req, res) => res.json(backup.status()));
app.post('/api/backup/run', auth, admin, wrap(async (req, res) => res.json(await backup.runBackup())));
app.get('/api/backup/download', auth, admin, wrap(async (req, res) => {
  const file = path.join(DATA_DIR, 'backups', `download-${Date.now()}.db`);
  await backup.snapshot(file);
  res.download(file, `zapdesk-backup-${new Date().toISOString().slice(0, 10)}.db`, () => fs.rmSync(file, { force: true }));
}));
app.post('/api/backup/dropbox/start', auth, admin, wrap(async (req, res) => res.json({ url: backup.dropboxStart(req.body?.app_key) })));
app.post('/api/backup/dropbox/finish', auth, admin, wrap(async (req, res) => {
  await backup.dropboxFinish(req.body?.code);
  res.json(await backup.runBackup()); // já faz o primeiro envio
}));
app.post('/api/backup/dropbox/disconnect', auth, admin, (req, res) => { backup.dropboxDisconnect(); res.json({ ok: true }); });

// ---------- setores ----------
app.get('/api/departments', auth, (req, res) => res.json(bot.departments(false)));
app.post('/api/departments', auth, admin, (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Informe o nome do setor' });
  const pos = (db.prepare('SELECT MAX(position) AS m FROM departments').get().m || 0) + 1;
  db.prepare('INSERT INTO departments (name, position) VALUES (?, ?)').run(name, pos);
  res.json(bot.departments(false));
});
app.patch('/api/departments/:id', auth, admin, (req, res) => {
  const { name, active, position } = req.body || {};
  if (name !== undefined && String(name).trim()) db.prepare('UPDATE departments SET name = ? WHERE id = ?').run(String(name).trim(), req.params.id);
  if (active !== undefined) db.prepare('UPDATE departments SET active = ? WHERE id = ?').run(active ? 1 : 0, req.params.id);
  if (Number.isInteger(position) && position > 0) db.prepare('UPDATE departments SET position = ? WHERE id = ?').run(position, req.params.id);
  res.json(bot.departments(false));
});
app.put('/api/users/:id/departments', auth, admin, (req, res) => {
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter(Number.isInteger);
  db.transaction(() => {
    db.prepare('DELETE FROM user_departments WHERE user_id = ?').run(req.params.id);
    for (const d of ids) db.prepare('INSERT OR IGNORE INTO user_departments (user_id, department_id) VALUES (?, ?)').run(req.params.id, d);
  })();
  res.json({ ok: true });
});

// Nota interna: fica na conversa, só a equipe vê, nunca vai para o cliente
app.post('/api/chats/:id/notes', auth, wrap(async (req, res) => {
  const chat = getChat(req.params.id);
  if (!chat) throw new Error('Conversa não encontrada');
  const text = String(req.body.text || '').trim().slice(0, 4000);
  if (!text) throw new Error('Nota vazia');
  const id = `note-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  db.prepare(`INSERT INTO messages (id, chat_id, from_me, user_id, type, body, ts) VALUES (?, ?, 1, ?, 'note', ?, ?)`)
    .run(id, chat.id, req.user.id, text, Math.floor(Date.now() / 1000));
  const message = getMessage(id);
  bus.emit('message', { chat: getChat(chat.id), message });
  res.json(message);
}));

// ---------- chat da equipe ----------
app.get('/api/team', auth, (req, res) => res.json(team.channels(req.user.id)));
app.get('/api/team/:channel', auth, (req, res) => {
  if (!team.members(req.params.channel, req.user.id)) return res.status(404).json({ error: 'Canal não encontrado' });
  res.json(team.messages(req.params.channel, req.user.id));
});
app.post('/api/team/:channel', auth, wrap(async (req, res) => res.json(team.send(req.params.channel, req.user, req.body.text))));
app.post('/api/team/:channel/read', auth, (req, res) => {
  if (team.members(req.params.channel, req.user.id)) team.markRead(req.params.channel, req.user.id);
  res.json({ ok: true });
});

app.post('/api/chats/:id/rename', auth, (req, res) => {
  res.json(updateChat(req.params.id, { name: String(req.body.name || '').trim() || null }));
});

// ---------- Claude ----------
app.post('/api/chats/:id/ai/suggest', auth, wrap(async (req, res) => {
  if (!ai.aiEnabled()) throw new Error('Cadastre a chave da Claude em Configurações › IA e geral');
  res.json({ text: await ai.suggestReply(req.params.id, String(req.body.instruction || '').trim()) });
}));
app.post('/api/chats/:id/ai/summary', auth, wrap(async (req, res) => {
  if (!ai.aiEnabled()) throw new Error('Cadastre a chave da Claude em Configurações › IA e geral');
  res.json({ text: await ai.summarize(req.params.id) });
}));

// ---------- notificações ----------
app.get('/api/push/key', auth, (req, res) => res.json({ key: push.publicKey() }));
app.post('/api/push/subscribe', auth, wrap(async (req, res) => {
  push.subscribe(req.user.id, req.body);
  res.json({ ok: true });
}));
app.post('/api/push/unsubscribe', auth, (req, res) => {
  if (req.body?.endpoint) push.unsubscribe(String(req.body.endpoint));
  res.json({ ok: true });
});

// ---------- respostas rápidas ----------
app.get('/api/quick-replies', auth, (req, res) => res.json(db.prepare('SELECT * FROM quick_replies ORDER BY shortcut').all()));
app.post('/api/quick-replies', auth, admin, (req, res) => {
  const { shortcut, text } = req.body || {};
  if (!shortcut || !text) return res.status(400).json({ error: 'Preencha atalho e texto' });
  const r = db.prepare('INSERT INTO quick_replies (shortcut, text) VALUES (?, ?)').run(String(shortcut).trim(), String(text));
  res.json({ id: r.lastInsertRowid });
});
app.delete('/api/quick-replies/:id', auth, admin, (req, res) => {
  db.prepare('DELETE FROM quick_replies WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- usuários ----------
app.get('/api/users', auth, (req, res) => {
  res.json(db.prepare('SELECT id, name, username, role, active FROM users ORDER BY name').all()
    .map((u) => ({ ...u, departments: userDepartments(u.id) })));
});
app.post('/api/users', auth, admin, (req, res) => {
  const { name, username, password, role } = req.body || {};
  if (!name || !username || !password) return res.status(400).json({ error: 'Preencha nome, usuário e senha' });
  try {
    db.prepare('INSERT INTO users (name, username, password_hash, role) VALUES (?, ?, ?, ?)')
      .run(String(name).trim(), String(username).trim().toLowerCase(), bcrypt.hashSync(String(password), 10), role === 'admin' ? 'admin' : 'agent');
    res.json({ ok: true });
  } catch {
    res.status(400).json({ error: 'Esse usuário já existe' });
  }
});
app.patch('/api/users/:id', auth, (req, res) => {
  const id = Number(req.params.id);
  const isSelf = id === req.user.id;
  if (!isSelf && req.user.role !== 'admin') return res.status(403).json({ error: 'Apenas administradores' });
  const { name, password, role, active } = req.body || {};
  if (name) db.prepare('UPDATE users SET name = ? WHERE id = ?').run(String(name).trim(), id);
  if (password) {
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(String(password), 10), id);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND ? = 0').run(id, isSelf ? 1 : 0);
  }
  if (req.user.role === 'admin' && !isSelf) {
    if (role) db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role === 'admin' ? 'admin' : 'agent', id);
    if (active !== undefined) {
      db.prepare('UPDATE users SET active = ? WHERE id = ?').run(active ? 1 : 0, id);
      if (!active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    }
  }
  res.json({ ok: true });
});

// ---------- configurações e WhatsApp ----------
app.get('/api/settings', auth, admin, (req, res) => {
  let hours = {};
  try { hours = JSON.parse(getSetting('hours')); } catch { /* padrão */ }
  res.json({
    company_context: getSetting('company_context'), sign_messages: getSetting('sign_messages') === '1',
    include_groups: getSetting('include_groups') === '1', has_api_key: ai.aiEnabled(), ai_model: getSetting('ai_model'),
    menu_enabled: getSetting('menu_enabled') === '1', menu_text: getSetting('menu_text'), msg_dept_chosen: getSetting('msg_dept_chosen'),
    hours_enabled: getSetting('hours_enabled') === '1', hours, msg_after_hours: getSetting('msg_after_hours'),
    closing_enabled: getSetting('closing_enabled') === '1', msg_closing: getSetting('msg_closing'),
    open_now: bot.isOpenNow(),
  });
});
app.put('/api/settings', auth, admin, (req, res) => {
  const { company_context, sign_messages, include_groups, anthropic_api_key, ai_model } = req.body || {};
  if (['economico', 'inteligente'].includes(ai_model)) setSetting('ai_model', ai_model);
  if (anthropic_api_key) setSetting('anthropic_api_key', String(anthropic_api_key).trim());
  if (include_groups !== undefined) setSetting('include_groups', include_groups ? '1' : '0');
  if (company_context !== undefined) setSetting('company_context', String(company_context));
  if (sign_messages !== undefined) setSetting('sign_messages', sign_messages ? '1' : '0');
  const b = req.body || {};
  for (const k of ['menu_enabled', 'hours_enabled', 'closing_enabled']) if (b[k] !== undefined) setSetting(k, b[k] ? '1' : '0');
  for (const k of ['menu_text', 'msg_dept_chosen', 'msg_after_hours', 'msg_closing']) if (typeof b[k] === 'string') setSetting(k, b[k].slice(0, 2000));
  if (b.hours && typeof b.hours === 'object') {
    const days = (b.hours.days || []).map(Number).filter((d) => d >= 0 && d <= 6);
    const t = (v, def) => (/^\d{2}:\d{2}$/.test(v) ? v : def);
    setSetting('hours', JSON.stringify({ days, start: t(b.hours.start, '08:00'), end: t(b.hours.end, '18:00') }));
  }
  res.json({ ok: true });
});
app.get('/api/whatsapp', auth, admin, (req, res) => res.json(wa.getState()));
app.post('/api/whatsapp/pair', auth, admin, wrap(async (req, res) => {
  let digits = String(req.body.phone || '').replace(/\D/g, '');
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  res.json({ code: await wa.requestPairingCode(digits) });
}));
app.post('/api/whatsapp/logout', auth, admin, wrap(async (req, res) => {
  await wa.logoutWhatsApp();
  res.json({ ok: true });
}));

// ---------- arquivos ----------
app.get('/media/:file', auth, (req, res) => {
  const file = path.basename(req.params.file);
  const full = path.join(MEDIA_DIR, file);
  if (!fs.existsSync(full)) return res.status(404).end();
  if (req.query.name) res.attachment(String(req.query.name));
  res.sendFile(full);
});

app.use(express.static(path.resolve('public')));

// ---------- tempo real ----------
const server = http.createServer(app);
const io = new SocketServer(server);
io.use((socket, next) => {
  const user = userFromCookie(socket.request.headers.cookie);
  if (!user) return next(new Error('unauthorized'));
  socket.data.user = user;
  next();
});
io.on('connection', (socket) => {
  if (socket.data.user.role === 'admin') socket.emit('wa:status', wa.getState());
  else socket.emit('wa:status', { ...wa.getState(), qr: null });
});
bus.on('message', (data) => io.emit('message', data));
bus.on('chat', (chat) => io.emit('chat', chat));
bus.on('team', ({ channel, message, recipients }) => {
  for (const s of io.sockets.sockets.values()) {
    if (recipients.includes(s.data.user.id)) s.emit('team', { channel, message });
  }
});
bus.on('wa:status', (state) => {
  for (const s of io.sockets.sockets.values()) {
    s.emit('wa:status', s.data.user.role === 'admin' ? state : { ...state, qr: null });
  }
});

server.listen(PORT, () => {
  console.log(`>> ZapDesk rodando em http://localhost:${PORT}`);
  wa.startWhatsApp().catch((err) => console.error('Falha ao iniciar WhatsApp:', err));
});
