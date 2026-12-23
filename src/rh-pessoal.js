// ---------------------------------------------------------------------------
// SAL PEOPLE — departamento pessoal (migração 089). Complementa src/rh.js (colaboradores, documentos, férias, ponto e
// banco de horas) com o que o RH faz no dia a dia e que não depende de terceiros:
//  1. CHECKLISTS DE ADMISSÃO E DE DESLIGAMENTO: cada empresa tem o seu modelo (começa com sugestões editáveis — são
//     passos de processo, não regra legal). O RH inicia o checklist do colaborador, marca o que foi feito ou "não se
//     aplica" (com quem e quando) e vê o que falta. Dois itens são conferidos pelo sistema: "devolução dos itens"
//     (só fecha sem itens pendentes de devolução) e "acesso ao ZapDesk revogado" (só fecha com o usuário ligado
//     desativado). A revogação desativa o usuário e encerra as sessões dele — SÓ o administrador, pessoa.
//  2. ITENS ENTREGUES (EPI, uniforme, chave, equipamento, crachá/cartão): entrega com data, quantidade, tamanho, nº do
//     CA (EPI) e ficha assinada cifrada; devolução com data e estado; lançamento errado é cancelado com motivo.
//  3. SOLICITAÇÕES DO COLABORADOR (autoatendimento): quem tem usuário ligado a um colaborador ativo pede atestado,
//     declaração, ajuste de ponto ou outro assunto, com anexo cifrado. O RH (rh.gerenciar) aprova ou recusa — nunca a
//     própria solicitação. Aprovar atestado lança o afastamento (hr_leaves); aprovar ajuste de ponto troca as marcações
//     do dia (as anteriores ficam guardadas na solicitação); declaração é atendida com resposta e anexo opcional.
//  4. CARGOS E SALÁRIOS: tabela de cargos da empresa (CBO, setor, descrição, faixa salarial mínima/máxima informada
//     pela empresa — o sistema não sugere valores). O colaborador pode ser ligado ao cargo; quem gerencia o RH vê quem
//     está fora da faixa.
//  5. EXPORTAÇÃO PARA A CONTABILIDADE: eventos do mês por colaborador (faltas, atestados, afastamentos, licenças, férias,
//     abono, horas extras, noturnas, atrasos, saldo do banco de horas) em CSV (;) para o escritório que faz a folha.
//     Não calcula a folha nem gera eSocial; cada exportação fica registrada (quem, quando, mês e hash do arquivo).
// Lion/IA: nada daqui é executado por ele (todas as funções exigem pessoa; permissões rh.* são HUMAN_ONLY).
// Restrito às suas unidades: só vê/mexe no que é dos colaboradores das suas unidades (src/core/escopo.js).
// Documentação: docs/RH.md (seção "Departamento pessoal").
// ---------------------------------------------------------------------------
import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import { db } from './db.js';
import { comTeto, levarTeto, comLista } from './core/lista-teto.js'; // 219 (P-215a): listas com teto informam o total
import { migration, hasColumn } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { setorPertence } from './core/setores-empresa.js'; // 210
import { digits } from './core/validate.js';
import { PermissionError, can } from './core/permissions.js';
import { unitInScope, unitClause } from './core/escopo.js';
import { _rh, monthSummary, workedMinutes, BONDS, fmtMin, hourRules, assertMonthOpen } from './rh.js';
import { closeMonth } from './rh-fechamento.js'; // 104: "exportar e fechar o mês"

const { human, viewer, manager, empRow, sc, fail, txt, longTxt, dateOr, truthy, log, storeFile, readStored, who, isAdmin, brDate, now, range, monthOk, bankSummaryOf, MAX_FILE } = _rh;

migration('089_rh_pessoal', (d) => {
  if (!hasColumn('hr_employees', 'position_id')) d.exec('ALTER TABLE hr_employees ADD COLUMN position_id INTEGER'); // cargo da tabela (hr_positions)
  d.exec(`
  CREATE TABLE IF NOT EXISTS hr_checklist_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    kind TEXT NOT NULL,                         -- admissao | desligamento
    label TEXT NOT NULL,
    item_key TEXT,                              -- itens conferidos pelo sistema: devolucao | acesso
    position INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,          -- trocar o modelo desativa as linhas antigas (nada se apaga)
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_hr_cl_tpl ON hr_checklist_templates(company_id, kind, active);
  CREATE TABLE IF NOT EXISTS hr_checklist_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    employee_id INTEGER NOT NULL REFERENCES hr_employees(id),
    kind TEXT NOT NULL,                         -- admissao | desligamento
    label TEXT NOT NULL, item_key TEXT, position INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pendente',    -- pendente | feito | nao_se_aplica
    note TEXT, done_by INTEGER, done_at INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_hr_cl_items ON hr_checklist_items(employee_id, kind);
  CREATE INDEX IF NOT EXISTS idx_hr_cl_items_co ON hr_checklist_items(company_id, status);
  CREATE TABLE IF NOT EXISTS hr_issued_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    employee_id INTEGER NOT NULL REFERENCES hr_employees(id),
    kind TEXT NOT NULL,                         -- epi | uniforme | chave | equipamento | cracha | outro
    description TEXT NOT NULL, ca_number TEXT, size TEXT, quantity INTEGER NOT NULL DEFAULT 1,
    issued_on TEXT NOT NULL, must_return INTEGER NOT NULL DEFAULT 1,
    file TEXT, file_name TEXT, mime TEXT, size_bytes INTEGER,   -- ficha/termo assinado (cifrado)
    returned_on TEXT, return_note TEXT, returned_by INTEGER,
    canceled_at INTEGER, canceled_by INTEGER, cancel_reason TEXT,
    note TEXT, created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_hr_issued ON hr_issued_items(employee_id);
  CREATE INDEX IF NOT EXISTS idx_hr_issued_co ON hr_issued_items(company_id, returned_on);
  CREATE TABLE IF NOT EXISTS hr_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    employee_id INTEGER NOT NULL REFERENCES hr_employees(id),
    kind TEXT NOT NULL,                         -- atestado | declaracao | ajuste_ponto | outro
    status TEXT NOT NULL DEFAULT 'pendente',    -- pendente | aprovada | recusada | cancelada
    body TEXT,                                  -- pedido / motivo
    start_date TEXT, end_date TEXT, days INTEGER,   -- atestado
    date TEXT, marks TEXT, previous_marks TEXT,     -- ajuste de ponto (JSON das marcações pedidas e das anteriores)
    file TEXT, file_name TEXT, mime TEXT, size_bytes INTEGER,          -- anexo do colaborador (cifrado)
    reply TEXT, reply_file TEXT, reply_file_name TEXT, reply_mime TEXT, -- resposta do RH (declaração)
    leave_id INTEGER,                           -- atestado aprovado → hr_leaves
    requested_by INTEGER, created_at INTEGER NOT NULL,
    decided_by INTEGER, decided_at INTEGER, canceled_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_hr_req ON hr_requests(company_id, status);
  CREATE INDEX IF NOT EXISTS idx_hr_req_emp ON hr_requests(employee_id);
  CREATE TABLE IF NOT EXISTS hr_positions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    title TEXT NOT NULL, cbo TEXT, department_id INTEGER, description TEXT,
    salary_min_cents INTEGER, salary_max_cents INTEGER,   -- faixa informada pela empresa (sensível)
    active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_hr_pos_title ON hr_positions(company_id, title);
  CREATE TABLE IF NOT EXISTS hr_exports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    ref_month TEXT NOT NULL, entity_id INTEGER, rows INTEGER NOT NULL, file_hash TEXT NOT NULL,
    user_id INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_hr_exports ON hr_exports(company_id, ref_month);`);
});

// 104: periodicidade do ASO por cargo (meses; vazio = sem alerta de periódico), conforme o PCMSO da empresa.
migration('104_rh_cargos_aso', (d) => {
  if (!hasColumn('hr_positions', 'aso_months')) d.exec('ALTER TABLE hr_positions ADD COLUMN aso_months INTEGER');
});

// ========================================================================== CONSTANTES
export const CHECKLIST_KINDS = { admissao: 'Admissão e integração', desligamento: 'Desligamento' };
/** Sugestões iniciais (passos de processo, editáveis pela empresa; não são exigência legal). */
export const DEFAULT_CHECKLISTS = {
  admissao: [
    { label: 'Documentos pessoais recebidos e cadastrados (RG/CPF, comprovante de endereço)' },
    { label: 'CTPS / contrato de trabalho ou de prestação de serviço assinado' },
    { label: 'ASO admissional anexado (📄 Documentos)' },
    { label: 'CNH conferida e anexada (motoristas e quem dirige carros da frota)' },
    { label: 'Dados bancários informados' },
    { label: 'Dados enviados à contabilidade para o registro' },
    { label: 'Usuário do ZapDesk criado e ligado ao colaborador (se for usar o sistema)' },
    { label: 'Uniforme, EPI, chaves e equipamentos entregues (🎒 Itens entregues)' },
    { label: 'Apresentação à equipe e à unidade (integração)' },
    { label: 'Trilha de treinamento iniciada (Qualidade e treinamento)' },
  ],
  desligamento: [
    { label: 'Uniforme, EPI, chaves e equipamentos devolvidos', item_key: 'devolucao' },
    { label: 'Acesso ao ZapDesk revogado', item_key: 'acesso' },
    { label: 'Outros acessos encerrados (e-mail, grupos de WhatsApp, cartões)' },
    { label: 'ASO demissional anexado, quando exigido' },
    { label: 'Dados do desligamento enviados à contabilidade (rescisão)' },
    { label: 'Entrevista de desligamento feita' },
  ],
};
export const ITEM_KEYS = { devolucao: 'Conferido pelo sistema: só fecha sem itens pendentes de devolução', acesso: 'Conferido pelo sistema: só fecha com o usuário do ZapDesk desativado' };
export const ISSUED_KINDS = { epi: 'EPI', uniforme: 'Uniforme', chave: 'Chave', equipamento: 'Equipamento (celular, notebook, rádio...)', cracha: 'Crachá / cartão', outro: 'Outro' };
export const REQUEST_KINDS = { atestado: 'Atestado médico', declaracao: 'Declaração', ajuste_ponto: 'Ajuste de ponto', outro: 'Outro assunto' };
export const REQUEST_STATUS = { pendente: 'Aguardando o RH', aprovada: 'Aprovada / atendida', recusada: 'Recusada', cancelada: 'Cancelada' };
export const EXPORT_NOTE = 'Eventos do mês para conferência e lançamento pela contabilidade. NÃO é a folha de pagamento: não calcula salário, INSS, IRRF, FGTS nem eSocial. Horas em h:mm. Os percentuais de horas extras e o adicional noturno ficam com a contabilidade (convenção coletiva).';

const CL_ITEM_STATUS = { pendente: 'Pendente', feito: 'Feito', nao_se_aplica: 'Não se aplica' };
const MAX_CL_ITEMS = 40;

// ========================================================================== AJUDANTES
function linkedEmployee(cid, actor) {
  const u = human(actor);
  return db.prepare("SELECT * FROM hr_employees WHERE company_id = ? AND user_id = ? AND status = 'ativo'").get(cid, u.id) || null;
}
function parseMarks(v) {
  const raw = Array.isArray(v) ? v.join(' ') : String(v ?? '');
  const out = [];
  for (const m of raw.matchAll(/(\d{1,2})\s*[:hH]\s*(\d{2})/g)) {
    const h = Number(m[1]); const mi = Number(m[2]);
    if (h > 23 || mi > 59) throw fail('MARCACAO_INVALIDA', `Horário inválido: ${m[0]}`);
    out.push(`${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`);
  }
  const all = [...new Set(out)].sort();
  if (!all.length) throw fail('SEM_MARCACOES', 'Informe as marcações corretas do dia (ex.: 08:00 12:00 13:00 17:00)');
  if (all.length > 12) throw fail('MARCACAO_INVALIDA', 'Marcações demais para um dia');
  return all;
}
const parseCentsIn = (v, label) => {
  if (v === '' || v == null) return null;
  const s = String(v).replace(/[R$\s]/g, '');
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s);
  if (!Number.isFinite(n) || n < 0 || n >= 1e8) throw fail('VALOR_INVALIDO', `${label} inválido`);
  return Math.round(n * 100);
};

// ========================================================================== 1. CHECKLISTS
function templateRows(cid, kind) {
  const rows = db.prepare('SELECT id, label, item_key, position FROM hr_checklist_templates WHERE company_id = ? AND kind = ? AND active = 1 ORDER BY position, id').all(cid, kind);
  return rows.length ? { custom: true, items: rows } : { custom: false, items: DEFAULT_CHECKLISTS[kind].map((x, i) => ({ id: null, label: x.label, item_key: x.item_key || null, position: i })) };
}
const kindOk = (kind) => { if (!CHECKLIST_KINDS[kind]) throw fail('TIPO', 'Checklist inválido (admissão ou desligamento)'); return kind; };

export function checklistTemplates(cid, actor) {
  viewer(actor);
  return Object.fromEntries(Object.keys(CHECKLIST_KINDS).map((k) => [k, templateRows(cid, k)]));
}
/** Troca o modelo da empresa (lista de textos; os itens conferidos pelo sistema podem ser mantidos pela chave). */
export function saveChecklistTemplate(cid, actor, kind, b = {}) {
  const u = manager(actor);
  kindOk(kind);
  const list = Array.isArray(b.items) ? b.items : String(b.items || '').split('\n');
  const items = list.map((x) => (typeof x === 'string' ? { label: x } : x)).map((x) => ({ label: txt(x.label, 200), item_key: ITEM_KEYS[x.item_key] ? x.item_key : null })).filter((x) => x.label);
  if (!items.length) throw fail('SEM_ITENS', 'Informe pelo menos um item');
  if (items.length > MAX_CL_ITEMS) throw fail('ITENS_DEMAIS', `No máximo ${MAX_CL_ITEMS} itens`);
  const t = now();
  db.transaction(() => {
    db.prepare('UPDATE hr_checklist_templates SET active = 0 WHERE company_id = ? AND kind = ? AND active = 1').run(cid, kind);
    const ins = db.prepare('INSERT INTO hr_checklist_templates (company_id, kind, label, item_key, position, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    items.forEach((x, i) => ins.run(cid, kind, x.label, x.item_key, i, u.id, t));
  })();
  audit(cid, who(u), 'rh.checklist_modelo', 'hr_checklist_template', null, { kind, itens: items.length });
  return templateRows(cid, kind);
}

function itemShape(x) { return { ...x, status_label: CL_ITEM_STATUS[x.status] || x.status, auto_rule: x.item_key ? ITEM_KEYS[x.item_key] : null }; }
function checklistOf(e, kind) {
  const items = db.prepare(`SELECT i.*, u.name AS done_by_name FROM hr_checklist_items i LEFT JOIN users u ON u.id = i.done_by
    WHERE i.employee_id = ? AND i.kind = ? ORDER BY i.position, i.id`).all(e.id, kind).map(itemShape);
  const pend = items.filter((x) => x.status === 'pendente').length;
  return { kind, kind_label: CHECKLIST_KINDS[kind], started: items.length > 0, items, pending: pend, done: items.length - pend, complete: items.length > 0 && pend === 0 };
}
export function employeeChecklists(cid, actor, empId) {
  viewer(actor);
  const e = empRow(cid, empId, sc(actor, cid));
  return {
    employee: { id: e.id, name: e.name, status: e.status, termination_date: e.termination_date, user_id: e.user_id },
    user_active: e.user_id ? !!db.prepare('SELECT active FROM users WHERE id = ? AND company_id = ?').pluck().get(e.user_id, cid) : null,
    admissao: checklistOf(e, 'admissao'), desligamento: checklistOf(e, 'desligamento'),
    can_manage: can(actor, 'rh.gerenciar'), can_revoke: isAdmin(actor),
  };
}
export function startChecklist(cid, actor, empId, kind) {
  const u = manager(actor);
  kindOk(kind);
  const e = empRow(cid, empId, sc(actor, cid));
  if (db.prepare('SELECT 1 FROM hr_checklist_items WHERE employee_id = ? AND kind = ?').get(e.id, kind)) throw fail('JA_INICIADO', 'Este checklist já foi iniciado', 409);
  const t = now();
  const ins = db.prepare('INSERT INTO hr_checklist_items (company_id, employee_id, kind, label, item_key, position, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  db.transaction(() => { for (const x of templateRows(cid, kind).items) ins.run(cid, e.id, kind, x.label, x.item_key, x.position, u.id, t); })();
  log(e.id, u.id, `📋 Checklist de ${CHECKLIST_KINDS[kind].toLowerCase()} iniciado`);
  audit(cid, who(u), 'rh.checklist_iniciado', 'hr_employee', e.id, { kind });
  return employeeChecklists(cid, actor, e.id);
}
const pendingReturns = (empId) => db.prepare('SELECT COUNT(*) FROM hr_issued_items WHERE employee_id = ? AND must_return = 1 AND returned_on IS NULL AND canceled_at IS NULL').pluck().get(empId);
const userActive = (cid, userId) => !!db.prepare('SELECT active FROM users WHERE id = ? AND company_id = ?').pluck().get(userId, cid);

export function markChecklistItem(cid, actor, itemId, b = {}) {
  const u = manager(actor);
  const it = db.prepare('SELECT * FROM hr_checklist_items WHERE id = ? AND company_id = ?').get(Number(itemId), cid);
  if (!it) throw fail('NAO_ENCONTRADO', 'Item não encontrado', 404);
  const e = empRow(cid, it.employee_id, sc(actor, cid));
  const status = b.status || (truthy(b.done) ? 'feito' : 'pendente');
  if (!CL_ITEM_STATUS[status]) throw fail('SITUACAO_INVALIDA', 'Situação inválida');
  const note = b.note !== undefined ? longTxt(b.note, 500) : it.note;
  if (status === 'nao_se_aplica' && !note) throw fail('SEM_MOTIVO', 'Diga por que o item não se aplica');
  if (status === 'feito' && it.item_key === 'devolucao') {
    const n = pendingReturns(e.id);
    if (n) throw fail('ITENS_PENDENTES', `Ainda há ${n} item(ns) entregue(s) sem devolução (🎒 Itens entregues). Registre a devolução ou marque "não se aplica" com o motivo.`, 409);
  }
  if (status === 'feito' && it.item_key === 'acesso' && e.user_id && userActive(cid, e.user_id)) {
    throw fail('ACESSO_ATIVO', 'O usuário do ZapDesk ligado a este colaborador ainda está ativo. O administrador usa "Revogar acesso".', 409);
  }
  const t = now();
  db.prepare('UPDATE hr_checklist_items SET status = ?, note = ?, done_by = ?, done_at = ? WHERE id = ?').run(status, note, status === 'pendente' ? null : u.id, status === 'pendente' ? null : t, it.id);
  log(e.id, u.id, `📋 ${CHECKLIST_KINDS[it.kind]}: "${it.label}" → ${CL_ITEM_STATUS[status]}${note && status !== 'pendente' ? ` (${note})` : ''}`);
  audit(cid, who(u), 'rh.checklist_item', 'hr_checklist_item', it.id, { kind: it.kind, status });
  return employeeChecklists(cid, actor, e.id);
}

/** Revoga o acesso ao ZapDesk do colaborador (desativa o usuário e encerra as sessões). Só o administrador, pessoa. */
export function revokeAccess(cid, actor, empId, b = {}) {
  const u = human(actor);
  if (!isAdmin(actor)) throw new PermissionError('Só o administrador revoga o acesso ao ZapDesk (Ajustes › Usuários).');
  const e = empRow(cid, empId, sc(actor, cid));
  if (!e.user_id) throw fail('SEM_USUARIO', 'Este colaborador não tem usuário do ZapDesk ligado', 409);
  if (e.user_id === u.id) throw fail('PROPRIO_USUARIO', 'Você não pode revogar o seu próprio acesso', 409);
  const started = db.prepare("SELECT 1 FROM hr_checklist_items WHERE employee_id = ? AND kind = 'desligamento'").get(e.id);
  if (e.status === 'ativo' && !started && !truthy(b.confirm)) throw fail('COLABORADOR_ATIVO', 'O colaborador está ativo e sem checklist de desligamento. Confirme para revogar mesmo assim.', 409);
  const target = db.prepare('SELECT id, active, username FROM users WHERE id = ? AND company_id = ?').get(e.user_id, cid);
  if (!target) throw fail('NAO_ENCONTRADO', 'Usuário não encontrado', 404);
  const t = now();
  db.transaction(() => {
    db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(target.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
    db.prepare("UPDATE hr_checklist_items SET status = 'feito', done_by = ?, done_at = ?, note = COALESCE(note, 'Revogado pelo administrador') WHERE employee_id = ? AND item_key = 'acesso' AND status = 'pendente'").run(u.id, t, e.id);
  })();
  log(e.id, u.id, `🔒 Acesso ao ZapDesk revogado (usuário ${target.username} desativado e sessões encerradas)`);
  audit(cid, who(u), 'rh.acesso_revogado', 'user', target.id, { colaborador: e.id, ja_inativo: !target.active });
  return employeeChecklists(cid, actor, e.id);
}

/** Checklists em aberto (para o painel). */
export function openChecklists(cid, actor) {
  viewer(actor);
  const uc = unitClause(sc(actor, cid), 'e.unit_id');
  return db.prepare(`SELECT e.id AS employee_id, e.name, e.status, i.kind, SUM(i.status = 'pendente') AS pending, COUNT(*) AS total
    FROM hr_checklist_items i JOIN hr_employees e ON e.id = i.employee_id WHERE i.company_id = ?${uc.sql}
    GROUP BY e.id, i.kind HAVING pending > 0 ORDER BY i.kind DESC, e.name`).all(cid, ...uc.args).map((x) => ({ ...x, kind_label: CHECKLIST_KINDS[x.kind] }));
}

// ========================================================================== 2. ITENS ENTREGUES
function issuedShape(x) {
  const out = { ...x, kind_label: ISSUED_KINDS[x.kind] || x.kind, has_file: !!x.file, status: x.canceled_at ? 'cancelado' : x.returned_on ? 'devolvido' : x.must_return ? 'com_colaborador' : 'entregue' };
  delete out.file;
  return out;
}
function issuedRow(cid, id, scope) {
  const x = db.prepare('SELECT i.*, e.unit_id FROM hr_issued_items i JOIN hr_employees e ON e.id = i.employee_id WHERE i.id = ? AND i.company_id = ?').get(Number(id), cid);
  if (!x || !unitInScope(scope, x.unit_id)) throw fail('NAO_ENCONTRADO', 'Item não encontrado', 404);
  return x;
}
export function listIssued(cid, actor, empId) {
  manager(actor);
  const e = empRow(cid, empId, sc(actor, cid));
  return { list: db.prepare('SELECT * FROM hr_issued_items WHERE employee_id = ? ORDER BY canceled_at IS NOT NULL, returned_on IS NOT NULL, issued_on DESC, id DESC').all(e.id).map(issuedShape), pending_returns: pendingReturns(e.id), kinds: ISSUED_KINDS };
}
export function issueItem(cid, actor, empId, b = {}, file = null) {
  const u = manager(actor);
  const e = empRow(cid, empId, sc(actor, cid));
  if (!ISSUED_KINDS[b.kind]) throw fail('TIPO', 'Escolha o tipo do item');
  const description = txt(b.description, 200);
  if (!description) throw fail('SEM_DESCRICAO', 'Descreva o item (ex.: Botina de segurança, Chave da loja Centro, Celular Samsung A15)');
  const issuedOn = dateOr(b.issued_on, 'Data da entrega');
  if (!issuedOn) throw fail('SEM_DATA', 'Informe a data da entrega');
  const qty = b.quantity === undefined || b.quantity === '' ? 1 : Math.round(Number(b.quantity));
  if (!(qty >= 1 && qty <= 999)) throw fail('QUANTIDADE_INVALIDA', 'Quantidade inválida');
  const ca = b.ca_number ? digits(b.ca_number).slice(0, 10) || null : null;
  const mustReturn = b.must_return === undefined ? 1 : truthy(b.must_return) ? 1 : 0;
  const f = storeFile(file, 'it');
  const id = Number(db.prepare(`INSERT INTO hr_issued_items (company_id, employee_id, kind, description, ca_number, size, quantity, issued_on, must_return, file, file_name, mime, size_bytes, note, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, e.id, b.kind, description, ca, txt(b.size, 20), qty, issuedOn, mustReturn, f?.file ?? null, f?.file_name ?? null, f?.mime ?? null, f?.size ?? null, longTxt(b.note, 500), u.id, now()).lastInsertRowid);
  log(e.id, u.id, `🎒 Entregue: ${qty}× ${description} (${ISSUED_KINDS[b.kind]}) em ${brDate(issuedOn)}${f ? ' · ficha assinada anexada' : ''}`);
  audit(cid, who(u), 'rh.item_entregue', 'hr_issued_item', id, { kind: b.kind, qtd: qty });
  return listIssued(cid, actor, e.id);
}
export function returnItem(cid, actor, itemId, b = {}) {
  const u = manager(actor);
  const x = issuedRow(cid, itemId, sc(actor, cid));
  if (x.canceled_at || x.returned_on) throw fail('SITUACAO_INVALIDA', 'Este item já foi devolvido ou cancelado', 409);
  const on = dateOr(b.returned_on, 'Data da devolução');
  if (!on) throw fail('SEM_DATA', 'Informe a data da devolução');
  if (on < x.issued_on) throw fail('DATA_INVALIDA', 'A devolução não pode ser antes da entrega');
  db.prepare('UPDATE hr_issued_items SET returned_on = ?, return_note = ?, returned_by = ? WHERE id = ?').run(on, longTxt(b.return_note, 500), u.id, x.id);
  log(x.employee_id, u.id, `🎒 Devolvido: ${x.description} em ${brDate(on)}${b.return_note ? ` (${txt(b.return_note, 200)})` : ''}`);
  audit(cid, who(u), 'rh.item_devolvido', 'hr_issued_item', x.id, null);
  return listIssued(cid, actor, x.employee_id);
}
export function cancelIssued(cid, actor, itemId, b = {}) {
  const u = manager(actor);
  const x = issuedRow(cid, itemId, sc(actor, cid));
  if (x.canceled_at) throw fail('SITUACAO_INVALIDA', 'Este lançamento já foi cancelado', 409);
  const reason = txt(b.reason, 300);
  if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo do cancelamento');
  db.prepare('UPDATE hr_issued_items SET canceled_at = ?, canceled_by = ?, cancel_reason = ? WHERE id = ?').run(now(), u.id, reason, x.id);
  log(x.employee_id, u.id, `🚫 Entrega cancelada: ${x.description} (${reason})`);
  audit(cid, who(u), 'rh.item_cancelado', 'hr_issued_item', x.id, { reason });
  return listIssued(cid, actor, x.employee_id);
}
export function readIssuedFile(cid, actor, itemId) {
  const u = manager(actor);
  const x = issuedRow(cid, itemId, sc(actor, cid));
  if (!x.file) throw fail('NAO_ENCONTRADO', 'Sem anexo', 404);
  const buffer = readStored(x.file);
  audit(cid, who(u), 'rh.anexo_baixado', 'hr_issued_item', x.id, null);
  return { buffer, name: x.file_name, mime: x.mime };
}

// ========================================================================== 3. SOLICITAÇÕES DO COLABORADOR
function requestShape(r, { self = false, manage = false } = {}) {
  const out = { ...r, kind_label: REQUEST_KINDS[r.kind] || r.kind, status_label: REQUEST_STATUS[r.status] || r.status, has_file: !!r.file, has_reply_file: !!r.reply_file };
  for (const k of ['marks', 'previous_marks']) { try { out[k] = r[k] ? JSON.parse(r[k]) : null; } catch { out[k] = null; } }
  delete out.file; delete out.reply_file;
  // atestado: o pedido e o anexo podem ter dado de saúde — só o próprio colaborador e quem gerencia o RH
  if (!self && !manage) { out.body = null; out.file_name = null; out.has_file = false; }
  return out;
}
/** 104: mês da solicitação (atestado: período; ajuste: o dia; demais: quando foi pedida). */
const requestRange = (r) => (r.kind === 'atestado' ? [r.start_date, r.end_date] : r.kind === 'ajuste_ponto' ? [r.date, r.date] : [null, null]);
const REQ_SELECT = `SELECT r.*, e.name AS employee_name, e.registration, e.unit_id, ud.name AS decided_by_name FROM hr_requests r JOIN hr_employees e ON e.id = r.employee_id
  LEFT JOIN users ud ON ud.id = r.decided_by`;
function requestRow(cid, id) {
  const r = db.prepare(`${REQ_SELECT} WHERE r.id = ? AND r.company_id = ?`).get(Number(id), cid);
  if (!r) throw fail('NAO_ENCONTRADO', 'Solicitação não encontrada', 404);
  return r;
}

function cleanRequest(cid, e, b, file) {
  const kind = b.kind;
  if (!REQUEST_KINDS[kind]) throw fail('TIPO', 'Escolha o tipo da solicitação (atestado, declaração, ajuste de ponto ou outro)');
  const v = { kind, body: longTxt(b.body, 2000) };
  if (kind === 'atestado') {
    const r = range(b);
    if (r.start < e.admission_date) throw fail('DATA_INVALIDA', 'Data antes da admissão');
    Object.assign(v, { start_date: r.start, end_date: r.end, days: r.days });
    assertMonthOpen(cid, e.id, r.start, r.end, 'as solicitações'); // 104
    if (!file?.buffer?.length) throw fail('SEM_ANEXO', 'Anexe a foto ou o PDF do atestado');
  } else if (kind === 'ajuste_ponto') {
    const date = dateOr(b.date, 'Dia do ajuste');
    if (!date) throw fail('SEM_DATA', 'Informe o dia do ponto a ajustar');
    if (date < e.admission_date) throw fail('DATA_INVALIDA', 'Data antes da admissão');
    if (!v.body) throw fail('SEM_MOTIVO', 'Explique o motivo do ajuste (ex.: esqueci de marcar a saída)');
    assertMonthOpen(cid, e.id, date, date, 'o ponto'); // 104
    Object.assign(v, { date, marks: JSON.stringify(parseMarks(b.marks)) });
  } else if (!v.body) throw fail('SEM_TEXTO', kind === 'declaracao' ? 'Diga qual declaração precisa e para quê (ex.: vínculo empregatício para o banco)' : 'Descreva o pedido');
  return v;
}
function insertRequest(cid, e, u, v, file) {
  const f = storeFile(file, 'sol');
  const id = Number(db.prepare(`INSERT INTO hr_requests (company_id, employee_id, kind, body, start_date, end_date, days, date, marks, file, file_name, mime, size_bytes, requested_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, e.id, v.kind, v.body, v.start_date ?? null, v.end_date ?? null, v.days ?? null, v.date ?? null, v.marks ?? null, f?.file ?? null, f?.file_name ?? null, f?.mime ?? null, f?.size ?? null, u.id, now()).lastInsertRowid);
  log(e.id, u.id, `📨 Solicitação: ${REQUEST_KINDS[v.kind]}${f ? ' · com anexo' : ''}`);
  audit(cid, who(u), 'rh.solicitacao_criada', 'hr_request', id, { kind: v.kind });
  return id;
}

/** Autoatendimento: o colaborador ligado ao usuário vê o seu cadastro básico e as suas solicitações. */
export function myArea(cid, actor) {
  const e = linkedEmployee(cid, actor);
  if (!e) return { linked: false, request_kinds: REQUEST_KINDS };
  const reqs = db.prepare(`${REQ_SELECT} WHERE r.employee_id = ? ORDER BY r.id DESC LIMIT 100`).all(e.id).map((r) => requestShape(r, { self: true }));
  const items = db.prepare('SELECT * FROM hr_issued_items WHERE employee_id = ? AND canceled_at IS NULL ORDER BY issued_on DESC').all(e.id).map(issuedShape).map((x) => ({ id: x.id, kind_label: x.kind_label, description: x.description, quantity: x.quantity, issued_on: x.issued_on, returned_on: x.returned_on, status: x.status }));
  return { linked: true, employee: { id: e.id, name: e.name, role_title: e.role_title, admission_date: e.admission_date }, requests: reqs, items, request_kinds: REQUEST_KINDS, request_status: REQUEST_STATUS };
}
export function createMyRequest(cid, actor, b = {}, file = null) {
  const u = human(actor);
  const e = linkedEmployee(cid, actor);
  if (!e) throw fail('SEM_VINCULO', 'Seu usuário não está ligado a um colaborador ativo do RH. Peça ao RH para ligar o seu cadastro.', 403);
  const open = db.prepare("SELECT COUNT(*) FROM hr_requests WHERE employee_id = ? AND status = 'pendente'").pluck().get(e.id);
  if (open >= 20) throw fail('PENDENTES_DEMAIS', 'Você já tem 20 solicitações aguardando o RH', 409);
  const id = insertRequest(cid, e, u, cleanRequest(cid, e, b, file), file);
  return requestShape(requestRow(cid, id), { self: true });
}
export function cancelMyRequest(cid, actor, reqId) {
  const u = human(actor);
  const e = linkedEmployee(cid, actor);
  const r = requestRow(cid, reqId);
  if (!e || r.employee_id !== e.id) throw fail('NAO_ENCONTRADO', 'Solicitação não encontrada', 404);
  if (r.status !== 'pendente') throw fail('SITUACAO_INVALIDA', 'Só dá para cancelar solicitação que ainda aguarda o RH', 409);
  assertMonthOpen(cid, r.employee_id, ...requestRange(r), 'as solicitações'); // 104
  db.prepare("UPDATE hr_requests SET status = 'cancelada', canceled_at = ? WHERE id = ?").run(now(), r.id);
  log(e.id, u.id, `📨 Solicitação cancelada pelo colaborador: ${REQUEST_KINDS[r.kind]}`);
  audit(cid, who(u), 'rh.solicitacao_cancelada', 'hr_request', r.id, null);
  return requestShape(requestRow(cid, r.id), { self: true });
}
/** Anexo (do colaborador ou a resposta do RH): o próprio colaborador ou quem gerencia o RH (no escopo). */
export function readRequestFile(cid, actor, reqId, which = 'file') {
  const u = human(actor);
  const r = requestRow(cid, reqId);
  const mine = linkedEmployee(cid, actor)?.id === r.employee_id;
  if (!mine) { manager(actor); if (!unitInScope(sc(actor, cid), r.unit_id)) throw fail('NAO_ENCONTRADO', 'Solicitação não encontrada', 404); }
  const name = which === 'reply' ? r.reply_file : r.file;
  if (!name) throw fail('NAO_ENCONTRADO', 'Sem anexo', 404);
  const buffer = readStored(name);
  if (!mine) audit(cid, who(u), 'rh.anexo_baixado', 'hr_request', r.id, { which });
  return { buffer, name: which === 'reply' ? r.reply_file_name : r.file_name, mime: which === 'reply' ? r.reply_mime : r.mime };
}

/** RH: lista das solicitações (no escopo). */
export function listRequests(cid, actor, { status = 'pendente', kind = '', employee_id = '' } = {}) {
  manager(actor);
  const where = ['r.company_id = ?']; const args = [cid];
  const uc = unitClause(sc(actor, cid), 'e.unit_id');
  if (uc.sql) { where.push(uc.sql.replace(/^ AND /, '')); args.push(...uc.args); }
  if (REQUEST_STATUS[status]) { where.push('r.status = ?'); args.push(status); }
  if (REQUEST_KINDS[kind]) { where.push('r.kind = ?'); args.push(kind); }
  if (employee_id) { where.push('r.employee_id = ?'); args.push(Number(employee_id)); }
  const rows = comTeto(`${REQ_SELECT} WHERE ${where.join(' AND ')} ORDER BY CASE r.status WHEN 'pendente' THEN 0 ELSE 1 END, r.id DESC`, args, 500); // 219 (P-215a)
  return levarTeto(rows, rows.map((r) => requestShape(r, { manage: true })));
}
/** RH registra uma solicitação em nome do colaborador (ex.: entregou o atestado no balcão). */
export function createRequestFor(cid, actor, empId, b = {}, file = null) {
  const u = manager(actor);
  const e = empRow(cid, empId, sc(actor, cid));
  if (e.status !== 'ativo') throw fail('SITUACAO_INVALIDA', 'Colaborador desligado', 409);
  const id = insertRequest(cid, e, u, cleanRequest(cid, e, b, file), file);
  return requestShape(requestRow(cid, id), { manage: true });
}
function decidable(cid, actor, reqId) {
  const u = manager(actor);
  const r = requestRow(cid, reqId);
  if (!unitInScope(sc(actor, cid), r.unit_id)) throw fail('NAO_ENCONTRADO', 'Solicitação não encontrada', 404);
  if (r.status !== 'pendente') throw fail('SITUACAO_INVALIDA', 'Esta solicitação já foi decidida', 409);
  const own = db.prepare('SELECT user_id FROM hr_employees WHERE id = ?').pluck().get(r.employee_id);
  if (own && own === u.id) throw new PermissionError('Você não pode decidir uma solicitação sua: outra pessoa do RH decide.');
  assertMonthOpen(cid, r.employee_id, ...requestRange(r), 'as solicitações'); // 104
  return { u, r };
}
export function approveRequest(cid, actor, reqId, b = {}, file = null) {
  const { u, r } = decidable(cid, actor, reqId);
  const t = now();
  const reply = longTxt(b.reply, 2000);
  let leaveId = null; let prev = null;
  const rf = r.kind === 'declaracao' ? storeFile(file, 'resp') : null;
  db.transaction(() => {
    if (r.kind === 'atestado') {
      // lança o afastamento "atestado" com o mesmo anexo (o arquivo cifrado é compartilhado, nada é copiado)
      leaveId = Number(db.prepare(`INSERT INTO hr_leaves (company_id, employee_id, kind, start_date, end_date, days, status, note, file, file_name, mime, size, created_by, created_at, updated_at)
        VALUES (?, ?, 'atestado', ?, ?, ?, 'registrado', ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, r.employee_id, r.start_date, r.end_date, r.days, `Solicitação nº ${r.id}${r.body ? ` — ${r.body}` : ''}`.slice(0, 1000), r.file, r.file_name, r.mime, r.size_bytes, u.id, t, t).lastInsertRowid);
    }
    if (r.kind === 'ajuste_ponto') {
      const marks = JSON.parse(r.marks);
      const cur = db.prepare('SELECT id, marks FROM hr_time_marks WHERE employee_id = ? AND date = ?').get(r.employee_id, r.date);
      prev = cur ? cur.marks : '[]';
      const w = workedMinutes(marks);
      if (cur) db.prepare('UPDATE hr_time_marks SET marks = ?, worked_minutes = ?, incomplete = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(marks), w.minutes, w.incomplete ? 1 : 0, t, cur.id);
      else db.prepare('INSERT INTO hr_time_marks (company_id, employee_id, date, marks, worked_minutes, incomplete, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(cid, r.employee_id, r.date, JSON.stringify(marks), w.minutes, w.incomplete ? 1 : 0, t, t);
    }
    db.prepare(`UPDATE hr_requests SET status = 'aprovada', decided_by = ?, decided_at = ?, reply = ?, leave_id = ?, previous_marks = COALESCE(?, previous_marks),
      reply_file = ?, reply_file_name = ?, reply_mime = ? WHERE id = ?`).run(u.id, t, reply, leaveId, prev, rf?.file ?? null, rf?.file_name ?? null, rf?.mime ?? null, r.id);
  })();
  const what = r.kind === 'atestado' ? ` · atestado lançado (${r.days} dia(s) a partir de ${brDate(r.start_date)})` : r.kind === 'ajuste_ponto' ? ` · ponto de ${brDate(r.date)} ajustado (antes: ${JSON.parse(prev).join(' ') || 'sem marcações'})` : '';
  log(r.employee_id, u.id, `✅ Solicitação aprovada: ${REQUEST_KINDS[r.kind]}${what}`);
  audit(cid, who(u), 'rh.solicitacao_aprovada', 'hr_request', r.id, { kind: r.kind, leave_id: leaveId });
  return requestShape(requestRow(cid, r.id), { manage: true });
}
export function rejectRequest(cid, actor, reqId, b = {}) {
  const { u, r } = decidable(cid, actor, reqId);
  const reply = longTxt(b.reply ?? b.reason, 2000);
  if (!reply) throw fail('SEM_MOTIVO', 'Diga ao colaborador o motivo da recusa');
  db.prepare("UPDATE hr_requests SET status = 'recusada', decided_by = ?, decided_at = ?, reply = ? WHERE id = ?").run(u.id, now(), reply, r.id);
  log(r.employee_id, u.id, `❌ Solicitação recusada: ${REQUEST_KINDS[r.kind]} (${reply})`);
  audit(cid, who(u), 'rh.solicitacao_recusada', 'hr_request', r.id, { kind: r.kind });
  return requestShape(requestRow(cid, r.id), { manage: true });
}

// ========================================================================== 4. CARGOS E SALÁRIOS
function positionShape(p, manage) {
  const out = { ...p };
  if (!manage) { delete out.salary_min_cents; delete out.salary_max_cents; }
  return out;
}
export function listPositions(cid, actor, { all = '' } = {}) {
  viewer(actor);
  const manage = can(actor, 'rh.gerenciar');
  const uc = unitClause(sc(actor, cid), 'e.unit_id');
  const rows = db.prepare(`SELECT p.*, dp.name AS department_name FROM hr_positions p LEFT JOIN departments dp ON dp.id = p.department_id
    WHERE p.company_id = ?${truthy(all) ? '' : ' AND p.active = 1'} ORDER BY p.active DESC, p.title`).all(cid);
  const emps = db.prepare(`SELECT e.id, e.name, e.salary_cents, e.position_id FROM hr_employees e WHERE e.company_id = ? AND e.status = 'ativo' AND e.position_id IS NOT NULL${uc.sql}`).all(cid, ...uc.args);
  return {
    list: rows.map((p) => {
      const mine = emps.filter((e) => e.position_id === p.id);
      const x = positionShape(p, manage);
      x.employees = mine.length;
      if (manage) {
        x.outside_range = mine.filter((e) => e.salary_cents != null && ((p.salary_min_cents != null && e.salary_cents < p.salary_min_cents) || (p.salary_max_cents != null && e.salary_cents > p.salary_max_cents)))
          .map((e) => ({ id: e.id, name: e.name, salary_cents: e.salary_cents, below: p.salary_min_cents != null && e.salary_cents < p.salary_min_cents }));
        x.without_salary = mine.filter((e) => e.salary_cents == null).length;
      }
      return x;
    }),
    can_manage: manage,
    note: 'A faixa salarial é informada pela empresa (piso da convenção coletiva, política interna). O sistema não sugere valores.',
  };
}
function cleanPosition(cid, b, cur = {}) {
  const v = {};
  if (!cur.id || b.title !== undefined) { const t = txt(b.title, 100); if (!t || t.length < 2) throw fail('SEM_TITULO', 'Informe o nome do cargo'); v.title = t; }
  if (b.cbo !== undefined) { const d = digits(b.cbo); if (d && d.length !== 6) throw fail('CBO_INVALIDO', 'CBO tem 6 dígitos (ex.: 7825-10)'); v.cbo = d ? `${d.slice(0, 4)}-${d.slice(4)}` : null; }
  if (b.department_id !== undefined) {
    if (b.department_id === '' || b.department_id == null) v.department_id = null;
    else { const d = setorPertence(cid, b.department_id) ? db.prepare('SELECT id FROM departments WHERE id = ?').get(Number(b.department_id)) : null; if (!d) // 210
      throw fail('REFERENCIA_INVALIDA', 'Setor não encontrado'); v.department_id = d.id; }
  }
  if (b.description !== undefined) v.description = longTxt(b.description, 3000);
  if (b.salary_min !== undefined) v.salary_min_cents = parseCentsIn(b.salary_min, 'Salário mínimo da faixa');
  if (b.salary_max !== undefined) v.salary_max_cents = parseCentsIn(b.salary_max, 'Salário máximo da faixa');
  if (b.active !== undefined) v.active = truthy(b.active) ? 1 : 0;
  if (b.aso_months !== undefined) { // 104: periodicidade do ASO (PCMSO da empresa); o sistema não sugere
    if (b.aso_months === '' || b.aso_months == null) v.aso_months = null;
    else { const n = Number(b.aso_months); if (!Number.isInteger(n) || n < 1 || n > 60) throw fail('ASO_PERIODO', 'Periodicidade do ASO: meses inteiros de 1 a 60 (ou vazio)'); v.aso_months = n; }
  }
  const m = { ...cur, ...v };
  if (m.salary_min_cents != null && m.salary_max_cents != null && m.salary_max_cents < m.salary_min_cents) throw fail('FAIXA_INVALIDA', 'O máximo da faixa não pode ser menor que o mínimo');
  if (v.title && db.prepare('SELECT 1 FROM hr_positions WHERE company_id = ? AND title = ? AND id <> ?').get(cid, v.title, cur.id || 0)) throw fail('CARGO_REPETIDO', 'Já existe um cargo com este nome', 409);
  return v;
}
export function createPosition(cid, actor, b = {}) {
  const u = manager(actor);
  const v = cleanPosition(cid, b);
  const t = now();
  const cols = { company_id: cid, ...v, created_by: u.id, created_at: t, updated_at: t };
  const id = Number(db.prepare(`INSERT INTO hr_positions (${Object.keys(cols).join(', ')}) VALUES (${Object.keys(cols).map(() => '?').join(', ')})`).run(...Object.values(cols)).lastInsertRowid);
  audit(cid, who(u), 'rh.cargo_criado', 'hr_position', id, { title: v.title });
  return positionShape(db.prepare('SELECT * FROM hr_positions WHERE id = ?').get(id), true);
}
export function updatePosition(cid, actor, id, b = {}) {
  const u = manager(actor);
  const cur = db.prepare('SELECT * FROM hr_positions WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!cur) throw fail('NAO_ENCONTRADO', 'Cargo não encontrado', 404);
  const v = cleanPosition(cid, b, cur);
  const changed = Object.keys(v).filter((k) => cur[k] !== v[k]);
  if (changed.length) {
    db.prepare(`UPDATE hr_positions SET ${changed.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...changed.map((k) => v[k]), now(), cur.id);
    audit(cid, who(u), 'rh.cargo_editado', 'hr_position', cur.id, { campos: changed });
  }
  return positionShape(db.prepare('SELECT * FROM hr_positions WHERE id = ?').get(cur.id), true);
}

// ========================================================================== 5. EXPORTAÇÃO PARA A CONTABILIDADE
const CSV_COLS = [
  ['empresa_cnpj', 'CNPJ empregador'], ['empresa', 'Empresa'], ['matricula', 'Matrícula'], ['nome', 'Nome'], ['cpf', 'CPF'], ['pis', 'PIS/NIS'], ['cargo', 'Cargo'], ['cbo', 'CBO'],
  ['vinculo', 'Vínculo'], ['admissao', 'Admissão'], ['desligamento', 'Desligamento'],
  ['faltas', 'Faltas não justificadas (dias)'], ['faltas_justificadas', 'Faltas justificadas (dias)'], ['atestado', 'Atestado (dias)'], ['afastamento', 'Afastamento (dias)'], ['licenca', 'Licença (dias)'],
  ['ferias', 'Férias no mês (dias)'], ['ferias_inicio', 'Férias que começam no mês'], ['abono', 'Abono pecuniário (dias)'],
  ['extras_util', 'Horas extras dia útil'], ['extras_domingo_feriado', 'Horas extras domingo/feriado'], ['noturnas', 'Horas noturnas'], ['atrasos', 'Atrasos'], ['faltas_ponto', 'Faltas pelo ponto (dias)'],
  ['banco_saldo', 'Saldo banco de horas'], ['observacoes', 'Observações'],
];
const cpfFmt = (c) => (c ? String(c).replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : '');
const cnpjFmt = (c) => { const d = digits(c || ''); return d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : (c || ''); };
const hm = (m) => (m ? fmtMin(m).replace('h', ':') : '');
/** Campo de CSV: ; e aspas escapados; texto que começa com = + - @ ganha apóstrofo (evita fórmula no Excel). */
export function csvCell(v) {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-\d+:\d{2}$/.test(s)) s = `'${s}`;
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function accountingEvents(cid, actor, { mes = '', entity_id = '' } = {}) {
  manager(actor);
  const m = monthOk(mes);
  const sum = monthSummary(cid, actor, { mes: m });
  const ids = sum.list.map((x) => x.employee_id);
  const info = new Map(ids.length ? db.prepare(`SELECT e.id, e.cpf, e.pis, e.bond, e.admission_date, e.termination_date, e.entity_id, e.role_title, le.cnpj, le.razao, le.fantasia, p.title AS position_title, p.cbo
    FROM hr_employees e LEFT JOIN legal_entities le ON le.id = e.entity_id AND le.company_id = e.company_id LEFT JOIN hr_positions p ON p.id = e.position_id
    WHERE e.id IN (${ids.map(() => '?').join(',')})`).all(...ids).map((r) => [r.id, r]) : []);
  const vac = db.prepare("SELECT COALESCE(SUM(abono_days), 0) AS abono, GROUP_CONCAT(start_date) AS starts FROM hr_leaves WHERE employee_id = ? AND kind = 'ferias' AND status = 'aprovada' AND start_date BETWEEN ? AND ?");
  const bankOn = !!hourRules(cid).bank_enabled;
  const rows = [];
  for (const s of sum.list) {
    const e = info.get(s.employee_id);
    if (entity_id && Number(entity_id) !== e.entity_id) continue;
    const v = vac.get(s.employee_id, sum.from, sum.to);
    const obs = [];
    if (s.sem_jornada) obs.push('sem jornada cadastrada: horas extras/atrasos não apurados');
    if (s.dias_incompletos) obs.push(`${s.dias_incompletos} dia(s) com marcação ímpar no ponto`);
    if (s.pendentes) obs.push(`${s.pendentes} dia(s) sem ponto importado`);
    if (e.termination_date && e.termination_date <= sum.to) obs.push('desligado no mês');
    if (e.admission_date >= sum.from) obs.push('admitido no mês');
    rows.push({
      empresa_cnpj: cnpjFmt(e.cnpj), empresa: e.fantasia || e.razao || '', matricula: s.registration || '', nome: s.name, cpf: cpfFmt(e.cpf), pis: e.pis || '',
      cargo: e.position_title || e.role_title || '', cbo: e.cbo || '', vinculo: BONDS[e.bond] || e.bond, admissao: brDate(e.admission_date), desligamento: brDate(e.termination_date),
      faltas: s.faltas || '', faltas_justificadas: s.faltas_justificadas || '', atestado: s.atestado || '', afastamento: s.afastamento || '', licenca: s.licenca || '',
      ferias: s.ferias || '', ferias_inicio: v.starts ? v.starts.split(',').sort().map(brDate).join(' e ') : '', abono: v.abono || '',
      extras_util: hm(s.extras_util_min), extras_domingo_feriado: hm(s.extras_domingo_feriado_min), noturnas: hm(s.noturnas_min), atrasos: hm(s.atrasos_min), faltas_ponto: s.faltas_ponto || '',
      banco_saldo: bankOn ? hm(bankSummaryOf(s.employee_id).saldo) || '0:00' : '', observacoes: obs.join('; '),
    });
  }
  return { mes: m, from: sum.from, to: sum.to, columns: CSV_COLS.map(([k, l]) => ({ key: k, label: l })), rows, note: EXPORT_NOTE, ultimo_dia_importado: sum.ultimo_dia_importado };
}
export function accountingCsv(cid, actor, q = {}) {
  const u = manager(actor);
  const r = accountingEvents(cid, actor, q);
  const lines = [CSV_COLS.map(([, l]) => csvCell(l)).join(';'), ...r.rows.map((row) => CSV_COLS.map(([k]) => csvCell(row[k])).join(';'))];
  const body = `\uFEFF${lines.join('\r\n')}\r\n`;
  const hash = crypto.createHash('sha256').update(body).digest('hex');
  const entity = q.entity_id ? Number(q.entity_id) : null;
  const id = Number(db.prepare('INSERT INTO hr_exports (company_id, ref_month, entity_id, rows, file_hash, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(cid, r.mes, entity, r.rows.length, hash, u.id, now()).lastInsertRowid);
  audit(cid, who(u), 'rh.exportacao_contabil', 'hr_export', id, { mes: r.mes, linhas: r.rows.length, empresa: entity });
  if (truthy(q.fechar)) closeMonth(cid, actor, { mes: r.mes, entity_id: entity, export_id: id, note: 'Fechado ao exportar para a contabilidade' }, { ifOpen: true }); // 104
  return { body, name: `eventos-rh-${r.mes}${entity ? `-empresa${entity}` : ''}.csv`, rows: r.rows.length };
}
export function listExports(cid, actor) {
  manager(actor);
  return db.prepare('SELECT x.*, u.name AS user_name FROM hr_exports x LEFT JOIN users u ON u.id = x.user_id WHERE x.company_id = ? ORDER BY x.id DESC LIMIT 50').all(cid);
}

// ========================================================================== RESUMO E ROTAS
export function pessoalSummary(cid, actor) {
  viewer(actor);
  const scope = sc(actor, cid);
  const uc = unitClause(scope, 'e.unit_id');
  const manage = can(actor, 'rh.gerenciar');
  return {
    solicitacoes_pendentes: manage ? db.prepare(`SELECT COUNT(*) FROM hr_requests r JOIN hr_employees e ON e.id = r.employee_id WHERE r.company_id = ? AND r.status = 'pendente'${uc.sql}`).pluck().get(cid, ...uc.args) : 0,
    checklists_abertos: db.prepare(`SELECT COUNT(DISTINCT i.employee_id || i.kind) FROM hr_checklist_items i JOIN hr_employees e ON e.id = i.employee_id WHERE i.company_id = ? AND i.status = 'pendente'${uc.sql}`).pluck().get(cid, ...uc.args),
    itens_com_desligados: manage ? db.prepare(`SELECT COUNT(*) FROM hr_issued_items i JOIN hr_employees e ON e.id = i.employee_id WHERE i.company_id = ? AND e.status = 'inativo' AND i.must_return = 1 AND i.returned_on IS NULL AND i.canceled_at IS NULL${uc.sql}`).pluck().get(cid, ...uc.args) : 0,
  };
}

export function rhPessoalRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('RH (pessoal):', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => req.body || {};
  const qs = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE, files: 1 } });
  const send = (fn) => (req, res) => {
    try {
      const f = fn(req);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `${req.query.view === '1' ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.name || 'arquivo')}"`, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox", 'X-Content-Type-Options': 'nosniff' });
      res.send(f.buffer);
    } catch (err) { res.status(err.status || 404).json({ error: err.message, code: err.code || null }); }
  };
  r.get('/pessoal/resumo', auth, wrap((req) => pessoalSummary(cid(req), actor(req))));
  // checklists
  r.get('/checklists/modelos', auth, wrap((req) => checklistTemplates(cid(req), actor(req))));
  r.put('/checklists/modelos/:kind', auth, wrap((req) => saveChecklistTemplate(cid(req), actor(req), req.params.kind, b(req))));
  r.get('/checklists/abertos', auth, wrap((req) => ({ list: openChecklists(cid(req), actor(req)) })));
  r.get('/colaboradores/:id/checklists', auth, wrap((req) => employeeChecklists(cid(req), actor(req), req.params.id)));
  r.post('/colaboradores/:id/checklists/:kind', auth, wrap((req) => startChecklist(cid(req), actor(req), req.params.id, req.params.kind)));
  r.post('/checklists/itens/:itemId', auth, wrap((req) => markChecklistItem(cid(req), actor(req), req.params.itemId, b(req))));
  r.post('/colaboradores/:id/revogar-acesso', auth, wrap((req) => revokeAccess(cid(req), actor(req), req.params.id, b(req))));
  // itens entregues
  r.get('/colaboradores/:id/itens', auth, wrap((req) => listIssued(cid(req), actor(req), req.params.id)));
  r.post('/colaboradores/:id/itens', auth, upload.single('file'), wrap((req) => issueItem(cid(req), actor(req), req.params.id, b(req), req.file)));
  r.post('/itens/:itemId/devolver', auth, wrap((req) => returnItem(cid(req), actor(req), req.params.itemId, b(req))));
  r.post('/itens/:itemId/cancelar', auth, wrap((req) => cancelIssued(cid(req), actor(req), req.params.itemId, b(req))));
  r.get('/itens/:itemId/arquivo', auth, send((req) => readIssuedFile(cid(req), actor(req), req.params.itemId)));
  // solicitações (autoatendimento e RH)
  r.get('/eu', auth, wrap((req) => myArea(cid(req), actor(req))));
  r.post('/eu/solicitacoes', auth, upload.single('file'), wrap((req) => createMyRequest(cid(req), actor(req), b(req), req.file)));
  r.post('/eu/solicitacoes/:id/cancelar', auth, wrap((req) => cancelMyRequest(cid(req), actor(req), req.params.id)));
  r.get('/solicitacoes', auth, wrap((req) => comLista(listRequests(cid(req), actor(req), qs(req)), { kinds: REQUEST_KINDS, status: REQUEST_STATUS }))); // 219: + total, limite, cortada
  r.post('/colaboradores/:id/solicitacoes', auth, upload.single('file'), wrap((req) => createRequestFor(cid(req), actor(req), req.params.id, b(req), req.file)));
  r.post('/solicitacoes/:id/aprovar', auth, upload.single('file'), wrap((req) => approveRequest(cid(req), actor(req), req.params.id, b(req), req.file)));
  r.post('/solicitacoes/:id/recusar', auth, wrap((req) => rejectRequest(cid(req), actor(req), req.params.id, b(req))));
  r.get('/solicitacoes/:id/arquivo', auth, send((req) => readRequestFile(cid(req), actor(req), req.params.id, req.query.qual === 'resposta' ? 'reply' : 'file')));
  // cargos e salários
  r.get('/cargos', auth, wrap((req) => listPositions(cid(req), actor(req), qs(req))));
  r.post('/cargos', auth, wrap((req) => createPosition(cid(req), actor(req), b(req))));
  r.put('/cargos/:id', auth, wrap((req) => updatePosition(cid(req), actor(req), req.params.id, b(req))));
  // contabilidade
  r.get('/contabilidade/eventos', auth, wrap((req) => accountingEvents(cid(req), actor(req), qs(req))));
  r.get('/contabilidade/exportacoes', auth, wrap((req) => ({ list: listExports(cid(req), actor(req)) })));
  r.get('/contabilidade/eventos.csv', auth, (req, res) => {
    try {
      const f = accountingCsv(cid(req), actor(req), qs(req));
      res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${f.name}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
      res.send(f.body);
    } catch (err) { res.status(err.status || 400).json({ error: err.message, code: err.code || null }); }
  });
  return r;
}
