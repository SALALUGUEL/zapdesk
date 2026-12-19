import { generateVAPIDKeys, setVapidDetails, sendNotification } from 'web-push';
import { db, getSetting, setSetting } from './db.js';
import { bus } from './chats.js';
import { isOpenNow } from './bot.js';

// Notificações no celular/computador mesmo com o app fechado (Web Push)

db.exec(`
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  keys TEXT NOT NULL,
  created_at INTEGER NOT NULL
);`);

// Chaves VAPID: geradas uma vez e guardadas no banco
if (!getSetting('vapid_public')) {
  const keys = generateVAPIDKeys();
  setSetting('vapid_public', keys.publicKey);
  setSetting('vapid_private', keys.privateKey);
}
setVapidDetails('https://github.com/SALALUGUEL/zapdesk', getSetting('vapid_public'), getSetting('vapid_private'));

export const publicKey = () => getSetting('vapid_public');

export function subscribe(userId, sub) {
  if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) throw new Error('Inscrição inválida');
  db.prepare(`INSERT INTO push_subscriptions (endpoint, user_id, keys, created_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, keys = excluded.keys`)
    .run(sub.endpoint, userId, JSON.stringify(sub.keys), Date.now());
}

export function unsubscribe(endpoint) {
  db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);
}

const PREVIEW = { image: '📷 Imagem', audio: '🎤 Áudio', video: '🎬 Vídeo', gif: '🎞️ GIF', document: '📄 Documento', sticker: '🏷️ Figurinha' };
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || undefined;

export async function notifyUsers(userIds, payload) {
  if (!userIds.length) return;
  const subs = db.prepare(`SELECT * FROM push_subscriptions WHERE user_id IN (${userIds.map(() => '?').join(',')})`).all(...userIds);
  await Promise.all(subs.map(async (s) => {
    try {
      await sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys) }, JSON.stringify(payload), { TTL: 3600, urgency: 'high', proxy });
    } catch (err) {
      // Aparelho desinstalou o app ou revogou a permissão
      if (err.statusCode === 404 || err.statusCode === 410) unsubscribe(s.endpoint);
      else console.error('Falha ao enviar notificação:', err.statusCode || err.message);
    }
  }));
}

bus.on('message', ({ chat, message }) => {
  if (message.from_me || message.type === 'system' || message.type === 'note') return;
  if (chat.bot_state === 'awaiting' || chat.bot_state === 'lion' || chat.status === 'fechada') return; // escolhendo setor no menu, falando com o Lion, ou respondendo a pesquisa
  // Conversa com dono: avisa só o responsável. Na fila: avisa quem atende aquele setor.
  const userIds = chat.members?.length ? chat.members // grupo com equipe: avisa quem acompanha
    : chat.status === 'atendimento' && chat.assigned_to ? [chat.assigned_to] : queueUsers(chat.department_id);
  const who = chat.name || (chat.phone ? `+${chat.phone}` : 'Cliente');
  const body = [message.author ? `${message.author}:` : '', message.body || PREVIEW[message.type] || 'Nova mensagem']
    .filter(Boolean).join(' ').slice(0, 180);
  notifyUsers(userIds, { title: who, body, chatId: chat.id }).catch((err) => console.error(err));
});

/** Quem atende a fila de um setor: quem é do setor + quem não tem setor definido (atende tudo). */
function queueUsers(departmentId) {
  return db.prepare(`SELECT u.id FROM users u WHERE u.active = 1 AND COALESCE(u.company_id, 1) = 1 AND ( -- 111: a fila é da empresa principal
      NOT EXISTS (SELECT 1 FROM user_departments ud WHERE ud.user_id = u.id)
      OR ? IS NULL
      OR EXISTS (SELECT 1 FROM user_departments ud WHERE ud.user_id = u.id AND ud.department_id = ?))`)
    .all(departmentId ?? null, departmentId ?? null).map((u) => u.id);
}

// Cliente escolheu o setor (ou foi transferido): avisa a fila daquele setor
bus.on('queued', ({ chat }) => {
  if (chat.members?.length) return; // grupo com equipe: já avisado pela mensagem
  const who = chat.name || (chat.phone ? `+${chat.phone}` : 'Cliente');
  // Mostra o que o cliente escreveu (pulando a resposta do menu, que é só um número)
  const said = db.prepare("SELECT body FROM messages WHERE chat_id = ? AND from_me = 0 AND body IS NOT NULL ORDER BY ts DESC LIMIT 10")
    .all(chat.id).map((m) => m.body).find((b) => !/^\s*\*?\d{1,2}\s*$/.test(b));
  const body = `${chat.department_name ? `Setor ${chat.department_name}: ` : ''}${said || 'Nova conversa na fila'}`.slice(0, 180);
  notifyUsers(queueUsers(chat.department_id), { title: who, body, chatId: chat.id }).catch((err) => console.error(err));
});

// Chat da equipe: avisa os outros participantes do canal
bus.on('team', ({ channel, message, recipients, sender }) => {
  if (!sender) return; // avisos automáticos do grupo ("Fulano adicionou…") não notificam
  const others = recipients.filter((id) => id !== sender.id);
  const gname = channel.startsWith('g:') ? db.prepare('SELECT name FROM team_groups WHERE id = ?').get(Number(channel.slice(2)))?.name : null;
  const title = channel === 'geral' ? `Equipe · ${sender.name}` : gname ? `${gname} · ${sender.name}` : `${sender.name} (mensagem direta)`;
  notifyUsers(others, { title, body: message.body.slice(0, 180), team: channel }).catch((err) => console.error(err));
});

// Alerta de cliente esperando: se ninguém responde em X minutos (no horário de atendimento), avisa
setInterval(() => {
  const minutes = Number(getSetting('wait_alert_minutes') || 0);
  if (!minutes || !isOpenNow()) return;
  const limit = Math.floor(Date.now() / 1000) - minutes * 60;
  const late = db.prepare(`SELECT c.*, d.name AS department_name FROM chats c LEFT JOIN departments d ON d.id = c.department_id
    WHERE c.waiting_since IS NOT NULL AND c.waiting_since < ? AND c.wait_alerted = 0 AND c.status != 'fechada' AND c.bot_state IS NULL AND c.id NOT LIKE '%@g.us'`).all(limit);
  for (const chat of late) {
    db.prepare('UPDATE chats SET wait_alerted = 1 WHERE id = ?').run(chat.id);
    const mins = Math.round((Date.now() / 1000 - chat.waiting_since) / 60);
    const users = chat.status === 'atendimento' && chat.assigned_to ? [chat.assigned_to] : queueUsers(chat.department_id);
    const who = chat.name || (chat.phone ? `+${chat.phone}` : 'Cliente');
    notifyUsers(users, { title: `⏱ ${who} esperando há ${mins} min`, body: chat.last_message || 'Cliente aguardando resposta', chatId: chat.id })
      .catch((err) => console.error(err));
  }
}, 60 * 1000).unref();
