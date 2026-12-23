// ---------------------------------------------------------------------------
// Atendimento avançado (SAL CONNECT) — migração 100_atendimento_avancado.
// Só ACRESCENTA ao atendimento em produção (WhatsApp e chat do site); o recebimento e o envio não mudam.
//
//  1) SLA por fila (setor): prazo de 1ª resposta e de resolução, em minutos corridos (ou, com a opção 108 de horas úteis
//     ligada e o expediente salvo em src/horas-uteis.js, só minutos dentro do expediente), contados de quando a
//     conversa entrou na fila do setor (o tempo no menu do robô não conta; sem esse registro, da abertura).
//     A cada minuto, no horário de atendimento, o que passou do prazo vira um registro (uma vez por atendimento e
//     tipo), alerta por push os gestores (permissão atendimento.gerir), o WhatsApp do supervisor (se a
//     Fiscalização estiver ligada) e o evento de webhook "atendimento.sla_violado".
//  2) Distribuição automática por fila: desligada por padrão. "rodizio" (um de cada vez, na ordem) ou
//     "menor_carga" (quem tem menos conversas em atendimento), só entre atendentes ATIVOS, com status "online",
//     com o ZapDesk aberto (conectados) e cadastrados no setor (quem não tem setor não entra), com limite opcional de conversas por atendente.
//     Roda pouco depois de a conversa entrar na fila (depois das mensagens do robô) e a cada minuto, para as
//     que ficaram esperando alguém ficar online. Grupos nunca são distribuídos.
//  3) Motivos de encerramento: lista da empresa e opção "motivo obrigatório" (desligada por padrão). Com ela
//     ligada, Finalizar sem motivo é recusado (400); o motivo fica no atendimento e entra no relatório.
//  4) Respostas rápidas por equipe: setor opcional na resposta (vazio = todos) e variáveis preenchidas no
//     painel ({nome}, {primeiro_nome}, {atendente}, {setor}, {telefone}, {saudacao}).
//  5) Relatório de atendimento: volume, tempos médios, nota e SLA por atendente, por canal, por setor e por
//     motivo, exportável em CSV (abre no Excel).
//  6) Eventos para os webhooks de saída (src/webhooks-saida.js): aberto, na_fila, atribuido, finalizado,
//     avaliado e sla_violado — publicados sem nunca interromper o atendimento.
//
// O núcleo do atendimento (conversas, setores, atendimentos) ainda não tem company_id: é da empresa 1
// (docs/LICENCIAMENTO.md). Por isso estas rotas só respondem para usuários da empresa 1 (as demais recebem 404).
// Permissão: atendimento.gerir (HUMAN_ONLY; administrador por padrão). O Lion não configura nada aqui.
// Documentação: docs/ATENDIMENTO.md
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { migration, hasColumn } from './core/migrate.js';
import { audit, companyOf, companySetting, setCompanySetting } from './core/tenancy.js';
import { setorPertence } from './core/setores-empresa.js'; // 210
import { can, userPermissions } from './core/permissions.js';
import { bus, getChat, updateChat, systemNote } from './chats.js';
import { emitEvent } from './webhooks-saida.js';
import { calendarIfOn, calendarFor } from './core/horas-uteis.js'; // 108: SLA em horas úteis (opção, desligada por padrão)

export const ATD_COMPANY = 1;
export const MODOS = { desligado: 'Desligada', rodizio: 'Rodízio (um de cada vez)', menor_carga: 'Menor carga (quem tem menos conversas)' };

migration('100_atendimento_avancado', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS atd_queue_rules (
    company_id INTEGER NOT NULL,
    department_id INTEGER NOT NULL,
    sla_first_min INTEGER NOT NULL DEFAULT 0,     -- 0 = sem prazo
    sla_resolve_min INTEGER NOT NULL DEFAULT 0,
    dist_mode TEXT NOT NULL DEFAULT 'desligado',  -- desligado | rodizio | menor_carga
    dist_max INTEGER NOT NULL DEFAULT 0,          -- máximo de conversas em atendimento por atendente (0 = sem limite)
    last_user_id INTEGER,                         -- último que recebeu (rodízio)
    updated_by INTEGER, updated_at INTEGER,
    PRIMARY KEY (company_id, department_id)
  )`);
  d.exec(`CREATE TABLE IF NOT EXISTS atd_ticket_info (
    ticket_id INTEGER PRIMARY KEY,
    company_id INTEGER NOT NULL DEFAULT 1,
    queued_at INTEGER,                            -- 1ª entrada na fila de um setor
    close_reason_id INTEGER,
    close_reason_note TEXT,
    auto_mode TEXT,                               -- distribuído automaticamente (rodizio | menor_carga)
    auto_user_id INTEGER
  )`);
  d.exec(`CREATE TABLE IF NOT EXISTS atd_sla_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    ticket_id INTEGER NOT NULL,
    chat_id TEXT NOT NULL,
    department_id INTEGER,
    kind TEXT NOT NULL,                           -- primeira_resposta | resolucao
    limit_min INTEGER NOT NULL,
    assigned_to INTEGER,
    at INTEGER NOT NULL,
    UNIQUE (ticket_id, kind)
  )`);
  d.exec('CREATE INDEX IF NOT EXISTS idx_atd_sla_events ON atd_sla_events(company_id, at)');
  d.exec(`CREATE TABLE IF NOT EXISTS atd_close_reasons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    position INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER, created_at INTEGER NOT NULL
  )`);
  if (!hasColumn('quick_replies', 'department_id')) d.exec('ALTER TABLE quick_replies ADD COLUMN department_id INTEGER');
});

// ---------------------------------------------------------------- dependências (os testes trocam)
const real = { now: () => Date.now(), isOpen: () => true, notify: async () => {}, isConnected: () => true };
let deps = { ...real };
export function setTestDeps(over) { deps = over ? { ...real, ...over } : { ...real }; }
/**
 * Servidor: define como avisar os gestores ({ userIds, title, body, chatId, text }), o horário de atendimento e
 * quem está com o ZapDesk aberto (isConnected(userId)): o status "online" gravado só vale com o painel aberto.
 */
export function setAtendimentoDeps({ notify, isOpen, isConnected } = {}) {
  if (notify) deps.notify = notify;
  if (isOpen) deps.isOpen = isOpen;
  if (isConnected) deps.isConnected = isConnected;
}
const now = () => Math.floor(deps.now() / 1000);

class AtdError extends Error { constructor(msg, status = 400, code = 'INVALIDO') { super(msg); this.status = status; this.code = code; } }
function gestor(actor) {
  if (!actor || actor.type !== 'user') throw new AtdError('Somente pessoas configuram o atendimento (o Lion não tem acesso).', 403, 'SEM_PERMISSAO');
  if (companyOf(actor.user) !== ATD_COMPANY) throw new AtdError('O atendimento (WhatsApp e chat do site) é da empresa principal.', 404, 'NAO_ENCONTRADO');
  if (!can(actor, 'atendimento.gerir')) throw new AtdError('Sem permissão: Atendimento — SLA, distribuição, motivos e relatórios.', 403, 'SEM_PERMISSAO');
}
function daEmpresa(actor) {
  if (!actor || actor.type !== 'user') throw new AtdError('Somente pessoas.', 403, 'SEM_PERMISSAO');
  if (companyOf(actor.user) !== ATD_COMPANY) throw new AtdError('O atendimento (WhatsApp e chat do site) é da empresa principal.', 404, 'NAO_ENCONTRADO');
}

// ---------------------------------------------------------------- canal
/** Canal da conversa pelo id: chat do site (@web), grupo do WhatsApp (@g.us) ou WhatsApp. */
export function canal(chatId) {
  const id = String(chatId || '');
  if (id.endsWith('@web')) return 'site';
  if (id.endsWith('@g.us')) return 'grupo';
  return 'whatsapp';
}
export const CANAIS = { whatsapp: 'WhatsApp', site: 'Chat do site', grupo: 'Grupo do WhatsApp' };
const iso = (t) => (t ? new Date(t * 1000).toISOString() : null);
const deptName = (id) => (id == null ? null : db.prepare('SELECT name FROM departments WHERE id = ?').pluck().get(id) || null);
const userName = (id) => (id == null ? null : db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(id) || null);
const openTicket = (chatId) => db.prepare('SELECT * FROM tickets WHERE chat_id = ? AND closed_at IS NULL ORDER BY id DESC LIMIT 1').get(chatId);
function info(ticketId) {
  db.prepare('INSERT OR IGNORE INTO atd_ticket_info (ticket_id, company_id) VALUES (?, ?)').run(ticketId, ATD_COMPANY);
  return db.prepare('SELECT * FROM atd_ticket_info WHERE ticket_id = ?').get(ticketId);
}

// ---------------------------------------------------------------- regras por fila
export function listRules(actor) {
  gestor(actor);
  const rules = new Map(db.prepare('SELECT * FROM atd_queue_rules WHERE company_id = ?').all(ATD_COMPANY).map((r) => [r.department_id, r]));
  return db.prepare('SELECT id, name, active FROM departments ORDER BY position, id').all().filter((dp) => setorPertence(ATD_COMPANY, dp.id)).map((dp) => { // 210: sem os setores próprios de outras empresas (P-67)
    const r = rules.get(dp.id) || {};
    const membros = db.prepare(`SELECT u.id, u.name, u.presence FROM user_departments ud JOIN users u ON u.id = ud.user_id
      WHERE ud.department_id = ? AND u.active = 1 ORDER BY u.name`).all(dp.id);
    return {
      department_id: dp.id, department: dp.name, department_active: !!dp.active,
      sla_first_min: r.sla_first_min || 0, sla_resolve_min: r.sla_resolve_min || 0,
      dist_mode: r.dist_mode || 'desligado', dist_max: r.dist_max || 0,
      membros: membros.map((m) => ({ id: m.id, name: m.name, online: m.presence === 'online' && deps.isConnected(m.id) })),
    };
  });
}

export function saveRule(actor, departmentId, b = {}) {
  gestor(actor);
  const dep = db.prepare('SELECT id, name FROM departments WHERE id = ?').get(Number(departmentId));
  if (!dep) throw new AtdError('Setor não encontrado.', 404, 'NAO_ENCONTRADO');
  const int = (v, max, label) => {
    const n = Math.round(Number(v ?? 0));
    if (!Number.isFinite(n) || n < 0 || n > max) throw new AtdError(`${label}: use um número de 0 a ${max}.`);
    return n;
  };
  const cur = db.prepare('SELECT * FROM atd_queue_rules WHERE company_id = ? AND department_id = ?').get(ATD_COMPANY, dep.id) || {};
  const v = {
    sla_first_min: b.sla_first_min !== undefined ? int(b.sla_first_min, 10080, 'Prazo de 1ª resposta (min)') : cur.sla_first_min || 0,
    sla_resolve_min: b.sla_resolve_min !== undefined ? int(b.sla_resolve_min, 43200, 'Prazo de resolução (min)') : cur.sla_resolve_min || 0,
    dist_mode: b.dist_mode !== undefined ? String(b.dist_mode) : cur.dist_mode || 'desligado',
    dist_max: b.dist_max !== undefined ? int(b.dist_max, 100, 'Máximo de conversas por atendente') : cur.dist_max || 0,
  };
  if (!MODOS[v.dist_mode]) throw new AtdError('Modo de distribuição inválido (desligado, rodizio ou menor_carga).');
  if (v.sla_first_min && v.sla_resolve_min && v.sla_resolve_min < v.sla_first_min) throw new AtdError('O prazo de resolução não pode ser menor que o de 1ª resposta.');
  db.prepare(`INSERT INTO atd_queue_rules (company_id, department_id, sla_first_min, sla_resolve_min, dist_mode, dist_max, updated_by, updated_at)
    VALUES (@cid, @dep, @sla_first_min, @sla_resolve_min, @dist_mode, @dist_max, @uid, @t)
    ON CONFLICT(company_id, department_id) DO UPDATE SET sla_first_min = excluded.sla_first_min, sla_resolve_min = excluded.sla_resolve_min,
      dist_mode = excluded.dist_mode, dist_max = excluded.dist_max, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run({ cid: ATD_COMPANY, dep: dep.id, ...v, uid: actor.user.id, t: now() });
  audit(ATD_COMPANY, { type: 'user', id: actor.user.id }, 'atendimento.fila_regra', 'department', dep.id, { setor: dep.name, ...v });
  return listRules(actor).find((r) => r.department_id === dep.id);
}

// ---------------------------------------------------------------- distribuição automática
const ruleOf = (depId) => (depId == null ? null : db.prepare('SELECT * FROM atd_queue_rules WHERE company_id = ? AND department_id = ?').get(ATD_COMPANY, depId));
const carga = (userId) => db.prepare("SELECT COUNT(*) FROM chats WHERE status = 'atendimento' AND assigned_to = ? AND id NOT LIKE '%@g.us'").pluck().get(userId);

/** Escolhe o atendente para a fila, ou null. Não altera nada. */
export function escolherAtendente(depId) {
  const rule = ruleOf(depId);
  if (!rule || rule.dist_mode === 'desligado') return null;
  let cands = db.prepare(`SELECT u.id, u.name FROM user_departments ud JOIN users u ON u.id = ud.user_id
    WHERE ud.department_id = ? AND u.active = 1 AND u.presence = 'online' AND COALESCE(u.company_id, 1) = ? ORDER BY u.id`).all(depId, ATD_COMPANY)
    .filter((u) => deps.isConnected(u.id)) // com o ZapDesk aberto agora
    .map((u) => ({ ...u, carga: carga(u.id) }));
  if (rule.dist_max > 0) cands = cands.filter((u) => u.carga < rule.dist_max);
  if (!cands.length) return null;
  // ordem do rodízio: começa depois do último que recebeu
  const last = rule.last_user_id || 0;
  const ordem = [...cands.filter((u) => u.id > last), ...cands.filter((u) => u.id <= last)];
  if (rule.dist_mode === 'rodizio') return { ...ordem[0], modo: 'rodizio' };
  const min = Math.min(...ordem.map((u) => u.carga));
  return { ...ordem.find((u) => u.carga === min), modo: 'menor_carga' };
}

/** Entrega a conversa da fila a um atendente, se a regra do setor mandar. Devolve o atendente ou null. Nunca lança. */
export function distribuir(chatId) {
  try {
    const chat = getChat(chatId);
    if (!chat || chat.status !== 'fila' || chat.assigned_to || chat.bot_state || canal(chat.id) === 'grupo' || chat.department_id == null) return null;
    const u = escolherAtendente(chat.department_id);
    if (!u) return null;
    const ok = db.transaction(() => {
      // confere de novo dentro da transação: alguém pode ter assumido no meio do caminho
      const r = db.prepare("UPDATE chats SET status = 'atendimento', assigned_to = ? WHERE id = ? AND status = 'fila' AND assigned_to IS NULL AND bot_state IS NULL").run(u.id, chat.id);
      if (!r.changes) return false;
      db.prepare('UPDATE atd_queue_rules SET last_user_id = ? WHERE company_id = ? AND department_id = ?').run(u.id, ATD_COMPANY, chat.department_id);
      const t = openTicket(chat.id);
      if (t) { info(t.id); db.prepare('UPDATE atd_ticket_info SET auto_mode = ?, auto_user_id = ? WHERE ticket_id = ?').run(u.modo, u.id, t.id); }
      return true;
    })();
    if (!ok) return null;
    const after = updateChat(chat.id, {}); // avisa os painéis (Socket.io)
    bus.emit('chat', after);
    systemNote(chat.id, `Distribuição automática (${u.modo === 'rodizio' ? 'rodízio' : 'menor carga'}): conversa entregue a ${u.name}`);
    const t = openTicket(chat.id);
    emitEvent(ATD_COMPANY, 'atendimento.atribuido', {
      atendimento_id: t?.id ?? null, canal: canal(chat.id), setor_id: chat.department_id, setor: deptName(chat.department_id),
      atendente_id: u.id, atendente: u.name, modo: u.modo,
    });
    return u;
  } catch (err) {
    console.error('Atendimento (distribuição):', err.message);
    return null;
  }
}

/** Varre as filas com distribuição ligada (conversas que esperavam alguém ficar online). */
export function distribuirPendentes() {
  const deps2 = db.prepare("SELECT department_id FROM atd_queue_rules WHERE company_id = ? AND dist_mode != 'desligado'").all(ATD_COMPANY).map((r) => r.department_id);
  let n = 0;
  for (const dep of deps2) {
    const chats = db.prepare(`SELECT id FROM chats WHERE status = 'fila' AND assigned_to IS NULL AND bot_state IS NULL AND department_id = ?
      AND id NOT LIKE '%@g.us' ORDER BY COALESCE(waiting_since, last_at) LIMIT 50`).all(dep);
    for (const c of chats) { if (distribuir(c.id)) n++; else break; } // sem atendente livre: para nesta fila
  }
  return n;
}

// ---------------------------------------------------------------- SLA
/** Gestores do atendimento (para os alertas): usuários ativos da empresa 1 com atendimento.gerir. */
export function gestores() {
  return db.prepare('SELECT * FROM users WHERE active = 1 AND COALESCE(company_id, 1) = ?').all(ATD_COMPANY)
    .filter((u) => userPermissions(u).has('atendimento.gerir')).map((u) => u.id);
}
const fmtMin = (m) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, '0') : ''}` : `${m} min`);

/** Confere os prazos. Devolve os registros novos. */
export function checkSla() {
  if (!deps.isOpen()) return [];
  const t = now();
  const rules = db.prepare('SELECT * FROM atd_queue_rules WHERE company_id = ? AND (sla_first_min > 0 OR sla_resolve_min > 0)').all(ATD_COMPANY);
  // 108: com a opção "SLA em horas úteis" ligada (e o expediente salvo), conta só o tempo dentro do expediente; senão, corrido (como sempre).
  const cal = rules.length ? calendarIfOn(ATD_COMPANY, 'horas_uteis_atendimento_sla') : null;
  const passou = (inicio, lim) => (cal ? cal.minutesBetween(inicio, t) > lim : t - inicio > lim * 60);
  // 172 (decisão delegada de 21/12/2026, P-38): conversa que chegou FORA do expediente tem prazo próprio de 1ª resposta,
  // em tempo corrido (company_settings 'atd.sla_fora_expediente_min', padrão 120 gravado pela 172). Sem expediente salvo
  // ou sem a opção, nada muda.
  const foraMin = Number(companySetting(ATD_COMPANY, 'atd.sla_fora_expediente_min', '0')) || 0;
  const calExp = foraMin > 0 ? calendarFor(ATD_COMPANY) : null;
  const chegouFora = (inicio) => !!(calExp?.configured && !calExp.isOpenAt(inicio));
  const novos = [];
  const ins = db.prepare(`INSERT OR IGNORE INTO atd_sla_events (company_id, ticket_id, chat_id, department_id, kind, limit_min, assigned_to, at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const r of rules) {
    const abertos = db.prepare(`SELECT t.id, t.chat_id, t.opened_at, t.first_response_at, i.queued_at, c.assigned_to, c.name, c.phone
      FROM tickets t JOIN chats c ON c.id = t.chat_id LEFT JOIN atd_ticket_info i ON i.ticket_id = t.id
      WHERE t.closed_at IS NULL AND c.status != 'fechada' AND c.bot_state IS NULL AND c.department_id = ? AND c.id NOT LIKE '%@g.us'`).all(r.department_id);
    for (const a of abertos) {
      const inicio = a.queued_at || a.opened_at;
      const checks = [];
      if (r.sla_first_min > 0 && !a.first_response_at) {
        if (chegouFora(inicio)) { if (t - inicio > foraMin * 60) checks.push(['primeira_resposta', foraMin]); } // 172 (P-38)
        else if (passou(inicio, r.sla_first_min)) checks.push(['primeira_resposta', r.sla_first_min]);
      }
      if (r.sla_resolve_min > 0 && passou(inicio, r.sla_resolve_min)) checks.push(['resolucao', r.sla_resolve_min]);
      for (const [kind, lim] of checks) {
        if (ins.run(ATD_COMPANY, a.id, a.chat_id, r.department_id, kind, lim, a.assigned_to || null, t).changes) {
          novos.push({ ticket_id: a.id, chat_id: a.chat_id, department_id: r.department_id, kind, limit_min: lim, assigned_to: a.assigned_to, name: a.name, phone: a.phone });
        }
      }
    }
  }
  for (const e of novos) {
    const setor = deptName(e.department_id);
    const atendente = userName(e.assigned_to);
    const tipo = e.kind === 'primeira_resposta' ? '1ª resposta' : 'resolução';
    const quem = e.name || (e.phone ? `+${e.phone}` : 'Cliente');
    const body = `${setor || 'Fila'}: ${quem} passou do prazo de ${tipo} (${fmtMin(e.limit_min)}). ${atendente ? `Responsável: ${atendente}.` : 'Ninguém assumiu.'}`;
    const text = `⏰ *SLA estourado — ${tipo}*\n*Setor:* ${setor || '—'}\n*Cliente:* ${quem}\n*Prazo:* ${fmtMin(e.limit_min)}\n*Responsável:* ${atendente || 'ninguém assumiu (na fila)'}`;
    systemNote(e.chat_id, `⏰ Prazo de ${tipo} da fila (${fmtMin(e.limit_min)}) estourado`);
    Promise.resolve(deps.notify({ userIds: gestores(), title: `⏰ SLA de ${tipo} estourado`, body, chatId: e.chat_id, text }))
      .catch((err) => console.error('Atendimento (alerta de SLA):', err.message));
    emitEvent(ATD_COMPANY, 'atendimento.sla_violado', {
      atendimento_id: e.ticket_id, canal: canal(e.chat_id), setor, tipo: e.kind, limite_min: e.limit_min, atendente: atendente || '',
    }, { contato: { nome: e.name || null, telefone: e.phone || null } });
  }
  return novos;
}

// ---------------------------------------------------------------- motivos de encerramento
export function listReasons(actor, { todos = false } = {}) {
  daEmpresa(actor);
  return {
    obrigatorio: companySetting(ATD_COMPANY, 'atd.motivo_obrigatorio') === '1',
    list: db.prepare(`SELECT id, name, active, position FROM atd_close_reasons WHERE company_id = ? ${todos ? '' : 'AND active = 1'} ORDER BY position, name`).all(ATD_COMPANY)
      .map((r) => ({ ...r, active: !!r.active })),
  };
}
export function createReason(actor, b = {}) {
  gestor(actor);
  const name = String(b.name || '').trim().slice(0, 80);
  if (!name) throw new AtdError('Escreva o motivo (ex.: "Dúvida resolvida", "Reserva fechada").');
  if (db.prepare('SELECT 1 FROM atd_close_reasons WHERE company_id = ? AND lower(name) = lower(?) AND active = 1').get(ATD_COMPANY, name)) throw new AtdError('Esse motivo já existe.');
  const pos = (db.prepare('SELECT MAX(position) FROM atd_close_reasons WHERE company_id = ?').pluck().get(ATD_COMPANY) || 0) + 1;
  const id = Number(db.prepare('INSERT INTO atd_close_reasons (company_id, name, active, position, created_by, created_at) VALUES (?, ?, 1, ?, ?, ?)')
    .run(ATD_COMPANY, name, pos, actor.user.id, now()).lastInsertRowid);
  audit(ATD_COMPANY, { type: 'user', id: actor.user.id }, 'atendimento.motivo_criar', 'atd_close_reason', id, { name });
  return { id, name, active: true, position: pos };
}
export function updateReason(actor, id, b = {}) {
  gestor(actor);
  const r = db.prepare('SELECT * FROM atd_close_reasons WHERE id = ? AND company_id = ?').get(Number(id), ATD_COMPANY);
  if (!r) throw new AtdError('Motivo não encontrado.', 404, 'NAO_ENCONTRADO');
  const name = b.name !== undefined ? String(b.name).trim().slice(0, 80) : r.name;
  if (!name) throw new AtdError('O motivo não pode ficar vazio.');
  const active = b.active !== undefined ? (b.active ? 1 : 0) : r.active; // desativar, nunca apagar (o histórico continua)
  db.prepare('UPDATE atd_close_reasons SET name = ?, active = ? WHERE id = ?').run(name, active, r.id);
  audit(ATD_COMPANY, { type: 'user', id: actor.user.id }, 'atendimento.motivo_alterar', 'atd_close_reason', r.id, { name, active: !!active });
  return { id: r.id, name, active: !!active };
}
export function setReasonRequired(actor, on) {
  gestor(actor);
  if (on && !db.prepare('SELECT 1 FROM atd_close_reasons WHERE company_id = ? AND active = 1').get(ATD_COMPANY)) {
    throw new AtdError('Cadastre pelo menos um motivo antes de torná-lo obrigatório.');
  }
  setCompanySetting(ATD_COMPANY, 'atd.motivo_obrigatorio', on ? '1' : '0');
  audit(ATD_COMPANY, { type: 'user', id: actor.user.id }, 'atendimento.motivo_obrigatorio', 'company_setting', 'atd.motivo_obrigatorio', { on: !!on });
  return { obrigatorio: !!on };
}

/**
 * Chamado pela rota de Finalizar ANTES de fechar. Devolve { id, note } (ou null) e recusa (400) quando o motivo é
 * obrigatório e não veio. Com a opção desligada e sem motivo, devolve null e nada muda no fluxo de sempre.
 */
export function checkCloseReason(body = {}) {
  const id = body?.reason_id != null && body.reason_id !== '' ? Number(body.reason_id) : null;
  const note = String(body?.reason_note || '').trim().slice(0, 300) || null;
  if (id != null) {
    const r = db.prepare('SELECT id, name FROM atd_close_reasons WHERE id = ? AND company_id = ? AND active = 1').get(id, ATD_COMPANY);
    if (!r) throw Object.assign(new Error('Motivo de encerramento inválido.'), { status: 400 });
    return { id: r.id, name: r.name, note };
  }
  if (companySetting(ATD_COMPANY, 'atd.motivo_obrigatorio') === '1') {
    throw Object.assign(new Error('Escolha o motivo do encerramento para finalizar.'), { status: 400, code: 'MOTIVO_OBRIGATORIO' });
  }
  return null;
}
/** Grava o motivo no atendimento (depois de fechado, antes do aviso "ticket-closed"). Nunca lança. */
export function saveCloseReason(ticketId, motivo) {
  try {
    if (!motivo || !ticketId) return;
    info(ticketId);
    db.prepare('UPDATE atd_ticket_info SET close_reason_id = ?, close_reason_note = ? WHERE ticket_id = ?').run(motivo.id, motivo.note, ticketId);
  } catch (err) { console.error('Atendimento (motivo):', err.message); }
}

// ---------------------------------------------------------------- respostas rápidas por equipe
export function setQuickReplyDept(actor, id, departmentId) {
  gestor(actor);
  const q = db.prepare('SELECT * FROM quick_replies WHERE id = ?').get(Number(id));
  if (!q) throw new AtdError('Resposta rápida não encontrada.', 404, 'NAO_ENCONTRADO');
  const dep = departmentId == null || departmentId === '' ? null : Number(departmentId);
  if (dep != null && !setorPertence(ATD_COMPANY, dep)) throw new AtdError('Setor não encontrado.'); // 210: setor próprio de outra empresa não entra
  db.prepare('UPDATE quick_replies SET department_id = ? WHERE id = ?').run(dep, q.id);
  audit(ATD_COMPANY, { type: 'user', id: actor.user.id }, 'atendimento.resposta_setor', 'quick_reply', q.id, { shortcut: q.shortcut, department_id: dep });
  return { id: q.id, department_id: dep };
}
/** Respostas que o atendente vê: as de todos + as dos setores dele (quem não tem setor ou é gestor vê todas). */
export function quickRepliesFor(actor) {
  daEmpresa(actor);
  const all = db.prepare('SELECT * FROM quick_replies ORDER BY shortcut').all();
  if (can(actor, 'atendimento.gerir')) return all;
  const mine = db.prepare('SELECT department_id FROM user_departments WHERE user_id = ?').all(actor.user.id).map((r) => r.department_id);
  if (!mine.length) return all;
  return all.filter((q) => q.department_id == null || mine.includes(q.department_id));
}
export const VARIAVEIS = {
  '{nome}': 'nome do cliente', '{primeiro_nome}': 'primeiro nome do cliente', '{atendente}': 'seu nome',
  '{setor}': 'setor da conversa', '{telefone}': 'telefone do cliente', '{saudacao}': 'bom dia / boa tarde / boa noite (horário de Cuiabá)',
};
/** Preenche as variáveis (a mesma conta é feita no painel, em public/atendimento-avancado.js). */
export function preencherVariaveis(text, { nome, atendente, setor, telefone, hora } = {}) {
  const h = Number.isFinite(hora) ? hora : Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Cuiaba', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
  const saud = h < 12 ? 'bom dia' : h < 18 ? 'boa tarde' : 'boa noite';
  const n = String(nome || '').replace(/^👥\s*/, '').trim();
  return String(text || '')
    .replaceAll('{nome}', n).replaceAll('{primeiro_nome}', n.split(/\s+/)[0] || '')
    .replaceAll('{atendente}', atendente || '').replaceAll('{setor}', setor || '')
    .replaceAll('{telefone}', telefone ? `+${telefone}` : '').replaceAll('{saudacao}', saud);
}

// ---------------------------------------------------------------- relatório
/** Relatório por atendente, canal, setor e motivo, com SLA. from/to em segundos. */
export function relatorio(actor, { from, to } = {}) {
  gestor(actor);
  const t = now();
  const p = { from: Number(from) || t - 30 * 86400, to: Number(to) || t };
  const base = `FROM tickets t JOIN chats c ON c.id = t.chat_id LEFT JOIN atd_ticket_info i ON i.ticket_id = t.id
    LEFT JOIN atd_queue_rules q ON q.company_id = ${ATD_COMPANY} AND q.department_id = COALESCE(t.department_id, c.department_id)
    WHERE t.opened_at BETWEEN @from AND @to AND c.id NOT LIKE '%@g.us'`;
  const cols = `COUNT(*) AS abertos, SUM(t.closed_at IS NOT NULL) AS finalizados,
    AVG(CASE WHEN t.first_response_at IS NOT NULL THEN t.first_response_at - COALESCE(i.queued_at, t.opened_at) END) AS primeira_resposta_s,
    AVG(CASE WHEN t.closed_at IS NOT NULL THEN t.closed_at - t.opened_at END) AS duracao_s,
    AVG(t.rating) AS nota, COUNT(t.rating) AS avaliacoes,
    SUM(q.sla_first_min > 0 AND t.first_response_at IS NOT NULL AND t.first_response_at - COALESCE(i.queued_at, t.opened_at) <= q.sla_first_min * 60) AS sla1_ok,
    SUM(q.sla_first_min > 0 AND (EXISTS (SELECT 1 FROM atd_sla_events e WHERE e.ticket_id = t.id AND e.kind = 'primeira_resposta')
      OR (t.first_response_at IS NOT NULL AND t.first_response_at - COALESCE(i.queued_at, t.opened_at) > q.sla_first_min * 60))) AS sla1_fora,
    SUM(q.sla_resolve_min > 0 AND t.closed_at IS NOT NULL AND t.closed_at - COALESCE(i.queued_at, t.opened_at) <= q.sla_resolve_min * 60) AS sla2_ok,
    SUM(q.sla_resolve_min > 0 AND (EXISTS (SELECT 1 FROM atd_sla_events e WHERE e.ticket_id = t.id AND e.kind = 'resolucao')
      OR (t.closed_at IS NOT NULL AND t.closed_at - COALESCE(i.queued_at, t.opened_at) > q.sla_resolve_min * 60))) AS sla2_fora`;
  const canalExpr = `CASE WHEN c.id LIKE '%@web' THEN 'site' ELSE 'whatsapp' END`;
  const fix = (r) => {
    const pct = (ok, fora) => (ok + fora ? Math.round((ok / (ok + fora)) * 1000) / 10 : null);
    return {
      ...r,
      primeira_resposta_s: r.primeira_resposta_s == null ? null : Math.round(r.primeira_resposta_s),
      duracao_s: r.duracao_s == null ? null : Math.round(r.duracao_s),
      nota: r.nota == null ? null : Math.round(r.nota * 10) / 10,
      sla1_pct: pct(r.sla1_ok || 0, r.sla1_fora || 0), sla2_pct: pct(r.sla2_ok || 0, r.sla2_fora || 0),
    };
  };
  const totais = fix(db.prepare(`SELECT ${cols} ${base}`).get(p));
  const porCanal = db.prepare(`SELECT ${canalExpr} AS canal, ${cols} ${base} GROUP BY 1 ORDER BY abertos DESC`).all(p).map((r) => ({ ...fix(r), nome: CANAIS[r.canal] }));
  const porSetor = db.prepare(`SELECT COALESCE(t.department_id, c.department_id) AS department_id, COALESCE(d.name, 'Sem setor') AS nome, ${cols}
    ${base.replace('WHERE', 'LEFT JOIN departments d ON d.id = COALESCE(t.department_id, c.department_id) WHERE')} GROUP BY 1 ORDER BY abertos DESC`).all(p).map(fix);
  const porAtendente = db.prepare(`SELECT COALESCE(t.assigned_to, c.assigned_to) AS user_id, COALESCE(u.name, 'Sem atendente') AS nome, ${cols},
      SUM(i.auto_mode IS NOT NULL) AS distribuidos
    ${base.replace('WHERE', 'LEFT JOIN users u ON u.id = COALESCE(t.assigned_to, c.assigned_to) WHERE')} GROUP BY 1 ORDER BY finalizados DESC`).all(p).map(fix);
  const porMotivo = db.prepare(`SELECT COALESCE(r.name, 'Sem motivo') AS nome, COUNT(*) AS finalizados
    FROM tickets t JOIN chats c ON c.id = t.chat_id LEFT JOIN atd_ticket_info i ON i.ticket_id = t.id LEFT JOIN atd_close_reasons r ON r.id = i.close_reason_id
    WHERE t.closed_at BETWEEN @from AND @to AND c.id NOT LIKE '%@g.us' GROUP BY 1 ORDER BY finalizados DESC`).all(p);
  const violacoes = db.prepare(`SELECT e.ticket_id, e.kind, e.limit_min, e.at, d.name AS setor, u.name AS atendente, c.name AS cliente
    FROM atd_sla_events e LEFT JOIN departments d ON d.id = e.department_id LEFT JOIN users u ON u.id = e.assigned_to
    LEFT JOIN chats c ON c.id = e.chat_id WHERE e.company_id = ? AND e.at BETWEEN ? AND ? ORDER BY e.at DESC LIMIT 200`).all(ATD_COMPANY, p.from, p.to);
  return { from: p.from, to: p.to, totais, porCanal, porSetor, porAtendente, porMotivo, violacoes };
}

/** CSV (separador ;, BOM para o Excel) com as seções do relatório. */
export function relatorioCsv(actor, q) {
  const r = relatorio(actor, q);
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const min = (s) => (s == null ? '' : String(Math.round(s / 60)));
  const pct = (v) => (v == null ? '' : String(v).replace('.', ','));
  const head = ['Grupo', 'Nome', 'Abertos', 'Finalizados', '1ª resposta média (min)', 'Duração média (min)', 'Nota média', 'Avaliações', 'SLA 1ª resposta (%)', 'SLA resolução (%)'];
  const linha = (g, x) => [g, x.nome, x.abertos, x.finalizados, min(x.primeira_resposta_s), min(x.duracao_s), x.nota == null ? '' : String(x.nota).replace('.', ','), x.avaliacoes, pct(x.sla1_pct), pct(x.sla2_pct)];
  const rows = [head, linha('Total', { ...r.totais, nome: 'Todos' })];
  for (const x of r.porCanal) rows.push(linha('Canal', x));
  for (const x of r.porSetor) rows.push(linha('Setor', x));
  for (const x of r.porAtendente) rows.push(linha('Atendente', x));
  for (const x of r.porMotivo) rows.push(['Motivo', x.nome, '', x.finalizados]);
  return `\ufeff${rows.map((l) => l.map(cell).join(';')).join('\r\n')}`;
}

// ---------------------------------------------------------------- eventos do atendimento (sem mudar o fluxo)
function ticketEvent(ticketId) {
  return db.prepare(`SELECT t.*, c.name, c.phone, c.department_id AS chat_dept, i.queued_at, r.name AS motivo
    FROM tickets t JOIN chats c ON c.id = t.chat_id LEFT JOIN atd_ticket_info i ON i.ticket_id = t.id
    LEFT JOIN atd_close_reasons r ON r.id = i.close_reason_id WHERE t.id = ?`).get(ticketId);
}
const contato = (x) => ({ nome: x?.name || null, telefone: x?.phone || null });
const seguro = (nome, fn) => (...a) => { try { fn(...a); } catch (err) { console.error(`Atendimento (${nome}):`, err.message); } };

bus.on('incoming', seguro('aberto', ({ chat, opened }) => {
  if (!opened || canal(chat.id) === 'grupo') return;
  const t = openTicket(chat.id);
  emitEvent(ATD_COMPANY, 'atendimento.aberto', { atendimento_id: t?.id ?? null, canal: canal(chat.id), aberto_em: iso(t?.opened_at) }, { contato: contato(chat) });
}));
bus.on('queued', seguro('na_fila', ({ chat }) => {
  if (!chat || canal(chat.id) === 'grupo') return;
  const t = openTicket(chat.id);
  if (t) {
    info(t.id);
    db.prepare('UPDATE atd_ticket_info SET queued_at = COALESCE(queued_at, ?) WHERE ticket_id = ?').run(now(), t.id);
  }
  emitEvent(ATD_COMPANY, 'atendimento.na_fila', { atendimento_id: t?.id ?? null, canal: canal(chat.id), setor_id: chat.department_id ?? null, setor: deptName(chat.department_id) }, { contato: contato(chat) });
  // Distribuição: um pouco depois, para o robô terminar as mensagens dele (e só se a fila tiver a opção ligada)
  const rule = ruleOf(chat.department_id);
  if (rule && rule.dist_mode !== 'desligado') {
    if (process.env.NODE_TEST_CONTEXT) distribuir(chat.id);
    else setTimeout(() => distribuir(chat.id), 1500).unref?.();
  }
}));
bus.on('ticket-closed', seguro('finalizado', ({ ticketId }) => {
  const x = ticketEvent(ticketId);
  if (!x || canal(x.chat_id) === 'grupo') return;
  const inicio = x.queued_at || x.opened_at;
  emitEvent(ATD_COMPANY, 'atendimento.finalizado', {
    atendimento_id: x.id, canal: canal(x.chat_id), setor: deptName(x.department_id ?? x.chat_dept), atendente: userName(x.assigned_to),
    aberto_em: iso(x.opened_at), finalizado_em: iso(x.closed_at),
    primeira_resposta_s: x.first_response_at ? x.first_response_at - inicio : null, duracao_s: x.closed_at ? x.closed_at - x.opened_at : null,
    motivo: x.motivo || null,
  }, { contato: contato(x) });
}));
bus.on('rated', seguro('avaliado', ({ ticketId, rating }) => {
  const x = ticketEvent(ticketId);
  if (!x) return;
  emitEvent(ATD_COMPANY, 'atendimento.avaliado', { atendimento_id: x.id, canal: canal(x.chat_id), nota: rating, atendente: userName(x.assigned_to) }, { contato: contato(x) });
}));

let timer = null;
/** Chamado pelo servidor: confere SLA e distribui pendentes a cada minuto. */
export function startAtendimento() {
  if (timer) return;
  timer = setInterval(() => {
    try { checkSla(); } catch (err) { console.error('Atendimento (SLA):', err.message); }
    try { distribuirPendentes(); } catch (err) { console.error('Atendimento (distribuição):', err.message); }
  }, 60 * 1000);
  timer.unref();
}

// ---------------------------------------------------------------- rotas (/api/atendimento)
export function atendimentoRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Atendimento:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const day = (s, end) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? Math.floor(new Date(`${s}T${end ? '23:59:59' : '00:00:00'}-04:00`).getTime() / 1000) : null);
  const periodo = (q) => ({ from: day(q.from, false), to: day(q.to, true) });
  r.get('/meta', auth, wrap((req) => { daEmpresa(actor(req)); return { modos: MODOS, canais: CANAIS, variaveis: VARIAVEIS, pode_gerir: can(actor(req), 'atendimento.gerir') }; }));
  r.get('/filas', auth, wrap((req) => ({ list: listRules(actor(req)) })));
  r.put('/filas/:dep', auth, wrap((req) => saveRule(actor(req), req.params.dep, req.body || {})));
  r.get('/motivos', auth, wrap((req) => listReasons(actor(req), { todos: req.query.todos === '1' && can(actor(req), 'atendimento.gerir') })));
  r.post('/motivos', auth, wrap((req) => createReason(actor(req), req.body || {})));
  r.put('/motivos/:id', auth, wrap((req) => updateReason(actor(req), req.params.id, req.body || {})));
  r.put('/motivo-obrigatorio', auth, wrap((req) => setReasonRequired(actor(req), !!req.body?.obrigatorio)));
  r.get('/respostas', auth, wrap((req) => ({ list: quickRepliesFor(actor(req)) })));
  r.put('/respostas/:id/setor', auth, wrap((req) => setQuickReplyDept(actor(req), req.params.id, req.body?.department_id)));
  r.get('/relatorio', auth, wrap((req) => relatorio(actor(req), periodo(req.query))));
  r.get('/relatorio.csv', auth, (req, res) => {
    try {
      const csv = relatorioCsv(actor(req), periodo(req.query));
      res.attachment(`relatorio-atendimento-${new Date().toISOString().slice(0, 10)}.csv`);
      res.type('text/csv; charset=utf-8').send(csv);
    } catch (err) { res.status(err.status || 400).json({ error: err.message, code: err.code || null }); }
  });
  return r;
}
