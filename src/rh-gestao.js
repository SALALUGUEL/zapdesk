// ---------------------------------------------------------------------------
// SAL PEOPLE — rodada 2 (migração 104). Complementa src/rh.js e src/rh-pessoal.js com:
//  1. AVALIAÇÃO DE DESEMPENHO PERIÓDICA: formulários configuráveis (critérios e escala) — um padrão e, se a empresa
//     quiser, um por cargo (hr_positions); ciclos (nome, período avaliado, prazo) com os colaboradores escolhidos;
//     autoavaliação (o próprio colaborador, pelo usuário ligado) + avaliação do gestor (o avaliador indicado pelo RH,
//     nunca o próprio avaliado); feedback compartilhado com o colaborador, que registra "ciente" e pode comentar;
//     plano de desenvolvimento (ações com prazo). A média é só apoio para a conversa: O RESULTADO NUNCA DECIDE
//     SALÁRIO SOZINHO — nada aqui mexe em salário, cargo, promoção ou desligamento.
//  2. ESCALAS DE TRABALHO POR UNIDADE: turnos (início, fim — pode virar a noite —, intervalo), folgas, revezamento por
//     padrão repetido (ex.: T T T T T T F, ou T F para turnos alternados), visão semanal/mensal por unidade e
//     conflitos: férias/afastamentos lançados, antes da admissão/depois do desligamento. Alertas de descanso mínimo
//     entre turnos e de dias seguidos de trabalho SÓ com parâmetro configurado pela empresa (vazio = sem alerta; o
//     sistema não presume regra legal nem convenção coletiva).
//  3. FÉRIAS COLETIVAS (CLT arts. 139 e 140, conferidos no texto compilado do planalto.gov.br em 19/12/2026; o art.
//     141 foi revogado pela Lei 13.874/2019): para a empresa toda, uma empresa empregadora, unidades ou setores;
//     no máximo 2 períodos no ano e nenhum com menos de 10 dias corridos (art. 139 §1º); aviso: comunicação ao órgão
//     local do Ministério do Trabalho com 15 dias de antecedência (art. 139 §2º — microempresa e EPP são dispensadas:
//     LC 123/2006 art. 51, V), cópia aos sindicatos e aviso afixado no mesmo prazo (art. 139 §3º). Quem tem menos de
//     12 meses de contrato goza férias proporcionais e começa período aquisitivo novo (art. 140). Simulação antes,
//     confirmação SÓ por quem aprova férias (rh.aprovar_ferias) — gera as férias de cada um em hr_leaves.
//  4. FECHAMENTO MENSAL: rotas de src/rh-fechamento.js (trava em src/rh.js e src/rh-pessoal.js).
//  5. ASO COM TIPO E PERIODICIDADE: tipo no documento (src/rh.js) e periodicidade por cargo (src/rh-pessoal.js);
//     aqui os alertas: sem ASO, periódico vencendo/vencido e ASO de retorno pendente (este só com o número de dias
//     de afastamento configurado pela empresa conforme o seu PCMSO — o sistema não presume).
// Lion/IA: nada daqui é executado por ele (todas as funções exigem pessoa; rh.* e rh.escalas são HUMAN_ONLY).
// Restrito às suas unidades: só vê/mexe nos colaboradores das suas unidades (src/core/escopo.js); não cria férias
// coletivas, não fecha o mês e não muda regras da empresa.
// Documentação: docs/RH.md (seções "Avaliação de desempenho", "Escalas", "Férias coletivas", "Fechamento mensal", "ASO").
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companyOf, companySetting, setCompanySetting } from './core/tenancy.js';
import { setorPertence } from './core/setores-empresa.js'; // 210
import { PermissionError, can } from './core/permissions.js';
import { unitInScope, unitClause, outOfScope } from './core/escopo.js';
import { comTeto, levarTeto, tetoDe } from './core/lista-teto.js'; // 222 (P-221a): ciclos, escala e férias coletivas informam o corte
import { _rh, today, addDays, addYears, addMonths, daysBetween, startBlockReason, hourRules, assertMonthOpen, ASO_KINDS, LEAVE_KINDS, BONDS } from './rh.js';
import './rh-pessoal.js'; // hr_positions (089) e aso_months (104_rh_cargos_aso)
import { closeMonth, reopenMonth, listClosings, monthStatus } from './rh-fechamento.js';
import { roleChangeAsoAlerts } from './rh-mudanca-funcao.js'; // 112: ASO de mudança de função pela data da troca de cargo
import { nomeDaEmpresa } from './core/email-empresa-203.js'; // 205 (P-204b)

const { human, viewer, manager, approver, empRow, sc, fail, txt, longTxt, dateOr, truthy, log, who, brDate, now, leavesOf, periodsOf, holidayLookup } = _rh;

migration('104_rh_gestao', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS hr_review_forms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    position_id INTEGER,                        -- cargo (hr_positions); vazio = formulário padrão
    criteria TEXT NOT NULL,                     -- JSON [{key, label, description}]
    scale_max INTEGER NOT NULL DEFAULT 5,       -- notas de 1 a scale_max
    active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_hr_rev_forms ON hr_review_forms(company_id, active);
  CREATE TABLE IF NOT EXISTS hr_review_cycles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    name TEXT NOT NULL, period_start TEXT NOT NULL, period_end TEXT NOT NULL, due_date TEXT,
    status TEXT NOT NULL DEFAULT 'aberto',      -- aberto | encerrado
    note TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, closed_by INTEGER, closed_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_hr_rev_cycles ON hr_review_cycles(company_id, status);
  CREATE TABLE IF NOT EXISTS hr_reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    cycle_id INTEGER NOT NULL REFERENCES hr_review_cycles(id),
    employee_id INTEGER NOT NULL REFERENCES hr_employees(id),
    evaluator_user_id INTEGER,                  -- gestor que avalia (nunca o próprio avaliado)
    form_id INTEGER, form_title TEXT, criteria TEXT NOT NULL, scale_max INTEGER NOT NULL, -- cópia do formulário
    self_answers TEXT, self_comment TEXT, self_submitted_at INTEGER,
    manager_answers TEXT, manager_comment TEXT, manager_submitted_at INTEGER,
    shared_at INTEGER, shared_by INTEGER,       -- feedback liberado para o colaborador
    employee_ack_at INTEGER, employee_reply TEXT,
    canceled_at INTEGER, canceled_by INTEGER, cancel_reason TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_hr_reviews_uq ON hr_reviews(cycle_id, employee_id);
  CREATE INDEX IF NOT EXISTS idx_hr_reviews_eval ON hr_reviews(company_id, evaluator_user_id);
  CREATE TABLE IF NOT EXISTS hr_dev_actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    review_id INTEGER NOT NULL REFERENCES hr_reviews(id),
    employee_id INTEGER NOT NULL,
    action TEXT NOT NULL, support TEXT, due_date TEXT,
    status TEXT NOT NULL DEFAULT 'aberta',      -- aberta | concluida | cancelada
    note TEXT, done_by INTEGER, done_at INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_hr_dev ON hr_dev_actions(review_id);
  CREATE TABLE IF NOT EXISTS hr_shifts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    unit_id INTEGER,                            -- vazio = serve para todas as unidades
    name TEXT NOT NULL, code TEXT,              -- código curto da grade (ex.: M, T, N)
    start_time TEXT NOT NULL, end_time TEXT NOT NULL, break_minutes INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_hr_shifts ON hr_shifts(company_id, active);
  CREATE TABLE IF NOT EXISTS hr_schedule (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    employee_id INTEGER NOT NULL REFERENCES hr_employees(id),
    unit_id INTEGER,
    date TEXT NOT NULL,
    kind TEXT NOT NULL,                         -- turno | folga
    shift_id INTEGER, start_time TEXT, end_time TEXT, break_minutes INTEGER, -- cópia do turno no dia
    note TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL,
    canceled_at INTEGER, canceled_by INTEGER   -- trocar o dia cancela a linha anterior (nada se apaga)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_hr_schedule_uq ON hr_schedule(employee_id, date) WHERE canceled_at IS NULL;
  CREATE INDEX IF NOT EXISTS idx_hr_schedule_co ON hr_schedule(company_id, date);
  CREATE TABLE IF NOT EXISTS hr_collective_vacations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entity_id INTEGER, unit_ids TEXT, department_ids TEXT, excluded TEXT, -- abrangência (JSON) e quem ficou de fora
    start_date TEXT NOT NULL, end_date TEXT NOT NULL, days INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'rascunho',    -- rascunho | confirmada | cancelada
    small_business INTEGER NOT NULL DEFAULT 0,  -- ME/EPP: dispensada de comunicar ao MTE (LC 123/2006 art. 51, V)
    mte_notified_on TEXT, union_notified_on TEXT, posted_on TEXT,           -- art. 139 §§2º e 3º
    note TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    confirmed_by INTEGER, confirmed_at INTEGER,
    canceled_by INTEGER, canceled_at INTEGER, cancel_reason TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_hr_coll ON hr_collective_vacations(company_id, start_date);
  CREATE TABLE IF NOT EXISTS hr_collective_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    collective_id INTEGER NOT NULL REFERENCES hr_collective_vacations(id),
    employee_id INTEGER NOT NULL,
    situation TEXT NOT NULL,                    -- integral | proporcional
    months INTEGER, proportional_days INTEGER, vacation_days INTEGER NOT NULL, extra_days INTEGER NOT NULL DEFAULT 0,
    leave_ids TEXT,                             -- JSON dos hr_leaves gerados
    previous_anchor TEXT, new_anchor TEXT,      -- início do período aquisitivo antes/depois (art. 140)
    warnings TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_hr_coll_m ON hr_collective_members(collective_id);`);
});

const json = (v, def) => { try { return v ? JSON.parse(v) : def; } catch { return def; } };
const ids = (v) => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(/[,\s]+/)).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
const notRestricted = (actor, cid, msg) => { if (sc(actor, cid)) throw outOfScope(msg); };
const linkedEmployee = (cid, u) => db.prepare("SELECT * FROM hr_employees WHERE company_id = ? AND user_id = ? AND status = 'ativo'").get(cid, u.id) || null;

// ========================================================================== 1. AVALIAÇÃO DE DESEMPENHO
export const RESULT_NOTE = 'A avaliação é apoio para a conversa de feedback e para o plano de desenvolvimento. O resultado NÃO decide salário, promoção ou desligamento sozinho: qualquer decisão é de pessoas, com outros critérios, e nada aqui altera o cadastro.';
export const DEFAULT_CRITERIA = [
  { label: 'Qualidade do trabalho', description: 'Faz o trabalho com cuidado, sem retrabalho' },
  { label: 'Atendimento ao cliente', description: 'Cordialidade, clareza e resolução' },
  { label: 'Cumprimento de processos', description: 'Segue checklists, prazos e regras internas' },
  { label: 'Trabalho em equipe', description: 'Colabora e se comunica com os colegas' },
  { label: 'Iniciativa', description: 'Propõe melhorias e resolve problemas' },
];
const REVIEW_STATUS = { pendente: 'Aguardando avaliações', autoavaliacao: 'Autoavaliação enviada', avaliado: 'Avaliado pelo gestor', compartilhado: 'Feedback compartilhado', concluida: 'Concluída (colaborador ciente)', cancelada: 'Cancelada' };
const ACTION_STATUS = { aberta: 'Aberta', concluida: 'Concluída', cancelada: 'Cancelada' };
const MAX_CRITERIA = 20;

function cleanCriteria(v) {
  const list = (Array.isArray(v) ? v : String(v ?? '').split('\n')).map((x) => (typeof x === 'string' ? { label: x.split('|')[0], description: x.split('|')[1] } : x))
    .map((x) => ({ label: txt(x?.label, 120), description: txt(x?.description, 300) })).filter((x) => x.label);
  if (!list.length) throw fail('SEM_CRITERIOS', 'Informe pelo menos um critério');
  if (list.length > MAX_CRITERIA) throw fail('CRITERIOS_DEMAIS', `No máximo ${MAX_CRITERIA} critérios`);
  return list.map((x, i) => ({ key: `c${i + 1}`, ...x }));
}
const formShape = (f) => ({ ...f, criteria: json(f.criteria, []) });
export function listForms(cid, actor) {
  viewer(actor);
  return { list: db.prepare('SELECT f.*, p.title AS position_title FROM hr_review_forms f LEFT JOIN hr_positions p ON p.id = f.position_id WHERE f.company_id = ? ORDER BY f.active DESC, f.position_id IS NOT NULL, f.title').all(cid).map(formShape), suggested: DEFAULT_CRITERIA, note: RESULT_NOTE };
}
export function saveForm(cid, actor, id, b = {}) {
  const u = manager(actor);
  const cur = id ? db.prepare('SELECT * FROM hr_review_forms WHERE id = ? AND company_id = ?').get(Number(id), cid) : null;
  if (id && !cur) throw fail('NAO_ENCONTRADO', 'Formulário não encontrado', 404);
  const title = b.title !== undefined || !cur ? txt(b.title, 120) : cur.title;
  if (!title) throw fail('SEM_TITULO', 'Dê um nome ao formulário');
  let positionId = cur?.position_id ?? null;
  if (b.position_id !== undefined) {
    positionId = b.position_id === '' || b.position_id == null ? null : db.prepare('SELECT id FROM hr_positions WHERE id = ? AND company_id = ?').pluck().get(Number(b.position_id), cid);
    if (b.position_id !== '' && b.position_id != null && !positionId) throw fail('REFERENCIA_INVALIDA', 'Cargo não encontrado');
  }
  const criteria = b.criteria !== undefined || !cur ? JSON.stringify(cleanCriteria(b.criteria)) : cur.criteria;
  const scale = b.scale_max !== undefined && b.scale_max !== '' ? Number(b.scale_max) : (cur?.scale_max ?? 5);
  if (!Number.isInteger(scale) || scale < 3 || scale > 10) throw fail('ESCALA_INVALIDA', 'Escala: de 1 até 3 a 10');
  const active = b.active !== undefined ? (truthy(b.active) ? 1 : 0) : (cur?.active ?? 1);
  if (active && db.prepare('SELECT 1 FROM hr_review_forms WHERE company_id = ? AND active = 1 AND position_id IS ? AND id <> ?').get(cid, positionId, cur?.id || 0)) {
    throw fail('FORMULARIO_REPETIDO', positionId ? 'Já existe um formulário ativo para este cargo (desative o outro antes)' : 'Já existe um formulário padrão ativo (desative o outro antes)', 409);
  }
  const t = now();
  let fid = cur?.id;
  if (cur) db.prepare('UPDATE hr_review_forms SET title = ?, position_id = ?, criteria = ?, scale_max = ?, active = ?, updated_at = ? WHERE id = ?').run(title, positionId, criteria, scale, active, t, cur.id);
  else fid = Number(db.prepare('INSERT INTO hr_review_forms (company_id, title, position_id, criteria, scale_max, active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(cid, title, positionId, criteria, scale, active, u.id, t, t).lastInsertRowid);
  audit(cid, who(u), cur ? 'rh.avaliacao_formulario_editado' : 'rh.avaliacao_formulario_criado', 'hr_review_form', fid, { cargo: positionId, criterios: json(criteria, []).length });
  return formShape(db.prepare('SELECT * FROM hr_review_forms WHERE id = ?').get(fid));
}
function formFor(cid, e) {
  return (e.position_id && db.prepare('SELECT * FROM hr_review_forms WHERE company_id = ? AND active = 1 AND position_id = ?').get(cid, e.position_id))
    || db.prepare('SELECT * FROM hr_review_forms WHERE company_id = ? AND active = 1 AND position_id IS NULL').get(cid) || null;
}
function evaluatorOk(cid, userId, e) {
  if (userId === '' || userId == null) return null;
  const uid = db.prepare('SELECT id FROM users WHERE id = ? AND company_id = ? AND active = 1').pluck().get(Number(userId), cid);
  if (!uid) throw fail('REFERENCIA_INVALIDA', 'Avaliador não encontrado (usuário ativo da empresa)');
  if (e.user_id && e.user_id === uid) throw fail('AVALIADOR_INVALIDO', `${e.name} não pode ser o próprio avaliador`);
  return uid;
}

const cycleRow = (cid, id) => { const c = db.prepare('SELECT * FROM hr_review_cycles WHERE id = ? AND company_id = ?').get(Number(id), cid); if (!c) throw fail('NAO_ENCONTRADO', 'Ciclo não encontrado', 404); return c; };
export function listCycles(cid, actor) {
  viewer(actor);
  const uc = unitClause(sc(actor, cid), 'e.unit_id');
  const list = comTeto(`SELECT c.*, (SELECT COUNT(*) FROM hr_reviews r JOIN hr_employees e ON e.id = r.employee_id WHERE r.cycle_id = c.id AND r.canceled_at IS NULL${uc.sql}) AS total,
    (SELECT COUNT(*) FROM hr_reviews r JOIN hr_employees e ON e.id = r.employee_id WHERE r.cycle_id = c.id AND r.canceled_at IS NULL AND r.manager_submitted_at IS NOT NULL${uc.sql}) AS avaliados
    FROM hr_review_cycles c WHERE c.company_id = ? ORDER BY c.status, c.period_end DESC, c.id DESC`, [...uc.args, ...uc.args, cid], 100); // 222 (P-221a)
  return { list, ...tetoDe(list), note: RESULT_NOTE };
}
function addReviews(cid, actor, u, c, b) {
  const scope = sc(actor, cid);
  const empIds = ids(b.employee_ids);
  let list = empIds.map((id) => empRow(cid, id, scope));
  if (!empIds.length) {
    const where = ["company_id = ?", "status = 'ativo'"]; const args = [cid];
    if (b.unit_id) { where.push('unit_id = ?'); args.push(Number(b.unit_id)); }
    if (b.department_id) { where.push('department_id = ?'); args.push(Number(b.department_id)); }
    if (b.position_id) { where.push('position_id = ?'); args.push(Number(b.position_id)); }
    const uc = unitClause(scope, 'unit_id');
    list = db.prepare(`SELECT * FROM hr_employees WHERE ${where.join(' AND ')}${uc.sql} ORDER BY name`).all(...args, ...uc.args);
  }
  if (!list.length) throw fail('SEM_COLABORADORES', 'Nenhum colaborador ativo na seleção');
  const evaluators = b.evaluators && typeof b.evaluators === 'object' ? b.evaluators : {};
  const t = now(); const added = []; const skipped = [];
  const ins = db.prepare('INSERT INTO hr_reviews (company_id, cycle_id, employee_id, evaluator_user_id, form_id, form_title, criteria, scale_max, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  db.transaction(() => {
    for (const e of list) {
      if (e.status !== 'ativo') { skipped.push({ employee_id: e.id, name: e.name, reason: 'desligado' }); continue; }
      if (db.prepare('SELECT 1 FROM hr_reviews WHERE cycle_id = ? AND employee_id = ?').get(c.id, e.id)) { skipped.push({ employee_id: e.id, name: e.name, reason: 'já está no ciclo' }); continue; }
      const f = formFor(cid, e);
      if (!f) throw fail('SEM_FORMULARIO', 'Crie o formulário padrão de avaliação (ou um para o cargo) antes de abrir o ciclo');
      const ev = evaluatorOk(cid, evaluators[e.id] ?? b.evaluator_user_id, e);
      ins.run(cid, c.id, e.id, ev, f.id, f.title, f.criteria, f.scale_max, u.id, t, t);
      added.push(e.id);
    }
  })();
  return { added, skipped };
}
export function createCycle(cid, actor, b = {}) {
  const u = manager(actor);
  const name = txt(b.name, 120);
  if (!name) throw fail('SEM_NOME', 'Dê um nome ao ciclo (ex.: Avaliação 2026 — 2º semestre)');
  const ps = dateOr(b.period_start, 'Início do período avaliado'); const pe = dateOr(b.period_end, 'Fim do período avaliado');
  if (!ps || !pe) throw fail('SEM_DATA', 'Informe o período avaliado');
  if (pe < ps) throw fail('DATA_INVALIDA', 'O fim do período não pode ser antes do início');
  const due = dateOr(b.due_date, 'Prazo');
  const t = now();
  let out;
  db.transaction(() => {
    const id = Number(db.prepare('INSERT INTO hr_review_cycles (company_id, name, period_start, period_end, due_date, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(cid, name, ps, pe, due, longTxt(b.note, 1000), u.id, t).lastInsertRowid);
    out = addReviews(cid, actor, u, cycleRow(cid, id), b);
    out.id = id;
  })();
  audit(cid, who(u), 'rh.avaliacao_ciclo_criado', 'hr_review_cycle', out.id, { colaboradores: out.added.length });
  return { ...cycleDetail(cid, actor, out.id), skipped: out.skipped };
}
export function addToCycle(cid, actor, cycleId, b = {}) {
  const u = manager(actor);
  const c = cycleRow(cid, cycleId);
  if (c.status !== 'aberto') throw fail('CICLO_ENCERRADO', 'Ciclo encerrado', 409);
  const r = addReviews(cid, actor, u, c, b);
  audit(cid, who(u), 'rh.avaliacao_colaboradores', 'hr_review_cycle', c.id, { incluidos: r.added.length });
  return { ...cycleDetail(cid, actor, c.id), skipped: r.skipped };
}
export function closeCycle(cid, actor, cycleId) {
  const u = manager(actor);
  notRestricted(actor, cid, 'Funcionário restrito às suas unidades não encerra o ciclo (vale para todas as unidades)');
  const c = cycleRow(cid, cycleId);
  if (c.status !== 'aberto') throw fail('CICLO_ENCERRADO', 'Ciclo já encerrado', 409);
  db.prepare("UPDATE hr_review_cycles SET status = 'encerrado', closed_by = ?, closed_at = ? WHERE id = ?").run(u.id, now(), c.id);
  audit(cid, who(u), 'rh.avaliacao_ciclo_encerrado', 'hr_review_cycle', c.id, null);
  return cycleDetail(cid, actor, c.id);
}

function reviewStatus(r) {
  if (r.canceled_at) return 'cancelada';
  if (r.employee_ack_at) return 'concluida';
  if (r.shared_at) return 'compartilhado';
  if (r.manager_submitted_at) return 'avaliado';
  if (r.self_submitted_at) return 'autoavaliacao';
  return 'pendente';
}
const average = (answers, criteria) => {
  const xs = criteria.map((c) => Number(answers?.[c.key]?.score)).filter((n) => Number.isFinite(n) && n > 0);
  return xs.length ? Math.round((xs.reduce((s, n) => s + n, 0) / xs.length) * 100) / 100 : null;
};
const REV_SELECT = `SELECT r.*, e.name AS employee_name, e.unit_id, e.user_id AS employee_user_id, e.role_title, c.name AS cycle_name, c.status AS cycle_status, c.period_start, c.period_end, c.due_date, uv.name AS evaluator_name
  FROM hr_reviews r JOIN hr_employees e ON e.id = r.employee_id JOIN hr_review_cycles c ON c.id = r.cycle_id LEFT JOIN users uv ON uv.id = r.evaluator_user_id`;
/** Papel de quem olha a avaliação: 'self' (o avaliado), 'evaluator', 'rh' (rh.gerenciar no escopo), 'viewer' (só situação) ou null. */
function roleOn(cid, actor, r) {
  const u = human(actor);
  if (r.employee_user_id && r.employee_user_id === u.id) return 'self';
  if (r.evaluator_user_id === u.id) return 'evaluator';
  if (!unitInScope(sc(actor, cid), r.unit_id)) return null;
  if (can(actor, 'rh.gerenciar')) return 'rh';
  if (can(actor, 'rh.ver')) return 'viewer';
  return null;
}
function reviewShape(cid, r, role) {
  const criteria = json(r.criteria, []);
  const st = reviewStatus(r);
  const out = {
    id: r.id, cycle_id: r.cycle_id, cycle_name: r.cycle_name, cycle_status: r.cycle_status, period_start: r.period_start, period_end: r.period_end, due_date: r.due_date,
    employee_id: r.employee_id, employee_name: r.employee_name, role_title: r.role_title, evaluator_user_id: r.evaluator_user_id, evaluator_name: r.evaluator_name,
    form_title: r.form_title, criteria, scale_max: r.scale_max, status: st, status_label: REVIEW_STATUS[st],
    self_submitted_at: r.self_submitted_at, manager_submitted_at: r.manager_submitted_at, shared_at: r.shared_at, employee_ack_at: r.employee_ack_at, my_role: role, note: RESULT_NOTE,
  };
  if (role === 'viewer') return out;
  const seeSelf = role === 'self' || role === 'rh' || (role === 'evaluator' && r.self_submitted_at);
  const seeManager = role === 'evaluator' || role === 'rh' || (role === 'self' && r.shared_at);
  if (seeSelf) { out.self_answers = json(r.self_answers, null); out.self_comment = r.self_comment; out.self_average = average(out.self_answers, criteria); }
  if (seeManager) { out.manager_answers = json(r.manager_answers, null); out.manager_comment = r.manager_comment; out.manager_average = average(out.manager_answers, criteria); }
  out.employee_reply = r.employee_reply;
  out.actions = (role !== 'self' || r.shared_at) ? db.prepare('SELECT * FROM hr_dev_actions WHERE review_id = ? ORDER BY status = \'cancelada\', due_date IS NULL, due_date, id').all(r.id).map((a) => ({ ...a, status_label: ACTION_STATUS[a.status] })) : [];
  const open = r.cycle_status === 'aberto' && !r.canceled_at;
  out.can = {
    self: role === 'self' && open && !r.self_submitted_at,
    manager: role === 'evaluator' && open && !r.manager_submitted_at,
    share: (role === 'evaluator' || role === 'rh') && !!r.manager_submitted_at && !r.shared_at && !r.canceled_at,
    ack: role === 'self' && !!r.shared_at && !r.employee_ack_at,
    actions: (role === 'evaluator' || role === 'rh') && !!r.manager_submitted_at && !r.canceled_at,
    evaluator: role === 'rh' && open && !r.manager_submitted_at,
  };
  return out;
}
function reviewRow(cid, id) { const r = db.prepare(`${REV_SELECT} WHERE r.id = ? AND r.company_id = ?`).get(Number(id), cid); if (!r) throw fail('NAO_ENCONTRADO', 'Avaliação não encontrada', 404); return r; }
function reviewFor(cid, actor, id, roles) {
  const r = reviewRow(cid, id);
  const role = roleOn(cid, actor, r);
  if (!role) throw fail('NAO_ENCONTRADO', 'Avaliação não encontrada', 404);
  if (roles && !roles.includes(role)) throw new PermissionError('Sem permissão para esta etapa da avaliação');
  return { r, role };
}
export function cycleDetail(cid, actor, cycleId) {
  viewer(actor);
  const c = cycleRow(cid, cycleId);
  const uc = unitClause(sc(actor, cid), 'e.unit_id');
  const rows = db.prepare(`${REV_SELECT} WHERE r.cycle_id = ?${uc.sql} ORDER BY e.name`).all(c.id, ...uc.args);
  return { cycle: c, reviews: rows.map((r) => reviewShape(cid, r, can(actor, 'rh.gerenciar') ? 'rh' : 'viewer')), status: REVIEW_STATUS, note: RESULT_NOTE, can_manage: can(actor, 'rh.gerenciar') };
}
export function getReview(cid, actor, id) { const { r, role } = reviewFor(cid, actor, id); return reviewShape(cid, r, role); }
/** Minhas avaliações: como avaliado (autoavaliação e feedback) e como avaliador. Não precisa de permissão de RH. */
export function myReviews(cid, actor) {
  const u = human(actor);
  const e = linkedEmployee(cid, u);
  const mine = e ? db.prepare(`${REV_SELECT} WHERE r.employee_id = ? AND r.canceled_at IS NULL ORDER BY r.id DESC LIMIT 50`).all(e.id).map((r) => reviewShape(cid, r, 'self')) : [];
  const toDo = db.prepare(`${REV_SELECT} WHERE r.company_id = ? AND r.evaluator_user_id = ? AND r.canceled_at IS NULL ORDER BY c.status, e.name LIMIT 200`).all(cid, u.id).map((r) => reviewShape(cid, r, 'evaluator'));
  return { as_employee: mine, as_evaluator: toDo, note: RESULT_NOTE };
}
function cleanAnswers(b, r) {
  const criteria = json(r.criteria, []);
  const src = b.answers && typeof b.answers === 'object' ? b.answers : {};
  const out = {};
  for (const c of criteria) {
    const a = src[c.key] ?? { score: b[`score_${c.key}`], comment: b[`comment_${c.key}`] };
    const score = Number(typeof a === 'object' ? a.score : a);
    if (!Number.isInteger(score) || score < 1 || score > r.scale_max) throw fail('NOTA_INVALIDA', `"${c.label}": nota de 1 a ${r.scale_max}`);
    out[c.key] = { score, comment: txt(typeof a === 'object' ? a.comment : '', 500) };
  }
  return out;
}
export function submitSelf(cid, actor, id, b = {}) {
  const u = human(actor);
  const { r } = reviewFor(cid, actor, id, ['self']);
  if (r.cycle_status !== 'aberto' || r.canceled_at) throw fail('CICLO_ENCERRADO', 'O ciclo está encerrado', 409);
  if (r.self_submitted_at) throw fail('JA_ENVIADA', 'Autoavaliação já enviada', 409);
  const answers = cleanAnswers(b, r);
  db.prepare('UPDATE hr_reviews SET self_answers = ?, self_comment = ?, self_submitted_at = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(answers), longTxt(b.comment, 2000), now(), now(), r.id);
  log(r.employee_id, u.id, `⭐ Autoavaliação enviada (${r.cycle_name})`);
  audit(cid, who(u), 'rh.avaliacao_auto', 'hr_review', r.id, null);
  return getReview(cid, actor, r.id);
}
export function submitManager(cid, actor, id, b = {}) {
  const u = human(actor);
  const { r } = reviewFor(cid, actor, id, ['evaluator']);
  if (r.cycle_status !== 'aberto' || r.canceled_at) throw fail('CICLO_ENCERRADO', 'O ciclo está encerrado', 409);
  if (r.manager_submitted_at) throw fail('JA_ENVIADA', 'Avaliação do gestor já enviada', 409);
  const answers = cleanAnswers(b, r);
  const comment = longTxt(b.comment, 3000);
  if (!comment) throw fail('SEM_FEEDBACK', 'Escreva o feedback para o colaborador (pontos fortes e o que desenvolver)');
  db.prepare('UPDATE hr_reviews SET manager_answers = ?, manager_comment = ?, manager_submitted_at = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(answers), comment, now(), now(), r.id);
  log(r.employee_id, u.id, `⭐ Avaliação do gestor registrada (${r.cycle_name})`);
  audit(cid, who(u), 'rh.avaliacao_gestor', 'hr_review', r.id, null);
  return getReview(cid, actor, r.id);
}
export function shareReview(cid, actor, id) {
  const u = human(actor);
  const { r } = reviewFor(cid, actor, id, ['evaluator', 'rh']);
  if (!r.manager_submitted_at) throw fail('SEM_AVALIACAO', 'O gestor ainda não avaliou', 409);
  if (r.shared_at) throw fail('JA_COMPARTILHADA', 'Feedback já compartilhado', 409);
  db.prepare('UPDATE hr_reviews SET shared_at = ?, shared_by = ?, updated_at = ? WHERE id = ?').run(now(), u.id, now(), r.id);
  log(r.employee_id, u.id, `⭐ Feedback da avaliação compartilhado com o colaborador (${r.cycle_name})`);
  audit(cid, who(u), 'rh.avaliacao_compartilhada', 'hr_review', r.id, null);
  return getReview(cid, actor, r.id);
}
export function acknowledgeReview(cid, actor, id, b = {}) {
  const u = human(actor);
  const { r } = reviewFor(cid, actor, id, ['self']);
  if (!r.shared_at) throw fail('NAO_COMPARTILHADA', 'O feedback ainda não foi compartilhado', 409);
  if (r.employee_ack_at) throw fail('JA_CIENTE', 'Você já registrou ciência', 409);
  db.prepare('UPDATE hr_reviews SET employee_ack_at = ?, employee_reply = ?, updated_at = ? WHERE id = ?').run(now(), longTxt(b.reply, 2000), now(), r.id);
  log(r.employee_id, u.id, `⭐ Colaborador ciente do feedback (${r.cycle_name})${b.reply ? ' · com comentário' : ''}`);
  audit(cid, who(u), 'rh.avaliacao_ciente', 'hr_review', r.id, null);
  return getReview(cid, actor, r.id);
}
export function setEvaluator(cid, actor, id, b = {}) {
  const u = manager(actor);
  const { r } = reviewFor(cid, actor, id, ['rh']);
  if (r.manager_submitted_at) throw fail('JA_ENVIADA', 'O gestor já avaliou: não dá para trocar o avaliador', 409);
  const e = empRow(cid, r.employee_id);
  const ev = evaluatorOk(cid, b.evaluator_user_id, e);
  db.prepare('UPDATE hr_reviews SET evaluator_user_id = ?, updated_at = ? WHERE id = ?').run(ev, now(), r.id);
  audit(cid, who(u), 'rh.avaliacao_avaliador', 'hr_review', r.id, { avaliador: ev });
  return getReview(cid, actor, r.id);
}
export function addAction(cid, actor, id, b = {}) {
  const u = human(actor);
  const { r } = reviewFor(cid, actor, id, ['evaluator', 'rh']);
  if (!r.manager_submitted_at) throw fail('SEM_AVALIACAO', 'Registre a avaliação do gestor antes do plano de desenvolvimento', 409);
  const action = txt(b.action, 300);
  if (!action) throw fail('SEM_ACAO', 'Descreva a ação (ex.: curso de atendimento, acompanhar vistoria com o líder)');
  const due = dateOr(b.due_date, 'Prazo');
  const aid = Number(db.prepare('INSERT INTO hr_dev_actions (company_id, review_id, employee_id, action, support, due_date, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(cid, r.id, r.employee_id, action, txt(b.support, 300), due, u.id, now()).lastInsertRowid);
  audit(cid, who(u), 'rh.avaliacao_acao', 'hr_dev_action', aid, { review: r.id });
  return getReview(cid, actor, r.id);
}
export function updateAction(cid, actor, actionId, b = {}) {
  const u = human(actor);
  const a = db.prepare('SELECT * FROM hr_dev_actions WHERE id = ? AND company_id = ?').get(Number(actionId), cid);
  if (!a) throw fail('NAO_ENCONTRADO', 'Ação não encontrada', 404);
  const { r, role } = reviewFor(cid, actor, a.review_id);
  if (!['evaluator', 'rh'].includes(role)) throw new PermissionError('Só o avaliador ou o RH atualizam o plano de desenvolvimento');
  if (!ACTION_STATUS[b.status]) throw fail('SITUACAO_INVALIDA', 'Situação inválida');
  if (b.status === 'cancelada' && !txt(b.note, 300)) throw fail('SEM_MOTIVO', 'Diga por que a ação foi cancelada');
  db.prepare('UPDATE hr_dev_actions SET status = ?, note = COALESCE(?, note), done_by = ?, done_at = ? WHERE id = ?').run(b.status, txt(b.note, 300), b.status === 'aberta' ? null : u.id, b.status === 'aberta' ? null : now(), a.id);
  audit(cid, who(u), 'rh.avaliacao_acao_situacao', 'hr_dev_action', a.id, { status: b.status });
  return getReview(cid, actor, r.id);
}

// ========================================================================== 2. ESCALAS DE TRABALHO
export const SCHEDULE_SETTING = 'rh_escala_regras';
export const SCHEDULE_NOTE = 'Os alertas de descanso entre turnos e de dias seguidos só aparecem se a empresa configurar os números (conforme a CLT, a convenção coletiva e os acordos dela). Vazio = sem alerta: o sistema não presume regra.';
const MAX_VIEW_DAYS = 62;
const hhmm = (v, label) => {
  const m = /^(\d{1,2}):?(\d{2})$/.exec(String(v ?? '').trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw fail('HORA_INVALIDA', `${label}: use HH:MM`);
  return `${m[1].padStart(2, '0')}:${m[2]}`;
};
const toMin = (h) => { const [a, b] = h.split(':').map(Number); return a * 60 + b; };
/** Duração do turno em minutos (vira a noite se o fim for antes do início), menos o intervalo. */
export const shiftMinutes = (s) => { let d = toMin(s.end_time) - toMin(s.start_time); if (d <= 0) d += 1440; return d - (s.break_minutes || 0); };
function scheduleViewer(actor) {
  const u = human(actor);
  if (!['rh.ver', 'rh.gerenciar', 'rh.escalas'].some((p) => can(actor, p))) throw new PermissionError('Sem permissão: ver as escalas (precisa de "RH: ver" ou "Montar escalas")');
  return u;
}
function scheduleEditor(actor) {
  const u = human(actor);
  if (!can(actor, 'rh.gerenciar') && !can(actor, 'rh.escalas')) throw new PermissionError('Sem permissão: montar escalas (precisa de "Montar escalas" ou "RH: gerenciar")');
  return u;
}
export function scheduleRules(cid) {
  const r = json(companySetting(cid, SCHEDULE_SETTING, '{}'), {}) || {};
  return { min_rest_minutes: r.min_rest_minutes ?? null, max_consecutive_days: r.max_consecutive_days ?? null, updated_by: r.updated_by ?? null, updated_at: r.updated_at ?? null };
}
export function saveScheduleRules(cid, actor, b = {}) {
  const u = manager(actor);
  notRestricted(actor, cid, 'Funcionário restrito às suas unidades não muda as regras da empresa');
  const r = scheduleRules(cid);
  if (b.min_rest_hours !== undefined) {
    if (b.min_rest_hours === '' || b.min_rest_hours == null) r.min_rest_minutes = null;
    else { const h = Number(String(b.min_rest_hours).replace(',', '.')); if (!Number.isFinite(h) || h <= 0 || h > 48) throw fail('REGRA_INVALIDA', 'Descanso mínimo entre turnos: horas de 0 a 48'); r.min_rest_minutes = Math.round(h * 60); }
  }
  if (b.max_consecutive_days !== undefined) {
    if (b.max_consecutive_days === '' || b.max_consecutive_days == null) r.max_consecutive_days = null;
    else { const n = Number(b.max_consecutive_days); if (!Number.isInteger(n) || n < 1 || n > 31) throw fail('REGRA_INVALIDA', 'Dias seguidos de trabalho: 1 a 31'); r.max_consecutive_days = n; }
  }
  r.updated_by = u.id; r.updated_at = now();
  setCompanySetting(cid, SCHEDULE_SETTING, JSON.stringify(r));
  audit(cid, who(u), 'rh.escala_regras', 'company_setting', SCHEDULE_SETTING, { descanso_min: r.min_rest_minutes, dias_seguidos: r.max_consecutive_days });
  return { rules: scheduleRules(cid), note: SCHEDULE_NOTE };
}
export function listShifts(cid, actor, { all = '' } = {}) {
  scheduleViewer(actor);
  const scope = sc(actor, cid);
  return { list: db.prepare(`SELECT s.*, un.name AS unit_name FROM hr_shifts s LEFT JOIN units un ON un.id = s.unit_id WHERE s.company_id = ?${truthy(all) ? '' : ' AND s.active = 1'} ORDER BY s.active DESC, s.start_time, s.name`).all(cid)
    .filter((s) => !s.unit_id || unitInScope(scope, s.unit_id)).map((s) => ({ ...s, minutes: shiftMinutes(s) })) };
}
export function saveShift(cid, actor, id, b = {}) {
  const u = scheduleEditor(actor);
  const scope = sc(actor, cid);
  const cur = id ? db.prepare('SELECT * FROM hr_shifts WHERE id = ? AND company_id = ?').get(Number(id), cid) : null;
  if (id && (!cur || (cur.unit_id && !unitInScope(scope, cur.unit_id)))) throw fail('NAO_ENCONTRADO', 'Turno não encontrado', 404);
  if (cur && !cur.unit_id && scope) throw outOfScope('Turno de todas as unidades: só quem não é restrito altera');
  const v = {
    name: b.name !== undefined || !cur ? txt(b.name, 60) : cur.name,
    code: b.code !== undefined ? txt(b.code, 4)?.toUpperCase() || null : (cur?.code ?? null),
    start_time: b.start_time !== undefined || !cur ? hhmm(b.start_time, 'Início') : cur.start_time,
    end_time: b.end_time !== undefined || !cur ? hhmm(b.end_time, 'Fim') : cur.end_time,
    break_minutes: b.break_minutes !== undefined && b.break_minutes !== '' ? Number(b.break_minutes) : (cur?.break_minutes ?? 0),
    active: b.active !== undefined ? (truthy(b.active) ? 1 : 0) : (cur?.active ?? 1),
    unit_id: cur?.unit_id ?? null,
  };
  if (!v.name) throw fail('SEM_NOME', 'Dê um nome ao turno (ex.: Manhã, 12x36 diurno)');
  if (!Number.isInteger(v.break_minutes) || v.break_minutes < 0 || v.break_minutes > 600) throw fail('INTERVALO_INVALIDO', 'Intervalo em minutos (0 a 600)');
  if (b.unit_id !== undefined) {
    v.unit_id = b.unit_id === '' || b.unit_id == null ? null : db.prepare('SELECT id FROM units WHERE id = ? AND company_id = ?').pluck().get(Number(b.unit_id), cid) ?? null;
    if (b.unit_id !== '' && b.unit_id != null && !v.unit_id) throw fail('REFERENCIA_INVALIDA', 'Unidade não encontrada');
  }
  if (scope && (!v.unit_id || !unitInScope(scope, v.unit_id))) throw outOfScope('Escolha uma das suas unidades para o turno');
  if (shiftMinutes(v) <= 0) throw fail('TURNO_INVALIDO', 'O intervalo é maior que o turno');
  const t = now();
  let sid = cur?.id;
  if (cur) db.prepare('UPDATE hr_shifts SET name = ?, code = ?, start_time = ?, end_time = ?, break_minutes = ?, active = ?, unit_id = ?, updated_at = ? WHERE id = ?').run(v.name, v.code, v.start_time, v.end_time, v.break_minutes, v.active, v.unit_id, t, cur.id);
  else sid = Number(db.prepare('INSERT INTO hr_shifts (company_id, unit_id, name, code, start_time, end_time, break_minutes, active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(cid, v.unit_id, v.name, v.code, v.start_time, v.end_time, v.break_minutes, v.active, u.id, t, t).lastInsertRowid);
  audit(cid, who(u), cur ? 'rh.turno_editado' : 'rh.turno_criado', 'hr_shift', sid, { name: v.name });
  return { ...db.prepare('SELECT * FROM hr_shifts WHERE id = ?').get(sid), minutes: shiftMinutes(v) };
}
function shiftFor(cid, id, scope) {
  const s = db.prepare('SELECT * FROM hr_shifts WHERE id = ? AND company_id = ? AND active = 1').get(Number(id), cid);
  if (!s || (s.unit_id && !unitInScope(scope, s.unit_id))) throw fail('REFERENCIA_INVALIDA', 'Turno não encontrado (ou inativo)');
  return s;
}
/** Grava um dia da escala (troca a linha anterior, cancelando-a). kind: turno | folga | limpar. */
function putDay(cid, u, e, date, kind, shift, note, t) {
  db.prepare('UPDATE hr_schedule SET canceled_at = ?, canceled_by = ? WHERE employee_id = ? AND date = ? AND canceled_at IS NULL').run(t, u.id, e.id, date);
  if (kind === 'limpar') return;
  db.prepare('INSERT INTO hr_schedule (company_id, employee_id, unit_id, date, kind, shift_id, start_time, end_time, break_minutes, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(cid, e.id, e.unit_id, date, kind, shift?.id ?? null, shift?.start_time ?? null, shift?.end_time ?? null, shift?.break_minutes ?? null, note, u.id, t);
}
/** Lança dias na escala: entries [{employee_id, date, kind: turno|folga|limpar, shift_id, note}] (até 2.000 por vez). */
export function setSchedule(cid, actor, b = {}) {
  const u = scheduleEditor(actor);
  const scope = sc(actor, cid);
  const entries = Array.isArray(b.entries) ? b.entries : [];
  if (!entries.length) throw fail('SEM_DIAS', 'Nada para lançar');
  if (entries.length > 2000) throw fail('DIAS_DEMAIS', 'No máximo 2.000 dias por vez');
  const emps = new Map(); const t = now(); let n = 0;
  db.transaction(() => {
    for (const x of entries) {
      const e = emps.get(Number(x.employee_id)) || empRow(cid, x.employee_id, scope);
      emps.set(e.id, e);
      const date = dateOr(x.date, 'Dia');
      if (!date) throw fail('SEM_DATA', 'Informe o dia');
      if (!['turno', 'folga', 'limpar'].includes(x.kind)) throw fail('TIPO', 'Tipo do dia: turno, folga ou limpar');
      const shift = x.kind === 'turno' ? shiftFor(cid, x.shift_id, scope) : null;
      putDay(cid, u, e, date, x.kind, shift, txt(x.note, 200), t); n++;
    }
  })();
  audit(cid, who(u), 'rh.escala_lancada', 'hr_schedule', null, { dias: n, colaboradores: emps.size });
  return { saved: n };
}
/**
 * Revezamento: repete um padrão (lista de turnos e "F" para folga) do dia "from" ao "to" para os colaboradores.
 * offsets {employee_id: n} desloca o padrão de cada um (ex.: dupla do 12x36 começando em dias alternados).
 * overwrite = false mantém os dias já lançados.
 */
export function applyRotation(cid, actor, b = {}) {
  const u = scheduleEditor(actor);
  const scope = sc(actor, cid);
  const from = dateOr(b.from, 'De'); const to = dateOr(b.to, 'Até');
  if (!from || !to || to < from) throw fail('DATA_INVALIDA', 'Informe o período (de/até)');
  const days = daysBetween(from, to);
  if (days > 93) throw fail('PERIODO_LONGO', 'No máximo 93 dias por vez');
  const raw = Array.isArray(b.pattern) ? b.pattern : String(b.pattern || '').split(/[\s,;]+/).filter(Boolean);
  if (!raw.length || raw.length > 28) throw fail('PADRAO_INVALIDO', 'Padrão com 1 a 28 posições (turno ou F de folga)');
  const pattern = raw.map((p) => (String(p).toUpperCase() === 'F' ? null : shiftFor(cid, p, scope)));
  const empIds = ids(b.employee_ids);
  if (!empIds.length) throw fail('SEM_COLABORADORES', 'Escolha os colaboradores');
  const offsets = b.offsets && typeof b.offsets === 'object' ? b.offsets : {};
  const overwrite = b.overwrite === undefined ? true : truthy(b.overwrite);
  const t = now(); let n = 0; let kept = 0;
  db.transaction(() => {
    for (const id of empIds) {
      const e = empRow(cid, id, scope);
      const off = Number(offsets[id]) || 0;
      for (let i = 0; i < days; i++) {
        const date = addDays(from, i);
        if (!overwrite && db.prepare('SELECT 1 FROM hr_schedule WHERE employee_id = ? AND date = ? AND canceled_at IS NULL').get(e.id, date)) { kept++; continue; }
        const s = pattern[(((i + off) % pattern.length) + pattern.length) % pattern.length];
        putDay(cid, u, e, date, s ? 'turno' : 'folga', s, null, t); n++;
      }
    }
  })();
  audit(cid, who(u), 'rh.escala_revezamento', 'hr_schedule', null, { de: from, ate: to, padrao: raw.length, colaboradores: empIds.length, dias: n });
  return { saved: n, kept };
}
const BLOCKING_LEAVES = ['ferias', 'atestado', 'afastamento', 'licenca'];
/** Conflitos e alertas de uma linha da grade (função pura, exportada para os testes). */
export function scheduleIssues(e, cells, leaves, rules, dates) {
  const out = [];
  const leaveOn = (d) => leaves.find((l) => l.start_date <= d && l.end_date >= d && (l.status === 'aprovada' || l.status === 'registrado' || l.status === 'solicitada') && BLOCKING_LEAVES.includes(l.kind));
  let run = 0;
  for (let i = 0; i < dates.length; i++) {
    const d = dates[i]; const c = cells[d];
    if (c?.kind === 'turno') {
      const l = leaveOn(d);
      if (l) out.push({ date: d, code: l.status === 'solicitada' ? 'FERIAS_PEDIDA' : 'AFASTADO', message: `${brDate(d)}: escalado, mas tem ${LEAVE_KINDS[l.kind].toLowerCase()}${l.status === 'solicitada' ? ' aguardando aprovação' : ''} (${brDate(l.start_date)} a ${brDate(l.end_date)})` });
      if (d < e.admission_date) out.push({ date: d, code: 'ANTES_ADMISSAO', message: `${brDate(d)}: antes da admissão (${brDate(e.admission_date)})` });
      if (e.termination_date && d > e.termination_date) out.push({ date: d, code: 'DESLIGADO', message: `${brDate(d)}: depois do desligamento (${brDate(e.termination_date)})` });
      const prev = cells[addDays(d, -1)];
      if (rules.min_rest_minutes && prev?.kind === 'turno' && prev.start_time && c.start_time) {
        let prevEnd = toMin(prev.end_time); if (prevEnd <= toMin(prev.start_time)) prevEnd += 1440; // virou a noite
        const rest = 1440 + toMin(c.start_time) - prevEnd;
        if (rest < rules.min_rest_minutes) out.push({ date: d, code: 'DESCANSO', message: `${brDate(d)}: ${Math.floor(rest / 60)}h${String(rest % 60).padStart(2, '0')} de descanso desde o turno anterior (mínimo configurado: ${Math.floor(rules.min_rest_minutes / 60)}h${String(rules.min_rest_minutes % 60).padStart(2, '0')})` });
      }
      run = (i === 0 ? (cells[addDays(d, -1)]?.kind === 'turno' ? 1 : 0) : run) + 1;
      if (rules.max_consecutive_days && run === rules.max_consecutive_days + 1) out.push({ date: d, code: 'DIAS_SEGUIDOS', message: `${brDate(d)}: ${run}º dia seguido de trabalho (máximo configurado: ${rules.max_consecutive_days})` });
    } else run = 0;
  }
  return out;
}
/** Grade da escala (semana ou mês) por unidade, com conflitos e totais por dia. */
export function scheduleView(cid, actor, { unit_id = '', from = '', to = '', employee_id = '' } = {}) {
  scheduleViewer(actor);
  const scope = sc(actor, cid);
  const f = dateOr(from, 'De') || today();
  const t = dateOr(to, 'Até') || addDays(f, 6);
  if (t < f) throw fail('DATA_INVALIDA', 'O fim não pode ser antes do início');
  if (daysBetween(f, t) > MAX_VIEW_DAYS) throw fail('PERIODO_LONGO', `No máximo ${MAX_VIEW_DAYS} dias na tela`);
  const dates = Array.from({ length: daysBetween(f, t) }, (_, i) => addDays(f, i));
  const where = ['company_id = ?', `(status = 'ativo' OR termination_date >= ?)`, 'admission_date <= ?']; const args = [cid, f, t];
  if (unit_id) { if (!unitInScope(scope, Number(unit_id))) throw fail('NAO_ENCONTRADO', 'Unidade não encontrada', 404); where.push('unit_id = ?'); args.push(Number(unit_id)); }
  if (employee_id) { where.push('id = ?'); args.push(Number(employee_id)); }
  const uc = unitClause(scope, 'unit_id');
  const emps = comTeto(`SELECT * FROM hr_employees WHERE ${where.join(' AND ')}${uc.sql} ORDER BY name`, [...args, ...uc.args], 500); // 222 (P-221a): a grade mostra até 500 pessoas e diz quando há mais
  const rules = scheduleRules(cid);
  const rows = []; const issues = [];
  const perDay = Object.fromEntries(dates.map((d) => [d, { turno: 0, folga: 0, sem_escala: 0 }]));
  const sel = db.prepare('SELECT s.*, h.name AS shift_name, h.code AS shift_code FROM hr_schedule s LEFT JOIN hr_shifts h ON h.id = s.shift_id WHERE s.employee_id = ? AND s.date BETWEEN ? AND ? AND s.canceled_at IS NULL');
  const lv = db.prepare("SELECT kind, start_date, end_date, status FROM hr_leaves WHERE employee_id = ? AND status IN ('aprovada','registrado','solicitada') AND start_date <= ? AND end_date >= ?");
  for (const e of emps) {
    const cells = {};
    for (const s of sel.all(e.id, addDays(f, -1), t)) cells[s.date] = { kind: s.kind, shift_id: s.shift_id, shift_name: s.shift_name, code: s.shift_code, start_time: s.start_time, end_time: s.end_time, break_minutes: s.break_minutes, note: s.note };
    const leaves = lv.all(e.id, t, f);
    const iss = scheduleIssues(e, cells, leaves, rules, dates);
    for (const d of dates) {
      const c = cells[d];
      const l = leaves.find((x) => x.start_date <= d && x.end_date >= d && x.status !== 'solicitada' && BLOCKING_LEAVES.includes(x.kind));
      if (l && c) c.leave = l.kind; else if (l) cells[d] = { kind: 'ausente', leave: l.kind };
      if (c?.kind === 'turno') perDay[d].turno++; else if (c?.kind === 'folga') perDay[d].folga++; else if (!cells[d]) perDay[d].sem_escala++;
    }
    delete cells[addDays(f, -1)];
    rows.push({ employee_id: e.id, name: e.name, role_title: e.role_title, unit_id: e.unit_id, cells, issues: iss, minutes: dates.reduce((s, d) => s + (cells[d]?.kind === 'turno' && cells[d].start_time ? shiftMinutes(cells[d]) : 0), 0) });
    for (const x of iss) issues.push({ ...x, employee_id: e.id, name: e.name });
  }
  return { from: f, to: t, dates, rows, ...tetoDe(emps), issues, per_day: perDay, rules, note: SCHEDULE_NOTE, leave_kinds: LEAVE_KINDS, can_edit: can(actor, 'rh.gerenciar') || can(actor, 'rh.escalas') };
}
/** Minha escala (próximos 31 dias): o colaborador ligado ao usuário, sem permissão de RH. */
export function mySchedule(cid, actor) {
  const u = human(actor);
  const e = linkedEmployee(cid, u);
  if (!e) return { linked: false, list: [] };
  const f = today();
  const list = db.prepare('SELECT s.date, s.kind, s.start_time, s.end_time, s.break_minutes, s.note, h.name AS shift_name FROM hr_schedule s LEFT JOIN hr_shifts h ON h.id = s.shift_id WHERE s.employee_id = ? AND s.date BETWEEN ? AND ? AND s.canceled_at IS NULL ORDER BY s.date').all(e.id, f, addDays(f, 30));
  return { linked: true, list };
}

// ========================================================================== 3. FÉRIAS COLETIVAS
/** Referências conferidas no planalto.gov.br (texto compilado da CLT e da LC 123/2006) em 19/12/2026. */
export const COLLECTIVE_REFS = {
  art139: 'CLT art. 139: férias coletivas para todos os empregados da empresa ou de determinados estabelecimentos ou setores',
  art139p1: 'CLT art. 139 §1º: podem ser gozadas em 2 períodos anuais, desde que nenhum seja inferior a 10 dias corridos',
  art139p2: 'CLT art. 139 §2º: comunicar ao órgão local do Ministério do Trabalho, com antecedência mínima de 15 dias, as datas de início e fim e os estabelecimentos ou setores abrangidos',
  art139p3: 'CLT art. 139 §3º: no mesmo prazo, enviar cópia da comunicação aos sindicatos representativos da categoria e afixar aviso nos locais de trabalho',
  art140: 'CLT art. 140: os empregados contratados há menos de 12 meses gozam, na oportunidade, férias proporcionais, iniciando-se então novo período aquisitivo',
  art141: 'CLT art. 141: revogado (Lei 13.874/2019)',
  lc123: 'LC 123/2006 art. 51, V: microempresas e empresas de pequeno porte são dispensadas de comunicar ao Ministério do Trabalho a concessão de férias coletivas',
  art134p3: 'CLT art. 134 §3º: é vedado o início das férias no período de 2 dias que antecede feriado ou dia de repouso semanal remunerado',
};
export const COLLECTIVE_MIN_DAYS = 10;      // CLT art. 139 §1º
export const COLLECTIVE_MAX_PER_YEAR = 2;   // CLT art. 139 §1º
export const COLLECTIVE_NOTICE_DAYS = 15;   // CLT art. 139 §2º
export const PROPORTIONAL_NOTE = 'Proporcional ESTIMADO: 30 dias ÷ 12 por mês completo desde o início do período aquisitivo (2,5 dias por mês, arredondado), sem descontar faltas do art. 130. Os dias além do proporcional ficam lançados como licença ligada às férias coletivas — a contabilidade confirma os números e o tratamento antes do pagamento.';
const COLL_STATUS = { rascunho: 'Rascunho (simulação)', confirmada: 'Confirmada', cancelada: 'Cancelada' };

/** Meses completos de "from" até o dia anterior a "until" (máx. 11) e o proporcional estimado. */
export function proportionalDays(from, until) {
  let m = 0;
  while (m < 12 && addMonths(from, m + 1) <= until) m++;
  return { months: Math.min(m, 11), days: Math.round((30 * Math.min(m, 11)) / 12) };
}
function collScope(cid, b) {
  const entity = b.entity_id === '' || b.entity_id == null ? null : db.prepare('SELECT id FROM legal_entities WHERE id = ? AND company_id = ?').pluck().get(Number(b.entity_id), cid);
  if (b.entity_id !== '' && b.entity_id != null && !entity) throw fail('REFERENCIA_INVALIDA', 'Empresa empregadora não encontrada');
  const units = ids(b.unit_ids).filter((u) => db.prepare('SELECT 1 FROM units WHERE id = ? AND company_id = ?').get(u, cid));
  const deps = ids(b.department_ids).filter((d) => setorPertence(cid, d)); // 210: só setores desta empresa
  return { entity, units, deps, excluded: ids(b.excluded) };
}
/** Calcula quem entra, quantos dias de férias de cada um e os alertas — sem gravar. */
function computeCollective(cid, b, ignoreCollId = 0) {
  const start = dateOr(b.start_date, 'Início');
  if (!start) throw fail('SEM_DATA', 'Informe o início das férias coletivas');
  let end = dateOr(b.end_date, 'Fim');
  if (!end && b.days) { const n = Number(b.days); if (!Number.isInteger(n) || n < 1 || n > 30) throw fail('DIAS_INVALIDOS', 'Dias: 1 a 30'); end = addDays(start, n - 1); }
  if (!end || end < start) throw fail('DATA_INVALIDA', 'Informe o fim (ou o número de dias)');
  const days = daysBetween(start, end);
  if (days < COLLECTIVE_MIN_DAYS) throw fail('DIAS_INVALIDOS', `Nenhum período de férias coletivas pode ter menos de ${COLLECTIVE_MIN_DAYS} dias corridos (CLT art. 139 §1º)`);
  if (days > 30) throw fail('DIAS_INVALIDOS', 'Férias coletivas de no máximo 30 dias corridos por período');
  const s = collScope(cid, b);
  const where = ["company_id = ?", "status = 'ativo'"]; const args = [cid];
  if (s.entity) { where.push('entity_id = ?'); args.push(s.entity); }
  if (s.units.length) { where.push(`unit_id IN (${s.units.map(() => '?').join(',')})`); args.push(...s.units); }
  if (s.deps.length) { where.push(`department_id IN (${s.deps.map(() => '?').join(',')})`); args.push(...s.deps); }
  const all = db.prepare(`SELECT * FROM hr_employees WHERE ${where.join(' AND ')} ORDER BY name`).all(...args);
  const holiday = holidayLookup(cid);
  const general = [];
  const block = startBlockReason(start, holiday, hourRules(cid).dsr_weekday ?? 0);
  if (block) general.push({ code: 'INICIO_VEDADO', message: `Início vedado: ${block} (CLT art. 134 §3º)` });
  const lead = daysBetween(today(), start) - 1;
  if (lead < COLLECTIVE_NOTICE_DAYS) general.push({ code: 'AVISO_CURTO', message: `Faltam ${Math.max(0, lead)} dia(s) para o início: a comunicação ao Ministério do Trabalho${truthy(b.small_business) ? ' (dispensada para ME/EPP — LC 123 art. 51, V)' : ''}, a cópia aos sindicatos e o aviso afixado pedem ${COLLECTIVE_NOTICE_DAYS} dias de antecedência (CLT art. 139 §§2º e 3º)` });
  const members = []; const out = [];
  const year = start.slice(0, 4);
  const otherColl = db.prepare(`SELECT COUNT(DISTINCT m.collective_id) FROM hr_collective_members m JOIN hr_collective_vacations c ON c.id = m.collective_id
    WHERE m.employee_id = ? AND c.status = 'confirmada' AND substr(c.start_date, 1, 4) = ? AND c.id <> ?`);
  for (const e of all) {
    if (s.excluded.includes(e.id)) { out.push({ employee_id: e.id, name: e.name, reason: 'Retirado da lista pelo RH' }); continue; }
    if (e.bond !== 'clt') { out.push({ employee_id: e.id, name: e.name, reason: e.bond === 'estagio' ? 'Estágio: recesso pela Lei 11.788 (combinar individualmente)' : `${BONDS[e.bond] || e.bond}: não é empregado CLT` }); continue; }
    if (e.admission_date >= start) { out.push({ employee_id: e.id, name: e.name, reason: 'Admitido no início ou depois' }); continue; }
    const clash = db.prepare("SELECT kind, start_date, end_date, status FROM hr_leaves WHERE employee_id = ? AND status IN ('solicitada','aprovada','registrado') AND kind IN ('ferias','afastamento','licenca','atestado') AND start_date <= ? AND end_date >= ? AND (note IS NULL OR note NOT LIKE ?) LIMIT 1")
      .get(e.id, end, start, `Férias coletivas nº ${ignoreCollId} %`);
    if (clash) { out.push({ employee_id: e.id, name: e.name, reason: `Já tem ${LEAVE_KINDS[clash.kind].toLowerCase()} de ${brDate(clash.start_date)} a ${brDate(clash.end_date)}${clash.status === 'solicitada' ? ' (aguardando aprovação)' : ''}: resolva antes ou retire da lista` }); continue; }
    const warnings = [];
    if (otherColl.pluck().get(e.id, year, ignoreCollId) >= COLLECTIVE_MAX_PER_YEAR) { out.push({ employee_id: e.id, name: e.name, reason: `Já teve ${COLLECTIVE_MAX_PER_YEAR} períodos de férias coletivas em ${year} (CLT art. 139 §1º)` }); continue; }
    const contractMonths = proportionalDays(e.admission_date, start).months;
    const under12 = addYears(e.admission_date, 1) > start;
    if (under12) {
      const anchor = e.vacation_anchor_date && e.vacation_anchor_date > e.admission_date ? e.vacation_anchor_date : e.admission_date;
      const p = proportionalDays(anchor, start);
      const vac = Math.min(p.days, days);
      if (!vac) warnings.push('Menos de 1 mês completo no período aquisitivo: proporcional zero — todos os dias ficam como licença ligada às férias coletivas (confirmar com a contabilidade)');
      if (days > vac) warnings.push(`${days - vac} dia(s) além do proporcional (${p.days}): lançados como licença ligada às férias coletivas — tratamento definido pela contabilidade`);
      members.push({ employee_id: e.id, name: e.name, unit_id: e.unit_id, situation: 'proporcional', months: p.months, contract_months: contractMonths, proportional_days: p.days, vacation_days: vac, extra_days: days - vac, chunks: vac ? [{ period_start: anchor, start, end: addDays(start, vac - 1), days: vac }] : [], previous_anchor: e.vacation_anchor_date || null, new_anchor: start, warnings });
      continue;
    }
    // 12 meses ou mais: desconta dos períodos com saldo (o mais antigo primeiro); o que faltar sai do período em aquisição
    const periods = periodsOf(e);
    const chunks = []; let left = days; let cursor = start;
    for (const p of periods.filter((x) => x.schedulable && x.balance > 0)) {
      if (!left) break;
      const n = Math.min(left, p.balance);
      chunks.push({ period_start: p.start, start: cursor, end: addDays(cursor, n - 1), days: n, status: p.status });
      if (p.status === 'vencida') warnings.push(`Período ${brDate(p.start)}–${brDate(p.end)} vencido: dias gozados fora do concessivo são pagos em dobro (CLT art. 137)`);
      cursor = addDays(cursor, n); left -= n;
    }
    if (left) {
      const cur = periods.find((x) => !x.schedulable && x.status === 'em_aquisicao');
      if (cur) { chunks.push({ period_start: cur.start, start: cursor, end: addDays(cursor, left - 1), days: left, antecipado: true }); warnings.push(`${left} dia(s) adiantados do período em aquisição ${brDate(cur.start)}–${brDate(cur.end)} (saldo dos períodos completos não cobre) — confirmar com a contabilidade`); }
      else warnings.push(`${left} dia(s) sem período aquisitivo para descontar — confirmar com a contabilidade`);
    }
    members.push({ employee_id: e.id, name: e.name, unit_id: e.unit_id, situation: 'integral', months: null, contract_months: contractMonths, proportional_days: null, vacation_days: chunks.reduce((x, c) => x + c.days, 0), extra_days: 0, chunks, previous_anchor: e.vacation_anchor_date || null, new_anchor: null, warnings });
  }
  return { start, end, days, scope: s, members, excluded: out, warnings: general, refs: COLLECTIVE_REFS, proportional_note: PROPORTIONAL_NOTE };
}
const collRow = (cid, id) => { const c = db.prepare('SELECT * FROM hr_collective_vacations WHERE id = ? AND company_id = ?').get(Number(id), cid); if (!c) throw fail('NAO_ENCONTRADO', 'Férias coletivas não encontradas', 404); return c; };
function collShape(cid, actor, c) {
  const scope = sc(actor, cid);
  const out = { ...c, unit_ids: json(c.unit_ids, []), department_ids: json(c.department_ids, []), excluded: json(c.excluded, []), status_label: COLL_STATUS[c.status] };
  if (c.status === 'rascunho') {
    try { const sim = computeCollective(cid, { ...out, small_business: c.small_business }, c.id); out.simulation = { ...sim, members: sim.members.filter((m) => unitInScope(scope, m.unit_id)), excluded: sim.excluded }; } catch (err) { out.simulation_error = err.message; }
  } else {
    out.members = db.prepare('SELECT m.*, e.name, e.unit_id FROM hr_collective_members m JOIN hr_employees e ON e.id = m.employee_id WHERE m.collective_id = ? ORDER BY e.name').all(c.id)
      .filter((m) => unitInScope(scope, m.unit_id)).map((m) => ({ ...m, leave_ids: json(m.leave_ids, []), warnings: json(m.warnings, []) }));
  }
  out.refs = COLLECTIVE_REFS; out.proportional_note = PROPORTIONAL_NOTE;
  return out;
}
export function listCollective(cid, actor) {
  viewer(actor);
  const rows = comTeto('SELECT c.*, (SELECT COUNT(*) FROM hr_collective_members m WHERE m.collective_id = c.id) AS members FROM hr_collective_vacations c WHERE c.company_id = ? ORDER BY c.start_date DESC, c.id DESC', [cid], 100); // 222 (P-221a)
  return { list: rows.map((c) => ({ ...c, status_label: COLL_STATUS[c.status] })), ...tetoDe(rows), refs: COLLECTIVE_REFS, can_manage: can(actor, 'rh.gerenciar'), can_confirm: can(actor, 'rh.aprovar_ferias') };
}
export function getCollective(cid, actor, id) { viewer(actor); return collShape(cid, actor, collRow(cid, id)); }
export function simulateCollective(cid, actor, b = {}) {
  manager(actor);
  notRestricted(actor, cid, 'Funcionário restrito às suas unidades não programa férias coletivas (abrangem a empresa)');
  return computeCollective(cid, b);
}
function collValues(cid, b) {
  const sim = computeCollective(cid, b);
  return { sim, v: { entity_id: sim.scope.entity, unit_ids: JSON.stringify(sim.scope.units), department_ids: JSON.stringify(sim.scope.deps), excluded: JSON.stringify(sim.scope.excluded), start_date: sim.start, end_date: sim.end, days: sim.days, small_business: truthy(b.small_business) ? 1 : 0, note: longTxt(b.note, 1000) } };
}
export function createCollective(cid, actor, b = {}) {
  const u = manager(actor);
  notRestricted(actor, cid, 'Funcionário restrito às suas unidades não programa férias coletivas (abrangem a empresa)');
  const { sim, v } = collValues(cid, b);
  const t = now();
  const id = Number(db.prepare(`INSERT INTO hr_collective_vacations (company_id, entity_id, unit_ids, department_ids, excluded, start_date, end_date, days, small_business, note, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, v.entity_id, v.unit_ids, v.department_ids, v.excluded, v.start_date, v.end_date, v.days, v.small_business, v.note, u.id, t, t).lastInsertRowid);
  audit(cid, who(u), 'rh.coletivas_criadas', 'hr_collective_vacation', id, { inicio: v.start_date, dias: v.days, colaboradores: sim.members.length });
  return getCollective(cid, actor, id);
}
export function updateCollective(cid, actor, id, b = {}) {
  const u = manager(actor);
  notRestricted(actor, cid, 'Funcionário restrito às suas unidades não programa férias coletivas (abrangem a empresa)');
  const c = collRow(cid, id);
  if (c.status === 'rascunho') {
    const cur = { entity_id: c.entity_id, unit_ids: json(c.unit_ids, []), department_ids: json(c.department_ids, []), excluded: json(c.excluded, []), start_date: c.start_date, end_date: c.end_date, small_business: c.small_business, note: c.note };
    const merged = { ...cur, ...b };
    if (b.days !== undefined && b.end_date === undefined) delete merged.end_date;
    const { v } = collValues(cid, merged);
    db.prepare('UPDATE hr_collective_vacations SET entity_id = ?, unit_ids = ?, department_ids = ?, excluded = ?, start_date = ?, end_date = ?, days = ?, small_business = ?, note = ?, updated_at = ? WHERE id = ?')
      .run(v.entity_id, v.unit_ids, v.department_ids, v.excluded, v.start_date, v.end_date, v.days, v.small_business, v.note, now(), c.id);
  }
  // comunicações (art. 139 §§2º e 3º): datas podem ser registradas também depois de confirmada
  const n = {};
  for (const k of ['mte_notified_on', 'union_notified_on', 'posted_on']) if (b[k] !== undefined) n[k] = dateOr(b[k], 'Data da comunicação');
  if (Object.keys(n).length) db.prepare(`UPDATE hr_collective_vacations SET ${Object.keys(n).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(n), now(), c.id);
  audit(cid, who(u), 'rh.coletivas_editadas', 'hr_collective_vacation', c.id, { campos: Object.keys(b) });
  return getCollective(cid, actor, c.id);
}
/** Confirmar: SÓ quem aprova férias (rh.aprovar_ferias), pessoa. Gera as férias (e a licença dos dias além do proporcional). */
export function confirmCollective(cid, actor, id) {
  const u = approver(actor);
  notRestricted(actor, cid, 'Funcionário restrito às suas unidades não confirma férias coletivas (abrangem a empresa)');
  const c = collRow(cid, id);
  if (c.status !== 'rascunho') throw fail('SITUACAO_INVALIDA', 'Só férias coletivas em rascunho podem ser confirmadas', 409);
  const sim = computeCollective(cid, { entity_id: c.entity_id, unit_ids: json(c.unit_ids, []), department_ids: json(c.department_ids, []), excluded: json(c.excluded, []), start_date: c.start_date, end_date: c.end_date, small_business: c.small_business }, c.id);
  if (!sim.members.length) throw fail('SEM_COLABORADORES', 'Nenhum colaborador entra nestas férias coletivas', 409);
  for (const m of sim.members) assertMonthOpen(cid, m.employee_id, c.start_date, c.end_date, `as férias de ${m.name}`);
  const t = now();
  const tag = `Férias coletivas nº ${c.id} `;
  const insLeave = db.prepare(`INSERT INTO hr_leaves (company_id, employee_id, kind, start_date, end_date, days, period_start, status, note, notice_date, legal_warnings, created_by, created_at, updated_at, approved_by, approved_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const genWarn = sim.warnings.map((w) => w.message);
  db.transaction(() => {
    for (const m of sim.members) {
      const leaveIds = [];
      for (const ch of m.chunks) leaveIds.push(Number(insLeave.run(cid, m.employee_id, 'ferias', ch.start, ch.end, ch.days, ch.period_start, 'aprovada', `${tag}(${brDate(c.start_date)} a ${brDate(c.end_date)})${m.situation === 'proporcional' ? ' — proporcionais (CLT art. 140)' : ''}${ch.antecipado ? ' — dias adiantados do período em aquisição' : ''}`, today(), JSON.stringify([...genWarn, ...m.warnings]), u.id, t, t, u.id, t).lastInsertRowid));
      if (m.extra_days) {
        const s0 = addDays(c.start_date, m.vacation_days);
        leaveIds.push(Number(insLeave.run(cid, m.employee_id, 'licenca', s0, c.end_date, m.extra_days, null, 'registrado', `${tag}— ${m.extra_days} dia(s) além das férias proporcionais (CLT art. 140); tratamento definido pela contabilidade`, null, null, u.id, t, t, null, null).lastInsertRowid));
      }
      if (m.new_anchor) db.prepare('UPDATE hr_employees SET vacation_anchor_date = ?, updated_at = ? WHERE id = ?').run(m.new_anchor, t, m.employee_id);
      db.prepare('INSERT INTO hr_collective_members (company_id, collective_id, employee_id, situation, months, proportional_days, vacation_days, extra_days, leave_ids, previous_anchor, new_anchor, warnings, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(cid, c.id, m.employee_id, m.situation, m.months, m.proportional_days, m.vacation_days, m.extra_days, JSON.stringify(leaveIds), m.previous_anchor, m.new_anchor, JSON.stringify(m.warnings), t);
      log(m.employee_id, u.id, `🏝️ Férias coletivas confirmadas: ${brDate(c.start_date)} a ${brDate(c.end_date)} · ${m.vacation_days} dia(s) de férias${m.situation === 'proporcional' ? ` proporcionais (${m.months} mês(es)) · período aquisitivo novo a partir de ${brDate(m.new_anchor)} (CLT art. 140)` : ''}${m.extra_days ? ` + ${m.extra_days} dia(s) de licença` : ''}`);
    }
    db.prepare("UPDATE hr_collective_vacations SET status = 'confirmada', confirmed_by = ?, confirmed_at = ?, updated_at = ? WHERE id = ?").run(u.id, t, t, c.id);
  })();
  audit(cid, who(u), 'rh.coletivas_confirmadas', 'hr_collective_vacation', c.id, { colaboradores: sim.members.length, inicio: c.start_date, dias: c.days });
  return getCollective(cid, actor, c.id);
}
/** Cancelar: rascunho (quem gerencia o RH) ou confirmada (quem aprova férias) — cancela as férias geradas; nada se apaga. */
export function cancelCollective(cid, actor, id, b = {}) {
  const c = collRow(cid, id);
  const u = c.status === 'confirmada' ? approver(actor) : manager(actor);
  notRestricted(actor, cid, 'Funcionário restrito às suas unidades não cancela férias coletivas');
  if (c.status === 'cancelada') throw fail('SITUACAO_INVALIDA', 'Já cancelada', 409);
  const reason = txt(b.reason, 500);
  if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo do cancelamento');
  const members = db.prepare('SELECT * FROM hr_collective_members WHERE collective_id = ?').all(c.id);
  for (const m of members) assertMonthOpen(cid, m.employee_id, c.start_date, c.end_date, 'as férias coletivas');
  const t = now();
  db.transaction(() => {
    for (const m of members) {
      for (const lid of json(m.leave_ids, [])) db.prepare("UPDATE hr_leaves SET status = 'cancelada', canceled_by = ?, canceled_at = ?, cancel_reason = ?, updated_at = ? WHERE id = ? AND status IN ('aprovada','registrado')").run(u.id, t, `Férias coletivas nº ${c.id} canceladas: ${reason}`, t, lid);
      if (m.new_anchor) db.prepare('UPDATE hr_employees SET vacation_anchor_date = ?, updated_at = ? WHERE id = ? AND vacation_anchor_date = ?').run(m.previous_anchor, t, m.employee_id, m.new_anchor);
      log(m.employee_id, u.id, `🚫 Férias coletivas de ${brDate(c.start_date)} canceladas: ${reason}`);
    }
    db.prepare("UPDATE hr_collective_vacations SET status = 'cancelada', canceled_by = ?, canceled_at = ?, cancel_reason = ?, updated_at = ? WHERE id = ?").run(u.id, t, reason, t, c.id);
  })();
  audit(cid, who(u), 'rh.coletivas_canceladas', 'hr_collective_vacation', c.id, { reason, colaboradores: members.length });
  return getCollective(cid, actor, c.id);
}
/** Texto do aviso para afixar e da comunicação (art. 139 §§2º e 3º) — a empresa confere e assina. */
export function collectiveNotice(cid, actor, id) {
  viewer(actor);
  const c = collShape(cid, actor, collRow(cid, id));
  const co = nomeDaEmpresa(cid); // 205 (P-204b): nome fantasia do CNPJ, nunca o nome técnico do cadastro
  const ent = c.entity_id ? db.prepare('SELECT razao, cnpj FROM legal_entities WHERE id = ?').get(c.entity_id) : null;
  const units = c.unit_ids.length ? db.prepare(`SELECT name FROM units WHERE id IN (${c.unit_ids.map(() => '?').join(',')})`).pluck().all(...c.unit_ids) : [];
  const deps = c.department_ids.length ? db.prepare(`SELECT name FROM departments WHERE id IN (${c.department_ids.map(() => '?').join(',')})`).pluck().all(...c.department_ids) : [];
  const where = [units.length ? `estabelecimentos: ${units.join(', ')}` : null, deps.length ? `setores: ${deps.join(', ')}` : null].filter(Boolean).join('; ') || 'todos os estabelecimentos e setores';
  return {
    title: 'AVISO DE FÉRIAS COLETIVAS',
    body: `${ent ? `${ent.razao}${ent.cnpj ? ` (CNPJ ${ent.cnpj})` : ''}` : co} comunica que concederá férias coletivas de ${brDate(c.start_date)} a ${brDate(c.end_date)} (${c.days} dias corridos), abrangendo ${where}, nos termos dos arts. 139 e 140 da CLT. Os empregados com menos de 12 meses de contrato gozarão férias proporcionais, iniciando-se novo período aquisitivo (art. 140).`,
    refs: [COLLECTIVE_REFS.art139p2, COLLECTIVE_REFS.art139p3, ...(c.small_business ? [COLLECTIVE_REFS.lc123] : [])],
    sent: { mte: c.mte_notified_on, union: c.union_notified_on, posted: c.posted_on },
  };
}

// ========================================================================== 5. ASO: ALERTAS
export const ASO_SETTING = 'rh_aso_regras';
export const ASO_NOTE = 'A periodicidade do ASO periódico é a do PCMSO da empresa, informada no cargo (🏷️ Cargos e salários). O alerta de ASO de retorno só aparece se a empresa informar a partir de quantos dias de afastamento ele é pedido (conforme o PCMSO). O sistema não presume prazos.';
const ASO_WARN_DAYS = 30;
export function asoRules(cid) { const r = json(companySetting(cid, ASO_SETTING, '{}'), {}) || {}; return { return_after_days: r.return_after_days ?? null }; }
export function saveAsoRules(cid, actor, b = {}) {
  const u = manager(actor);
  notRestricted(actor, cid, 'Funcionário restrito às suas unidades não muda as regras da empresa');
  let v = null;
  if (b.return_after_days !== '' && b.return_after_days != null) { v = Number(b.return_after_days); if (!Number.isInteger(v) || v < 1 || v > 365) throw fail('REGRA_INVALIDA', 'Dias de afastamento para o ASO de retorno: 1 a 365 (ou vazio)'); }
  setCompanySetting(cid, ASO_SETTING, JSON.stringify({ return_after_days: v, updated_by: u.id, updated_at: now() }));
  audit(cid, who(u), 'rh.aso_regras', 'company_setting', ASO_SETTING, { retorno_dias: v });
  return { rules: asoRules(cid), note: ASO_NOTE };
}
/** Alertas de ASO dos colaboradores ativos (sem conferir permissão: uso interno; o escopo vem de fora). */
export function asoAlertsFor(cid, scope = null) {
  const day = today(); const limit = addDays(day, ASO_WARN_DAYS);
  const rules = asoRules(cid);
  const uc = unitClause(scope, 'e.unit_id');
  const emps = db.prepare(`SELECT e.id, e.name, e.role_title, e.admission_date, e.unit_id, p.title AS position_title, p.aso_months FROM hr_employees e LEFT JOIN hr_positions p ON p.id = e.position_id
    WHERE e.company_id = ? AND e.status = 'ativo'${uc.sql} ORDER BY e.name`).all(cid, ...uc.args);
  const docs = db.prepare("SELECT id, aso_kind, issued_at, expires_at FROM hr_documents WHERE employee_id = ? AND type = 'aso' AND archived_at IS NULL ORDER BY COALESCE(issued_at, '') DESC, id DESC");
  const lv = db.prepare("SELECT kind, start_date, end_date, days FROM hr_leaves WHERE employee_id = ? AND status = 'registrado' AND kind IN ('atestado','afastamento') AND days >= ? AND end_date < ? AND end_date >= ? ORDER BY end_date DESC LIMIT 1");
  const out = [];
  for (const e of emps) {
    const list = docs.all(e.id).filter((d) => d.aso_kind !== 'demissional');
    const base = { employee_id: e.id, name: e.name, role_title: e.position_title || e.role_title, aso_months: e.aso_months || null };
    if (!list.length) { out.push({ ...base, code: 'SEM_ASO', severity: 'alto', message: 'Nenhum ASO cadastrado (admissional)' }); continue; }
    const last = list[0];
    const due = last.expires_at || (e.aso_months && last.issued_at ? addDays(addMonths(last.issued_at, e.aso_months), -1) : null);
    if (due && due < day) out.push({ ...base, code: 'ASO_VENCIDO', severity: 'alto', due, last_kind: last.aso_kind, message: `ASO ${ASO_KINDS[last.aso_kind]?.toLowerCase() || ''} venceu em ${brDate(due)} — agendar o periódico` });
    else if (due && due <= limit) out.push({ ...base, code: 'ASO_VENCENDO', severity: 'medio', due, last_kind: last.aso_kind, message: `ASO periódico até ${brDate(due)}` });
    else if (!due && !e.aso_months) out.push({ ...base, code: 'SEM_PERIODICIDADE', severity: 'baixo', last_kind: last.aso_kind, message: 'ASO sem validade e cargo sem periodicidade: informe a periodicidade no cargo (PCMSO)' });
    if (rules.return_after_days) {
      const l = lv.get(e.id, rules.return_after_days, day, addDays(day, -120));
      if (l && !list.some((d) => d.aso_kind === 'retorno' && d.issued_at && d.issued_at >= l.start_date)) {
        out.push({ ...base, code: 'ASO_RETORNO', severity: 'alto', due: addDays(l.end_date, 1), message: `Voltou de ${LEAVE_KINDS[l.kind].toLowerCase()} de ${l.days} dias em ${brDate(addDays(l.end_date, 1))}: falta o ASO de retorno ao trabalho` });
      }
    }
  }
  out.push(...roleChangeAsoAlerts(cid, emps)); // 112
  return out;
}
export function asoAlerts(cid, actor) { manager(actor); return { list: asoAlertsFor(cid, sc(actor, cid)), rules: asoRules(cid), kinds: ASO_KINDS, note: ASO_NOTE }; }

// ========================================================================== RESUMO E ROTAS
export function gestaoSummary(cid, actor) {
  const u = human(actor);
  const scope = sc(actor, cid);
  const out = { avaliacoes_para_mim: db.prepare(`SELECT COUNT(*) FROM hr_reviews r JOIN hr_review_cycles c ON c.id = r.cycle_id WHERE r.company_id = ? AND r.evaluator_user_id = ? AND r.manager_submitted_at IS NULL AND r.canceled_at IS NULL AND c.status = 'aberto'`).pluck().get(cid, u.id) };
  if (can(actor, 'rh.gerenciar')) {
    const a = asoAlertsFor(cid, scope);
    out.aso_alertas = a.filter((x) => x.severity !== 'baixo').length;
    out.coletivas_rascunho = db.prepare("SELECT COUNT(*) FROM hr_collective_vacations WHERE company_id = ? AND status = 'rascunho'").pluck().get(cid);
    const prev = addMonths(`${today().slice(0, 7)}-01`, -1).slice(0, 7);
    out.mes_anterior = prev;
    out.mes_anterior_fechado = !!db.prepare("SELECT 1 FROM hr_month_closings WHERE company_id = ? AND ref_month = ? AND status = 'fechado' AND entity_id IS NULL").get(cid, prev);
  }
  return out;
}

export function rhGestaoRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('RH (gestão):', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => req.body || {};
  const qs = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  r.get('/gestao/resumo', auth, wrap((req) => gestaoSummary(cid(req), actor(req))));
  // avaliação de desempenho
  r.get('/avaliacoes/formularios', auth, wrap((req) => listForms(cid(req), actor(req))));
  r.post('/avaliacoes/formularios', auth, wrap((req) => saveForm(cid(req), actor(req), null, b(req))));
  r.put('/avaliacoes/formularios/:id', auth, wrap((req) => saveForm(cid(req), actor(req), req.params.id, b(req))));
  r.get('/avaliacoes/ciclos', auth, wrap((req) => listCycles(cid(req), actor(req))));
  r.post('/avaliacoes/ciclos', auth, wrap((req) => createCycle(cid(req), actor(req), b(req))));
  r.get('/avaliacoes/ciclos/:id', auth, wrap((req) => cycleDetail(cid(req), actor(req), req.params.id)));
  r.post('/avaliacoes/ciclos/:id/colaboradores', auth, wrap((req) => addToCycle(cid(req), actor(req), req.params.id, b(req))));
  r.post('/avaliacoes/ciclos/:id/encerrar', auth, wrap((req) => closeCycle(cid(req), actor(req), req.params.id)));
  r.get('/avaliacoes/minhas', auth, wrap((req) => myReviews(cid(req), actor(req))));
  r.post('/avaliacoes/acoes/:id', auth, wrap((req) => updateAction(cid(req), actor(req), req.params.id, b(req))));
  r.get('/avaliacoes/:id', auth, wrap((req) => getReview(cid(req), actor(req), req.params.id)));
  r.post('/avaliacoes/:id/autoavaliacao', auth, wrap((req) => submitSelf(cid(req), actor(req), req.params.id, b(req))));
  r.post('/avaliacoes/:id/gestor', auth, wrap((req) => submitManager(cid(req), actor(req), req.params.id, b(req))));
  r.post('/avaliacoes/:id/compartilhar', auth, wrap((req) => shareReview(cid(req), actor(req), req.params.id)));
  r.post('/avaliacoes/:id/ciente', auth, wrap((req) => acknowledgeReview(cid(req), actor(req), req.params.id, b(req))));
  r.put('/avaliacoes/:id/avaliador', auth, wrap((req) => setEvaluator(cid(req), actor(req), req.params.id, b(req))));
  r.post('/avaliacoes/:id/acoes', auth, wrap((req) => addAction(cid(req), actor(req), req.params.id, b(req))));
  // escalas
  r.get('/escalas', auth, wrap((req) => scheduleView(cid(req), actor(req), qs(req))));
  r.post('/escalas', auth, wrap((req) => setSchedule(cid(req), actor(req), b(req))));
  r.post('/escalas/revezamento', auth, wrap((req) => applyRotation(cid(req), actor(req), b(req))));
  r.get('/escalas/minha', auth, wrap((req) => mySchedule(cid(req), actor(req))));
  r.get('/escalas/turnos', auth, wrap((req) => listShifts(cid(req), actor(req), qs(req))));
  r.post('/escalas/turnos', auth, wrap((req) => saveShift(cid(req), actor(req), null, b(req))));
  r.put('/escalas/turnos/:id', auth, wrap((req) => saveShift(cid(req), actor(req), req.params.id, b(req))));
  r.get('/escalas/regras', auth, wrap((req) => { scheduleViewer(actor(req)); return { rules: scheduleRules(cid(req)), note: SCHEDULE_NOTE }; }));
  r.put('/escalas/regras', auth, wrap((req) => saveScheduleRules(cid(req), actor(req), b(req))));
  // férias coletivas
  r.get('/ferias-coletivas', auth, wrap((req) => listCollective(cid(req), actor(req))));
  r.post('/ferias-coletivas/simular', auth, wrap((req) => simulateCollective(cid(req), actor(req), b(req))));
  r.post('/ferias-coletivas', auth, wrap((req) => createCollective(cid(req), actor(req), b(req))));
  r.get('/ferias-coletivas/:id', auth, wrap((req) => getCollective(cid(req), actor(req), req.params.id)));
  r.put('/ferias-coletivas/:id', auth, wrap((req) => updateCollective(cid(req), actor(req), req.params.id, b(req))));
  r.post('/ferias-coletivas/:id/confirmar', auth, wrap((req) => confirmCollective(cid(req), actor(req), req.params.id)));
  r.post('/ferias-coletivas/:id/cancelar', auth, wrap((req) => cancelCollective(cid(req), actor(req), req.params.id, b(req))));
  r.get('/ferias-coletivas/:id/aviso', auth, wrap((req) => collectiveNotice(cid(req), actor(req), req.params.id)));
  // fechamento mensal
  r.get('/fechamentos', auth, wrap((req) => listClosings(cid(req), actor(req), qs(req))));
  r.get('/fechamentos/situacao', auth, wrap((req) => monthStatus(cid(req), actor(req), qs(req))));
  r.post('/fechamentos', auth, wrap((req) => closeMonth(cid(req), actor(req), b(req))));
  r.post('/fechamentos/:id/reabrir', auth, wrap((req) => reopenMonth(cid(req), actor(req), req.params.id, b(req))));
  // ASO
  r.get('/aso/alertas', auth, wrap((req) => asoAlerts(cid(req), actor(req))));
  r.get('/aso/regras', auth, wrap((req) => { manager(actor(req)); return { rules: asoRules(cid(req)), note: ASO_NOTE }; }));
  r.put('/aso/regras', auth, wrap((req) => saveAsoRules(cid(req), actor(req), b(req))));
  return r;
}
