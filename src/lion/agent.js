import { db } from '../db.js';
import { migration } from '../core/migrate.js';
import { companySetting, audit } from '../core/tenancy.js';
import * as resv from './reservations.js';
import { brl, KM_PACKAGES, calendarLabel183, calendarAviso193 } from './pricing.js';
import { linkReservation } from '../crm/customers.js';
import { SETORES, juntarDados, faltando, encaminhar } from './setores.js'; // 132: coleta e encaminhamento ao setor
import { responderPelaFaq, registrarAtendimento } from './gestao.js'; // 140: FAQ da empresa, registro das cotações

// ---------------------------------------------------------------------------
// LION — assistente virtual que faz a COTAÇÃO pelo WhatsApp.
//
// Regras (não negociáveis):
//  - Preço vem SEMPRE da tabela cadastrada (quoteFromCatalog). A IA só entende
//    o que o cliente pediu (datas, opção, km, proteção); ela não escreve valores.
//  - Só oferece categorias com carro livre no período.
//  - Antes de criar o pedido, refaz o preço e a disponibilidade: se mudou, mostra de novo.
//  - Uma mensagem por vez em cada conversa (fila), para não criar dois pedidos.
//  - O Lion cria o PEDIDO de reserva, que fica aguardando um funcionário.
//    Ele nunca aprova, nunca libera pagamento.
//  - Se um atendente assumir a conversa, o Lion para na hora.
//  - Qualquer dúvida/erro: passa para um atendente.
// ---------------------------------------------------------------------------

migration('006_lion_agent', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS lion_sessions (
    chat_id TEXT PRIMARY KEY,
    company_id INTEGER NOT NULL,
    step TEXT NOT NULL,                 -- datas | veiculo | confirmar
    state TEXT NOT NULL DEFAULT '{}',
    turns INTEGER NOT NULL DEFAULT 0,
    started_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );`);
});

export const LION_AUTHOR = '🦁 Lion';
const MAX_TURNS = 14;
const IDLE_SECONDS = 3 * 3600;
// Conversas ainda não têm empresa própria: o Lion atende a empresa 1 (uma instalação = uma empresa).
const COMPANY = 1;
const TZ_OFFSET = '-04:00'; // Cuiabá (sem horário de verão)
const DEFAULT_TIME = '10:00';
const nowS = () => Math.floor(Date.now() / 1000);

/** Configurações do Lion na empresa. */
export function lionSettings(companyId = COMPANY) {
  return {
    enabled: companySetting(companyId, 'lion_enabled', '0') === '1',
    department_id: Number(companySetting(companyId, 'lion_department_id', 0)) || null,
    default_km: String(companySetting(companyId, 'lion_default_km', '100')),
  };
}

const getSession = (chatId) => {
  const s = db.prepare('SELECT * FROM lion_sessions WHERE chat_id = ?').get(chatId);
  return s ? { ...s, state: JSON.parse(s.state || '{}') } : null;
};
const saveSession = (s) => db.prepare('UPDATE lion_sessions SET step = ?, state = ?, turns = ?, updated_at = ? WHERE chat_id = ?')
  .run(s.step, JSON.stringify(s.state), s.turns, nowS(), s.chat_id);
export const endSession = (chatId) => db.prepare('DELETE FROM lion_sessions WHERE chat_id = ?').run(chatId).changes > 0;
export const hasSession = (chatId) => !!db.prepare('SELECT 1 FROM lion_sessions WHERE chat_id = ?').get(chatId);

// ---------- datas ----------
const ymdNow = () => new Date(Date.now() - 4 * 3600000).toISOString().slice(0, 10);
const WEEK = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

/** Data AAAA-MM-DD + hora HH:MM de Cuiabá → segundos. Data que não existe (ex.: 31/02) → null. */
export function toTs(date, time) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  const hm = /^(\d{2}):(\d{2})$/.exec(String(time || ''));
  const hora = hm && Number(hm[1]) <= 23 && Number(hm[2]) <= 59 ? `${hm[1]}:${hm[2]}` : DEFAULT_TIME;
  const ms = Date.parse(`${m[0]}T${hora}:00${TZ_OFFSET}`);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}
const fmtTs = (s) => new Date(s * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', ' às');

// ---------- textos ----------
const T = {
  intro: () => 'Olá! Eu sou o *Lion*, assistente virtual. 🦁\nPosso fazer sua cotação agora mesmo.\n\nMe diga a *data e o horário de retirada* e de *devolução* do carro.\n_Exemplo: retirar dia 10/01 às 9h e devolver dia 15/01 às 18h._\n\nSe preferir falar com uma pessoa, é só digitar *ATENDENTE*.',
  askDates: (s) => (s.start_at
    ? `Anotei a retirada em *${fmtTs(s.start_at)}*. E a *devolução*, que dia e horário?`
    : 'Qual a *data e o horário de retirada*? E até quando você vai ficar com o carro?'),
  pastDate: 'Essa data de retirada já passou. 🙂 Qual a *data e o horário de retirada*?',
  badPeriod: 'A devolução precisa ser depois da retirada. Pode me dizer de novo as datas de *retirada* e *devolução*?',
  tooLong: 'Para períodos acima de 90 dias, a cotação automática não atende. Veja as opções do menu para continuar. 🙂',
  handoff: 'Certo! Vou chamar um de nossos atendentes para continuar com você. Aguarde um momento, por favor. 🙂',
  confused: 'Desculpe, não consegui entender. Veja as opções do menu para continuar. 🙂',
  longa: 'Vamos recomeçar pelo menu para facilitar o atendimento. 🙂',
  media: 'Por enquanto eu só consigo ler mensagens de *texto*. 🙂 Pode escrever as datas de retirada e devolução? Ou digite *ATENDENTE* para falar com uma pessoa.',
};

function periodLine(s) {
  return `📅 Retirada: *${fmtTs(s.start_at)}*\n📅 Devolução: *${fmtTs(s.end_at)}*${s.default_time ? `\n_(considerei ${DEFAULT_TIME} onde você não disse o horário; se for outro, me avise)_` : ''}`;
}

/** Erros de preço que só querem dizer "este veículo não serve para este pacote": o Lion pula o veículo. Os demais sobem. */
const SEM_PRECO = new Set(['DIARIA_NAO_CONFIGURADA', 'PACOTE_KM_NAO_CONFIGURADO', 'PACOTE_KM_INVALIDO', 'KM_LIVRE_MINIMO', 'VALOR_MERCADO_AUSENTE']);
/** Pacote de km que este carro não aceita: o Lion pede outro. */
const PACOTE_RECUSADO = new Set(['PACOTE_KM_INVALIDO', 'PACOTE_KM_NAO_CONFIGURADO']);

/** Opções para o cliente: o veículo mais barato de cada categoria COM carro livre no período (até 6). */
function vehicleOptions(companyId, s, kmPkg) {
  const models = db.prepare(`SELECT m.*, c.name AS category_name, c.position FROM vehicle_models m JOIN vehicle_categories c ON c.id = m.category_id
    WHERE m.company_id = ? AND m.active = 1 AND c.active = 1 ORDER BY c.position, COALESCE(m.daily_cents, c.daily_cents)`).all(companyId);
  const seen = new Set(); const out = [];
  for (const m of models) {
    if (seen.has(m.category_id)) continue;
    if (!resv.availability(companyId, { categoryId: m.category_id, startAt: s.start_at, endAt: s.end_at }).ok) continue;
    try {
      const q = resv.quote(companyId, { type: 'lion' }, { model_id: m.id, start_at: s.start_at, end_at: s.end_at, km_package: kmPkg });
      seen.add(m.category_id);
      out.push({ model_id: m.id, label: `${m.category_name} — ${m.brand} ${m.model} ou similar`, total: q.totalCents, days: q.days, ...(q.rental.calendar ? { calendar: true } : {}) }); // 193: o Lion avisa quando o período tem acréscimo de calendário
    } catch (err) {
      if (!SEM_PRECO.has(err.code)) throw err; // erro de verdade não é escondido
    }
    if (out.length >= 6) break;
  }
  return out;
}

function quoteText(q, s, protections) {
  const v = q.vehicle;
  const lines = [
    '*Sua cotação* 🦁',
    `🚗 *${v.brand} ${v.model}* — ${v.category} ou similar`,
    periodLine(s),
    `🗓️ ${q.days} diária${q.days > 1 ? 's' : ''} · 🛣️ ${q.km.label}`,
    '',
    `Locação${q.rental.calendar ? ` (diária base ${brl(q.rental.dailyCents)} × ${q.days})` : ''}: ${brl(q.rental.cents - (q.rental.calendar?.cents || 0))}`,
    q.rental.calendar ? `Acréscimo de calendário (${calendarLabel183(q.rental.calendar)}): ${brl(q.rental.calendar.cents)}` : null, // 183
    q.km.cents ? `Quilometragem: ${brl(q.km.cents)}` : null,
    q.discount.cents ? `Desconto (${q.discount.pct}%): −${brl(q.discount.cents)}` : null,
    q.protection ? `Proteção ${q.protection.name}: ${brl(q.protection.cents)}` : null,
    ...q.fees.map((f) => `${f.name}: ${brl(f.cents)}`),
    `*Total: ${brl(q.totalCents)}*`,
    ...(calendarAviso193(q) ? ['', `_${calendarAviso193(q)}_`] : []), // 193 (P-183h): texto fixo, sem IA
    '',
    '_Valores sujeitos à disponibilidade e à confirmação da nossa equipe._',
    '',
    'Posso enviar este pedido para a nossa equipe confirmar? Responda *SIM*.',
    `Para mudar, é só dizer: quilometragem (100, 300, 1.000 km por dia ou livre)${protections.length ? `, proteção (${protections.map((p) => p.name).join(', ')})` : ''}, carro ou datas.`,
  ];
  return lines.filter((l) => l !== null).join('\n');
}

/** Últimas mensagens da conversa (as mais RECENTES, em ordem de leitura). */
function transcript(chatId, since) {
  return db.prepare(`SELECT from_me, author, body FROM messages WHERE chat_id = ? AND ts >= ? AND type IN ('text') AND body IS NOT NULL ORDER BY ts DESC LIMIT 60`)
    .all(chatId, since - 5)
    .reverse()
    .map((m) => `${m.from_me ? 'Lion' : 'Cliente'}: ${String(m.body).slice(0, 600)}`).join('\n');
}

const listProtections = (companyId) => db.prepare('SELECT code, name FROM protection_plans WHERE company_id = ? AND active = 1 ORDER BY rate_ppm').all(companyId);

const YES = /^\s*(sim|s|pode|pode sim|ok|okay|confirmo|confirmar|isso|fechado|quero|manda|pode enviar|perfeito|beleza|blz|👍)[\s.!]*$/i;
const HUMAN = /\b(atendente|humano|pessoa|falar com voc[eê]s|reclama[cç][aã]o)\b/i;

/**
 * Cria o Lion. As dependências vêm de fora para poder testar sem WhatsApp nem IA:
 *  send(chatId, text)  — envia e grava a mensagem como "🦁 Lion"
 *  extract(transcript, context) — IA que entende o pedido (ai.extractQuoteRequest)
 *  note(chatId, text)  — nota interna na conversa
 *  aiOn()              — a IA está configurada?
 *  hold(chatId, deptId) — conversa fica com o Lion (fora da fila e sem alerta de espera)
 *  release(chatId)     — devolve a conversa para a fila do setor e avisa a equipe (só quando o cliente pede um atendente ou a cotação foi criada)
 *  menu(chatId)        — volta para o menu do robô quando o Lion não consegue seguir (o cliente continua com o robô)
 *  classify(transcript) — 132: IA que diz de que setor é o assunto e copia os dados já informados (ai.classifySector).
 *                         Sem ela, o pedido de atendente vai direto para a fila, como antes.
 *  route(chatId, deptId) — 132: põe a conversa na fila do setor escolhido (bot.js: queue)
 *  faq(pergunta, itens) — 140: IA que só ESCOLHE qual pergunta frequente ATIVA serve (id ou 0). O Lion manda a resposta
 *                         cadastrada como está. Sem ela (ou sem FAQ ativa), nada muda.
 *  summarize(chatId)    — 140: resumo da conversa (ai.summarize) anexado ao encaminhamento ao setor. Falhou/demorou: encaminha sem.
 */
export function createLion({ send, extract, note, aiOn, hold = () => {}, release = () => {}, menu = () => {}, classify = null, route = null, faq = null, summarize = null }) {
  // Uma mensagem por vez em cada conversa: a IA demora, e sem fila duas mensagens podiam criar dois pedidos.
  const filas = new Map();
  function emFila(chatId, tarefa) {
    const atual = (filas.get(chatId) || Promise.resolve()).then(tarefa);
    const cauda = atual.catch(() => {});
    filas.set(chatId, cauda);
    cauda.then(() => { if (filas.get(chatId) === cauda) filas.delete(chatId); });
    return atual;
  }

  const handoff = async (chatId, text, why) => {
    endSession(chatId);
    note(chatId, `🦁 Lion passou a conversa para um atendente${why ? ` (${why})` : ''}`);
    release(chatId); // primeiro devolve para a fila: se o envio falhar, a conversa não some
    try { await send(chatId, text); } catch (err) { console.error('Lion: falha ao enviar:', err.message); }
  };

  /** Sai do Lion e volta para o menu do robô. Nada vai para a equipe: o robô continua com o cliente. */
  const voltarMenu = async (chat, text, why) => {
    endSession(chat.id);
    note(chat.id, `🦁 Lion voltou ao menu do robô${why ? ` (${why})` : ''}`);
    try { if (text) await send(chat.id, text); } catch (err) { console.error('Lion: falha ao enviar:', err.message); }
    try { await menu(chat.id); } catch (err) { console.error('Lion: falha ao voltar ao menu:', err.message); }
    return true;
  };

  /** Mostra as opções disponíveis (ou passa para um atendente, se não há nenhuma). */
  async function offerOptions(chat, s, intro = null) {
    const st = s.state;
    const km = st.km || lionSettings().default_km;
    st.options = vehicleOptions(s.company_id, st, km);
    if (!st.options.length) return voltarMenu(chat, 'Não encontrei veículo disponível nessas datas. Veja as opções do menu para continuar. 🙂', 'sem veículo disponível nas datas');
    s.step = 'veiculo'; saveSession(s);
    const days = st.options[0].days;
    await send(chat.id, [
      ...(intro ? [intro, ''] : []),
      periodLine(st),
      `🗓️ ${days} diária${days > 1 ? 's' : ''} · 🛣️ ${KM_PACKAGES[km]?.label || km}`,
      '',
      'Estas são as opções (valor total, sem proteção):',
      ...st.options.map((o, i) => `*${i + 1}* - ${o.label}: *${brl(o.total)}*`),
      // 193 (P-183h): texto fixo — o período tem diária em fim de semana, feriado ou data comemorativa
      ...(st.options.some((o) => o.calendar) ? ['', '_Os valores já incluem o acréscimo de calendário das diárias em fim de semana, feriado ou data comemorativa. O detalhe aparece na cotação._'] : []),
      '',
      'Responda com o *número* da opção que prefere.',
    ].join('\n'));
    return true;
  }

  /** Começa a cotação (chamado quando o cliente escolhe o setor do Lion). Devolve true se o Lion assumiu. */
  function start(chat, deptId = null) {
    return emFila(chat.id, () => startNow(chat, deptId));
  }
  async function startNow(chat, deptId) {
    const cfg = lionSettings();
    if (!cfg.enabled || !aiOn() || String(chat.id).endsWith('@g.us')) return false;
    hold(chat.id, deptId);
    const t = nowS();
    db.prepare(`INSERT INTO lion_sessions (chat_id, company_id, step, state, turns, started_at, updated_at) VALUES (?, ?, 'datas', '{}', 0, ?, ?)
      ON CONFLICT(chat_id) DO UPDATE SET step = 'datas', state = '{}', turns = 0, started_at = excluded.started_at, updated_at = excluded.updated_at`).run(chat.id, COMPANY, t, t);
    try { await send(chat.id, T.intro()); } catch (err) {
      console.error('Lion: falha ao enviar a apresentação:', err.message);
      endSession(chat.id);
      return false; // o robô segue o caminho normal (fila do setor)
    }
    note(chat.id, '🦁 Lion iniciou a cotação automática');
    return true;
  }

  /** Trata uma mensagem do cliente. Devolve true se o Lion respondeu (o robô do menu não deve fazer mais nada). */
  function handle(chat, message) {
    return emFila(chat.id, () => handleNow(chat, message));
  }
  async function handleNow(chat, message) {
    const s = getSession(chat.id);
    if (!s) { if (chat.bot_state === 'lion') return voltarMenu(chat, null, 'sessão perdida'); return false; } // sessão perdida: o robô retoma pelo menu
    if (chat.bot_state !== 'lion') { endSession(chat.id); return false; } // conversa reaberta ou mudou de mãos
    // Atendente assumiu, conversa fechou ou ficou parada: o Lion sai sem falar nada
    if (chat.assigned_to || chat.status === 'fechada') { endSession(chat.id); return false; }
    if (nowS() - s.updated_at > IDLE_SECONDS || !lionSettings().enabled) return voltarMenu(chat, null, nowS() - s.updated_at > IDLE_SECONDS ? 'conversa parada' : 'Lion desligado');
    const body = String(message.body || '').trim();
    if (message.type !== 'text' || !body) { await send(chat.id, T.media); return true; }
    if (/^\s*atendente\s*$/i.test(body) || (HUMAN.test(body) && body.length < 80)) { await handoff(chat.id, T.handoff, 'pedido do cliente'); return true; }
    s.turns += 1;
    if (s.turns > MAX_TURNS) return voltarMenu(chat, T.longa, 'conversa longa');
    const st = s.state;
    const protections = listProtections(s.company_id);

    try {
      if (s.step === 'coleta') return await coletar(chat, s); // 132: coletando os dados mínimos do setor
      // Respostas simples sem gastar IA: número da opção e "sim"
      let x = null;
      if (s.step === 'veiculo' && /^\s*\d{1,2}\s*$/.test(body) && st.options?.[Number(body) - 1]) {
        st.model_id = st.options[Number(body) - 1].model_id;
      } else if (s.step === 'confirmar' && YES.test(body)) {
        return await finish(chat, s);
      } else {
        if (faq && await respostaDaFaq(chat, s, body)) return true; // 140: pergunta geral respondida pela FAQ da empresa
        const d = new Date(Date.now() - 4 * 3600000);
        x = await extract(transcript(chat.id, s.started_at), {
          hoje: ymdNow(), diaSemana: WEEK[d.getUTCDay()],
          opcoes: (st.options || []).map((o, i) => `${i + 1}) ${o.label}`),
          protecoes: protections.map((p) => `${p.code} (${p.name})`),
        });
        if (x.quer_atendente) return await assuntoDeSetor(chat, s);
        if (x.retirada_data) { st.start_at = toTs(x.retirada_data, x.retirada_hora); st.default_time = !x.retirada_hora || !x.devolucao_hora; }
        if (x.devolucao_data) st.end_at = toTs(x.devolucao_data, x.devolucao_hora);
        if (x.opcao_veiculo > 0 && st.options?.[x.opcao_veiculo - 1]) st.model_id = st.options[x.opcao_veiculo - 1].model_id;
        if (x.km && KM_PACKAGES[x.km]) st.km = x.km;
        if (x.protecao === 'nenhuma') st.protection = null;
        else if (x.protecao && protections.some((p) => p.code === x.protecao)) st.protection = x.protecao;
        if (x.confirmou && s.step === 'confirmar') { saveSession(s); return await finish(chat, s); }
      }

      // 1) datas
      if (!st.start_at || !st.end_at) { s.step = 'datas'; saveSession(s); await send(chat.id, T.askDates(st)); return true; }
      if (st.start_at < nowS() - 3600) { st.start_at = null; s.step = 'datas'; saveSession(s); await send(chat.id, T.pastDate); return true; }
      if (st.end_at <= st.start_at) { st.end_at = null; s.step = 'datas'; saveSession(s); await send(chat.id, T.badPeriod); return true; }
      if (st.end_at - st.start_at > 90 * 86400) return voltarMenu(chat, T.tooLong, 'período longo');
      const km = st.km || lionSettings().default_km;

      // 2) veículo: só categorias com carro livre no período
      if (!st.model_id) return await offerOptions(chat, s);
      const escolhido = db.prepare('SELECT category_id FROM vehicle_models WHERE id = ? AND company_id = ?').get(st.model_id, s.company_id);
      if (!escolhido || !resv.availability(s.company_id, { categoryId: escolhido.category_id, startAt: st.start_at, endAt: st.end_at }).ok) {
        st.model_id = null;
        return await offerOptions(chat, s, 'Esse carro não tem disponibilidade nessas datas. Veja as outras opções:');
      }

      // 3) resumo e confirmação
      let q;
      try {
        q = resv.quote(s.company_id, { type: 'lion' }, { model_id: st.model_id, start_at: st.start_at, end_at: st.end_at, km_package: km, protection: st.protection || null });
      } catch (err) {
        if (err.code === 'KM_LIVRE_MINIMO') { st.km = null; saveSession(s); await send(chat.id, `${err.message}. Escolha 100, 300 ou 1.000 km por dia. 🙂`); return true; }
        if (PACOTE_RECUSADO.has(err.code)) { st.km = null; saveSession(s); await send(chat.id, 'Esse pacote de quilometragem não está disponível para este carro. Pode escolher outro (100, 300 ou 1.000 km por dia)?'); return true; }
        throw err;
      }
      st.km = km; st.quoted_total = q.totalCents; s.step = 'confirmar'; saveSession(s);
      await send(chat.id, quoteText(q, st, protections));
      try { registrarAtendimento(s.company_id, { canal: canalDe(chat.id), kind: 'cotacao', modulo: 'comercial', chatId: chat.id, detail: { model_id: st.model_id, dias: q.days } }); } catch (err) { console.error('Lion: registro da cotação:', err.message); } // 140: indicadores
      return true;
    } catch (err) {
      console.error('Lion:', err.message);
      return voltarMenu(chat, T.confused, 'erro: ' + String(err.message).slice(0, 80));
    }
  }

  // ---------- 140: perguntas frequentes da empresa (só as ATIVAS, revisadas por uma pessoa) ----------
  const CONTINUA = {
    datas: 'Quando quiser, me diga as *datas de retirada e devolução* para eu fazer a sua cotação.',
    veiculo: 'Para seguir com a cotação, responda com o *número* da opção.',
    confirmar: 'Para enviar o pedido para a nossa equipe, responda *SIM*.',
  };
  async function respostaDaFaq(chat, s, body) {
    const r = await responderPelaFaq(s.company_id, body, faq);
    if (!r) return false;
    saveSession(s);
    const texto = `ℹ️ *Informação da empresa:*\n${r.answer}\n\n${CONTINUA[s.step] || CONTINUA.datas}`;
    try { registrarAtendimento(s.company_id, { canal: canalDe(chat.id), kind: 'faq', chatId: chat.id, pergunta: body, resposta: r.answer, detail: { faq_id: r.id } }); } catch (err) { console.error('Lion: registro da FAQ:', err.message); }
    await send(chat.id, texto);
    return true;
  }

  // ---------- 132: assunto de outro setor → coleta dos dados mínimos → fila do setor ----------
  const canalDe = (chatId) => (String(chatId).endsWith('@web') ? 'site' : 'whatsapp');
  const MAX_COLETA = 3; // perguntas de coleta; depois encaminha com o que tiver

  /** O cliente quer uma pessoa ou falou de outro assunto: descobre o setor e começa a coleta (ou passa direto, como antes). */
  async function assuntoDeSetor(chat, s) {
    if (!classify || !route) { await handoff(chat.id, T.handoff, 'pedido do cliente'); return true; }
    let c;
    try { c = await classify(transcript(chat.id, s.started_at)); } catch (err) {
      console.error('Lion: classificação do setor:', err.message);
      await handoff(chat.id, T.handoff, 'pedido do cliente'); return true;
    }
    if (!c || !SETORES[c.setor]) { await handoff(chat.id, T.handoff, 'pedido do cliente'); return true; }
    s.state.setor = c.setor;
    s.state.dados = juntarDados({}, c);
    s.state.coleta = 0;
    return pedirOuEncaminhar(chat, s);
  }

  /** Mensagem do cliente durante a coleta: lê os dados de novo (a conversa inteira) e junta. */
  async function coletar(chat, s) {
    try { s.state.dados = juntarDados(s.state.dados, await classify(transcript(chat.id, s.started_at))); } catch (err) { console.error('Lion: coleta:', err.message); }
    return pedirOuEncaminhar(chat, s);
  }

  const RESUMO_MS = 15000;
  async function resumir(chatId) {
    if (!summarize) return null;
    let timer;
    try {
      const espera = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('resumo demorou')), RESUMO_MS); });
      return String(await Promise.race([summarize(chatId), espera]) || '').trim() || null;
    } catch (err) { console.error('Lion: resumo da conversa:', err.message); return null; } finally { clearTimeout(timer); }
  }

  async function pedirOuEncaminhar(chat, s) {
    const st = s.state;
    const falta = faltando(st.setor, st.dados);
    if (falta.length && st.coleta < MAX_COLETA) {
      st.coleta += 1; s.step = 'coleta'; saveSession(s);
      const lista = falta.map(([, pergunta]) => `• ${pergunta}`).join('\n');
      await send(chat.id, `${st.coleta === 1 ? `Vou passar você para o setor *${SETORES[st.setor].rotulo}*. ` : ''}Para agilizar, me diga:\n${lista}`);
      return true;
    }
    endSession(chat.id);
    const resumo = await resumir(chat.id); // 140: resumo da conversa para o setor (não atrasa mais que RESUMO_MS)
    const out = encaminhar({ cid: s.company_id, chatId: chat.id, setor: st.setor, dados: st.dados, canal: canalDe(chat.id), resumo }, { route, note });
    try {
      await send(chat.id, `Pronto! ✅ Encaminhei seu atendimento para o setor *${out.department?.name || SETORES[st.setor].rotulo}*${out.protocolo ? ` (protocolo *${out.protocolo}*)` : ''}.\nUm atendente continua com você por aqui.\n\n_Eu não consigo confirmar valores, pagamentos, estornos ou decisões: quem resolve é a equipe do setor._`);
    } catch (err) { console.error('Lion: falha ao enviar:', err.message); }
    return true;
  }

  /** Cria o pedido. Antes, refaz preço e disponibilidade (podem ter mudado desde a cotação). */
  async function finish(chat, s) {
    const st = s.state;
    const km = st.km || lionSettings().default_km;
    const protections = listProtections(s.company_id);
    const fresh = resv.quote(s.company_id, { type: 'lion' }, { model_id: st.model_id, start_at: st.start_at, end_at: st.end_at, km_package: km, protection: st.protection || null });
    if (st.quoted_total != null && fresh.totalCents !== st.quoted_total) {
      st.quoted_total = fresh.totalCents; s.step = 'confirmar'; saveSession(s);
      await send(chat.id, `Os valores foram atualizados desde a cotação. Veja a versão atual:\n\n${quoteText(fresh, st, protections)}`);
      return true;
    }
    if (!resv.availability(s.company_id, { categoryId: fresh.vehicle.category_id, startAt: st.start_at, endAt: st.end_at }).ok) {
      st.model_id = null;
      return await offerOptions(chat, s, 'Esse carro acabou de ficar indisponível nessas datas. Veja as opções atuais:');
    }
    const c = db.prepare('SELECT * FROM chats WHERE id = ?').get(chat.id) || chat;
    const pedido = db.transaction(() => {
      // Só cria se a conversa ainda estiver aguardando a confirmação; criar e encerrar a sessão são uma coisa só
      if (!db.prepare("SELECT 1 FROM lion_sessions WHERE chat_id = ? AND step = 'confirmar'").get(chat.id)) return null;
      const novo = resv.createRequest(s.company_id, { type: 'lion' }, {
        customer_name: c.name || `+${c.phone || String(c.id).split('@')[0]}`,
        customer_phone: c.phone || null, customer_doc: c.doc || null, customer_email: c.email || null, chat_id: c.id,
        model_id: st.model_id, start_at: st.start_at, end_at: st.end_at, km_package: km, protection: st.protection || null,
        notes: 'Cotação feita pelo Lion no WhatsApp',
      });
      endSession(chat.id);
      return novo;
    })();
    if (!pedido) return true; // outra mensagem já cuidou desta conversa
    try { linkReservation(s.company_id, { type: 'lion' }, pedido.id); } catch (err) { console.error('Lion: vínculo CRM:', err.message); }
    audit(s.company_id, { type: 'lion' }, 'lion.pedido_criado', 'reservation', pedido.id, { code: pedido.code });
    note(chat.id, `🦁 Lion criou o pedido de reserva ${pedido.code} (${brl(pedido.total_cents)}) — aguardando aprovação`);
    release(chat.id);
    await send(chat.id, `Pronto! ✅ Seu pedido *${pedido.code}* foi enviado para a nossa equipe.\nAssim que confirmarmos a disponibilidade, um atendente continua com você por aqui.\n\n_Os valores só ficam garantidos depois da confirmação da equipe._`).catch((err) => console.error('Lion: falha ao enviar:', err.message));
    return true;
  }

  return { start, handle, end: endSession };
}
