// Tarefas e setores (Missão M04): criação, visibilidade por setor, quem pode alterar, prazo/atraso, histórico, isolamento.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-tarefas-'));
let db, t;
const U = (id, role = 'agent', company_id = 1) => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions: '[]' } });
const admin = U(1, 'admin'); const ana = U(2); const beto = U(3); const caio = U(4); const outra = U(5, 'admin', 2);
const notes = [];

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  t = await import('../src/tarefas.js');
  t.setNotifier((ids, p) => notes.push({ ids, ...p }));
  db.prepare("INSERT OR IGNORE INTO companies (id, name) VALUES (2, 'Outra')").run();
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, c);
  // Ana e Caio no Financeiro (setor 3); Beto em nenhum setor
  db.prepare('INSERT INTO user_departments (user_id, department_id) VALUES (2, 3), (4, 3)').run();
});

test('cria, valida e avisa o responsável; Lion não mexe', () => {
  assert.throws(() => t.createTask(1, beto, { title: 'x' }), { code: 'TITULO' });
  assert.throws(() => t.createTask(1, beto, { title: 'Ligar', assignee_id: 5 }), { code: 'RESPONSAVEL' }, 'usuário de outra empresa');
  assert.throws(() => t.createTask(1, beto, { title: 'Ligar', link_type: 'placa' }), { code: 'VINCULO' });
  assert.throws(() => t.createTask(1, { type: 'lion' }, { title: 'Ligar' }), { code: 'SEM_PERMISSAO' });
  const k = t.createTask(1, beto, { title: 'Cobrar boleto atrasado', assignee_id: 2, department_id: 3, priority: 'alta', due_date: '2020-01-01', link_type: 'placa', link_ref: 'abc-1d23' });
  assert.equal(k.link_ref, 'ABC1D23');
  assert.equal(k.late, true);
  assert.equal(k.status, 'aberta');
  assert.equal(notes.at(-1).ids[0], 2);
  assert.match(notes.at(-1).title, /Nova tarefa/);
});

test('visibilidade: setor, criador, responsável e admin; outra empresa não vê', () => {
  const fin = t.createTask(1, admin, { title: 'Conciliação do mês', department_id: 3 });
  const livre = t.createTask(1, admin, { title: 'Arrumar a recepção' });
  const ids = (a, o) => t.listTasks(1, a, { scope: 'todas', status: '', ...o }).map((x) => x.id);
  assert.ok(ids(caio).includes(fin.id), 'Caio é do Financeiro');
  assert.ok(!ids(beto).includes(fin.id), 'Beto não é do setor');
  assert.ok(ids(beto).includes(livre.id), 'sem setor: todos veem');
  assert.throws(() => t.taskDetail(1, beto, fin.id), { code: 'NAO_ENCONTRADO' });
  assert.deepEqual(t.listTasks(2, outra, { scope: 'todas', status: '' }), []);
  assert.throws(() => t.taskDetail(2, outra, fin.id), { code: 'NAO_ENCONTRADO' });
  assert.ok(t.listTasks(1, caio, { scope: 'setor' }).some((x) => x.id === fin.id));
  assert.deepEqual(t.listTasks(1, beto, { scope: 'setor' }), []);
});

test('alterar: só criador, responsável, setor ou admin; histórico e aviso ao concluir', () => {
  const k = t.createTask(1, beto, { title: 'Levar carro na oficina', assignee_id: 3 });
  const livre = t.createTask(1, admin, { title: 'Comprar café' });
  assert.throws(() => t.updateTask(1, ana, livre.id, { status: 'concluida' }), { code: 'SEM_PERMISSAO' });
  t.updateTask(1, beto, k.id, { assignee_id: 2, due_date: '2099-12-31' });
  assert.ok(notes.some((n) => n.ids[0] === 2 && /passada/.test(n.title)));
  t.addComment(1, ana, k.id, 'Oficina confirmou para amanhã');
  const done = t.updateTask(1, ana, k.id, { status: 'concluida' });
  assert.equal(done.status, 'concluida');
  assert.ok(done.done_at);
  assert.ok(notes.some((n) => n.ids[0] === 3 && /concluída/.test(n.title)), 'quem criou é avisado');
  const h = done.history.map((x) => x.body).join(' | ');
  assert.match(h, /Responsável: U2/);
  assert.match(h, /Prazo: 31\/12\/2099/);
  assert.match(h, /Oficina confirmou/);
  assert.match(h, /Situação: Concluída/);
  assert.equal(done.comments, 1);
  const reopened = t.updateTask(1, ana, k.id, { status: 'andamento' });
  assert.equal(reopened.done_at, null);
  assert.throws(() => t.updateTask(1, ana, k.id, { status: 'xx' }), { code: 'SITUACAO' });
});

test('resumo e filtros (atrasadas, vínculo por placa, busca)', () => {
  const s = t.summary(1, ana);
  assert.ok(s.minhas >= 1);
  assert.ok(s.minhas_atrasadas >= 1, 'a tarefa vencida em 2020 está com a Ana');
  assert.ok(t.listTasks(1, ana, { scope: 'todas', status: 'atrasadas' }).every((x) => x.late));
  assert.equal(t.listTasks(1, admin, { scope: 'todas', status: '', link_type: 'placa', link_ref: 'abc1d23' }).length, 1);
  assert.equal(t.listTasks(1, admin, { scope: 'todas', status: '', q: 'café' }).length, 1);
  const first = t.listTasks(1, admin, { scope: 'todas', status: 'abertas' })[0];
  assert.equal(first.priority, 'alta', 'prioridade mais alta primeiro');
});

test('recorrente: ao concluir nasce a próxima (uma vez só), pulando prazos já vencidos', () => {
  assert.equal(t.nextDue('2026-01-31', 'mensal'), '2026-02-28');
  assert.equal(t.nextDue('2026-12-31', 'mensal'), '2027-01-31');
  assert.equal(t.nextDue('2024-02-29', 'anual'), '2025-02-28');
  assert.equal(t.nextDue('2026-12-30', 'semanal'), '2027-01-06');
  assert.throws(() => t.createTask(1, admin, { title: 'Conferir caixa', recurrence: 'diaria' }), { code: 'RECORRENCIA' }, 'sem prazo');
  assert.throws(() => t.createTask(1, admin, { title: 'Conferir caixa', recurrence: 'xx', due_date: '2030-01-01' }), { code: 'RECORRENCIA' });
  const futuro = t.createTask(1, admin, { title: 'Conferir caixa', recurrence: 'semanal', due_date: '2099-01-05', assignee_id: 2 });
  t.updateTask(1, admin, futuro.id, { status: 'concluida' });
  const next = db.prepare('SELECT * FROM tasks WHERE parent_id = ?').get(futuro.id);
  assert.equal(next.due_date, '2099-01-12');
  assert.equal(next.assignee_id, 2);
  assert.equal(next.status, 'aberta');
  t.updateTask(1, admin, futuro.id, { status: 'andamento' });
  t.updateTask(1, admin, futuro.id, { status: 'concluida' });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE parent_id = ?').get(futuro.id).n, 1, 'não duplica');
  const velha = t.createTask(1, admin, { title: 'Ronda diária', recurrence: 'diaria', due_date: '2020-01-01' });
  t.updateTask(1, admin, velha.id, { status: 'concluida' });
  assert.ok(db.prepare('SELECT due_date FROM tasks WHERE parent_id = ?').get(velha.id).due_date >= t.today(), 'pula para o futuro');
});

test('anexos: só PDF/imagem, cifrados no disco, quem não vê a tarefa não baixa', () => {
  const k = t.createTask(1, admin, { title: 'Guardar orçamento', department_id: 3 });
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('conteudo-secreto '.repeat(30))]);
  assert.throws(() => t.addFile(1, ana, k.id, { buffer: Buffer.from('MZ executavel'), originalname: 'x.exe' }), { code: 'ARQUIVO_INVALIDO' });
  const d = t.addFile(1, ana, k.id, { buffer: pdf, originalname: 'orcamento.pdf' });
  assert.equal(d.files.length, 1);
  assert.equal(d.files[0].name, 'orcamento.pdf');
  const stored = db.prepare('SELECT file FROM task_files WHERE task_id = ?').get(k.id).file;
  const raw = fs.readFileSync(path.join(process.env.DATA_DIR, 'tarefas', stored));
  assert.ok(!raw.includes(Buffer.from('conteudo-secreto')), 'cifrado no disco');
  assert.deepEqual(t.readTaskFile(1, caio, k.id, d.files[0].id).buffer, pdf);
  assert.throws(() => t.readTaskFile(1, beto, k.id, d.files[0].id), { code: 'NAO_ENCONTRADO' }, 'Beto não é do setor');
  assert.throws(() => t.readTaskFile(2, outra, k.id, d.files[0].id), { code: 'NAO_ENCONTRADO' });
  const s = t.companySummary(1, 0, Math.floor(Date.now() / 1000) + 10);
  assert.ok(s.abertas >= 1 && s.concluidas_periodo >= 1);
});

test('checklist: itens, marcação com nome, só quem edita, copiado (desmarcado) para a próxima recorrente', () => {
  const k = t.createTask(1, admin, { title: 'Preparar carro para entrega', assignee_id: 2, recurrence: 'semanal', due_date: '2099-02-01' });
  assert.throws(() => t.addCheckItem(1, beto, k.id, 'Lavar'), { code: 'SEM_PERMISSAO' });
  assert.throws(() => t.addCheckItem(1, ana, k.id, ' '), { code: 'ITEM' });
  t.addCheckItem(1, ana, k.id, 'Lavar');
  let d = t.addCheckItem(1, ana, k.id, 'Calibrar pneus');
  assert.deepEqual(d.checklist.map((c) => c.text), ['Lavar', 'Calibrar pneus']);
  d = t.toggleCheckItem(1, ana, k.id, d.checklist[0].id, true);
  assert.equal(d.checklist[0].done, 1);
  assert.equal(d.checklist[0].done_by_name, 'U2');
  assert.match(d.history.at(-1).body, /☑ Lavar/);
  assert.equal(t.listTasks(1, ana, { scope: 'todas', status: '', q: 'Preparar carro' })[0].check_done, 1);
  d = t.removeCheckItem(1, ana, k.id, d.checklist[1].id);
  assert.equal(d.checklist.length, 1);
  t.updateTask(1, ana, k.id, { status: 'concluida' });
  const next = db.prepare('SELECT id FROM tasks WHERE parent_id = ?').get(k.id);
  const items = db.prepare('SELECT text, done FROM task_checklist WHERE task_id = ?').all(next.id);
  assert.deepEqual(items, [{ text: 'Lavar', done: 0 }]);
});
