import Anthropic from '@anthropic-ai/sdk';
import { db, getSetting, setSetting } from './db.js';
import { vaultGet, vaultSet, vaultStatus } from './core/cofre-instalacao.js';

// Modelo escolhido no painel: 'economico' (Haiku) ou 'inteligente' (Opus). CLAUDE_MODEL no .env tem prioridade.
const MODELS = { economico: 'claude-haiku-5-5', inteligente: 'claude-opus-5-5' };
const currentModel = () => process.env.CLAUDE_MODEL || MODELS[getSetting('ai_model')] || MODELS.inteligente;
// Modelos que aceitam o fallback automático em caso de recusa
const SUPPORTS_FALLBACK = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2'];
const EFFORT = process.env.CLAUDE_EFFORT || 'low'; // respostas de chat: rápido é melhor

// A chave pode vir do painel (Configurações) ou da variável ANTHROPIC_API_KEY.
// 116: a do painel fica no cofre cifrado da Central de integrações (src/core/cofre-instalacao.js). Ordem: cofre →
// (sem linha no cofre ou ilegível) ajuste antigo `anthropic_api_key` → variável de ambiente. Apagada no cofre: só a variável.
export function legacyApiKey() { return getSetting('anthropic_api_key') || ''; }
export function apiKey() { // só módulos do servidor (nenhuma rota devolve)
  const v = vaultGet('claude_api', 'api_key');
  if (v.estado === 'ok') return v.valor;
  if (v.estado === 'revogada') return process.env.ANTHROPIC_API_KEY || null;
  return legacyApiKey() || process.env.ANTHROPIC_API_KEY || null;
}
/** Onde está a chave, sem o valor (Central de integrações). */
export function apiKeyStatus() {
  return vaultStatus('claude_api', 'api_key', { envSet: !!process.env.ANTHROPIC_API_KEY, legacySet: !!legacyApiKey() });
}
/** Grava/troca a chave pela tela Ajustes › IA e geral: vai para o cofre e o ajuste antigo (texto puro) é limpo. */
export function saveApiKey(value, userId) {
  if (vaultSet('claude_api', 'api_key', value, userId, 'Chave da API do Claude')) setSetting('anthropic_api_key', '');
  else setSetting('anthropic_api_key', String(value)); // sem cofre nesta execução: lugar antigo, como antes
}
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

async function ask(system, userText, format, requestOptions = {}) {
  const model = currentModel();
  const fallback = SUPPORTS_FALLBACK.includes(model)
    ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } // se recusar, a API tenta outro modelo
    : {};
  const response = await getClient().beta.messages.create({
    model,
    max_tokens: 4000,
    output_config: format ? { effort: EFFORT, format } : { effort: EFFORT },
    ...fallback,
    system,
    messages: [{ role: 'user', content: userText }],
  }, requestOptions);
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

// ---------- Fiscalização: nota da IA para cada atendimento ----------
const EVAL_SCHEMA = {
  type: 'json_schema',
  schema: {
    type: 'object',
    properties: {
      nota: { type: 'integer', description: 'Nota de 0 a 10 para a qualidade do atendimento' },
      resumo: { type: 'string', description: 'O que o cliente queria e como terminou, em 1 ou 2 frases' },
      pontos_positivos: { type: 'array', items: { type: 'string' } },
      pontos_a_melhorar: { type: 'array', items: { type: 'string' } },
      gravidade: { type: 'string', enum: ['ok', 'atencao', 'grave'] },
    },
    required: ['nota', 'resumo', 'pontos_positivos', 'pontos_a_melhorar', 'gravidade'],
    additionalProperties: false,
  },
};

const fmtSecs = (s) => (s == null ? 'não houve' : s < 60 ? `${s} segundos` : `${Math.round(s / 60)} minutos`);

/** Avalia um atendimento finalizado. Retorna { nota, resumo, pontos_positivos, pontos_a_melhorar, gravidade } ou null se não houver conversa. */
export async function evaluateTicket(ticketId) {
  const t = db.prepare(`SELECT t.*, u.name AS agent FROM tickets t LEFT JOIN users u ON u.id = t.assigned_to WHERE t.id = ?`).get(ticketId);
  if (!t) return null;
  const rows = db.prepare(`SELECT m.*, u.name AS user_name FROM messages m LEFT JOIN users u ON u.id = m.user_id
    WHERE m.chat_id = ? AND m.ts >= ? AND m.ts <= ? AND m.type != 'system' ORDER BY m.ts LIMIT 300`).all(t.chat_id, t.opened_at, t.closed_at || 9e9);
  const human = rows.filter((m) => m.from_me && m.user_id);
  if (!rows.some((m) => !m.from_me)) return null; // sem mensagem do cliente: nada a avaliar
  const lines = rows.map((m) => {
    const when = new Date(m.ts * 1000).toLocaleTimeString('pt-BR', { timeZone: getSetting('timezone') || 'America/Cuiaba', hour: '2-digit', minute: '2-digit' });
    const who = m.type === 'note' ? `Nota interna (${m.user_name || 'equipe'}, o cliente não vê)`
      : m.from_me ? (m.user_id ? `Atendente ${m.user_name || ''}`.trim() : 'Robô automático') : 'Cliente';
    const text = [m.type !== 'text' && m.type !== 'note' ? TYPE_LABEL[m.type] : '', m.body || ''].filter(Boolean).join(' ');
    return `[${when}] ${who}: ${text}`;
  }).join('\n');
  const metrics = [
    `Tempo até a primeira resposta de um atendente: ${fmtSecs(t.first_response_at ? t.first_response_at - t.opened_at : null)}`,
    `Duração total: ${fmtSecs((t.closed_at || t.opened_at) - t.opened_at)}`,
    `Mensagens do atendente: ${human.length}`,
    t.rating ? `Nota dada pelo cliente: ${t.rating} de 5` : 'O cliente não deu nota (ou ainda não respondeu a pesquisa).',
  ].join('\n');
  const text = await ask(
    `${baseSystem()}

Você é o supervisor de qualidade do atendimento. Avalie o atendimento abaixo com rigor e justiça, de 0 a 10, considerando:
- Agilidade (tempo de resposta; acima de 10 minutos sem resposta pesa contra)
- Cordialidade e educação (cumprimentar, tratar bem, sem respostas secas)
- Clareza e português correto
- Se resolveu ou encaminhou o pedido do cliente
- Se seguiu as regras da empresa (não prometer preço, prazo ou disponibilidade sem confirmar)
- Encerramento adequado
Mensagens do "Robô automático" não são do atendente: não avalie o atendente por elas.
Notas: 9-10 excelente, 7-8 bom, 5-6 regular, 0-4 ruim. Use "grave" para falta de respeito, informação errada, cliente abandonado ou promessa indevida; "atencao" para problemas que pedem correção; "ok" se estiver tudo bem.
Pontos positivos e a melhorar: frases curtas e práticas, no máximo 3 de cada, endereçadas ao gestor.`,
    `Atendente responsável: ${t.agent || 'não identificado'}\n${metrics}\n\n<conversa>\n${lines}\n</conversa>`,
    EVAL_SCHEMA,
  );
  const r = JSON.parse(text);
  r.nota = Math.max(0, Math.min(10, Math.round(Number(r.nota) || 0)));
  return r;
}

// ---------- LION DOCS: leitura de documentos (ajuda à conferência humana) ----------
const DOC_SCHEMA = {
  type: 'json_schema',
  schema: {
    type: 'object',
    properties: {
      tipo_identificado: { type: 'string', description: 'Que documento parece ser (ex.: CNH, RG, conta de luz, contrato social, cartão CNPJ)' },
      nome: { type: 'string', description: 'Nome da pessoa ou razão social, exatamente como está escrito. Vazio se não houver.' },
      cpf_cnpj: { type: 'string', description: 'CPF ou CNPJ, só dígitos. Vazio se não houver.' },
      numero_documento: { type: 'string', description: 'Número de registro da CNH ou número do RG. Vazio se não houver.' },
      categoria_cnh: { type: 'string', description: 'Categoria da CNH (A, B, AB...). Vazio se não for CNH.' },
      validade: { type: 'string', description: 'Data de validade no formato AAAA-MM-DD. Vazio se não houver.' },
      data_emissao: { type: 'string', description: 'Data de emissão ou de referência (contas) AAAA-MM-DD. Vazio se não houver.' },
      endereco: { type: 'string', description: 'Endereço completo, se houver.' },
      legibilidade: { type: 'string', enum: ['boa', 'regular', 'ruim'] },
      observacoes: { type: 'string', description: 'Algo que o conferente humano deve olhar (cortes, reflexo, partes ilegíveis, sinais de edição). Vazio se nada.' },
    },
    required: ['tipo_identificado', 'nome', 'cpf_cnpj', 'numero_documento', 'categoria_cnh', 'validade', 'data_emissao', 'endereco', 'legibilidade', 'observacoes'],
    additionalProperties: false,
  },
};

/**
 * Lê os dados de um documento (foto ou PDF) para ajudar a conferência.
 * NÃO comprova autenticidade: quem aprova é sempre uma pessoa.
 */
export async function extractDocument(buffer, mime, expectedType) {
  const block = mime === 'application/pdf'
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: buffer.toString('base64') } }
    : { type: 'image', source: { type: 'base64', media_type: mime, data: buffer.toString('base64') } };
  const model = currentModel();
  const fallback = SUPPORTS_FALLBACK.includes(model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {};
  const response = await getClient().beta.messages.create({
    model,
    max_tokens: 2000,
    output_config: { effort: EFFORT, format: DOC_SCHEMA },
    ...fallback,
    system: 'Você transcreve dados de documentos brasileiros para a conferência de uma locadora de veículos. Copie apenas o que está escrito; nunca invente nem complete dados que não aparecem. Se algo estiver ilegível, deixe vazio e diga em observacoes.',
    messages: [{ role: 'user', content: [block, { type: 'text', text: `Documento esperado: ${expectedType}. Extraia os dados.` }] }],
  });
  if (response.stop_reason === 'refusal') throw new Error('A IA não quis ler este documento.');
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
  return JSON.parse(text);
}

// ---------- Lion: entende o pedido de cotação (só EXTRAI dados; preço vem sempre da tabela) ----------
const LION_SCHEMA = {
  type: 'json_schema',
  schema: {
    type: 'object',
    properties: {
      retirada_data: { type: 'string', description: 'Data de retirada AAAA-MM-DD, ou vazio se o cliente ainda não disse' },
      retirada_hora: { type: 'string', description: 'Hora de retirada HH:MM (24h), ou vazio' },
      devolucao_data: { type: 'string', description: 'Data de devolução AAAA-MM-DD, ou vazio' },
      devolucao_hora: { type: 'string', description: 'Hora de devolução HH:MM (24h), ou vazio' },
      opcao_veiculo: { type: 'integer', description: 'Número da opção de veículo que o cliente escolheu na lista enviada pelo Lion; 0 se não escolheu' },
      km: { type: 'string', enum: ['', '100', '300', '1000', 'livre'], description: 'Pacote de km por dia pedido; vazio se não falou' },
      protecao: { type: 'string', description: 'Código da proteção pedida (da lista), "nenhuma" se recusou, ou vazio' },
      quer_atendente: { type: 'boolean', description: 'O cliente pediu para falar com uma pessoa, reclamou ou pediu algo que não é cotação de aluguel' },
      confirmou: { type: 'boolean', description: 'Na ÚLTIMA mensagem o cliente confirmou que quer enviar o pedido do resumo mostrado' },
    },
    required: ['retirada_data', 'retirada_hora', 'devolucao_data', 'devolucao_hora', 'opcao_veiculo', 'km', 'protecao', 'quer_atendente', 'confirmou'],
    additionalProperties: false,
  },
};

/**
 * Lê a conversa com o Lion e devolve o que o cliente pediu até agora.
 * `context` = { hoje, diaSemana, opcoes: ['1) ...'], protecoes: ['prata (Prata)'] }
 */
export async function extractQuoteRequest(transcriptText, context) {
  const text = await ask(
    `Você extrai dados de um pedido de cotação de aluguel de carro feito pelo WhatsApp, para um sistema. Responda só com os campos pedidos.
Hoje é ${context.diaSemana}, ${context.hoje} (fuso de Cuiabá). Datas sem ano são as próximas a partir de hoje. "amanhã", "sexta que vem" etc. são relativas a hoje.
Se o cliente disser só a quantidade de dias ("5 dias a partir de 10/01"), calcule a devolução.
Opções de veículo enviadas pelo Lion: ${context.opcoes?.length ? context.opcoes.join(' | ') : 'nenhuma ainda'}.
Proteções disponíveis: ${context.protecoes.join(', ') || 'nenhuma'}.
Considere a conversa inteira; o cliente pode ter mudado de ideia (vale o mais recente). Nunca invente: se não foi dito, deixe vazio.`,
    transcriptText,
    LION_SCHEMA,
    { timeout: 20000, maxRetries: 1 }, // o Lion responde na hora: se a IA demorar, a conversa vai para um atendente
  );
  return JSON.parse(text);
}

// ---------- 132: Lion assistente interno (só texto: não tem ferramentas, não executa nada) ----------
/**
 * Conversa do painel interno do Lion. `messages` = [{ role: 'user'|'assistant', content: string }] (a última é a pergunta).
 * O `system` já vem montado por src/lion/assistente.js só com os dados que a pessoa pode ver.
 */
export async function assistantChat(system, messages) {
  const model = currentModel();
  const fallback = SUPPORTS_FALLBACK.includes(model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {};
  const response = await getClient().beta.messages.create({
    model, max_tokens: 1500, output_config: { effort: EFFORT }, ...fallback, system, messages,
  }, { timeout: 30000, maxRetries: 1 });
  if (response.stop_reason === 'refusal') throw new Error('A IA não quis responder a esta pergunta.');
  return response.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
}

// ---------- 132: Lion no atendimento — de que setor é o assunto e os dados mínimos já informados ----------
const SETOR_SCHEMA = {
  type: 'json_schema',
  schema: {
    type: 'object',
    properties: {
      setor: { type: 'string', enum: ['financeiro', 'frota', 'comercial', 'juridico', 'nenhum'], description: 'Setor do assunto do cliente: financeiro (boleto, 2ª via, pagamento, cobrança, reembolso, nota), frota (pane, acidente, assistência, manutenção, multa do carro), comercial (cotação, reserva, preço, disponibilidade), juridico (processo, notificação, advogado, reclamação formal) ou nenhum' },
      nome: { type: 'string', description: 'Nome completo que o cliente informou; vazio se não disse' },
      documento: { type: 'string', description: 'CPF ou CNPJ informado, só dígitos; vazio se não disse' },
      placa: { type: 'string', description: 'Placa do veículo informada; vazio se não disse' },
      local: { type: 'string', description: 'Onde o cliente/carro está agora (endereço ou referência); vazio se não disse' },
      assunto: { type: 'string', description: 'Resumo curto (até 140 caracteres) do que o cliente precisa; vazio se não está claro' },
    },
    required: ['setor', 'nome', 'documento', 'placa', 'local', 'assunto'],
    additionalProperties: false,
  },
};

/** Só EXTRAI o setor e os dados que o cliente escreveu; nunca decide nada (src/lion/setores.js encaminha). */
export async function classifySector(transcriptText) {
  const text = await ask(
    'Você classifica, para um sistema de locadora de veículos, de que setor é o assunto do cliente numa conversa de WhatsApp e copia os dados que ele já informou. Nunca invente: o que não foi dito fica vazio. Considere a conversa inteira; vale o mais recente.',
    transcriptText,
    SETOR_SCHEMA,
    { timeout: 20000, maxRetries: 1 },
  );
  return JSON.parse(text);
}

// ---------- 140: Lion — qual pergunta frequente da empresa responde a mensagem do cliente ----------
const FAQ_SCHEMA = {
  type: 'json_schema',
  schema: {
    type: 'object',
    properties: { faq_id: { type: 'integer', description: 'id da pergunta da lista que responde exatamente a mensagem; 0 se nenhuma responde' } },
    required: ['faq_id'],
    additionalProperties: false,
  },
};
/**
 * Só ESCOLHE o id de uma pergunta ativa (itens = [{ id, pergunta }]); nunca escreve a resposta (o Lion manda o texto cadastrado).
 * src/lion/gestao.js confere se o id está na lista de ativas da empresa.
 */
export async function matchFaq(mensagem, itens) {
  const text = await ask(
    'Você compara a mensagem de um cliente de uma locadora de veículos com uma lista de perguntas frequentes da empresa. Devolva o id da pergunta que responde EXATAMENTE ao que o cliente perguntou, ou 0 se nenhuma responde, se a mensagem é sobre dados pessoais, pagamentos ou cobranças do próprio cliente, ou se for pedido de preço/cotação. Na dúvida, 0.',
    `<perguntas>\n${itens.map((i) => `${i.id}: ${String(i.pergunta).slice(0, 300)}`).join('\n')}\n</perguntas>\n<mensagem>${String(mensagem).slice(0, 400)}</mensagem>`,
    FAQ_SCHEMA,
    { timeout: 15000, maxRetries: 1 },
  );
  return Number(JSON.parse(text).faq_id) || 0;
}
