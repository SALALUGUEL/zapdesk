import { db } from '../db.js';
import { migration } from '../core/migrate.js';
import { companySetting, audit } from '../core/tenancy.js';
import * as resv from './reservations.js';
import { brl, KM_PACKAGES } from './pricing.js';
import { linkReservation } from '../crm/customers.js';

// ---------------------------------------------------------------------------
// LION — assistente virtual que faz a COTAÇÃO pelo WhatsApp.
//
// Regras (não negociáveis):
//  - Preço vem SEMPRE da tabela cadastrada (quoteFromCatalog). A IA só entende
//    o que o cliente pediu (datas, opção, km, proteção); ela não escreve valores.
//  - O Lion cria o PEDIDO de reserva, que fica aguardando um funcionário.
//    Ele nunca confirma disponibilidade, nunca aprova e nunca libera pagamento.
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
const COMPANY = 1; // conversas ainda não têm empresa própria (instalação de uma empresa)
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
function toTs(date, time) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return null;
  const t = /^\d{2}:\d{2}$/.test(time || '') ? time : DEFAULT_TIME;
  const ms = Date.parse(`${date}T${t}:00${TZ_OFFSET}`);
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
  tooLong: 'Para períodos acima de 90 dias, um atendente prepara uma proposta especial. Vou chamar alguém para você. 🙂',
  handoff: 'Certo! Vou chamar um de nossos atendentes para continuar com você. Aguarde um momento, por favor. 🙂',
  confused: 'Desculpe, não consegui entender. Vou chamar um atendente para te ajudar. Aguarde um momento, por favor.',
  media: 'Por enquanto eu só consigo ler mensagens de *texto*. 🙂 Pode escrever as datas de retirada e devolução? Ou digite *ATENDENTE* para falar com uma pessoa.',
};

function periodLine(s) {
  return `📅 Retirada: *${fmtTs(s.start_at)}*\n📅 Devolução: *${fmtTs(s.end_at)}*${s.default_time ? `\n_(considerei ${DEFAULT_TIME} onde você não disse o horário; se for outro, me avise)_` : ''}`;
}

/** Veículos ativos: o mais barato de cada categoria (até 6 opções). */
function vehicleOptions(companyId, s, kmPkg) {
  const models = db.prepare(`SELECT m.*, c.name AS category_name, c.position FROM vehicle_models m JOIN vehicle_categories c ON c.id = m.category_id
    WHERE m.company_id = ? AND m.active = 1 AND c.active = 1 ORDER BY c.position, COALESCE(m.daily_cents, c.daily_cents)`).all(companyId);
  const seen = new Set(); const out = [];
  for (const m of models) {
    if (seen.has(m.category_id)) continue;
    try {
      const q = resv.quote(companyId, { type: 'lion' }, { model_id: m.id, start_at: s.start_at, end_at: s.end_at, km_package: kmPkg });
      seen.add(m.category_id);
      out.push({ model_id: m.id, label: `${m.category_name} — ${m.brand} ${m.model} ou similar`, total: q.totalCents, days: q.days });
    } catch { /* sem preço para este pacote/veículo: não oferece */ }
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
    `Locação: ${brl(q.rental.cents)}`,
    q.km.cents ? `Quilometragem: ${brl(q.km.cents)}` : null,
    q.discount.cents ? `Desconto (${q.discount.pct}%): −${brl(q.discount.cents)}` : null,
    q.protection ? `Proteção ${q.protection.name}: ${brl(q.protection.cents)}` : null,
    ...q.fees.map((f) => `${f.name}: ${brl(f.cents)}`),
    `*Total: ${brl(q.totalCents)}*`,
    '',
    '_Valores sujeitos à disponibilidade e à confirmação da nossa equipe._',
    '',
    'Posso enviar este pedido para a nossa equipe confirmar? Responda *SIM*.',
    `Para mudar, é só dizer: quilometragem (100, 300, 1.000 km por dia ou livre)${protections.length ? `, proteção (${protections.map((p) => p.name).join(', ')})` : ''}, carro ou datas.`,
  ];
  return lines.filter((l) => l !== null).join('\n');
}

function transcript(chatId, since) {
  return db.prepare(`SELECT from_me, author, body FROM messages WHERE chat_id = ? AND ts >= ? AND type IN ('text') AND body IS NOT NULL ORDER BY ts LIMIT 60`)
    .all(chatId, since - 5)
    .map((m) => `${m.from_me ? 'Lion' : 'Cliente'}: ${String(m.body).slice(0, 600)}`).join('\n');
}

const YES = /^\s*(sim|s|pode|pode sim|ok|okay|confirmo|confirmar|isso|fechado|quero|manda|pode enviar|perfeito|beleza|blz|👍)[\s.!]*$/i;
const HUMAN = /\b(atendente|humano|pessoa|falar com voc[eê]s|reclama[cç][aã]o)\b/i;

/**
 * Cria o Lion. As dependências vêm de fora para poder testar sem WhatsApp nem IA:
 *  send(chatId, text)  — envia e grava a mensagem como "🦁 Lion"
 *  extract(transcript, context) — IA que entende o pedido (ai.extractQuoteRequest)
 *  note(chatId, text)  — nota interna na conversa
 *  aiOn()              — a IA está configurada?
 *  hold(chatId, deptId) — conversa fica com o Lion (fora da fila e sem alerta de espera)
 *  release(chatId)     — devolve a conversa para a fila do setor e avisa a equipe
 */
export function createLion({ send, extract, note, aiOn, hold = () => {}, release = () => {} }) {
  const handoff = async (chatId, text, why) => {
    endSession(chatId);
    note(chatId, `🦁 Lion passou a conversa para um atendente${why ? ` (${why})` : ''}`);
    release(chatId); // primeiro devolve para a fila: se o envio falhar, a conversa não some
    try { await send(chatId, text); } catch (err) { console.error('Lion: falha ao enviar:', err.message); }
  };

  /** Começa a cotação (chamado quando o cliente escolhe o setor do Lion). Devolve true se o Lion assumiu. */
  async function start(chat, deptId = null) {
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
  async function handle(chat, message) {
    const s = getSession(chat.id);
    if (!s) { if (chat.bot_state === 'lion') release(chat.id); return false; } // sessão perdida: não deixa a conversa sumir da fila
    if (chat.bot_state !== 'lion') { endSession(chat.id); return false; } // conversa reaberta ou mudou de mãos
    // Atendente assumiu, conversa fechou ou ficou parada: o Lion sai sem falar nada
    if (chat.assigned_to || chat.status === 'fechada') { endSession(chat.id); return false; }
    if (nowS() - s.updated_at > IDLE_SECONDS || !lionSettings().enabled) { endSession(chat.id); release(chat.id); return false; }
    const body = String(message.body || '').trim();
    if (message.type !== 'text' || !body) { await send(chat.id, T.media); return true; }
    if (/^\s*atendente\s*$/i.test(body) || (HUMAN.test(body) && body.length < 80)) { await handoff(chat.id, T.handoff, 'pedido do cliente'); return true; }
    s.turns += 1;
    if (s.turns > MAX_TURNS) { await handoff(chat.id, T.handoff, 'conversa longa'); return true; }
    const st = s.state;
    const protections = db.prepare('SELECT code, name FROM protection_plans WHERE company_id = ? AND active = 1 ORDER BY rate_ppm').all(s.company_id);

    try {
      // Respostas simples sem gastar IA: número da opção e "sim"
      let x = null;
      if (s.step === 'veiculo' && /^\s*\d{1,2}\s*$/.test(body) && st.options?.[Number(body) - 1]) {
        st.model_id = st.options[Number(body) - 1].model_id;
      } else if (s.step === 'confirmar' && YES.test(body)) {
        return await finish(chat, s);
      } else {
        const d = new Date(Date.now() - 4 * 3600000);
        x = await extract(transcript(chat.id, s.started_at), {
          hoje: ymdNow(), diaSemana: WEEK[d.getUTCDay()],
          opcoes: (st.options || []).map((o, i) => `${i + 1}) ${o.label}`),
          protecoes: protections.map((p) => `${p.code} (${p.name})`),
        });
        if (x.quer_atendente) { await handoff(chat.id, T.handoff, 'pedido do cliente'); return true; }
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
      if (st.end_at - st.start_at > 90 * 86400) { await handoff(chat.id, T.tooLong, 'período longo'); return true; }
      const km = st.km || lionSettings().default_km;

      // 2) veículo
      if (!st.model_id) {
        st.options = vehicleOptions(s.company_id, st, km);
        if (!st.options.length) { await handoff(chat.id, 'Vou pedir para um atendente montar a sua cotação. Aguarde um momento, por favor. 🙂', 'sem veículos com preço cadastrado'); return true; }
        s.step = 'veiculo'; saveSession(s);
        const days = st.options[0].days;
        await send(chat.id, [
          periodLine(st),
          `🗓️ ${days} diária${days > 1 ? 's' : ''} · 🛣️ ${KM_PACKAGES[km]?.label || km}`,
          '',
          'Estas são as opções (valor total, sem proteção):',
          ...st.options.map((o, i) => `*${i + 1}* - ${o.label}: *${brl(o.total)}*`),
          '',
          'Responda com o *número* da opção que prefere.',
        ].join('\n'));
        return true;
      }

      // 3) resumo e confirmação
      let q;
      try {
        q = resv.quote(s.company_id, { type: 'lion' }, { model_id: st.model_id, start_at: st.start_at, end_at: st.end_at, km_package: km, protection: st.protection || null });
      } catch (err) {
        if (err.code === 'KM_LIVRE_MINIMO') { st.km = null; saveSession(s); await send(chat.id, `${err.message}. Escolha 100, 300 ou 1.000 km por dia. 🙂`); return true; }
        if (err.code === 'PACOTE_KM_INVALIDO' || /km/i.test(err.message)) { st.km = null; saveSession(s); await send(chat.id, 'Esse pacote de quilometragem não está disponível para este carro. Pode escolher outro (100, 300 ou 1.000 km por dia)?'); return true; }
        throw err;
      }
      st.km = km; s.step = 'confirmar'; saveSession(s);
      await send(chat.id, quoteText(q, st, protections));
      return true;
    } catch (err) {
      console.error('Lion:', err.message);
      await handoff(chat.id, T.confused, 'erro: ' + String(err.message).slice(0, 80));
      return true;
    }
  }

  async function finish(chat, s) {
    const st = s.state;
    const c = db.prepare('SELECT * FROM chats WHERE id = ?').get(chat.id) || chat;
    const r = resv.createRequest(s.company_id, { type: 'lion' }, {
      customer_name: c.name || `+${c.phone || String(c.id).split('@')[0]}`,
      customer_phone: c.phone || null, customer_doc: c.doc || null, customer_email: c.email || null, chat_id: c.id,
      model_id: st.model_id, start_at: st.start_at, end_at: st.end_at, km_package: st.km, protection: st.protection || null,
      notes: 'Cotação feita pelo Lion no WhatsApp',
    });
    try { linkReservation(s.company_id, { type: 'lion' }, r.id); } catch (err) { console.error('Lion: vínculo CRM:', err.message); }
    endSession(chat.id);
    audit(s.company_id, { type: 'lion' }, 'lion.pedido_criado', 'reservation', r.id, { chat: chat.id });
    note(chat.id, `🦁 Lion criou o pedido de reserva ${r.code} (${brl(r.total_cents)}) — aguardando aprovação`);
    release(chat.id);
    await send(chat.id, `Pronto! ✅ Seu pedido *${r.code}* foi enviado para a nossa equipe.\nAssim que confirmarmos a disponibilidade, um atendente continua com você por aqui.\n\n_Os valores só ficam garantidos depois da confirmação da equipe._`).catch((err) => console.error('Lion: falha ao enviar:', err.message));
    return true;
  }

  return { start, handle, end: endSession };
}
