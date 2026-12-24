import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from './db.js';
import { comTeto, levarTeto, comLista } from './core/lista-teto.js'; // 221 (P-219a): a lista de tarefas informa o total do filtro
import { encrypt, decrypt, sniffMime } from './crm/documents.js';
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { ValidationError, NotFoundError } from './core/validate.js';
import { PermissionError } from './core/permissions.js';
import { setoresDaEmpresa } from './core/setores-empresa.js'; // 154

// ---------------------------------------------------------------------------
// Tarefas e setores (Missão M04): tarefas internas da equipe com responsável, setor,
// prazo, prioridade, comentários e ligação com cliente, placa, contrato, reserva ou solicitação.
// Quem vê: o administrador vê todas; os demais veem as que criaram, as atribuídas a eles,
// as dos seus setores e as sem setor. Só pessoas mexem em tarefas (o Lion não).
// Documentação: docs/TAREFAS.md
// ---------------------------------------------------------------------------

migration('039_tarefas', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    department_id INTEGER,
    assignee_id INTEGER,
    priority TEXT NOT NULL DEFAULT 'normal',
    status TEXT NOT NULL DEFAULT 'aberta',
    due_date TEXT,
    link_type TEXT, link_ref TEXT,
    created_by INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    done_at INTEGER, done_by INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_tasks_company ON tasks(company_id, status, due_date);
  CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id, status);
  CREATE TABLE IF NOT EXISTS task_comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    user_id INTEGER, body TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'comentario', at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_task_comments ON task_comments(task_id);`);
});

// 040: tarefas recorrentes (ao concluir, nasce a próxima) e anexos (cifrados em DATA_DIR/tarefas).
migration('040_tarefas_recorrencia_anexos', (d) => {
  const cols = d.prepare('PRAGMA table_info(tasks)').all().map((c) => c.name);
  if (!cols.includes('recurrence')) d.exec('ALTER TABLE tasks ADD COLUMN recurrence TEXT');
  if (!cols.includes('parent_id')) d.exec('ALTER TABLE tasks ADD COLUMN parent_id INTEGER');
  d.exec(`CREATE TABLE IF NOT EXISTS task_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    file TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
    user_id INTEGER, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_task_files ON task_files(task_id);`);
});

// 041: checklist dentro da tarefa.
migration('041_tarefas_checklist', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS task_checklist (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    text TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0,
    done INTEGER NOT NULL DEFAULT 0, done_by INTEGER, done_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_task_checklist ON task_checklist(task_id);`);
});
export const MAX_CHECK_ITEMS = 50;

export const RECURRENCE = { '': 'Não repete', diaria: 'Todo dia', semanal: 'Toda semana', quinzenal: 'A cada 15 dias', mensal: 'Todo mês', anual: 'Todo ano' };
const DIR = path.join(DATA_DIR, 'tarefas');
const MAX_FILE = 10 * 1024 * 1024;
const FILE_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
export const MAX_FILES_PER_TASK = 20;

/** Próximo prazo de uma tarefa recorrente (datas em AAAA-MM-DD; mês curto: último dia do mês). */
export function nextDue(iso, rec) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (rec === 'diaria') dt.setUTCDate(dt.getUTCDate() + 1);
  else if (rec === 'semanal') dt.setUTCDate(dt.getUTCDate() + 7);
  else if (rec === 'quinzenal') dt.setUTCDate(dt.getUTCDate() + 15);
  else if (rec === 'mensal' || rec === 'anual') {
    const ny = rec === 'anual' ? y + 1 : y + Math.floor(m / 12);
    const nm = rec === 'anual' ? m - 1 : m % 12;
    const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
    return new Date(Date.UTC(ny, nm, Math.min(d, last))).toISOString().slice(0, 10);
  } else return null;
  return dt.toISOString().slice(0, 10);
}

export const STATUS = { aberta: 'A fazer', andamento: 'Em andamento', aguardando: 'Aguardando terceiros', concluida: 'Concluída', cancelada: 'Cancelada' };
export const PRIORITY = { baixa: 'Baixa', normal: 'Normal', alta: 'Alta', urgente: 'Urgente' };
export const LINKS = { cliente: 'Cliente (CPF/CNPJ ou nome)', placa: 'Placa', contrato: 'Contrato', reserva: 'Reserva', solicitacao: 'Solicitação do site', licitacao: 'Licitação', outro: 'Outro' };
const OPEN = ['aberta', 'andamento', 'aguardando'];

const now = () => Math.floor(Date.now() / 1000);
const txt = (v, max) => String(v ?? '').trim().slice(0, max);
/** Data de hoje em Cuiabá (UTC−4), AAAA-MM-DD. */
export const today = (ts = Date.now()) => new Date(ts - 4 * 3600 * 1000).toISOString().slice(0, 10);

let notifier = null;
/** server.js liga o aviso (notificação no navegador/celular da equipe). */
export function setNotifier(fn) { notifier = fn; }
const notify = (ids, payload) => { if (notifier && ids.length) Promise.resolve(notifier(ids, payload)).catch(() => {}); };
// Quem quer saber quando uma tarefa é atribuída a alguém (ex.: src/rh.js manda o aviso por WhatsApp, se ligado).
const assignHooks = [];
/** fn(companyId, { id, title, due_date }, assigneeId, byUser) — chamado depois de gravar; erro no gancho não atrapalha a tarefa. */
export function onAssign(fn) { assignHooks.push(fn); }
const assigned = (companyId, task, assigneeId, by) => {
  for (const fn of assignHooks) { try { Promise.resolve(fn(companyId, task, assigneeId, by)).catch(() => {}); } catch { /* o aviso nunca impede a tarefa */ } }
};

function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários mexem em tarefas.');
  return actor.user;
}
const isAdmin = (u) => u.role === 'admin' || u.is_superadmin;
const deptsOf = (userId) => db.prepare('SELECT department_id FROM user_departments WHERE user_id = ?').all(userId).map((r) => r.department_id);

/** Filtro SQL de visibilidade para quem não é administrador. */
function visibility(u) {
  if (isAdmin(u)) return { sql: '1=1', args: [] };
  const deps = deptsOf(u.id);
  return {
    sql: `(t.created_by = ? OR t.assignee_id = ? OR t.department_id IS NULL${deps.length ? ` OR t.department_id IN (${deps.map(() => '?').join(',')})` : ''})`,
    args: [u.id, u.id, ...deps],
  };
}

function clean(companyId, b, partial = false) {
  const out = {};
  if (!partial || b.title !== undefined) {
    out.title = txt(b.title, 200);
    if (out.title.length < 3) throw new ValidationError('TITULO', 'Escreva o que precisa ser feito (título com 3 letras ou mais)');
  }
  if (b.description !== undefined) out.description = txt(b.description, 5000) || null;
  if (b.priority !== undefined || !partial) {
    out.priority = b.priority || 'normal';
    if (!PRIORITY[out.priority]) throw new ValidationError('PRIORIDADE', 'Prioridade inválida');
  }
  if (b.status !== undefined) {
    if (!STATUS[b.status]) throw new ValidationError('SITUACAO', 'Situação inválida');
    out.status = b.status;
  }
  if (b.due_date !== undefined) {
    out.due_date = b.due_date ? String(b.due_date).slice(0, 10) : null;
    if (out.due_date && !/^\d{4}-\d{2}-\d{2}$/.test(out.due_date)) throw new ValidationError('PRAZO', 'Prazo inválido (use AAAA-MM-DD)');
  }
  if (b.department_id !== undefined) {
    out.department_id = b.department_id ? Number(b.department_id) : null;
    if (out.department_id && !db.prepare('SELECT 1 FROM departments WHERE id = ?').get(out.department_id)) throw new ValidationError('SETOR', 'Setor não encontrado');
  }
  if (b.assignee_id !== undefined) {
    out.assignee_id = b.assignee_id ? Number(b.assignee_id) : null;
    if (out.assignee_id && !db.prepare('SELECT 1 FROM users WHERE id = ? AND company_id = ? AND active = 1').get(out.assignee_id, companyId)) throw new ValidationError('RESPONSAVEL', 'Responsável não encontrado');
  }
  if (b.recurrence !== undefined) {
    out.recurrence = b.recurrence || null;
    if (out.recurrence && !RECURRENCE[out.recurrence]) throw new ValidationError('RECORRENCIA', 'Repetição inválida');
  }
  if (b.link_type !== undefined) {
    out.link_type = b.link_type || null;
    if (out.link_type && !LINKS[out.link_type]) throw new ValidationError('VINCULO', 'Tipo de vínculo inválido');
    out.link_ref = out.link_type ? txt(b.link_ref, 120) || null : null;
    if (out.link_type === 'placa' && out.link_ref) out.link_ref = out.link_ref.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (out.link_type && !out.link_ref) throw new ValidationError('VINCULO', 'Informe a referência do vínculo (ex.: a placa ou o nº do contrato)');
  }
  return out;
}

function row(companyId, u, id) {
  const v = visibility(u);
  const t = db.prepare(`SELECT t.* FROM tasks t WHERE t.id = ? AND t.company_id = ? AND ${v.sql}`).get(Number(id), companyId, ...v.args);
  if (!t) throw new NotFoundError('NAO_ENCONTRADO', 'Tarefa não encontrada');
  return t;
}
const canEdit = (u, t) => isAdmin(u) || t.created_by === u.id || t.assignee_id === u.id || (t.department_id && deptsOf(u.id).includes(t.department_id));

const SELECT = `SELECT t.*, d.name AS department_name, ua.name AS assignee_name, uc.name AS created_by_name,
  (SELECT COUNT(*) FROM task_comments c WHERE c.task_id = t.id AND c.kind = 'comentario') AS comments,
  (SELECT COUNT(*) FROM task_checklist k WHERE k.task_id = t.id) AS check_total,
  (SELECT COUNT(*) FROM task_checklist k WHERE k.task_id = t.id AND k.done = 1) AS check_done
  FROM tasks t LEFT JOIN departments d ON d.id = t.department_id LEFT JOIN users ua ON ua.id = t.assignee_id LEFT JOIN users uc ON uc.id = t.created_by`;
const decorate = (t, u, day = today()) => ({
  ...t, status_label: STATUS[t.status], priority_label: PRIORITY[t.priority],
  late: OPEN.includes(t.status) && !!t.due_date && t.due_date < day,
  due_today: OPEN.includes(t.status) && t.due_date === day,
  can_edit: u ? canEdit(u, t) : false,
});

function log(taskId, userId, body, kind = 'evento') {
  db.prepare('INSERT INTO task_comments (task_id, user_id, body, kind, at) VALUES (?, ?, ?, ?, ?)').run(taskId, userId, body, kind, now());
}

export function createTask(companyId, actor, b = {}) {
  const u = human(actor);
  const v = clean(companyId, { link_type: '', ...b });
  if (v.recurrence && !v.due_date) throw new ValidationError('RECORRENCIA', 'Tarefa que se repete precisa de prazo (a próxima nasce a partir dele)');
  const t = now();
  const id = Number(db.prepare(`INSERT INTO tasks (company_id, title, description, department_id, assignee_id, priority, status, due_date, link_type, link_ref, created_by, created_at, updated_at, recurrence, parent_id)
    VALUES (?, ?, ?, ?, ?, ?, 'aberta', ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(companyId, v.title, v.description ?? null, v.department_id ?? null, v.assignee_id ?? null, v.priority, v.due_date ?? null, v.link_type ?? null, v.link_ref ?? null, u.id, t, t, v.recurrence ?? null, b._parent_id ?? null).lastInsertRowid);
  log(id, u.id, 'Tarefa criada');
  audit(companyId, { type: 'user', id: u.id }, 'tarefa.criada', 'task', id, null);
  if (v.assignee_id && v.assignee_id !== u.id) {
    notify([v.assignee_id], { title: '📋 Nova tarefa para você', body: `${v.title}${v.due_date ? ` · prazo ${v.due_date.split('-').reverse().join('/')}` : ''} · por ${u.name}` });
    assigned(companyId, { id, title: v.title, due_date: v.due_date ?? null }, v.assignee_id, u);
  }
  return taskDetail(companyId, actor, id);
}

export function updateTask(companyId, actor, id, b = {}) {
  const u = human(actor);
  const t = row(companyId, u, id);
  if (!canEdit(u, t)) throw new PermissionError('Só quem criou, o responsável, o setor da tarefa ou o administrador podem alterá-la.');
  const v = clean(companyId, b, true);
  const sets = []; const args = []; const changes = [];
  const users = (uid) => (uid ? db.prepare('SELECT name FROM users WHERE id = ?').get(uid)?.name || '?' : 'ninguém');
  for (const [k, val] of Object.entries(v)) {
    if (t[k] === val || (t[k] == null && val == null)) continue;
    sets.push(`${k} = ?`); args.push(val);
    if (k === 'status') changes.push(`Situação: ${STATUS[val]}`);
    else if (k === 'assignee_id') changes.push(`Responsável: ${users(val)}`);
    else if (k === 'due_date') changes.push(`Prazo: ${val ? val.split('-').reverse().join('/') : 'sem prazo'}`);
    else if (k === 'priority') changes.push(`Prioridade: ${PRIORITY[val]}`);
    else if (k === 'department_id') changes.push(`Setor: ${val ? db.prepare('SELECT name FROM departments WHERE id = ?').get(val)?.name : 'sem setor'}`);
    else if (k === 'title') changes.push('Título alterado');
    else if (k === 'description') changes.push('Descrição alterada');
    else if (k === 'link_type') changes.push(`Vínculo: ${val ? `${LINKS[val]} ${v.link_ref}` : 'nenhum'}`);
    else if (k === 'recurrence') changes.push(`Repetição: ${RECURRENCE[val || '']}`);
  }
  if (!sets.length) return taskDetail(companyId, actor, t.id);
  if (v.status && v.status !== t.status) {
    if (v.status === 'concluida') { sets.push('done_at = ?', 'done_by = ?'); args.push(now(), u.id); }
    else if (t.status === 'concluida') { sets.push('done_at = NULL', 'done_by = NULL'); }
  }
  sets.push('updated_at = ?'); args.push(now());
  db.prepare(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ?`).run(...args, t.id);
  log(t.id, u.id, changes.join(' · '));
  audit(companyId, { type: 'user', id: u.id }, 'tarefa.alterada', 'task', t.id, { changes });
  if (v.assignee_id && v.assignee_id !== t.assignee_id && v.assignee_id !== u.id) {
    notify([v.assignee_id], { title: '📋 Tarefa passada para você', body: `${v.title || t.title} · por ${u.name}` });
    assigned(companyId, { id: t.id, title: v.title || t.title, due_date: v.due_date !== undefined ? v.due_date : t.due_date }, v.assignee_id, u);
  }
  if (v.status === 'concluida' && t.created_by !== u.id) notify([t.created_by], { title: '✅ Tarefa concluída', body: `${t.title} · por ${u.name}` });
  if (v.status === 'concluida' && t.status !== 'concluida') spawnNext(companyId, t.id, u);
  return taskDetail(companyId, actor, t.id);
}

/** Tarefa recorrente concluída: cria a próxima (uma só vez por tarefa). */
function spawnNext(companyId, id, u) {
  const t = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  if (!t.recurrence || !t.due_date) return null;
  if (db.prepare('SELECT 1 FROM tasks WHERE parent_id = ?').get(t.id)) return null;
  let due = nextDue(t.due_date, t.recurrence);
  const day = today();
  for (let i = 0; due && due < day && i < 20000; i += 1) due = nextDue(due, t.recurrence); // atrasada: pula para o próximo prazo futuro
  const ts = now();
  const nid = Number(db.prepare(`INSERT INTO tasks (company_id, title, description, department_id, assignee_id, priority, status, due_date, link_type, link_ref, created_by, created_at, updated_at, recurrence, parent_id)
    VALUES (?, ?, ?, ?, ?, ?, 'aberta', ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(t.company_id, t.title, t.description, t.department_id, t.assignee_id, t.priority, due, t.link_type, t.link_ref, t.created_by, ts, ts, t.recurrence, t.id).lastInsertRowid);
  db.prepare('INSERT INTO task_checklist (task_id, text, position) SELECT ?, text, position FROM task_checklist WHERE task_id = ?').run(nid, t.id);
  log(nid, u.id, `Criada automaticamente (${RECURRENCE[t.recurrence].toLowerCase()}) ao concluir a anterior`);
  log(t.id, u.id, `Próxima criada para ${due.split('-').reverse().join('/')}`);
  return nid;
}

// ---------- anexos ----------
export function addFile(companyId, actor, id, file) {
  const u = human(actor);
  const t = row(companyId, u, id);
  if (!file?.buffer?.length) throw new ValidationError('SEM_ARQUIVO', 'Escolha o arquivo');
  if (file.buffer.length > MAX_FILE) throw new ValidationError('ARQUIVO_GRANDE', 'O arquivo passa de 10 MB');
  const mime = sniffMime(file.buffer);
  if (!FILE_MIMES.includes(mime)) throw new ValidationError('ARQUIVO_INVALIDO', 'Envie PDF ou imagem (JPG, PNG ou WEBP)');
  if (db.prepare('SELECT COUNT(*) AS n FROM task_files WHERE task_id = ?').get(t.id).n >= MAX_FILES_PER_TASK) throw new ValidationError('MUITOS_ARQUIVOS', `Limite de ${MAX_FILES_PER_TASK} anexos por tarefa`);
  fs.mkdirSync(DIR, { recursive: true });
  const name = `${crypto.randomBytes(12).toString('hex')}.bin`;
  fs.writeFileSync(path.join(DIR, name), encrypt(file.buffer, `tarefas:${name}`));
  const label = txt(file.originalname, 120) || (mime === 'application/pdf' ? 'documento.pdf' : 'imagem');
  db.prepare('INSERT INTO task_files (task_id, file, name, mime, size, user_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(t.id, name, label, mime, file.buffer.length, u.id, now());
  log(t.id, u.id, `Anexo: ${label}`);
  db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(now(), t.id);
  audit(companyId, { type: 'user', id: u.id }, 'tarefa.anexo', 'task', t.id, { name: label });
  return taskDetail(companyId, actor, t.id);
}
export function readTaskFile(companyId, actor, id, fileId) {
  const u = human(actor);
  const t = row(companyId, u, id);
  const f = db.prepare('SELECT * FROM task_files WHERE id = ? AND task_id = ?').get(Number(fileId), t.id);
  if (!f) throw new NotFoundError('NAO_ENCONTRADO', 'Anexo não encontrado');
  const full = path.join(DIR, path.basename(f.file));
  if (!fs.existsSync(full)) throw new NotFoundError('NAO_ENCONTRADO', 'Arquivo não encontrado');
  return { buffer: decrypt(fs.readFileSync(full), `tarefas:${f.file}`), name: f.name, mime: f.mime };
}

// ---------- checklist ----------
function editable(companyId, actor, id) {
  const u = human(actor);
  const t = row(companyId, u, id);
  if (!canEdit(u, t)) throw new PermissionError('Só quem criou, o responsável, o setor da tarefa ou o administrador podem alterar o checklist.');
  return { u, t };
}
export function addCheckItem(companyId, actor, id, text) {
  const { u, t } = editable(companyId, actor, id);
  const v = txt(text, 300);
  if (!v) throw new ValidationError('ITEM', 'Escreva o item do checklist');
  const n = db.prepare('SELECT COUNT(*) AS n, MAX(position) AS p FROM task_checklist WHERE task_id = ?').get(t.id);
  if (n.n >= MAX_CHECK_ITEMS) throw new ValidationError('MUITOS_ITENS', `Limite de ${MAX_CHECK_ITEMS} itens por checklist`);
  db.prepare('INSERT INTO task_checklist (task_id, text, position) VALUES (?, ?, ?)').run(t.id, v, (n.p ?? -1) + 1);
  db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(now(), t.id);
  return taskDetail(companyId, actor, t.id);
}
export function toggleCheckItem(companyId, actor, id, itemId, done) {
  const { u, t } = editable(companyId, actor, id);
  const it = db.prepare('SELECT * FROM task_checklist WHERE id = ? AND task_id = ?').get(Number(itemId), t.id);
  if (!it) throw new NotFoundError('NAO_ENCONTRADO', 'Item não encontrado');
  const on = done === true || done === 1 || done === '1' || done === 'true';
  db.prepare('UPDATE task_checklist SET done = ?, done_by = ?, done_at = ? WHERE id = ?').run(on ? 1 : 0, on ? u.id : null, on ? now() : null, it.id);
  log(t.id, u.id, `${on ? '☑' : '☐'} ${it.text}`);
  db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(now(), t.id);
  return taskDetail(companyId, actor, t.id);
}
export function removeCheckItem(companyId, actor, id, itemId) {
  const { u, t } = editable(companyId, actor, id);
  const it = db.prepare('SELECT * FROM task_checklist WHERE id = ? AND task_id = ?').get(Number(itemId), t.id);
  if (!it) throw new NotFoundError('NAO_ENCONTRADO', 'Item não encontrado');
  db.prepare('DELETE FROM task_checklist WHERE id = ?').run(it.id);
  log(t.id, u.id, `Item retirado do checklist: ${it.text}`);
  return taskDetail(companyId, actor, t.id);
}

/** Painel do gestor: visão da empresa toda. */
export function companySummary(companyId, from, to) {
  const day = today();
  const q = (sql, ...a) => db.prepare(sql).get(companyId, ...a).n;
  const open = "status IN ('aberta','andamento','aguardando')";
  return {
    abertas: q(`SELECT COUNT(*) AS n FROM tasks WHERE company_id = ? AND ${open}`),
    atrasadas: q(`SELECT COUNT(*) AS n FROM tasks WHERE company_id = ? AND ${open} AND due_date IS NOT NULL AND due_date < ?`, day),
    sem_responsavel: q(`SELECT COUNT(*) AS n FROM tasks WHERE company_id = ? AND ${open} AND assignee_id IS NULL`),
    concluidas_periodo: q('SELECT COUNT(*) AS n FROM tasks WHERE company_id = ? AND status = \'concluida\' AND done_at >= ? AND done_at < ?', from, to),
  };
}

export function addComment(companyId, actor, id, body) {
  const u = human(actor);
  const t = row(companyId, u, id);
  const text = txt(body, 3000);
  if (!text) throw new ValidationError('COMENTARIO', 'Escreva o comentário');
  log(t.id, u.id, text, 'comentario');
  db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(now(), t.id);
  const others = [...new Set([t.created_by, t.assignee_id].filter((x) => x && x !== u.id))];
  notify(others, { title: `💬 ${u.name} comentou numa tarefa`, body: `${t.title}: ${text.slice(0, 120)}` });
  return taskDetail(companyId, actor, t.id);
}

export function taskDetail(companyId, actor, id) {
  const u = human(actor);
  row(companyId, u, id);
  const t = db.prepare(`${SELECT} WHERE t.id = ?`).get(Number(id));
  const history = db.prepare('SELECT c.body, c.kind, c.at, u.name AS user_name FROM task_comments c LEFT JOIN users u ON u.id = c.user_id WHERE c.task_id = ? ORDER BY c.at, c.id').all(t.id);
  const files = db.prepare('SELECT f.id, f.name, f.mime, f.size, f.at, u.name AS user_name FROM task_files f LEFT JOIN users u ON u.id = f.user_id WHERE f.task_id = ? ORDER BY f.at, f.id').all(t.id);
  const checklist = db.prepare('SELECT c.id, c.text, c.done, c.done_at, u.name AS done_by_name FROM task_checklist c LEFT JOIN users u ON u.id = c.done_by WHERE c.task_id = ? ORDER BY c.position, c.id').all(t.id);
  return { ...decorate(t, u), recurrence_label: RECURRENCE[t.recurrence || ''], history, files, checklist };
}

/**
 * Lista. scope: minhas (responsável sou eu) | criadas (criei) | setor (meus setores) | todas (o que posso ver).
 * status: '' (todas) | abertas | atrasadas | uma situação.
 */
export function listTasks(companyId, actor, { scope = 'minhas', status = 'abertas', q = '', department_id = '', link_type = '', link_ref = '' } = {}) {
  const u = human(actor);
  const v = visibility(u);
  const where = ['t.company_id = ?', v.sql]; const args = [companyId, ...v.args];
  const day = today();
  if (scope === 'minhas') { where.push('t.assignee_id = ?'); args.push(u.id); }
  else if (scope === 'criadas') { where.push('t.created_by = ?'); args.push(u.id); }
  else if (scope === 'setor') {
    const deps = deptsOf(u.id);
    if (!deps.length) return [];
    where.push(`t.department_id IN (${deps.map(() => '?').join(',')})`); args.push(...deps);
  }
  if (status === 'abertas') where.push(`t.status IN ('aberta','andamento','aguardando')`);
  else if (status === 'atrasadas') { where.push(`t.status IN ('aberta','andamento','aguardando') AND t.due_date IS NOT NULL AND t.due_date < ?`); args.push(day); }
  else if (STATUS[status]) { where.push('t.status = ?'); args.push(status); }
  if (department_id) { where.push('t.department_id = ?'); args.push(Number(department_id)); }
  if (link_type && LINKS[link_type]) { where.push('t.link_type = ?'); args.push(link_type); if (link_ref) { where.push('t.link_ref = ?'); args.push(link_type === 'placa' ? String(link_ref).toUpperCase().replace(/[^A-Z0-9]/g, '') : String(link_ref)); } }
  const s = txt(q, 80);
  if (s) { where.push('(t.title LIKE ? OR t.description LIKE ? OR t.link_ref LIKE ?)'); args.push(`%${s}%`, `%${s}%`, `%${s}%`); }
  const rows = comTeto(`${SELECT} WHERE ${where.join(' AND ')}
    ORDER BY CASE WHEN t.status IN ('concluida','cancelada') THEN 1 ELSE 0 END,
      CASE t.priority WHEN 'urgente' THEN 0 WHEN 'alta' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
      COALESCE(t.due_date, '9999-12-31'), t.id DESC`, args, 500); // 221 (P-219a): total do filtro quando passa de 500
  return levarTeto(rows, rows.map((t) => decorate(t, u, day)));
}

/** Contadores para o botão do menu e o painel. */
export function summary(companyId, actor) {
  const u = human(actor);
  const v = visibility(u);
  const day = today();
  const open = `t.status IN ('aberta','andamento','aguardando')`;
  const one = (extra, a = []) => db.prepare(`SELECT COUNT(*) AS n FROM tasks t WHERE t.company_id = ? AND ${v.sql} AND ${open} AND ${extra}`).get(companyId, ...v.args, ...a).n;
  return {
    minhas: one('t.assignee_id = ?', [u.id]),
    minhas_atrasadas: one('t.assignee_id = ? AND t.due_date < ?', [u.id, day]),
    minhas_hoje: one('t.assignee_id = ? AND t.due_date = ?', [u.id, day]),
    sem_responsavel: one('t.assignee_id IS NULL'),
    atrasadas: one('t.due_date IS NOT NULL AND t.due_date < ?', [day]),
    abertas: one('1=1'),
  };
}

export function meta(companyId) {
  return {
    status: STATUS, priority: PRIORITY, links: LINKS, recurrence: RECURRENCE,
    departments: setoresDaEmpresa(companyId), // 154: vazio para empresa de licenciado
    users: db.prepare('SELECT id, name FROM users WHERE company_id = ? AND active = 1 ORDER BY name').all(companyId),
  };
}

export function tarefasRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Tarefas:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.get('/meta', auth, wrap((req) => ({ ...meta(cid(req)), my_departments: deptsOf(req.user.id), me: req.user.id })));
  r.get('/resumo', auth, wrap((req) => summary(cid(req), actor(req))));
  r.get('/', auth, wrap((req) => comLista(listTasks(cid(req), actor(req), Object.fromEntries(['scope', 'status', 'q', 'department_id', 'link_type', 'link_ref'].filter((k) => req.query[k] !== undefined).map((k) => [k, String(req.query[k])]))))));
  r.post('/', auth, wrap((req) => createTask(cid(req), actor(req), req.body || {})));
  r.get('/:id', auth, wrap((req) => taskDetail(cid(req), actor(req), req.params.id)));
  r.put('/:id', auth, wrap((req) => updateTask(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/:id/comentarios', auth, wrap((req) => addComment(cid(req), actor(req), req.params.id, req.body?.body)));
  r.post('/:id/checklist', auth, wrap((req) => addCheckItem(cid(req), actor(req), req.params.id, req.body?.text)));
  r.put('/:id/checklist/:itemId', auth, wrap((req) => toggleCheckItem(cid(req), actor(req), req.params.id, req.params.itemId, req.body?.done)));
  r.delete('/:id/checklist/:itemId', auth, wrap((req) => removeCheckItem(cid(req), actor(req), req.params.id, req.params.itemId)));
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE, files: 1 } });
  r.post('/:id/anexos', auth, upload.single('file'), wrap((req) => addFile(cid(req), actor(req), req.params.id, req.file)));
  r.get('/:id/anexos/:fileId', auth, (req, res) => {
    try {
      const f = readTaskFile(cid(req), actor(req), req.params.id, req.params.fileId);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `${req.query.view === '1' ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" });
      res.send(f.buffer);
    } catch (err) { res.status(err.status || 404).json({ error: err.message }); }
  });
  return r;
}
