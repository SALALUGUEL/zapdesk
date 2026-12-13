import { db } from '../db.js';
import { getChat, updateChat, systemNote } from '../chats.js';
import { migration } from '../core/migrate.js';
import { endSession, hasSession } from './agent.js';

// Estado da IA (Lion) por conversa. Derivado dos fatos da conversa, mais uma pausa manual:
//   encerrado           conversa fechada
//   ia_pausada          alguém pausou a IA nesta conversa (só volta quando uma pessoa retomar)
//   atendimento_humano  há atendente responsável
//   aguardando_humano   está na fila de um setor, sem o Lion e sem atendente
//   ia_ativa            o Lion está conduzindo a conversa agora
//   robo                o robô do menu (ou nenhum atendimento ainda)
// Quando uma pessoa assume, o Lion sai (bot.js: humanTookOver / handleNow). A retomada é sempre manual.

migration('020_ia_por_conversa', (d) => {
  const cols = d.prepare('PRAGMA table_info(chats)').all().map((c) => c.name);
  if (!cols.includes('ai_paused')) d.exec('ALTER TABLE chats ADD COLUMN ai_paused INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('ai_paused_by')) d.exec('ALTER TABLE chats ADD COLUMN ai_paused_by TEXT');
  if (!cols.includes('ai_paused_at')) d.exec('ALTER TABLE chats ADD COLUMN ai_paused_at INTEGER');
});

export const ROTULOS = {
  ia_ativa: 'IA ativa', ia_pausada: 'IA pausada', atendimento_humano: 'Atendimento humano',
  aguardando_humano: 'Aguardando humano', encerrado: 'Encerrado', robo: 'Robô do menu',
};

export function aiState(chat) {
  if (!chat) return null;
  if (chat.status === 'fechada') return 'encerrado';
  if (chat.ai_paused) return 'ia_pausada';
  if (chat.assigned_to) return 'atendimento_humano';
  if (chat.bot_state === 'lion' && hasSession(chat.id)) return 'ia_ativa';
  if (chat.status === 'fila' && chat.bot_state !== 'awaiting') return 'aguardando_humano';
  return 'robo';
}
export const aiInfo = (chat) => { const e = aiState(chat); return e ? { estado: e, rotulo: ROTULOS[e], pausada_por: chat.ai_paused ? chat.ai_paused_by : null } : null; };

/** Pausa a IA: o Lion sai e a conversa fica para a equipe (fila do setor, se ainda não há atendente). */
export function pauseAI(chatId, actor) {
  const chat = getChat(chatId);
  if (!chat) throw new Error('Conversa não encontrada');
  if (chat.ai_paused) return getChat(chatId);
  endSession(chatId);
  db.prepare('UPDATE chats SET ai_paused = 1, ai_paused_by = ?, ai_paused_at = ? WHERE id = ?').run(String(actor || 'sistema'), Math.floor(Date.now() / 1000), chatId);
  if (chat.status !== 'fechada' && !chat.assigned_to) updateChat(chatId, { bot_state: null, status: 'fila' });
  else if (chat.bot_state === 'lion') updateChat(chatId, { bot_state: null });
  systemNote(chatId, `IA pausada por ${actor || 'sistema'}`);
  return getChat(chatId);
}

/** Retomada manual. Não reinicia o Lion sozinha: ele volta quando o cliente escolher esse atendimento no menu. */
export function resumeAI(chatId, actor) {
  const chat = getChat(chatId);
  if (!chat) throw new Error('Conversa não encontrada');
  if (!chat.ai_paused) return chat;
  db.prepare('UPDATE chats SET ai_paused = 0, ai_paused_by = NULL, ai_paused_at = NULL WHERE id = ?').run(chatId);
  systemNote(chatId, `IA retomada por ${actor || 'sistema'}`);
  return getChat(chatId);
}
