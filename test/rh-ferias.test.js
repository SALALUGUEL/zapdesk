// Férias conforme a legislação (079): CLT arts. 130, 133, 134 (§1º e §3º), 135, 137, 143 e 145, CF art. 7º XVII
// e o recesso do estágio (Lei 11.788/2008 art. 13). PJ, autônomo e temporário: a tela explica, não calcula.
// Aprovação continua só humana (rh.aprovar_ferias). Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-rh-ferias-'));

let rh, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const leitor = U(2, 'agent', 1, '["rh.ver"]');
const gestorRh = U(3, 'agent', 1, '["rh.ver","rh.gerenciar"]');
const aprovador = U(4, 'agent', 1, '["rh.ver","rh.aprovar_ferias"]');
const lion = { type: 'lion' };
const cpf = (nine) => {
  const d = String(nine).padStart(9, '0').split('').map(Number);
  for (const len of [9, 10]) { let s = 0; for (let i = 0; i < len; i++) s += d[i] * (len + 1 - i); const r = (s * 10) % 11; d.push(r === 10 ? 0 : r); }
  return d.join('');
};
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (iso, n) => { const dt = new Date(`${iso}T12:00:00Z`); dt.setUTCDate(dt.getUTCDate() + n); return dt.toISOString().slice(0, 10); };
const natHoliday = (x) => rh.laborHolidays(Number(x.slice(0, 4))).get(x) || null;
const okStart = (n, from = today()) => { let d = addDays(from, n); while (rh.startBlockReason(d, natHoliday, 0)) d = addDays(d, 1); return d; };
let seq = 300000000;
const novo = (b = {}) => { seq += 7; return rh.createEmployee(1, gestorRh, { name: `Colaborador ${seq}`, cpf: cpf(seq), admission_date: addDays(today(), -500), bond: 'clt', ...b }); };

before(async () => {
  const { db } = await import('../src/db.js');
  await import('../src/lion/index.js');
  rh = await import('../src/rh.js');
  for (const id of [2, 3, 4]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', 1)").run(id, `U${id}`, `u${id}`);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 2: leitor.user, 3: gestorRh.user, 4: aprovador.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/rh', rh.rhRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); });
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });

// período-modelo para a função pura de conferência
const P = (o = {}) => ({ start: '2025-03-10', end: '2026-03-09', deadline: '2027-03-09', balance: 30, abono_max: 10, abono_used: 0, abono_request_deadline: '2026-02-22', abono_requested_on: '2026-01-10', warnings: [], ...o });
const CLT = { bond: 'clt' };
const chk = (o) => rh.checkVacation({ emp: CLT, prior: [], start: '2027-01-04', noticeDate: '2026-12-01', holiday: natHoliday, dsrWeekday: 0, ...o, period: P(o.period), end: addDays(o.start || '2027-01-04', (o.days ?? 30) - 1), days: o.days ?? 30 });
const codes = (r) => r.errors.map((e) => e.code);

test('art. 130: faltas não justificadas informadas pelo RH definem os dias de direito; mais de 32 = sem direito', () => {
  const emp = { bond: 'clt', admission_date: '2023-03-10' };
  const faltas = [{ kind: 'falta', status: 'registrado', start_date: '2023-05-02', end_date: '2023-05-04' }];
  let p = rh.vacationPeriods(emp, faltas, '2024-06-01')[0];
  assert.equal(p.absences, 3); assert.equal(p.absences_registered, 3); assert.equal(p.entitled, 30);
  p = rh.vacationPeriods(emp, faltas, '2024-06-01', [{ period_start: '2023-03-10', absences: 10 }])[0];
  assert.equal(p.absences, 10); assert.equal(p.absences_informed, 10); assert.equal(p.entitled, 24, '6 a 14 faltas → 24 dias');
  assert.equal(rh.vacationPeriods(emp, [], '2024-06-01', [{ period_start: '2023-03-10', absences: 20 }])[0].entitled, 18);
  assert.equal(rh.vacationPeriods(emp, [], '2024-06-01', [{ period_start: '2023-03-10', absences: 30 }])[0].entitled, 12);
  const sem = rh.vacationPeriods(emp, [], '2024-06-01', [{ period_start: '2023-03-10', absences: 33 }])[0];
  assert.equal(sem.entitled, 0); assert.equal(sem.status, 'sem_direito');
  assert.ok(sem.warnings.some((w) => /art\. 130/.test(w)));
  assert.match(rh.VACATION_REFS.art130, /30 dias com até 5 faltas.*mais de 32 faltas, sem direito/);
});

test('art. 133: só aviso (não tira o direito sozinho) quando há afastamento > 6 meses ou licença > 30 dias', () => {
  const emp = { bond: 'clt', admission_date: '2023-03-10' };
  const leaves = [
    { kind: 'afastamento', status: 'registrado', start_date: '2023-04-01', end_date: '2023-11-30' },
    { kind: 'licenca', status: 'registrado', start_date: '2024-01-01', end_date: '2024-02-15' },
  ];
  const p = rh.vacationPeriods(emp, leaves, '2024-06-01')[0];
  assert.equal(p.entitled, 30, 'o sistema não aplica a perda automaticamente');
  assert.ok(p.warnings.some((w) => /art\. 133, IV/.test(w)));
  assert.ok(p.warnings.some((w) => /art\. 133, II/.test(w)));
  assert.ok(chk({ period: { warnings: p.warnings } }).warnings.some((w) => /art\. 133/.test(w)), 'aparece também ao programar');
});

test('arts. 134 e 137: concessivo de 12 meses; vencida = dobra; dias depois do prazo contados', () => {
  const emp = { bond: 'clt', admission_date: '2023-03-10' };
  const p = rh.vacationPeriods(emp, [], '2025-03-10')[0];
  assert.equal(p.deadline, '2025-03-09'); assert.equal(p.status, 'vencida');
  assert.ok(p.warnings.some((w) => /art\. 137/.test(w)));
  const r = chk({ start: '2027-03-01', days: 14, period: { deadline: '2027-03-09', balance: 14 } });
  assert.equal(r.late_days, 5, '10 a 14/03 depois do prazo');
  assert.ok(r.warnings.some((w) => /5 dia\(s\).*art\. 137.*Súmula 81/.test(w)));
});

test('art. 134 §1º: até 3 partes, uma ≥ 14 dias e as demais ≥ 5, com a concordância do empregado', () => {
  assert.deepEqual(codes(chk({ days: 30 })), [], 'período único de 30 dias');
  assert.deepEqual(codes(chk({ days: 20 })), ['CONCORDANCIA']);
  assert.deepEqual(codes(chk({ days: 20, agreed: true })), []);
  assert.deepEqual(codes(chk({ days: 10, agreed: true })), [], 'sobram 20: ainda cabe a parte de 14');
  assert.deepEqual(codes(chk({ days: 4, agreed: true, period: { balance: 30 } })).includes('DIAS_INVALIDOS'), true);
  assert.deepEqual(codes(chk({ days: 27, agreed: true })), ['FRACIONAMENTO'], 'sobrariam 3 dias (< 5)');
  assert.deepEqual(codes(chk({ days: 10, agreed: true, prior: [{ days: 10 }], period: { balance: 20 } })), ['FRACIONAMENTO'], 'sem parte de 14');
  assert.deepEqual(codes(chk({ days: 5, agreed: true, prior: [{ days: 14 }, { days: 5 }], period: { balance: 11 } })), ['FRACIONAMENTO'], '3ª parte deixando sobra');
  assert.deepEqual(codes(chk({ days: 11, agreed: true, prior: [{ days: 14 }, { days: 5 }], period: { balance: 11 } })), [], '3ª parte com todo o saldo');
  assert.deepEqual(codes(chk({ days: 5, agreed: true, prior: [{ days: 14 }, { days: 5 }, { days: 5 }], period: { balance: 6 } })), ['FRACIONAMENTO'], 'mais de 3 partes');
  // 12 dias de direito (24 a 32 faltas): não dá para ter parte de 14 → um período só
  assert.deepEqual(codes(chk({ days: 12, period: { balance: 12, abono_max: 4 } })), []);
  assert.deepEqual(codes(chk({ days: 6, agreed: true, period: { balance: 12, abono_max: 4 } })), ['FRACIONAMENTO']);
});

test('art. 134 §3º: não começa nos 2 dias antes de feriado ou do repouso semanal (domingo por padrão; configurável)', () => {
  assert.equal(rh.startBlockReason('2027-01-04', natHoliday, 0), null, 'segunda-feira');
  assert.match(rh.startBlockReason('2027-01-08', natHoliday, 0), /repouso semanal.*domingo/, 'sexta-feira');
  assert.match(rh.startBlockReason('2027-01-09', natHoliday, 0), /repouso semanal/, 'sábado');
  assert.match(rh.startBlockReason('2026-12-23', natHoliday, 0), /feriado \(Natal\)/);
  assert.equal(rh.startBlockReason('2026-12-22', natHoliday, 0), null);
  assert.match(rh.startBlockReason('2027-01-07', natHoliday, 6), /sábado/, 'repouso no sábado');
  assert.match(rh.startBlockReason('2027-03-17', (d) => (d === '2027-03-18' ? 'Feriado local' : null), 0), /Feriado local/);
  const r = chk({ start: '2027-01-08' });
  assert.deepEqual(codes(r), ['INICIO_VEDADO']);
  assert.match(r.errors[0].message, /art\. 134 §3º/);
});

test('art. 135: aviso com 30 dias — bloqueio suave, segue com justificativa registrada', () => {
  const r = chk({ start: '2027-01-04', noticeDate: '2026-12-20' });
  assert.deepEqual(codes(r), ['AVISO_30_DIAS']); assert.equal(r.errors[0].soft, true);
  assert.match(r.errors[0].message, /art\. 135/);
  const ok = chk({ start: '2027-01-04', noticeDate: '2026-12-20', justification: 'Pedido do empregado' });
  assert.deepEqual(codes(ok), []);
  assert.ok(ok.warnings.some((w) => /Pedido do empregado/.test(w)));
  assert.deepEqual(codes(chk({ noticeDate: '2027-01-10' })), ['AVISO_DATA']);
});

test('art. 143: abono de até 1/3 dos dias de direito; requerimento até 15 dias antes do fim do aquisitivo', () => {
  const p = rh.vacationPeriods({ bond: 'clt', admission_date: '2023-03-10' }, [], '2024-06-01', [{ period_start: '2023-03-10', absences: 8 }])[0];
  assert.equal(p.abono_max, 8, '24 dias → 8 de abono');
  assert.equal(p.abono_request_deadline, '2024-02-23', '15 dias antes de 09/03/2024');
  assert.deepEqual(codes(chk({ days: 20, abono: 10 })), [], '20 de férias + 10 de abono');
  assert.deepEqual(codes(chk({ days: 19, abono: 11 })), ['ABONO_MAXIMO']);
  assert.deepEqual(codes(chk({ days: 25, abono: 10 })), ['SEM_SALDO']);
  assert.ok(chk({ days: 20, abono: 10, period: { abono_requested_on: '2026-03-01' } }).warnings.some((w) => /143 §1º.*concordância da empresa/.test(w)), 'fora do prazo: aviso');
  assert.ok(chk({ days: 20, abono: 10, period: { abono_requested_on: null } }).warnings.some((w) => /registre a data/.test(w)));
  // o abono consome o saldo do período
  const q = rh.vacationPeriods({ bond: 'clt', admission_date: '2023-03-10' }, [{ kind: 'ferias', status: 'aprovada', period_start: '2023-03-10', days: 20, abono_days: 10, start_date: '2024-06-03', end_date: '2024-06-22' }], '2024-07-01')[0];
  assert.equal(q.used, 30); assert.equal(q.abono_used, 10); assert.equal(q.status, 'gozada');
});

test('art. 145 e CF art. 7º XVII: data-limite do pagamento e ESTIMATIVA com 1/3 (estágio sem 1/3)', () => {
  const e = rh.vacationEstimate({ bond: 'clt', salary_cents: 300000 }, { start: '2027-01-04', days: 20, abono: 10 });
  assert.equal(e.pay_by, '2027-01-02'); assert.equal(e.estimate, true); assert.match(e.note, /ESTIMATIVA.*contabilidade/);
  assert.deepEqual([e.ferias_cents, e.terco_cents, e.abono_cents, e.abono_terco_cents, e.total_cents], [200000, 66667, 100000, 33333, 400000]);
  assert.equal(rh.vacationEstimate({ bond: 'clt' }, { start: '2027-01-04', days: 30 }).sem_salario, true);
  const est = rh.vacationEstimate({ bond: 'estagio', salary_cents: 150000 }, { start: '2027-01-04', days: 30 });
  assert.equal(est.ferias_cents, 150000); assert.equal(est.terco_cents, 0); assert.equal(est.total_cents, 150000); assert.equal(est.pay_by, null);
  assert.ok(chk({}).warnings.some((w) => /02\/01\/2027.*art\. 145/.test(w)));
});

test('estágio (Lei 11.788 art. 13): 30 dias/ano, proporcional antes de 1 ano, sem abono, dentro do contrato', () => {
  assert.equal(rh.internProportional('2026-01-10', '2026-07-09'), 15, '6 meses → 15 dias');
  assert.equal(rh.internProportional('2026-01-10', '2026-04-20'), 8, '3 meses → 7,5 → 8');
  const emp = { bond: 'estagio', admission_date: '2026-01-10', contract_end_date: '2026-07-09' };
  const p = rh.vacationPeriods(emp, [], '2026-03-01')[0];
  assert.equal(p.partial, true); assert.equal(p.entitled, 15); assert.equal(p.schedulable, true); assert.equal(p.deadline, '2026-07-09'); assert.equal(p.abono_max, 0);
  assert.ok(p.warnings.some((w) => /§2º/.test(w)));
  const c = (o) => rh.checkVacation({ emp, period: p, start: '2026-06-01', end: addDays('2026-06-01', (o.days || 10) - 1), days: o.days || 10, holiday: natHoliday, ...o });
  assert.deepEqual(codes(c({ days: 3 })), [], 'sem mínimo de 5 dias nem aviso de 30 (regras da CLT)');
  assert.deepEqual(codes(c({ abono: 2 })), ['SEM_ABONO']);
  assert.deepEqual(codes(c({ start: '2026-07-01', end: '2026-07-15', days: 15 })), ['FORA_DO_CONTRATO']);
  // estágio de mais de 1 ano: 30 dias, sem dobra
  const full = rh.vacationPeriods({ bond: 'estagio', admission_date: '2024-01-10' }, [], '2026-03-01')[0];
  assert.equal(full.entitled, 30); assert.notEqual(full.status, 'vencida');
});

test('PJ, autônomo e temporário: a tela diz que não há férias pela CLT em vez de calcular', () => {
  for (const bond of ['pj', 'autonomo', 'temporario']) {
    const e = novo({ bond });
    const d = rh.employeeDetail(1, gestorRh, e.id);
    assert.equal(d.periods.length, 0);
    assert.equal(d.vacation.applies, false); assert.ok(d.vacation.text.length > 20);
    assert.throws(() => rh.requestVacation(1, gestorRh, e.id, { start_date: okStart(35), days: 10 }), (err) => err.code === 'SEM_FERIAS' && err.message === rh.NO_VACATION_TEXT[bond]);
  }
  assert.match(rh.NO_VACATION_TEXT.temporario, /6\.019/);
  assert.equal(rh.employeeDetail(1, gestorRh, novo().id).vacation.legal, 'clt');
});

test('fluxo: faltas informadas, aviso curto com justificativa, abono, estimativa e aprovação só humana', () => {
  const e = novo({ salary: '3000' });
  const per = rh.employeeDetail(1, gestorRh, e.id).periods;
  assert.throws(() => rh.savePeriodInfo(1, leitor, e.id, { period_start: per[0].start, absences: 10 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => rh.savePeriodInfo(1, gestorRh, e.id, { period_start: per[0].start, absences: -1 }), { code: 'FALTAS_INVALIDAS' });
  let d = rh.savePeriodInfo(1, gestorRh, e.id, { period_start: per[0].start, absences: 10, abono_requested_on: per[0].abono_request_deadline });
  assert.equal(d.periods[0].entitled, 24); assert.equal(d.periods[0].abono_max, 8);
  assert.ok(d.history.some((h) => /faltas não justificadas informadas: 10/.test(h.body)));
  // aviso curto: bloqueia sem justificativa
  const soon = okStart(10);
  assert.throws(() => rh.requestVacation(1, gestorRh, e.id, { start_date: soon, days: 16, abono_days: 8 }), (err) => err.code === 'AVISO_30_DIAS' && err.soft === true);
  // conferência sem gravar
  const c = rh.checkVacationRequest(1, gestorRh, e.id, { start_date: soon, days: 16, abono_days: 8 });
  assert.equal(c.ok, false); assert.equal(c.errors[0].code, 'AVISO_30_DIAS'); assert.equal(c.estimate.pay_by, addDays(soon, -2));
  assert.equal(rh.employeeDetail(1, gestorRh, e.id).leaves.length, 0, 'conferir não grava');
  const v = rh.requestVacation(1, gestorRh, e.id, { start_date: soon, days: 16, abono_days: 8, notice_justification: 'Pedido do próprio empregado' });
  assert.equal(v.status, 'solicitada'); assert.equal(v.abono_days, 8); assert.equal(v.notice_justification, 'Pedido do próprio empregado');
  assert.ok(Array.isArray(v.legal_warnings) && v.legal_warnings.some((w) => /art\. 135/.test(w)));
  assert.equal(v.estimate.total_cents, Math.round(160000) + Math.round(160000 / 3) + 80000 + Math.round(80000 / 3));
  d = rh.employeeDetail(1, gestorRh, e.id);
  assert.equal(d.periods[0].scheduled, 24); assert.equal(d.periods[0].balance, 0);
  assert.equal(d.leaves[0].pay_by, addDays(soon, -2)); assert.ok(d.leaves[0].estimate);
  assert.equal(rh.employeeDetail(1, leitor, e.id).leaves[0].estimate, undefined, 'quem não vê salário não vê a estimativa');
  // aprovação só humana, com rh.aprovar_ferias
  assert.throws(() => rh.approveVacation(1, lion, v.id), { code: 'SEM_PERMISSAO' });
  assert.throws(() => rh.approveVacation(1, gestorRh, v.id), { code: 'SEM_PERMISSAO' });
  assert.equal(rh.approveVacation(1, aprovador, v.id).status, 'aprovada');
  assert.equal(rh.employeeDetail(1, gestorRh, e.id).periods[0].used, 24);
});

test('estágio no banco: término previsto no cadastro, recesso proporcional programado sem 1/3', () => {
  const adm = addDays(today(), -60);
  const e = novo({ bond: 'estagio', admission_date: adm, contract_end_date: addDays(adm, 200), salary: '1200' });
  const p = rh.employeeDetail(1, gestorRh, e.id).periods[0];
  assert.equal(p.partial, true); assert.equal(p.schedulable, true);
  const v = rh.requestVacation(1, gestorRh, e.id, { start_date: addDays(today(), 3), days: 3 });
  assert.equal(v.status, 'solicitada'); assert.equal(v.estimate.terco_cents, 0); assert.equal(v.pay_by, null);
});

test('regras: dia do repouso semanal configurável (0–6) e usado na programação', () => {
  assert.equal(rh.hourRules(1).dsr_weekday, 0);
  assert.throws(() => rh.saveHourRules(1, gestorRh, { dsr_weekday: 7 }), { code: 'REGRA_INVALIDA' });
  rh.saveHourRules(1, gestorRh, { dsr_weekday: 6 });
  assert.equal(rh.hourRules(1).dsr_weekday, 6);
  const e = novo();
  // 189: quinta-feira cuja sexta NÃO é feriado. A regra olha primeiro o dia seguinte: se a sexta for feriado (Sexta-feira
  // Santa, 1º de janeiro numa sexta...) o motivo devolvido é o feriado, não o sábado de repouso — e o teste falhava na semana
  // inteira em que "a primeira quinta daqui a 40 dias" era véspera de feriado (ex.: de 07 a 13/02/2027).
  const feriado = (iso) => rh.laborHolidays(Number(iso.slice(0, 4))).has(iso);
  let s = addDays(today(), 40); while (new Date(`${s}T12:00:00Z`).getUTCDay() !== 4 || feriado(addDays(s, 1))) s = addDays(s, 1); // quinta-feira
  assert.throws(() => rh.requestVacation(1, gestorRh, e.id, { start_date: s, days: 30 }), (err) => err.code === 'INICIO_VEDADO' && /sábado/.test(err.message));
  rh.saveHourRules(1, gestorRh, { dsr_weekday: 0 });
});

test('rotas HTTP novas: conferir e dados do período', async () => {
  const e = novo();
  const per = rh.employeeDetail(1, gestorRh, e.id).periods[0];
  let r = await call(3, `/api/rh/colaboradores/${e.id}/ferias/conferir`, { method: 'POST', body: JSON.stringify({ start_date: okStart(35), days: 30 }) });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.ok, true); assert.ok(j.warnings.some((w) => /art\. 145/.test(w)));
  assert.equal((await call(2, `/api/rh/colaboradores/${e.id}/ferias/conferir`, { method: 'POST', body: JSON.stringify({ start_date: okStart(35), days: 30 }) })).status, 403);
  r = await call(3, `/api/rh/colaboradores/${e.id}/ferias/periodo`, { method: 'PUT', body: JSON.stringify({ period_start: per.start, absences: 6 }) });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).periods[0].entitled, 24);
  assert.equal((await call(2, `/api/rh/colaboradores/${e.id}/ferias/periodo`, { method: 'PUT', body: JSON.stringify({ period_start: per.start, absences: 1 }) })).status, 403);
  r = await call(2, '/api/rh/meta');
  assert.ok((await r.json()).vacation_refs.art134p3);
});
