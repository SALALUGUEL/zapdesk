// RH — horas extras e banco de horas (migração 075, src/rh.js): jornada contratual no cadastro, espelho do mês
// com números conhecidos (jornada 8 h, extras em dia útil e domingo/feriado, atrasos, faltas, noturnas com e sem
// hora reduzida, tolerância), regras por empresa vazias/desligadas por padrão, banco de horas (crédito, débito,
// folga, ajuste com motivo, cancelamento sem apagar, vencimento e alerta), isolamento entre empresas e
// funcionário restrito às suas unidades. NÃO é ponto certificado (REP/AFD). Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-rh-bh-'));
let db, rh, emp, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const leitor = U(2, 'agent', 1, '["rh.ver"]');
const gestorRh = U(3, 'agent', 1, '["rh.ver","rh.gerenciar"]');
const restrito = U(8, 'agent', 1, '["rh.ver","rh.gerenciar"]');
const outra = U(6, 'admin', 2);
const lion = { type: 'lion' };
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (iso, n) => { const dt = new Date(`${iso}T12:00:00Z`); dt.setUTCDate(dt.getUTCDate() + n); return dt.toISOString().slice(0, 10); };
const cpf = (nine) => {
  const d = String(nine).padStart(9, '0').split('').map(Number);
  for (const len of [9, 10]) { let s = 0; for (let i = 0; i < len; i++) s += d[i] * (len + 1 - i); const r = (s * 10) % 11; d.push(r === 10 ? 0 : r); }
  return d.join('');
};

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  rh = await import('../src/rh.js');
  emp = await import('../src/empresas.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[1, 1], [2, 1], [3, 1], [6, 2], [8, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: leitor.user, 3: gestorRh.user, 6: outra.user, 8: restrito.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/rh', rh.rhRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), 'content-type': 'application/json', ...(opts.headers || {}) } });

let UA, UB, A, B;
test('jornada no cadastro: horas e dias da semana validados; sábado com o que sobra da semana (44 h)', () => {
  UA = emp.createUnit(1, admin, { name: 'Cuiabá', code: 'BH-A', user_ids: [8] });
  UB = emp.createUnit(1, admin, { name: 'Sinop', code: 'BH-B' });
  A = rh.createEmployee(1, gestorRh, { name: 'Ana Ponto', cpf: cpf(310000001), admission_date: '2025-01-02', unit_id: UA.id, daily_hours: '08:00', work_days: '1,2,3,4,5' });
  B = rh.createEmployee(1, gestorRh, { name: 'Bruno Banco', cpf: cpf(310000002), admission_date: '2025-01-02', unit_id: UB.id, daily_hours: '8', weekly_hours: '44', work_days: '123456' });
  assert.equal(A.daily_minutes, 480); assert.equal(A.work_days, '12345'); assert.equal(A.weekly_minutes, null);
  assert.equal(B.weekly_minutes, 2640);
  assert.equal(rh.hoursIn('7h20'), 440); assert.equal(rh.hoursIn('8,5'), 510); assert.equal(rh.hoursIn(''), null);
  assert.throws(() => rh.hoursIn('abc'), { code: 'HORAS_INVALIDAS' });
  assert.throws(() => rh.updateEmployee(1, gestorRh, A.id, { daily_hours: '13:00' }), { code: 'HORAS_INVALIDAS' });
  assert.throws(() => rh.updateEmployee(1, gestorRh, A.id, { work_days: '78' }), { code: 'DIAS_INVALIDOS' });
  // 44 h: 8 h de segunda a sexta e 4 h no sábado; domingo fora
  assert.equal(rh.expectedMinutes(B, '2026-11-07'), 240); // sábado
  assert.equal(rh.expectedMinutes(B, '2026-11-06'), 480); // sexta
  assert.equal(rh.expectedMinutes(B, '2026-11-08'), 0);   // domingo
  assert.equal(rh.expectedMinutes({ daily_minutes: null }, '2026-11-06'), null, 'sem jornada');
  assert.equal(rh.expectedMinutes({ daily_minutes: 480 }, '2026-11-07'), 0, 'sem dias informados = segunda a sexta');
  const hist = rh.employeeDetail(1, gestorRh, B.id).history;
  assert.ok(hist.length >= 1);
});

test('regras da empresa: vazias/desligadas por padrão; só quem gerencia o RH (e não é restrito) altera', () => {
  const r = rh.hourRules(1);
  for (const k of ['overtime_pct_weekday', 'overtime_pct_sunday', 'night_pct', 'tolerance_mark_minutes', 'tolerance_day_minutes', 'max_overtime_daily_minutes', 'bank_months']) assert.equal(r[k], null, k);
  for (const k of ['night_reduced', 'bank_enabled', 'bank_sunday']) assert.equal(r[k], false, k);
  assert.deepEqual(r.holidays, []);
  assert.match(rh.RULE_REFS.overtime_pct_weekday, /art\. 7º XVI.*50%.*convenção coletiva/);
  assert.match(rh.RULE_REFS.tolerance, /58 §1º.*5 min.*10 min/);
  assert.match(rh.RULE_REFS.bank, /59 §§2º e 5º/);
  assert.throws(() => rh.saveHourRules(1, leitor, { bank_enabled: true }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => rh.saveHourRules(1, lion, { bank_enabled: true }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => rh.saveHourRules(1, gestorRh, { overtime_pct_weekday: '500' }), { code: 'REGRA_INVALIDA' });
  assert.throws(() => rh.saveHourRules(1, gestorRh, { holidays: 'ontem festa' }), { code: 'FERIADO_INVALIDO' });
  assert.equal(rh.hourRules(2).bank_enabled, false);
});

/** Ponto de novembro/2026 da Ana (jornada 8 h, segunda a sexta). 02/11 e 20/11 são feriados nacionais. */
const SPECIAL = {
  '2026-11-04': '08:00 12:00 13:00 18:30', // +1h30 (dia útil)
  '2026-11-05': '08:30 12:00 13:00 17:00', // atraso 30 min
  '2026-11-06': '08:04 12:00 13:00 17:03', // -1 min (some com a tolerância)
  '2026-11-08': '14:00 18:00 19:00 23:00', // domingo: 8 h extras, 1 h noturna (22h–23h)
  '2026-11-09': '07:52 12:00 13:00 17:00', // +8 min (some com a tolerância)
  '2026-11-10': '07:45 12:00 13:00 17:00', // +15 min (passa da tolerância: conta tudo)
  '2026-11-12': '08:00 12:00 13:00',       // incompleto
  '2026-11-20': '08:00 12:00',             // feriado trabalhado: 4 h extras
};
const SKIP = ['2026-11-02', '2026-11-11', '2026-11-13', '2026-11-16']; // feriado sem marcação, falta, atestado, falta registrada
function novembro() {
  const lines = ['CPF;Data;Marcações'];
  for (let d = '2026-11-01'; d <= '2026-11-30'; d = addDays(d, 1)) {
    const wd = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (SPECIAL[d]) lines.push(`${A.cpf};${d};${SPECIAL[d]}`);
    else if (wd >= 1 && wd <= 5 && !SKIP.includes(d)) lines.push(`${A.cpf};${d};08:00 12:00 13:00 17:00`);
  }
  return lines.join('\n');
}

test('espelho do mês com números conhecidos: extras, domingo/feriado, atrasos, faltas, abonos, noturnas (sem regras)', () => {
  rh.importPonto(1, gestorRh, Buffer.from(novembro()), 'nov.csv');
  rh.addLeave(1, gestorRh, A.id, { kind: 'atestado', start_date: '2026-11-13', end_date: '2026-11-13' });
  rh.addLeave(1, gestorRh, A.id, { kind: 'falta', start_date: '2026-11-16', end_date: '2026-11-16' });
  const t = rh.timesheet(1, gestorRh, A.id, { mes: '2026-11' });
  const d = Object.fromEntries(t.dias.map((x) => [x.date, x]));
  assert.equal(d['2026-11-03'].status, 'normal'); assert.equal(d['2026-11-03'].trabalhado, 480);
  assert.equal(d['2026-11-04'].extras, 90); assert.equal(d['2026-11-04'].extras_tipo, 'util');
  assert.equal(d['2026-11-05'].atraso, 30);
  assert.equal(d['2026-11-06'].atraso, 1, 'sem tolerância configurada, 1 min conta');
  assert.equal(d['2026-11-08'].extras, 480); assert.equal(d['2026-11-08'].extras_tipo, 'domingo_feriado'); assert.equal(d['2026-11-08'].noturnas, 60);
  assert.equal(d['2026-11-09'].extras, 8);
  assert.equal(d['2026-11-02'].status, 'feriado'); assert.equal(d['2026-11-02'].holiday, 'Finados');
  assert.equal(d['2026-11-11'].status, 'falta'); assert.equal(d['2026-11-11'].falta, 480);
  assert.equal(d['2026-11-12'].status, 'incompleto');
  assert.equal(d['2026-11-13'].status, 'abonado'); assert.match(d['2026-11-13'].nota, /Atestado/);
  assert.equal(d['2026-11-16'].status, 'falta');
  assert.equal(d['2026-11-20'].extras, 240); assert.equal(d['2026-11-20'].extras_tipo, 'domingo_feriado');
  assert.equal(d['2026-11-21'].status, 'folga');
  const T = t.totais;
  assert.equal(T.previsto, 18 * 480, '21 dias úteis − 2 feriados − 1 atestado');
  assert.equal(T.extras_util, 90 + 8 + 15);
  assert.equal(T.extras_domingo_feriado, 480 + 240);
  assert.equal(T.atrasos, 31);
  assert.equal(T.faltas_dias, 2); assert.equal(T.faltas_min, 960);
  assert.equal(T.incompletos, 1); assert.equal(T.abonados, 1); assert.equal(T.pendentes, 0);
  assert.equal(T.noturnas, 60); assert.equal(T.noturnas_reduzidas, 0);
  assert.equal(T.saldo, 113 + 720 - 31 - 960);
  assert.equal(T.extras_equivalentes, null, 'sem percentual configurado, não inventa');
  assert.equal(T.dias_acima_limite, 0);
  assert.match(t.aviso, /não é ponto eletrônico certificado/);
  // o resumo do mês traz a mesma apuração
  const row = rh.monthSummary(1, gestorRh, { mes: '2026-11' }).list.find((x) => x.employee_id === A.id);
  assert.equal(row.extras_min, 833); assert.equal(row.atrasos_min, 31); assert.equal(row.faltas_ponto, 2); assert.equal(row.saldo_min, -158); assert.equal(row.noturnas_min, 60);
  // dias depois da última importação (e no futuro) ficam pendentes, não viram falta
  const dez = rh.timesheet(1, gestorRh, A.id, { mes: '2026-12' });
  assert.equal(dez.totais.faltas_dias, 0);
  assert.ok(dez.dias.filter((x) => x.status !== 'fora').every((x) => ['pendente', 'folga', 'feriado'].includes(x.status)));
});

test('tolerância (5 min por marcação, 10 por dia), hora noturna reduzida, percentuais e limite diário — conforme a empresa preencher', () => {
  rh.saveHourRules(1, gestorRh, { tolerance_mark_minutes: '5', tolerance_day_minutes: '10', night_reduced: true, overtime_pct_weekday: '50', overtime_pct_sunday: '100', max_overtime_hours: '2' });
  const t = rh.timesheet(1, gestorRh, A.id, { mes: '2026-11' });
  const d = Object.fromEntries(t.dias.map((x) => [x.date, x]));
  assert.equal(d['2026-11-06'].status, 'normal'); assert.equal(d['2026-11-06'].tolerancia, -1);
  assert.equal(d['2026-11-09'].status, 'normal'); assert.equal(d['2026-11-09'].tolerancia, 8);
  assert.equal(d['2026-11-10'].extras, 15, 'passou dos 10 min: conta tudo');
  assert.equal(d['2026-11-08'].noturnas_reduzidas, 69, '60 min × 60/52,5');
  assert.equal(d['2026-11-08'].trabalhado, 489); assert.equal(d['2026-11-08'].extras, 489);
  assert.equal(d['2026-11-08'].acima_limite, true); assert.equal(d['2026-11-04'].acima_limite, false);
  const T = t.totais;
  assert.equal(T.extras_util, 105); assert.equal(T.atrasos, 30);
  assert.equal(T.extras_domingo_feriado, 729);
  assert.equal(T.dias_acima_limite, 2);
  assert.equal(T.extras_equivalentes, Math.round(105 * 1.5 + 729 * 2));
  assert.equal(rh.toleranceFor({ tolerance_mark_minutes: 5, tolerance_day_minutes: null }, 2), 10);
  assert.equal(rh.toleranceFor({ tolerance_mark_minutes: null, tolerance_day_minutes: 10 }, 4), 10);
  // feriado local cadastrado pela empresa
  rh.saveHourRules(1, gestorRh, { holidays: '19/11/2026 Feriado municipal' });
  const t2 = rh.timesheet(1, gestorRh, A.id, { mes: '2026-11' });
  assert.equal(t2.dias.find((x) => x.date === '2026-11-19').holiday, 'Feriado municipal');
  assert.equal(t2.dias.find((x) => x.date === '2026-11-19').extras, 480, 'trabalhou no feriado local');
  rh.saveHourRules(1, gestorRh, { holidays: '' });
});

test('banco de horas: desligado por padrão; apuração do mês, folga, ajuste com motivo e cancelamento sem apagar', () => {
  assert.throws(() => rh.launchBankMonth(1, gestorRh, A.id, { mes: '2026-11' }), { code: 'BANCO_DESLIGADO' });
  assert.throws(() => rh.addBankEntry(1, gestorRh, A.id, { kind: 'folga', hours: '2' }), { code: 'BANCO_DESLIGADO' });
  rh.saveHourRules(1, gestorRh, { bank_enabled: true, bank_months: '6' });
  const r = rh.launchBankMonth(1, gestorRh, A.id, { mes: '2026-11' });
  assert.deepEqual([r.lancado.credito, r.lancado.debito], [105, 990], 'crédito = extras em dia útil (domingo/feriado fora do banco); débito = atrasos + faltas');
  const cred = r.entries.find((x) => x.kind === 'credito');
  assert.equal(cred.expires_on, '2027-04-30', '6 meses contados do 1º dia do mês das horas');
  assert.equal(r.saldo, 105 - 990); assert.equal(r.devedor, 885);
  // refazer a apuração não duplica: cancela a anterior
  const r2 = rh.launchBankMonth(1, gestorRh, A.id, { mes: '2026-11' });
  assert.equal(r2.entries.filter((x) => !x.canceled_at).length, 2);
  assert.equal(r2.entries.filter((x) => x.canceled_at).length, 2);
  assert.equal(r2.saldo, -885);
  assert.throws(() => rh.launchBankMonth(1, gestorRh, A.id, { mes: '2099-01' }), { code: 'MES_INVALIDO' });
  // domingo/feriado no banco, se a regra mandar
  rh.saveHourRules(1, gestorRh, { bank_sunday: true });
  assert.equal(rh.launchBankMonth(1, gestorRh, A.id, { mes: '2026-11' }).lancado.credito, 105 + 729);
  rh.saveHourRules(1, gestorRh, { bank_sunday: false });
  assert.equal(rh.launchBankMonth(1, gestorRh, A.id, { mes: '2026-11' }).lancado.credito, 105);
  // ajuste exige motivo e direção; folga não pode ser no futuro
  assert.throws(() => rh.addBankEntry(1, gestorRh, A.id, { kind: 'ajuste', direction: 'credito', hours: '1' }), { code: 'SEM_MOTIVO' });
  assert.throws(() => rh.addBankEntry(1, gestorRh, A.id, { kind: 'ajuste', hours: '1', reason: 'x' }), { code: 'TIPO_INVALIDO' });
  assert.throws(() => rh.addBankEntry(1, gestorRh, A.id, { kind: 'folga', hours: '2', date: addDays(today(), 3) }), { code: 'DATA_INVALIDA' });
  assert.throws(() => rh.addBankEntry(1, leitor, A.id, { kind: 'folga', hours: '2' }), { code: 'SEM_PERMISSAO' });
  const aj = rh.addBankEntry(1, gestorRh, A.id, { kind: 'ajuste', direction: 'credito', hours: '15:00', reason: 'Horas do inventário acertadas com o gestor' });
  const refeito = rh.launchBankMonth(1, gestorRh, A.id, { mes: '2026-11' }).saldo;
  assert.equal(aj.saldo, -885 + 900); assert.equal(refeito, 15);
  const entry = aj.entries.find((x) => x.kind === 'ajuste');
  assert.throws(() => rh.cancelBankEntry(1, gestorRh, entry.id, {}), { code: 'SEM_MOTIVO' });
  const c = rh.cancelBankEntry(1, gestorRh, entry.id, { reason: 'lançado em dobro' });
  assert.equal(c.saldo, -885);
  assert.ok(db.prepare('SELECT canceled_at FROM hr_hour_bank WHERE id = ?').pluck().get(entry.id), 'continua guardado, cancelado');
  assert.throws(() => rh.cancelBankEntry(1, gestorRh, entry.id, { reason: 'de novo' }), { code: 'SITUACAO_INVALIDA' });
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'rh.banco_apuracao'").get());
});

test('saldo e vencimento: o crédito que vence antes é compensado primeiro; vencido sai do saldo; débito sem crédito fica devedor', () => {
  const st = rh.bankState([
    { id: 1, date: '2026-01-10', minutes: 600, expires_on: '2026-07-09' },
    { id: 2, date: '2026-03-01', minutes: -120 },
    { id: 3, date: '2026-04-01', minutes: 300, expires_on: '2026-09-30' },
    { id: 9, date: '2026-04-02', minutes: 5000, expires_on: '2026-09-30', canceled_at: 1 }, // cancelado: não conta
    { id: 4, date: '2026-08-01', minutes: -600 },
  ], '2026-08-15');
  assert.equal(st.vencido, 480, 'lote de janeiro venceu em 09/07 com 8 h sobrando');
  assert.equal(st.devedor, 300); assert.equal(st.saldo, -300); assert.equal(st.credito, 0);
  const st2 = rh.bankState([
    { id: 1, date: '2026-01-10', minutes: 600, expires_on: '2026-07-09' },
    { id: 2, date: '2026-03-01', minutes: -120 },
    { id: 3, date: '2026-04-01', minutes: 300, expires_on: '2026-09-30' },
    { id: 4, date: '2026-08-01', minutes: -600 },
    { id: 5, date: '2026-08-10', minutes: 200, expires_on: '2027-02-09' },
  ], '2026-09-10');
  assert.equal(st2.devedor, 100); assert.equal(st2.saldo, -100);
  // a vencer em até 30 dias
  const st3 = rh.bankState([{ id: 1, date: '2026-04-01', minutes: 300, expires_on: '2026-09-30' }, { id: 2, date: '2026-05-01', minutes: 60, expires_on: null }], '2026-09-10');
  assert.equal(st3.saldo, 360); assert.equal(st3.a_vencer_min, 300); assert.equal(st3.proximo_vencimento, '2026-09-30');
  assert.equal(rh.bankState([{ id: 1, date: '2026-04-01', minutes: 300, expires_on: '2026-09-30' }], '2026-09-30').vencido, 0, 'no último dia ainda vale');
  assert.equal(rh.bankState([{ id: 1, date: '2026-04-01', minutes: 300, expires_on: '2026-09-30' }], '2026-10-01').vencido, 300);
  // no banco de verdade (datas relativas a hoje, prazo de 6 meses)
  const t0 = today();
  rh.addBankEntry(1, gestorRh, B.id, { kind: 'ajuste', direction: 'credito', hours: '10', reason: 'saldo anterior ao sistema', date: addDays(t0, -200) });
  rh.addBankEntry(1, gestorRh, B.id, { kind: 'folga', hours: '2', date: addDays(t0, -190) });
  const bk = rh.addBankEntry(1, gestorRh, B.id, { kind: 'ajuste', direction: 'credito', hours: '4', reason: 'mutirão', date: addDays(t0, -170) });
  assert.equal(bk.vencido, 480); assert.equal(bk.saldo, 240); assert.equal(bk.a_vencer_min, 240); assert.equal(bk.devedor, 0);
  // alerta: visão da empresa e cartão do resumo
  const ov = rh.bankOverview(1, gestorRh);
  assert.equal(ov.list.find((x) => x.employee_id === B.id).a_vencer_min, 240);
  assert.ok(rh.summary(1, gestorRh).banco_horas_a_vencer >= 1);
});

test('isolamento entre empresas e funcionário restrito às suas unidades', () => {
  assert.throws(() => rh.timesheet(2, outra, A.id, { mes: '2026-11' }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => rh.hourBank(2, outra, A.id), { code: 'NAO_ENCONTRADO' });
  const ent = db.prepare('SELECT id FROM hr_hour_bank WHERE employee_id = ? AND canceled_at IS NULL LIMIT 1').pluck().get(A.id);
  assert.throws(() => rh.cancelBankEntry(2, outra, ent, { reason: 'x' }), { code: 'NAO_ENCONTRADO' });
  assert.equal(rh.hourRules(2).bank_enabled, false, 'regras são por empresa');
  assert.equal(rh.bankOverview(2, outra).list.length, 0);
  // restrito à unidade A: vê a Ana, não vê o Bruno (unidade B); não muda as regras da empresa
  emp.setUserRestricted(1, admin, 8, true);
  assert.equal(rh.timesheet(1, restrito, A.id, { mes: '2026-11' }).employee.id, A.id);
  assert.throws(() => rh.timesheet(1, restrito, B.id, { mes: '2026-11' }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => rh.hourBank(1, restrito, B.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => rh.addBankEntry(1, restrito, B.id, { kind: 'folga', hours: '1' }), { code: 'NAO_ENCONTRADO' });
  const entB = db.prepare('SELECT id FROM hr_hour_bank WHERE employee_id = ? AND canceled_at IS NULL LIMIT 1').pluck().get(B.id);
  assert.throws(() => rh.cancelBankEntry(1, restrito, entB, { reason: 'x' }), { code: 'NAO_ENCONTRADO' });
  assert.deepEqual(rh.bankOverview(1, restrito).list.map((x) => x.employee_id), [A.id]);
  assert.equal(rh.summary(1, restrito).banco_horas_a_vencer, 0, 'o crédito a vencer do Bruno não aparece para ele');
  assert.throws(() => rh.saveHourRules(1, restrito, { bank_months: '3' }), { code: 'FORA_DA_UNIDADE' });
  assert.ok(rh.addBankEntry(1, restrito, A.id, { kind: 'folga', hours: '1' }).entries.length > 0, 'lança para o colaborador da unidade dele');
  assert.ok(rh.monthSummary(1, restrito, { mes: '2026-11' }).list.every((x) => x.employee_id !== B.id));
  emp.setUserRestricted(1, admin, 8, false);
});

test('rotas HTTP: regras, espelho e banco (permissões e escopo)', async () => {
  let r = await call(2, `/api/rh/ponto/espelho/${A.id}?mes=2026-11`);
  assert.equal(r.status, 403, 'rh.ver não vê o espelho');
  r = await call(3, `/api/rh/ponto/espelho/${A.id}?mes=2026-11`);
  assert.equal(r.status, 200);
  const t = await r.json();
  assert.equal(t.totais.extras_util, 105); assert.equal(t.employee.name, 'Ana Ponto');
  r = await call(6, `/api/rh/ponto/espelho/${A.id}?mes=2026-11`);
  assert.equal(r.status, 404);
  r = await call(3, '/api/rh/ponto/regras');
  assert.equal((await r.json()).rules.bank_enabled, true);
  r = await call(3, '/api/rh/ponto/regras', { method: 'PUT', body: JSON.stringify({ overtime_pct_weekday: '60' }) });
  assert.equal(r.status, 200); assert.equal((await r.json()).rules.overtime_pct_weekday, 60);
  r = await call(3, `/api/rh/banco-horas/${B.id}/lancamentos`, { method: 'POST', body: JSON.stringify({ kind: 'ajuste', direction: 'debito', hours: '1', reason: 'acerto' }) });
  assert.equal(r.status, 200); assert.equal((await r.json()).saldo, 180);
  r = await call(3, `/api/rh/banco-horas/${A.id}/apurar`, { method: 'POST', body: JSON.stringify({ mes: '2026-11' }) });
  assert.equal(r.status, 200);
  r = await call(3, '/api/rh/banco-horas');
  assert.equal(r.status, 200); assert.ok((await r.json()).list.length >= 2);
  r = await call(3, `/api/rh/banco-horas/${A.id}`);
  const bk = await r.json();
  r = await call(3, `/api/rh/banco-horas/lancamentos/${bk.entries.find((x) => !x.canceled_at).id}/cancelar`, { method: 'POST', body: JSON.stringify({ reason: 'teste' }) });
  assert.equal(r.status, 200);
  const meta = await (await call(3, '/api/rh/meta')).json();
  assert.equal(meta.hour_rules.bank_enabled, true); assert.ok(meta.rule_refs.overtime_pct_weekday);
  const metaLeitor = await (await call(2, '/api/rh/meta')).json();
  assert.equal(metaLeitor.hour_rules, null);
});
