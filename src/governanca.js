// ---------------------------------------------------------------------------
// SAL GOVERNANCE — governança da diretoria (migração 099).
//  1) MINHAS DECISÕES (fila única): junta, num lugar só, o que aguarda a decisão DESTA pessoa em todos os módulos
//     que têm passo de aprovação (OS, compras, orçamento, preços, férias, reservas, documentos de clientes,
//     fornecedores e autoaprovações para conferir). SÓ LISTA e leva ao módulo: a decisão continua sendo feita na
//     tela do módulo, com as conferências e as alçadas de sempre. Respeita as permissões, as alçadas (src/alcadas.js)
//     e o escopo de unidade (src/core/escopo.js).
//  2) SLA DAS APROVAÇÕES: a empresa define (opcional) um prazo em horas por tipo. Sem prazo cadastrado, o tipo
//     aparece só com o tempo médio (nada é inventado). Indicadores do período: decididos, tempo médio e mediana,
//     % no prazo e pendentes fora do prazo.
//  3) REUNIÕES E ATAS: pauta, participantes, ata, aprovação da ata (trava o texto e grava o hash), retificação
//     sem apagar, ciência dos participantes e DELIBERAÇÕES (ações 5W2H com responsável e prazo).
//  4) PLANO DE AÇÃO 5W2H: o quê, por quê, onde, quando, quem, como e quanto; origem reunião, risco do Compliance
//     ou avulsa; cria tarefa em 📋 Tarefas para o responsável; acompanhamento e conclusão com resultado.
//  5) CALENDÁRIO DE OBRIGAÇÕES SOCIETÁRIAS: cadastradas pela empresa (nada vem pronto; nenhum prazo legal é
//     presumido), com recorrência, antecedência do alerta, responsável e tarefa; junta (só leitura) as validades
//     dos documentos societários e o "até" dos sócios/administradores de 🏢 Empresas.
//  6) CANAL DE ÉTICA: src/etica.js (montado em /api/governanca/etica).
//  PERMISSÕES: governanca.ver, governanca.gerenciar e governanca.etica (todas HUMAN_ONLY). O LION NUNCA DECIDE,
//  NUNCA APROVA E NÃO ACESSA ESTE MÓDULO. audit() em toda mudança. Isolamento por company_id.
// Documentação: docs/GOVERNANCA.md
// ---------------------------------------------------------------------------
import express from 'express';
import crypto from 'node:crypto';
import { db } from './db.js';
import { comTeto, levarTeto, comLista, tetoDe, ateTeto, observarCortes, marcarFila } from './core/lista-teto.js'; // 219 (P-215a): listas com teto informam o total; 221: fila de decisões
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { ValidationError, isoDate } from './core/validate.js';
import { contemSemAcento } from './core/sem-acento.js'; // 220 (P-219b): procura sem acento nas reuniões
import { PERMISSIONS, PermissionError, can } from './core/permissions.js';
import { scopeOf, vehicleScopeSql } from './core/escopo.js';
import { calendarIfOn } from './core/horas-uteis.js'; // 108: SLA das aprovações em horas úteis (opção, desligada por padrão)
import { createTask, today as hoje } from './tarefas.js';
import { myQueue, ruleFor, isAdmin, listAutoaprovacoes } from './alcadas.js';
import { DOC_TYPES } from './crm/documents.js'; // a fila mostra o nome do tipo de documento, não o código
import { eticaRoutes, eticaResumo, companySummary as eticaSummary } from './etica.js';
import { govAvisosRoutes } from './governanca-avisos.js'; // 109: avisos ativos de obrigações e ações vencendo

migration('099_governanca', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS gov_settings (
    company_id INTEGER PRIMARY KEY,
    sla_json TEXT NOT NULL DEFAULT '{}',         -- { tipo: horas } definido pela empresa; vazio = sem SLA
    updated_by INTEGER, updated_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS gov_meetings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    number INTEGER NOT NULL,                     -- RE-0001 por empresa
    kind TEXT NOT NULL DEFAULT 'diretoria',      -- diretoria | socios | conselho | comite | outra
    title TEXT NOT NULL,
    entity_id INTEGER,                           -- CNPJ do grupo (opcional)
    date TEXT NOT NULL, time TEXT, location TEXT,
    participant_ids TEXT NOT NULL DEFAULT '[]',  -- usuários desta empresa (JSON)
    externos TEXT,                               -- convidados de fora (nomes, texto livre)
    pauta TEXT, ata TEXT,
    status TEXT NOT NULL DEFAULT 'agendada',     -- agendada | realizada | ata_aprovada | cancelada
    ata_hash TEXT, approved_by INTEGER, approved_at INTEGER,
    cancel_reason TEXT, canceled_by INTEGER, canceled_at INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, number)
  );
  CREATE INDEX IF NOT EXISTS idx_gov_meetings ON gov_meetings(company_id, date);
  CREATE TABLE IF NOT EXISTS gov_meeting_acks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    meeting_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    ata_hash TEXT NOT NULL,                      -- a ciência vale para este texto da ata
    at INTEGER NOT NULL,
    UNIQUE (meeting_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS gov_actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    number INTEGER NOT NULL,                     -- AC-0001 por empresa
    origin TEXT NOT NULL DEFAULT 'avulsa',       -- reuniao | risco | avulsa
    meeting_id INTEGER, risk_id INTEGER,
    what TEXT NOT NULL,                          -- O quê
    why TEXT,                                    -- Por quê
    where_txt TEXT,                              -- Onde
    due_date TEXT NOT NULL,                      -- Quando (prazo)
    who_id INTEGER NOT NULL,                     -- Quem (usuário responsável)
    how TEXT,                                    -- Como
    cost_cents INTEGER,                          -- Quanto custa (opcional)
    status TEXT NOT NULL DEFAULT 'aberta',       -- aberta | andamento | concluida | cancelada
    task_id INTEGER,
    result_note TEXT, done_by INTEGER, done_at INTEGER,
    cancel_reason TEXT, canceled_by INTEGER, canceled_at INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, number)
  );
  CREATE INDEX IF NOT EXISTS idx_gov_actions ON gov_actions(company_id, status, due_date);
  CREATE INDEX IF NOT EXISTS idx_gov_actions_meeting ON gov_actions(meeting_id);
  CREATE TABLE IF NOT EXISTS gov_obligations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entity_id INTEGER,                           -- CNPJ do grupo (opcional)
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'outra',
    due_date TEXT NOT NULL,
    recurrence TEXT,                             -- NULL | mensal | trimestral | semestral | anual
    alert_days INTEGER NOT NULL DEFAULT 30,      -- antecedência do alerta
    owner_id INTEGER,
    base_info TEXT,                              -- fonte/base informada por quem cadastrou (o sistema não presume prazos legais)
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'pendente',     -- pendente | cumprida | cancelada
    done_note TEXT, done_by INTEGER, done_at INTEGER,
    cancel_reason TEXT, canceled_by INTEGER, canceled_at INTEGER,
    parent_id INTEGER, next_id INTEGER, task_id INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_gov_obl ON gov_obligations(company_id, status, due_date);
  CREATE TABLE IF NOT EXISTS gov_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entity TEXT NOT NULL,                        -- reuniao | acao | obrigacao
    entity_id INTEGER NOT NULL,
    user_id INTEGER,
    action TEXT NOT NULL,
    note TEXT,
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_gov_events ON gov_events(company_id, entity, entity_id);`);
});

// ========================================================================== utilitários
const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/[ \t]+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const userName = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(id) || `usuário ${id}` : null);
const brDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const brl = (c) => (c == null ? '' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const who = (u) => ({ type: 'user', id: u.id });
const idsOf = (json) => { try { return [...new Set((JSON.parse(json || '[]') || []).map(Number).filter(Boolean))]; } catch { return []; } };
const code = (prefix, n) => `${prefix}-${String(n).padStart(4, '0')}`;
const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** Soma meses mantendo o dia; mês curto usa o último dia (31/01 + 1 mês = 28 ou 29/02). */
export function addMonths(iso, n) {
  const [y, m, dd] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1, 12));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0, 12)).getUTCDate();
  t.setUTCDate(Math.min(dd, last));
  return t.toISOString().slice(0, 10);
}
/** Valor em reais (1.234,56 / 1234.56 / número) → centavos; vazio → null. */
function parseCents(v, label) {
  if (v === '' || v == null) return null;
  if (typeof v === 'number') { if (!Number.isFinite(v) || v < 0 || v >= 1e11) throw fail('VALOR_INVALIDO', `${label}: valor inválido`); return Math.round(v * 100); }
  const s = String(v).replace(/[R$\s]/g, '');
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : /^\d{1,3}(\.\d{3})+$/.test(s) ? Number(s.replace(/\./g, '')) : Number(s);
  if (!Number.isFinite(n) || n < 0 || n >= 1e11) throw fail('VALOR_INVALIDO', `${label}: valor inválido`);
  return Math.round(n * 100);
}
function log(cid, entity, id, userId, action, note = null) {
  db.prepare('INSERT INTO gov_events (company_id, entity, entity_id, user_id, action, note, at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(cid, entity, id, userId || null, action, note ? String(note).slice(0, 4000) : null, now());
}
const eventsOf = (cid, entity, id) => db.prepare('SELECT e.*, u.name AS user_name FROM gov_events e LEFT JOIN users u ON u.id = e.user_id WHERE e.company_id = ? AND e.entity = ? AND e.entity_id = ? ORDER BY e.id').all(cid, entity, id);
function validUser(cid, id, label = 'Responsável') {
  const n = Number(id);
  if (!n || !db.prepare('SELECT 1 FROM users WHERE id = ? AND company_id = ? AND active = 1').get(n, cid)) throw fail('USUARIO_INVALIDO', `${label}: usuário não encontrado nesta empresa`);
  return n;
}
function validEntity(cid, id) {
  if (id === '' || id == null || Number(id) === 0) return null;
  if (!db.prepare('SELECT 1 FROM legal_entities WHERE id = ? AND company_id = ?').get(Number(id), cid)) throw fail('CNPJ_INVALIDO', 'CNPJ não encontrado nesta empresa', 404);
  return Number(id);
}
const entityName = (id) => (id ? db.prepare('SELECT COALESCE(fantasia, razao) FROM legal_entities WHERE id = ?').pluck().get(id) : null);
const nextNumber = (table, cid) => (db.prepare(`SELECT MAX(number) FROM ${table} WHERE company_id = ?`).pluck().get(cid) || 0) + 1;

// ========================================================================== quem pode
export const GOV_PERMS = ['governanca.ver', 'governanca.gerenciar', 'governanca.etica'];
export function human(actor) {
  if (actor?.type === 'lion') throw new PermissionError('O Lion (IA) não acessa a governança: decisões, atas, deliberações e o canal de ética são só de pessoas.');
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários acessam a governança.');
  return actor.user;
}
const canSee = (actor) => can(actor, 'governanca.ver') || can(actor, 'governanca.gerenciar');
const canManage = (actor) => can(actor, 'governanca.gerenciar');
function manager(actor) {
  const u = human(actor);
  if (!canManage(actor)) throw new PermissionError('Sem permissão: Governança (gerenciar)');
  return u;
}
function viewer(actor) {
  const u = human(actor);
  if (!canSee(actor)) throw new PermissionError('Sem permissão: Governança (ver)');
  return u;
}

// Frente 115 (sobras r3): SLA POR FAIXA DE VALOR, configurado pelo gestor (governanca.gerenciar). Só nos tipos que têm
// valor (OS, compra, preço, reserva, autoaprovação). Ex.: compra até R$ 5.000 → 24 h; acima → 72 h. Sem faixa para o
// tipo (padrão), vale o prazo único do tipo, como antes. Coluna nova gov_settings.sla_faixas_json (só acrescenta).
migration('115_governanca_sla_faixas', (d) => {
  if (!d.prepare('PRAGMA table_info(gov_settings)').all().some((c) => c.name === 'sla_faixas_json')) d.exec("ALTER TABLE gov_settings ADD COLUMN sla_faixas_json TEXT NOT NULL DEFAULT '{}'");
});

// ========================================================================== 1) MINHAS DECISÕES (fila única)
/** Tipos de decisão que já existem nos módulos. `btn` = botão da barra que abre o módulo (a decisão é feita lá). */
export const DEC_TIPOS = {
  os: { label: 'OS de manutenção (orçamento)', perm: 'manutencao.aprovar', ver: ['manutencao.ver', 'manutencao.aprovar'], onde: 'Frota › Ordens de serviço', btn: '#btnFrota', alcada: true, sla: true },
  compra: { label: 'Compra (requisição com cotação)', perm: 'compras.aprovar', ver: ['compras.aprovar', 'compras.gerenciar'], onde: '📦 Compras › Requisições', btn: '#btnCompras', alcada: true, sla: true },
  orcamento: { label: 'Orçamento anual (versão)', perm: 'orcamento.aprovar', ver: ['orcamento.ver', 'orcamento.aprovar'], onde: '📊 Orçamento e BI › Versões', btn: '#btnOrc', alcada: true, soComRegra: true, sla: false },
  preco: { label: 'Sugestão de preço', perm: 'precos.aprovar', ver: ['precos.ver', 'precos.aprovar'], onde: '🦁 Comercial › 💡 Precificação', btn: '#btnCom', alcada: true, sla: true },
  ferias: { label: 'Férias', perm: 'rh.aprovar_ferias', ver: ['rh.ver', 'rh.aprovar_ferias'], onde: '👥 RH › Férias', btn: '#btnRh', sla: true },
  reserva: { label: 'Pedido de reserva', perm: 'reservas.aprovar', ver: ['reservas.aprovar'], onde: '🦁 Comercial › Pedidos de reserva', btn: '#btnCom', sla: true },
  documento: { label: 'Documento de cliente para conferir', perm: 'docs.validar', ver: ['docs.validar'], onde: '📇 Clientes › ficha do cliente › Documentos', btn: '#btnCrm', sla: true },
  fornecedor: { label: 'Fornecedor em análise', perm: 'fornecedores.aprovar', ver: ['fornecedores.aprovar'], onde: '📥 Solicitações › Fornecedores', btn: '#btnPortal', sla: true },
  // 122: adiantamento, reembolso e prestação de contas da equipe (src/fin-despesas.js, alçada despesa_equipe: 1 ou 2 etapas)
  despesa_equipe: { label: 'Despesa da equipe (adiantamento, reembolso, prestação de contas)', perm: 'financeiro.aprovar_despesas', ver: ['financeiro.ver', 'financeiro.aprovar_despesas'], onde: '🧾 Despesas › Para aprovar', btn: '#btnDesp', alcada: true, sla: true },
  autoaprovacao: { label: 'Autoaprovação para conferir', perm: ['diretoria.ver', 'governanca.alcadas'], ver: ['diretoria.ver', 'governanca.alcadas'], onde: '🏛️ Diretoria › Autoaprovações', btn: '#btnDir', sla: true },
};
const permOk = (actor, p) => (Array.isArray(p) ? p.some((x) => can(actor, x)) : can(actor, p));
const reqs = (list) => [...new Set((list || []).map(Number).filter(Boolean))];

/** Itens pendentes de cada tipo na empresa (sem filtrar por pessoa). `desde` = quando o pedido chegou para decisão. */
const PENDENTES = {
  os: (cid, actor) => (has('fleet_work_orders') ? ateTeto(500, db.prepare(`SELECT id, number, plate, total_cents, created_by, submitted_at, updated_at FROM fleet_work_orders
    WHERE company_id = ? AND status = 'orcamento'${vehicleScopeSql(scopeOf(actor, cid), 'vehicle_id')} ORDER BY id LIMIT 500`).all(cid))
    .map((w) => ({ ref_id: w.id, label: `OS-${String(w.number).padStart(5, '0')}${w.plate ? ` · ${w.plate}` : ''}`, valor_cents: w.total_cents, desde: w.submitted_at || w.updated_at, requesters: reqs([w.created_by]) })) : []),
  compra: (cid) => (has('purchases') ? ateTeto(500, db.prepare(`SELECT p.id, p.number, p.title, p.created_by, p.submitted_by, p.submitted_at, p.updated_at,
    (SELECT COALESCE(SUM(total_cents), 0) FROM purchase_items i WHERE i.purchase_id = p.id AND i.removed_at IS NULL) AS total
    FROM purchases p WHERE p.company_id = ? AND p.status = 'aguardando_aprovacao' ORDER BY p.id LIMIT 500`).all(cid))
    .map((p) => ({ ref_id: p.id, label: `RQ-${String(p.number).padStart(5, '0')} · ${p.title}`, valor_cents: p.total, desde: p.submitted_at || p.updated_at, requesters: reqs([p.created_by, p.submitted_by]) })) : []),
  orcamento: (cid) => (has('budgets') ? ateTeto(200, db.prepare(`SELECT b.id, b.year, b.version, b.name, b.created_by, b.updated_at,
    (SELECT COALESCE(SUM(l.amount_cents), 0) FROM budget_lines l JOIN fin_categories c ON c.id = l.category_id WHERE l.budget_id = b.id AND c.kind IN ('receita','despesa')) AS total
    FROM budgets b WHERE b.company_id = ? AND b.status = 'rascunho' ORDER BY b.id LIMIT 200`).all(cid)).filter((b) => b.total > 0)
    .map((b) => ({ ref_id: b.id, label: `Orçamento ${b.year} v${b.version} · ${b.name}`, valor_cents: b.total, desde: b.updated_at, requesters: reqs([b.created_by]) })) : []),
  preco: (cid) => (has('price_suggestions') ? ateTeto(200, db.prepare(`SELECT s.id, s.current_daily_cents, s.suggested_daily_cents, s.created_by, s.created_at, c.name FROM price_suggestions s
    JOIN vehicle_categories c ON c.id = s.category_id WHERE s.company_id = ? AND s.status = 'pendente' ORDER BY s.id LIMIT 200`).all(cid))
    .map((s) => ({ ref_id: s.id, label: `Diária de ${s.name}: ${brl(s.current_daily_cents) || '—'} → ${brl(s.suggested_daily_cents)}`, valor_cents: Math.abs((s.suggested_daily_cents || 0) - (s.current_daily_cents || 0)), desde: s.created_at, requesters: reqs([s.created_by]) })) : []),
  ferias: (cid, actor) => {
    if (!has('hr_leaves')) return [];
    const scope = scopeOf(actor, cid);
    const unitSql = scope ? (scope.length ? ` AND e.unit_id IN (${scope.map(Number).filter(Boolean).join(',') || 0})` : ' AND 0') : '';
    return ateTeto(500, db.prepare(`SELECT l.id, l.start_date, l.end_date, l.days, l.created_by, l.created_at, e.name, e.user_id FROM hr_leaves l JOIN hr_employees e ON e.id = l.employee_id
      WHERE l.company_id = ? AND l.kind = 'ferias' AND l.status = 'solicitada'${unitSql} ORDER BY l.id LIMIT 500`).all(cid))
      .map((l) => ({ ref_id: l.id, label: `Férias de ${l.name}: ${brDate(l.start_date)} a ${brDate(l.end_date)} (${l.days} dias)`, valor_cents: null, desde: l.created_at, requesters: reqs([l.created_by, l.user_id]), own_user: l.user_id || null }));
  },
  reserva: (cid) => (has('reservation_requests') ? ateTeto(500, db.prepare(`SELECT id, code, customer_name, total_cents, created_by_type, created_by_id, created_at FROM reservation_requests
    WHERE company_id = ? AND status IN ('solicitada','em_analise') ORDER BY id LIMIT 500`).all(cid))
    .map((r) => ({ ref_id: r.id, label: `${r.code} · ${r.customer_name}`, valor_cents: r.total_cents, desde: r.created_at, requesters: r.created_by_type === 'user' ? reqs([r.created_by_id]) : [] })) : []),
  documento: (cid) => (has('customer_documents') ? ateTeto(500, db.prepare(`SELECT d.id, d.type, d.created_at, d.uploaded_by, c.name FROM customer_documents d JOIN customers c ON c.id = d.customer_id
    WHERE d.company_id = ? AND d.status IN ('recebido','em_validacao') AND d.file IS NOT NULL ORDER BY d.id LIMIT 500`).all(cid))
    .map((x) => ({ ref_id: x.id, label: `${DOC_TYPES[x.type] || 'Documento'} · ${x.name}`, valor_cents: null, desde: x.created_at, requesters: reqs([x.uploaded_by]) })) : []),
  fornecedor: (cid) => (has('suppliers') ? ateTeto(500, db.prepare("SELECT id, name, created_at FROM suppliers WHERE company_id = ? AND status = 'em_analise' ORDER BY id LIMIT 500").all(cid))
    .map((s) => ({ ref_id: s.id, label: s.name, valor_cents: null, desde: s.created_at, requesters: [] })) : []),
  // 122: chegou para decisão no último envio (pedido) ou no envio da prestação de contas
  despesa_equipe: (cid) => (has('fin_expense_requests') ? ateTeto(500, db.prepare(`SELECT r.id, r.number, r.kind, r.purpose, r.status, r.amount_cents, r.prestacao_cents, r.user_id, r.created_by, r.updated_at, r.prestacao_sent_at,
    (SELECT MAX(a.at) FROM audit_log a WHERE a.company_id = r.company_id AND a.entity = 'fin_expense_request' AND a.entity_id = CAST(r.id AS TEXT) AND a.action = 'despesas.enviada') AS enviada_at
    FROM fin_expense_requests r WHERE r.company_id = ? AND r.status IN ('solicitado','prestacao') ORDER BY r.id LIMIT 500`).all(cid))
    .map((x) => ({ ref_id: x.id, label: `${x.number} · ${x.status === 'prestacao' ? 'Prestação de contas' : x.kind === 'adiantamento' ? 'Adiantamento' : 'Reembolso'} · ${x.purpose}`.slice(0, 160),
      valor_cents: x.status === 'prestacao' ? x.prestacao_cents : x.amount_cents, desde: x.status === 'prestacao' ? x.prestacao_sent_at || x.updated_at : x.enviada_at || x.updated_at,
      requesters: reqs([x.user_id, x.created_by]), own_user: x.user_id })) : []),
  autoaprovacao: (cid, actor) => (has('alc_decisions') ? ateTeto(500, listAutoaprovacoes(cid, actor, { pendentes: true, limit: 500 }))
    .map((a) => ({ ref_id: a.id, label: `${a.tipo_label}: ${a.label || `#${a.ref_id}`} (${a.user_name || '—'})`, valor_cents: a.valor_cents, desde: a.at, requesters: reqs([a.user_id]) })) : []),
};

function slaConfig(cid) {
  const row = db.prepare('SELECT sla_json FROM gov_settings WHERE company_id = ?').get(cid);
  try { const o = JSON.parse(row?.sla_json || '{}') || {}; return Object.fromEntries(Object.entries(o).filter(([k, v]) => DEC_TIPOS[k]?.sla && Number(v) > 0).map(([k, v]) => [k, Number(v)])); } catch { return {}; }
}
/** 115: tipos em que a faixa de valor faz sentido (o pedido tem valor). */
export const SLA_FAIXA_TIPOS = ['os', 'compra', 'preco', 'reserva', 'autoaprovacao', 'despesa_equipe']; // 122: despesa da equipe
/** 115: faixas salvas { tipo: [{ ate_cents | null (acima), horas }] }, em ordem crescente. Vazio = sem faixas. */
function slaFaixas(cid) {
  let o = {};
  try { o = JSON.parse(db.prepare('SELECT sla_faixas_json FROM gov_settings WHERE company_id = ?').pluck().get(cid) || '{}') || {}; } catch { o = {}; }
  return Object.fromEntries(Object.entries(o).filter(([k, v]) => SLA_FAIXA_TIPOS.includes(k) && Array.isArray(v) && v.length));
}
/**
 * 115: prazo (horas) do pedido: com faixas no tipo e valor conhecido, a primeira faixa em que o valor cabe (≤ "até";
 * a faixa sem "até" pega o resto); sem faixa que sirva ou sem valor, o prazo único do tipo (como antes).
 */
export function slaHorasPara(sla, faixas, tipo, valorCents) {
  const fx = faixas?.[tipo];
  if (fx?.length && valorCents != null) {
    const hit = fx.find((f) => f.ate_cents == null || Number(valorCents) <= f.ate_cents);
    if (hit) return hit.horas;
  }
  return sla?.[tipo] || null;
}
/** Situação do prazo de um pedido: sem_sla | no_prazo | vencendo (75% do prazo) | estourado. */
export function slaStatus(desde, horas, t = now(), cal = null) {
  if (!horas || !desde) return 'sem_sla';
  const idade = cal ? cal.minutesBetween(desde, t) * 60 : t - desde;
  if (idade > horas * 3600) return 'estourado';
  if (idade >= horas * 3600 * 0.75) return 'vencendo';
  return 'no_prazo';
}
/** 108: calendário de horas úteis quando a opção da Governança está ligada e o expediente salvo; senão null (tempo corrido). */
const slaCal = (cid) => calendarIfOn(cid, 'horas_uteis_governanca_sla');
const ageSec = (cal, a, b) => (cal ? cal.minutesBetween(a, b) * 60 : b - a);
const soleActiveAdmin = (cid) => db.prepare("SELECT COUNT(*) FROM users WHERE company_id = ? AND active = 1 AND (role = 'admin' OR is_superadmin = 1)").pluck().get(cid) <= 1;

/**
 * Fila "aguardando a MINHA decisão". Só lista: a decisão é feita no módulo.
 *  - Tipos com alçada (OS, compra, orçamento, preço): com regra para o valor, só entra se a etapa da vez é minha
 *    (myQueue das alçadas); sem regra, entra para quem tem a permissão de aprovar do módulo, menos para quem pediu
 *    (segregação 078; administrador vê, marcado "você pediu"). Orçamento sem regra não entra (a versão em rascunho
 *    não tem "envio para aprovação").
 *  - Demais tipos: quem tem a permissão de decidir do módulo; "você pediu" é só um aviso.
 */
export function minhasDecisoes(cid, actor, { tipo = '' } = {}) {
  const u = human(actor);
  const sla = slaConfig(cid);
  const faixas = slaFaixas(cid); // 115
  const cal = Object.keys(sla).length || Object.keys(faixas).length ? slaCal(cid) : null;
  const admin = isAdmin(u);
  let fila = null; // myQueue das alçadas, calculada uma vez
  const cortadas = []; // 221 (P-219a): tipos cuja consulta de pendentes veio cheia (teto por origem)
  const queueKeys = () => { if (!fila) { try { const mq = myQueue(cid, actor); fila = new Set(mq.map((q) => `${q.tipo}:${q.ref_id}`)); fila.tipos = tetoDe(mq).tipos || []; } catch { fila = new Set(); } } return fila; };
  const t = now();
  const out = [];
  for (const [k, T] of Object.entries(DEC_TIPOS)) {
    if (tipo && tipo !== k) continue;
    if (!permOk(actor, T.perm)) continue;
    let itens = [];
    try { const o = observarCortes(() => PENDENTES[k](cid, actor) || []); itens = o.valor; if (o.cortes.length) cortadas.push(T.label); } catch (err) { console.error(`Governança (decisões/${k}):`, err.message); continue; }
    for (const it of itens) {
      const voce = it.requesters.includes(Number(u.id));
      if (T.alcada) {
        const rule = ruleFor(cid, k, it.valor_cents || 0);
        if (rule) { if (!queueKeys().has(`${k}:${it.ref_id}`)) continue; }
        else if (T.soComRegra) continue;
        else if (voce && !admin) continue;
      }
      if (k === 'autoaprovacao' && voce && !soleActiveAdmin(cid)) continue; // quem se autoaprovou não confere a própria
      if (it.own_user && Number(it.own_user) === Number(u.id) && !admin) continue; // 120/122: as próprias férias e a própria despesa não são decisão sua
      const horas = slaHorasPara(sla, faixas, k, it.valor_cents ?? null); // 115: faixa de valor (sem faixas = prazo do tipo)
      out.push({ tipo: k, tipo_label: T.label, onde: T.onde, btn: T.btn, ref_id: it.ref_id, label: it.label, valor_cents: it.valor_cents ?? null,
        desde: it.desde || null, idade_horas: it.desde ? Math.max(0, Math.round((ageSec(cal, it.desde, t) / 3600) * 10) / 10) : null,
        sla_horas: horas, sla_status: slaStatus(it.desde, horas, t, cal), voce_pediu: voce, ...(cal ? { horas_uteis: true } : {}) });
    }
  }
  const ord = { estourado: 0, vencendo: 1, no_prazo: 2, sem_sla: 3 };
  out.sort((a, b) => ord[a.sla_status] - ord[b.sla_status] || (a.desde || 0) - (b.desde || 0));
  // 221 (P-219a): cada origem traz no máximo 500 pendentes (os mais antigos); se alguma veio cheia, a fila pode estar incompleta
  return marcarFila(out, [...cortadas, ...(fila?.tipos || []).filter((k) => !tipo || k === tipo).map((k) => DEC_TIPOS[k]?.label || k)], 500);
}

// ========================================================================== 2) SLA DAS APROVAÇÕES
/** Pedidos DECIDIDOS no período: { a: quando chegou, b: quando foi decidido }. */
const DECIDIDOS = {
  os: (cid, f, t) => (has('fleet_work_orders') ? db.prepare(`SELECT submitted_at AS a, COALESCE(approved_at, rejected_at) AS b, total_cents AS v FROM fleet_work_orders
    WHERE company_id = ? AND submitted_at IS NOT NULL AND COALESCE(approved_at, rejected_at) BETWEEN ? AND ?`).all(cid, f, t) : []),
  compra: (cid, f, t) => (has('purchases') ? db.prepare(`SELECT submitted_at AS a, COALESCE(approved_at, rejected_at) AS b,
    (SELECT COALESCE(SUM(total_cents), 0) FROM purchase_items i WHERE i.purchase_id = purchases.id AND i.removed_at IS NULL) AS v FROM purchases
    WHERE company_id = ? AND submitted_at IS NOT NULL AND COALESCE(approved_at, rejected_at) BETWEEN ? AND ?`).all(cid, f, t) : []),
  preco: (cid, f, t) => (has('price_suggestions') ? db.prepare("SELECT created_at AS a, decided_at AS b, ABS(COALESCE(suggested_daily_cents, 0) - COALESCE(current_daily_cents, 0)) AS v FROM price_suggestions WHERE company_id = ? AND status IN ('aceita','rejeitada') AND decided_at BETWEEN ? AND ?").all(cid, f, t) : []),
  ferias: (cid, f, t) => (has('hr_leaves') ? db.prepare(`SELECT created_at AS a, COALESCE(approved_at, rejected_at) AS b FROM hr_leaves
    WHERE company_id = ? AND kind = 'ferias' AND COALESCE(approved_at, rejected_at) BETWEEN ? AND ?`).all(cid, f, t) : []),
  reserva: (cid, f, t) => (has('reservation_events') ? db.prepare(`SELECT r.created_at AS a, MIN(e.at) AS b, r.total_cents AS v FROM reservation_requests r JOIN reservation_events e ON e.request_id = r.id
    WHERE r.company_id = ? AND e.to_status IN ('aprovada','rejeitada') GROUP BY r.id HAVING MIN(e.at) BETWEEN ? AND ?`).all(cid, f, t) : []),
  documento: (cid, f, t) => (has('customer_documents') ? db.prepare("SELECT created_at AS a, reviewed_at AS b FROM customer_documents WHERE company_id = ? AND status IN ('aprovado','recusado') AND reviewed_at BETWEEN ? AND ?").all(cid, f, t) : []),
  fornecedor: (cid, f, t) => (has('suppliers') ? db.prepare("SELECT created_at AS a, reviewed_at AS b FROM suppliers WHERE company_id = ? AND status IN ('aprovado','reprovado','bloqueado') AND reviewed_at BETWEEN ? AND ?").all(cid, f, t) : []),
  // 122: cada decisão (aprovada/reprovada, pedido ou prestação), contada do envio imediatamente anterior
  despesa_equipe: (cid, f, t) => (has('fin_expense_requests') ? db.prepare(`SELECT d.at AS b,
    (SELECT MAX(s.at) FROM audit_log s WHERE s.company_id = d.company_id AND s.entity = 'fin_expense_request' AND s.entity_id = d.entity_id
      AND s.action = CASE WHEN d.action LIKE 'despesas.prestacao%' THEN 'despesas.prestacao_enviada' ELSE 'despesas.enviada' END AND s.at <= d.at) AS a,
    CASE WHEN d.action LIKE 'despesas.prestacao%' THEN r.prestacao_cents ELSE r.amount_cents END AS v
    FROM audit_log d LEFT JOIN fin_expense_requests r ON r.id = CAST(d.entity_id AS INTEGER) AND r.company_id = d.company_id
    WHERE d.company_id = ? AND d.entity = 'fin_expense_request' AND d.action IN ('despesas.aprovada','despesas.reprovada','despesas.prestacao_aprovada','despesas.prestacao_devolvida') AND d.at BETWEEN ? AND ?`).all(cid, f, t) : []),
  autoaprovacao: (cid, f, t) => (has('alc_decisions') ? db.prepare('SELECT at AS a, conferida_at AS b, valor_cents AS v FROM alc_decisions WHERE company_id = ? AND autoaprovada = 1 AND conferida_at BETWEEN ? AND ?').all(cid, f, t) : []),
};
const dayStart = (iso) => Math.floor(Date.parse(`${iso}T00:00:00-04:00`) / 1000); // Cuiabá (UTC−4)

/** Indicadores de SLA do período (padrão: últimos 30 dias). Cada tipo exige também a permissão do módulo. */
export function slaIndicadores(cid, actor, { from = '', to = '' } = {}) {
  viewer(actor);
  const ate = isoDate(to) || hoje();
  const de = isoDate(from) || addDays(ate, -29);
  if (de > ate) throw fail('PERIODO_INVALIDO', 'A data inicial é depois da final');
  if (addDays(de, 366) < ate) throw fail('PERIODO_INVALIDO', 'Período de no máximo 1 ano');
  const f = dayStart(de); const t = dayStart(addDays(ate, 1)) - 1;
  const sla = slaConfig(cid);
  const faixas = slaFaixas(cid); // 115
  const cal = slaCal(cid);
  const agora = now();
  const tipos = [];
  for (const [k, T] of Object.entries(DEC_TIPOS)) {
    if (!T.sla) { tipos.push({ tipo: k, tipo_label: T.label, permitido: true, aplica: false, nota: 'Sem SLA: a versão do orçamento não tem "envio para aprovação" no sistema.' }); continue; }
    if (!T.ver.some((p) => can(actor, p))) { tipos.push({ tipo: k, tipo_label: T.label, permitido: false, aplica: true }); continue; }
    let dec = []; let pend = [];
    try { dec = DECIDIDOS[k](cid, f, t).filter((r) => r.a && r.b && r.b >= r.a); } catch (err) { console.error(`Governança (SLA/${k}):`, err.message); }
    try { pend = k === 'autoaprovacao' ? (has('alc_decisions') ? db.prepare('SELECT at AS desde, valor_cents FROM alc_decisions WHERE company_id = ? AND autoaprovada = 1 AND conferida_at IS NULL').all(cid) : []) : PENDENTES[k](cid, actor); } catch (err) { console.error(`Governança (SLA pend/${k}):`, err.message); }
    const horas = sla[k] || null;
    const fx = faixas[k] || null; // 115: com faixas, cada pedido tem o prazo da sua faixa de valor
    const dur = dec.map((r) => ageSec(cal, r.a, r.b) / 3600).sort((x, y) => x - y);
    const med = dur.length ? dur.reduce((s, x) => s + x, 0) / dur.length : null;
    const mediana = dur.length ? (dur.length % 2 ? dur[(dur.length - 1) / 2] : (dur[dur.length / 2 - 1] + dur[dur.length / 2]) / 2) : null;
    const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
    const idades = pend.filter((p) => p.desde).map((p) => ageSec(cal, p.desde, agora) / 3600);
    if (fx) {
      const decH = dec.map((r) => ({ d: ageSec(cal, r.a, r.b) / 3600, h: slaHorasPara(sla, faixas, k, r.v ?? null) })).filter((x) => x.h);
      const pendH = pend.filter((p) => p.desde).map((p) => ({ i: ageSec(cal, p.desde, agora) / 3600, h: slaHorasPara(sla, faixas, k, p.valor_cents ?? null) })).filter((x) => x.h);
      const noP = decH.filter((x) => x.d <= x.h).length;
      tipos.push({ tipo: k, tipo_label: T.label, permitido: true, aplica: true, sla_horas: horas, sla_faixas: fx, decididos_com_prazo: decH.length,
        decididos: dur.length, tempo_medio_horas: r1(med), mediana_horas: r1(mediana), no_prazo: noP, pct_no_prazo: decH.length ? Math.round((noP / decH.length) * 1000) / 10 : null,
        pendentes: pend.length, pendentes_fora_do_prazo: pendH.filter((x) => x.i > x.h).length, mais_antigo_horas: idades.length ? r1(Math.max(...idades)) : null });
      continue;
    }
    const noPrazo = horas ? dur.filter((x) => x <= horas).length : null;
    tipos.push({ tipo: k, tipo_label: T.label, permitido: true, aplica: true, sla_horas: horas,
      decididos: dur.length, tempo_medio_horas: r1(med), mediana_horas: r1(mediana), no_prazo: noPrazo, pct_no_prazo: horas && dur.length ? Math.round((noPrazo / dur.length) * 1000) / 10 : null,
      pendentes: pend.length, pendentes_fora_do_prazo: horas ? idades.filter((x) => x > horas).length : null, mais_antigo_horas: idades.length ? r1(Math.max(...idades)) : null });
  }
  const vis = tipos.filter((x) => x.permitido && x.aplica);
  const comSla = vis.filter((x) => (x.sla_faixas ? x.decididos_com_prazo : x.sla_horas && x.decididos)); // 115: com faixas, só os pedidos com prazo
  const totDec = comSla.reduce((s, x) => s + (x.sla_faixas ? x.decididos_com_prazo : x.decididos), 0);
  return { de, ate, tipos, sla: sla, pode_configurar: canManage(actor), ...(Object.keys(faixas).length ? { sla_faixas: faixas } : {}),
    total: { decididos: vis.reduce((s, x) => s + x.decididos, 0), pendentes: vis.reduce((s, x) => s + x.pendentes, 0), pendentes_fora_do_prazo: vis.reduce((s, x) => s + (x.pendentes_fora_do_prazo || 0), 0),
      pct_no_prazo: totDec ? Math.round((comSla.reduce((s, x) => s + x.no_prazo, 0) / totDec) * 1000) / 10 : null },
    horas_uteis: !!cal,
    nota: cal ? 'Horas ÚTEIS (só o expediente da empresa, sem fins de semana nem feriados cadastrados — opção ligada em Empresas › Horas úteis). Na OS e na compra conta do último envio para aprovação até a decisão; nos demais, da chegada do pedido até a decisão.'
      : 'Tempo corrido (24 h por dia, sem descontar noites, fins de semana e feriados). Na OS e na compra conta do último envio para aprovação até a decisão; nos demais, da chegada do pedido até a decisão.' };
}
export function salvarSla(cid, actor, b = {}) {
  const u = manager(actor);
  const antes = slaConfig(cid);
  const faixasAntes = slaFaixas(cid);
  const novo = {};
  // 115: { faixas } sozinho muda só as faixas; { sla } sozinho (tela de sempre) muda só os prazos únicos
  const slaIn = b.sla !== undefined ? b.sla : b.faixas !== undefined ? null : b;
  if (slaIn === null) Object.assign(novo, antes);
  for (const [k, v] of Object.entries(slaIn || {})) {
    if (!DEC_TIPOS[k]?.sla) continue;
    if (v === '' || v == null || Number(v) === 0) continue;
    const n = Number(String(v).replace(',', '.'));
    if (!Number.isFinite(n) || n < 1 || n > 2160) throw fail('SLA_INVALIDO', `${DEC_TIPOS[k].label}: prazo entre 1 e 2160 horas (90 dias)`);
    novo[k] = Math.round(n);
  }
  const faixas = b.faixas !== undefined ? limparFaixas(b.faixas) : faixasAntes;
  db.prepare(`INSERT INTO gov_settings (company_id, sla_json, sla_faixas_json, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(company_id) DO UPDATE SET sla_json = excluded.sla_json, sla_faixas_json = excluded.sla_faixas_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).run(cid, JSON.stringify(novo), JSON.stringify(faixas), u.id, now());
  audit(cid, who(u), 'governanca.sla_ajustado', 'gov_settings', cid, { antes, depois: novo, ...(b.faixas !== undefined ? { faixas_antes: faixasAntes, faixas_depois: faixas } : {}) });
  return { sla: novo, sla_faixas: faixas };
}
/** Valor em reais ("5.000,00", "5000", 5000) → centavos; vazio → null (faixa "acima"). */
function reaisCents(v, label) {
  if (v === '' || v == null) return null;
  let s = String(v).trim().replace(/[R$\s]/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0 || n > 1e9) throw fail('FAIXA_INVALIDA', `${label}: valor "até" inválido`);
  return Math.round(n * 100);
}
/**
 * 115: valida as faixas { tipo: [{ ate (R$) | ate_cents, horas }] }: só tipos com valor; até 6 faixas; horas de 1 a 2160;
 * "até" crescente e sem repetir; no máximo uma faixa sem "até" (a de cima, vai para o fim). Tipo sem faixas = sai.
 */
function limparFaixas(raw) {
  const out = {};
  for (const [k, list] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
    if (!SLA_FAIXA_TIPOS.includes(k) || !Array.isArray(list)) continue;
    const label = DEC_TIPOS[k].label;
    const fx = [];
    for (const f of list) {
      const hv = f?.horas;
      const ateRaw = f?.ate_cents !== undefined && f?.ate_cents !== null && f?.ate_cents !== '' ? Number(f.ate_cents) / 100 : f?.ate;
      if ((hv === '' || hv == null) && (ateRaw === '' || ateRaw == null)) continue; // linha vazia da tela
      const h = Number(String(hv ?? '').replace(',', '.'));
      if (!Number.isFinite(h) || h < 1 || h > 2160) throw fail('FAIXA_INVALIDA', `${label}: prazo da faixa entre 1 e 2160 horas`);
      fx.push({ ate_cents: reaisCents(ateRaw, label), horas: Math.round(h) });
    }
    if (!fx.length) continue;
    if (fx.length > 6) throw fail('FAIXA_INVALIDA', `${label}: no máximo 6 faixas`);
    if (fx.filter((f) => f.ate_cents == null).length > 1) throw fail('FAIXA_INVALIDA', `${label}: só uma faixa pode ficar sem "até" (a de cima)`);
    fx.sort((a, b) => (a.ate_cents ?? Infinity) - (b.ate_cents ?? Infinity));
    for (let i = 1; i < fx.length; i++) if (fx[i].ate_cents != null && fx[i].ate_cents === fx[i - 1].ate_cents) throw fail('FAIXA_INVALIDA', `${label}: duas faixas com o mesmo "até"`);
    out[k] = fx;
  }
  return out;
}

// ========================================================================== 3) REUNIÕES E ATAS
export const KINDS = { diretoria: 'Reunião de diretoria', socios: 'Reunião/assembleia de sócios', conselho: 'Conselho', comite: 'Comitê', outra: 'Outra' };
const M_STATUS = { agendada: 'Agendada', realizada: 'Realizada (ata em elaboração)', ata_aprovada: 'Ata aprovada', cancelada: 'Cancelada' };
const meetingRow = (cid, id) => {
  const m = db.prepare('SELECT * FROM gov_meetings WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!m) throw fail('NAO_ENCONTRADO', 'Reunião não encontrada', 404);
  return m;
};
const isParticipant = (m, u) => idsOf(m.participant_ids).includes(Number(u.id));
function canSeeMeeting(actor, m) { return canSee(actor) || isParticipant(m, actor.user); }
export function ataHash(m) {
  const h = crypto.createHash('sha256');
  h.update(JSON.stringify([m.company_id, m.number, m.kind, m.title, m.date, m.time || '', m.location || '', idsOf(m.participant_ids), m.externos || '', m.pauta || '', m.ata || '']));
  return h.digest('hex');
}
function cleanMeeting(cid, b, cur = {}) {
  const v = {};
  const pick = (k) => b[k] !== undefined;
  if (pick('title') || !cur.id) { v.title = txt(b.title, 200); if (!v.title) throw fail('TITULO', 'Informe o título da reunião'); }
  if (pick('kind') || !cur.id) { v.kind = b.kind || 'diretoria'; if (!KINDS[v.kind]) throw fail('TIPO_INVALIDO', 'Tipo de reunião inválido'); }
  if (pick('date') || !cur.id) { v.date = isoDate(b.date); if (!v.date) throw fail('DATA', 'Data inválida (AAAA-MM-DD ou DD/MM/AAAA)'); }
  if (pick('time')) { v.time = txt(b.time, 5); if (v.time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.time)) throw fail('HORA', 'Horário inválido (HH:MM)'); }
  if (pick('location')) v.location = txt(b.location, 200);
  if (pick('entity_id')) v.entity_id = validEntity(cid, b.entity_id);
  if (pick('participant_ids')) {
    const ids = (Array.isArray(b.participant_ids) ? b.participant_ids : String(b.participant_ids || '').split(',')).map(Number).filter(Boolean);
    v.participant_ids = JSON.stringify([...new Set(ids.map((id) => validUser(cid, id, 'Participante')))]);
  }
  if (pick('externos')) v.externos = txt(b.externos, 1000);
  if (pick('pauta')) v.pauta = b.pauta ? String(b.pauta).slice(0, 8000).trim() || null : null;
  if (pick('ata')) v.ata = b.ata ? String(b.ata).slice(0, 50000).trim() || null : null;
  if (pick('status')) { if (!['agendada', 'realizada'].includes(b.status)) throw fail('SITUACAO_INVALIDA', 'Situação inválida (agendada ou realizada; aprovar a ata e cancelar têm botão próprio)'); v.status = b.status; }
  return v;
}
function meetingOut(cid, m, actor, full = false) {
  const ids = idsOf(m.participant_ids);
  const out = { ...m, code: code('RE', m.number), kind_label: KINDS[m.kind], status_label: M_STATUS[m.status], participant_ids: ids,
    participantes: ids.map((id) => ({ id, name: userName(id) })), entity_name: entityName(m.entity_id), approved_by_name: userName(m.approved_by),
    deliberacoes: db.prepare("SELECT COUNT(*) FROM gov_actions WHERE meeting_id = ? AND company_id = ? AND status != 'cancelada'").pluck().get(m.id, cid),
    deliberacoes_abertas: db.prepare("SELECT COUNT(*) FROM gov_actions WHERE meeting_id = ? AND company_id = ? AND status IN ('aberta','andamento')").pluck().get(m.id, cid),
    pode_editar: canManage(actor) && ['agendada', 'realizada'].includes(m.status), sou_participante: ids.includes(Number(actor.user.id)) };
  if (!full) { delete out.ata; delete out.pauta; return out; }
  const acks = db.prepare('SELECT a.user_id, a.at, a.ata_hash, u.name FROM gov_meeting_acks a LEFT JOIN users u ON u.id = a.user_id WHERE a.meeting_id = ? AND a.company_id = ?').all(m.id, cid);
  out.ciencias = ids.map((id) => { const a = acks.find((x) => x.user_id === id); return { user_id: id, name: userName(id), at: a?.at || null, valida: !!a && a.ata_hash === m.ata_hash }; });
  out.minha_ciencia_pendente = m.status === 'ata_aprovada' && out.sou_participante && !out.ciencias.find((c) => c.user_id === Number(actor.user.id))?.valida;
  out.hash_confere = m.status === 'ata_aprovada' ? ataHash(m) === m.ata_hash : null;
  out.historico = eventsOf(cid, 'reuniao', m.id);
  out.retificacoes = out.historico.filter((e) => e.action === 'retificacao');
  out.acoes = db.prepare('SELECT * FROM gov_actions WHERE meeting_id = ? AND company_id = ? ORDER BY number').all(m.id, cid).map((a) => actionOut(cid, a, actor));
  return out;
}
export function listMeetings(cid, actor, { status = '', ano = '', q = '', de = '', ate = '' } = {}) {
  const u = human(actor);
  const where = ['company_id = ?']; const args = [cid];
  if (status) { where.push('status = ?'); args.push(String(status)); }
  if (/^\d{4}$/.test(String(ano))) { where.push("substr(date, 1, 4) = ?"); args.push(String(ano)); }
  // 220 (P-219b): procura (título, local ou pauta, sem acento; ou o número — "RE-0012" e "12" acham a mesma) e período pela data
  // da reunião — a lista para nas 500 de data mais recente e a tela não tinha como chegar às demais.
  const s220 = String(q ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (s220) {
    const sa = contemSemAcento(['title', 'location', 'pauta'], s220);
    const n = /^(?:re-?)?0*(\d{1,9})$/i.exec(s220);
    where.push(`(${sa.sql}${n ? ' OR number = ?' : ''})`); args.push(...sa.args, ...(n ? [Number(n[1])] : []));
  }
  if (isoDate(de)) { where.push('date >= ?'); args.push(isoDate(de)); }
  if (isoDate(ate)) { where.push('date <= ?'); args.push(isoDate(ate)); }
  const brutas = comTeto(`SELECT * FROM gov_meetings WHERE ${where.join(' AND ')} ORDER BY date DESC, id DESC`, args, 500); // 219 (P-215a)
  const rows = canSee(actor) ? brutas : brutas.filter((m) => isParticipant(m, u));
  return levarTeto(brutas, rows.map((m) => meetingOut(cid, m, actor)));
}
export function meetingDetail(cid, actor, id) {
  human(actor);
  const m = meetingRow(cid, id);
  if (!canSeeMeeting(actor, m)) throw fail('NAO_ENCONTRADO', 'Reunião não encontrada', 404);
  return meetingOut(cid, m, actor, true);
}
export function createMeeting(cid, actor, b = {}) {
  const u = manager(actor);
  const v = cleanMeeting(cid, b);
  const t = now();
  const id = db.transaction(() => Number(db.prepare(`INSERT INTO gov_meetings (company_id, number, kind, title, entity_id, date, time, location, participant_ids, externos, pauta, ata, status, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, nextNumber('gov_meetings', cid), v.kind, v.title, v.entity_id ?? null, v.date, v.time ?? null, v.location ?? null,
    v.participant_ids ?? '[]', v.externos ?? null, v.pauta ?? null, v.ata ?? null, v.status || 'agendada', u.id, t, t).lastInsertRowid))();
  log(cid, 'reuniao', id, u.id, 'criada');
  audit(cid, who(u), 'governanca.reuniao_criada', 'gov_meeting', id, { titulo: v.title, data: v.date });
  return meetingDetail(cid, actor, id);
}
export function updateMeeting(cid, actor, id, b = {}) {
  const u = manager(actor);
  const m = meetingRow(cid, id);
  if (!['agendada', 'realizada'].includes(m.status)) throw fail('ATA_TRAVADA', m.status === 'ata_aprovada' ? 'A ata já foi aprovada e está travada. Use "Retificar" para registrar uma correção.' : 'Reunião cancelada', 409);
  if (b.updated_at != null && b.updated_at !== '' && Number(b.updated_at) !== m.updated_at) throw fail('MUDOU', 'A reunião foi alterada por outra pessoa depois que você abriu. Recarregue e confira.', 409);
  const v = cleanMeeting(cid, b, m);
  const keys = Object.keys(v);
  if (!keys.length) return meetingDetail(cid, actor, id);
  db.prepare(`UPDATE gov_meetings SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => v[k]), now(), m.id);
  log(cid, 'reuniao', m.id, u.id, 'alterada', keys.join(', '));
  audit(cid, who(u), 'governanca.reuniao_alterada', 'gov_meeting', m.id, { campos: keys });
  return meetingDetail(cid, actor, id);
}
/** Aprova a ata: exige reunião realizada e ata escrita. Trava o texto e grava o hash (SHA-256). */
export function approveAta(cid, actor, id, b = {}) {
  const u = manager(actor);
  const m = meetingRow(cid, id);
  if (m.status !== 'realizada') throw fail('SITUACAO_INVALIDA', m.status === 'ata_aprovada' ? 'A ata já está aprovada' : 'Marque a reunião como realizada antes de aprovar a ata', 409);
  if (!m.ata || m.ata.trim().length < 10) throw fail('SEM_ATA', 'Escreva a ata antes de aprovar');
  if (b.updated_at != null && b.updated_at !== '' && Number(b.updated_at) !== m.updated_at) throw fail('MUDOU', 'A ata mudou depois que você abriu. Leia de novo antes de aprovar.', 409);
  const hash = ataHash(m); const t = now();
  db.prepare("UPDATE gov_meetings SET status = 'ata_aprovada', ata_hash = ?, approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?").run(hash, u.id, t, t, m.id);
  log(cid, 'reuniao', m.id, u.id, 'ata_aprovada', `hash ${hash.slice(0, 16)}`);
  audit(cid, who(u), 'governanca.ata_aprovada', 'gov_meeting', m.id, { hash });
  return meetingDetail(cid, actor, id);
}
/** Retificação depois da ata aprovada: não muda o texto travado; fica registrada junto, com quem e quando. */
export function retifyAta(cid, actor, id, b = {}) {
  const u = manager(actor);
  const m = meetingRow(cid, id);
  if (m.status !== 'ata_aprovada') throw fail('SITUACAO_INVALIDA', 'Retificação só depois da ata aprovada (antes disso, edite a ata)', 409);
  const texto = txt(b.texto, 4000);
  if (!texto || texto.length < 5) throw fail('SEM_TEXTO', 'Escreva a retificação');
  log(cid, 'reuniao', m.id, u.id, 'retificacao', texto);
  audit(cid, who(u), 'governanca.ata_retificada', 'gov_meeting', m.id, null);
  return meetingDetail(cid, actor, id);
}
export function cancelMeeting(cid, actor, id, b = {}) {
  const u = manager(actor);
  const m = meetingRow(cid, id);
  if (!['agendada', 'realizada'].includes(m.status)) throw fail('SITUACAO_INVALIDA', 'Esta reunião não pode ser cancelada (ata aprovada ou já cancelada)', 409);
  const motivo = txt(b.motivo, 500);
  if (!motivo) throw fail('SEM_MOTIVO', 'Informe o motivo do cancelamento');
  const t = now();
  db.prepare("UPDATE gov_meetings SET status = 'cancelada', cancel_reason = ?, canceled_by = ?, canceled_at = ?, updated_at = ? WHERE id = ?").run(motivo, u.id, t, t, m.id);
  log(cid, 'reuniao', m.id, u.id, 'cancelada', motivo);
  audit(cid, who(u), 'governanca.reuniao_cancelada', 'gov_meeting', m.id, { motivo });
  return meetingDetail(cid, actor, id);
}
/** Ciência do participante na ata aprovada (cada um por si; vale para o hash da ata). */
export function ackMeeting(cid, actor, id) {
  const u = human(actor);
  const m = meetingRow(cid, id);
  if (!isParticipant(m, u)) throw fail(canSee(actor) ? 'NAO_PARTICIPANTE' : 'NAO_ENCONTRADO', canSee(actor) ? 'Só os participantes registram ciência da ata' : 'Reunião não encontrada', canSee(actor) ? 403 : 404);
  if (m.status !== 'ata_aprovada') throw fail('SITUACAO_INVALIDA', 'A ciência é registrada depois que a ata for aprovada', 409);
  db.prepare(`INSERT INTO gov_meeting_acks (company_id, meeting_id, user_id, ata_hash, at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(meeting_id, user_id) DO UPDATE SET ata_hash = excluded.ata_hash, at = excluded.at`).run(cid, m.id, u.id, m.ata_hash, now());
  log(cid, 'reuniao', m.id, u.id, 'ciencia');
  audit(cid, who(u), 'governanca.ata_ciencia', 'gov_meeting', m.id, { hash: m.ata_hash });
  return meetingDetail(cid, actor, id);
}

// ========================================================================== 4) PLANO DE AÇÃO 5W2H
const A_STATUS = { aberta: 'Aberta', andamento: 'Em andamento', concluida: 'Concluída', cancelada: 'Cancelada' };
export const ORIGENS = { reuniao: 'Deliberação de reunião', risco: 'Risco do Compliance', avulsa: 'Avulsa' };
const actionRow = (cid, id) => {
  const a = db.prepare('SELECT * FROM gov_actions WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!a) throw fail('NAO_ENCONTRADO', 'Ação não encontrada', 404);
  return a;
};
const isResp = (a, u) => Number(a.who_id) === Number(u.id);
function actionOut(cid, a, actor, full = false) {
  const day = hoje();
  const task = a.task_id && has('tasks') ? db.prepare('SELECT id, status, due_date FROM tasks WHERE id = ? AND company_id = ?').get(a.task_id, cid) : null;
  const m = a.meeting_id ? db.prepare('SELECT number, title, date FROM gov_meetings WHERE id = ?').get(a.meeting_id) : null;
  const r = a.risk_id && has('compliance_risks') ? db.prepare('SELECT id, title FROM compliance_risks WHERE id = ? AND company_id = ?').get(a.risk_id, cid) : null;
  const out = { ...a, code: code('AC', a.number), status_label: A_STATUS[a.status], origin_label: ORIGENS[a.origin], who_name: userName(a.who_id), done_by_name: userName(a.done_by),
    atrasada: ['aberta', 'andamento'].includes(a.status) && a.due_date < day,
    reuniao: m ? { id: a.meeting_id, code: code('RE', m.number), title: m.title, date: m.date } : null,
    risco: r ? { id: r.id, code: `R-${String(r.id).padStart(3, '0')}`, title: r.title } : null,
    tarefa: task ? { id: task.id, status: task.status } : null,
    tarefa_concluida: !!task && task.status === 'concluida' && ['aberta', 'andamento'].includes(a.status),
    pode_editar: canManage(actor) && ['aberta', 'andamento'].includes(a.status),
    pode_acompanhar: (canManage(actor) || isResp(a, actor.user)) && ['aberta', 'andamento'].includes(a.status) };
  if (full) out.historico = eventsOf(cid, 'acao', a.id);
  return out;
}
function cleanAction(cid, b, cur = {}) {
  const v = {};
  const pick = (k) => b[k] !== undefined || !cur.id;
  if (pick('what')) { v.what = txt(b.what, 300); if (!v.what) throw fail('O_QUE', 'Informe O QUÊ será feito'); }
  if (pick('why')) v.why = txt(b.why, 1000);
  if (pick('where_txt')) v.where_txt = txt(b.where_txt, 300);
  if (pick('due_date')) { v.due_date = isoDate(b.due_date); if (!v.due_date) throw fail('QUANDO', 'Informe QUANDO (o prazo)'); }
  if (pick('who_id')) { if (!b.who_id) throw fail('QUEM', 'Informe QUEM é o responsável'); v.who_id = validUser(cid, b.who_id, 'Quem'); }
  if (pick('how')) v.how = txt(b.how, 2000);
  if (pick('cost')) v.cost_cents = parseCents(b.cost, 'Quanto custa');
  return v;
}
function describe5w2h(a) {
  return [`O quê: ${a.what}`, a.why ? `Por quê: ${a.why}` : null, a.where_txt ? `Onde: ${a.where_txt}` : null, `Quando: ${brDate(a.due_date)}`, `Quem: ${userName(a.who_id)}`,
    a.how ? `Como: ${a.how}` : null, a.cost_cents != null ? `Quanto: ${brl(a.cost_cents)}` : null].filter(Boolean).join('\n');
}
function openTaskFor(cid, actor, a) {
  if (a.task_id && has('tasks')) {
    const t = db.prepare('SELECT status FROM tasks WHERE id = ?').get(a.task_id);
    if (t && !['concluida', 'cancelada'].includes(t.status)) throw fail('TAREFA_EXISTE', 'Esta ação já tem uma tarefa em aberto', 409);
  }
  const origem = a.meeting_id ? ` (deliberação da reunião ${code('RE', db.prepare('SELECT number FROM gov_meetings WHERE id = ?').pluck().get(a.meeting_id))})` : a.risk_id ? ` (risco R-${String(a.risk_id).padStart(3, '0')})` : '';
  const task = createTask(cid, actor, {
    title: `🎯 ${code('AC', a.number)}: ${a.what}`.slice(0, 200),
    description: `Ação do plano de ação 5W2H${origem} — 🧭 Governança › Plano de ação.\n\n${describe5w2h(a)}`.slice(0, 4000),
    assignee_id: a.who_id, due_date: a.due_date, priority: 'alta', link_type: 'outro', link_ref: code('AC', a.number),
  });
  db.prepare('UPDATE gov_actions SET task_id = ?, updated_at = ? WHERE id = ?').run(task.id, now(), a.id);
  log(cid, 'acao', a.id, actor.user.id, 'tarefa_criada', `tarefa #${task.id}`);
  return task;
}
export function createAction(cid, actor, b = {}) {
  const u = manager(actor);
  const v = cleanAction(cid, b);
  let origin = 'avulsa'; let meetingId = null; let riskId = null;
  if (b.meeting_id) {
    const m = meetingRow(cid, b.meeting_id);
    if (m.status === 'cancelada') throw fail('SITUACAO_INVALIDA', 'Reunião cancelada não recebe deliberações', 409);
    origin = 'reuniao'; meetingId = m.id;
  } else if (b.risk_id) {
    if (!has('compliance_risks') || !db.prepare('SELECT 1 FROM compliance_risks WHERE id = ? AND company_id = ?').get(Number(b.risk_id), cid)) throw fail('RISCO_INVALIDO', 'Risco não encontrado', 404);
    origin = 'risco'; riskId = Number(b.risk_id);
  }
  const t = now();
  const id = db.transaction(() => Number(db.prepare(`INSERT INTO gov_actions (company_id, number, origin, meeting_id, risk_id, what, why, where_txt, due_date, who_id, how, cost_cents, status, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'aberta', ?, ?, ?)`).run(cid, nextNumber('gov_actions', cid), origin, meetingId, riskId, v.what, v.why ?? null, v.where_txt ?? null, v.due_date, v.who_id,
    v.how ?? null, v.cost_cents ?? null, u.id, t, t).lastInsertRowid))();
  log(cid, 'acao', id, u.id, 'criada');
  if (meetingId) log(cid, 'reuniao', meetingId, u.id, 'deliberacao', `${code('AC', db.prepare('SELECT number FROM gov_actions WHERE id = ?').pluck().get(id))}: ${v.what}`);
  audit(cid, who(u), 'governanca.acao_criada', 'gov_action', id, { origem: origin, reuniao: meetingId, risco: riskId, responsavel: v.who_id, prazo: v.due_date });
  if (b.criar_tarefa === undefined || truthy(b.criar_tarefa)) openTaskFor(cid, actor, actionRow(cid, id));
  return actionDetail(cid, actor, id);
}
export function updateAction(cid, actor, id, b = {}) {
  const u = manager(actor);
  const a = actionRow(cid, id);
  if (!['aberta', 'andamento'].includes(a.status)) throw fail('SITUACAO_INVALIDA', 'Ação encerrada não muda', 409);
  const v = cleanAction(cid, b, a);
  const keys = Object.keys(v).filter((k) => v[k] !== a[k]);
  if (!keys.length) return actionDetail(cid, actor, id);
  db.prepare(`UPDATE gov_actions SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => v[k]), now(), a.id);
  log(cid, 'acao', a.id, u.id, 'alterada', keys.map((k) => `${k}: ${a[k] ?? '—'} → ${v[k] ?? '—'}`).join('; '));
  audit(cid, who(u), 'governanca.acao_alterada', 'gov_action', a.id, { antes: Object.fromEntries(keys.map((k) => [k, a[k]])), depois: Object.fromEntries(keys.map((k) => [k, v[k]])) });
  return actionDetail(cid, actor, id);
}
export function actionDetail(cid, actor, id) {
  const u = human(actor);
  const a = actionRow(cid, id);
  if (!canSee(actor) && !isResp(a, u)) throw fail('NAO_ENCONTRADO', 'Ação não encontrada', 404);
  return actionOut(cid, a, actor, true);
}
export function listActions(cid, actor, { status = 'abertas', origem = '', minhas = '' } = {}) {
  const u = human(actor);
  const where = ['company_id = ?']; const args = [cid];
  if (!canSee(actor) || truthy(minhas)) { where.push('who_id = ?'); args.push(u.id); }
  if (status === 'abertas') where.push("status IN ('aberta','andamento')");
  else if (status === 'atrasadas') { where.push("status IN ('aberta','andamento') AND due_date < ?"); args.push(hoje()); }
  else if (A_STATUS[status]) { where.push('status = ?'); args.push(status); }
  if (ORIGENS[origem]) { where.push('origin = ?'); args.push(origem); }
  const rows = comTeto(`SELECT * FROM gov_actions WHERE ${where.join(' AND ')} ORDER BY CASE WHEN status IN ('aberta','andamento') THEN 0 ELSE 1 END, due_date, id`, args, 1000); // 219 (P-215a)
  return levarTeto(rows, rows.map((a) => actionOut(cid, a, actor)));
}
function responsibleOrManager(actor, a) {
  const u = human(actor);
  if (!canManage(actor) && !isResp(a, u)) {
    if (!canSee(actor)) throw fail('NAO_ENCONTRADO', 'Ação não encontrada', 404);
    throw new PermissionError('Só o responsável pela ação ou quem gerencia a governança registra o acompanhamento');
  }
  if (!['aberta', 'andamento'].includes(a.status)) throw fail('SITUACAO_INVALIDA', 'Ação encerrada', 409);
  return u;
}
export function followAction(cid, actor, id, b = {}) {
  const a = actionRow(cid, id);
  const u = responsibleOrManager(actor, a);
  const nota = txt(b.nota, 2000);
  if (!nota) throw fail('SEM_NOTA', 'Escreva o acompanhamento');
  if (a.status === 'aberta' && b.status === 'andamento') db.prepare("UPDATE gov_actions SET status = 'andamento', updated_at = ? WHERE id = ?").run(now(), a.id);
  else db.prepare('UPDATE gov_actions SET updated_at = ? WHERE id = ?').run(now(), a.id);
  log(cid, 'acao', a.id, u.id, 'acompanhamento', nota);
  audit(cid, who(u), 'governanca.acao_acompanhada', 'gov_action', a.id, { status: b.status === 'andamento' ? 'andamento' : a.status });
  return actionDetail(cid, actor, id);
}
export function concludeAction(cid, actor, id, b = {}) {
  const a = actionRow(cid, id);
  const u = responsibleOrManager(actor, a);
  const resultado = txt(b.resultado, 2000);
  if (!resultado) throw fail('SEM_RESULTADO', 'Descreva o resultado (o que foi feito)');
  const t = now();
  db.prepare("UPDATE gov_actions SET status = 'concluida', result_note = ?, done_by = ?, done_at = ?, updated_at = ? WHERE id = ?").run(resultado, u.id, t, t, a.id);
  log(cid, 'acao', a.id, u.id, 'concluida', resultado);
  audit(cid, who(u), 'governanca.acao_concluida', 'gov_action', a.id, null);
  return actionDetail(cid, actor, id);
}
export function cancelAction(cid, actor, id, b = {}) {
  const u = manager(actor);
  const a = actionRow(cid, id);
  if (!['aberta', 'andamento'].includes(a.status)) throw fail('SITUACAO_INVALIDA', 'Ação já encerrada', 409);
  const motivo = txt(b.motivo, 500);
  if (!motivo) throw fail('SEM_MOTIVO', 'Informe o motivo do cancelamento');
  const t = now();
  db.prepare("UPDATE gov_actions SET status = 'cancelada', cancel_reason = ?, canceled_by = ?, canceled_at = ?, updated_at = ? WHERE id = ?").run(motivo, u.id, t, t, a.id);
  log(cid, 'acao', a.id, u.id, 'cancelada', motivo);
  audit(cid, who(u), 'governanca.acao_cancelada', 'gov_action', a.id, { motivo });
  return actionDetail(cid, actor, id);
}
export function actionTask(cid, actor, id) {
  manager(actor);
  const a = actionRow(cid, id);
  if (!['aberta', 'andamento'].includes(a.status)) throw fail('SITUACAO_INVALIDA', 'Ação encerrada', 409);
  openTaskFor(cid, actor, a);
  return actionDetail(cid, actor, id);
}

// ========================================================================== 5) OBRIGAÇÕES SOCIETÁRIAS
export const CATEGORIAS = {
  assembleia: 'Assembleia/reunião de sócios', alteracao: 'Alteração contratual / registro na Junta', mandato: 'Mandato de administrador', procuracao: 'Procuração',
  certidao: 'Certidão', livro: 'Livros societários', declaracao: 'Declaração ou registro em órgão', outra: 'Outra',
};
export const RECORRENCIAS = { '': 'Não repete', mensal: 'Todo mês', trimestral: 'A cada 3 meses', semestral: 'A cada 6 meses', anual: 'Todo ano' };
const REC_MESES = { mensal: 1, trimestral: 3, semestral: 6, anual: 12 };
const oblRow = (cid, id) => {
  const o = db.prepare('SELECT * FROM gov_obligations WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!o) throw fail('NAO_ENCONTRADO', 'Obrigação não encontrada', 404);
  return o;
};
/** vencida | alerta (dentro da antecedência) | em_dia | cumprida | cancelada */
export function oblSituacao(o, day = hoje()) {
  if (o.status !== 'pendente') return o.status;
  if (o.due_date < day) return 'vencida';
  if (addDays(o.due_date, -Number(o.alert_days || 0)) <= day) return 'alerta';
  return 'em_dia';
}
function oblOut(cid, o, actor, full = false) {
  const task = o.task_id && has('tasks') ? db.prepare('SELECT id, status FROM tasks WHERE id = ? AND company_id = ?').get(o.task_id, cid) : null;
  const out = { ...o, fonte: 'governanca', category_label: CATEGORIAS[o.category] || o.category, recurrence_label: RECORRENCIAS[o.recurrence || ''], situacao: oblSituacao(o),
    owner_name: userName(o.owner_id), done_by_name: userName(o.done_by), entity_name: entityName(o.entity_id), tarefa: task,
    pode_editar: canManage(actor) && o.status === 'pendente', pode_cumprir: o.status === 'pendente' && (canManage(actor) || Number(o.owner_id) === Number(actor.user.id)) };
  if (full) out.historico = eventsOf(cid, 'obrigacao', o.id);
  return out;
}
function cleanObl(cid, b, cur = {}) {
  const v = {};
  const pick = (k) => b[k] !== undefined || !cur.id;
  if (pick('title')) { v.title = txt(b.title, 200); if (!v.title) throw fail('TITULO', 'Informe o nome da obrigação'); }
  if (pick('category')) { v.category = b.category || 'outra'; if (!CATEGORIAS[v.category]) throw fail('CATEGORIA', 'Categoria inválida'); }
  if (pick('due_date')) { v.due_date = isoDate(b.due_date); if (!v.due_date) throw fail('DATA', 'Informe a data limite'); }
  if (pick('recurrence')) { v.recurrence = b.recurrence || null; if (v.recurrence && !REC_MESES[v.recurrence]) throw fail('RECORRENCIA', 'Repetição inválida'); }
  if (pick('alert_days')) { const n = b.alert_days === '' || b.alert_days == null ? 30 : Number(b.alert_days); if (!Number.isInteger(n) || n < 0 || n > 365) throw fail('ANTECEDENCIA', 'Antecedência do alerta entre 0 e 365 dias'); v.alert_days = n; }
  if (pick('owner_id')) v.owner_id = b.owner_id ? validUser(cid, b.owner_id) : null;
  if (pick('entity_id')) v.entity_id = validEntity(cid, b.entity_id);
  if (pick('base_info')) v.base_info = txt(b.base_info, 500);
  if (pick('notes')) v.notes = txt(b.notes, 2000);
  return v;
}
export function createObligation(cid, actor, b = {}) {
  const u = manager(actor);
  const v = cleanObl(cid, b);
  const t = now();
  const id = Number(db.prepare(`INSERT INTO gov_obligations (company_id, entity_id, title, category, due_date, recurrence, alert_days, owner_id, base_info, notes, status, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pendente', ?, ?, ?)`).run(cid, v.entity_id ?? null, v.title, v.category, v.due_date, v.recurrence ?? null, v.alert_days ?? 30, v.owner_id ?? null, v.base_info ?? null, v.notes ?? null, u.id, t, t).lastInsertRowid);
  log(cid, 'obrigacao', id, u.id, 'criada');
  audit(cid, who(u), 'governanca.obrigacao_criada', 'gov_obligation', id, { titulo: v.title, data: v.due_date });
  return oblOut(cid, oblRow(cid, id), actor, true);
}
export function updateObligation(cid, actor, id, b = {}) {
  const u = manager(actor);
  const o = oblRow(cid, id);
  if (o.status !== 'pendente') throw fail('SITUACAO_INVALIDA', 'Obrigação encerrada não muda', 409);
  const v = cleanObl(cid, b, o);
  const keys = Object.keys(v).filter((k) => v[k] !== o[k]);
  if (keys.length) {
    db.prepare(`UPDATE gov_obligations SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => v[k]), now(), o.id);
    log(cid, 'obrigacao', o.id, u.id, 'alterada', keys.map((k) => `${k}: ${o[k] ?? '—'} → ${v[k] ?? '—'}`).join('; '));
    audit(cid, who(u), 'governanca.obrigacao_alterada', 'gov_obligation', o.id, { campos: keys });
  }
  return oblOut(cid, oblRow(cid, id), actor, true);
}
/** Cumprir: registra quem, quando e a evidência; com repetição, cria a próxima (mesmo dia, mês curto = último dia). */
export function fulfillObligation(cid, actor, id, b = {}) {
  const u = human(actor);
  const o = oblRow(cid, id);
  if (!canManage(actor) && Number(o.owner_id) !== Number(u.id)) {
    if (!canSee(actor)) throw fail('NAO_ENCONTRADO', 'Obrigação não encontrada', 404);
    throw new PermissionError('Só o responsável ou quem gerencia a governança marca a obrigação como cumprida');
  }
  if (o.status !== 'pendente') throw fail('SITUACAO_INVALIDA', 'Obrigação já encerrada', 409);
  const nota = txt(b.nota, 2000);
  if (!nota) throw fail('SEM_EVIDENCIA', 'Diga como foi cumprida (ex.: nº do protocolo na Junta, onde está o documento)');
  const t = now();
  let nextId = null;
  db.transaction(() => {
    if (o.recurrence && REC_MESES[o.recurrence]) {
      const due = addMonths(o.due_date, REC_MESES[o.recurrence]);
      nextId = Number(db.prepare(`INSERT INTO gov_obligations (company_id, entity_id, title, category, due_date, recurrence, alert_days, owner_id, base_info, notes, status, parent_id, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pendente', ?, ?, ?, ?)`).run(cid, o.entity_id, o.title, o.category, due, o.recurrence, o.alert_days, o.owner_id, o.base_info, o.notes, o.id, u.id, t, t).lastInsertRowid);
      log(cid, 'obrigacao', nextId, u.id, 'criada', `próxima de ${brDate(o.due_date)}`);
    }
    db.prepare("UPDATE gov_obligations SET status = 'cumprida', done_note = ?, done_by = ?, done_at = ?, next_id = ?, updated_at = ? WHERE id = ?").run(nota, u.id, t, nextId, t, o.id);
    log(cid, 'obrigacao', o.id, u.id, 'cumprida', nota);
  })();
  audit(cid, who(u), 'governanca.obrigacao_cumprida', 'gov_obligation', o.id, { proxima: nextId });
  return { ...oblOut(cid, oblRow(cid, id), actor, true), proxima: nextId ? oblOut(cid, oblRow(cid, nextId), actor) : null };
}
export function cancelObligation(cid, actor, id, b = {}) {
  const u = manager(actor);
  const o = oblRow(cid, id);
  if (o.status !== 'pendente') throw fail('SITUACAO_INVALIDA', 'Obrigação já encerrada', 409);
  const motivo = txt(b.motivo, 500);
  if (!motivo) throw fail('SEM_MOTIVO', 'Informe o motivo');
  const t = now();
  db.prepare("UPDATE gov_obligations SET status = 'cancelada', cancel_reason = ?, canceled_by = ?, canceled_at = ?, updated_at = ? WHERE id = ?").run(motivo, u.id, t, t, o.id);
  log(cid, 'obrigacao', o.id, u.id, 'cancelada', motivo);
  audit(cid, who(u), 'governanca.obrigacao_cancelada', 'gov_obligation', o.id, { motivo });
  return oblOut(cid, oblRow(cid, id), actor, true);
}
export function obligationTask(cid, actor, id) {
  const u = manager(actor);
  const o = oblRow(cid, id);
  if (o.status !== 'pendente') throw fail('SITUACAO_INVALIDA', 'Obrigação encerrada', 409);
  if (o.task_id && has('tasks')) {
    const t = db.prepare('SELECT status FROM tasks WHERE id = ?').get(o.task_id);
    if (t && !['concluida', 'cancelada'].includes(t.status)) throw fail('TAREFA_EXISTE', 'Esta obrigação já tem uma tarefa em aberto', 409);
  }
  const task = createTask(cid, actor, {
    title: `📅 ${o.title}${o.entity_id ? ` (${entityName(o.entity_id)})` : ''}`.slice(0, 200),
    description: `Obrigação societária — 🧭 Governança › Obrigações societárias.\nData limite: ${brDate(o.due_date)}${o.base_info ? `\nBase/fonte informada: ${o.base_info}` : ''}${o.notes ? `\n\n${o.notes}` : ''}`.slice(0, 4000),
    assignee_id: o.owner_id || u.id, due_date: o.due_date, priority: 'alta', link_type: 'outro', link_ref: `Obrigação ${o.id}`,
  });
  db.prepare('UPDATE gov_obligations SET task_id = ?, updated_at = ? WHERE id = ?').run(task.id, now(), o.id);
  log(cid, 'obrigacao', o.id, u.id, 'tarefa_criada', `tarefa #${task.id}`);
  audit(cid, who(u), 'governanca.obrigacao_tarefa', 'gov_obligation', o.id, { tarefa: task.id });
  return oblOut(cid, oblRow(cid, id), actor, true);
}
/** Calendário: obrigações cadastradas + (só leitura) validades dos documentos societários e "até" de sócios/administradores. */
export function listObligations(cid, actor, { status = 'pendentes', from = '', to = '' } = {}) {
  const u = human(actor);
  const where = ['company_id = ?']; const args = [cid];
  if (!canSee(actor)) { where.push('owner_id = ?'); args.push(u.id); }
  if (status === 'pendentes') where.push("status = 'pendente'");
  else if (['cumprida', 'cancelada'].includes(status)) { where.push('status = ?'); args.push(status); }
  const de = isoDate(from); const ate = isoDate(to);
  if (de) { where.push('due_date >= ?'); args.push(de); }
  if (ate) { where.push('due_date <= ?'); args.push(ate); }
  const brutas219 = comTeto(`SELECT * FROM gov_obligations WHERE ${where.join(' AND ')} ORDER BY due_date, id`, args, 1000); // 219 (P-215a)
  const list = levarTeto(brutas219, brutas219.map((o) => oblOut(cid, o, actor)));
  const cadastro = [];
  if ((canSee(actor) || can(actor, 'empresas.gerenciar')) && status !== 'cumprida' && status !== 'cancelada') {
    const day = hoje();
    const inRange = (d) => (!de || d >= de) && (!ate || d <= ate);
    const sit = (d) => (d < day ? 'vencida' : addDays(d, -30) <= day ? 'alerta' : 'em_dia');
    if (has('entity_documents')) for (const d of db.prepare(`SELECT d.id, d.type, d.number, d.expires_at, e.id AS entity_id, COALESCE(e.fantasia, e.razao) AS ent FROM entity_documents d JOIN legal_entities e ON e.id = d.entity_id
      WHERE e.company_id = ? AND d.archived_at IS NULL AND d.expires_at IS NOT NULL AND d.expires_at != '' ORDER BY d.expires_at LIMIT 500`).all(cid)) {
      if (!inRange(d.expires_at)) continue;
      cadastro.push({ fonte: 'empresas', ref: `doc:${d.id}`, title: `Validade: ${d.type}${d.number ? ` nº ${d.number}` : ''}`, entity_name: d.ent, entity_id: d.entity_id, due_date: d.expires_at, situacao: sit(d.expires_at), onde: '🏢 Empresas › Documentos societários' });
    }
    if (has('entity_partners')) for (const p of db.prepare(`SELECT p.id, p.name, p.role, p.until, e.id AS entity_id, COALESCE(e.fantasia, e.razao) AS ent FROM entity_partners p JOIN legal_entities e ON e.id = p.entity_id
      WHERE e.company_id = ? AND p.active = 1 AND p.until IS NOT NULL AND p.until != '' ORDER BY p.until LIMIT 500`).all(cid)) {
      if (!inRange(p.until)) continue;
      cadastro.push({ fonte: 'empresas', ref: `socio:${p.id}`, title: `Fim do prazo de ${p.role}: ${p.name}`, entity_name: p.ent, entity_id: p.entity_id, due_date: p.until, situacao: sit(p.until), onde: '🏢 Empresas › Quadro societário' });
    }
  }
  return { list, cadastro, ...tetoDe(list) }; // 219: total, limite, cortada das obrigações cadastradas
}
export function obligationDetail(cid, actor, id) {
  const u = human(actor);
  const o = oblRow(cid, id);
  if (!canSee(actor) && Number(o.owner_id) !== Number(u.id)) throw fail('NAO_ENCONTRADO', 'Obrigação não encontrada', 404);
  return oblOut(cid, o, actor, true);
}

// ========================================================================== resumo, painel, permissões
/** Números para o Painel da diretoria (sem dados pessoais). */
export function companySummary(cid) {
  const day = hoje();
  const one = (sql, ...a) => db.prepare(sql).pluck().get(cid, ...a) || 0;
  const obl = db.prepare("SELECT due_date, alert_days, status FROM gov_obligations WHERE company_id = ? AND status = 'pendente'").all(cid);
  return {
    acoes_abertas: one("SELECT COUNT(*) FROM gov_actions WHERE company_id = ? AND status IN ('aberta','andamento')"),
    acoes_atrasadas: one("SELECT COUNT(*) FROM gov_actions WHERE company_id = ? AND status IN ('aberta','andamento') AND due_date < ?", day),
    obrigacoes_vencidas: obl.filter((o) => oblSituacao(o, day) === 'vencida').length,
    obrigacoes_7_dias: obl.filter((o) => o.due_date >= day && o.due_date <= addDays(day, 7)).length,
    atas_pendentes: one("SELECT COUNT(*) FROM gov_meetings WHERE company_id = ? AND status = 'realizada'"),
  };
}
export const hasData = (cid) => !!db.prepare('SELECT 1 FROM gov_actions WHERE company_id = ? UNION ALL SELECT 1 FROM gov_obligations WHERE company_id = ? UNION ALL SELECT 1 FROM gov_meetings WHERE company_id = ? LIMIT 1').get(cid, cid, cid);
export { eticaSummary, eticaResumo };

/** Selo do botão: decisões que aguardam a pessoa + ações dela atrasadas + atas para dar ciência (+ alertas para quem vê). */
export function resumo(cid, actor) {
  const u = human(actor);
  const day = hoje();
  const decisoes = minhasDecisoes(cid, actor);
  const minhasAtrasadas = db.prepare("SELECT COUNT(*) FROM gov_actions WHERE company_id = ? AND who_id = ? AND status IN ('aberta','andamento') AND due_date < ?").pluck().get(cid, u.id, day);
  const ciencia = db.prepare("SELECT * FROM gov_meetings WHERE company_id = ? AND status = 'ata_aprovada'").all(cid)
    .filter((m) => isParticipant(m, u) && !db.prepare('SELECT 1 FROM gov_meeting_acks WHERE meeting_id = ? AND user_id = ? AND ata_hash = ?').get(m.id, u.id, m.ata_hash)).length;
  const out = { decisoes: decisoes.length, decisoes_estouradas: decisoes.filter((d) => d.sla_status === 'estourado').length, minhas_acoes_atrasadas: minhasAtrasadas, atas_para_ciencia: ciencia };
  if (canSee(actor)) { const s = companySummary(cid); out.obrigacoes_vencidas = s.obrigacoes_vencidas; out.obrigacoes_7_dias = s.obrigacoes_7_dias; out.acoes_atrasadas = s.acoes_atrasadas; }
  Object.assign(out, eticaResumo(cid, actor));
  out.selo = out.decisoes + minhasAtrasadas + ciencia + (out.obrigacoes_vencidas || 0) + (out.etica_novos || 0);
  return out;
}
export function meta(cid, actor) {
  const u = human(actor);
  return {
    pode_ver: canSee(actor), pode_gerenciar: canManage(actor), pode_etica: can(actor, 'governanca.etica'), admin: isAdmin(u),
    kinds: KINDS, origens: ORIGENS, categorias: CATEGORIAS, recorrencias: RECORRENCIAS,
    tipos: Object.fromEntries(Object.entries(DEC_TIPOS).map(([k, T]) => [k, { label: T.label, onde: T.onde, btn: T.btn, sla: T.sla }])),
    sla_faixa_tipos: SLA_FAIXA_TIPOS, // 115: tipos que aceitam SLA por faixa de valor
    usuarios: db.prepare('SELECT id, name FROM users WHERE company_id = ? AND active = 1 ORDER BY name').all(cid),
    entities: has('legal_entities') ? db.prepare('SELECT id, COALESCE(fantasia, razao) AS name FROM legal_entities WHERE company_id = ? AND active = 1 ORDER BY is_default DESC, razao').all(cid) : [],
    riscos: canSee(actor) && has('compliance_risks') ? db.prepare("SELECT id, title FROM compliance_risks WHERE company_id = ? AND status NOT IN ('encerrado','descartado','sugestao') ORDER BY id").all(cid).map((r) => ({ id: r.id, label: `R-${String(r.id).padStart(3, '0')} · ${r.title}` })) : [],
    hoje: hoje(),
  };
}
/** Quem tem as permissões de governança (só o administrador vê e muda, pela rota de permissões de sempre). */
export function permissoes(cid, actor) {
  const u = human(actor);
  if (!isAdmin(u)) throw new PermissionError('Apenas administradores');
  return { perms: Object.fromEntries(GOV_PERMS.map((p) => [p, PERMISSIONS[p]])),
    list: db.prepare('SELECT id, name, role, is_superadmin, permissions FROM users WHERE company_id = ? AND active = 1 ORDER BY name').all(cid).map((x) => {
      let p = []; try { p = JSON.parse(x.permissions || '[]'); } catch { p = []; }
      return { id: x.id, name: x.name, admin: x.role === 'admin' || !!x.is_superadmin, permissions: p };
    }) };
}

// ========================================================================== ROTAS (/api/governanca)
export function governancaRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => (req, res) => {
    try { res.json(fn(req)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Governança:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => ({ ...(req.body || {}) });
  const q = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/resumo', auth, wrap((req) => resumo(cid(req), actor(req))));
  r.get('/decisoes', auth, wrap((req) => comLista(minhasDecisoes(cid(req), actor(req), q(req)))));
  r.get('/sla', auth, wrap((req) => slaIndicadores(cid(req), actor(req), q(req))));
  r.put('/sla', auth, wrap((req) => salvarSla(cid(req), actor(req), b(req))));
  r.get('/reunioes', auth, wrap((req) => comLista(listMeetings(cid(req), actor(req), q(req))))); // 219: { list, total, limite, cortada }
  r.post('/reunioes', auth, wrap((req) => createMeeting(cid(req), actor(req), b(req))));
  r.get('/reunioes/:id', auth, wrap((req) => meetingDetail(cid(req), actor(req), req.params.id)));
  r.put('/reunioes/:id', auth, wrap((req) => updateMeeting(cid(req), actor(req), req.params.id, b(req))));
  r.post('/reunioes/:id/aprovar-ata', auth, wrap((req) => approveAta(cid(req), actor(req), req.params.id, b(req))));
  r.post('/reunioes/:id/retificar', auth, wrap((req) => retifyAta(cid(req), actor(req), req.params.id, b(req))));
  r.post('/reunioes/:id/cancelar', auth, wrap((req) => cancelMeeting(cid(req), actor(req), req.params.id, b(req))));
  r.post('/reunioes/:id/ciencia', auth, wrap((req) => ackMeeting(cid(req), actor(req), req.params.id)));
  r.post('/reunioes/:id/deliberacoes', auth, wrap((req) => createAction(cid(req), actor(req), { ...b(req), meeting_id: req.params.id, risk_id: null })));
  r.get('/acoes', auth, wrap((req) => comLista(listActions(cid(req), actor(req), q(req))))); // 219
  r.post('/acoes', auth, wrap((req) => createAction(cid(req), actor(req), b(req))));
  r.get('/acoes/:id', auth, wrap((req) => actionDetail(cid(req), actor(req), req.params.id)));
  r.put('/acoes/:id', auth, wrap((req) => updateAction(cid(req), actor(req), req.params.id, b(req))));
  r.post('/acoes/:id/acompanhamento', auth, wrap((req) => followAction(cid(req), actor(req), req.params.id, b(req))));
  r.post('/acoes/:id/concluir', auth, wrap((req) => concludeAction(cid(req), actor(req), req.params.id, b(req))));
  r.post('/acoes/:id/cancelar', auth, wrap((req) => cancelAction(cid(req), actor(req), req.params.id, b(req))));
  r.post('/acoes/:id/tarefa', auth, wrap((req) => actionTask(cid(req), actor(req), req.params.id)));
  r.get('/obrigacoes', auth, wrap((req) => listObligations(cid(req), actor(req), q(req))));
  r.post('/obrigacoes', auth, wrap((req) => createObligation(cid(req), actor(req), b(req))));
  r.get('/obrigacoes/:id', auth, wrap((req) => obligationDetail(cid(req), actor(req), req.params.id)));
  r.put('/obrigacoes/:id', auth, wrap((req) => updateObligation(cid(req), actor(req), req.params.id, b(req))));
  r.post('/obrigacoes/:id/cumprir', auth, wrap((req) => fulfillObligation(cid(req), actor(req), req.params.id, b(req))));
  r.post('/obrigacoes/:id/cancelar', auth, wrap((req) => cancelObligation(cid(req), actor(req), req.params.id, b(req))));
  r.post('/obrigacoes/:id/tarefa', auth, wrap((req) => obligationTask(cid(req), actor(req), req.params.id)));
  r.get('/permissoes', auth, wrap((req) => permissoes(cid(req), actor(req))));
  eticaRoutes(r, { auth, wrap, actor, cid, b });
  govAvisosRoutes(r, { auth, actor, cid, b }); // 109
  return r;
}
