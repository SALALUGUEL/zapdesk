import { db, getSetting } from './db.js';
import { bus, getChat, recordMessage, updateChat, systemNote } from './chats.js';
import * as wa from './wa/index.js';
import { handleOptOut } from './broadcast.js';
import { createLion, lionSettings, LION_AUTHOR } from './lion/agent.js';
import { extractQuoteRequest, aiEnabled, classifySector, matchFaq, summarize } from './ai.js';
import { activeFlow, recordVisits } from './flow/store.js';
import { startFlow, stepFlow, ofertarOut } from './flow/engine.js';
import { createManutencao, INTAKE_MANUTENCAO } from './manutencao.js';
import { reviewInvite } from './avaliacao.js';
import { abertoNoCanal, avisarForaDoHorario } from './atendimento-canais.js'; // 112: horário e mensagem fora do horário por canal
import { pesquisaNoCanal } from './atendimento-pesquisa-canal.js'; // 119: pesquisa de satisfação ligada/desligada por canal
import { ajusteComEmpresa, fraseLigue } from './core/dados-empresa-214.js'; // 214 (P-211c): telefone e nome vêm do cadastro da empresa

// Robô de atendimento: menu de setores, aviso fora do horário e mensagem de encerramento.
// Toda opção abre o robô. A conversa só vai para a equipe quando o robô não tem mais opções e o cliente
// aceita falar com um atendente. Fora do horário comercial, o cliente é avisado de que será respondido
// no próximo dia útil.

export const departments = (onlyActive = true) =>
  db.prepare(`SELECT * FROM departments ${onlyActive ? 'WHERE active = 1' : ''} ORDER BY position, id`).all()
    .filter((d) => d.company_id == null || Number(d.company_id) === 1); // 172 (P-67): setor próprio de outra empresa não entra no robô da matriz

export function menuText() {
  const list = departments().filter((d) => !d.parent_id).map((d) => `*${d.position}* - ${d.name}`).join('\n');
  return `${ajusteComEmpresa('menu_text') || ''}\n\n${list}`.trim();
}

/** Data e hora local (fuso configurado, padrão Cuiabá). */
export function localNow(date = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: getSetting('timezone') || 'America/Cuiaba', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).map((x) => [x.type, x.value]));
  return { day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), hm: `${p.hour}:${p.minute}`, ymd: `${p.year}-${p.month}-${p.day}` };
}
function hoursCfg() {
  try { return JSON.parse(getSetting('hours')) || {}; } catch { return {}; }
}
const minus = (hm, mins) => { const [h, m] = hm.split(':').map(Number); const t = Math.max(0, h * 60 + m - mins); return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };

/** Está dentro do horário de atendimento? */
export function isOpenNow(date = new Date()) {
  if (getSetting('hours_enabled') !== '1') return true;
  const cfg = hoursCfg();
  const { day, hm } = localNow(date);
  return (cfg.days || []).includes(day) && hm >= (cfg.start || '00:00') && hm < (cfg.end || '23:59');
}

/** Está no horário de almoço? (só em dia/horário de atendimento) */
export function isLunchNow(date = new Date()) {
  if (getSetting('lunch_enabled') !== '1' || !isOpenNow(date)) return false;
  const { hm } = localNow(date);
  return hm >= (getSetting('lunch_start') || '12:00') && hm < (getSetting('lunch_end') || '13:00');
}

/** 112: fechado agora para esta conversa? Canal com horário próprio ligado usa o dele; senão, o horário geral. */
export function fechadoAgora(chatId) {
  const c = chatId ? abertoNoCanal(chatId) : null;
  return c === null ? getSetting('hours_enabled') === '1' && !isOpenNow() : !c;
}
/** 112: aviso fora do horário — a mensagem do canal (com intervalo) ou, sem regra no canal, a geral uma vez por dia. */
async function avisoFora(chatId) {
  if (await avisarForaDoHorario(chatId, sendAuto) === null) await oncePerDay(chatId, 'ah_day', getSetting('msg_after_hours'));
}

/** Manda uma mensagem automática no máximo uma vez por dia por conversa (coluna = lunch_day | warn_day | ah_day). */
async function oncePerDay(chatId, column, text) {
  const today = localNow().ymd;
  const done = db.prepare(`UPDATE chats SET ${column} = ? WHERE id = ? AND COALESCE(${column}, '') != ?`).run(today, chatId, today).changes;
  if (done) await sendAuto(chatId, text);
}

/** Envia uma mensagem automática e grava na conversa como "Automático". */
export async function sendAuto(chatId, text) {
  if (!text?.trim()) return;
  try {
    const sent = await wa.sendText(chatId, text);
    recordMessage({
      chatId,
      incoming: false,
      message: { id: sent.key.id, from_me: 1, type: 'text', body: text, author: 'Automático', ts: Math.floor(Date.now() / 1000) },
    });
  } catch (err) {
    console.error('Falha ao enviar mensagem automática:', err.message);
  }
}

/** Passa a conversa para a fila do setor (ou para a fila geral, se o setor for null). */
function queue(chatId, departmentId) {
  // A espera conta a partir da escolha do setor (o tempo no menu não é culpa da equipe)
  db.prepare('UPDATE chats SET waiting_since = ?, wait_alerted = 0, sup_alerted = 0 WHERE id = ?').run(Math.floor(Date.now() / 1000), chatId);
  const chat = updateChat(chatId, { bot_state: null, department_id: departmentId, status: 'fila', assigned_to: null });
  bus.emit('queued', { chat }); // avisa os atendentes do setor
  return chat;
}

// 🔧 Agendamento de manutenção: o setor "Agendar manutenção" coleta os dados e gera o protocolo
export const manutencao = createManutencao({
  send: (chatId, text) => sendAuto(chatId, text),
  note: (chatId, text) => systemNote(chatId, text),
  update: (chatId, fields) => updateChat(chatId, fields),
  queue: (chatId, deptId) => queue(chatId, deptId),
  // cancelar devolve o menu do robô, e a conversa segue a partir dele
  menu: (chatId) => { const af = flowAtivo(); return applyFlow(getChat(chatId), af, startFlow(af.flow, flowCtx(chatId))); },
  forward: (jid, text) => wa.sendText(jid, text),
  // ficha do cliente no CRM (a conversa do WhatsApp ou do site vira cliente, como já acontece no atendimento).
  // Importado só na hora de usar: o módulo de clientes registra migrações e não pode carregar antes do módulo comercial.
  cliente: async (chatId) => {
    try {
      const { customerForChat } = await import('./crm/customers.js');
      return customerForChat(1, { type: 'system' }, getChat(chatId))?.id ?? null;
    } catch (err) { console.error('Manutenção: ficha do cliente não ligada:', err.message); return null; }
  },
});

// 🦁 Lion: cotação automática no setor escolhido em Comercial › Configurações (desligado por padrão)
export const lion = createLion({
  send: async (chatId, text) => {
    const sent = await wa.sendText(chatId, text);
    recordMessage({ chatId, incoming: false, message: { id: sent.key.id, from_me: 1, type: 'text', body: text, author: LION_AUTHOR, ts: Math.floor(Date.now() / 1000) } });
  },
  extract: extractQuoteRequest,
  classify: classifySector, route: (chatId, deptId) => queue(chatId, deptId), // 132: assunto de outro setor → coleta e fila do setor
  faq: matchFaq, summarize, // 140: perguntas frequentes ativas da empresa; resumo da conversa no encaminhamento ao setor
  note: (chatId, text) => systemNote(chatId, text),
  aiOn: aiEnabled,
  hold: (chatId, deptId) => {
    db.prepare('UPDATE chats SET waiting_since = NULL, wait_alerted = 0, sup_alerted = 0 WHERE id = ?').run(chatId);
    updateChat(chatId, { bot_state: 'lion', department_id: deptId, status: 'fila', assigned_to: null });
  },
  release: (chatId) => {
    const c = getChat(chatId);
    if (c && c.bot_state === 'lion' && !c.assigned_to && c.status !== 'fechada') queue(chatId, c.department_id);
  },
  // o Lion não consegue seguir (parado, desligado, sem veículo, erro...): o robô retoma pelo menu, sem passar para a equipe.
  // O menu sai depois que a fila do Lion desta conversa termina: se o menu abrir o Lion de novo, ele não espera a si mesmo.
  menu: (chatId) => {
    updateChat(chatId, { bot_state: 'awaiting', department_id: null });
    setImmediate(async () => {
      try {
        const af = flowAtivo();
        await applyFlow(getChat(chatId), af, startFlow(af.flow, flowCtx(chatId)));
      } catch (err) { console.error('Robô: falha ao voltar ao menu:', err); }
    });
  },
});

// ---------------- robô: LION FLOW publicado, ou o menu clássico (um setor por opção) ----------------
const CLASSICO = 'classico'; // versão do menu clássico: não é publicada, então não tem número
const flowCtx = (chatId) => ({
  ligue: fraseLigue(1), // 214: "ligue para …" com o telefone da empresa
  isOpen: !fechadoAgora(chatId), // 112: horário do canal da conversa, se houver
  isLunch: isLunchNow(),
  // o setor de agendamento (ex.: manutenção) tem robô próprio: começa direto, sem a oferta de atendente
  direto: (deptId) => departments(false).find((d) => d.id === deptId)?.intake === INTAKE_MANUTENCAO,
});

/** Bloco de um setor: o Lion (cotação), o agendamento de manutenção (começa direto) ou a fila, com a oferta de atendente. */
function blocoDoSetor(d) {
  if (d.id === lionSettings().department_id) return { type: 'lion', department_id: d.id };
  return { type: 'queue', text: d.intake === INTAKE_MANUTENCAO ? '' : `Você escolheu o setor *${d.name}*.`, department_id: d.id };
}

/** Menu clássico: uma opção por setor ligado na primeira tela. Um setor com setores dentro dele (ex.: Frota › Agendar manutenção)
 *  abre uma segunda tela com essas opções, "Outro assunto" (o robô oferece um atendente) e "Voltar ao menu principal". */
function menuClassico() {
  const ativos = departments();
  const nodes = { inicio: { type: 'menu', text: ajusteComEmpresa('menu_text') || '', options: [], invalid_text: 'Não entendi. Por favor, responda só com o número do setor.' } };
  for (const d of ativos.filter((x) => !x.parent_id)) {
    const dentro = ativos.filter((x) => x.parent_id === d.id);
    const id = `setor_${d.id}`;
    if (dentro.length) {
      nodes[id] = { type: 'menu', text: `Você escolheu o setor *${d.name}*. O que você precisa?`, invalid_text: 'Não entendi. Responda só com o número da opção.', options: [
        ...dentro.map((c, i) => ({ key: String(i + 1), label: c.name, goto: `setor_${c.id}` })),
        { key: String(dentro.length + 1), label: 'Outro assunto', goto: `${id}_outro` },
        { key: '0', label: 'Voltar ao menu principal', goto: 'inicio' },
      ] };
      nodes[`${id}_outro`] = { type: 'queue', text: '', department_id: d.id }; // sem texto: só a oferta de atendente
      for (const c of dentro) nodes[`setor_${c.id}`] = blocoDoSetor(c);
    } else nodes[id] = blocoDoSetor(d);
    nodes.inicio.options.push({ key: String(d.position), label: d.name, goto: id });
  }
  return { start: 'inicio', nodes };
}

/** O fluxo que o robô usa agora: o publicado no editor ou, se não houver, o menu clássico. */
const flowAtivo = () => activeFlow() || { versionId: CLASSICO, flow: menuClassico() };

function saveFlowAnswer(chatId, { field, value }) {
  if (field === 'name') updateChat(chatId, { name: value });
  else if (field === 'notes') db.prepare("UPDATE chats SET notes = TRIM(COALESCE(notes, '') || char(10) || ?) WHERE id = ?").run(value, chatId);
  else if (['email', 'doc', 'company'].includes(field)) db.prepare(`UPDATE chats SET ${field} = ? WHERE id = ?`).run(field === 'doc' ? value.replace(/\D/g, '') : value, chatId);
}

/** Envia o que o motor do robô devolveu e guarda o passo em que a conversa ficou. */
async function applyFlow(chat, af, out) {
  if (af.versionId !== CLASSICO) recordVisits(af.versionId, out.visits);
  if (out.save) saveFlowAnswer(chat.id, out.save);
  for (const r of out.replies) await sendAuto(chat.id, r);
  if (out.choices.length) systemNote(chat.id, `Robô: ${out.choices.join(' › ')}`);
  if (out.state) {
    db.prepare('UPDATE chats SET flow_state = ? WHERE id = ?').run(JSON.stringify({ ...out.state, v: af.versionId }), chat.id);
    return;
  }
  db.prepare('UPDATE chats SET flow_state = NULL WHERE id = ?').run(chat.id);
  const a = out.action || { type: 'queue', department_id: null };
  const dept = a.department_id ? departments(false).find((d) => d.id === a.department_id) : null;
  if (a.type === 'lion' && !getChat(chat.id)?.ai_paused) { // com a IA pausada nesta conversa, segue para a fila do setor
    if (await lion.start(chat, dept?.id ?? null)) return;
    return applyFlow(chat, af, ofertarOut(dept?.id ?? null)); // Lion desligado: o robô oferece um atendente do setor
  }
  if (dept?.intake === INTAKE_MANUTENCAO) { // setor de agendamento: o robô coleta os dados da manutenção
    systemNote(chat.id, `Robô encaminhou para o setor ${dept.name}`);
    await manutencao.start(chat, dept);
    return;
  }
  // o cliente pediu um atendente: a conversa vai para a fila. Fora do horário, avisa que será respondida no próximo dia útil
  const foraDoHorario = fechadoAgora(chat.id);
  queue(chat.id, dept?.id ?? null);
  systemNote(chat.id, `${dept ? `Robô encaminhou para o setor ${dept.name}` : 'Robô encaminhou para a fila geral'}${foraDoHorario ? ' (fora do horário)' : ''}`);
  if (foraDoHorario) await sendAuto(chat.id, getSetting('msg_handoff_closed'));
  else if (dept) await sendAuto(chat.id, (getSetting('msg_dept_chosen') || '').replaceAll('{setor}', dept.name));
  else await sendAuto(chat.id, 'Certo! Vou te encaminhar para um de nossos atendentes. Aguarde um momento, por favor.');
}

bus.on('incoming', async ({ chat, message, opened, ratingReply }) => {
  if (chat.id.endsWith('@g.us')) return;
  try {
    if (!ratingReply && await handleOptOut(chat, message, opened)) return; // respondeu SAIR a um disparo
    if (ratingReply) {
      // Nota da pesquisa de satisfação: grava no último atendimento finalizado
      const rating = Number(message.body.trim());
      const t = db.prepare('SELECT id FROM tickets WHERE chat_id = ? AND closed_at IS NOT NULL ORDER BY closed_at DESC LIMIT 1').get(chat.id);
      if (t) db.prepare('UPDATE tickets SET rating = ?, rated_at = ? WHERE id = ?').run(rating, Math.floor(Date.now() / 1000), t.id);
      if (t) bus.emit('rated', { ticketId: t.id, rating, chatId: chat.id });
      updateChat(chat.id, { bot_state: null });
      systemNote(chat.id, `Cliente avaliou o atendimento com nota ${rating}`);
      await sendAuto(chat.id, getSetting('msg_rating_thanks'));
      const convite = reviewInvite(chat.id, rating, t?.id);
      if (convite) await sendAuto(chat.id, convite);
      return;
    }
    if (!opened && !chat.ai_paused && await lion.handle(chat, message)) return; // conversa com o Lion
    if (!opened && await manutencao.handle(chat, message)) return; // agendamento de manutenção em andamento
    const closedNow = fechadoAgora(chat.id);
    const lunch = isLunchNow();
    if (opened) {
      if (closedNow) await avisoFora(chat.id);
      else if (lunch) await oncePerDay(chat.id, 'lunch_day', getSetting('msg_lunch'));
      if (chat.bot_state === 'awaiting') {
        const af = flowAtivo();
        await applyFlow(chat, af, startFlow(af.flow, flowCtx(chat.id)));
      }
      else if (!closedNow && !lunch && getSetting('welcome_enabled') === '1') await sendAuto(chat.id, getSetting('msg_welcome'));
      return;
    }
    // Conversa já aberta (com o robô ou com a equipe): o robô não abre de novo. Fora do horário ou no almoço, avisa uma vez
    if (chat.bot_state !== 'awaiting') {
      if (closedNow) await avisoFora(chat.id);
      else if (lunch) await oncePerDay(chat.id, 'lunch_day', getSetting('msg_lunch'));
      return;
    }

    // Robô em andamento: o motor decide o próximo passo (fluxo publicado no editor, ou o menu clássico)
    const af = flowAtivo();
    const fstate = chat.flow_state ? (() => { try { return JSON.parse(chat.flow_state); } catch { return null; } })() : null;
    if (fstate && fstate.v === af.versionId) {
      await applyFlow(chat, af, stepFlow(af.flow, fstate, message.type === 'text' ? message.body : '', flowCtx(chat.id)));
      return;
    }
    // sem passo em andamento, ou fluxo trocado de versão enquanto o cliente estava nele: recomeça pela versão no ar,
    // para que o robô siga sempre exatamente o fluxo publicado
    await applyFlow(chat, af, startFlow(af.flow, flowCtx(chat.id)));
  } catch (err) {
    console.error('Erro no robô:', err);
  }
});

/** Mensagem de encerramento ao finalizar (se ligada). */
export async function onClose(chatId) {
  lion.end(chatId);
  if (chatId.endsWith('@g.us')) return;
  if (getSetting('closing_enabled') === '1') await sendAuto(chatId, ajusteComEmpresa('msg_closing'));
  if (pesquisaNoCanal(chatId, getSetting('rating_enabled') === '1')) { // 119: sem escolha no canal = o ajuste geral
    await sendAuto(chatId, getSetting('msg_rating'));
    updateChat(chatId, { bot_state: 'rating' }); // a próxima resposta (1 a 5) vira a nota
  }
}

/** Atendente respondeu: o robô para de esperar a escolha do setor. */
export function humanTookOver(chatId) {
  lion.end(chatId);
  db.prepare('UPDATE chats SET flow_state = NULL WHERE id = ? AND flow_state IS NOT NULL').run(chatId);
  const chat = getChat(chatId);
  if (chat?.bot_state) updateChat(chatId, { bot_state: null });
}

// ---------------- fim do expediente ----------------
// Alguns minutos antes do fim: avisa quem está sendo atendido. No horário de fim: encerra as conversas abertas.
const openChats = () => db.prepare(`SELECT id FROM chats WHERE status != 'fechada' AND id NOT LIKE '%@g.us'`).all().map((c) => c.id);
export async function endOfDayTick() {
  if (getSetting('hours_enabled') !== '1') return;
  const cfg = hoursCfg();
  const { day, hm, ymd } = localNow();
  if (!(cfg.days || []).includes(day)) return;
  const end = cfg.end || '18:00';
  const warnMin = Number(getSetting('closing_warn_minutes') || 0);
  if (getSetting('closing_warn_enabled') === '1' && warnMin > 0 && hm >= minus(end, warnMin) && hm < end) {
    const since = Math.floor(Date.now() / 1000) - 10 * 3600; // só quem falou hoje
    for (const id of openChats()) {
      const c = db.prepare('SELECT last_at, bot_state FROM chats WHERE id = ?').get(id);
      if (c.last_at >= since && c.bot_state !== 'rating') await oncePerDay(id, 'warn_day', getSetting('msg_closing_warn'));
    }
  }
  if (getSetting('auto_close_enabled') === '1' && hm >= end && getSetting('auto_closed_day') !== ymd) {
    db.prepare("INSERT INTO settings (key, value) VALUES ('auto_closed_day', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(ymd);
    const now = Math.floor(Date.now() / 1000);
    for (const id of openChats()) {
      updateChat(id, { status: 'fechada', unread: 0, bot_state: null });
      db.prepare('UPDATE chats SET waiting_since = NULL, wait_alerted = 0 WHERE id = ?').run(id);
      db.prepare('UPDATE tickets SET closed_at = ? WHERE chat_id = ? AND closed_at IS NULL').run(now, id);
      systemNote(id, 'Conversa encerrada automaticamente no fim do expediente');
    }
  }
}
setInterval(() => endOfDayTick().catch((err) => console.error('Erro no fim do expediente:', err)), 30 * 1000).unref();

// ---------------- inatividade do cliente ----------------
// Conversa que está com o robô (menu, Lion ou agendamento) e o cliente não responde:
// aos 10 minutos avisa que será encerrada em 10 minutos; aos 20 minutos encerra e avisa.
// O cliente reinicia pelo menu inicial a qualquer tempo, bastando enviar uma nova mensagem.
export const AVISO_INATIVIDADE = 'Você ainda está aí? Não recebemos sua resposta. Este atendimento será encerrado em 10 minutos por inatividade. Para continuar, é só responder.';
export const MSG_ENCERRADO_INATIVIDADE = 'Este atendimento foi encerrado por inatividade. Quando quiser, é só enviar uma nova mensagem que começamos de novo pelo menu inicial.';
const AVISO_APOS_SEG = 10 * 60;
const ENCERRA_APOS_SEG = 20 * 60;

async function encerrarPorInatividade(chatId) {
  lion.end(chatId);
  const now = Math.floor(Date.now() / 1000);
  // fica "awaiting": a próxima mensagem do cliente reabre a conversa no menu inicial
  updateChat(chatId, { status: 'fechada', unread: 0, bot_state: 'awaiting' });
  db.prepare('UPDATE chats SET flow_state = NULL, manut_state = NULL, waiting_since = NULL, wait_alerted = 0 WHERE id = ?').run(chatId);
  db.prepare('UPDATE tickets SET closed_at = ? WHERE chat_id = ? AND closed_at IS NULL').run(now, chatId);
  systemNote(chatId, 'Conversa encerrada por inatividade (20 minutos sem resposta do cliente)');
  await sendAuto(chatId, MSG_ENCERRADO_INATIVIDADE);
}

/** Verifica as conversas do robô paradas. Cada aviso sai uma vez por período de silêncio do cliente. */
export async function inactivityTick() {
  const now = Math.floor(Date.now() / 1000);
  const doRobo = db.prepare(`SELECT c.id, (SELECT MAX(ts) FROM messages m WHERE m.chat_id = c.id AND m.from_me = 0) AS cliente_ts
    FROM chats c
    WHERE c.status != 'fechada' AND c.id NOT LIKE '%@g.us' AND c.bot_state IS NOT NULL AND c.bot_state != 'rating' AND c.assigned_to IS NULL`).all();
  for (const { id, cliente_ts: ultimo } of doRobo) {
    if (!ultimo) continue; // sem mensagem do cliente ainda: nada para contar
    const parado = now - ultimo;
    if (parado >= ENCERRA_APOS_SEG) { await encerrarPorInatividade(id); continue; }
    if (parado >= AVISO_APOS_SEG) {
      // já avisou depois da última mensagem do cliente?
      const ja = db.prepare('SELECT 1 FROM messages WHERE chat_id = ? AND from_me = 1 AND body = ? AND ts >= ? LIMIT 1').get(id, AVISO_INATIVIDADE, ultimo);
      if (!ja) await sendAuto(id, AVISO_INATIVIDADE);
    }
  }
}
setInterval(() => inactivityTick().catch((err) => console.error('Erro na inatividade:', err)), 30 * 1000).unref();
