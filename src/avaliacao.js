// Avaliação no Google: quem dá nota alta na pesquisa de satisfação recebe o link para avaliar a SAL no Google.
// No máximo um convite por cliente a cada 90 dias (para não incomodar quem é atendido toda semana).
import { db, getSetting } from './db.js';
import { migration } from './core/migrate.js';

migration('029_avaliacao_google', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS google_review_invites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id TEXT NOT NULL,
    ticket_id INTEGER,
    rating INTEGER,
    sent_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_grev_chat ON google_review_invites(chat_id, sent_at);
  CREATE INDEX IF NOT EXISTS idx_grev_sent ON google_review_invites(sent_at);`);
});

export const REVIEW_DEFAULTS = {
  google_review_enabled: '0',
  google_review_url: '',
  google_review_min: '4',
  msg_google_review: 'Que bom que você gostou! 😊 Se puder, deixe sua avaliação da SAL no Google. Leva menos de 1 minuto e ajuda muito: {link}',
};
const INTERVAL_DAYS = 90;
const now = () => Math.floor(Date.now() / 1000);
const setting = (k) => getSetting(k) ?? REVIEW_DEFAULTS[k];

/** Endereço aceito: só https (link do Google Meu Negócio, g.page, maps ou search.google). */
export function validReviewUrl(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    return u.protocol === 'https:' ? u.toString().slice(0, 500) : null;
  } catch { return null; }
}

/** Mensagem a mandar (ou null) para esta nota. Registra o envio. */
export function reviewInvite(chatId, rating, ticketId = null) {
  if (setting('google_review_enabled') !== '1') return null;
  const url = validReviewUrl(setting('google_review_url'));
  if (!url) return null;
  const min = Math.min(5, Math.max(1, Number(setting('google_review_min')) || 4));
  if (!(Number(rating) >= min)) return null;
  const recent = db.prepare('SELECT 1 FROM google_review_invites WHERE chat_id = ? AND sent_at > ?').get(chatId, now() - INTERVAL_DAYS * 86400);
  if (recent) return null;
  db.prepare('INSERT INTO google_review_invites (chat_id, ticket_id, rating, sent_at) VALUES (?, ?, ?, ?)').run(chatId, ticketId, Number(rating), now());
  const tpl = setting('msg_google_review') || REVIEW_DEFAULTS.msg_google_review;
  return tpl.includes('{link}') ? tpl.replaceAll('{link}', url) : `${tpl}\n${url}`;
}

/** Convites enviados desde `since` (para o painel). */
export const invitesSince = (since) => db.prepare('SELECT COUNT(*) FROM google_review_invites WHERE sent_at >= ?').pluck().get(since);
