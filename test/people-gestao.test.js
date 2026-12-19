// SAL PEOPLE — rodada 2 (migração 104, src/rh-gestao.js e src/rh-fechamento.js): avaliação de desempenho (formulário
// por cargo, autoavaliação, gestor, feedback, ciência e plano de desenvolvimento; não mexe em salário), escalas de
// trabalho (turnos, folgas, revezamento, conflitos com afastamentos e alertas só com parâmetro), férias coletivas
// (CLT arts. 139 e 140: mínimo de 10 dias, proporcionais e período aquisitivo novo, confirmação só por quem aprova
// férias, cancelamento que desfaz), fechamento mensal com trava (ponto, afastamentos e solicitações; reabertura
// justificada e auditada), ASO com tipo e periodicidade do cargo (alertas), permissões (403/404), isolamento entre
// empresas, restrito às suas unidades e o Lion bloqueado. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-people2-'));
let db, rh, dp, g, emp, perms, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const leitor = U(2, 'agent', 1, '["rh.ver"]');
const gestorRh = U(3, 'agent', 1, '["rh.ver","rh.gerenciar"]');
const colab = U(4, 'agent', 1, '[]');
const chefe = U(5, 'agent', 1, '[]');                       // avaliador, sem permissão de RH
const outra = U(6, 'admin', 2);
const escalista = U(7, 'agent', 1, '["rh.escalas"]');
const restrito = U(8, 'agent', 1, '["rh.ver","rh.gerenciar","rh.escalas"]');
const estranho = U(9, 'agent', 1, '[]');
const lion = { type: 'lion' };
const cpf = (nine) => {
  const d = String(nine).padStart(9, '0').split('').map(Number);
  for (const len of [9, 10]) { let s = 0; for (let i = 0; i < len; i++) s += d[i] * (len + 1 - i); const r = (s * 10) % 11; d.push(r === 10 ? 0 : r); }
  return d.join('');
};
const PDF = { buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF'), originalname: 'aso.pdf' };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  rh = await import('../src/rh.js');
  dp = await import('../src/rh-pessoal.js');
  g = await import('../src/rh-gestao.js');
  emp = await import('../src/empresas.js');
  perms = await import('../src/core/permissions.js');
  const { runMigrations } = await import('../src/core/migrate.js');
  runMigrations();
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 1], [6, 2], [7, 1], [8, 1], [9, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `g${id}`, cid);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: leitor.user, 3: gestorRh.user, 4: colab.user, 5: chefe.user, 6: outra.user, 7: escalista.user, 8: restrito.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/rh', rh.rhRouter({ auth }));
  app.use('/api/rh', dp.rhPessoalRouter({ auth }));
  app.use('/api/rh', g.rhGestaoRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), 'content-type': 'application/json', ...(opts.headers || {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });

let UA, UB, ENT, P1, A, G, N, S, X;
test('cadastro base: unidades, empresa empregadora, cargo com periodicidade do ASO e colaboradores', () => {
  UA = emp.createUnit(1, admin, { name: 'Centro', code: 'G2-A', user_ids: [8] });
  UB = emp.createUnit(1, admin, { name: 'Várzea Grande', code: 'G2-B' });
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (8, 1, 1, 0)').run();
  ENT = emp.createEntity(1, admin, { razao: 'SAL Filial Gestão Ltda', fantasia: 'SAL Filial G', cnpj: '11222333000181' });
  assert.throws(() => dp.createPosition(1, gestorRh, { title: 'Atendente', aso_months: 0 }), { code: 'ASO_PERIODO' });
  P1 = dp.createPosition(1, gestorRh, { title: 'Atendente de locação', aso_months: 12 });
  assert.equal(P1.aso_months, 12);
  const day = rh.today();
  A = rh.createEmployee(1, gestorRh, { name: 'Ana Antiga', cpf: cpf(510000001), admission_date: rh.addYears(day, -3), unit_id: UA.id, user_id: 4, position_id: P1.id, salary: '2500,00', daily_hours: '08:00', work_days: '123456', registration: 'G01' });
  G = rh.createEmployee(1, gestorRh, { name: 'Gil Chefe', cpf: cpf(510000002), admission_date: rh.addYears(day, -5), unit_id: UB.id, user_id: 5 });
  N = rh.createEmployee(1, gestorRh, { name: 'Nina Nova', cpf: cpf(510000003), admission_date: rh.addMonths(day, -5), unit_id: UA.id, entity_id: ENT.id });
  S = rh.createEmployee(1, gestorRh, { name: 'Sol Estagiária', cpf: cpf(510000004), admission_date: rh.addMonths(day, -8), unit_id: UA.id, bond: 'estagio' });
  X = rh.createEmployee(2, outra, { name: 'Xis Outra Empresa', cpf: cpf(510000005), admission_date: '2024-01-02' });
});

test('avaliação: formulário configurável, ciclo, autoavaliação, gestor, feedback, ciência, plano; salário intocado', async () => {
  assert.throws(() => g.saveForm(1, leitor, null, { title: 'Padrão', criteria: 'Qualidade' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.saveForm(1, lion, null, { title: 'Padrão', criteria: 'Qualidade' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.createCycle(1, gestorRh, { name: 'C', period_start: '2026-07-01', period_end: '2026-12-31', employee_ids: [A.id] }), { code: 'SEM_FORMULARIO' });
  assert.throws(() => g.saveForm(1, gestorRh, null, { title: 'Padrão', criteria: '' }), { code: 'SEM_CRITERIOS' });
  const f = g.saveForm(1, gestorRh, null, { title: 'Padrão', criteria: 'Qualidade|sem retrabalho\nAtendimento\nProcessos', scale_max: 5 });
  assert.equal(f.criteria.length, 3); assert.equal(f.criteria[0].description, 'sem retrabalho');
  assert.throws(() => g.saveForm(1, gestorRh, null, { title: 'Outro padrão', criteria: 'X' }), { code: 'FORMULARIO_REPETIDO' });
  const fc = g.saveForm(1, gestorRh, null, { title: 'Atendentes', position_id: P1.id, criteria: ['Cordialidade', 'Vistoria correta'], scale_max: 4 });
  const c = g.createCycle(1, gestorRh, { name: 'Avaliação 2º semestre', period_start: '2026-07-01', period_end: '2026-12-31', due_date: '2027-01-31', employee_ids: [A.id, N.id], evaluator_user_id: 5 });
  assert.equal(c.reviews.length, 2);
  const ra = c.reviews.find((r) => r.employee_id === A.id); const rn = c.reviews.find((r) => r.employee_id === N.id);
  assert.equal(ra.form_title, 'Atendentes', 'cargo com formulário próprio'); assert.equal(rn.form_title, 'Padrão');
  assert.equal(ra.scale_max, 4);
  // avaliador não pode ser o próprio avaliado
  assert.throws(() => g.setEvaluator(1, gestorRh, ra.id, { evaluator_user_id: 4 }), { code: 'AVALIADOR_INVALIDO' });
  // quem não tem relação nem permissão: 404; outra empresa: 404; Lion: bloqueado
  assert.throws(() => g.getReview(1, estranho, ra.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => g.getReview(2, outra, ra.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => g.getReview(1, lion, ra.id), { code: 'SEM_PERMISSAO' });
  // só o avaliado faz a autoavaliação; só o avaliador avalia
  const ans = (r, n) => ({ answers: Object.fromEntries(r.criteria.map((x) => [x.key, { score: n, comment: 'ok' }])) });
  assert.throws(() => g.submitSelf(1, chefe, ra.id, ans(ra, 3)), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.submitManager(1, colab, ra.id, ans(ra, 3)), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.submitManager(1, gestorRh, ra.id, { ...ans(ra, 3), comment: 'x' }), { code: 'SEM_PERMISSAO' }, 'o RH não avalia no lugar do gestor');
  assert.equal(g.getReview(1, chefe, ra.id).self_answers, undefined, 'gestor não vê a autoavaliação antes de enviada');
  assert.throws(() => g.submitSelf(1, colab, ra.id, ans(ra, 5)), { code: 'NOTA_INVALIDA' }, 'escala 1 a 4');
  let r = g.submitSelf(1, colab, ra.id, { ...ans(ra, 4), comment: 'Me dediquei' });
  assert.equal(r.status, 'autoavaliacao'); assert.equal(r.self_average, 4);
  assert.throws(() => g.submitSelf(1, colab, ra.id, ans(ra, 3)), { code: 'JA_ENVIADA' });
  assert.equal(g.getReview(1, chefe, ra.id).self_average, 4, 'depois de enviada o gestor vê');
  assert.throws(() => g.submitManager(1, chefe, ra.id, ans(ra, 3)), { code: 'SEM_FEEDBACK' });
  r = g.submitManager(1, chefe, ra.id, { ...ans(ra, 3), comment: 'Ótima no balcão; melhorar a vistoria' });
  assert.equal(r.manager_average, 3);
  let mine = g.getReview(1, colab, ra.id);
  assert.equal(mine.manager_answers, undefined, 'colaborador só vê a nota do gestor depois de compartilhada');
  assert.equal(g.getReview(1, leitor, ra.id).self_answers, undefined, 'rh.ver vê só a situação');
  assert.equal(g.getReview(1, leitor, ra.id).manager_answers, undefined);
  assert.throws(() => g.acknowledgeReview(1, colab, ra.id, {}), { code: 'NAO_COMPARTILHADA' });
  assert.throws(() => g.addAction(1, colab, ra.id, { action: 'x' }), { code: 'SEM_PERMISSAO' });
  r = g.addAction(1, chefe, ra.id, { action: 'Acompanhar 5 vistorias com o líder', due_date: '2027-02-28' });
  assert.equal(r.actions.length, 1);
  g.shareReview(1, chefe, ra.id);
  mine = g.getReview(1, colab, ra.id);
  assert.equal(mine.manager_comment, 'Ótima no balcão; melhorar a vistoria'); assert.equal(mine.actions.length, 1);
  r = g.acknowledgeReview(1, colab, ra.id, { reply: 'Combinado' });
  assert.equal(r.status, 'concluida');
  assert.throws(() => g.updateAction(1, colab, r.actions[0].id, { status: 'concluida' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.updateAction(1, chefe, r.actions[0].id, { status: 'cancelada' }), { code: 'SEM_MOTIVO' });
  r = g.updateAction(1, chefe, r.actions[0].id, { status: 'concluida' });
  assert.equal(r.actions[0].status, 'concluida');
  // minhas avaliações (sem permissão de RH)
  const my = g.myReviews(1, chefe);
  assert.equal(my.as_evaluator.length, 2); assert.equal(my.as_employee.length, 0);
  assert.match(my.note, /NÃO decide salário/);
  // o resultado não mexe em salário nem cargo
  const a2 = db.prepare('SELECT salary_cents, position_id FROM hr_employees WHERE id = ?').get(A.id);
  assert.equal(a2.salary_cents, 250000); assert.equal(a2.position_id, P1.id);
  // restrito só vê os da sua unidade (Centro: Ana e Nina)
  assert.ok(g.cycleDetail(1, restrito, c.cycle.id).reviews.every((x) => [A.id, N.id].includes(x.employee_id)));
  // encerrar: restrito não; RH sim; depois nada mais é enviado
  assert.throws(() => g.closeCycle(1, restrito, c.cycle.id), { code: 'FORA_DA_UNIDADE' });
  g.closeCycle(1, gestorRh, c.cycle.id);
  assert.throws(() => g.submitManager(1, chefe, rn.id, { ...ans(rn, 3), comment: 'x' }), { code: 'CICLO_ENCERRADO' });
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'rh.avaliacao_gestor'").get());
  // HTTP: outra empresa 404, estranho 404
  assert.equal((await call(6, `/api/rh/avaliacoes/${ra.id}`)).status, 404);
  assert.equal((await call(2, '/api/rh/avaliacoes/formularios', { method: 'POST', body: { title: 'x', criteria: 'y' } })).status, 403);
});

test('escalas: turnos, revezamento, grade por unidade, conflitos e alertas só com parâmetro', async () => {
  assert.throws(() => g.saveShift(1, leitor, null, { name: 'Manhã', start_time: '07:00', end_time: '15:00' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.saveShift(1, lion, null, { name: 'Manhã', start_time: '07:00', end_time: '15:00' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.saveShift(1, escalista, null, { name: 'X', start_time: '25:00', end_time: '15:00' }), { code: 'HORA_INVALIDA' });
  const M = g.saveShift(1, escalista, null, { name: 'Manhã', code: 'm', start_time: '07:00', end_time: '15:20', break_minutes: 60 });
  assert.equal(M.code, 'M'); assert.equal(M.minutes, 440);
  const Noite = g.saveShift(1, gestorRh, null, { name: 'Noite', code: 'N', start_time: '19:00', end_time: '07:00', break_minutes: 60 });
  assert.equal(Noite.minutes, 660, 'vira a noite');
  assert.throws(() => g.saveShift(1, restrito, null, { name: 'Só minha', start_time: '08:00', end_time: '12:00' }), { code: 'FORA_DA_UNIDADE' }, 'restrito escolhe a unidade dele');
  const from = rh.addDays(rh.today(), 2);
  const to = rh.addDays(from, 6);
  // revezamento 6x1 para Ana e Nina, Nina deslocada
  const rot = g.applyRotation(1, escalista, { employee_ids: [A.id, N.id], from, to, pattern: `${M.id} ${M.id} ${M.id} ${M.id} ${M.id} ${M.id} F`, offsets: { [N.id]: 3 } });
  assert.equal(rot.saved, 14);
  // Nina de férias? lança afastamento e a grade acusa conflito
  rh.addLeave(1, gestorRh, N.id, { kind: 'atestado', start_date: rh.addDays(from, 1), days: 1 });
  let v = g.scheduleView(1, leitor, { unit_id: UA.id, from, to });
  assert.equal(v.rows.length, 3, 'Centro: Ana, Nina e Sol');
  assert.ok(v.issues.some((x) => x.employee_id === N.id && x.code === 'AFASTADO'));
  assert.equal(v.rows.find((x) => x.employee_id === A.id).cells[rh.addDays(from, 6)].kind, 'folga');
  assert.ok(!v.issues.some((x) => x.code === 'DESCANSO' || x.code === 'DIAS_SEGUIDOS'), 'sem parâmetro, sem alerta');
  // noite seguida de manhã: alerta de descanso só depois de configurar
  g.setSchedule(1, escalista, { entries: [{ employee_id: A.id, date: from, kind: 'turno', shift_id: Noite.id }] });
  assert.throws(() => g.saveScheduleRules(1, escalista, { min_rest_hours: 11 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.saveScheduleRules(1, restrito, { min_rest_hours: 11 }), { code: 'FORA_DA_UNIDADE' });
  g.saveScheduleRules(1, gestorRh, { min_rest_hours: '11', max_consecutive_days: 5 });
  v = g.scheduleView(1, leitor, { unit_id: UA.id, from, to });
  assert.ok(v.issues.some((x) => x.employee_id === A.id && x.code === 'DESCANSO'), 'noite até 07:00 e manhã às 07:00 = 0h de descanso');
  assert.ok(v.issues.some((x) => x.employee_id === A.id && x.code === 'DIAS_SEGUIDOS'));
  // trocar o dia cancela a linha anterior (nada se apaga)
  assert.equal(db.prepare('SELECT COUNT(*) FROM hr_schedule WHERE employee_id = ? AND date = ?').pluck().get(A.id, from), 2);
  // escopo: restrito não vê Várzea Grande; outra empresa não vê nada
  assert.throws(() => g.scheduleView(1, restrito, { unit_id: UB.id, from, to }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => g.setSchedule(1, restrito, { entries: [{ employee_id: G.id, date: from, kind: 'folga' }] }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => g.setSchedule(2, outra, { entries: [{ employee_id: A.id, date: from, kind: 'folga' }] }), { code: 'NAO_ENCONTRADO' });
  assert.equal(g.scheduleView(2, outra, { from, to }).rows.length, 1);
  assert.throws(() => g.scheduleView(1, estranho, { from, to }), { code: 'SEM_PERMISSAO' });
  // minha escala (colaborador sem permissão)
  const me = g.mySchedule(1, colab);
  assert.equal(me.linked, true); assert.ok(me.list.length >= 7);
  assert.equal((await call(2, '/api/rh/escalas', { method: 'POST', body: { entries: [] } })).status, 403);
  assert.equal((await call(7, `/api/rh/escalas?from=${from}&to=${to}`)).status, 200);
});

let COLL, START;
test('férias coletivas (CLT 139–140): mínimo de 10 dias, proporcionais, período novo, confirmação humana e cancelamento', async () => {
  // início numa segunda-feira, uns 40 dias à frente
  START = rh.addDays(rh.today(), 40);
  while (new Date(`${START}T12:00:00Z`).getUTCDay() !== 1) START = rh.addDays(START, 1);
  // Nina: admissão a 6 meses do início (proporcional de 6 meses = 15 dias)
  db.prepare('UPDATE hr_employees SET admission_date = ? WHERE id = ?').run(rh.addMonths(START, -6), N.id);
  assert.throws(() => g.simulateCollective(1, gestorRh, { start_date: START, days: 9, unit_ids: [UA.id] }), { code: 'DIAS_INVALIDOS' });
  assert.throws(() => g.simulateCollective(1, leitor, { start_date: START, days: 20 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.simulateCollective(1, restrito, { start_date: START, days: 20 }), { code: 'FORA_DA_UNIDADE' });
  const sim = g.simulateCollective(1, gestorRh, { start_date: START, days: 20, unit_ids: [UA.id] });
  const ma = sim.members.find((m) => m.employee_id === A.id); const mn = sim.members.find((m) => m.employee_id === N.id);
  assert.equal(ma.situation, 'integral'); assert.equal(ma.vacation_days, 20);
  assert.equal(mn.situation, 'proporcional'); assert.equal(mn.months, 6); assert.equal(mn.proportional_days, 15); assert.equal(mn.vacation_days, 15); assert.equal(mn.extra_days, 5);
  assert.ok(sim.excluded.some((x) => x.employee_id === S.id && /Estágio/.test(x.reason)));
  assert.ok(!sim.members.some((m) => m.employee_id === G.id), 'outra unidade fora');
  assert.match(sim.refs.art140, /novo período aquisitivo/);
  COLL = g.createCollective(1, gestorRh, { start_date: START, days: 20, unit_ids: [UA.id], small_business: 1 });
  assert.equal(COLL.status, 'rascunho');
  assert.throws(() => g.confirmCollective(1, gestorRh, COLL.id), { code: 'SEM_PERMISSAO' }, 'só quem aprova férias confirma');
  assert.throws(() => g.confirmCollective(1, lion, COLL.id), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.confirmCollective(2, outra, COLL.id), { code: 'NAO_ENCONTRADO' });
  const ok = g.confirmCollective(1, admin, COLL.id);
  assert.equal(ok.status, 'confirmada'); assert.equal(ok.members.length, 2);
  const lvN = db.prepare("SELECT kind, days, status FROM hr_leaves WHERE employee_id = ? AND note LIKE 'Férias coletivas%' ORDER BY id").all(N.id);
  assert.deepEqual(lvN.map((l) => [l.kind, l.days, l.status]), [['ferias', 15, 'aprovada'], ['licenca', 5, 'registrado']]);
  assert.equal(db.prepare('SELECT vacation_anchor_date FROM hr_employees WHERE id = ?').pluck().get(N.id), START, 'art. 140: período novo');
  const per = rh.vacationPeriods(db.prepare('SELECT * FROM hr_employees WHERE id = ?').get(N.id), [], rh.addDays(START, 1));
  assert.equal(per[0].start, START);
  // a Ana usou 20 dias do período mais antigo
  const lvA = db.prepare("SELECT days, period_start FROM hr_leaves WHERE employee_id = ? AND note LIKE 'Férias coletivas%'").all(A.id);
  assert.equal(lvA.reduce((s, l) => s + l.days, 0), 20);
  // aviso (art. 139 §§2º e 3º) e registro das comunicações
  const av = g.collectiveNotice(1, gestorRh, COLL.id);
  assert.match(av.body, /arts\. 139 e 140 da CLT/); assert.ok(av.refs.some((x) => /LC 123/.test(x)));
  g.updateCollective(1, gestorRh, COLL.id, { union_notified_on: rh.today(), posted_on: rh.today() });
  // mesma pessoa não pode ter outras férias no período
  assert.throws(() => rh.requestVacation(1, gestorRh, A.id, { start_date: START, days: 10, employee_agreed: true }), { code: 'CONFLITO' });
  // cancelar desfaz: férias canceladas e período aquisitivo volta
  assert.throws(() => g.cancelCollective(1, gestorRh, COLL.id, { reason: 'x' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.cancelCollective(1, admin, COLL.id, {}), { code: 'SEM_MOTIVO' });
  const cx = g.cancelCollective(1, admin, COLL.id, { reason: 'Demanda alta em janeiro' });
  assert.equal(cx.status, 'cancelada');
  assert.equal(db.prepare("SELECT COUNT(*) FROM hr_leaves WHERE note LIKE 'Férias coletivas%' AND status <> 'cancelada'").pluck().get(), 0);
  assert.equal(db.prepare('SELECT vacation_anchor_date FROM hr_employees WHERE id = ?').pluck().get(N.id), null);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'rh.coletivas_confirmadas'").get());
  assert.equal((await call(3, `/api/rh/ferias-coletivas/${COLL.id}/confirmar`, { method: 'POST' })).status, 403);
});

test('ASO: tipo, validade pela periodicidade do cargo e alertas (sem ASO, vencendo, retorno só com parâmetro)', () => {
  const day = rh.today();
  assert.throws(() => rh.addDocument(1, gestorRh, A.id, { type: 'aso', aso_kind: 'xx', issued_at: day }), { code: 'TIPO_ASO' });
  // Ana: periódico emitido há quase 12 meses → validade calculada pelo cargo (12 meses) e alerta "vencendo"
  const issued = rh.addDays(rh.addMonths(day, -12), 10);
  const d = rh.addDocument(1, gestorRh, A.id, { type: 'aso', aso_kind: 'periodico', issued_at: issued }, PDF);
  assert.equal(d.expires_at, rh.addDays(rh.addMonths(issued, 12), -1));
  // sem cargo com periodicidade continua exigindo a validade
  assert.throws(() => rh.addDocument(1, gestorRh, N.id, { type: 'aso', aso_kind: 'admissional', issued_at: day }), { code: 'SEM_VALIDADE' });
  // demissional não tem validade
  rh.addDocument(1, gestorRh, G.id, { type: 'aso', aso_kind: 'demissional', issued_at: day });
  let al = g.asoAlerts(1, gestorRh).list;
  assert.ok(al.some((x) => x.employee_id === A.id && x.code === 'ASO_VENCENDO'));
  assert.ok(al.some((x) => x.employee_id === N.id && x.code === 'SEM_ASO'));
  assert.ok(al.some((x) => x.employee_id === G.id && x.code === 'SEM_ASO'), 'demissional não conta como ASO em dia');
  // retorno: só com o número de dias configurado
  rh.addLeave(1, gestorRh, A.id, { kind: 'afastamento', start_date: rh.addDays(day, -25), days: 20 });
  assert.ok(!g.asoAlerts(1, gestorRh).list.some((x) => x.code === 'ASO_RETORNO'));
  assert.throws(() => g.saveAsoRules(1, restrito, { return_after_days: 15 }), { code: 'FORA_DA_UNIDADE' });
  g.saveAsoRules(1, gestorRh, { return_after_days: 15 });
  al = g.asoAlerts(1, gestorRh).list;
  assert.ok(al.some((x) => x.employee_id === A.id && x.code === 'ASO_RETORNO'));
  rh.addDocument(1, gestorRh, A.id, { type: 'aso', aso_kind: 'retorno', issued_at: rh.addDays(day, -4) });
  assert.ok(!g.asoAlerts(1, gestorRh).list.some((x) => x.code === 'ASO_RETORNO'), 'ASO de retorno resolve');
  // escopo e permissão
  assert.ok(g.asoAlerts(1, restrito).list.every((x) => x.employee_id !== G.id));
  assert.throws(() => g.asoAlerts(1, leitor), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.asoAlerts(1, lion), { code: 'SEM_PERMISSAO' });
  assert.equal(g.asoAlerts(2, outra).list.filter((x) => x.employee_id === A.id).length, 0);
});

test('fechamento mensal: trava ponto, afastamentos e solicitações; reabertura justificada e auditada', async () => {
  const prev = rh.addMonths(`${rh.today().slice(0, 7)}-01`, -1).slice(0, 7);
  const dPrev = `${prev}-10`;
  const { closeMonth, reopenMonth, monthStatus } = await import('../src/rh-fechamento.js');
  assert.throws(() => closeMonth(1, leitor, { mes: prev }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => closeMonth(1, lion, { mes: prev }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => closeMonth(1, restrito, { mes: prev }), { code: 'FORA_DA_UNIDADE' });
  assert.throws(() => closeMonth(1, gestorRh, { mes: '2099-01' }), { code: 'MES_INVALIDO' });
  const pend = dp.createMyRequest(1, colab, { kind: 'ajuste_ponto', date: rh.addDays(dPrev, 2), marks: '08:00 12:00', body: 'esqueci a saída' });
  const c = closeMonth(1, gestorRh, { mes: prev });
  assert.throws(() => closeMonth(1, gestorRh, { mes: prev }), { code: 'JA_FECHADO' });
  assert.equal(monthStatus(1, leitor, { mes: prev }).closed, true);
  assert.equal(monthStatus(2, outra, { mes: prev }).closed, false, 'outra empresa não é afetada');
  // afastamento, ponto, solicitação e banco de horas do mês fechado: 409
  assert.throws(() => rh.addLeave(1, gestorRh, A.id, { kind: 'falta', start_date: dPrev }), { code: 'MES_FECHADO' });
  const r = rh.importPonto(1, gestorRh, Buffer.from(`CPF;Data;Entrada;Saída\n${cpf(510000001)};${dPrev.split('-').reverse().join('/')};08:00;12:00\n`), 'p.csv');
  assert.equal(r.created, 0); assert.ok(r.errors.some((x) => /mês do RH fechado/.test(x)));
  assert.throws(() => dp.createMyRequest(1, colab, { kind: 'ajuste_ponto', date: dPrev, marks: '08:00 12:00', body: 'esqueci' }), { code: 'MES_FECHADO' });
  assert.throws(() => rh.addBankEntry(1, gestorRh, A.id, { kind: 'ajuste', direction: 'credito', hours: '01:00', date: dPrev, reason: 'x' }), { code: /MES_FECHADO|BANCO/ });
  // mês aberto segue normal
  rh.addLeave(1, gestorRh, A.id, { kind: 'falta', start_date: rh.today() });
  // pedido feito antes do fechamento não é decidido nem cancelado com o mês fechado
  assert.throws(() => dp.approveRequest(1, gestorRh, pend.id), { code: 'MES_FECHADO' });
  assert.throws(() => dp.cancelMyRequest(1, colab, pend.id), { code: 'MES_FECHADO' });
  // reabrir: só rh.gerenciar, com justificativa; fica auditado
  assert.throws(() => reopenMonth(1, leitor, c.id, { reason: 'corrigir atestado' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => reopenMonth(1, gestorRh, c.id, { reason: 'curto' }), { code: 'SEM_MOTIVO' });
  assert.throws(() => reopenMonth(2, outra, c.id, { reason: 'corrigir atestado da Ana' }), { code: 'NAO_ENCONTRADO' });
  const ro = reopenMonth(1, gestorRh, c.id, { reason: 'Atestado da Ana chegou atrasado' });
  assert.equal(ro.status, 'reaberto'); assert.equal(ro.reopen_reason, 'Atestado da Ana chegou atrasado');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'rh.mes_reaberto' AND entity_id = ?").get(String(c.id)));
  rh.addLeave(1, gestorRh, A.id, { kind: 'falta', start_date: dPrev });
  // fechamento de uma empresa empregadora só trava os colaboradores dela
  closeMonth(1, gestorRh, { mes: prev, entity_id: ENT.id });
  assert.throws(() => rh.addLeave(1, gestorRh, N.id, { kind: 'falta', start_date: dPrev }), { code: 'MES_FECHADO' });
  rh.addLeave(1, gestorRh, A.id, { kind: 'falta_justificada', start_date: rh.addDays(dPrev, 1) });
  // exportar e fechar (HTTP): fecha a empresa toda no mesmo passo
  const res = await call(3, `/api/rh/contabilidade/eventos.csv?mes=${prev}&fechar=1`);
  assert.equal(res.status, 200);
  assert.equal(monthStatus(1, gestorRh, { mes: prev }).closed, true);
  assert.throws(() => rh.addLeave(1, gestorRh, A.id, { kind: 'falta', start_date: dPrev }), { code: 'MES_FECHADO' });
  const st = await call(2, `/api/rh/fechamentos/situacao?mes=${prev}`);
  assert.equal(st.status, 200); assert.equal((await st.json()).closed, true);
  assert.equal((await call(2, '/api/rh/fechamentos', { method: 'POST', body: { mes: prev } })).status, 403);
  assert.equal((await call(8, '/api/rh/fechamentos', { method: 'POST', body: { mes: prev } })).status, 403);
});

test('Lion: rh.escalas e as permissões do RH são só de pessoas', () => {
  assert.ok(perms.HUMAN_ONLY.has('rh.escalas'));
  assert.equal(perms.can(lion, 'rh.escalas'), false);
  assert.throws(() => g.myReviews(1, lion), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.mySchedule(1, lion), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.applyRotation(1, lion, {}), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.gestaoSummary(1, lion), { code: 'SEM_PERMISSAO' });
});
