// ---------------------------------------------------------------------------
// Assistência 24h: fluxo de atendimento de pane, acidente, chaveiro, pneu e bateria (Frota › 🆘 Assistência 24h).
//  - CHAMADO (ASS-00001) aberto a partir da solicitação do site "Assistência 24h / guincho" (portal_requests,
//    tipo assistencia), do pedido que o robô do WhatsApp coletou (maintenance_requests) ou pela equipe (telefone,
//    balcão, conversa). Nada é aberto sozinho: a aba mostra as solicitações ainda sem chamado e uma pessoa clica.
//  - Carro: pela placa ou pelo CONTRATO ATIVO do cliente (saída em aberto na Frota, fleet_uses, com contrato/reserva
//    da 070). Local (endereço e link do mapa), tipo, se o carro anda, descrição.
//  - PRAZO-ALVO (SLA) da 1ª resposta: configurável por empresa (company_settings.assistencia_sla_min); o padrão é o
//    prazo já usado nas solicitações do site (2 h). Conta a partir do pedido do cliente. 1ª resposta = alguém assume o
//    plantão, muda a situação ou despacha um prestador. Indicador: no prazo, vencendo, estourado, cumprido, fora do prazo.
//  - FLUXO: aberto → em atendimento → prestador a caminho → resolvido no local / carro rebocado / carro substituído →
//    encerrado; cancelado (com motivo) enquanto não encerrado. Nada é apagado.
//  - PLANTONISTA responsável (usuário com assistencia.atender). DESPACHO de prestador: fornecedor cadastrado (suppliers,
//    de preferência das categorias Guincho e reboque / Pneus e alinhamento / Oficina) ou nome + telefone; horários
//    acionado, chegada e conclusão; previsão (min) e custo INFORMADO (só registro: nada vai para o Financeiro).
//  - CARRO RESERVA: cria a tarefa de ENTREGA na Logística existente (src/frota/logistica.js, exige logistica.gerenciar).
//  - ENCAMINHAR: abre a OS de manutenção (src/frota/ordens.js, manutencao.editar) e/ou o sinistro
//    (src/frota/sinistros.js, sinistros.editar) já ligados ao chamado — os fluxos e as aprovações continuam os de lá.
//  - AVISOS À EQUIPE pelo mecanismo existente (notificação no navegador/celular, src/push.js ligado pelo servidor):
//    chamado novo, plantão atribuído e prazo estourado. O CLIENTE nunca recebe mensagem sozinho: a equipe escolhe um
//    modelo de texto, revisa e envia (copiar / abrir o WhatsApp, ou responder pela solicitação do site).
//  - O Lion não abre nem despacha (não há ferramenta de chamado no Lion); só pessoas (HUMAN_ONLY).
//  - Escopo por unidade (M07): o funcionário restrito só vê os chamados dos carros das suas unidades.
//  - LGPD: ao anonimizar o cliente, o chamado perde nome, telefone, local e textos livres.
// Migração 073 (só adiciona): tabelas ass_* e, do Patrimônio, as contas da baixa nas categorias e pat_disposal_postings.
// Documentação: docs/MANUTENCAO.md (seção "Assistência 24h")
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from '../db.js';
import { comTeto, levarTeto, comLista, tetoDe, filtrarComTeto } from '../core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { migration, hasColumn } from '../core/migrate.js';
import { audit, companyOf, companySetting, setCompanySetting } from '../core/tenancy.js';
import { ValidationError } from '../core/validate.js';
import { PermissionError, requirePerm, can } from '../core/permissions.js';
import { anonymizeHooks } from '../crm/hooks.js';
import { veCliente, recusarOutraCarteira } from '../crm/carteira-197.js'; // 199 (P-197c): restrição por carteira no vínculo de cliente por código
import * as frota from './store.js';                                     // veículos e saídas (030)
import { TYPES as PORTAL_TYPES, staffMessage } from '../portal/store.js'; // solicitações do site (022)
import { createOrder, osNumber } from './ordens.js';                     // OS (047)
import { createClaim } from './sinistros.js';                            // sinistros (048)
import { createLogTask } from './logistica.js';                          // entregas e retiradas (054)
import { scopeOf, scopeGuard, keepInScope, vehicleInScope, unitScope, outOfScope, vehicleScopeSql } from '../core/escopo.js';
import { comNomeDaEmpresa } from '../core/dados-empresa-214.js'; // 214 (P-211c)
import '../manutencao.js';                                               // maintenance_requests (015)
import '../patrimonio.js';                                               // pat_categories (064), para a parte do Patrimônio da 073

migration('073_assistencia_baixa_patrimonio', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS ass_calls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    number INTEGER NOT NULL,                    -- ASS-00001 (sequência por empresa)
    source TEXT NOT NULL DEFAULT 'equipe',      -- site | whatsapp | equipe
    portal_request_id INTEGER,                  -- solicitação do site (portal_requests)
    maintenance_request_id INTEGER,             -- pedido coletado pelo robô do WhatsApp (maintenance_requests)
    chat_id TEXT,                               -- conversa de origem (se houver)
    kind TEXT NOT NULL,                         -- pane | acidente | chaveiro | pneu | bateria | outro
    status TEXT NOT NULL DEFAULT 'aberto',      -- aberto | em_atendimento | prestador_a_caminho | resolvido_local | rebocado | substituido | encerrado | cancelado
    vehicle_id INTEGER, plate TEXT,
    use_id INTEGER, contract_id INTEGER, contract_number TEXT,
    customer_id INTEGER, customer_name TEXT, customer_phone TEXT,
    location TEXT, map_url TEXT,
    can_drive INTEGER,                          -- 1 anda | 0 não anda | NULL não informado
    description TEXT,
    opened_at INTEGER NOT NULL,                 -- quando o cliente pediu (início do prazo)
    sla_minutes INTEGER NOT NULL, due_at INTEGER NOT NULL,
    first_response_at INTEGER, first_response_by INTEGER,
    sla_alerted_at INTEGER,                     -- aviso de prazo estourado já enviado
    assigned_user_id INTEGER,                   -- plantonista responsável
    outcome TEXT, resolved_at INTEGER,          -- resolvido_local | rebocado | substituido
    replacement_vehicle_id INTEGER, logistics_id INTEGER,   -- carro reserva e a entrega na Logística
    work_order_id INTEGER, claim_id INTEGER,    -- OS (047) e sinistro (048) encaminhados
    closed_at INTEGER, closed_by INTEGER, close_note TEXT,
    canceled_at INTEGER, canceled_by INTEGER, cancel_reason TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, number)
  );
  CREATE INDEX IF NOT EXISTS idx_ass_calls ON ass_calls(company_id, status);
  CREATE INDEX IF NOT EXISTS idx_ass_calls_portal ON ass_calls(portal_request_id);
  CREATE INDEX IF NOT EXISTS idx_ass_calls_mr ON ass_calls(maintenance_request_id);
  CREATE INDEX IF NOT EXISTS idx_ass_calls_customer ON ass_calls(customer_id);
  CREATE TABLE IF NOT EXISTS ass_dispatches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    call_id INTEGER NOT NULL REFERENCES ass_calls(id),
    service TEXT NOT NULL,                      -- guincho | chaveiro | borracharia | mecanico | outro
    supplier_id INTEGER,                        -- fornecedor do cadastro (suppliers)
    provider_name TEXT NOT NULL, provider_phone TEXT,
    status TEXT NOT NULL DEFAULT 'acionado',    -- acionado | chegou | concluido | cancelado
    called_at INTEGER NOT NULL, eta_minutes INTEGER,
    arrived_at INTEGER, finished_at INTEGER,
    cost_cents INTEGER,                         -- custo informado (só registro)
    note TEXT, cancel_reason TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ass_disp ON ass_dispatches(call_id);
  CREATE TABLE IF NOT EXISTS ass_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    call_id INTEGER NOT NULL REFERENCES ass_calls(id),
    kind TEXT NOT NULL,                         -- aberto | situacao | plantao | despacho | prestador | reserva | os | sinistro | mensagem | nota | prazo
    user_id INTEGER, body TEXT NOT NULL, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ass_events ON ass_events(call_id, at);
  -- Patrimônio: lançamento contábil da baixa/venda (um por bem; descartado/estornado libera de novo)
  CREATE TABLE IF NOT EXISTS pat_disposal_postings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    asset_id INTEGER NOT NULL,
    acc_entry_id INTEGER NOT NULL,              -- rascunho/lançamento na Contabilidade (acc_entries)
    amount_cents INTEGER NOT NULL,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_pat_disp ON pat_disposal_postings(company_id, asset_id);`);
  if (d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pat_categories'").get()) {
    for (const c of ['asset_account_id', 'gain_account_id', 'loss_account_id']) if (!hasColumn('pat_categories', c)) d.exec(`ALTER TABLE pat_categories ADD COLUMN ${c} INTEGER`);
  }
});

// ========================================================================== CONSTANTES
export const KINDS = { pane: 'Pane (não liga, superaquecimento, luz de alerta)', acidente: 'Acidente', chaveiro: 'Chaveiro (chave trancada ou perdida)', pneu: 'Pneu furado', bateria: 'Bateria', outro: 'Outro' };
export const STATUS = {
  aberto: 'Aberto (aguardando 1ª resposta)', em_atendimento: 'Em atendimento', prestador_a_caminho: 'Prestador a caminho',
  resolvido_local: 'Resolvido no local', rebocado: 'Carro rebocado', substituido: 'Carro substituído', encerrado: 'Encerrado', cancelado: 'Cancelado',
};
export const OUTCOMES = ['resolvido_local', 'rebocado', 'substituido'];
export const ACTIVE = ['aberto', 'em_atendimento', 'prestador_a_caminho'];
export const OPEN = [...ACTIVE, ...OUTCOMES];
/** Mudanças de situação permitidas (cancelar e encerrar têm rota própria). */
export const FLOW = {
  aberto: ['em_atendimento', 'prestador_a_caminho'],
  em_atendimento: ['prestador_a_caminho', ...OUTCOMES],
  prestador_a_caminho: ['em_atendimento', ...OUTCOMES],
  resolvido_local: ['em_atendimento', 'rebocado', 'substituido'],
  rebocado: ['substituido'],
  substituido: [],
};
export const SERVICES = { guincho: 'Guincho / reboque', chaveiro: 'Chaveiro', borracharia: 'Borracharia / pneu', mecanico: 'Mecânico / socorro elétrico', outro: 'Outro' };
/** Categorias do cadastro de fornecedores (src/portal/store.js) que combinam com cada serviço (vêm primeiro na lista). */
export const SERVICE_CATEGORIES = { guincho: ['Guincho e reboque'], chaveiro: [], borracharia: ['Pneus e alinhamento'], mecanico: ['Oficina mecânica', 'Elétrica e ar-condicionado'], outro: [] };
export const DISPATCH_STATUS = { acionado: 'Acionado (a caminho)', chegou: 'Chegou ao local', concluido: 'Serviço concluído', cancelado: 'Cancelado' };
export const SOURCES = { site: 'Site (solicitação)', whatsapp: 'WhatsApp', equipe: 'Equipe (telefone, balcão…)' };
export const SLA_LABELS = { no_prazo: 'No prazo', vencendo: 'Vence em breve', estourado: 'Prazo estourado', cumprido: 'Respondido no prazo', fora_do_prazo: 'Respondido fora do prazo', sem_prazo: '—' };
/** Problema do formulário do site / do robô → tipo do chamado. */
const PROBLEM_KIND = {
  'não liga': 'pane', 'superaquecimento': 'pane', 'luz de alerta no painel': 'pane', 'motor ou não liga': 'pane', 'pneu furado': 'pneu', 'pneu ou roda': 'pneu',
  'bateria': 'bateria', 'chave trancada ou perdida': 'chaveiro', 'acidente': 'acidente', 'outro': 'outro',
};
/** Modelos de mensagem ao cliente: a equipe revisa e envia (nunca sai sozinho). */
export const TEMPLATES = {
  recebido: { label: 'Recebemos o pedido', text: 'Olá, {nome}! Aqui é da SAL Aluguel de Carros. Recebemos o seu pedido de assistência ({protocolo}) para o veículo {placa}. {plantonista_txt}Em caso de risco à vida, ligue 190 ou 193.' },
  prestador: { label: 'Prestador a caminho', text: 'Olá, {nome}! O prestador {prestador} ({servico}) foi acionado para {local}. Previsão de chegada: {previsao}. Telefone do prestador: {telefone_prestador}. Protocolo {protocolo}.' },
  reserva: { label: 'Carro reserva', text: 'Olá, {nome}! Vamos levar um carro reserva ({placa_reserva}) até você em {local_reserva}, {quando_reserva}. Protocolo {protocolo}.' },
  resolvido: { label: 'Atendimento concluído', text: 'Olá, {nome}! O atendimento {protocolo} foi concluído. Se precisar de algo, a SAL atende 24 horas. Obrigado!' },
};

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const longTxt = (v, max = 3000) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const digits = (v) => String(v ?? '').replace(/\D/g, '');
export const callCode = (n) => `ASS-${String(n).padStart(5, '0')}`;
const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const who = (u) => ({ type: 'user', id: u.id });
const userName = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(id) || null : null);
/** Horário de Cuiabá (UTC−4) "dd/mm hh:mm". */
export const brTime = (ts) => { if (!ts) return '—'; const d = new Date((ts - 4 * 3600) * 1000).toISOString(); return `${d.slice(8, 10)}/${d.slice(5, 7)} ${d.slice(11, 16)}`; };
const localDate = (ts) => new Date((ts - 4 * 3600) * 1000).toISOString().slice(0, 10);
const localHour = (ts) => new Date((ts - 4 * 3600) * 1000).toISOString().slice(11, 16);
const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
function cents(v, label) {
  if (v === '' || v == null) return null;
  if (Number.isInteger(v)) return v;
  const s = String(v).replace(/[R$\s]/g, '');
  const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
  if (!Number.isFinite(n) || n < 0 || n > 10_000_000) throw fail('VALOR_INVALIDO', `${label}: valor inválido`);
  return Math.round(n * 100);
}
/** Link do mapa: só http(s). Também aceita o link colado no meio do endereço. */
function mapUrl(v) {
  const m = /(https?:\/\/[^\s<>"']+)/i.exec(String(v ?? ''));
  if (!m) return null;
  try { const u = new URL(m[1]); return ['http:', 'https:'].includes(u.protocol) ? u.href.slice(0, 500) : null; } catch { return null; }
}
/** "AAAA-MM-DDTHH:MM" (horário de Cuiabá) → segundos; vazio = agora. */
function whenOf(v, label) {
  if (v === '' || v == null) return now();
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})$/.exec(String(v).trim());
  if (!m) throw fail('HORA_INVALIDA', `${label}: data e hora inválidas`);
  const ts = Math.floor(Date.parse(`${m[1]}T${m[2]}:${m[3]}:00-04:00`) / 1000);
  if (!Number.isFinite(ts)) throw fail('HORA_INVALIDA', `${label}: data e hora inválidas`);
  if (ts > now() + 300) throw fail('HORA_INVALIDA', `${label}: está no futuro`);
  return ts;
}

// ========================================================================== QUEM PODE
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe atendem a Assistência 24h. O Lion não abre chamado nem decide despacho.');
  return actor.user;
}
const isViewer = (actor) => actor?.type === 'user' && (can(actor, 'assistencia.ver') || can(actor, 'assistencia.atender'));
function viewer(actor) { const u = human(actor); if (!isViewer(actor)) throw new PermissionError('Sem permissão: ver a Assistência 24h (precisa de "Assistência 24h: ver")'); return u; }
function agent(actor) { const u = human(actor); requirePerm(actor, 'assistencia.atender', 'Sem permissão: atender a Assistência 24h (precisa de "Assistência 24h: atender")'); return u; }
const isAdmin = (u) => u?.role === 'admin' || u?.is_superadmin;

// ========================================================================== CONFIGURAÇÃO (prazo-alvo)
/** Prazo padrão: o mesmo das solicitações do site "Assistência 24h / guincho" (src/portal/store.js, 2 h). */
export const DEFAULT_SLA_MIN = Math.round((PORTAL_TYPES.assistencia?.sla || 2) * 60);
export const slaMinutes = (cid) => { const n = Number(companySetting(cid, 'assistencia_sla_min', '')); return Number.isInteger(n) && n >= 5 && n <= 1440 ? n : DEFAULT_SLA_MIN; };
export function saveSettings(cid, actor, b = {}) {
  const u = agent(actor);
  if (!isAdmin(u)) throw new PermissionError('Só o administrador muda o prazo-alvo da Assistência 24h');
  const n = Number(b.sla_minutes);
  if (!Number.isInteger(n) || n < 5 || n > 1440) throw fail('PRAZO_INVALIDO', 'Prazo-alvo da 1ª resposta: de 5 a 1440 minutos');
  setCompanySetting(cid, 'assistencia_sla_min', n);
  audit(cid, who(u), 'assistencia.prazo', 'company', cid, { minutos: n });
  return { sla_minutes: n, default_sla_minutes: DEFAULT_SLA_MIN };
}

// ========================================================================== AVISOS À EQUIPE
let notifier = null;
/** server.js liga o aviso (notificação no navegador/celular: push.notifyUsers). */
export function setNotifier(fn) { notifier = fn; }
const notify = (ids, payload) => { if (notifier && ids.length) { try { Promise.resolve(notifier([...new Set(ids)], payload)).catch(() => {}); } catch { /* o aviso nunca atrapalha o chamado */ } } };
/** Quem atende a assistência nesta empresa (e, se restrito às unidades, só quando o carro é das suas unidades). */
export function staffFor(cid, vehicleId = null) {
  return db.prepare('SELECT * FROM users WHERE company_id = ? AND active = 1').all(cid)
    .filter((u) => can({ type: 'user', user: u }, 'assistencia.atender'))
    .filter((u) => { const sc = unitScope(u, cid); return !sc || (vehicleId != null && vehicleInScope(cid, sc, vehicleId)); })
    .map((u) => u.id);
}

// ========================================================================== LEITURA
function rowOf(cid, id) {
  const c = db.prepare('SELECT * FROM ass_calls WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!c) throw fail('NAO_ENCONTRADO', 'Chamado não encontrado', 404);
  return c;
}
/** Chamado respeitando o escopo por unidade (restrito: carro das suas unidades; sem carro = não aparece). */
function callFor(cid, actor, id) {
  const c = rowOf(cid, id);
  const sc = scopeOf(actor, cid);
  if (sc && !vehicleInScope(cid, sc, c.vehicle_id)) throw fail('NAO_ENCONTRADO', 'Chamado não encontrado (ou fora das suas unidades)', 404);
  return c;
}
function log(callId, kind, userId, body) {
  db.prepare('INSERT INTO ass_events (call_id, kind, user_id, body, at) VALUES (?, ?, ?, ?, ?)').run(callId, kind, userId || null, String(body).slice(0, 1000), now());
}
/** Indicador do prazo da 1ª resposta. */
export function slaOf(c, t = now()) {
  if (c.first_response_at) return { state: c.first_response_at <= c.due_at ? 'cumprido' : 'fora_do_prazo', minutes_left: null };
  if (!ACTIVE.includes(c.status)) return { state: 'sem_prazo', minutes_left: null };
  const left = Math.floor((c.due_at - t) / 60);
  if (left < 0) return { state: 'estourado', minutes_left: left };
  const warn = Math.min(30, Math.ceil(c.sla_minutes / 4));
  return { state: left <= warn ? 'vencendo' : 'no_prazo', minutes_left: left };
}
function shape(c, t = now()) {
  const sla = slaOf(c, t);
  const v = c.vehicle_id ? db.prepare('SELECT brand, model, year, status FROM fleet_vehicles WHERE id = ?').get(c.vehicle_id) : null;
  return {
    ...c, code: callCode(c.number), kind_label: KINDS[c.kind] || c.kind, status_label: STATUS[c.status] || c.status, source_label: SOURCES[c.source] || c.source,
    vehicle_label: v ? [v.brand, v.model, v.year].filter(Boolean).join(' ') : null, vehicle_status: v?.status || null,
    assigned_name: userName(c.assigned_user_id), sla: { ...sla, label: SLA_LABELS[sla.state] },
    open: OPEN.includes(c.status), active: ACTIVE.includes(c.status),
  };
}
export function listCalls(cid, actor, { status = 'abertos', q = '', mine = '' } = {}) {
  const u = viewer(actor);
  const where = ['company_id = ?']; const args = [cid];
  if (status === 'abertos' || !status) { where.push(`status IN (${OPEN.map(() => '?').join(',')})`); args.push(...OPEN); }
  else if (status === 'ativos') { where.push(`status IN (${ACTIVE.map(() => '?').join(',')})`); args.push(...ACTIVE); }
  else if (STATUS[status]) { where.push('status = ?'); args.push(status); }
  if (truthy(mine)) { where.push('assigned_user_id = ?'); args.push(u.id); }
  const s = txt(q, 80);
  if (s) {
    const n = Number(digits(s));
    where.push('(plate LIKE ? OR customer_name LIKE ? OR location LIKE ? OR description LIKE ? OR number = ?)');
    args.push(`%${s.toUpperCase().replace(/[^A-Z0-9]/g, '')}%`, `%${s}%`, `%${s}%`, `%${s}%`, Number.isFinite(n) && n ? n : -1);
  }
  const sc = scopeOf(actor, cid); // 221 (P-219a): escopo de unidade na consulta (antes: cortava 500 da empresa e só depois tirava os de outra unidade)
  const rows = comTeto(`SELECT * FROM ass_calls WHERE ${where.join(' AND ')}${vehicleScopeSql(sc, 'vehicle_id')}
    ORDER BY CASE status WHEN 'aberto' THEN 0 WHEN 'em_atendimento' THEN 1 WHEN 'prestador_a_caminho' THEN 2 WHEN 'resolvido_local' THEN 3 WHEN 'rebocado' THEN 3 WHEN 'substituido' THEN 3 ELSE 4 END, due_at, number DESC`, args, 500);
  const t = now();
  return levarTeto(rows, keepInScope(cid, sc, rows).map((c) => shape(c, t)));
}
export function callDetail(cid, actor, id) {
  viewer(actor);
  const c = callFor(cid, actor, id);
  const dispatches = db.prepare('SELECT * FROM ass_dispatches WHERE call_id = ? ORDER BY called_at, id').all(c.id)
    .map((d) => ({ ...d, service_label: SERVICES[d.service] || d.service, status_label: DISPATCH_STATUS[d.status] || d.status,
      eta_at: d.eta_minutes ? d.called_at + d.eta_minutes * 60 : null, minutes_to_arrive: d.arrived_at ? Math.round((d.arrived_at - d.called_at) / 60) : null }));
  const events = db.prepare('SELECT e.*, u.name AS user_name FROM ass_events e LEFT JOIN users u ON u.id = e.user_id WHERE e.call_id = ? ORDER BY e.at, e.id').all(c.id);
  const timeline = [
    { at: c.opened_at, kind: 'pedido', body: `Pedido do cliente (${SOURCES[c.source] || c.source})`, user_name: null },
    ...events,
  ];
  if (!c.first_response_at && ACTIVE.includes(c.status)) timeline.push({ at: c.due_at, kind: 'prazo', body: `Prazo da 1ª resposta (${c.sla_minutes} min)`, user_name: null, future: c.due_at > now() });
  timeline.sort((a, b) => a.at - b.at);
  const wo = c.work_order_id && has('fleet_work_orders') ? db.prepare('SELECT id, number, status FROM fleet_work_orders WHERE id = ? AND company_id = ?').get(c.work_order_id, cid) : null;
  const claim = c.claim_id && has('fleet_claims') ? db.prepare('SELECT id, number, status FROM fleet_claims WHERE id = ? AND company_id = ?').get(c.claim_id, cid) : null;
  const log2 = c.logistics_id && has('fleet_logistics') ? db.prepare('SELECT id, kind, status, date, time, plate, driver_name FROM fleet_logistics WHERE id = ? AND company_id = ?').get(c.logistics_id, cid) : null;
  const rep = c.replacement_vehicle_id ? db.prepare('SELECT id, plate, brand, model FROM fleet_vehicles WHERE id = ?').get(c.replacement_vehicle_id) : null;
  const portal = c.portal_request_id ? db.prepare('SELECT id, protocol, status FROM portal_requests WHERE id = ? AND company_id = ?').get(c.portal_request_id, cid) : null;
  // 203 (P-200g): cadastro do cliente ligado ao chamado — o nome do cadastro só para quem vê esse cliente (carteira)
  const cli = c.customer_id ? db.prepare('SELECT id, name, owner_id FROM customers WHERE id = ? AND company_id = ?').get(c.customer_id, cid) : null;
  const veCli = !!cli && veCliente(cid, actor, cli);
  return {
    ...shape(c), dispatches, timeline,
    customer: veCli ? { id: cli.id, name: cli.name } : null, customer_outra_carteira: !!cli && !veCli,
    dispatch_cost_cents: dispatches.filter((d) => d.status !== 'cancelado').reduce((s, d) => s + (d.cost_cents || 0), 0),
    work_order: wo ? { ...wo, code: osNumber(wo.number) } : null,
    claim: claim ? { ...claim, code: `SIN-${String(claim.number).padStart(5, '0')}` } : null,
    logistics: log2 || null, replacement_vehicle: rep || null, portal_request: portal || null,
    next_status: OPEN.includes(c.status) ? FLOW[c.status] || [] : [],
    can_act: can(actor, 'assistencia.atender'), can_os: can(actor, 'manutencao.editar'), can_claim: can(actor, 'sinistros.editar'), can_log: can(actor, 'logistica.gerenciar'),
    can_reply_portal: !!portal && can(actor, 'solicitacoes.atender'),
  };
}

// ========================================================================== CARRO PELO CONTRATO ATIVO
const openUseSql = `SELECT * FROM fleet_uses WHERE company_id = ? AND returned_at IS NULL AND kind IN ('locacao','substituto','uso_interno')`;
/**
 * Carro e cliente do chamado: pela placa (saída em aberto desse carro) ou, sem placa, pelo contrato/cliente/telefone
 * com saída em aberto na Frota (o carro que está com o cliente agora).
 */
export function resolveVehicle(cid, { vehicle_id = '', plate = '', contract_id = '', customer_id = '', phone = '' } = {}) {
  let v = null; let use = null;
  if (vehicle_id) v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(vehicle_id), cid) || null;
  else if (plate) v = db.prepare('SELECT * FROM fleet_vehicles WHERE plate = ? AND company_id = ?').get(frota.normPlate(plate), cid) || null;
  if ((vehicle_id || plate) && !v) return { vehicle: null, use: null, contract: null, not_found: true };
  const hasContract = hasColumn('fleet_uses', 'contract_id');
  if (v) use = db.prepare(`${openUseSql} AND vehicle_id = ? ORDER BY start_date DESC, id DESC LIMIT 1`).get(cid, v.id) || null;
  else {
    if (contract_id && hasContract) use = db.prepare(`${openUseSql} AND contract_id = ? ORDER BY start_date DESC, id DESC LIMIT 1`).get(cid, Number(contract_id)) || null;
    if (!use && customer_id) use = db.prepare(`${openUseSql} AND customer_id = ? ORDER BY start_date DESC, id DESC LIMIT 1`).get(cid, Number(customer_id)) || null;
    const p = digits(phone);
    if (!use && p.length >= 10) {
      const tail = p.slice(-8);
      use = db.prepare(`${openUseSql} AND phone IS NOT NULL AND replace(replace(replace(phone, ' ', ''), '-', ''), '+', '') LIKE ? ORDER BY start_date DESC, id DESC LIMIT 1`).get(cid, `%${tail}`) || null;
    }
    if (use) v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ?').get(use.vehicle_id) || null;
  }
  const cId = use && hasContract ? use.contract_id : null;
  const contract = cId && has('contracts') ? db.prepare('SELECT id, number, status FROM contracts WHERE id = ? AND company_id = ?').get(cId, cid) || null : null;
  return {
    vehicle: v ? { id: v.id, plate: v.plate, label: [v.brand, v.model, v.year].filter(Boolean).join(' '), status: v.status } : null,
    use: use ? { id: use.id, kind: use.kind, customer_id: use.customer_id, customer_name: use.customer_name, phone: use.phone, start_date: use.start_date, end_date: use.end_date, contract_ref: use.contract_ref } : null,
    contract,
  };
}
export function suggest(cid, actor, q = {}) {
  viewer(actor);
  // 199 (P-197c): procurar o carro PELO CÓDIGO de um cliente de outra carteira responde como cliente sem carro (não revela nada)
  if (q.customer_id && !veCliente(cid, actor, q.customer_id)) q = { ...q, customer_id: '' };
  const r = resolveVehicle(cid, q);
  const sc = scopeOf(actor, cid);
  if (sc && r.vehicle && !vehicleInScope(cid, sc, r.vehicle.id)) return { vehicle: null, use: null, contract: null, not_found: true };
  return { ...r, customer: customerHint(cid, actor, r, q.phone) }; // 203 (P-200g): cadastro do cliente achado pelo carro/contrato ou pelo telefone
}
/**
 * 203 (P-200g): cliente DO CADASTRO que o chamado pode levar — o da saída em aberto do carro (placa ou contrato) ou,
 * sem ela, o único cadastro com aquele telefone. Só sugere quem a pessoa vê (restrição por carteira): cliente de outra
 * carteira não aparece na sugestão. { id, name, por: 'carro' | 'telefone' } ou null.
 */
export function customerHint(cid, actor, r, phone = '') {
  if (actor) viewer(actor); // 227 (P-210d): com autor, confere por dentro — só pessoa que vê a Assistência recebe o nome do cliente. Sem autor: como antes.
  const pick = (id, por) => {
    const c = id ? db.prepare('SELECT id, name, owner_id FROM customers WHERE id = ? AND company_id = ? AND anonymized_at IS NULL').get(Number(id), cid) : null;
    return c && veCliente(cid, actor, c) ? { id: c.id, name: c.name, por } : null;
  };
  if (r?.use?.customer_id) return pick(r.use.customer_id, 'carro');
  const p = digits(phone);
  if (p.length < 10) return null;
  const alvos = [...new Set([p, p.startsWith('55') ? p.slice(2) : `55${p}`])].filter((x) => x.length >= 10);
  const marks = alvos.map(() => '?').join(',');
  const ids = new Set(db.prepare(`SELECT id FROM customers WHERE company_id = ? AND anonymized_at IS NULL AND phone IN (${marks})`).pluck().all(cid, ...alvos));
  if (has('customer_identities')) for (const id of db.prepare(`SELECT customer_id FROM customer_identities WHERE company_id = ? AND channel = 'whatsapp' AND value IN (${marks})`).pluck().all(cid, ...alvos)) ids.add(id);
  return ids.size === 1 ? pick([...ids][0], 'telefone') : null; // mais de um cadastro com o mesmo telefone: a pessoa escolhe na busca
}

// ========================================================================== ABRIR
function cleanCall(cid, b) {
  const out = {};
  out.kind = KINDS[b.kind] ? b.kind : null;
  if (!out.kind) throw fail('TIPO_INVALIDO', 'Escolha o tipo: pane, acidente, chaveiro, pneu, bateria ou outro');
  out.location = longTxt(b.location, 400);
  out.map_url = mapUrl(b.map_url) || mapUrl(b.location);
  if (!out.location && !out.map_url) throw fail('SEM_LOCAL', 'Informe onde o carro está (endereço, rodovia e km ou o link do mapa)');
  out.description = longTxt(b.description, 3000);
  out.can_drive = b.can_drive === '' || b.can_drive == null ? null : (truthy(b.can_drive) || b.can_drive === 'Sim' ? 1 : 0);
  out.customer_name = txt(b.customer_name, 160);
  out.customer_phone = digits(b.customer_phone).slice(0, 15) || null;
  if (b.customer_id) {
    const c = db.prepare('SELECT id, name FROM customers WHERE id = ? AND company_id = ?').get(Number(b.customer_id), cid);
    if (!c) throw fail('CLIENTE_INVALIDO', 'Cliente não encontrado');
    out.customer_id = c.id; if (!out.customer_name) out.customer_name = c.name;
  }
  return out;
}
function insertCall(cid, actor, data, { source, opened_at = now(), portal_request_id = null, maintenance_request_id = null, chat_id = null }) {
  const u = agent(actor);
  const sc = scopeOf(actor, cid);
  // carro: placa/ id informado ou pelo contrato ativo do cliente
  const r = resolveVehicle(cid, { vehicle_id: data.vehicle_id, plate: data.plate, contract_id: data.contract_id, customer_id: data.customer_id, phone: data.customer_phone });
  if ((data.vehicle_id || data.plate) && r.not_found && source === 'equipe') throw fail('VEICULO_NAO_ENCONTRADO', 'Veículo não encontrado na Frota', 404);
  if (sc && !(r.vehicle && vehicleInScope(cid, sc, r.vehicle.id))) throw outOfScope('Escolha um carro das suas unidades');
  const sla = slaMinutes(cid);
  const t = now();
  // 203 (P-200g): o vínculo automático com o cadastro (cliente da saída em aberto do carro) segue a restrição por carteira —
  // cliente de outra carteira: o chamado abre do mesmo jeito (é socorro), só que SEM o vínculo, e o histórico diz por quê.
  let autoCustomer = r.use?.customer_id ?? null; let semVinculo = false;
  if (data.customer_id == null && autoCustomer && !veCliente(cid, actor, autoCustomer)) { autoCustomer = null; semVinculo = true; }
  const row = {
    source, portal_request_id, maintenance_request_id, chat_id: chat_id ? String(chat_id).slice(0, 120) : null,
    kind: data.kind, status: 'aberto', vehicle_id: r.vehicle?.id ?? null, plate: r.vehicle?.plate ?? (data.plate ? frota.normPlate(data.plate) : null),
    use_id: r.use?.id ?? null, contract_id: r.contract?.id ?? null, contract_number: r.contract?.number ?? r.use?.contract_ref ?? null,
    customer_id: data.customer_id ?? autoCustomer ?? null, customer_name: data.customer_name || r.use?.customer_name || null,
    customer_phone: data.customer_phone || digits(r.use?.phone).slice(0, 15) || null,
    location: data.location ?? null, map_url: data.map_url ?? null, can_drive: data.can_drive ?? null, description: data.description ?? null,
    opened_at, sla_minutes: sla, due_at: opened_at + sla * 60,
  };
  const id = db.transaction(() => {
    const number = (db.prepare('SELECT MAX(number) FROM ass_calls WHERE company_id = ?').pluck().get(cid) || 0) + 1;
    const cols = Object.keys(row);
    const nid = Number(db.prepare(`INSERT INTO ass_calls (company_id, number, ${cols.join(', ')}, created_by, created_at, updated_at) VALUES (?, ?, ${cols.map(() => '?').join(', ')}, ?, ?, ?)`)
      .run(cid, number, ...Object.values(row), u.id, t, t).lastInsertRowid);
    log(nid, 'aberto', u.id, `${callCode(number)} aberto por ${u.name || 'atendente'} (${SOURCES[source]}) · ${KINDS[row.kind]}${row.plate ? ` · ${row.plate}` : ''}${row.contract_number ? ` · contrato ${row.contract_number}` : ''} · prazo da 1ª resposta ${brTime(row.due_at)}`);
    if (semVinculo) log(nid, 'nota', u.id, 'Chamado aberto sem vínculo com o cadastro do cliente: o cliente deste carro é de outra carteira (a gerência pode ligar depois).');
    audit(cid, who(u), 'assistencia.aberto', 'ass_call', nid, { origem: source, tipo: row.kind, vehicle_id: row.vehicle_id, solicitacao: portal_request_id, whatsapp: maintenance_request_id, ...(row.customer_id ? { cliente: row.customer_id } : {}), ...(semVinculo ? { sem_vinculo: 'cliente de outra carteira' } : {}) });
    return nid;
  })();
  const c = rowOf(cid, id);
  notify(staffFor(cid, c.vehicle_id).filter((x) => x !== u.id), {
    title: `🆘 Assistência 24h: ${callCode(c.number)}`,
    body: `${KINDS[c.kind].split(' (')[0]}${c.plate ? ` · ${c.plate}` : ''}${c.location ? ` · ${c.location}` : ''} · responder até ${brTime(c.due_at)}`.slice(0, 180), assistId: c.id,
  });
  return callDetail(cid, actor, id);
}
/** Aberto pela equipe (telefone, balcão, conversa do WhatsApp: chat_id). */
export function createCall(cid, actor, b = {}) {
  agent(actor);
  const data = cleanCall(cid, b);
  if (data.customer_id) recusarOutraCarteira(cid, actor, data.customer_id, 'abrir chamado ligado ao cadastro dele'); // 199 (P-197c): vínculo novo por código
  if (b.vehicle_id) data.vehicle_id = b.vehicle_id;
  if (b.plate) data.plate = b.plate;
  if (b.contract_id) data.contract_id = b.contract_id;
  const out = insertCall(cid, actor, data, { source: b.chat_id ? 'whatsapp' : 'equipe', opened_at: whenOf(b.opened_at, 'Hora do pedido'), chat_id: b.chat_id || null });
  if (truthy(b.assign_me)) return assign(cid, actor, out.id, { user_id: actor.user.id });
  return out;
}
const kindOfProblem = (p) => PROBLEM_KIND[String(p || '').toLowerCase()] || 'outro';
/** Solicitações do site (Assistência 24h) e pedidos do robô do WhatsApp que ainda não viraram chamado. */
export function pendingRequests(cid, actor) {
  viewer(actor);
  const sc = scopeOf(actor, cid);
  const okPlate = (plate) => !sc || vehicleInScope(cid, sc, plate ? db.prepare('SELECT id FROM fleet_vehicles WHERE plate = ? AND company_id = ?').pluck().get(frota.normPlate(plate), cid) : null);
  const sla = slaMinutes(cid); const t = now();
  // 222 (P-221a): o filtro de unidade (placa → carro → unidade) roda ANTES do corte de 100/50, e a resposta diz quantos pedidos existem
  const siteBrutas = filtrarComTeto(`SELECT id, protocol, name, phone, plate, summary, data, status, created_at FROM portal_requests
    WHERE company_id = ? AND type = 'assistencia' AND status IN ('nova','em_andamento','aguardando_cliente')
      AND id NOT IN (SELECT portal_request_id FROM ass_calls WHERE portal_request_id IS NOT NULL) ORDER BY created_at`, [cid], 100, sc ? (r) => okPlate(r.plate) : null);
  const site = siteBrutas.map((r) => {
      let d = {}; try { d = JSON.parse(r.data || '{}'); } catch { d = {}; }
      const due = r.created_at + sla * 60;
      return { origin: 'site', id: r.id, protocol: r.protocol, name: r.name, phone: r.phone, plate: r.plate, problem: d.problem || null, location: d.location || null, can_drive: d.can_drive || null, created_at: r.created_at, due_at: due, late: due < t };
    });
  const waBrutas = cid === 1 && has('maintenance_requests') ? filtrarComTeto(`SELECT id, protocol, customer_name, contact_phone, category, problem, can_drive, plate, location, created_at FROM maintenance_requests
      WHERE created_at >= ? AND chat_id <> 'anonimizado' AND id NOT IN (SELECT maintenance_request_id FROM ass_calls WHERE maintenance_request_id IS NOT NULL) ORDER BY created_at`, [t - 72 * 3600], 50, sc ? (r) => okPlate(r.plate) : null) : null;
  const wa = waBrutas ? waBrutas.map((r) => ({ origin: 'whatsapp', id: r.id, protocol: r.protocol, name: r.customer_name, phone: r.contact_phone, plate: r.plate, problem: r.category || r.problem, location: r.location, can_drive: r.can_drive == null ? null : r.can_drive ? 'Sim' : 'Não', created_at: r.created_at, due_at: r.created_at + sla * 60, late: r.created_at + sla * 60 < t }))
    : [];
  const cs = tetoDe(siteBrutas); const cw = waBrutas ? tetoDe(waBrutas) : { total: 0, limite: 50, cortada: false };
  return { site, whatsapp: wa, total: cs.total + cw.total, limite: cs.limite + cw.limite, cortada: cs.cortada || cw.cortada }; // 222: os campos de sempre + a contagem
}
/** Abre o chamado a partir da solicitação do site (o prazo conta desde o envio pelo cliente). */
export async function openFromPortal(cid, actor, requestId, b = {}) {
  agent(actor);
  const r = db.prepare("SELECT * FROM portal_requests WHERE id = ? AND company_id = ? AND type = 'assistencia'").get(Number(requestId), cid);
  if (!r) throw fail('NAO_ENCONTRADO', 'Solicitação de assistência não encontrada', 404);
  const dup = db.prepare('SELECT id, number FROM ass_calls WHERE portal_request_id = ?').get(r.id);
  if (dup) throw fail('JA_TEM_CHAMADO', `Esta solicitação já virou o chamado ${callCode(dup.number)}`, 409);
  let d = {}; try { d = JSON.parse(r.data || '{}'); } catch { d = {}; }
  const data = cleanCall(cid, {
    kind: b.kind || kindOfProblem(d.problem), location: d.location || b.location, map_url: b.map_url,
    description: [d.problem, d.details].filter(Boolean).join(' — '), can_drive: d.can_drive ?? '',
    customer_name: r.name, customer_phone: r.phone, customer_id: r.customer_id || '',
  });
  data.plate = r.plate || b.plate || null;
  const out = insertCall(cid, actor, data, { source: 'site', opened_at: r.created_at, portal_request_id: r.id });
  // nota interna na solicitação (só a equipe vê; o cliente não recebe nada)
  try { await staffMessage(cid, actor, r.id, { text: `Chamado ${out.code} aberto na Assistência 24h (Frota).`, internal: true }); } catch { /* sem permissão nas solicitações: segue */ }
  return truthy(b.assign_me) ? assign(cid, actor, out.id, { user_id: actor.user.id }) : out;
}
/** Abre o chamado a partir do pedido coletado pelo robô do WhatsApp (empresa 1). */
export function openFromWhatsapp(cid, actor, mrId, b = {}) {
  agent(actor);
  if (cid !== 1 || !has('maintenance_requests')) throw fail('NAO_ENCONTRADO', 'Pedido do WhatsApp não encontrado', 404);
  const r = db.prepare('SELECT * FROM maintenance_requests WHERE id = ?').get(Number(mrId));
  if (!r || r.chat_id === 'anonimizado') throw fail('NAO_ENCONTRADO', 'Pedido do WhatsApp não encontrado', 404);
  const dup = db.prepare('SELECT id, number FROM ass_calls WHERE maintenance_request_id = ?').get(r.id);
  if (dup) throw fail('JA_TEM_CHAMADO', `Este pedido já virou o chamado ${callCode(dup.number)}`, 409);
  const data = cleanCall(cid, {
    kind: b.kind || kindOfProblem(r.category), location: r.location || b.location, map_url: b.map_url,
    description: [r.protocol, r.category, r.problem].filter(Boolean).join(' — '), can_drive: r.can_drive == null ? '' : r.can_drive ? '1' : '0',
    customer_name: r.customer_name, customer_phone: r.contact_phone, customer_id: r.customer_id || '',
  });
  data.plate = r.plate || b.plate || null;
  const out = insertCall(cid, actor, data, { source: 'whatsapp', opened_at: r.created_at, maintenance_request_id: r.id, chat_id: r.chat_id });
  return truthy(b.assign_me) ? assign(cid, actor, out.id, { user_id: actor.user.id }) : out;
}

// ========================================================================== ATENDER
/** Marca a 1ª resposta (se ainda não houver). */
function firstResponse(c, uid, t = now()) {
  if (c.first_response_at) return '';
  db.prepare('UPDATE ass_calls SET first_response_at = ?, first_response_by = ? WHERE id = ?').run(t, uid, c.id);
  return t <= c.due_at ? ' · 1ª resposta no prazo' : ` · 1ª resposta fora do prazo (${Math.round((t - c.due_at) / 60)} min depois)`;
}
function needOpen(c) { if (!OPEN.includes(c.status)) throw fail('SITUACAO_INVALIDA', 'Chamado encerrado ou cancelado', 409); }
/** Plantonista responsável (assumir = 1ª resposta). */
export function assign(cid, actor, id, b = {}) {
  const u = agent(actor);
  const c = callFor(cid, actor, id);
  needOpen(c);
  const to = b.user_id === '' || b.user_id == null ? null : Number(b.user_id);
  if (to) {
    const x = db.prepare('SELECT * FROM users WHERE id = ? AND company_id = ? AND active = 1').get(to, cid);
    if (!x || !can({ type: 'user', user: x }, 'assistencia.atender')) throw fail('PLANTONISTA_INVALIDO', 'Escolha um plantonista com a permissão "Assistência 24h: atender"');
  }
  if ((c.assigned_user_id || null) === to) return callDetail(cid, actor, c.id);
  const t = now();
  db.transaction(() => {
    db.prepare('UPDATE ass_calls SET assigned_user_id = ?, status = CASE WHEN status = ? THEN ? ELSE status END, updated_at = ? WHERE id = ?').run(to, 'aberto', to ? 'em_atendimento' : 'aberto', t, c.id);
    const fr = to ? firstResponse(c, u.id, t) : '';
    log(c.id, 'plantao', u.id, to ? `Plantonista: ${userName(to)}${to === u.id ? ' (assumiu)' : ` (por ${u.name || 'atendente'})`}${fr}` : 'Sem plantonista');
    audit(cid, who(u), 'assistencia.plantao', 'ass_call', c.id, { para: to });
  })();
  if (to && to !== u.id) notify([to], { title: `🆘 Você é o plantonista do ${callCode(c.number)}`, body: `${c.plate || 'carro a confirmar'} · ${c.location || ''} · por ${u.name || 'atendente'}`.slice(0, 180), assistId: c.id });
  return callDetail(cid, actor, c.id);
}
/** Muda a situação pelo fluxo (sem encerrar/cancelar). */
export function moveStatus(cid, actor, id, b = {}) {
  const u = agent(actor);
  const c = callFor(cid, actor, id);
  needOpen(c);
  const to = String(b.status || '');
  if (!(FLOW[c.status] || []).includes(to)) throw fail('SITUACAO_INVALIDA', `De "${STATUS[c.status]}" não dá para ir a "${STATUS[to] || to}"`, 409);
  const t = now();
  db.transaction(() => {
    const out = OUTCOMES.includes(to);
    db.prepare(`UPDATE ass_calls SET status = ?, ${out ? 'outcome = ?, resolved_at = ?,' : ''} assigned_user_id = COALESCE(assigned_user_id, ?), updated_at = ? WHERE id = ?`)
      .run(...(out ? [to, to, t] : [to]), u.id, t, c.id);
    const fr = firstResponse(c, u.id, t);
    log(c.id, 'situacao', u.id, `${STATUS[c.status]} → ${STATUS[to]}${txt(b.note, 500) ? ` · ${txt(b.note, 500)}` : ''}${fr}`);
    audit(cid, who(u), 'assistencia.situacao', 'ass_call', c.id, { de: c.status, para: to });
  })();
  return callDetail(cid, actor, c.id);
}
/** Encerrar (depois de resolvido no local, rebocado ou substituído). */
export function closeCall(cid, actor, id, b = {}) {
  const u = agent(actor);
  const c = callFor(cid, actor, id);
  if (!OUTCOMES.includes(c.status)) throw fail('SITUACAO_INVALIDA', 'Para encerrar, marque antes como resolvido no local, carro rebocado ou carro substituído', 409);
  const open = db.prepare("SELECT COUNT(*) FROM ass_dispatches WHERE call_id = ? AND status IN ('acionado','chegou')").pluck().get(c.id);
  if (open && !truthy(b.force)) throw fail('PRESTADOR_EM_ABERTO', 'Há prestador sem conclusão: marque como concluído ou cancelado (ou confirme encerrar assim mesmo)', 409);
  const t = now();
  db.transaction(() => {
    db.prepare("UPDATE ass_calls SET status = 'encerrado', closed_at = ?, closed_by = ?, close_note = ?, updated_at = ? WHERE id = ?").run(t, u.id, longTxt(b.note, 2000), t, c.id);
    log(c.id, 'situacao', u.id, `${STATUS[c.status]} → Encerrado${txt(b.note, 500) ? ` · ${txt(b.note, 500)}` : ''}`);
    audit(cid, who(u), 'assistencia.encerrado', 'ass_call', c.id, { desfecho: c.status });
  })();
  return callDetail(cid, actor, c.id);
}
export function cancelCall(cid, actor, id, b = {}) {
  const u = agent(actor);
  const c = callFor(cid, actor, id);
  needOpen(c);
  const reason = longTxt(b.reason, 1000);
  if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo do cancelamento (ex.: cliente resolveu sozinho, pedido duplicado)');
  const t = now();
  db.transaction(() => {
    db.prepare("UPDATE ass_calls SET status = 'cancelado', canceled_at = ?, canceled_by = ?, cancel_reason = ?, updated_at = ? WHERE id = ?").run(t, u.id, reason, t, c.id);
    db.prepare("UPDATE ass_dispatches SET status = 'cancelado', cancel_reason = 'chamado cancelado', updated_at = ? WHERE call_id = ? AND status IN ('acionado','chegou')").run(t, c.id);
    log(c.id, 'situacao', u.id, `Cancelado: ${reason}`);
    audit(cid, who(u), 'assistencia.cancelado', 'ass_call', c.id, {});
  })();
  return callDetail(cid, actor, c.id);
}
/** Edita local, link do mapa, tipo, descrição e o carro (enquanto aberto). */
export function updateCall(cid, actor, id, b = {}) {
  const u = agent(actor);
  const c = callFor(cid, actor, id);
  needOpen(c);
  const set = {};
  if (b.kind !== undefined) { if (!KINDS[b.kind]) throw fail('TIPO_INVALIDO', 'Tipo inválido'); set.kind = b.kind; }
  if (b.location !== undefined) set.location = longTxt(b.location, 400);
  if (b.map_url !== undefined) set.map_url = mapUrl(b.map_url);
  if (b.description !== undefined) set.description = longTxt(b.description, 3000);
  if (b.customer_phone !== undefined) set.customer_phone = digits(b.customer_phone).slice(0, 15) || null;
  if (b.customer_name !== undefined) set.customer_name = txt(b.customer_name, 160);
  let vinculo = null; // 203 (P-200g): ligar o chamado ao cadastro do cliente (ou retirar o vínculo)
  if (b.customer_id !== undefined) {
    const nid = Number(b.customer_id) || null;
    if (nid && nid !== Number(c.customer_id || 0)) {
      const k = db.prepare('SELECT id, name FROM customers WHERE id = ? AND company_id = ? AND anonymized_at IS NULL').get(nid, cid);
      if (!k) throw fail('CLIENTE_INVALIDO', 'Cliente não encontrado');
      recusarOutraCarteira(cid, actor, k.id, 'ligar este chamado ao cadastro dele'); // vínculo novo: mesma conferência das frentes 197/199
      set.customer_id = k.id; vinculo = `Chamado ligado ao cadastro do cliente ${k.name}`;
      if (!c.customer_name && !set.customer_name) set.customer_name = k.name;
    } else if (!nid && c.customer_id) { set.customer_id = null; vinculo = 'Vínculo com o cadastro do cliente retirado'; }
  }
  if (b.plate !== undefined || b.vehicle_id !== undefined) {
    const r = resolveVehicle(cid, { vehicle_id: b.vehicle_id || '', plate: b.plate || '' });
    if (!r.vehicle) throw fail('VEICULO_NAO_ENCONTRADO', 'Veículo não encontrado na Frota', 404);
    const sc = scopeOf(actor, cid);
    if (sc && !vehicleInScope(cid, sc, r.vehicle.id)) throw outOfScope('Escolha um carro das suas unidades');
    Object.assign(set, { vehicle_id: r.vehicle.id, plate: r.vehicle.plate, use_id: r.use?.id ?? null, contract_id: r.contract?.id ?? null, contract_number: r.contract?.number ?? r.use?.contract_ref ?? null });
    if (!c.customer_name && r.use?.customer_name) set.customer_name = r.use.customer_name;
    if (!c.customer_id && set.customer_id === undefined && r.use?.customer_id && veCliente(cid, actor, r.use.customer_id)) set.customer_id = r.use.customer_id; // 203: vínculo automático só de cliente que a pessoa vê
  }
  const keys = Object.keys(set).filter((k) => (c[k] ?? null) !== (set[k] ?? null));
  if (!keys.length) return callDetail(cid, actor, c.id);
  if (keys.includes('location') && !set.location && !(set.map_url ?? c.map_url)) throw fail('SEM_LOCAL', 'Informe onde o carro está');
  db.transaction(() => {
    db.prepare(`UPDATE ass_calls SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => set[k] ?? null), now(), c.id);
    const outros = keys.filter((k) => !(vinculo && k === 'customer_id'));
    if (vinculo && keys.includes('customer_id')) log(c.id, 'nota', u.id, vinculo);
    if (outros.length) log(c.id, 'nota', u.id, `Alterado: ${outros.join(', ')}${set.plate ? ` (carro ${set.plate})` : ''}`);
    audit(cid, who(u), 'assistencia.alterado', 'ass_call', c.id, { campos: keys, ...(keys.includes('customer_id') ? { cliente: set.customer_id ?? null, cliente_antes: c.customer_id ?? null } : {}) });
  })();
  return callDetail(cid, actor, c.id);
}
export function addNote(cid, actor, id, b = {}) {
  const u = agent(actor);
  const c = callFor(cid, actor, id);
  const body = longTxt(b.text, 1000);
  if (!body) throw fail('VAZIA', 'Escreva a anotação');
  log(c.id, 'nota', u.id, body);
  return callDetail(cid, actor, c.id);
}

// ========================================================================== PRESTADORES (despacho)
/** Fornecedores para despachar (com telefone), os da categoria do serviço primeiro. */
export function providers(cid, actor, service = '') {
  viewer(actor);
  const cats = SERVICE_CATEGORIES[service] || [];
  return db.prepare("SELECT id, name, phone, categories, cities, status FROM suppliers WHERE company_id = ? AND status <> 'bloqueado' AND status <> 'reprovado' ORDER BY name LIMIT 1000").all(cid)
    .map((s) => { let c = []; try { c = JSON.parse(s.categories || '[]'); } catch { c = []; } return { id: s.id, name: s.name, phone: s.phone, cities: s.cities, status: s.status, categories: c, match: c.some((x) => cats.includes(x)) || (service === 'chaveiro' && /chave/i.test(s.name)) }; })
    .sort((a, b) => Number(b.match) - Number(a.match) || Number(b.status === 'aprovado') - Number(a.status === 'aprovado') || a.name.localeCompare(b.name));
}
export function addDispatch(cid, actor, id, b = {}) {
  const u = agent(actor);
  const c = callFor(cid, actor, id);
  needOpen(c);
  const service = SERVICES[b.service] ? b.service : null;
  if (!service) throw fail('SERVICO_INVALIDO', 'Escolha o serviço: guincho, chaveiro, borracharia, mecânico ou outro');
  let name = txt(b.provider_name, 160); let phone = digits(b.provider_phone).slice(0, 15) || null; let supplierId = null;
  if (b.supplier_id) {
    const s = db.prepare("SELECT id, name, phone FROM suppliers WHERE id = ? AND company_id = ? AND status <> 'bloqueado'").get(Number(b.supplier_id), cid);
    if (!s) throw fail('FORNECEDOR_INVALIDO', 'Fornecedor não encontrado (ou bloqueado) no cadastro');
    supplierId = s.id; name = name || s.name; phone = phone || digits(s.phone).slice(0, 15) || null;
  }
  if (!name) throw fail('SEM_PRESTADOR', 'Escolha o fornecedor cadastrado ou digite o nome do prestador');
  if (!phone) throw fail('SEM_TELEFONE', 'Informe o telefone do prestador');
  const eta = b.eta_minutes === '' || b.eta_minutes == null ? null : Number(b.eta_minutes);
  if (eta != null && (!Number.isInteger(eta) || eta < 1 || eta > 1440)) throw fail('PREVISAO_INVALIDA', 'Previsão de chegada: em minutos (1 a 1440)');
  const calledAt = whenOf(b.called_at, 'Hora em que foi acionado');
  const cost = cents(b.cost, 'Custo informado');
  const t = now();
  let did;
  db.transaction(() => {
    did = Number(db.prepare(`INSERT INTO ass_dispatches (company_id, call_id, service, supplier_id, provider_name, provider_phone, status, called_at, eta_minutes, cost_cents, note, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'acionado', ?, ?, ?, ?, ?, ?, ?)`).run(cid, c.id, service, supplierId, name, phone, calledAt, eta, cost, longTxt(b.note, 1000), u.id, t, t).lastInsertRowid);
    const advance = ['aberto', 'em_atendimento'].includes(c.status);
    db.prepare(`UPDATE ass_calls SET ${advance ? "status = 'prestador_a_caminho'," : ''} assigned_user_id = COALESCE(assigned_user_id, ?), updated_at = ? WHERE id = ?`).run(u.id, t, c.id);
    const fr = firstResponse(c, u.id, t);
    log(c.id, 'despacho', u.id, `${SERVICES[service]} acionado: ${name} (${phone}) às ${brTime(calledAt)}${eta ? ` · previsão ${eta} min` : ''}${cost != null ? ` · custo informado ${brl(cost)}` : ''}${advance ? ' · situação: Prestador a caminho' : ''}${fr}`);
    audit(cid, who(u), 'assistencia.despacho', 'ass_call', c.id, { servico: service, fornecedor: supplierId, despacho: did });
  })();
  return callDetail(cid, actor, c.id);
}
/** Chegada, conclusão, cancelamento, custo e observação do prestador. */
export function updateDispatch(cid, actor, id, dispatchId, b = {}) {
  const u = agent(actor);
  const c = callFor(cid, actor, id);
  const d = db.prepare('SELECT * FROM ass_dispatches WHERE id = ? AND call_id = ? AND company_id = ?').get(Number(dispatchId), c.id, cid);
  if (!d) throw fail('NAO_ENCONTRADO', 'Prestador não encontrado neste chamado', 404);
  if (['concluido', 'cancelado'].includes(d.status) && b.action) throw fail('SITUACAO_INVALIDA', 'Este despacho já foi concluído ou cancelado', 409);
  const set = {}; const notes = [];
  if (b.action === 'chegou') { if (d.status !== 'acionado') throw fail('SITUACAO_INVALIDA', 'O prestador já chegou', 409); set.status = 'chegou'; set.arrived_at = whenOf(b.at, 'Hora da chegada'); if (set.arrived_at < d.called_at) throw fail('HORA_INVALIDA', 'A chegada é antes do acionamento'); notes.push(`chegou às ${brTime(set.arrived_at)} (${Math.round((set.arrived_at - d.called_at) / 60)} min depois de acionado)`); }
  else if (b.action === 'concluido') { set.status = 'concluido'; set.finished_at = whenOf(b.at, 'Hora da conclusão'); if (!d.arrived_at) set.arrived_at = set.finished_at; notes.push(`serviço concluído às ${brTime(set.finished_at)}`); }
  else if (b.action === 'cancelado') { const r = txt(b.reason, 300); if (!r) throw fail('SEM_MOTIVO', 'Diga o motivo (ex.: prestador não atendeu, demora)'); set.status = 'cancelado'; set.cancel_reason = r; notes.push(`cancelado: ${r}`); }
  else if (b.action) throw fail('ACAO_INVALIDA', 'Ação inválida');
  if (b.cost !== undefined) { set.cost_cents = cents(b.cost, 'Custo informado'); notes.push(`custo informado ${set.cost_cents == null ? '—' : brl(set.cost_cents)}`); }
  if (b.note !== undefined) { set.note = longTxt(b.note, 1000); if (set.note) notes.push(set.note); }
  const keys = Object.keys(set);
  if (!keys.length) return callDetail(cid, actor, c.id);
  db.transaction(() => {
    db.prepare(`UPDATE ass_dispatches SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => set[k]), now(), d.id);
    log(c.id, 'prestador', u.id, `${SERVICES[d.service]} · ${d.provider_name}: ${notes.join(' · ')}`);
    audit(cid, who(u), 'assistencia.prestador', 'ass_call', c.id, { despacho: d.id, ...set });
  })();
  return callDetail(cid, actor, c.id);
}

// ========================================================================== CARRO RESERVA, OS e SINISTRO
/** Carro reserva: cria a ENTREGA na Logística existente (exige também logistica.gerenciar). */
export function replacementCar(cid, actor, id, b = {}) {
  const u = agent(actor);
  const c = callFor(cid, actor, id);
  needOpen(c);
  if (c.logistics_id) {
    const l = db.prepare('SELECT status FROM fleet_logistics WHERE id = ?').get(c.logistics_id);
    if (l && l.status !== 'cancelada') throw fail('JA_TEM_RESERVA', 'Este chamado já tem entrega de carro reserva agendada', 409);
  }
  const v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(b.vehicle_id), cid);
  if (!v) throw fail('VEICULO_INVALIDO', 'Escolha o carro reserva', 404);
  if (v.id === c.vehicle_id) throw fail('VEICULO_INVALIDO', 'O carro reserva precisa ser outro carro');
  if (v.status !== 'disponivel') throw fail('VEICULO_INDISPONIVEL', `O carro ${v.plate} não está disponível (${frota.STATUS[v.status] || v.status})`, 409);
  const t = now();
  const task = createLogTask(cid, actor, {
    kind: 'entrega', vehicle_id: v.id, date: b.date || localDate(t), time: b.time || localHour(t + 3600),
    place: txt(b.place, 300) || txt(c.location, 300) || 'Local do chamado', customer_name: c.customer_name, customer_phone: c.customer_phone,
    contract_number: c.contract_number, notes: `Carro reserva — ${callCode(c.number)} (carro com problema: ${c.plate || '—'}). ${txt(b.notes, 600) || ''}`.trim(),
    driver_kind: b.driver_kind, driver_employee_id: b.driver_employee_id, driver_user_id: b.driver_user_id, driver_name: b.driver_name, create_task: b.create_task,
  });
  db.transaction(() => {
    db.prepare('UPDATE ass_calls SET replacement_vehicle_id = ?, logistics_id = ?, updated_at = ? WHERE id = ?').run(v.id, task.id, now(), c.id);
    log(c.id, 'reserva', u.id, `🚚 Carro reserva ${v.plate}: entrega agendada na Logística para ${task.date.split('-').reverse().join('/')}${task.time ? ` ${task.time}` : ''}${task.driver_name ? ` · motorista ${task.driver_name}` : ''}`);
    audit(cid, who(u), 'assistencia.carro_reserva', 'ass_call', c.id, { vehicle_id: v.id, logistica: task.id });
  })();
  return callDetail(cid, actor, c.id);
}
/** Encaminha para a OS de manutenção (fluxo e aprovação de lá; exige manutencao.editar). */
export function openWorkOrder(cid, actor, id, b = {}) {
  const u = agent(actor);
  const c = callFor(cid, actor, id);
  if (!c.vehicle_id) throw fail('SEM_VEICULO', 'Informe o carro do chamado antes de abrir a OS', 409);
  if (c.work_order_id) {
    const w = db.prepare('SELECT status FROM fleet_work_orders WHERE id = ?').get(c.work_order_id);
    if (w && w.status !== 'cancelada') throw fail('JA_TEM_OS', 'Este chamado já tem uma OS ligada', 409);
  }
  const problem = longTxt(b.problem) || `${callCode(c.number)} — Assistência 24h: ${KINDS[c.kind]}${c.description ? ` · ${c.description}` : ''}${c.location ? ` · local: ${c.location}` : ''}`;
  const w = createOrder(cid, actor, { vehicle_id: c.vehicle_id, kind: ['corretiva', 'sinistro', 'preventiva', 'revisao'].includes(b.kind) ? b.kind : (c.kind === 'acidente' ? 'sinistro' : 'corretiva'), problem: problem.slice(0, 3000), supplier_id: b.supplier_id, supplier_name: b.supplier_name });
  db.prepare('UPDATE ass_calls SET work_order_id = ?, updated_at = ? WHERE id = ?').run(w.id, now(), c.id);
  log(c.id, 'os', u.id, `🔧 ${w.code} aberta na Manutenção`);
  audit(cid, who(u), 'assistencia.os', 'ass_call', c.id, { work_order_id: w.id });
  return { ...callDetail(cid, actor, c.id), opened_work_order: { id: w.id, code: w.code } };
}
const CLAIM_KIND = { acidente: 'colisao' };
/** Encaminha para o sinistro (fluxo e decisões de lá; exige sinistros.editar). */
export function openClaim(cid, actor, id, b = {}) {
  const u = agent(actor);
  const c = callFor(cid, actor, id);
  if (!c.vehicle_id) throw fail('SEM_VEICULO', 'Informe o carro do chamado antes de registrar o sinistro', 409);
  if (c.claim_id) {
    const s = db.prepare('SELECT status FROM fleet_claims WHERE id = ?').get(c.claim_id);
    if (s && s.status !== 'cancelado') throw fail('JA_TEM_SINISTRO', 'Este chamado já tem um sinistro ligado', 409);
  }
  const s = createClaim(cid, actor, {
    vehicle_id: c.vehicle_id, kind: b.kind || CLAIM_KIND[c.kind] || 'avaria',
    description: (longTxt(b.description) || `${callCode(c.number)} — ${KINDS[c.kind]}${c.description ? `: ${c.description}` : ''}`).slice(0, 3000),
    occurred_date: localDate(c.opened_at), occurred_time: localHour(c.opened_at), place: txt(c.location, 300),
    ...(c.customer_id ? { customer_id: c.customer_id } : {}), ...(c.customer_name ? { customer_name: c.customer_name } : {}),
  }, { herdado: true }); // 199: o cliente já está no chamado (registro em andamento) — não é vínculo novo
  db.prepare('UPDATE ass_calls SET claim_id = ?, updated_at = ? WHERE id = ?').run(s.id, now(), c.id);
  log(c.id, 'sinistro', u.id, `🛡️ ${s.code || `SIN-${String(s.number).padStart(5, '0')}`} registrado em Sinistros`);
  audit(cid, who(u), 'assistencia.sinistro', 'ass_call', c.id, { claim_id: s.id });
  return { ...callDetail(cid, actor, c.id), opened_claim: { id: s.id, code: s.code } };
}

// ========================================================================== MENSAGEM AO CLIENTE (só por ação humana)
/** Texto do modelo preenchido com os dados do chamado (a pessoa revisa antes de enviar). */
export function renderTemplate(cid, actor, id, key) {
  viewer(actor);
  const c = callFor(cid, actor, id);
  const tpl = TEMPLATES[key] ? { ...TEMPLATES[key], text: comNomeDaEmpresa(TEMPLATES[key].text, cid) } : null; // 214 (P-211c): nome da empresa do chamado
  if (!tpl) throw fail('MODELO_INVALIDO', 'Modelo de mensagem inválido');
  const d = db.prepare("SELECT * FROM ass_dispatches WHERE call_id = ? AND status <> 'cancelado' ORDER BY id DESC LIMIT 1").get(c.id);
  const rep = c.replacement_vehicle_id ? db.prepare('SELECT plate, brand, model FROM fleet_vehicles WHERE id = ?').get(c.replacement_vehicle_id) : null;
  const lg = c.logistics_id ? db.prepare('SELECT date, time, place FROM fleet_logistics WHERE id = ?').get(c.logistics_id) : null;
  const plant = userName(c.assigned_user_id);
  const vars = {
    nome: String(c.customer_name || '').split(' ')[0] || 'cliente', protocolo: callCode(c.number), placa: c.plate || 'informado', local: c.location || 'o local informado',
    plantonista_txt: plant ? `O plantonista ${plant} está cuidando do seu atendimento. ` : 'Nosso plantonista já está cuidando do seu atendimento. ',
    prestador: d?.provider_name || '(prestador)', servico: d ? SERVICES[d.service].toLowerCase() : '(serviço)', telefone_prestador: d?.provider_phone || '—',
    previsao: d?.eta_minutes ? `cerca de ${d.eta_minutes} minutos (por volta de ${brTime(d.called_at + d.eta_minutes * 60).slice(6)})` : 'a confirmar',
    placa_reserva: rep ? `${rep.plate}${rep.model ? ` — ${[rep.brand, rep.model].filter(Boolean).join(' ')}` : ''}` : '(carro reserva)',
    local_reserva: lg?.place || c.location || 'o local combinado', quando_reserva: lg ? `${lg.date.split('-').reverse().join('/')}${lg.time ? ` por volta das ${lg.time}` : ''}` : 'assim que possível',
  };
  const text = tpl.text.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
  const phone = digits(c.customer_phone);
  return { key, label: tpl.label, text, phone: phone || null, wa_link: phone ? `https://wa.me/${phone.length <= 11 ? `55${phone}` : phone}?text=${encodeURIComponent(text)}` : null, can_reply_portal: !!c.portal_request_id && can(actor, 'solicitacoes.atender') };
}
/**
 * Registra a mensagem enviada pela pessoa. via = 'manual' (copiou / abriu o WhatsApp dela: só registra) ou
 * 'solicitacao' (responde a solicitação do site: aparece no acompanhamento e vai pelo WhatsApp, como em Solicitações).
 */
export async function recordMessage(cid, actor, id, b = {}) {
  const u = agent(actor);
  const c = callFor(cid, actor, id);
  const text = longTxt(b.text, 2000);
  if (!text) throw fail('VAZIA', 'Escreva a mensagem');
  if (b.via === 'solicitacao') {
    if (!c.portal_request_id) throw fail('SEM_SOLICITACAO', 'Este chamado não veio de uma solicitação do site');
    requirePerm(actor, 'solicitacoes.atender', 'Sem permissão: responder solicitações do site');
    await staffMessage(cid, actor, c.portal_request_id, { text });
  }
  log(c.id, 'mensagem', u.id, `Mensagem ao cliente ${b.via === 'solicitacao' ? 'enviada pela solicitação do site' : 'enviada pela equipe (WhatsApp/telefone)'}: "${text.slice(0, 300)}"`);
  audit(cid, who(u), 'assistencia.mensagem', 'ass_call', c.id, { via: b.via === 'solicitacao' ? 'solicitacao' : 'manual' });
  return callDetail(cid, actor, c.id);
}

// ========================================================================== PRAZO (aviso à equipe) e RESUMO
/** Chamados sem 1ª resposta que passaram do prazo: avisa a equipe uma vez. Devolve quantos avisou. */
export function sweepSla(t = now()) {
  if (!has('ass_calls')) return 0;
  const late = db.prepare("SELECT * FROM ass_calls WHERE status = 'aberto' AND first_response_at IS NULL AND sla_alerted_at IS NULL AND due_at < ?").all(t);
  for (const c of late) {
    db.prepare('UPDATE ass_calls SET sla_alerted_at = ? WHERE id = ?').run(t, c.id);
    log(c.id, 'prazo', null, `⏰ Prazo da 1ª resposta estourado (${c.sla_minutes} min): equipe avisada`);
    notify([...staffFor(c.company_id, c.vehicle_id), ...(c.assigned_user_id ? [c.assigned_user_id] : [])], {
      title: `⏰ Assistência sem resposta: ${callCode(c.number)}`, body: `${c.plate || ''} · ${c.location || ''} · prazo era ${brTime(c.due_at)}`.slice(0, 180), assistId: c.id,
    });
  }
  return late.length;
}
let timer = null;
export function startAssistencia() {
  if (timer) return;
  timer = setInterval(() => { try { sweepSla(); } catch (err) { console.error('Assistência 24h: prazo:', err.message); } }, 60 * 1000);
  timer.unref?.();
}
export function summary(cid, actor) {
  viewer(actor);
  const list = listCalls(cid, actor, { status: 'abertos' });
  const pend = pendingRequests(cid, actor);
  return {
    abertos: list.length, ativos: list.filter((c) => c.active).length,
    sem_resposta: list.filter((c) => c.status === 'aberto').length,
    estourados: list.filter((c) => c.sla.state === 'estourado').length, vencendo: list.filter((c) => c.sla.state === 'vencendo').length,
    a_caminho: list.filter((c) => c.status === 'prestador_a_caminho').length,
    solicitacoes_sem_chamado: pend.total, // 222 (P-221a): todos os pedidos sem chamado, não só os 100 + 50 que a lista mostra
    sla_minutes: slaMinutes(cid),
  };
}
export function meta(cid, actor) {
  const u = viewer(actor);
  const sc = scopeOf(actor, cid);
  const staff = db.prepare('SELECT * FROM users WHERE company_id = ? AND active = 1 ORDER BY name').all(cid).filter((x) => can({ type: 'user', user: x }, 'assistencia.atender')).map((x) => ({ id: x.id, name: x.name }));
  const vehicles = keepInScope(cid, sc, db.prepare("SELECT id, plate, brand, model, status FROM fleet_vehicles WHERE company_id = ? AND status <> 'vendido' ORDER BY plate").all(cid), (v) => v.id);
  return {
    kinds: KINDS, status: STATUS, services: SERVICES, dispatch_status: DISPATCH_STATUS, sources: SOURCES, sla_labels: SLA_LABELS, flow: FLOW, outcomes: OUTCOMES,
    templates: Object.fromEntries(Object.entries(TEMPLATES).map(([k, v]) => [k, v.label])),
    sla_minutes: slaMinutes(cid), default_sla_minutes: DEFAULT_SLA_MIN, can_settings: isAdmin(u),
    can_act: can(actor, 'assistencia.atender'), can_os: can(actor, 'manutencao.editar'), can_claim: can(actor, 'sinistros.editar'), can_log: can(actor, 'logistica.gerenciar'),
    staff, vehicles: vehicles.map((v) => ({ id: v.id, plate: v.plate, label: [v.brand, v.model].filter(Boolean).join(' '), status: v.status })),
    me: u.id,
  };
}

// LGPD: ao anonimizar o cliente, o chamado perde o que identifica a pessoa (nome, telefone, local, textos livres, conversa).
anonymizeHooks.push((companyId, customerId) => {
  if (!has('ass_calls')) return;
  db.prepare(`UPDATE ass_calls SET customer_name = 'Cliente anonimizado', customer_phone = NULL, location = NULL, map_url = NULL, description = NULL, chat_id = NULL, close_note = NULL
    WHERE company_id = ? AND customer_id = ?`).run(companyId, customerId);
});

// ========================================================================== ROTAS (/api/assistencia)
export function assistenciaRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Assistência 24h:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => ({ ...(req.body || {}) });
  const qs = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  // M07: restrito às suas unidades (chamado sem carro não aparece para ele)
  r.use('/chamados/:id', scopeGuard(auth, (c, id) => { const x = db.prepare('SELECT vehicle_id FROM ass_calls WHERE id = ? AND company_id = ?').get(id, c); return x ? (x.vehicle_id ?? []) : undefined; }));
  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/resumo', auth, wrap((req) => summary(cid(req), actor(req))));
  r.put('/config', auth, wrap((req) => saveSettings(cid(req), actor(req), b(req))));
  r.get('/pendentes', auth, wrap((req) => pendingRequests(cid(req), actor(req))));
  r.get('/sugestao', auth, wrap((req) => suggest(cid(req), actor(req), qs(req))));
  r.get('/prestadores', auth, wrap((req) => ({ list: providers(cid(req), actor(req), String(req.query.service || '')) })));
  r.post('/solicitacao/:id', auth, wrap((req) => openFromPortal(cid(req), actor(req), req.params.id, b(req))));
  r.post('/whatsapp/:id', auth, wrap((req) => openFromWhatsapp(cid(req), actor(req), req.params.id, b(req))));
  r.get('/chamados', auth, wrap((req) => comLista(listCalls(cid(req), actor(req), qs(req)))));
  r.post('/chamados', auth, wrap((req) => createCall(cid(req), actor(req), b(req))));
  r.get('/chamados/:id', auth, wrap((req) => callDetail(cid(req), actor(req), req.params.id)));
  r.put('/chamados/:id', auth, wrap((req) => updateCall(cid(req), actor(req), req.params.id, b(req))));
  r.post('/chamados/:id/plantonista', auth, wrap((req) => assign(cid(req), actor(req), req.params.id, b(req))));
  r.post('/chamados/:id/situacao', auth, wrap((req) => moveStatus(cid(req), actor(req), req.params.id, b(req))));
  r.post('/chamados/:id/encerrar', auth, wrap((req) => closeCall(cid(req), actor(req), req.params.id, b(req))));
  r.post('/chamados/:id/cancelar', auth, wrap((req) => cancelCall(cid(req), actor(req), req.params.id, b(req))));
  r.post('/chamados/:id/nota', auth, wrap((req) => addNote(cid(req), actor(req), req.params.id, b(req))));
  r.post('/chamados/:id/prestadores', auth, wrap((req) => addDispatch(cid(req), actor(req), req.params.id, b(req))));
  r.post('/chamados/:id/prestadores/:did', auth, wrap((req) => updateDispatch(cid(req), actor(req), req.params.id, req.params.did, b(req))));
  r.post('/chamados/:id/carro-reserva', auth, wrap((req) => replacementCar(cid(req), actor(req), req.params.id, b(req))));
  r.post('/chamados/:id/os', auth, wrap((req) => openWorkOrder(cid(req), actor(req), req.params.id, b(req))));
  r.post('/chamados/:id/sinistro', auth, wrap((req) => openClaim(cid(req), actor(req), req.params.id, b(req))));
  r.get('/chamados/:id/mensagem/:key', auth, wrap((req) => renderTemplate(cid(req), actor(req), req.params.id, req.params.key)));
  r.post('/chamados/:id/mensagem', auth, wrap((req) => recordMessage(cid(req), actor(req), req.params.id, b(req))));
  return r;
}
