// ---------------------------------------------------------------------------
// RH e departamento pessoal (Missão M13).
//  COLABORADORES
//  - Nome, CPF, PIS, matrícula, cargo, setor (departments, os mesmos do atendimento e das tarefas), empresa
//    empregadora (legal_entities, M07), unidade (units), vínculo (CLT, PJ, estágio, temporário, autônomo),
//    admissão, desligamento (data e motivo; o cadastro fica guardado, situação "inativo"), WhatsApp, e-mail e
//    ligação opcional a um usuário do sistema (users).
//  - Dados sensíveis (CPF, PIS, nascimento, salário em centavos, dados bancários CIFRADOS, motivo do
//    desligamento e observações) só aparecem para quem tem rh.gerenciar. rh.ver vê a lista sem eles.
//  DOCUMENTOS (ASO, CNH, contrato, certificados...) cifrados em DATA_DIR/rh, com validade e alerta de vencendo
//    (CNH e ASO exigem a validade). Nada se apaga: o documento é arquivado.
//  FÉRIAS: períodos aquisitivos de 12 meses contados da admissão (CLT e estágio — recesso da Lei 11.788),
//    direito pelo art. 130 da CLT (faltas não justificadas reduzem os 30 dias), período concessivo de 12 meses,
//    saldo, programação (rh.gerenciar) e APROVAÇÃO SÓ HUMANA (rh.aprovar_ferias; o Lion nunca aprova).
//    Afastamentos, atestados, licenças e faltas com período e anexo cifrado (sem CID: dado de saúde).
//  PONTO: importação de arquivo CSV/XLSX simples (CPF ou matrícula, data, entradas/saídas) → marcações do dia e
//    resumo mensal de horas. Importar de novo não duplica (as marcações do dia são unidas). NÃO é REP nem AFD
//    certificado (Portaria 671/2021): serve de controle interno.
//  AVISO DE TAREFA POR WHATSAPP: quando uma tarefa (src/tarefas.js) é atribuída a um usuário ligado a um
//    colaborador ativo com WhatsApp, entra na fila um aviso — só se o ajuste da empresa estiver LIGADO (padrão
//    desligado). Envio pelo WhatsApp conectado (o mesmo dos avisos automáticos), com intervalo mínimo entre
//    mensagens e limite por hora; tudo registrado em hr_task_notices.
//  FOLHA DE PAGAMENTO: fora desta missão (fase posterior).
//  UNIDADE (072): funcionário "restrito às suas unidades" só vê e mexe nos colaboradores das suas unidades
//    (hr_employees.unit_id) e no que é deles (documentos, férias, afastamentos, ponto, avisos); colaborador sem
//    unidade não aparece para ele; não importa o ponto (o arquivo traz a empresa toda). Regra em src/core/escopo.js.
// Documentação: docs/RH.md
// ---------------------------------------------------------------------------
import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companyOf, companySetting, setCompanySetting } from './core/tenancy.js';
import { isoDate, isCpf, digits, isEmail, normPhone, ValidationError } from './core/validate.js';
import { PermissionError, requirePerm, can } from './core/permissions.js';
import { encrypt, decrypt, sniffMime } from './crm/documents.js';
import { readXlsx } from './core/xlsx.js';
import './empresas.js';                       // legal_entities e units (042)
import { onAssign } from './tarefas.js';      // tarefas (039)
import { scopeOf, unitInScope, unitClause, recordUnitFor, selectableUnits, outOfScope } from './core/escopo.js'; // 072

migration('050_rh', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS hr_employees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    registration TEXT,                          -- matrícula (opcional; usada na importação do ponto)
    name TEXT NOT NULL,
    cpf TEXT,                                   -- só dígitos (sensível)
    pis TEXT,                                   -- PIS/NIS (sensível)
    birth_date TEXT,                            -- sensível
    role_title TEXT,                            -- cargo
    department_id INTEGER,                      -- setor (departments)
    entity_id INTEGER,                          -- empresa empregadora (legal_entities)
    unit_id INTEGER,                            -- unidade (units)
    bond TEXT NOT NULL DEFAULT 'clt',           -- clt | pj | estagio | temporario | autonomo
    admission_date TEXT NOT NULL,
    termination_date TEXT, termination_reason TEXT, terminated_by INTEGER, terminated_at INTEGER,
    status TEXT NOT NULL DEFAULT 'ativo',       -- ativo | inativo (desligado; o cadastro fica)
    phone TEXT,                                 -- WhatsApp (só dígitos, com 55)
    email TEXT,
    user_id INTEGER,                            -- usuário do sistema (opcional)
    notify_tasks INTEGER NOT NULL DEFAULT 1,    -- aceita aviso de tarefa por WhatsApp
    salary_cents INTEGER,                       -- sensível
    bank_enc TEXT,                              -- dados bancários cifrados (base64)
    notes TEXT,                                 -- sensível
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_hr_emp_company ON hr_employees(company_id, status);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_hr_emp_cpf ON hr_employees(company_id, cpf) WHERE cpf IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_hr_emp_reg ON hr_employees(company_id, registration) WHERE registration IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_hr_emp_user ON hr_employees(company_id, user_id) WHERE user_id IS NOT NULL;
  CREATE TABLE IF NOT EXISTS hr_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id INTEGER NOT NULL REFERENCES hr_employees(id),
    user_id INTEGER, body TEXT NOT NULL, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_hr_events ON hr_events(employee_id);
  CREATE TABLE IF NOT EXISTS hr_documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    employee_id INTEGER NOT NULL REFERENCES hr_employees(id),
    type TEXT NOT NULL, number TEXT, category TEXT,
    issued_at TEXT, expires_at TEXT, note TEXT,
    file TEXT, file_name TEXT, mime TEXT, size INTEGER,
    archived_at INTEGER, archived_by INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_hr_docs ON hr_documents(company_id, expires_at);
  CREATE INDEX IF NOT EXISTS idx_hr_docs_emp ON hr_documents(employee_id);
  CREATE TABLE IF NOT EXISTS hr_leaves (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    employee_id INTEGER NOT NULL REFERENCES hr_employees(id),
    kind TEXT NOT NULL,                         -- ferias | atestado | afastamento | licenca | falta | falta_justificada
    start_date TEXT NOT NULL, end_date TEXT NOT NULL, days INTEGER NOT NULL,
    period_start TEXT,                          -- férias: início do período aquisitivo
    status TEXT NOT NULL,                       -- férias: solicitada | aprovada | recusada | cancelada; demais: registrado | cancelada
    note TEXT,
    file TEXT, file_name TEXT, mime TEXT, size INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    approved_by INTEGER, approved_at INTEGER,
    rejected_by INTEGER, rejected_at INTEGER, reject_reason TEXT,
    canceled_by INTEGER, canceled_at INTEGER, cancel_reason TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_hr_leaves ON hr_leaves(company_id, start_date);
  CREATE INDEX IF NOT EXISTS idx_hr_leaves_emp ON hr_leaves(employee_id, kind);
  CREATE TABLE IF NOT EXISTS hr_time_imports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    file_name TEXT, file_hash TEXT NOT NULL,
    rows INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL DEFAULT 0, unchanged INTEGER NOT NULL DEFAULT 0,
    errors TEXT,
    user_id INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_hr_time_imports ON hr_time_imports(company_id, created_at);
  CREATE TABLE IF NOT EXISTS hr_time_marks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    employee_id INTEGER NOT NULL REFERENCES hr_employees(id),
    date TEXT NOT NULL,
    marks TEXT NOT NULL,                        -- JSON ["08:00","12:00",...] em ordem
    worked_minutes INTEGER NOT NULL DEFAULT 0,
    incomplete INTEGER NOT NULL DEFAULT 0,      -- número ímpar de marcações
    import_id INTEGER,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (employee_id, date)
  );
  CREATE INDEX IF NOT EXISTS idx_hr_marks ON hr_time_marks(company_id, date);
  CREATE TABLE IF NOT EXISTS hr_task_notices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    task_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    employee_id INTEGER,
    phone TEXT, chat_id TEXT, body TEXT,
    status TEXT NOT NULL DEFAULT 'pendente',    -- pendente | enviando | enviado | falhou | pulado
    error TEXT,
    created_at INTEGER NOT NULL, sent_at INTEGER,
    UNIQUE (task_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS idx_hr_notices ON hr_task_notices(company_id, status, id);`);
});

export const BONDS = { clt: 'CLT', pj: 'PJ', estagio: 'Estágio', temporario: 'Temporário', autonomo: 'Autônomo' };
export const DOC_TYPES = {
  aso: 'ASO (atestado de saúde ocupacional)', cnh: 'CNH', contrato: 'Contrato de trabalho / prestação de serviço', certificado: 'Certificado / curso / treinamento',
  ctps: 'CTPS', rg_cpf: 'RG / CPF', comprovante_endereco: 'Comprovante de endereço', outro: 'Outro',
};
export const EXPIRY_REQUIRED = ['aso', 'cnh'];
export const LEAVE_KINDS = {
  ferias: 'Férias', atestado: 'Atestado médico', afastamento: 'Afastamento (INSS, acidente)', licenca: 'Licença (maternidade, paternidade, outras)',
  falta: 'Falta não justificada', falta_justificada: 'Falta justificada',
};
export const LEAVE_STATUS = { solicitada: 'Aguardando aprovação', aprovada: 'Aprovada', recusada: 'Recusada', registrado: 'Registrado', cancelada: 'Cancelada' };
export const PERIOD_STATUS = { em_aquisicao: 'Em aquisição', disponivel: 'Disponível', vencendo: 'Vencendo', vencida: 'Vencida (pagar em dobro)', gozada: 'Gozada', interrompido: 'Interrompido (desligamento)' };
const VACATION_BONDS = ['clt', 'estagio'];
export const EXPIRING_DAYS = 30;
export const VACATION_WARN_DAYS = 60;
const MIN_VACATION_DAYS = 5;
const DIR = path.join(DATA_DIR, 'rh');
const MAX_FILE = 10 * 1024 * 1024;
const MAX_IMPORT = 5 * 1024 * 1024;
const FILE_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const BANK_AAD = 'rh:banco';
export const NOTICE_SETTING = 'rh_aviso_tarefa_whatsapp';

const now = () => Math.floor(Date.now() / 1000);
/** Data de hoje em Cuiabá (UTC−4), AAAA-MM-DD. */
export const today = (ts = Date.now()) => new Date(ts - 4 * 3600 * 1000).toISOString().slice(0, 10);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const longTxt = (v, max = 3000) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const brDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
export const addDays = (iso, n) => { const dt = new Date(`${iso}T12:00:00Z`); dt.setUTCDate(dt.getUTCDate() + n); return dt.toISOString().slice(0, 10); };
/** Soma anos a uma data; 29/02 em ano não bissexto vira 28/02. */
export function addYears(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const ny = y + n;
  const last = new Date(Date.UTC(ny, m, 0)).getUTCDate();
  return `${String(ny).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
export const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000) + 1; // inclusivo
const dateOr = (v, label, fallback = null) => { if (v === '' || v == null) return fallback; const x = isoDate(v); if (!x) throw fail('DATA_INVALIDA', `${label}: data inválida`); return x; };

/** Valor em reais (1.234,56 / 1234.56) → centavos. */
export function parseCents(v, label = 'Valor') {
  if (v === '' || v == null) return null;
  if (typeof v === 'number') { if (!Number.isFinite(v) || v < 0 || v >= 1e8) throw fail('VALOR_INVALIDO', `${label} inválido`); return Math.round(v * 100); }
  const s = String(v).replace(/[R$\s]/g, '');
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : /^\d{1,3}(\.\d{3})+$/.test(s) ? Number(s.replace(/\./g, '')) : Number(s);
  if (!Number.isFinite(n) || n < 0 || n >= 1e8) throw fail('VALOR_INVALIDO', `${label} inválido`);
  return Math.round(n * 100);
}

// ---------- quem pode ----------
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários acessam o RH. O Lion não vê dados de colaboradores nem aprova férias.');
  return actor.user;
}
const need = (actor, perm, msg) => { const u = human(actor); requirePerm(actor, perm, msg); return u; };
function viewer(actor) {
  const u = human(actor);
  if (!['rh.ver', 'rh.gerenciar', 'rh.aprovar_ferias'].some((p) => can(actor, p))) throw new PermissionError('Sem permissão: ver o RH');
  return u;
}
const manager = (a) => need(a, 'rh.gerenciar', 'Sem permissão: dados sensíveis, documentos, admissão e desligamento (precisa de "RH: gerenciar")');
const approver = (a) => need(a, 'rh.aprovar_ferias', 'Sem permissão: aprovar férias (precisa de "Aprova férias")');
const isAdmin = (a) => a?.type === 'user' && (a.user?.role === 'admin' || a.user?.is_superadmin);
const who = (u) => ({ type: 'user', id: u.id });
function log(empId, userId, body) { db.prepare('INSERT INTO hr_events (employee_id, user_id, body, at) VALUES (?, ?, ?, ?)').run(empId, userId || null, body, now()); }

// ========================================================================== COLABORADORES
function empRow(cid, id, scope = null) {
  const e = db.prepare('SELECT * FROM hr_employees WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!e || !unitInScope(scope, e.unit_id)) throw fail('NAO_ENCONTRADO', 'Colaborador não encontrado', 404);
  return e;
}
const sc = (actor, cid) => scopeOf(actor, cid);
/** Restrito às suas unidades não usa a função (importação do ponto da empresa inteira). */
const notRestricted = (actor, cid) => { if (sc(actor, cid)) throw outOfScope('Funcionário restrito às suas unidades não usa esta função (ela traz colaboradores de todas as unidades)'); };
const EMP_SELECT = `SELECT e.*, dp.name AS department_name, le.razao AS entity_razao, le.fantasia AS entity_fantasia, un.name AS unit_name, us.name AS user_name
  FROM hr_employees e LEFT JOIN departments dp ON dp.id = e.department_id
  LEFT JOIN legal_entities le ON le.id = e.entity_id AND le.company_id = e.company_id
  LEFT JOIN units un ON un.id = e.unit_id AND un.company_id = e.company_id
  LEFT JOIN users us ON us.id = e.user_id AND us.company_id = e.company_id`;
const SENSITIVE = ['cpf', 'pis', 'birth_date', 'salary_cents', 'bank_enc', 'termination_reason', 'notes'];
function readBank(e) {
  if (!e.bank_enc) return null;
  try { return decrypt(Buffer.from(e.bank_enc, 'base64'), `${BANK_AAD}:${e.company_id}`).toString('utf8'); } catch { return '(não foi possível abrir)'; }
}
/** Colaborador para a tela: sem os campos sensíveis, a não ser para quem tem rh.gerenciar. */
function shape(e, actor) {
  const full = can(actor, 'rh.gerenciar');
  const out = { ...e, bond_label: BONDS[e.bond] || e.bond, entity_name: e.entity_fantasia || e.entity_razao || null, sensitive_visible: full };
  delete out.bank_enc;
  if (full) out.bank_info = readBank(e);
  else for (const k of SENSITIVE) delete out[k];
  return out;
}

function refOrNull(cid, table, v, label) {
  if (v === '' || v == null) return null;
  const sql = table === 'departments' ? 'SELECT id FROM departments WHERE id = ?' : `SELECT id FROM ${table} WHERE id = ? AND company_id = ?`;
  const r = table === 'departments' ? db.prepare(sql).get(Number(v)) : db.prepare(sql).get(Number(v), cid);
  if (!r) throw fail('REFERENCIA_INVALIDA', `${label} não encontrado(a)`);
  return r.id;
}

function cleanEmployee(cid, b, cur = {}) {
  const v = {};
  const isNew = !cur.id;
  if (isNew || b.name !== undefined) { const n = txt(b.name, 160); if (!n || n.length < 3) throw fail('SEM_NOME', 'Informe o nome completo do colaborador'); v.name = n; }
  if (b.registration !== undefined) v.registration = txt(b.registration, 30);
  if (b.cpf !== undefined) {
    const d = digits(b.cpf);
    if (d && !isCpf(d)) throw fail('CPF_INVALIDO', 'CPF inválido');
    v.cpf = d || null;
  }
  if (b.pis !== undefined) { const d = digits(b.pis); if (d && d.length !== 11) throw fail('PIS_INVALIDO', 'PIS/NIS deve ter 11 dígitos'); v.pis = d || null; }
  if (b.birth_date !== undefined) v.birth_date = dateOr(b.birth_date, 'Nascimento');
  if (b.role_title !== undefined) v.role_title = txt(b.role_title, 100);
  if (b.department_id !== undefined) v.department_id = refOrNull(cid, 'departments', b.department_id, 'Setor');
  if (b.entity_id !== undefined) v.entity_id = refOrNull(cid, 'legal_entities', b.entity_id, 'Empresa empregadora');
  if (b.unit_id !== undefined) v.unit_id = refOrNull(cid, 'units', b.unit_id, 'Unidade');
  if (isNew || b.bond !== undefined) { const k = b.bond || cur.bond || 'clt'; if (!BONDS[k]) throw fail('VINCULO_INVALIDO', 'Tipo de vínculo inválido'); v.bond = k; }
  if (isNew || b.admission_date !== undefined) { const x = dateOr(b.admission_date, 'Admissão'); if (!x) throw fail('SEM_ADMISSAO', 'Informe a data de admissão (ou de início do contrato)'); v.admission_date = x; }
  if (b.phone !== undefined) { const raw = digits(b.phone); const p = raw ? normPhone(raw) : null; if (raw && !p) throw fail('TELEFONE_INVALIDO', 'WhatsApp inválido (use DDD + número)'); v.phone = p; }
  if (b.email !== undefined) { const m = txt(b.email, 160); if (m && !isEmail(m)) throw fail('EMAIL_INVALIDO', 'E-mail inválido'); v.email = m ? m.toLowerCase() : null; }
  if (b.user_id !== undefined) {
    if (b.user_id === '' || b.user_id == null) v.user_id = null;
    else {
      const u = db.prepare('SELECT id FROM users WHERE id = ? AND company_id = ?').get(Number(b.user_id), cid);
      if (!u) throw fail('USUARIO_INVALIDO', 'Usuário do sistema não encontrado');
      const other = db.prepare('SELECT name FROM hr_employees WHERE company_id = ? AND user_id = ? AND id <> ?').get(cid, u.id, cur.id || 0);
      if (other) throw fail('USUARIO_LIGADO', `Este usuário já está ligado ao colaborador ${other.name}`, 409);
      v.user_id = u.id;
    }
  }
  if (b.notify_tasks !== undefined) v.notify_tasks = truthy(b.notify_tasks) ? 1 : 0;
  if (b.salary !== undefined) v.salary_cents = parseCents(b.salary, 'Salário');
  if (b.bank_info !== undefined) { const s = longTxt(b.bank_info, 500); v.bank_enc = s ? encrypt(Buffer.from(s, 'utf8'), `${BANK_AAD}:${cid}`).toString('base64') : null; }
  if (b.notes !== undefined) v.notes = longTxt(b.notes, 2000);
  if (v.cpf && db.prepare('SELECT 1 FROM hr_employees WHERE company_id = ? AND cpf = ? AND id <> ?').get(cid, v.cpf, cur.id || 0)) throw fail('CPF_REPETIDO', 'Já existe um colaborador com este CPF (se foi readmitido, reative o cadastro)', 409);
  if (v.registration && db.prepare('SELECT 1 FROM hr_employees WHERE company_id = ? AND registration = ? AND id <> ?').get(cid, v.registration, cur.id || 0)) throw fail('MATRICULA_REPETIDA', 'Já existe um colaborador com esta matrícula', 409);
  return v;
}

export function listEmployees(cid, actor, { q = '', status = 'ativo', department_id = '', unit_id = '', entity_id = '', bond = '' } = {}) {
  viewer(actor);
  const where = ['e.company_id = ?']; const args = [cid];
  const uc = unitClause(sc(actor, cid), 'e.unit_id');
  if (uc.sql) { where.push(uc.sql.replace(/^ AND /, '')); args.push(...uc.args); }
  if (status === 'ativo' || status === 'inativo') { where.push('e.status = ?'); args.push(status); }
  if (department_id) { where.push('e.department_id = ?'); args.push(Number(department_id)); }
  if (unit_id) { where.push('e.unit_id = ?'); args.push(Number(unit_id)); }
  if (entity_id) { where.push('e.entity_id = ?'); args.push(Number(entity_id)); }
  if (BONDS[bond]) { where.push('e.bond = ?'); args.push(bond); }
  const s = txt(q, 80);
  if (s) {
    const d = digits(s);
    // busca por CPF só para quem vê o CPF
    if (d.length >= 6 && can(actor, 'rh.gerenciar')) { where.push('(e.name LIKE ? OR e.registration LIKE ? OR e.cpf LIKE ?)'); args.push(`%${s}%`, `%${s}%`, `%${d}%`); }
    else { where.push('(e.name LIKE ? OR e.registration LIKE ? OR e.role_title LIKE ?)'); args.push(`%${s}%`, `%${s}%`, `%${s}%`); }
  }
  const day = today();
  return db.prepare(`${EMP_SELECT} WHERE ${where.join(' AND ')} ORDER BY e.status, e.name LIMIT 2000`).all(...args).map((e) => {
    const x = shape(e, actor);
    if (can(actor, 'rh.gerenciar')) {
      const docs = db.prepare('SELECT expires_at FROM hr_documents WHERE employee_id = ? AND archived_at IS NULL AND expires_at IS NOT NULL AND expires_at <= ?').all(e.id, addDays(day, EXPIRING_DAYS));
      x.docs_alert = docs.length; x.docs_expired = docs.filter((d2) => d2.expires_at < day).length;
    }
    return x;
  });
}

export function createEmployee(cid, actor, b = {}) {
  const u = manager(actor);
  const v = cleanEmployee(cid, b);
  if (sc(actor, cid)) v.unit_id = recordUnitFor(cid, actor, b.unit_id, { creating: true, label: 'o colaborador' }); // 072
  const t = now();
  const cols = { company_id: cid, ...v, status: 'ativo', created_by: u.id, created_at: t, updated_at: t };
  const keys = Object.keys(cols);
  const id = Number(db.prepare(`INSERT INTO hr_employees (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(cols)).lastInsertRowid);
  log(id, u.id, `Cadastro criado · admissão ${brDate(v.admission_date)} · ${BONDS[v.bond]}`);
  audit(cid, who(u), 'rh.colaborador_criado', 'hr_employee', id, { vinculo: v.bond }); // sem CPF/salário na auditoria
  return employeeDetail(cid, actor, id);
}

export function updateEmployee(cid, actor, id, b = {}) {
  const u = manager(actor);
  const cur = empRow(cid, id, sc(actor, cid));
  const v = cleanEmployee(cid, b, cur);
  if (sc(actor, cid) && b.unit_id !== undefined) v.unit_id = recordUnitFor(cid, actor, b.unit_id, { label: 'o colaborador' }); // 072
  const changed = Object.keys(v).filter((k) => cur[k] !== v[k] && !(cur[k] == null && v[k] == null));
  if (changed.length) {
    db.prepare(`UPDATE hr_employees SET ${changed.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...changed.map((k) => v[k]), now(), cur.id);
    const label = { salary_cents: 'salário', bank_enc: 'dados bancários', cpf: 'CPF', pis: 'PIS', birth_date: 'nascimento', role_title: 'cargo', department_id: 'setor', entity_id: 'empresa', unit_id: 'unidade', bond: 'vínculo', admission_date: 'admissão', phone: 'WhatsApp', email: 'e-mail', user_id: 'usuário do sistema', notify_tasks: 'aviso de tarefas', notes: 'observações', name: 'nome', registration: 'matrícula' };
    log(cur.id, u.id, `Alterado: ${changed.map((k) => label[k] || k).join(', ')}`);
    audit(cid, who(u), 'rh.colaborador_editado', 'hr_employee', cur.id, { campos: changed });
  }
  return employeeDetail(cid, actor, cur.id);
}

/** Desligamento: guarda data e motivo; o cadastro continua (situação inativo). */
export function terminate(cid, actor, id, b = {}) {
  const u = manager(actor);
  const e = empRow(cid, id, sc(actor, cid));
  if (e.status !== 'ativo') throw fail('SITUACAO_INVALIDA', 'Este colaborador já está desligado', 409);
  const date = dateOr(b.date ?? b.termination_date, 'Data do desligamento');
  if (!date) throw fail('SEM_DATA', 'Informe a data do desligamento');
  if (date < e.admission_date) throw fail('DATA_INVALIDA', 'O desligamento não pode ser antes da admissão');
  const reason = longTxt(b.reason, 1000);
  if (!reason) throw fail('SEM_MOTIVO', 'Informe o motivo do desligamento (ex.: pedido de demissão, dispensa sem justa causa, fim de contrato)');
  db.prepare("UPDATE hr_employees SET status = 'inativo', termination_date = ?, termination_reason = ?, terminated_by = ?, terminated_at = ?, updated_at = ? WHERE id = ?").run(date, reason, u.id, now(), now(), e.id);
  log(e.id, u.id, `Desligado em ${brDate(date)}`);
  audit(cid, who(u), 'rh.desligamento', 'hr_employee', e.id, { data: date });
  return employeeDetail(cid, actor, e.id);
}
/** Reativar (readmissão ou desligamento lançado por engano): o desligamento anterior fica no histórico. */
export function reactivate(cid, actor, id, b = {}) {
  const u = manager(actor);
  const e = empRow(cid, id, sc(actor, cid));
  if (e.status === 'ativo') throw fail('SITUACAO_INVALIDA', 'Este colaborador já está ativo', 409);
  const reason = txt(b.reason, 300);
  if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo da reativação (ex.: readmissão, desligamento lançado por engano)');
  const adm = dateOr(b.admission_date, 'Nova admissão');
  db.prepare(`UPDATE hr_employees SET status = 'ativo', termination_date = NULL, termination_reason = NULL, terminated_by = NULL, terminated_at = NULL${adm ? ', admission_date = ?' : ''}, updated_at = ? WHERE id = ?`)
    .run(...(adm ? [adm] : []), now(), e.id);
  log(e.id, u.id, `Reativado: ${reason} (desligamento anterior: ${brDate(e.termination_date)} — ${e.termination_reason || 'sem motivo'})${adm ? ` · nova admissão ${brDate(adm)}` : ''}`);
  audit(cid, who(u), 'rh.reativado', 'hr_employee', e.id, { desligamento_anterior: e.termination_date, nova_admissao: adm });
  return employeeDetail(cid, actor, e.id);
}

export function employeeDetail(cid, actor, id) {
  viewer(actor);
  const e0 = empRow(cid, id, sc(actor, cid));
  const e = shape(db.prepare(`${EMP_SELECT} WHERE e.id = ?`).get(e0.id), actor);
  const full = can(actor, 'rh.gerenciar');
  const leaves = leavesOf(e0.id).map((l) => leaveShape(l, actor));
  const periods = vacationPeriods(e0, leavesOf(e0.id));
  return {
    ...e, periods, leaves,
    documents: full ? db.prepare('SELECT * FROM hr_documents WHERE employee_id = ? AND archived_at IS NULL ORDER BY COALESCE(expires_at, \'9999-12-31\'), id').all(e0.id).map((x) => docShape(x)) : null,
    history: full ? db.prepare('SELECT h.body, h.at, u.name AS user_name FROM hr_events h LEFT JOIN users u ON u.id = h.user_id WHERE h.employee_id = ? ORDER BY h.at, h.id').all(e0.id) : null,
    can_manage: full, can_approve: can(actor, 'rh.aprovar_ferias'),
  };
}

// ========================================================================== DOCUMENTOS
function docShape(x, day = today()) {
  const limit = addDays(day, EXPIRING_DAYS);
  const status = !x.expires_at ? 'sem_validade' : x.expires_at < day ? 'vencido' : x.expires_at <= limit ? 'vencendo' : 'ok';
  const out = { ...x, has_file: !!x.file, type_label: DOC_TYPES[x.type] || x.type, status };
  delete out.file;
  return out;
}
function storeFile(file, prefix) {
  if (!file?.buffer?.length) return null;
  if (file.buffer.length > MAX_FILE) throw fail('ARQUIVO_GRANDE', 'O arquivo passa de 10 MB');
  const mime = sniffMime(file.buffer);
  if (!FILE_MIMES.includes(mime)) throw fail('ARQUIVO_INVALIDO', 'Envie PDF ou imagem (JPG, PNG ou WEBP)');
  fs.mkdirSync(DIR, { recursive: true });
  const name = `${prefix}-${crypto.randomBytes(12).toString('hex')}.bin`;
  fs.writeFileSync(path.join(DIR, name), encrypt(file.buffer, `rh:${name}`));
  return { file: name, file_name: txt(file.originalname, 120) || (mime === 'application/pdf' ? 'documento.pdf' : 'imagem'), mime, size: file.buffer.length };
}
function readStored(name) {
  const full = path.join(DIR, path.basename(name));
  if (!fs.existsSync(full)) throw fail('NAO_ENCONTRADO', 'Arquivo não encontrado', 404);
  return decrypt(fs.readFileSync(full), `rh:${name}`);
}
const empUnit = (empId) => db.prepare('SELECT unit_id FROM hr_employees WHERE id = ?').pluck().get(empId);
function docRow(cid, docId, scope = null) {
  const x = db.prepare('SELECT * FROM hr_documents WHERE id = ? AND company_id = ?').get(Number(docId), cid);
  if (!x || (scope && !unitInScope(scope, empUnit(x.employee_id)))) throw fail('NAO_ENCONTRADO', 'Documento não encontrado', 404);
  return x;
}
function cleanDoc(b, cur = {}) {
  const v = {};
  if (!cur.id || b.type !== undefined) { if (!DOC_TYPES[b.type]) throw fail('TIPO', 'Escolha o tipo de documento'); v.type = b.type; }
  if (b.number !== undefined) v.number = txt(b.number, 60);
  if (b.category !== undefined) v.category = txt(b.category, 10)?.toUpperCase() || null; // categoria da CNH (A, B, AB, D...)
  if (b.issued_at !== undefined) v.issued_at = dateOr(b.issued_at, 'Emissão');
  if (b.expires_at !== undefined) v.expires_at = dateOr(b.expires_at, 'Validade');
  if (b.note !== undefined) v.note = longTxt(b.note, 1000);
  const m = { ...cur, ...v };
  if (EXPIRY_REQUIRED.includes(m.type) && !m.expires_at) throw fail('SEM_VALIDADE', `${DOC_TYPES[m.type]}: informe a validade (é ela que gera o alerta)`);
  if (m.issued_at && m.expires_at && m.expires_at < m.issued_at) throw fail('VALIDADE', 'A validade não pode ser antes da emissão');
  return v;
}
export function addDocument(cid, actor, empId, b = {}, file = null) {
  const u = manager(actor);
  const e = empRow(cid, empId, sc(actor, cid));
  const v = cleanDoc(b);
  const f = storeFile(file, 'doc');
  const t = now();
  const cols = { company_id: cid, employee_id: e.id, ...v, ...(f || {}), created_by: u.id, created_at: t, updated_at: t };
  const keys = Object.keys(cols);
  const id = Number(db.prepare(`INSERT INTO hr_documents (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(cols)).lastInsertRowid);
  log(e.id, u.id, `📎 Documento: ${DOC_TYPES[v.type]}${v.expires_at ? ` · validade ${brDate(v.expires_at)}` : ''}${f ? ' · com arquivo' : ''}`);
  audit(cid, who(u), 'rh.documento_incluido', 'hr_document', id, { tipo: v.type, validade: v.expires_at ?? null, arquivo: !!f });
  return docShape(docRow(cid, id));
}
export function updateDocument(cid, actor, docId, b = {}, file = null) {
  const u = manager(actor);
  const x = docRow(cid, docId, sc(actor, cid));
  if (x.archived_at) throw fail('ARQUIVADO', 'Documento arquivado', 409);
  const v = cleanDoc(b, x);
  const f = storeFile(file, 'doc');
  if (f) Object.assign(v, f); // o arquivo anterior fica guardado no disco (nada é apagado)
  const changed = Object.keys(v).filter((k) => x[k] !== v[k]);
  if (changed.length) {
    db.prepare(`UPDATE hr_documents SET ${changed.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...changed.map((k) => v[k]), now(), x.id);
    log(x.employee_id, u.id, `📎 Documento alterado: ${DOC_TYPES[v.type || x.type]}${f ? ' (arquivo novo)' : ''}`);
    audit(cid, who(u), 'rh.documento_alterado', 'hr_document', x.id, { campos: changed.filter((k) => !['file', 'file_name', 'mime', 'size'].includes(k)), arquivo_novo: !!f });
  }
  return docShape(docRow(cid, x.id));
}
/** Arquivar (não apaga: sai das listas e dos alertas; linha e arquivo continuam guardados). */
export function archiveDocument(cid, actor, docId, b = {}) {
  const u = manager(actor);
  const x = docRow(cid, docId, sc(actor, cid));
  if (x.archived_at) return docShape(x);
  db.prepare('UPDATE hr_documents SET archived_at = ?, archived_by = ?, updated_at = ? WHERE id = ?').run(now(), u.id, now(), x.id);
  log(x.employee_id, u.id, `🗄️ Documento arquivado: ${DOC_TYPES[x.type]}${txt(b.reason, 200) ? ` · ${txt(b.reason, 200)}` : ''}`);
  audit(cid, who(u), 'rh.documento_arquivado', 'hr_document', x.id, { tipo: x.type });
  return docShape(docRow(cid, x.id));
}
export function readDocumentFile(cid, actor, docId) {
  const u = manager(actor);
  const x = docRow(cid, docId, sc(actor, cid));
  if (!x.file) throw fail('NAO_ENCONTRADO', 'Este documento não tem arquivo', 404);
  const buffer = readStored(x.file);
  audit(cid, who(u), 'rh.documento_baixado', 'hr_document', x.id, null);
  return { buffer, name: x.file_name, mime: x.mime };
}
/** Documentos de colaboradores ATIVOS vencidos ou vencendo em até `days` dias (sem checar permissão: uso interno). */
export function documentsExpiring(cid, days = EXPIRING_DAYS, scope = null) {
  const day = today();
  const limit = addDays(day, Math.max(0, Math.min(365, Number(days) || 0)));
  const uc = unitClause(scope, 'e.unit_id');
  return db.prepare(`SELECT d.*, e.name AS employee_name, e.role_title, e.phone FROM hr_documents d JOIN hr_employees e ON e.id = d.employee_id
    WHERE d.company_id = ? AND e.company_id = d.company_id AND e.status = 'ativo' AND d.archived_at IS NULL AND d.expires_at IS NOT NULL AND d.expires_at <= ?${uc.sql}
    ORDER BY d.expires_at, d.id`).all(cid, limit, ...uc.args).map((x) => ({ ...docShape(x, day), status: x.expires_at < day ? 'vencido' : 'vencendo' }));
}
export function expiringDocuments(cid, actor, days) { manager(actor); return documentsExpiring(cid, days, sc(actor, cid)); }

// ========================================================================== FÉRIAS E AFASTAMENTOS
const leavesOf = (empId) => db.prepare('SELECT * FROM hr_leaves WHERE employee_id = ? ORDER BY start_date, id').all(empId);
function leaveShape(l, actor) {
  const out = { ...l, kind_label: LEAVE_KINDS[l.kind] || l.kind, status_label: LEAVE_STATUS[l.status] || l.status, has_file: !!l.file };
  delete out.file;
  // atestado/afastamento: o motivo e o anexo podem ter dado de saúde — só para quem gerencia o RH
  if (!can(actor, 'rh.gerenciar') && l.kind !== 'ferias') { out.note = null; out.file_name = null; out.has_file = false; }
  return out;
}

/** Direito de férias pelas faltas não justificadas no período aquisitivo (art. 130 da CLT). */
export function entitlementFor(absences) {
  if (absences <= 5) return 30;
  if (absences <= 14) return 24;
  if (absences <= 23) return 18;
  if (absences <= 32) return 12;
  return 0;
}
const overlapDays = (a1, a2, b1, b2) => { const s = a1 > b1 ? a1 : b1; const e = a2 < b2 ? a2 : b2; return s > e ? 0 : daysBetween(s, e); };

/**
 * Períodos aquisitivos (12 meses a partir da admissão). Função pura, exportada para os testes.
 * emp: { bond, admission_date, termination_date }, leaves: linhas de hr_leaves.
 */
export function vacationPeriods(emp, leaves = [], day = today()) {
  if (!VACATION_BONDS.includes(emp.bond) || !emp.admission_date) return [];
  const stop = emp.termination_date || null;
  const out = [];
  for (let i = 0; i < 80; i++) {
    const start = addYears(emp.admission_date, i);
    if (start > day || (stop && start > stop)) break;
    const end = addDays(addYears(emp.admission_date, i + 1), -1);
    const deadline = addDays(addYears(emp.admission_date, i + 2), -1); // fim do período concessivo
    const complete = end < day && (!stop || stop >= end);
    const absences = emp.bond === 'clt'
      ? leaves.filter((l) => l.kind === 'falta' && l.status === 'registrado').reduce((s, l) => s + overlapDays(l.start_date, l.end_date, start, end), 0)
      : 0;
    const entitled = entitlementFor(absences);
    const mine = leaves.filter((l) => l.kind === 'ferias' && l.period_start === start);
    const used = mine.filter((l) => l.status === 'aprovada').reduce((s, l) => s + l.days, 0);
    const scheduled = mine.filter((l) => l.status === 'solicitada').reduce((s, l) => s + l.days, 0);
    const remaining = Math.max(0, entitled - used);
    let status;
    if (!complete) status = stop && stop < end ? 'interrompido' : 'em_aquisicao';
    else if (remaining <= 0) status = 'gozada';
    else if (deadline < day) status = 'vencida';
    else if (deadline <= addDays(day, VACATION_WARN_DAYS)) status = 'vencendo';
    else status = 'disponivel';
    out.push({ start, end, deadline, complete, absences, entitled, used, scheduled, balance: Math.max(0, entitled - used - scheduled), remaining, status, status_label: PERIOD_STATUS[status] });
  }
  return out;
}

function leaveRow(cid, id, scope = null) {
  const l = db.prepare('SELECT * FROM hr_leaves WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!l || (scope && !unitInScope(scope, empUnit(l.employee_id)))) throw fail('NAO_ENCONTRADO', 'Registro não encontrado', 404);
  return l;
}
function range(b) {
  const start = dateOr(b.start_date, 'Início');
  if (!start) throw fail('SEM_DATA', 'Informe a data de início');
  let end = dateOr(b.end_date, 'Fim');
  if (!end && b.days !== undefined && b.days !== '') { const n = Math.round(Number(b.days)); if (!(n >= 1 && n <= 730)) throw fail('DIAS_INVALIDOS', 'Número de dias inválido'); end = addDays(start, n - 1); }
  if (!end) end = start;
  if (end < start) throw fail('DATA_INVALIDA', 'O fim não pode ser antes do início');
  const days = daysBetween(start, end);
  if (days > 730) throw fail('DIAS_INVALIDOS', 'Período longo demais');
  return { start, end, days };
}

/** Programar férias (rh.gerenciar). Fica "aguardando aprovação" até uma pessoa com rh.aprovar_ferias aprovar. */
export function requestVacation(cid, actor, empId, b = {}) {
  const u = manager(actor);
  const e = empRow(cid, empId, sc(actor, cid));
  if (e.status !== 'ativo') throw fail('SITUACAO_INVALIDA', 'Colaborador desligado', 409);
  if (!VACATION_BONDS.includes(e.bond)) throw fail('SEM_FERIAS', `Vínculo ${BONDS[e.bond]}: sem controle de férias no sistema (só CLT e estágio)`);
  const { start, end, days } = range(b);
  if (days < MIN_VACATION_DAYS) throw fail('DIAS_INVALIDOS', `Cada período de férias tem no mínimo ${MIN_VACATION_DAYS} dias corridos (CLT art. 134)`);
  const periods = vacationPeriods(e, leavesOf(e.id));
  const p = b.period_start ? periods.find((x) => x.start === b.period_start) : periods.find((x) => x.complete && x.balance > 0);
  if (!p) throw fail('SEM_PERIODO', b.period_start ? 'Período aquisitivo não encontrado' : 'Não há período aquisitivo completo com saldo de férias');
  if (!p.complete) throw fail('PERIODO_INCOMPLETO', `O período aquisitivo ${brDate(p.start)}–${brDate(p.end)} ainda não terminou`);
  if (days > p.balance) throw fail('SEM_SALDO', `Saldo do período ${brDate(p.start)}–${brDate(p.end)}: ${p.balance} dia(s)`);
  const clash = db.prepare("SELECT start_date, end_date FROM hr_leaves WHERE employee_id = ? AND kind = 'ferias' AND status IN ('solicitada','aprovada') AND start_date <= ? AND end_date >= ?").get(e.id, end, start);
  if (clash) throw fail('CONFLITO', `Já há férias de ${brDate(clash.start_date)} a ${brDate(clash.end_date)} neste intervalo`, 409);
  const t = now();
  const id = Number(db.prepare(`INSERT INTO hr_leaves (company_id, employee_id, kind, start_date, end_date, days, period_start, status, note, created_by, created_at, updated_at)
    VALUES (?, ?, 'ferias', ?, ?, ?, ?, 'solicitada', ?, ?, ?, ?)`).run(cid, e.id, start, end, days, p.start, longTxt(b.note, 1000), u.id, t, t).lastInsertRowid);
  const late = start > p.deadline;
  log(e.id, u.id, `🏖️ Férias programadas: ${brDate(start)} a ${brDate(end)} (${days} dias) do período ${brDate(p.start)}–${brDate(p.end)} · aguardando aprovação${late ? ' · ATENÇÃO: fora do período concessivo (art. 137 da CLT: pagamento em dobro)' : ''}`);
  audit(cid, who(u), 'rh.ferias_programadas', 'hr_leave', id, { employee_id: e.id, dias: days, periodo: p.start });
  return { ...leaveShape(leaveRow(cid, id), actor), late };
}

/** Aprovar férias: só pessoa com rh.aprovar_ferias (nunca o Lion). Guarda quem e quando. Confere o saldo de novo. */
export function approveVacation(cid, actor, leaveId, b = {}) {
  const u = approver(actor);
  const l = leaveRow(cid, leaveId, sc(actor, cid));
  if (l.kind !== 'ferias' || l.status !== 'solicitada') throw fail('SITUACAO_INVALIDA', 'Só férias aguardando aprovação podem ser aprovadas', 409);
  if (b.updated_at !== undefined && b.updated_at !== null && b.updated_at !== '' && Number(b.updated_at) !== l.updated_at) throw fail('MUDOU', 'O pedido mudou depois que você abriu. Confira e aprove de novo.', 409);
  const e = empRow(cid, l.employee_id);
  const p = vacationPeriods(e, leavesOf(e.id).filter((x) => x.id !== l.id)).find((x) => x.start === l.period_start);
  if (!p || l.days > p.balance) throw fail('SEM_SALDO', 'O período não tem mais saldo para estas férias', 409);
  const t = now();
  db.prepare("UPDATE hr_leaves SET status = 'aprovada', approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?").run(u.id, t, t, l.id);
  log(e.id, u.id, `✅ Férias aprovadas por ${u.name || `usuário ${u.id}`}: ${brDate(l.start_date)} a ${brDate(l.end_date)} (${l.days} dias)${txt(b.note, 200) ? ` · ${txt(b.note, 200)}` : ''}`);
  audit(cid, who(u), 'rh.ferias_aprovadas', 'hr_leave', l.id, { employee_id: e.id, dias: l.days });
  return leaveShape(leaveRow(cid, l.id), actor);
}
export function rejectVacation(cid, actor, leaveId, b = {}) {
  const u = approver(actor);
  const l = leaveRow(cid, leaveId, sc(actor, cid));
  if (l.kind !== 'ferias' || l.status !== 'solicitada') throw fail('SITUACAO_INVALIDA', 'Só férias aguardando aprovação podem ser recusadas', 409);
  const reason = txt(b.reason, 500);
  if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo da recusa');
  const t = now();
  db.prepare("UPDATE hr_leaves SET status = 'recusada', rejected_by = ?, rejected_at = ?, reject_reason = ?, updated_at = ? WHERE id = ?").run(u.id, t, reason, t, l.id);
  log(l.employee_id, u.id, `❌ Férias recusadas (${brDate(l.start_date)} a ${brDate(l.end_date)}): ${reason}`);
  audit(cid, who(u), 'rh.ferias_recusadas', 'hr_leave', l.id, { reason });
  return leaveShape(leaveRow(cid, l.id), actor);
}
/** Cancelar (férias ou afastamento lançado errado). Nada é apagado: fica "cancelada" com motivo. */
export function cancelLeave(cid, actor, leaveId, b = {}) {
  const l = leaveRow(cid, leaveId, sc(actor, cid));
  // férias já aprovadas: só quem aprova cancela; o resto, quem gerencia o RH
  const u = l.kind === 'ferias' && l.status === 'aprovada' ? approver(actor) : manager(actor);
  if (['cancelada', 'recusada'].includes(l.status)) throw fail('SITUACAO_INVALIDA', 'Este registro já está encerrado', 409);
  const reason = txt(b.reason, 500);
  if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo do cancelamento');
  const t = now();
  db.prepare("UPDATE hr_leaves SET status = 'cancelada', canceled_by = ?, canceled_at = ?, cancel_reason = ?, updated_at = ? WHERE id = ?").run(u.id, t, reason, t, l.id);
  log(l.employee_id, u.id, `🚫 ${LEAVE_KINDS[l.kind]} cancelado(a) (${brDate(l.start_date)} a ${brDate(l.end_date)}): ${reason}`);
  audit(cid, who(u), 'rh.afastamento_cancelado', 'hr_leave', l.id, { kind: l.kind, reason });
  return leaveShape(leaveRow(cid, l.id), actor);
}

/** Afastamento, atestado, licença ou falta (rh.gerenciar), com anexo opcional cifrado. Não precisa de aprovação. */
export function addLeave(cid, actor, empId, b = {}, file = null) {
  const u = manager(actor);
  const e = empRow(cid, empId, sc(actor, cid));
  const kind = b.kind;
  if (!LEAVE_KINDS[kind] || kind === 'ferias') throw fail('TIPO', 'Escolha o tipo (atestado, afastamento, licença ou falta). Férias têm programação e aprovação próprias.');
  const { start, end, days } = range(b);
  if (start < e.admission_date) throw fail('DATA_INVALIDA', 'Data antes da admissão');
  const f = storeFile(file, 'af');
  const t = now();
  const id = Number(db.prepare(`INSERT INTO hr_leaves (company_id, employee_id, kind, start_date, end_date, days, status, note, file, file_name, mime, size, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'registrado', ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, e.id, kind, start, end, days, longTxt(b.note, 1000), f?.file ?? null, f?.file_name ?? null, f?.mime ?? null, f?.size ?? null, u.id, t, t).lastInsertRowid);
  log(e.id, u.id, `${LEAVE_KINDS[kind]}: ${brDate(start)}${days > 1 ? ` a ${brDate(end)}` : ''} (${days} dia(s))${f ? ' · com anexo' : ''}`);
  audit(cid, who(u), 'rh.afastamento', 'hr_leave', id, { kind, dias: days, anexo: !!f });
  return leaveShape(leaveRow(cid, id), actor);
}
export function readLeaveFile(cid, actor, leaveId) {
  const u = manager(actor);
  const l = leaveRow(cid, leaveId, sc(actor, cid));
  if (!l.file) throw fail('NAO_ENCONTRADO', 'Sem anexo', 404);
  const buffer = readStored(l.file);
  audit(cid, who(u), 'rh.anexo_baixado', 'hr_leave', l.id, null);
  return { buffer, name: l.file_name, mime: l.mime };
}

export function listLeaves(cid, actor, { kind = '', status = '', from = '', to = '', employee_id = '' } = {}) {
  viewer(actor);
  const where = ['l.company_id = ?']; const args = [cid];
  const uc = unitClause(sc(actor, cid), 'e.unit_id');
  if (uc.sql) { where.push(uc.sql.replace(/^ AND /, '')); args.push(...uc.args); }
  if (LEAVE_KINDS[kind]) { where.push('l.kind = ?'); args.push(kind); }
  if (status === 'abertos') where.push("l.status IN ('solicitada','aprovada','registrado')");
  else if (LEAVE_STATUS[status]) { where.push('l.status = ?'); args.push(status); }
  const f = isoDate(from); const t = isoDate(to);
  if (f) { where.push('l.end_date >= ?'); args.push(f); }
  if (t) { where.push('l.start_date <= ?'); args.push(t); }
  if (employee_id) { where.push('l.employee_id = ?'); args.push(Number(employee_id)); }
  return db.prepare(`SELECT l.*, e.name AS employee_name, e.role_title, ua.name AS approved_by_name FROM hr_leaves l JOIN hr_employees e ON e.id = l.employee_id
    LEFT JOIN users ua ON ua.id = l.approved_by WHERE ${where.join(' AND ')}
    ORDER BY CASE l.status WHEN 'solicitada' THEN 0 ELSE 1 END, l.start_date DESC, l.id DESC LIMIT 1000`).all(...args).map((l) => leaveShape(l, actor));
}

/** Períodos de férias vencendo ou vencidos dos colaboradores ativos (sem checar permissão: uso interno). */
export function vacationAlerts(cid, scope = null) {
  const out = [];
  const uc = unitClause(scope, 'unit_id');
  for (const e of db.prepare(`SELECT * FROM hr_employees WHERE company_id = ? AND status = 'ativo' AND bond IN (${VACATION_BONDS.map(() => '?').join(',')})${uc.sql} ORDER BY name`).all(cid, ...VACATION_BONDS, ...uc.args)) {
    for (const p of vacationPeriods(e, leavesOf(e.id))) if (p.status === 'vencendo' || p.status === 'vencida') out.push({ employee_id: e.id, employee_name: e.name, role_title: e.role_title, ...p });
  }
  return out.sort((a, b) => a.deadline.localeCompare(b.deadline));
}

// ========================================================================== PONTO
const norm = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function decodeText(buf) {
  let s = buf.toString('utf8');
  if (s.includes('�')) s = buf.toString('latin1');
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}
export function parseCsv(text) {
  const first = text.split(/\r?\n/).find((l) => l.trim()) || '';
  const counts = [';', ',', '\t'].map((c) => [c, first.split(c).length - 1]).sort((a, b) => b[1] - a[1]);
  const sep = counts[0][1] ? counts[0][0] : ';';
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
/** Data da planilha: AAAA-MM-DD, DD/MM/AAAA, DD/MM/AA ou número de série do Excel. */
function sheetDate(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (/^\d{4,5}(\.\d+)?$/.test(s)) { const n = Math.floor(Number(s)); if (n > 20000 && n < 80000) return new Date(Date.UTC(1899, 11, 30) + n * 86400000).toISOString().slice(0, 10); }
  const short = /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/.exec(s);
  if (short) return isoDate(`${short[1].padStart(2, '0')}/${short[2].padStart(2, '0')}/20${short[3]}`);
  const br = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(s);
  if (br) return isoDate(`${br[1].padStart(2, '0')}/${br[2].padStart(2, '0')}/${br[3]}`);
  return isoDate(s.slice(0, 10));
}
/** Horários de uma célula: "08:00", "8h00", "08:00 12:00 13:00 17:00" ou fração do dia do Excel (0,3333 = 08:00). */
function cellTimes(v) {
  const s = String(v ?? '').trim();
  if (!s) return [];
  if (/^0?[.,]\d+$/.test(s)) { const m = Math.round(Number(s.replace(',', '.')) * 1440); return m >= 0 && m < 1440 ? [`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`] : []; }
  const out = [];
  for (const m of s.matchAll(/(\d{1,2})\s*[:hH]\s*(\d{2})/g)) {
    const h = Number(m[1]); const mi = Number(m[2]);
    if (h < 24 && mi < 60) out.push(`${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`);
  }
  return out;
}
const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
/** Minutos trabalhados: pares entrada/saída em ordem; marcação sobrando = dia incompleto. */
export function workedMinutes(marks) {
  let total = 0;
  for (let i = 0; i + 1 < marks.length; i += 2) total += Math.max(0, toMin(marks[i + 1]) - toMin(marks[i]));
  return { minutes: total, incomplete: marks.length % 2 === 1 };
}
const PONTO_ID = { cpf: ['cpf'], registration: ['matricula', 'matr', 'mat', 'registro', 'cracha', 'codigo'], name: ['nome', 'colaborador', 'funcionario', 'empregado'], date: ['data', 'dia', 'date'] };
const TIME_HEADER = /(entrada|saida|marcac|marca|hora|batida|ponto|intervalo|^e ?\d$|^s ?\d$)/;

/** Lê as linhas (CSV ou XLSX já em matriz) do layout simples do ponto. Função pura, exportada para os testes. */
export function parsePontoRows(rows) {
  let start = -1; let map = null;
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const h = (rows[i] || []).map(norm);
    const m = { times: [] };
    h.forEach((x, j) => {
      if (m.cpf === undefined && PONTO_ID.cpf.includes(x)) m.cpf = j;
      else if (m.registration === undefined && PONTO_ID.registration.includes(x)) m.registration = j;
      else if (m.name === undefined && PONTO_ID.name.includes(x)) m.name = j;
      else if (m.date === undefined && PONTO_ID.date.includes(x)) m.date = j;
      else if (x && TIME_HEADER.test(x)) m.times.push(j);
    });
    if (m.date !== undefined && (m.cpf !== undefined || m.registration !== undefined)) { start = i + 1; map = m; break; }
  }
  if (!map) throw fail('PONTO_INVALIDO', 'Não achei as colunas do ponto. A primeira linha precisa ter "CPF" (ou "Matrícula"), "Data" e as colunas de horário ("Entrada 1", "Saída 1"... ou "Marcações").');
  if (!map.times.length) map.times = (rows[start - 1] || []).map((_, j) => j).filter((j) => ![map.cpf, map.registration, map.name, map.date].includes(j));
  const entries = []; const errors = [];
  rows.slice(start).forEach((r, i) => {
    if (!r || r.every((c) => String(c ?? '').trim() === '')) return;
    const line = start + i + 1;
    const cpf = map.cpf !== undefined ? digits(r[map.cpf]).padStart(11, '0') : '';
    const registration = map.registration !== undefined ? txt(r[map.registration], 30) : null;
    const date = sheetDate(r[map.date]);
    if (!date) { if (errors.length < 50) errors.push(`linha ${line}: data inválida`); return; }
    if ((!cpf || cpf === '00000000000') && !registration) { if (errors.length < 50) errors.push(`linha ${line}: sem CPF nem matrícula`); return; }
    const marks = map.times.flatMap((j) => cellTimes(r[j]));
    if (!marks.length) { if (errors.length < 50) errors.push(`linha ${line}: sem horários`); return; }
    entries.push({ line, cpf: cpf && cpf !== '00000000000' ? cpf : null, registration, name: map.name !== undefined ? txt(r[map.name], 120) : null, date, marks });
  });
  return { entries, errors };
}

/**
 * Importa o arquivo do ponto (CSV/XLSX). As marcações de cada colaborador/dia são UNIDAS com as que já estavam
 * gravadas: importar o mesmo arquivo de novo não duplica nada (conta como "sem mudança").
 */
export function importPonto(cid, actor, buffer, fileName = '') {
  const u = manager(actor);
  notRestricted(actor, cid); // 072
  if (!buffer?.length) throw fail('SEM_ARQUIVO', 'Envie o arquivo do ponto (CSV ou XLSX)');
  if (buffer.length > MAX_IMPORT) throw fail('ARQUIVO_GRANDE', 'O arquivo passa de 5 MB');
  const isZip = buffer[0] === 0x50 && buffer[1] === 0x4b;
  let rows;
  try { rows = isZip || String(fileName).toLowerCase().endsWith('.xlsx') ? readXlsx(buffer) : parseCsv(decodeText(buffer)); } catch (err) { throw fail('PONTO_INVALIDO', `Não consegui ler o arquivo: ${err.message}`); }
  const { entries, errors } = parsePontoRows(rows);
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  const before = db.prepare('SELECT created_at FROM hr_time_imports WHERE company_id = ? AND file_hash = ? ORDER BY id DESC LIMIT 1').get(cid, hash);
  const byCpf = db.prepare('SELECT id, name, admission_date FROM hr_employees WHERE company_id = ? AND cpf = ?');
  const byReg = db.prepare('SELECT id, name, admission_date FROM hr_employees WHERE company_id = ? AND registration = ?');
  const groups = new Map();
  for (const en of entries) {
    const e = (en.cpf && byCpf.get(cid, en.cpf)) || (en.registration && byReg.get(cid, en.registration));
    if (!e) { if (errors.length < 50) errors.push(`linha ${en.line}: colaborador não encontrado (${en.cpf ? 'CPF' : 'matrícula'} ${en.cpf ? `***${en.cpf.slice(-4)}` : en.registration})`); continue; }
    const k = `${e.id}|${en.date}`;
    if (!groups.has(k)) groups.set(k, { employee_id: e.id, date: en.date, marks: new Set() });
    for (const m of en.marks) groups.get(k).marks.add(m);
  }
  const res = { rows: entries.length, created: 0, updated: 0, unchanged: 0, errors, already_imported_at: before?.created_at || null };
  const t = now();
  db.transaction(() => {
    const importId = Number(db.prepare('INSERT INTO hr_time_imports (company_id, file_name, file_hash, user_id, created_at) VALUES (?, ?, ?, ?, ?)').run(cid, txt(fileName, 120), hash, u.id, t).lastInsertRowid);
    res.import_id = importId;
    const get = db.prepare('SELECT id, marks FROM hr_time_marks WHERE employee_id = ? AND date = ?');
    for (const g of groups.values()) {
      const cur = get.get(g.employee_id, g.date);
      const old = cur ? JSON.parse(cur.marks) : [];
      const all = [...new Set([...old, ...g.marks])].sort();
      const w = workedMinutes(all);
      if (cur) {
        if (all.length === old.length) { res.unchanged += 1; continue; }
        db.prepare('UPDATE hr_time_marks SET marks = ?, worked_minutes = ?, incomplete = ?, import_id = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(all), w.minutes, w.incomplete ? 1 : 0, importId, t, cur.id);
        res.updated += 1;
      } else {
        db.prepare('INSERT INTO hr_time_marks (company_id, employee_id, date, marks, worked_minutes, incomplete, import_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(cid, g.employee_id, g.date, JSON.stringify(all), w.minutes, w.incomplete ? 1 : 0, importId, t, t);
        res.created += 1;
      }
    }
    db.prepare('UPDATE hr_time_imports SET rows = ?, created = ?, updated = ?, unchanged = ?, errors = ? WHERE id = ?').run(res.rows, res.created, res.updated, res.unchanged, errors.length ? JSON.stringify(errors) : null, importId);
  })();
  audit(cid, who(u), 'rh.ponto_importado', 'hr_time_import', res.import_id, { linhas: res.rows, novos: res.created, alterados: res.updated, sem_mudanca: res.unchanged, erros: errors.length });
  return res;
}

const monthOk = (m) => (/^\d{4}-\d{2}$/.test(String(m || '')) ? m : today().slice(0, 7));
const monthEnd = (m) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };

/** Resumo do mês por colaborador: dias com marcação, horas, dias incompletos, faltas, atestados e férias. */
export function monthSummary(cid, actor, { mes = '', employee_id = '' } = {}) {
  manager(actor);
  const m = monthOk(mes); const from = `${m}-01`; const to = monthEnd(m);
  const where = ['e.company_id = ?']; const args = [cid];
  const uc = unitClause(sc(actor, cid), 'e.unit_id');
  if (uc.sql) { where.push(uc.sql.replace(/^ AND /, '')); args.push(...uc.args); }
  if (employee_id) { where.push('e.id = ?'); args.push(Number(employee_id)); }
  const emps = db.prepare(`SELECT e.id, e.name, e.registration, e.role_title, e.status, e.admission_date, e.termination_date FROM hr_employees e WHERE ${where.join(' AND ')}
    AND e.admission_date <= ? AND (e.termination_date IS NULL OR e.termination_date >= ?) ORDER BY e.name`).all(...args, to, from);
  const marks = db.prepare('SELECT COUNT(*) AS dias, COALESCE(SUM(worked_minutes), 0) AS minutos, COALESCE(SUM(incomplete), 0) AS incompletos FROM hr_time_marks WHERE employee_id = ? AND date BETWEEN ? AND ?');
  const lv = db.prepare("SELECT kind, start_date, end_date FROM hr_leaves WHERE employee_id = ? AND status IN ('aprovada','registrado') AND start_date <= ? AND end_date >= ?");
  const list = emps.map((e) => {
    const x = marks.get(e.id, from, to);
    const by = {};
    for (const l of lv.all(e.id, to, from)) by[l.kind] = (by[l.kind] || 0) + overlapDays(l.start_date, l.end_date, from, to);
    return { employee_id: e.id, name: e.name, registration: e.registration, role_title: e.role_title, status: e.status, dias_com_marcacao: x.dias, minutos: x.minutos, horas: `${Math.floor(x.minutos / 60)}h${String(x.minutos % 60).padStart(2, '0')}`, dias_incompletos: x.incompletos,
      faltas: by.falta || 0, faltas_justificadas: by.falta_justificada || 0, atestado: by.atestado || 0, afastamento: by.afastamento || 0, licenca: by.licenca || 0, ferias: by.ferias || 0 };
  });
  return { mes: m, from, to, list, total_minutos: list.reduce((s, r) => s + r.minutos, 0) };
}
export function employeeMarks(cid, actor, empId, { mes = '' } = {}) {
  manager(actor);
  const e = empRow(cid, empId, sc(actor, cid));
  const m = monthOk(mes);
  return { employee_id: e.id, name: e.name, mes: m, list: db.prepare('SELECT date, marks, worked_minutes, incomplete FROM hr_time_marks WHERE employee_id = ? AND date BETWEEN ? AND ? ORDER BY date').all(e.id, `${m}-01`, monthEnd(m)).map((r) => ({ ...r, marks: JSON.parse(r.marks) })) };
}
export function listImports(cid, actor) {
  manager(actor);
  notRestricted(actor, cid); // 072
  return db.prepare('SELECT i.id, i.file_name, i.rows, i.created, i.updated, i.unchanged, i.errors, i.created_at, u.name AS user_name FROM hr_time_imports i LEFT JOIN users u ON u.id = i.user_id WHERE i.company_id = ? ORDER BY i.id DESC LIMIT 50')
    .all(cid).map((i) => ({ ...i, errors: i.errors ? JSON.parse(i.errors) : [] }));
}

// ========================================================================== AVISO DE TAREFA POR WHATSAPP
let sender = null;
/** server.js liga o envio: { connected() → bool, check(phone) → jid|null, send(jid, text) }. Os testes passam um falso. */
export function setWhatsappSender(s) { sender = s; }
let opts = { minIntervalMs: 20000, maxPerHour: 30, maxAgeS: 24 * 3600 };
/** Ajusta o ritmo (intervalo mínimo entre mensagens, limite por hora por empresa). */
export function setNoticeOptions(o = {}) { opts = { ...opts, ...o }; }
let lastSentAt = 0;
let inFlight = null;
let timer = null;

export function noticeSettings(cid) {
  return { enabled: companySetting(cid, NOTICE_SETTING, '0') === '1', min_interval_s: Math.round(opts.minIntervalMs / 1000), max_per_hour: opts.maxPerHour };
}
/** Ligar/desligar (só administrador): manda mensagem de WhatsApp em nome da empresa. */
export function saveNoticeSettings(cid, actor, b = {}) {
  const u = human(actor);
  if (!isAdmin(actor)) throw new PermissionError('Só o administrador liga ou desliga o aviso de tarefas por WhatsApp');
  const on = truthy(b.enabled);
  setCompanySetting(cid, NOTICE_SETTING, on ? '1' : '0');
  audit(cid, who(u), on ? 'rh.aviso_tarefa_ligado' : 'rh.aviso_tarefa_desligado', 'company_setting', NOTICE_SETTING, null);
  return noticeSettings(cid);
}
export function recentNotices(cid, actor, limit = 50) {
  human(actor);
  if (!isAdmin(actor) && !can(actor, 'rh.gerenciar')) throw new PermissionError('Sem permissão: registro dos avisos de tarefa');
  const uc = unitClause(sc(actor, cid), 'e.unit_id');
  return db.prepare(`SELECT n.id, n.task_id, n.status, n.error, n.created_at, n.sent_at, n.phone, e.name AS employee_name, t.title AS task_title
    FROM hr_task_notices n LEFT JOIN hr_employees e ON e.id = n.employee_id LEFT JOIN tasks t ON t.id = n.task_id
    WHERE n.company_id = ?${uc.sql} ORDER BY n.id DESC LIMIT ?`).all(cid, ...uc.args, Math.min(200, Number(limit) || 50))
    .map((n) => ({ ...n, phone: n.phone ? `•••${n.phone.slice(-4)}` : null }));
}

/** Chamado por src/tarefas.js quando uma tarefa é atribuída. Só põe na fila se o ajuste da empresa estiver ligado. */
export function taskAssigned(cid, task, assigneeId, by) {
  if (!noticeSettings(cid).enabled) return null;
  const e = db.prepare("SELECT * FROM hr_employees WHERE company_id = ? AND user_id = ? AND status = 'ativo'").get(cid, assigneeId);
  if (!e) return null; // usuário sem cadastro no RH: fica só a notificação do navegador/celular
  const phone = normPhone(e.phone);
  const prazo = task.due_date ? ` · prazo ${brDate(task.due_date)}` : '';
  const body = `📋 Olá, ${String(e.name).split(' ')[0]}! Nova tarefa para você no ZapDesk: *${String(task.title).slice(0, 150)}*${prazo} · por ${by?.name || 'a equipe'}.\nAbra o ZapDesk para ver os detalhes.`;
  const skip = !phone ? 'colaborador sem WhatsApp cadastrado' : !e.notify_tasks ? 'colaborador não quer receber avisos de tarefa' : null;
  const r = db.prepare('INSERT OR IGNORE INTO hr_task_notices (company_id, task_id, user_id, employee_id, phone, body, status, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(cid, task.id, assigneeId, e.id, phone, body, skip ? 'pulado' : 'pendente', skip, now());
  if (r.changes && !skip) kick(0);
  return r.changes ? Number(r.lastInsertRowid) : null;
}
onAssign(taskAssigned);

function kick(delay) {
  if (!sender || timer) return;
  timer = setTimeout(() => { timer = null; processTaskNotices().catch((err) => console.error('RH — aviso de tarefa:', err.message)); }, Math.max(0, delay));
  timer.unref?.();
}

/** Envia os avisos da fila respeitando o intervalo mínimo e o limite por hora. Devolve o que fez. */
export function processTaskNotices() {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const res = { enviados: 0, falhas: 0, pulados: 0 };
    if (!sender) return { ...res, skipped: 'sem_envio' };
    const t0 = now();
    // fila velha ou aviso desligado depois de entrar na fila: não manda mais
    for (const n of db.prepare("SELECT id, company_id, created_at FROM hr_task_notices WHERE status = 'pendente'").all()) {
      const why = !noticeSettings(n.company_id).enabled ? 'aviso desligado antes do envio' : n.created_at < t0 - opts.maxAgeS ? 'expirado (mais de 24 h na fila)' : null;
      if (why) { db.prepare("UPDATE hr_task_notices SET status = 'pulado', error = ? WHERE id = ?").run(why, n.id); res.pulados += 1; }
    }
    if (!sender.connected()) return { ...res, skipped: 'whatsapp' };
    for (;;) {
      const n = db.prepare("SELECT * FROM hr_task_notices WHERE status = 'pendente' ORDER BY id LIMIT 1").get();
      if (!n) break;
      const wait = lastSentAt + opts.minIntervalMs - Date.now();
      if (wait > 0) { kick(wait); res.aguardando = true; break; }
      const hour = db.prepare("SELECT COUNT(*) FROM hr_task_notices WHERE company_id = ? AND status = 'enviado' AND sent_at >= ?").pluck().get(n.company_id, now() - 3600);
      if (hour >= opts.maxPerHour) { kick(10 * 60 * 1000); res.limite_hora = true; break; }
      db.prepare("UPDATE hr_task_notices SET status = 'enviando' WHERE id = ?").run(n.id);
      try {
        const jid = await sender.check(n.phone);
        if (!jid) { db.prepare("UPDATE hr_task_notices SET status = 'pulado', error = 'número sem WhatsApp' WHERE id = ?").run(n.id); res.pulados += 1; continue; }
        lastSentAt = Date.now();
        await sender.send(jid, n.body);
        db.prepare("UPDATE hr_task_notices SET status = 'enviado', chat_id = ?, sent_at = ? WHERE id = ?").run(jid, now(), n.id);
        res.enviados += 1;
      } catch (err) {
        db.prepare("UPDATE hr_task_notices SET status = 'falhou', error = ? WHERE id = ?").run(String(err.message || err).slice(0, 200), n.id);
        res.falhas += 1;
      }
    }
    return res;
  })().finally(() => { inFlight = null; });
  return inFlight;
}
/** Confere a fila a cada 5 minutos (chamado pelo servidor). */
export function startTaskNotices() {
  setInterval(() => processTaskNotices().catch((err) => console.error('RH — aviso de tarefa:', err.message)), 5 * 60 * 1000).unref();
}

// ========================================================================== RESUMO, META E ROTAS
/** Contadores (sem checar permissão: uso interno do Painel). */
export function companySummary(cid, scope = null) {
  const docs = documentsExpiring(cid, EXPIRING_DAYS, scope);
  const vac = vacationAlerts(cid, scope);
  const uc = unitClause(scope, 'unit_id');
  const ul = unitClause(scope, '(SELECT e.unit_id FROM hr_employees e WHERE e.id = hr_leaves.employee_id)');
  return {
    colaboradores_ativos: db.prepare(`SELECT COUNT(*) FROM hr_employees WHERE company_id = ? AND status = 'ativo'${uc.sql}`).pluck().get(cid, ...uc.args),
    documentos_vencendo: docs.length, documentos_vencidos: docs.filter((d) => d.status === 'vencido').length,
    cnh_aso_vencendo: docs.filter((d) => EXPIRY_REQUIRED.includes(d.type)).length,
    ferias_vencendo: vac.filter((p) => p.status === 'vencendo').length, ferias_vencidas: vac.filter((p) => p.status === 'vencida').length,
    ferias_aguardando_aprovacao: db.prepare(`SELECT COUNT(*) FROM hr_leaves WHERE company_id = ? AND kind = 'ferias' AND status = 'solicitada'${ul.sql}`).pluck().get(cid, ...ul.args),
  };
}
export const hasData = (cid) => !!db.prepare('SELECT 1 FROM hr_employees WHERE company_id = ? LIMIT 1').get(cid);
export function summary(cid, actor) { viewer(actor); return companySummary(cid, sc(actor, cid)); }

export function meta(cid, actor) {
  viewer(actor);
  const full = can(actor, 'rh.gerenciar');
  return {
    bonds: BONDS, doc_types: DOC_TYPES, expiry_required: EXPIRY_REQUIRED, leave_kinds: LEAVE_KINDS, leave_status: LEAVE_STATUS, period_status: PERIOD_STATUS,
    expiring_days: EXPIRING_DAYS, today: today(),
    can_manage: full, can_approve: can(actor, 'rh.aprovar_ferias'), is_admin: isAdmin(actor),
    departments: db.prepare('SELECT id, name FROM departments WHERE active = 1 ORDER BY position, id').all(),
    entities: db.prepare('SELECT id, razao, fantasia FROM legal_entities WHERE company_id = ? AND active = 1 ORDER BY is_default DESC, razao').all(cid),
    units: sc(actor, cid) ? selectableUnits(cid, actor).map((x) => ({ id: x.id, name: x.name })) : db.prepare('SELECT id, name FROM units WHERE company_id = ? AND active = 1 ORDER BY name').all(cid),
    restricted: !!sc(actor, cid),
    users: full ? db.prepare('SELECT id, name, username FROM users WHERE company_id = ? AND active = 1 ORDER BY name').all(cid) : [],
    notices: isAdmin(actor) || full ? noticeSettings(cid) : null,
  };
}

export function rhRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('RH:', err);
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
  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/resumo', auth, wrap((req) => summary(cid(req), actor(req))));
  r.get('/colaboradores', auth, wrap((req) => ({ list: listEmployees(cid(req), actor(req), qs(req)) })));
  r.post('/colaboradores', auth, wrap((req) => createEmployee(cid(req), actor(req), b(req))));
  r.get('/colaboradores/:id', auth, wrap((req) => employeeDetail(cid(req), actor(req), req.params.id)));
  r.put('/colaboradores/:id', auth, wrap((req) => updateEmployee(cid(req), actor(req), req.params.id, b(req))));
  r.post('/colaboradores/:id/desligar', auth, wrap((req) => terminate(cid(req), actor(req), req.params.id, b(req))));
  r.post('/colaboradores/:id/reativar', auth, wrap((req) => reactivate(cid(req), actor(req), req.params.id, b(req))));
  r.post('/colaboradores/:id/documentos', auth, upload.single('file'), wrap((req) => addDocument(cid(req), actor(req), req.params.id, b(req), req.file)));
  r.post('/colaboradores/:id/ferias', auth, wrap((req) => requestVacation(cid(req), actor(req), req.params.id, b(req))));
  r.post('/colaboradores/:id/afastamentos', auth, upload.single('file'), wrap((req) => addLeave(cid(req), actor(req), req.params.id, b(req), req.file)));
  r.get('/documentos/vencendo', auth, wrap((req) => ({ list: expiringDocuments(cid(req), actor(req), req.query.dias ? Number(req.query.dias) : EXPIRING_DAYS) })));
  r.put('/documentos/:docId', auth, upload.single('file'), wrap((req) => updateDocument(cid(req), actor(req), req.params.docId, b(req), req.file)));
  r.post('/documentos/:docId/arquivar', auth, wrap((req) => archiveDocument(cid(req), actor(req), req.params.docId, b(req))));
  r.get('/documentos/:docId/arquivo', auth, send((req) => readDocumentFile(cid(req), actor(req), req.params.docId)));
  r.get('/ferias', auth, wrap((req) => ({ list: listLeaves(cid(req), actor(req), qs(req)), alerts: (viewer(actor(req)), vacationAlerts(cid(req), scopeOf(actor(req), cid(req)))) })));
  r.post('/afastamentos/:id/aprovar', auth, wrap((req) => approveVacation(cid(req), actor(req), req.params.id, b(req))));
  r.post('/afastamentos/:id/recusar', auth, wrap((req) => rejectVacation(cid(req), actor(req), req.params.id, b(req))));
  r.post('/afastamentos/:id/cancelar', auth, wrap((req) => cancelLeave(cid(req), actor(req), req.params.id, b(req))));
  r.get('/afastamentos/:id/arquivo', auth, send((req) => readLeaveFile(cid(req), actor(req), req.params.id)));
  const bigUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_IMPORT, files: 1 } });
  r.post('/ponto/importar', auth, bigUpload.single('file'), wrap((req) => importPonto(cid(req), actor(req), req.file?.buffer, req.file?.originalname)));
  r.get('/ponto/resumo', auth, wrap((req) => monthSummary(cid(req), actor(req), qs(req))));
  r.get('/ponto/importacoes', auth, wrap((req) => ({ list: listImports(cid(req), actor(req)) })));
  r.get('/ponto/colaboradores/:id', auth, wrap((req) => employeeMarks(cid(req), actor(req), req.params.id, qs(req))));
  r.get('/avisos-tarefas', auth, wrap((req) => ({ settings: noticeSettings(cid(req)), recent: recentNotices(cid(req), actor(req)), whatsapp_ligado: !!sender && sender.connected() })));
  r.put('/avisos-tarefas', auth, wrap((req) => saveNoticeSettings(cid(req), actor(req), b(req))));
  return r;
}
