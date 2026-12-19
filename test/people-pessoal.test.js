// SAL PEOPLE — departamento pessoal (migração 089, src/rh-pessoal.js): checklists de admissão e desligamento (modelo da
// empresa, itens conferidos pelo sistema), revogação do acesso só pelo administrador, itens entregues (EPI, uniforme,
// chaves) com devolução, solicitações do colaborador (atestado → afastamento, ajuste de ponto → marcações, declaração),
// segregação (ninguém decide a própria solicitação), cargos e salários (faixa só para quem gerencia), exportação CSV dos
// eventos do mês para a contabilidade, permissões (403/404), isolamento entre empresas, restrito às suas unidades e o
// Lion bloqueado. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-people-'));
let db, rh, dp, emp, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const leitor = U(2, 'agent', 1, '["rh.ver"]');
const gestorRh = U(3, 'agent', 1, '["rh.ver","rh.gerenciar"]');
const colab = U(4, 'agent', 1, '[]');
const gestor2 = U(5, 'agent', 1, '["rh.ver","rh.gerenciar"]');
const outra = U(6, 'admin', 2);
const restrito = U(8, 'agent', 1, '["rh.ver","rh.gerenciar"]');
const lion = { type: 'lion' };
const cpf = (nine) => {
  const d = String(nine).padStart(9, '0').split('').map(Number);
  for (const len of [9, 10]) { let s = 0; for (let i = 0; i < len; i++) s += d[i] * (len + 1 - i); const r = (s * 10) % 11; d.push(r === 10 ? 0 : r); }
  return d.join('');
};
const PDF = { buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF'), originalname: 'atestado.pdf' };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  rh = await import('../src/rh.js');
  dp = await import('../src/rh-pessoal.js');
  emp = await import('../src/empresas.js');
  const { runMigrations } = await import('../src/core/migrate.js');
  runMigrations();
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 1], [6, 2], [8, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `p${id}`, cid);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: leitor.user, 3: gestorRh.user, 4: colab.user, 5: gestor2.user, 6: outra.user, 8: restrito.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/rh', rh.rhRouter({ auth }));
  app.use('/api/rh', dp.rhPessoalRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), 'content-type': 'application/json', ...(opts.headers || {}) } });

let UA, UB, A, B, G;
test('checklists: modelo sugerido editável, início, marcação e itens conferidos pelo sistema', () => {
  UA = emp.createUnit(1, admin, { name: 'Centro', code: 'PP-A', user_ids: [8] });
  UB = emp.createUnit(1, admin, { name: 'Várzea Grande', code: 'PP-B' });
  A = rh.createEmployee(1, gestorRh, { name: 'Ana Admissão', cpf: cpf(410000001), admission_date: '2025-03-03', unit_id: UA.id, user_id: 4, daily_hours: '08:00', work_days: '12345', registration: 'M01' });
  B = rh.createEmployee(1, gestorRh, { name: 'Beto Saída', cpf: cpf(410000002), admission_date: '2024-01-02', unit_id: UB.id });
  G = rh.createEmployee(1, gestorRh, { name: 'Gil Gestor', cpf: cpf(410000003), admission_date: '2024-01-02', unit_id: UB.id, user_id: 5 });
  const tpl = dp.checklistTemplates(1, leitor);
  assert.equal(tpl.admissao.custom, false);
  assert.ok(tpl.desligamento.items.some((x) => x.item_key === 'acesso'));
  assert.throws(() => dp.saveChecklistTemplate(1, leitor, 'admissao', { items: ['x'] }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => dp.saveChecklistTemplate(1, lion, 'admissao', { items: ['x'] }), { code: 'SEM_PERMISSAO' });
  const saved = dp.saveChecklistTemplate(1, gestorRh, 'admissao', { items: 'Contrato assinado\nASO admissional\n\nUniforme entregue' });
  assert.equal(saved.custom, true); assert.equal(saved.items.length, 3);
  assert.equal(dp.checklistTemplates(2, outra).admissao.custom, false, 'o modelo é da empresa');
  const c = dp.startChecklist(1, gestorRh, A.id, 'admissao');
  assert.equal(c.admissao.items.length, 3); assert.equal(c.admissao.pending, 3);
  assert.throws(() => dp.startChecklist(1, gestorRh, A.id, 'admissao'), { code: 'JA_INICIADO' });
  const it = c.admissao.items[0];
  assert.throws(() => dp.markChecklistItem(1, leitor, it.id, { done: true }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => dp.markChecklistItem(1, gestorRh, it.id, { status: 'nao_se_aplica' }), { code: 'SEM_MOTIVO' });
  let r = dp.markChecklistItem(1, gestorRh, it.id, { done: true });
  assert.equal(r.admissao.items[0].status, 'feito'); assert.equal(r.admissao.items[0].done_by, 3);
  for (const x of r.admissao.items.slice(1)) r = dp.markChecklistItem(1, gestorRh, x.id, { status: 'nao_se_aplica', note: 'teste' });
  assert.equal(r.admissao.complete, true);
  assert.throws(() => dp.startChecklist(2, outra, A.id, 'admissao'), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => dp.markChecklistItem(2, outra, it.id, { done: true }), { code: 'NAO_ENCONTRADO' });
});

test('itens entregues e devolução; desligamento só fecha "devolução" sem itens pendentes', () => {
  assert.throws(() => dp.issueItem(1, leitor, B.id, { kind: 'epi', description: 'Botina', issued_on: '2025-01-10' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => dp.issueItem(1, gestorRh, B.id, { kind: 'xx', description: 'Botina', issued_on: '2025-01-10' }), { code: 'TIPO' });
  let l = dp.issueItem(1, gestorRh, B.id, { kind: 'epi', description: 'Botina de segurança', ca_number: 'CA 12.345', size: '42', quantity: '1', issued_on: '2025-01-10' }, PDF);
  assert.equal(l.list[0].ca_number, '12345'); assert.equal(l.list[0].has_file, true); assert.equal(l.pending_returns, 1);
  l = dp.issueItem(1, gestorRh, B.id, { kind: 'chave', description: 'Chave da loja VG', issued_on: '2025-01-10' });
  l = dp.issueItem(1, gestorRh, B.id, { kind: 'uniforme', description: 'Camiseta', quantity: 2, issued_on: '2025-01-10', must_return: '0' });
  assert.equal(l.pending_returns, 2, 'o que não precisa devolver não conta');
  const f = dp.readIssuedFile(1, gestorRh, l.list.find((x) => x.has_file).id);
  assert.ok(f.buffer.toString().startsWith('%PDF'));
  rh.terminate(1, gestorRh, B.id, { date: '2026-11-30', reason: 'Pedido de demissão' });
  const c = dp.startChecklist(1, gestorRh, B.id, 'desligamento');
  const dev = c.desligamento.items.find((x) => x.item_key === 'devolucao');
  assert.throws(() => dp.markChecklistItem(1, gestorRh, dev.id, { done: true }), { code: 'ITENS_PENDENTES' });
  const chave = l.list.find((x) => x.kind === 'chave'); const bot = l.list.find((x) => x.kind === 'epi');
  assert.throws(() => dp.returnItem(1, gestorRh, chave.id, { returned_on: '2024-12-01' }), { code: 'DATA_INVALIDA' });
  dp.returnItem(1, gestorRh, chave.id, { returned_on: '2026-11-30', return_note: 'ok' });
  assert.throws(() => dp.returnItem(1, gestorRh, chave.id, { returned_on: '2026-11-30' }), { code: 'SITUACAO_INVALIDA' });
  assert.throws(() => dp.cancelIssued(1, gestorRh, bot.id, {}), { code: 'SEM_MOTIVO' });
  l = dp.cancelIssued(1, gestorRh, bot.id, { reason: 'lançado em duplicidade' });
  assert.equal(l.pending_returns, 0);
  assert.equal(l.list.find((x) => x.id === bot.id).status, 'cancelado', 'cancelado continua no histórico');
  const r = dp.markChecklistItem(1, gestorRh, dev.id, { done: true });
  assert.equal(r.desligamento.items.find((x) => x.item_key === 'devolucao').status, 'feito');
  assert.throws(() => dp.listIssued(2, outra, B.id), { code: 'NAO_ENCONTRADO' });
});

test('revogar acesso ao ZapDesk: só o administrador; desativa o usuário, encerra sessões e fecha o item', () => {
  // Ana (usuário 4) com checklist de desligamento
  db.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').run('tok-ana', 4, Date.now());
  assert.throws(() => dp.revokeAccess(1, gestorRh, A.id, {}), { code: 'SEM_PERMISSAO' });
  assert.throws(() => dp.revokeAccess(1, lion, A.id, {}), { code: 'SEM_PERMISSAO' });
  assert.throws(() => dp.revokeAccess(1, admin, A.id, {}), { code: 'COLABORADOR_ATIVO' });
  assert.throws(() => dp.revokeAccess(1, admin, B.id, {}), { code: 'SEM_USUARIO' });
  assert.throws(() => dp.revokeAccess(2, outra, A.id, { confirm: true }), { code: 'NAO_ENCONTRADO' });
  const c = dp.startChecklist(1, gestorRh, A.id, 'desligamento');
  const ac = c.desligamento.items.find((x) => x.item_key === 'acesso');
  assert.throws(() => dp.markChecklistItem(1, gestorRh, ac.id, { done: true }), { code: 'ACESSO_ATIVO' });
  const r = dp.revokeAccess(1, admin, A.id, {});
  assert.equal(r.user_active, false);
  assert.equal(r.desligamento.items.find((x) => x.item_key === 'acesso').status, 'feito');
  assert.equal(db.prepare('SELECT COUNT(*) FROM sessions WHERE user_id = 4').pluck().get(), 0);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'rh.acesso_revogado' AND entity_id = '4'").get());
  db.prepare('UPDATE users SET active = 1 WHERE id = 4').run(); // volta para os próximos testes
  assert.equal(dp.openChecklists(1, gestorRh).filter((x) => x.kind === 'desligamento').length, 2);
});

test('solicitações do colaborador: autoatendimento, aprovação pelo RH (atestado → afastamento; ajuste → ponto), segregação', async () => {
  // sem vínculo
  assert.equal(dp.myArea(1, leitor).linked, false);
  assert.throws(() => dp.createMyRequest(1, leitor, { kind: 'outro', body: 'x' }), { code: 'SEM_VINCULO' });
  assert.throws(() => dp.myArea(1, lion), { code: 'SEM_PERMISSAO' });
  // colaborador sem nenhuma permissão de RH, ligado à Ana
  assert.equal(dp.myArea(1, colab).linked, true);
  assert.throws(() => dp.createMyRequest(1, colab, { kind: 'atestado', start_date: '2026-12-01', days: 2 }), { code: 'SEM_ANEXO' });
  const at = dp.createMyRequest(1, colab, { kind: 'atestado', start_date: '2026-12-01', days: 2, body: 'gripe' }, PDF);
  assert.equal(at.status, 'pendente'); assert.equal(at.days, 2);
  assert.throws(() => dp.createMyRequest(1, colab, { kind: 'ajuste_ponto', date: '2026-12-02', marks: '08:00 12:00' }), { code: 'SEM_MOTIVO' });
  assert.throws(() => dp.createMyRequest(1, colab, { kind: 'ajuste_ponto', date: '2026-12-02', marks: '25:00', body: 'x' }), { code: 'MARCACAO_INVALIDA' });
  const aj = dp.createMyRequest(1, colab, { kind: 'ajuste_ponto', date: '2026-12-03', marks: '13:00 08:00 17:00 12:00', body: 'esqueci de marcar a saída' });
  assert.deepEqual(aj.marks, ['08:00', '12:00', '13:00', '17:00']);
  const de = dp.createMyRequest(1, colab, { kind: 'declaracao', body: 'Declaração de vínculo para o banco' });
  const ou = dp.createMyRequest(1, colab, { kind: 'outro', body: 'Trocar o tamanho do uniforme' });
  // o colaborador não vê a lista do RH nem decide
  assert.throws(() => dp.listRequests(1, colab), { code: 'SEM_PERMISSAO' });
  assert.throws(() => dp.approveRequest(1, colab, at.id), { code: 'SEM_PERMISSAO' });
  assert.throws(() => dp.approveRequest(1, leitor, at.id), { code: 'SEM_PERMISSAO' });
  assert.throws(() => dp.approveRequest(1, lion, at.id), { code: 'SEM_PERMISSAO' });
  // a gestora do RH aprova o atestado: vira afastamento com o mesmo anexo
  const ok = dp.approveRequest(1, gestorRh, at.id, { reply: 'lançado' });
  assert.equal(ok.status, 'aprovada'); assert.ok(ok.leave_id);
  const leave = db.prepare('SELECT * FROM hr_leaves WHERE id = ?').get(ok.leave_id);
  assert.equal(leave.kind, 'atestado'); assert.equal(leave.days, 2); assert.equal(leave.status, 'registrado');
  assert.ok(rh.readLeaveFile(1, gestorRh, ok.leave_id).buffer.toString().startsWith('%PDF'));
  assert.throws(() => dp.approveRequest(1, gestorRh, at.id), { code: 'SITUACAO_INVALIDA' });
  // ajuste de ponto troca as marcações do dia e guarda as anteriores
  db.prepare("INSERT INTO hr_time_marks (company_id, employee_id, date, marks, worked_minutes, incomplete, created_at, updated_at) VALUES (1, ?, '2026-12-03', '[\"08:00\",\"12:00\",\"13:00\"]', 240, 1, 0, 0)").run(A.id);
  const aj2 = dp.approveRequest(1, gestorRh, aj.id);
  assert.deepEqual(aj2.previous_marks, ['08:00', '12:00', '13:00']);
  const mk = db.prepare("SELECT * FROM hr_time_marks WHERE employee_id = ? AND date = '2026-12-03'").get(A.id);
  assert.equal(mk.worked_minutes, 480); assert.equal(mk.incomplete, 0);
  // declaração atendida com arquivo de resposta (o colaborador baixa); recusa exige motivo
  const de2 = dp.approveRequest(1, gestorRh, de.id, { reply: 'segue a declaração' }, { buffer: PDF.buffer, originalname: 'declaracao.pdf' });
  assert.equal(de2.has_reply_file, true);
  assert.ok(dp.readRequestFile(1, colab, de.id, 'reply').buffer.length > 0);
  assert.throws(() => dp.readRequestFile(1, leitor, de.id, 'reply'), { code: 'SEM_PERMISSAO' });
  assert.throws(() => dp.rejectRequest(1, gestorRh, ou.id, {}), { code: 'SEM_MOTIVO' });
  // cancelar a própria pendente
  const ou2 = dp.cancelMyRequest(1, colab, ou.id);
  assert.equal(ou2.status, 'cancelada');
  assert.throws(() => dp.cancelMyRequest(1, colab, ou.id), { code: 'SITUACAO_INVALIDA' });
  // segregação: o gestor do RH com colaborador ligado não decide a própria solicitação
  const mine = dp.createMyRequest(1, gestor2, { kind: 'declaracao', body: 'Declaração de férias' });
  assert.throws(() => dp.approveRequest(1, gestor2, mine.id), { code: 'SEM_PERMISSAO' });
  assert.equal(dp.approveRequest(1, gestorRh, mine.id).status, 'aprovada');
  // isolamento e escopo
  assert.throws(() => dp.approveRequest(2, outra, mine.id), { code: 'NAO_ENCONTRADO' });
  assert.equal(dp.listRequests(2, outra, { status: '' }).length, 0);
  emp.setUserRestricted(1, admin, 8, true);
  const vis = dp.listRequests(1, restrito, { status: '' });
  assert.ok(vis.length > 0 && vis.every((x) => x.employee_id === A.id), 'restrito só vê as da unidade dele (Ana)');
  assert.throws(() => dp.approveRequest(1, restrito, mine.id), { code: 'NAO_ENCONTRADO' });
  // rotas HTTP
  assert.equal((await call(4, '/api/rh/eu')).status, 200);
  assert.equal((await call(4, '/api/rh/solicitacoes')).status, 403);
  assert.equal((await call(6, `/api/rh/solicitacoes/${at.id}/aprovar`, { method: 'POST', body: '{}' })).status, 404);
  const me = await (await call(4, '/api/rh/eu')).json();
  assert.ok(me.requests.length >= 4);
});

test('cargos e salários: faixa só para quem gerencia; colaborador ligado ao cargo; fora da faixa', () => {
  assert.throws(() => dp.createPosition(1, leitor, { title: 'Motorista' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => dp.createPosition(1, gestorRh, { title: 'Motorista', cbo: '123' }), { code: 'CBO_INVALIDO' });
  assert.throws(() => dp.createPosition(1, gestorRh, { title: 'Motorista', salary_min: '3000', salary_max: '2000' }), { code: 'FAIXA_INVALIDA' });
  const p = dp.createPosition(1, gestorRh, { title: 'Motorista', cbo: '782510', salary_min: '2.000,00', salary_max: '3000' });
  assert.equal(p.cbo, '7825-10'); assert.equal(p.salary_min_cents, 200000);
  assert.throws(() => dp.createPosition(1, gestorRh, { title: 'Motorista' }), { code: 'CARGO_REPETIDO' });
  rh.updateEmployee(1, gestorRh, A.id, { position_id: p.id, salary: '1800' });
  assert.equal(rh.employeeDetail(1, gestorRh, A.id).role_title, 'Motorista');
  const full = dp.listPositions(1, gestorRh).list.find((x) => x.id === p.id);
  assert.equal(full.employees, 1); assert.equal(full.outside_range.length, 1); assert.equal(full.outside_range[0].below, true);
  const lim = dp.listPositions(1, leitor).list.find((x) => x.id === p.id);
  assert.equal(lim.salary_min_cents, undefined); assert.equal(lim.outside_range, undefined);
  assert.equal(dp.listPositions(2, outra).list.length, 0);
  assert.throws(() => dp.updatePosition(2, outra, p.id, { title: 'X' }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => rh.updateEmployee(2, outra, A.id, { position_id: p.id }), { code: 'NAO_ENCONTRADO' });
});

test('exportação para a contabilidade: CSV com eventos do mês, sem fórmula, registrada e só para quem gerencia', async () => {
  rh.addLeave(1, gestorRh, A.id, { kind: 'falta', start_date: '2026-12-08' });
  const ev = dp.accountingEvents(1, gestorRh, { mes: '2026-12' });
  const ana = ev.rows.find((x) => x.nome === 'Ana Admissão');
  assert.equal(ana.atestado, 2); assert.equal(ana.faltas, 1); assert.equal(ana.matricula, 'M01');
  assert.equal(ana.cargo, 'Motorista'); assert.equal(ana.cbo, '7825-10');
  assert.ok(!ev.rows.some((x) => x.nome === 'Beto Saída'), 'desligado antes do mês fica fora');
  assert.match(ev.note, /NÃO é a folha/);
  assert.throws(() => dp.accountingEvents(1, leitor, { mes: '2026-12' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => dp.accountingCsv(1, lion, { mes: '2026-12' }), { code: 'SEM_PERMISSAO' });
  assert.equal(dp.csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(dp.csvCell('-1:30'), '-1:30');
  assert.equal(dp.csvCell('a;b'), '"a;b"');
  const res = await call(3, '/api/rh/contabilidade/eventos.csv?mes=2026-12');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/csv/);
  const raw = Buffer.from(await res.arrayBuffer());
  assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'BOM para o Excel abrir em UTF-8');
  const body = raw.toString('utf8');
  assert.match(body, /^\uFEFFCNPJ empregador;/);
  assert.match(body, /Ana Admissão/);
  assert.equal(dp.listExports(1, gestorRh)[0].ref_month, '2026-12');
  assert.equal((await call(2, '/api/rh/contabilidade/eventos.csv?mes=2026-12')).status, 403);
  // restrito: só a sua unidade; outra empresa: nada da A
  assert.ok(dp.accountingEvents(1, restrito, { mes: '2026-12' }).rows.every((x) => x.nome === 'Ana Admissão'));
  assert.equal(dp.accountingEvents(2, outra, { mes: '2026-12' }).rows.length, 0);
});

test('resumo do departamento pessoal e permissões HUMAN_ONLY', async () => {
  const s = dp.pessoalSummary(1, gestorRh);
  assert.ok(s.checklists_abertos >= 1);
  assert.equal(dp.pessoalSummary(1, leitor).solicitacoes_pendentes, 0, 'quem só vê não recebe contagem de solicitações');
  assert.throws(() => dp.pessoalSummary(1, colab), { code: 'SEM_PERMISSAO' });
  const { HUMAN_ONLY } = await import('../src/core/permissions.js');
  for (const p of ['rh.ver', 'rh.gerenciar']) assert.ok(HUMAN_ONLY.has(p), p);
  assert.equal((await call(2, '/api/rh/pessoal/resumo')).status, 200);
  assert.equal((await call(4, '/api/rh/pessoal/resumo')).status, 403);
});
