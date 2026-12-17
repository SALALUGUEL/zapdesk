// Jurídico — cálculo de prazos processuais: dias úteis a partir da intimação (CPC arts. 219 e 224: exclui o dia
// do começo, inclui o do vencimento), sem sábados, domingos, feriados nacionais (fixos e móveis pela Páscoa),
// recesso de 20/12 a 20/01 (CPC art. 220) e feriados/suspensões locais cadastrados pela empresa; prazo em dobro.
// A data sugerida continua editável e fica registrada junto do prazo. Datas conferidas à mão no calendário.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-juridico-prazos-'));

let db, jur, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const leitor = U(2, 'agent', 1, '["juridico.ver"]');
const gestor = U(3, 'agent', 1, '["juridico.ver","juridico.gerenciar"]');
const outra = U(6, 'admin', 2);
const lion = { type: 'lion' };
const due = (start, days, double = false, local = new Map()) => jur.countDeadline({ start, days, double, local }).due_date;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  jur = await import('../src/juridico.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[2, 1], [3, 1], [6, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 2: leitor.user, 3: gestor.user, 6: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/juridico', jur.juridicoRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/juridico`;
});
after(() => server?.close());

test('Páscoa e feriados móveis (datas oficiais conhecidas)', () => {
  assert.equal(jur.easterSunday(2024), '2024-03-31');
  assert.equal(jur.easterSunday(2025), '2025-04-20');
  assert.equal(jur.easterSunday(2026), '2026-04-05');
  assert.equal(jur.easterSunday(2027), '2027-03-28');
  assert.equal(jur.easterSunday(2038), '2038-04-25');
  const h26 = jur.nationalHolidays(2026);
  assert.equal(h26.get('2026-02-16'), 'Carnaval (segunda-feira)');
  assert.equal(h26.get('2026-02-17'), 'Carnaval (terça-feira)');
  assert.equal(h26.get('2026-04-03'), 'Sexta-feira Santa');
  assert.equal(h26.get('2026-06-04'), 'Corpus Christi');
  assert.equal(h26.get('2026-04-21'), 'Tiradentes');
  assert.equal(h26.get('2026-11-20'), 'Dia Nacional de Zumbi e da Consciência Negra');
  assert.equal(h26.size, 13, '9 fixos + 4 móveis; nenhum estadual/municipal inventado');
  assert.equal(jur.nationalHolidays(2023).has('2023-11-20'), false, '20/11 é nacional só a partir de 2024 (Lei 14.759/2023)');
  assert.equal(jur.nationalHolidays(2025).get('2025-03-03'), 'Carnaval (segunda-feira)');
});

test('conta dias úteis: exclui o dia do começo, inclui o do vencimento, pula fim de semana', () => {
  assert.equal(due('2026-03-09', 1), '2026-03-10', 'segunda → terça');
  assert.equal(due('2026-03-13', 1), '2026-03-16', 'sexta → segunda');
  assert.equal(due('2026-03-14', 1), '2026-03-16', 'intimação no sábado: conta a partir de segunda');
  assert.equal(due('2026-03-09', 5), '2026-03-16');
  assert.equal(due('2026-03-09', 15), '2026-03-30');
  const r = jur.countDeadline({ start: '2026-03-13', days: 2 });
  assert.equal(r.first_day, '2026-03-16');
  assert.deepEqual(r.skipped.map((x) => x.date), ['2026-03-14', '2026-03-15']);
});

test('feriados nacionais: Tiradentes, Dia do Trabalho, Carnaval, Sexta-feira Santa, Corpus Christi, 20/11', () => {
  // contestação (15 dias úteis) intimada na sexta 17/04/2026: pula 21/04 (Tiradentes) e 01/05
  assert.equal(due('2026-04-17', 15), '2026-05-12');
  // em dobro (30 dias úteis): 02/06/2026
  assert.equal(due('2026-04-17', 15, true), '2026-06-02');
  // Carnaval 2025 (03 e 04/03): intimação na sexta 28/02/2025, 5 dias úteis → 11/03/2025
  const c = jur.countDeadline({ start: '2025-02-28', days: 5 });
  assert.equal(c.due_date, '2025-03-11');
  assert.ok(c.skipped.some((x) => x.date === '2025-03-04' && /Carnaval/.test(x.reason)));
  // Semana Santa 2026: intimação na quinta 02/04, 1 dia útil → segunda 06/04 (sexta 03/04 é feriado)
  assert.equal(due('2026-04-02', 1), '2026-04-06');
  // Corpus Christi 2026 (quinta 04/06): intimação na quarta 03/06, 1 dia → sexta 05/06
  assert.equal(due('2026-06-03', 1), '2026-06-05');
  // 20/11: 2026 (sexta) é feriado; 2023 (segunda) ainda não era nacional
  assert.equal(due('2026-11-19', 1), '2026-11-23');
  assert.equal(due('2023-11-17', 1), '2023-11-20');
});

test('recesso forense de 20/12 a 20/01 suspende a contagem (CPC art. 220)', () => {
  // intimação na terça 15/12/2026, 15 dias úteis: 3 dias em dezembro, volta em 21/01/2027 → 05/02/2027
  const r = jur.countDeadline({ start: '2026-12-15', days: 15 });
  assert.equal(r.due_date, '2027-02-05');
  assert.ok(r.skipped.some((x) => x.date === '2027-01-20' && /recesso/.test(x.reason)), '20/01 ainda é recesso');
  assert.ok(!r.skipped.some((x) => x.date === '2027-01-21'), '21/01 já conta');
  // intimação dentro do recesso: o primeiro dia contado é 21/01
  const r2 = jur.countDeadline({ start: '2026-12-28', days: 1 });
  assert.equal(r2.due_date, '2027-01-21');
  assert.equal(due('2026-12-18', 1), '2027-01-21', 'sexta 18/12: sábado, domingo e o recesso não contam');
});

test('validações do cálculo', () => {
  assert.throws(() => jur.countDeadline({ start: '', days: 5 }), { code: 'DATA_INVALIDA' });
  assert.throws(() => jur.countDeadline({ start: '2026-02-30', days: 5 }), { code: 'DATA_INVALIDA' });
  assert.throws(() => jur.countDeadline({ start: '2026-03-09', days: 0 }), { code: 'DIAS_INVALIDOS' });
  assert.throws(() => jur.countDeadline({ start: '2026-03-09', days: 2.5 }), { code: 'DIAS_INVALIDOS' });
  assert.throws(() => jur.countDeadline({ start: '2026-03-09', days: 1000 }), { code: 'DIAS_INVALIDOS' });
});

test('feriados/suspensões locais: cadastro da empresa, por comarca, arquivar em vez de apagar', () => {
  const cuiaba = jur.createCase(1, gestor, { kind: 'civel', side: 'reu', subject: 'Caso de teste local', district: 'Cuiabá', court: 'TJMT' });
  const outraComarca = jur.createCase(1, gestor, { kind: 'civel', side: 'reu', subject: 'Caso de teste outra comarca', district: 'Sinop', court: 'TJMT' });
  assert.throws(() => jur.createHoliday(1, leitor, { date: '2026-03-10', description: 'Feriado de teste' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => jur.createHoliday(1, lion, { date: '2026-03-10', description: 'Feriado de teste' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => jur.createHoliday(1, gestor, { date: '2026-03-10', end_date: '2026-03-01', description: 'Período invertido' }), { code: 'DATA_INVALIDA' });
  assert.throws(() => jur.createHoliday(1, gestor, { date: '2026-03-10' }), { code: 'SEM_DESCRICAO' });
  const h = jur.createHoliday(1, gestor, { date: '2026-03-10', description: 'Feriado municipal de teste', comarca: 'cuiaba', source: 'Portaria de teste' });
  jur.createHoliday(1, gestor, { date: '2026-03-11', end_date: '2026-03-12', kind: 'suspensao', description: 'Suspensão geral de teste' });
  // comarca: só vale para o processo de Cuiabá (sem acento e maiúsculas não importam); a suspensão geral vale para todos
  const a = jur.suggestDeadline(1, { intimacao: '2026-03-09', dias: 1, case_id: cuiaba.id });
  assert.equal(a.due_date, '2026-03-13');
  assert.deepEqual(a.local_considered.sort(), ['Feriado municipal de teste (cuiaba)', 'Suspensão geral de teste']);
  assert.match(a.warning, /confira no tribunal/i);
  assert.equal(jur.suggestDeadline(1, { intimacao: '2026-03-09', dias: 1, case_id: outraComarca.id }).due_date, '2026-03-10');
  assert.equal(jur.suggestDeadline(1, { intimacao: '2026-03-09', dias: 1 }).due_date, '2026-03-10', 'sem processo: só os gerais (o dia 10 é só de Cuiabá)');
  // outra empresa não enxerga nem usa
  assert.equal(jur.listHolidays(2, outra).length, 0);
  assert.equal(jur.suggestDeadline(2, { intimacao: '2026-03-09', dias: 1 }).due_date, '2026-03-10');
  // arquivar: precisa de motivo, deixa de valer e continua guardado
  assert.throws(() => jur.archiveHoliday(1, gestor, h.id, {}), { code: 'SEM_MOTIVO' });
  jur.archiveHoliday(1, gestor, h.id, { reason: 'Data errada' });
  assert.equal(jur.suggestDeadline(1, { intimacao: '2026-03-09', dias: 1, case_id: cuiaba.id }).due_date, '2026-03-10');
  assert.equal(jur.listHolidays(1, leitor).length, 1);
  assert.equal(jur.listHolidays(1, leitor, { arquivados: '1' }).length, 2);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'juridico.feriado_arquivado'").get());
});

test('prazo guarda a base da conta; a data sugerida continua editável', () => {
  const c = jur.createCase(1, gestor, { kind: 'civel', side: 'reu', subject: 'Caso de teste prazo calculado' });
  // sem vencimento informado: usa a sugestão
  const p1 = jur.addDeadline(1, gestor, c.id, { title: 'Contestação', intimation_date: '2026-04-17', business_days: 15 });
  assert.equal(p1.due_date, '2026-05-12');
  assert.equal(p1.suggested_due, '2026-05-12');
  assert.equal(p1.business_days, 15);
  assert.equal(p1.intimation_date, '2026-04-17');
  // com vencimento editado: vale o informado, e a sugestão fica registrada
  const p2 = jur.addDeadline(1, gestor, c.id, { title: 'Recurso em dobro', intimation_date: '2026-04-17', business_days: 15, doubled: '1', due_date: '2026-06-01' });
  assert.equal(p2.due_date, '2026-06-01');
  assert.equal(p2.suggested_due, '2026-06-02');
  assert.equal(p2.doubled, 1);
  const ev = db.prepare("SELECT body FROM legal_events WHERE case_id = ? AND body LIKE '%Recurso em dobro%'").get(c.id).body;
  assert.match(ev, /data alterada por quem lançou/);
  // sem cálculo continua como antes
  assert.equal(jur.addDeadline(1, gestor, c.id, { title: 'Manifestação', due_date: '2026-07-01' }).suggested_due, null);
  assert.throws(() => jur.addDeadline(1, gestor, c.id, { title: 'Faltou os dias', intimation_date: '2026-04-17' }), { code: 'DIAS_INVALIDOS' });
});

test('rotas: calcular (quem vê), feriados (quem gerencia cadastra)', async () => {
  const get = (u, url) => fetch(base + url, { headers: { 'x-user': String(u) } });
  const post = (u, url, body) => fetch(base + url, { method: 'POST', headers: { 'x-user': String(u), 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const r = await get(2, '/prazos/calcular?intimacao=2026-04-17&dias=15&dobro=1');
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.due_date, '2026-06-02');
  assert.equal(j.days, 30);
  assert.equal((await get(2, '/prazos/calcular?intimacao=2026-04-17&dias=abc')).status, 400);
  assert.equal((await post(2, '/feriados', { date: '2026-08-10', description: 'Feriado de teste' })).status, 403);
  const c = await post(3, '/feriados', { date: '2026-08-10', description: 'Feriado de teste' });
  assert.equal(c.status, 200);
  const { list } = await (await get(2, '/feriados?ano=2026')).json();
  assert.ok(list.some((x) => x.date === '2026-08-10'));
});
