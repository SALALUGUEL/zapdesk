import { generateVAPIDKeys, setVapidDetails, sendNotification } from 'web-push';
import { db, getSetting, setSetting } from './db.js';
import { bus } from './chats.js';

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

const PREVIEW = { image: '📷 Imagem', audio: '🎤 Áudio', video: '🎬 Vídeo', document: '📄 Documento', sticker: '🏷️ Figurinha' };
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
  if (chat.bot_state === 'awaiting') return; // cliente ainda escolhendo o setor no menu
  // Conversa com dono: avisa só o responsável. Na fila: avisa quem atende aquele setor.
  const userIds = chat.status === 'atendimento' && chat.assigned_to ? [chat.assigned_to] : queueUsers(chat.department_id);
  const who = chat.name || (chat.phone ? `+${chat.phone}` : 'Cliente');
  const body = [message.author ? `${message.author}:` : '', message.body || PREVIEW[message.type] || 'Nova mensagem']
    .filter(Boolean).join(' ').slice(0, 180);
  notifyUsers(userIds, { title: who, body, chatId: chat.id }).catch((err) => console.error(err));
});

/** Quem atende a fila de um setor: quem é do setor + quem não tem setor definido (atende tudo). */
function queueUsers(departmentId) {
  return db.prepare(`SELECT u.id FROM users u WHERE u.active = 1 AND (
      NOT EXISTS (SELECT 1 FROM user_departments ud WHERE ud.user_id = u.id)
      OR ? IS NULL
      OR EXISTS (SELECT 1 FROM user_departments ud WHERE ud.user_id = u.id AND ud.department_id = ?))`)
    .all(departmentId ?? null, departmentId ?? null).map((u) => u.id);
}

// Cliente escolheu o setor (ou foi transferido): avisa a fila daquele setor
bus.on('queued', ({ chat }) => {
  const who = chat.name || (chat.phone ? `+${chat.phone}` : 'Cliente');
  // Mostra o que o cliente escreveu (pulando a resposta do menu, que é só um número)
  const said = db.prepare("SELECT body FROM messages WHERE chat_id = ? AND from_me = 0 AND body IS NOT NULL ORDER BY ts DESC LIMIT 10")
    .all(chat.id).map((m) => m.body).find((b) => !/^\s*\*?\d{1,2}\s*$/.test(b));
  const body = `${chat.department_name ? `Setor ${chat.department_name}: ` : ''}${said || 'Nova conversa na fila'}`.slice(0, 180);
  notifyUsers(queueUsers(chat.department_id), { title: who, body, chatId: chat.id }).catch((err) => console.error(err));
});

// Chat da equipe: avisa os outros participantes do canal
bus.on('team', ({ channel, message, recipients, sender }) => {
  const others = recipients.filter((id) => id !== sender.id);
  const title = channel === 'geral' ? `Equipe · ${sender.name}` : `${sender.name} (mensagem direta)`;
  notifyUsers(others, { title, body: message.body.slice(0, 180), team: channel }).catch((err) => console.error(err));
});
