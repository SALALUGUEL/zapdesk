import Anthropic from '@anthropic-ai/sdk';
import { db, getSetting } from './db.js';

// Modelo escolhido no painel: 'economico' (Haiku) ou 'inteligente' (Opus). CLAUDE_MODEL no .env tem prioridade.
const MODELS = { economico: 'claude-haiku-5-5', inteligente: 'claude-opus-5-5' };
const currentModel = () => process.env.CLAUDE_MODEL || MODELS[getSetting('ai_model')] || MODELS.inteligente;
// Modelos que aceitam o fallback automático em caso de recusa
const SUPPORTS_FALLBACK = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2'];
const EFFORT = process.env.CLAUDE_EFFORT || 'low'; // respostas de chat: rápido é melhor

// A chave pode vir do painel (Configurações) ou da variável ANTHROPIC_API_KEY
const apiKey = () => getSetting('anthropic_api_key') || process.env.ANTHROPIC_API_KEY || null;
export const aiEnabled = () => !!(apiKey() || process.env.ANTHROPIC_AUTH_TOKEN);

let client = null;
let clientKey = null;
function getClient() {
  const key = apiKey();
  if (!client || clientKey !== key) {
    client = key ? new Anthropic({ apiKey: key }) : new Anthropic();
    clientKey = key;
  }
  return client;
}

const TYPE_LABEL = {
  image: '[imagem]', audio: '[áudio]', video: '[vídeo]', document: '[documento]', sticker: '[figurinha]', other: '[mensagem]',
};

function transcript(chatId, limit = 40) {
  const rows = db.prepare(`
    SELECT * FROM (
      SELECT m.*, u.name AS user_name FROM messages m
      LEFT JOIN users u ON u.id = m.user_id
      WHERE m.chat_id = ? AND m.type != 'system'
      ORDER BY m.ts DESC LIMIT ?
    ) ORDER BY ts ASC`).all(chatId, limit);

  return rows.map((m) => {
    const who = m.type === 'note'
      ? `Nota interna da equipe, o cliente não viu${m.user_name ? ` (${m.user_name})` : ''}`
      : m.from_me ? `Atendente${m.user_name ? ` (${m.user_name})` : ''}` : `Cliente${m.author ? ` (${m.author})` : ''}`;
    const when = new Date(m.ts * 1000).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const text = [m.type !== 'text' && m.type !== 'note' ? TYPE_LABEL[m.type] : '', m.body || ''].filter(Boolean).join(' ');
    return `[${when}] ${who}: ${text}`;
  }).join('\n');
}

async function ask(system, userText) {
  const model = currentModel();
  const fallback = SUPPORTS_FALLBACK.includes(model)
    ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } // se recusar, a API tenta outro modelo
    : {};
  const response = await getClient().beta.messages.create({
    model,
    max_tokens: 4000,
    output_config: { effort: EFFORT },
    ...fallback,
    system,
    messages: [{ role: 'user', content: userText }],
  });
  if (response.stop_reason === 'refusal') {
    throw new Error('A IA não quis responder a esta conversa.');
  }
  return response.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
}

function baseSystem() {
  return `Você ajuda os atendentes de uma empresa que atende clientes pelo WhatsApp.

Sobre a empresa e regras de atendimento:
<empresa>
${getSetting('company_context') || ''}
</empresa>

Nunca invente preços, prazos, valores ou informações que não estejam na conversa ou no texto da empresa acima. Se faltar informação, a resposta deve pedir ao cliente o dado que falta ou dizer que vai verificar.`;
}

export async function suggestReply(chatId, instruction) {
  const conv = transcript(chatId);
  if (!conv) throw new Error('Conversa sem mensagens.');
  return ask(
    `${baseSystem()}

Sua tarefa: escrever a PRÓXIMA mensagem que o atendente vai enviar ao cliente. Escreva em português do Brasil, tom cordial e direto, no estilo do WhatsApp (curta, sem markdown, no máximo 1 emoji quando fizer sentido). Responda SOMENTE com o texto da mensagem, sem aspas e sem explicações.`,
    `Conversa até agora:\n<conversa>\n${conv}\n</conversa>${instruction ? `\n\nOrientação do atendente para esta resposta: ${instruction}` : ''}`,
  );
}

export async function summarize(chatId) {
  const conv = transcript(chatId, 200);
  if (!conv) throw new Error('Conversa sem mensagens.');
  return ask(
    `${baseSystem()}

Sua tarefa: resumir a conversa para um atendente que vai assumir o caso agora. Use no máximo 6 linhas curtas, começando cada uma com "• ". Inclua: o que o cliente quer, o que já foi feito/respondido, o que está pendente e o próximo passo sugerido.`,
    `<conversa>\n${conv}\n</conversa>`,
  );
}
