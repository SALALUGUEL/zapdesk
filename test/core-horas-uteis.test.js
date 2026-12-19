// SAL CORE rodada 2 (108): calendário de horas úteis compartilhado — expediente por empresa, feriados nacionais
// fixos e os da empresa na tabela do Jurídico (sem duplicar), soma/medida de horas úteis; opções (desligadas por
// padrão) no SLA do atendimento e da governança e sugestões no fiscal e nas licitações. Prova que DESLIGADO NADA
// MUDA, permissões (empresas.gerenciar, Lion bloqueado), isolamento entre empresas. Sem rede. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-core-horas-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, hu, cal, atd, chats, gov, fis, tender, store, jur, emp, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const agente = U(2);
const outra = U(4, 'admin', 2);
const lion = { type: 'lion' };
const at = (iso, hm = '12:00') => Math.floor(Date.parse(`${iso}T${hm}:00-04:00`) / 1000);
const fmt = (ts) => { const d = new Date((ts - 4 * 3600) * 1000).toISOString(); return `${d.slice(0, 10)}T${d.slice(11, 16)}`; };
const EXP = { dias: { 1: [['08:00', '12:00'], ['13:00', '18:00']], 2: [['08:00', '12:00'], ['13:00', '18:00']], 3: [['08:00', '12:00'], ['13:00', '18:00']], 4: [['08:00', '12:00'], ['13:00', '18:00']], 5: [['08:00', '12:00'], ['13:00', '18:00']] }, feriados_nacionais: true };

let relogio = Date.parse('2026-12-19T10:00:00-04:00'); // sábado
let seq = 0;
let A;
function naFila(dep) {
  const id = `5565988${String(++seq).padStart(6, '0')}@s.whatsapp.net`;
  chats.recordMessage({ chatId: id, phone: id.split('@')[0], name: `Cliente ${seq}`, incoming: true, message: { id: `m${seq}-${Date.now()}`, from_me: 0, type: 'text', body: 'oi', ts: Math.floor(relogio / 1000) } });
  const chat = chats.updateChat(id, { bot_state: null, department_id: dep, status: 'fila', assigned_to: null });
  chats.bus.emit('queued', { chat });
  return chats.getChat(id);
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  hu = await import('../src/horas-uteis.js');
  cal = await import('../src/core/horas-uteis.js');
  chats = await import('../src/chats.js');
  atd = await import('../src/atendimento-avancado.js');
  gov = await import('../src/governanca.js');
  fis = await import('../src/fiscal.js');
  tender = await import('../src/licitacoes/tender.js');
  store = await import('../src/licitacoes/store.js');
  jur = await import('../src/juridico.js');
  emp = await import('../src/empresas.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [admin, agente, outra]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `u${a.user.id}`, a.user.role, a.user.company_id);
    db.prepare("UPDATE users SET role = ?, company_id = ?, permissions = ?, presence = 'online' WHERE id = ?").run(a.user.role, a.user.company_id, a.user.permissions, a.user.id);
  }
  [A] = db.prepare('SELECT id FROM departments ORDER BY position LIMIT 1').all().map((d) => d.id);
  atd.setTestDeps({ now: () => relogio, isOpen: () => true, isConnected: () => true, notify: async () => {} });
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: agente.user, 4: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/horas-uteis', hu.horasUteisRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/horas-uteis`;
});
after(() => { server?.close(); atd?.setTestDeps(); });
const call = (method, url, user, body) => fetch(base + url, { method, headers: { 'x-user': String(user), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });

test('migração 108: coluna expediente na tabela de feriados do Jurídico (padrão 0 = só Jurídico)', () => {
  const cols = db.prepare('PRAGMA table_info(legal_holidays)').all();
  const c = cols.find((x) => x.name === 'expediente');
  assert.ok(c); assert.equal(String(c.dflt_value), '0');
  assert.equal(db.prepare("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name LIKE '%holiday%'").pluck().get(), 1, 'sem tabela duplicada');
});

test('calendário puro: não configurado = tempo corrido; expediente com almoço, fim de semana e feriado nacional', () => {
  const none = cal.makeCalendar(null);
  assert.equal(none.configured, false);
  assert.equal(none.addMinutes(at('2026-12-18', '17:00'), 120), at('2026-12-18', '19:00'));
  assert.equal(none.minutesBetween(at('2026-12-18', '17:00'), at('2026-12-21', '09:00')), 64 * 60);
  const c = cal.makeCalendar(cal.normalizeConfig(EXP));
  assert.equal(fmt(c.addMinutes(at('2026-12-18', '17:00'), 120)), '2026-12-21T09:00', 'sexta 17h + 2h úteis = segunda 9h');
  assert.equal(c.minutesBetween(at('2026-12-18', '17:00'), at('2026-12-21', '09:00')), 120);
  assert.equal(fmt(c.addMinutes(at('2026-12-21', '11:30'), 60)), '2026-12-21T13:30', 'almoço não conta');
  assert.equal(fmt(c.addMinutes(at('2026-12-24', '17:00'), 120)), '2026-12-28T09:00', 'Natal (sexta) pulado');
  assert.equal(c.isHoliday('2026-12-25'), 'Natal');
  assert.equal(c.isHoliday('2027-02-08'), null, 'Carnaval não é feriado nacional do expediente');
  const semNac = cal.makeCalendar(cal.normalizeConfig({ ...EXP, feriados_nacionais: false }));
  assert.equal(fmt(semNac.addMinutes(at('2026-12-24', '17:00'), 120)), '2026-12-25T09:00');
  assert.equal(c.addBusinessDays('2026-12-24', 1), '2026-12-28');
  assert.throws(() => cal.normalizeConfig({ dias: { 1: [['18:00', '08:00']] } }), { code: 'EXPEDIENTE_INVALIDO' });
  assert.throws(() => cal.normalizeConfig({ dias: {} }), { code: 'EXPEDIENTE_INVALIDO' });
});

test('permissões e isolamento: só empresas.gerenciar altera; Lion bloqueado; opção exige expediente salvo', async () => {
  assert.throws(() => hu.saveConfig(1, agente, EXP), { status: 403 });
  assert.throws(() => hu.saveConfig(1, lion, EXP), { status: 403 });
  assert.throws(() => hu.overview(1, lion), { status: 403 });
  assert.throws(() => hu.saveOptions(1, admin, { horas_uteis_governanca_sla: true }), { code: 'EXPEDIENTE_NAO_CONFIGURADO' });
  assert.equal((await call('PUT', '/expediente', 2, EXP)).status, 403);
  assert.equal((await call('PUT', '/expediente', 1, EXP)).status, 200);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'horas_uteis.expediente' AND company_id = 1").get());
  const o1 = await (await call('GET', '/', 1)).json();
  assert.equal(o1.configured, true);
  assert.equal(Object.values(o1.opcoes).some((x) => x.ligada), false, 'todas as opções desligadas por padrão');
  const o2 = await (await call('GET', '/', 4)).json();
  assert.equal(o2.configured, false, 'o expediente da empresa 1 não vale para a empresa 2');
  assert.equal((await call('POST', '/feriados', 4, { date: '2027-01-02', description: 'Feriado da outra' })).status, 200);
  assert.equal((await call('GET', '/feriados', 1)).status, 200);
  assert.equal((await (await call('GET', '/feriados', 1)).json()).list.length, 0, 'feriado da empresa 2 não aparece na 1');
  const f2 = db.prepare('SELECT id FROM legal_holidays WHERE company_id = 2').pluck().get();
  assert.equal((await call('POST', `/feriados/${f2}/arquivar`, 1, { reason: 'x' })).status, 404);
  const sim = await (await call('GET', '/simular?inicio=2026-12-18T17:00&minutos=120', 2)).json();
  assert.equal(sim.termina_em, '2026-12-21T09:00');
});

test('feriados da empresa na tabela do Jurídico: "só expediente" não muda os prazos processuais; "ambos" entra nos dois', () => {
  const base1 = jur.suggestDeadline(1, { intimacao: '2027-04-12', dias: 3 });
  assert.equal(base1.due_date, '2027-04-15');
  const h = hu.createCompanyHoliday(1, admin, { date: '2027-04-14', description: 'Feriado municipal de teste', source: 'Lei municipal X' });
  assert.equal(h.expediente, 2);
  assert.equal(jur.suggestDeadline(1, { intimacao: '2027-04-12', dias: 3 }).due_date, '2027-04-15', 'só expediente: prazo do Jurídico igual');
  assert.equal(jur.listHolidays(1, admin).some((x) => x.id === h.id), false, 'não aparece na lista do Jurídico');
  assert.equal(cal.calendarFor(1).isHoliday('2027-04-14'), 'Feriado municipal de teste');
  hu.archiveCompanyHoliday(1, admin, h.id, { reason: 'teste' });
  assert.equal(cal.calendarFor(1).isHoliday('2027-04-14'), null);
  const h2 = hu.createCompanyHoliday(1, admin, { date: '2027-04-14', description: 'Feriado dos dois', juridico: true });
  assert.equal(h2.expediente, 1);
  assert.equal(jur.suggestDeadline(1, { intimacao: '2027-04-12', dias: 3 }).due_date, '2027-04-16', 'vale também para o Jurídico');
  assert.equal(cal.calendarFor(1).isHoliday('2027-04-14'), 'Feriado dos dois');
  hu.archiveCompanyHoliday(1, admin, h2.id, {});
  assert.throws(() => hu.createCompanyHoliday(1, agente, { date: '2027-04-20', description: 'Nao pode' }), { status: 403 });
});

test('atendimento: opção desligada = minutos corridos (como antes); ligada = só minutos do expediente', () => {
  atd.saveRule(admin, A, { sla_first_min: 5, sla_resolve_min: 0, dist_mode: 'desligado' });
  db.prepare("UPDATE chats SET status = 'fechada', assigned_to = NULL").run();
  relogio = Date.parse('2026-12-19T10:00:00-04:00'); // sábado
  const sab = naFila(A);
  relogio += 6 * 60_000;
  hu.saveOptions(1, admin, { horas_uteis_atendimento_sla: true });
  assert.equal(atd.checkSla().filter((e) => e.chat_id === sab.id).length, 0, 'ligada: sábado não tem expediente');
  hu.saveOptions(1, admin, { horas_uteis_atendimento_sla: false });
  assert.equal(atd.checkSla().filter((e) => e.chat_id === sab.id).length, 1, 'desligada: 6 minutos corridos estouram 5 (comportamento de sempre)');
  hu.saveOptions(1, admin, { horas_uteis_atendimento_sla: true });
  relogio = Date.parse('2026-12-18T17:58:00-04:00'); // sexta
  const sex = naFila(A);
  relogio = Date.parse('2026-12-21T08:02:00-04:00'); // segunda: 2 + 2 = 4 min úteis
  assert.equal(atd.checkSla().filter((e) => e.chat_id === sex.id).length, 0);
  relogio = Date.parse('2026-12-21T08:04:00-04:00'); // 6 min úteis
  assert.equal(atd.checkSla().filter((e) => e.chat_id === sex.id).length, 1);
  hu.saveOptions(1, admin, { horas_uteis_atendimento_sla: false });
  atd.saveRule(admin, A, { sla_first_min: 0 });
});

test('governança: slaStatus igual sem calendário; com a opção, idade em horas úteis e nota avisando', () => {
  const t = at('2026-12-21', '09:00'); const desde = at('2026-12-18', '17:00'); // 64 h corridas, 2 h úteis
  assert.equal(gov.slaStatus(desde, 8, t), 'estourado');
  assert.equal(gov.slaStatus(desde, 8, t, null), 'estourado', 'cal null = como antes');
  const c = cal.calendarFor(1);
  assert.equal(gov.slaStatus(desde, 8, t, c), 'no_prazo');
  assert.equal(gov.slaStatus(desde, 2, t, c), 'vencendo');
  const off = gov.slaIndicadores(1, admin, {});
  assert.equal(off.horas_uteis, false);
  assert.match(off.nota, /Tempo corrido/);
  hu.saveOptions(1, admin, { horas_uteis_governanca_sla: true });
  const on = gov.slaIndicadores(1, admin, {});
  assert.equal(on.horas_uteis, true);
  assert.match(on.nota, /ÚTEIS/);
  hu.saveOptions(1, admin, { horas_uteis_governanca_sla: false });
  assert.match(gov.slaIndicadores(1, admin, {}).nota, /Tempo corrido/);
});

test('fiscal: vencimento em feriado ganha SUGESTÃO só com a opção; o vencimento calculado não muda', () => {
  const ent = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'SAL Teste Fiscal', '11444777000161', 0, 1, 0, 0)").run().lastInsertRowid);
  emp.addRegime(1, admin, ent, { regime: 'simples', valid_from: '2025-01-01' });
  const ob = Number(db.prepare("INSERT INTO fiscal_obligations (company_id, regime, name, periodicity, due_day, month_offset, business_rule, active, created_at, updated_at) VALUES (1, 'todos', 'Obrigação de teste', 'mensal', 2, 1, 'posterga', 1, 0, 0)").run().lastInsertRowid);
  const find = () => fis.calendarData(1, { from: '2026-10-25', days: 30 }).find((x) => x.obligation_id === ob && x.entity_id === ent && x.competence === '2026-10');
  const off = find();
  assert.equal(off.due, '2026-11-02');
  assert.equal('due_sugerido' in off || 'due_feriado' in off, false, 'desligada: item exatamente como antes');
  hu.saveOptions(1, admin, { horas_uteis_fiscal_sugestao: true });
  const on = find();
  assert.equal(on.due, '2026-11-02', 'o vencimento calculado não muda');
  assert.equal(on.due_feriado, 'Finados');
  assert.equal(on.due_sugerido, '2026-11-03');
  hu.saveOptions(1, admin, { horas_uteis_fiscal_sugestao: false });
  assert.deepEqual(find(), off);
});

test('licitações: segunda sugestão com feriados só com a opção; a sugestão de sempre não muda', () => {
  const b = store.createBid(1, admin, { organ: 'Prefeitura de Cuiabá', session_at: '2027-03-11T09:00', result_at: '2027-03-12', status: 'disputa' });
  const h = hu.createCompanyHoliday(1, admin, { date: '2027-03-09', description: 'Feriado de teste' });
  const off = tender.suggestDeadlines(1, b.id);
  assert.equal(off.suggested.impugnation_due, '2027-03-08');
  assert.equal(off.suggested_feriados, undefined);
  hu.saveOptions(1, admin, { horas_uteis_licitacoes_sugestao: true });
  const on = tender.suggestDeadlines(1, b.id);
  assert.equal(on.suggested.impugnation_due, '2027-03-08', 'a sugestão de sempre continua igual');
  assert.equal(on.suggested_feriados.impugnation_due, '2027-03-05', 'pula o feriado de 09/03');
  assert.match(on.aviso_feriados, /prevalecem/);
  hu.saveOptions(1, admin, { horas_uteis_licitacoes_sugestao: false });
  hu.archiveCompanyHoliday(1, admin, h.id, {});
  assert.deepEqual(tender.suggestDeadlines(1, b.id), off);
});
