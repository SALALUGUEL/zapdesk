// SAL BI + ACCOUNTING rodada 3 (113): faturamento e clientes por unidade no BI (unidade da fatura ou do carro da placa;
// sem filtro e sem restrito, tudo como antes; restrito só nas suas unidades), depreciação dos veículos com unidade
// (um rascunho por CNPJ × unidade, soma por CNPJ igual) e anexo .xlsx/.pdf no WhatsApp agendado (envio injetável,
// sem rede). Permissões (403/404), isolamento entre empresas e Lion bloqueado. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-bi-acc-r3-'));

let db, bi, orc, ct, emp, frota, xlsx, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = []) => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions: JSON.stringify(permissions) } });
const admin = U(1, 'admin');
const leitor = U(2, 'agent', 1, ['relatorios.ver', 'painel.ver', 'faturamento.ver']);
const semFat = U(3, 'agent', 1, ['relatorios.ver', 'painel.ver']);
const contador = U(4, 'agent', 1, ['contabil.ver', 'contabil.lancar']);
const agendador = U(5, 'agent', 1, ['relatorios.ver', 'relatorios.agendar', 'faturamento.ver']);
const outra = U(6, 'admin', 2);
const restrito = U(7, 'agent', 1, ['relatorios.ver', 'painel.ver', 'faturamento.ver']);
const lion = { type: 'lion' };
const ALL = [admin, leitor, semFat, contador, agendador, outra, restrito];
const M = { from: '2025-03-01', to: '2025-03-31' };
let u1, u2, u3, uOutra, salId, filialId, outraEnt;

const addMonths = (p, n) => { const [y, m] = p.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
const CUR = new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 7);
const P1 = addMonths(CUR, -2);
const P2 = addMonths(CUR, -1);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  bi = await import('../src/bi.js');
  orc = await import('../src/orcamento.js');
  ct = await import('../src/contabilidade.js');
  emp = await import('../src/empresas.js');
  frota = await import('../src/frota/store.js');
  await import('../src/frota/rentabilidade.js');
  xlsx = await import('../src/core/xlsx.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of ALL) {
    db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(a.user.id, a.user.name, `u${a.user.id}`, a.user.role, a.user.company_id, a.user.permissions);
  }
  salId = emp.defaultEntity(1).id;
  filialId = emp.createEntity(1, admin, { razao: 'SAL Filial Teste Ltda', fantasia: 'SAL Filial', cnpj: '11222333000181' }).id;
  outraEnt = emp.createEntity(2, outra, { razao: 'Outra Locadora Ltda', cnpj: '11444777000161' }).id;
  const ins = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
  u1 = ins("INSERT INTO units (company_id, entity_id, name, active, created_at, updated_at) VALUES (1, ?, 'Cuiabá', 1, 0, 0)", salId);
  u2 = ins("INSERT INTO units (company_id, entity_id, name, active, created_at, updated_at) VALUES (1, ?, 'Várzea Grande', 1, 0, 0)", salId);
  u3 = ins("INSERT INTO units (company_id, entity_id, name, active, created_at, updated_at) VALUES (1, ?, 'Rondonópolis', 1, 0, 0)", filialId);
  uOutra = ins("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (2, 'Filial da outra', 1, 0, 0)");
  // restrito às unidades: só Cuiabá
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (7, 1, 1, 0)').run();
  db.prepare('INSERT OR IGNORE INTO user_units (user_id, unit_id) VALUES (7, ?)').run(u1);
  // carros (placa liga fatura sem unidade à unidade do carro)
  ins("INSERT INTO fleet_vehicles (company_id, plate, category, unit_id, status, created_at, updated_at) VALUES (1, 'VGA1A11', 'Hatch', ?, 'disponivel', 0, 0)", u2);
  // faturas
  const inv = (cid, n, name, doc, issue, due, status, cents, unit, plate, paid = null) => ins(`INSERT INTO invoices (company_id, entity_id, number, customer_name, customer_doc, issue_date, due_date, status, subtotal_cents, total_cents, paid_at, data_json, html, sha256, created_at, updated_at, unit_id, plate)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', '<p>', 's', 0, 0, ?, ?)`, cid, cid === 1 ? salId : outraEnt, n, name, doc, issue, due, status, cents, cents, paid, unit, plate);
  inv(1, 1, 'Cliente A', '529.982.247-25', '2025-02-01', '2025-02-10', 'paga', 20000, u1, null, '2025-02-05'); // histórico de A em Cuiabá
  inv(1, 2, 'Cliente A', '529.982.247-25', '2025-03-05', '2025-03-10', 'paga', 100000, u1, null, '2025-03-12');
  inv(1, 3, 'Cliente B', '111.444.777-35', '2025-03-06', '2025-03-15', 'emitida', 50000, null, 'VGA1A11'); // VG pela placa
  inv(1, 4, 'Cliente C', '123.456.789-09', '2025-03-07', '2025-03-20', 'emitida', 30000, null, null);      // sem unidade
  inv(1, 5, 'Cliente D', '987.654.321-00', '2025-03-08', '2025-03-20', 'cancelada', 70000, u2, null);
  inv(2, 1, 'Cliente X', '529.982.247-25', '2025-03-05', '2025-03-10', 'emitida', 999999, uOutra, null);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = Object.fromEntries(ALL.map((a) => [a.user.id, a.user]));
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/bi', bi.biRouter({ auth, timers: false }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/bi`;
});
after(() => { server?.close(); bi?._setChannels(); });

const item = (r, key) => r.items.find((x) => x.key === key);

// ------------------------------------------------------------------ 1. BI: FATURAMENTO E CLIENTES POR UNIDADE
test('sem unidade e sem restrito: faturamento e clientes exatamente como antes', () => {
  const r = bi.indicators(1, leitor, M);
  assert.equal(item(r, 'faturado').atual, 180000, 'A + B + C (cancelada fora; outra empresa fora)');
  assert.equal(item(r, 'clientes').atual, 3);
  assert.equal(item(r, 'novos').atual, 2, 'A já tinha fatura antes');
  assert.deepEqual(bi.clientStats(1, M), bi.clientStats(1, M, null, null));
  assert.deepEqual(bi.overdueStats(1, M), bi.overdueStats(1, M, null, null));
  assert.equal(r.sem_acesso.length, 0, 'sem avisos novos sem filtro');
  const rep = orc.runReport(1, leitor, 'kpi_clientes_mensal', M);
  assert.deepEqual(rep.rows, [['2025-03', 3, 2, 1, 1 / 3, 180000, 60000]]);
  assert.doesNotMatch(rep.note, /Unidade da fatura/);
});

test('filtro por unidade: unidade da fatura, senão a do carro da placa; "novo" conta só naquela unidade', () => {
  const c = bi.indicators(1, leitor, { ...M, unit_id: u1 });
  assert.equal(item(c, 'faturado').atual, 100000);
  assert.equal(item(c, 'recebido').atual, 100000);
  assert.equal(item(c, 'clientes').atual, 1);
  assert.equal(item(c, 'novos').atual, 0, 'A já tinha fatura em Cuiabá');
  const v = bi.indicators(1, leitor, { ...M, unit_id: u2 });
  assert.equal(item(v, 'faturado').atual, 50000, 'fatura sem unidade com carro de VG');
  assert.equal(item(v, 'inadimplencia').atual, 1, 'B vencida em aberto');
  assert.equal(item(v, 'faturado').anterior, 0);
  const rep = orc.runReport(1, leitor, 'kpi_clientes', { ...M, unit_id: u2 });
  assert.deepEqual(rep.rows.map((x) => x[0]), ['Cliente B']);
  assert.match(rep.note, /Unidade da fatura/);
  const inad = orc.runReport(1, leitor, 'kpi_inadimplencia', { ...M, unit_id: u1 });
  assert.equal(inad.rows[0][2], 100000);
  assert.equal(inad.rows[0][6], 0);
});

test('relatório kpi_faturamento_unidade: por unidade, Sem unidade e Total (cliente conta uma vez)', () => {
  const rows = orc.runReport(1, leitor, 'kpi_faturamento_unidade', M).rows;
  const m = Object.fromEntries(rows.map((r) => [r[0], r]));
  assert.deepEqual(Object.keys(m).sort(), ['Cuiabá', 'Sem unidade', 'Total', 'Várzea Grande']);
  assert.deepEqual(m['Cuiabá'], ['Cuiabá', 1, 100000, 100000, 1, 0, 100000, 100000, 0, 0]);
  assert.deepEqual(m['Várzea Grande'].slice(1, 6), [1, 50000, 50000, 1, 1]);
  assert.equal(m.Total[2], 180000);
  assert.equal(m.Total[4], 3, 'clientes distintos');
  assert.equal(m.Total[5], 2, 'novos no grupo todo');
  const only = orc.runReport(1, leitor, 'kpi_faturamento_unidade', { ...M, unit_id: u2 }).rows;
  assert.deepEqual(only.map((r) => r[0]), ['Várzea Grande'], 'uma unidade: sem linha Total');
});

test('funcionário restrito: faturamento só das suas unidades; fatura sem unidade some; outra unidade = 404', () => {
  const r = bi.indicators(1, restrito, M);
  assert.equal(item(r, 'faturado').atual, 100000, 'só Cuiabá');
  assert.equal(item(r, 'clientes').atual, 1);
  assert.deepEqual(orc.runReport(1, restrito, 'kpi_faturamento_unidade', M).rows.map((x) => x[0]), ['Cuiabá']);
  assert.deepEqual(orc.runReport(1, restrito, 'kpi_clientes', M).rows.map((x) => x[0]), ['Cliente A']);
  assert.throws(() => orc.runReport(1, restrito, 'kpi_faturamento_unidade', { ...M, unit_id: u2 }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => bi.indicators(1, restrito, { ...M, unit_id: u2 }), { code: 'NAO_ENCONTRADO' });
});

test('permissões: sem "Faturamento: ver" não vê o bloco nem o relatório; Lion bloqueado; outra empresa = 404', async () => {
  const r = bi.indicators(1, semFat, M);
  assert.equal(r.items.some((x) => x.bloco === 'Faturamento e clientes'), false);
  assert.throws(() => orc.runReport(1, semFat, 'kpi_faturamento_unidade', M), { code: 'SEM_PERMISSAO' });
  assert.throws(() => orc.runReport(1, lion, 'kpi_faturamento_unidade', M));
  assert.throws(() => bi.indicators(1, lion, { ...M, unit_id: u1 }));
  assert.throws(() => orc.runReport(2, outra, 'kpi_faturamento_unidade', { ...M, unit_id: u1 }), { code: 'NAO_ENCONTRADO' });
  const o = orc.runReport(2, outra, 'kpi_faturamento_unidade', M).rows;
  assert.deepEqual(o.map((x) => [x[0], x[2]]), [['Filial da outra', 999999]], 'só as faturas da empresa 2');
  const res = await fetch(`${base}/indicadores?from=${M.from}&to=${M.to}&unit_id=${u1}`, { headers: { 'x-user': '6' } });
  assert.equal(res.status, 404);
  const ok = await fetch(`${base}/indicadores?from=${M.from}&to=${M.to}&unit_id=${u2}`, { headers: { 'x-user': '2' } });
  assert.equal(ok.status, 200);
  assert.equal(item(await ok.json(), 'faturado').atual, 50000);
});

test('meta de faturamento por unidade (realizado pela unidade da fatura)', () => {
  const g = bi.createGoal(1, admin, { month: '2025-03', indicator: 'faturamento', scope: 'unidade', scope_id: u2, target: '400,00' });
  assert.equal(g.actual, 50000);
  assert.throws(() => bi.createGoal(1, admin, { month: '2025-03', indicator: 'faturamento', scope: 'unidade', scope_id: uOutra, target: '1' }), { code: 'NAO_ENCONTRADO' });
  assert.equal(bi.listGoals(1, restrito, { month: '2025-03' }).list.some((x) => x.id === g.id), false, 'restrito não vê meta de outra unidade');
  const g1 = bi.createGoal(1, admin, { month: '2025-03', indicator: 'faturamento', scope: 'unidade', scope_id: u1, target: '1.000,00' });
  assert.equal(bi.listGoals(1, restrito, { month: '2025-03' }).list.find((x) => x.id === g1.id)?.actual, 100000, 'e vê a da sua unidade');
});

// ------------------------------------------------------------------ 2. CONTABILIDADE: DEPRECIAÇÃO POR UNIDADE
test('depreciação dos veículos: um rascunho por CNPJ × unidade, com unit_id; soma por CNPJ igual; sem unidade segue sem', () => {
  ct.seedSuggested(1, contador);
  const acc = (code) => db.prepare('SELECT id FROM acc_accounts WHERE company_id = 1 AND code = ?').pluck().get(code);
  ct.saveClosingSettings(1, contador, { veic_expense_account_id: acc('4.1.06'), veic_accum_account_id: acc('1.2.2.91'), veic_life_months: '60', veic_residual_pct: '0', veic_start: 'mes_compra' });
  const car = (plate, value, unit) => { const v = frota.createVehicle(1, admin, { plate, brand: 'Fiat', model: 'Argo', purchase: value, purchase_date: `${P1}-10` }); db.prepare('UPDATE fleet_vehicles SET unit_id = ? WHERE id = ?').run(unit, v.id); return v; };
  car('DPA1A11', '60.000,00', u1);   // 1.000,00/mês
  car('DPB2B22', '30.000,00', u2);   // 500,00/mês
  car('DPC3C33', '12.000,00', null); // 200,00/mês, sem unidade
  car('DPD4D44', '6.000,00', u3);    // 100,00/mês, unidade da filial (outro CNPJ)
  assert.throws(() => ct.generateVehicleDepreciation(1, lion, { period: P2 }));
  const dry = ct.generateVehicleDepreciation(1, contador, { period: P2, dry: '1' });
  const sal = dry.groups.filter((g) => g.entity_id === salId);
  assert.equal(sal.length, 3, 'Cuiabá, VG e sem unidade');
  assert.equal(sal.reduce((a, g) => a + g.total_cents, 0), 170000, 'soma do CNPJ igual à de antes (1.000 + 500 + 200)');
  assert.deepEqual(sal.map((g) => [g.unit_name, g.total_cents]).sort((a, b) => b[1] - a[1]), [['Cuiabá', 100000], ['Várzea Grande', 50000], [null, 20000]]);
  const fil = dry.groups.filter((g) => g.entity_id === filialId);
  assert.deepEqual(fil.map((g) => [g.unit_id, g.total_cents]), [[u3, 10000]], 'CNPJ da unidade');
  const r = ct.generateVehicleDepreciation(1, contador, { period: P2 });
  assert.equal(r.created, 4);
  const entries = db.prepare("SELECT entity_id, unit_id, total_cents, history FROM acc_entries WHERE company_id = 1 AND origin = 'depreciacao' ORDER BY total_cents DESC").all();
  assert.deepEqual(entries.map((e) => [e.entity_id, e.unit_id, e.total_cents]), [[salId, u1, 100000], [salId, u2, 50000], [salId, null, 20000], [filialId, u3, 10000]]);
  assert.match(entries[0].history, /Cuiabá/);
  assert.doesNotMatch(entries[2].history, / · /, 'sem unidade: histórico de sempre');
  assert.equal(ct.generateVehicleDepreciation(1, contador, { period: P2 }).created, 0, 'idempotente por carro e mês');
  assert.equal(ct.generateVehicleDepreciation(2, outra, { period: P2 }).groups.length, 0, 'outra empresa não vê os carros');
});

// ------------------------------------------------------------------ 3. ANEXO NO WHATSAPP AGENDADO
function fakeWa({ withFile = true, failFile = false } = {}) {
  const texts = []; const files = [];
  const wa = { connected: () => true, check: async (p) => `${p}@s.whatsapp.net`, optedOut: () => false, send: async (jid, text, opts) => { texts.push({ jid, text, opts }); } };
  if (withFile) wa.sendFile = async (jid, buf, mime, name, opts) => { if (failFile) throw new Error('falha simulada'); files.push({ jid, buf, mime, name, opts }); };
  bi._setChannels({ whatsapp: () => wa, mailReady: () => false, contact: (cid, uid) => ({ phone: `55659990000${uid}`, email: null }) }, { delayMs: 0 });
  return { texts, files };
}

test('agendamento: anexo do WhatsApp só xlsx/pdf e só com WhatsApp; sem a opção, igual a antes', () => {
  const s = bi.createSaved(1, admin, { name: 'Faturamento por unidade', report_key: 'kpi_faturamento_unidade', period: 'fixo', from: M.from, to: M.to, shared: 1 });
  assert.throws(() => bi.createSchedule(1, agendador, { saved_report_id: s.id, frequency: 'diario', hour: 8, channels: { whatsapp: 1, wa_anexo: 'zip' }, recipients: [5] }), { code: 'ANEXO_INVALIDO' });
  const mailOnly = bi.createSchedule(1, agendador, { saved_report_id: s.id, frequency: 'diario', hour: 8, channels: { email: 1, wa_anexo: 'pdf' }, recipients: [5] });
  assert.equal(mailOnly.channels.wa_anexo, undefined, 'sem WhatsApp não há anexo de WhatsApp');
  const plain = bi.createSchedule(1, agendador, { saved_report_id: s.id, frequency: 'diario', hour: 8, channels: { whatsapp: 1 }, recipients: [5] });
  assert.deepEqual(plain.channels, { email: false, whatsapp: true });
  for (const x of [mailOnly, plain]) bi.updateSchedule(1, agendador, x.id, { active: 0 });
  assert.throws(() => bi.createSchedule(1, lion, { saved_report_id: s.id, frequency: 'diario', hour: 8, channels: { whatsapp: 1, wa_anexo: 'pdf' }, recipients: [5] }));
  assert.throws(() => bi.createSchedule(1, leitor, { saved_report_id: s.id, frequency: 'diario', hour: 8, channels: { whatsapp: 1, wa_anexo: 'pdf' }, recipients: [5] }), { code: 'SEM_PERMISSAO' });
});

test('WhatsApp agendado com PDF e com Excel: arquivo por destinatário, com as permissões dele (restrito só vê Cuiabá)', async () => {
  const s = bi.listSaved(1, admin).find((x) => x.name === 'Faturamento por unidade');
  const pdf = bi.createSchedule(1, agendador, { saved_report_id: s.id, frequency: 'diario', hour: 8, channels: { whatsapp: 1, wa_anexo: 'pdf' }, recipients: [5] });
  const xl = bi.createSchedule(1, agendador, { saved_report_id: s.id, frequency: 'diario', hour: 8, channels: { whatsapp: 1, wa_anexo: 'xlsx' }, recipients: [5, 7] });
  const { texts, files } = fakeWa();
  const r1 = await bi.runScheduleNow(1, agendador, pdf.id);
  assert.equal(r1.enviados, 1);
  assert.equal(r1.anexos, 1);
  assert.equal(files[0].mime, 'application/pdf');
  assert.equal(files[0].buf.subarray(0, 5).toString(), '%PDF-');
  assert.match(files[0].name, /^faturamento_por_unidade_2025-03-01_2025-03-31\.pdf$/);
  assert.match(files[0].buf.toString('latin1'), /Cuiab/);
  assert.ok(texts.length === 1 && files[0].jid === texts[0].jid, 'texto e arquivo para a mesma pessoa');
  // 116 (auditoria de segurança): relatório não entra no histórico de conversas do atendimento
  assert.equal(texts[0].opts?.semHistorico, true, 'texto do relatório fora do histórico de conversas');
  assert.equal(files[0].opts?.semHistorico, true, 'anexo do relatório fora do histórico de conversas');
  const r2 = await bi.runScheduleNow(1, agendador, xl.id);
  assert.equal(r2.enviados, 2);
  assert.equal(r2.anexos, 2);
  const xFiles = files.filter((f) => f.mime.includes('spreadsheet'));
  assert.equal(xFiles.length, 2);
  const forRestrito = xFiles.find((f) => f.jid.includes('00007'));
  const forAgendador = xFiles.find((f) => f.jid.includes('00005'));
  assert.equal(forRestrito.buf.subarray(0, 2).toString(), 'PK');
  const flatR = JSON.stringify(xlsx.readXlsx(forRestrito.buf));
  const flatA = JSON.stringify(xlsx.readXlsx(forAgendador.buf));
  assert.match(flatR, /Cuiab/);
  assert.doesNotMatch(flatR, /rzea Grande|Sem unidade/, 'restrito só recebe as linhas das suas unidades');
  assert.match(flatA, /rzea Grande/);
  const runs = db.prepare("SELECT status, error FROM bi_schedule_runs WHERE schedule_id IN (?, ?) AND channel = 'whatsapp'").all(pdf.id, xl.id);
  assert.ok(runs.every((x) => x.status === 'enviado' && !x.error));
  for (const x of [pdf, xl]) bi.updateSchedule(1, agendador, x.id, { active: 0 });
});

test('anexo que não vai (remetente sem arquivo ou falha): o texto vai, fica "enviado" com a nota; sem a opção não chama sendFile', async () => {
  const s = bi.listSaved(1, admin).find((x) => x.name === 'Faturamento por unidade');
  const sc = bi.createSchedule(1, agendador, { saved_report_id: s.id, frequency: 'diario', hour: 8, channels: { whatsapp: 1, wa_anexo: 'xlsx' }, recipients: [5] });
  let w = fakeWa({ withFile: false });
  let r = await bi.runScheduleNow(1, agendador, sc.id);
  assert.equal(r.enviados, 1); assert.equal(r.anexos, 0); assert.equal(w.texts.length, 1);
  let last = db.prepare('SELECT status, error FROM bi_schedule_runs WHERE schedule_id = ? ORDER BY id DESC').get(sc.id);
  assert.equal(last.status, 'enviado'); assert.match(last.error, /só o texto/);
  w = fakeWa({ failFile: true });
  r = await bi.runScheduleNow(1, agendador, sc.id);
  assert.equal(r.enviados, 1); assert.equal(r.falhas, 0);
  last = db.prepare('SELECT status, error FROM bi_schedule_runs WHERE schedule_id = ? ORDER BY id DESC').get(sc.id);
  assert.equal(last.status, 'enviado'); assert.match(last.error, /anexo não enviado: falha simulada/);
  bi.updateSchedule(1, agendador, sc.id, { channels: { whatsapp: 1 } });
  w = fakeWa();
  r = await bi.runScheduleNow(1, agendador, sc.id);
  assert.equal(r.enviados, 1); assert.equal(w.files.length, 0, 'sem a opção: só o texto, como antes');
  // sem WhatsApp conectado: nada enviado, nada de "enviado"
  bi._setChannels({ whatsapp: () => null, mailReady: () => false, contact: () => ({ phone: '5565999000005' }) }, { delayMs: 0 });
  r = await bi.runScheduleNow(1, agendador, sc.id);
  assert.equal(r.enviados, 0); assert.equal(r.sem_canal, 1);
});

// 189: a chave da rodada manual era "manual:<milissegundo>"; duas rodadas no mesmo milissegundo (máquina rápida, ou relógio
// do servidor voltando) caíam na mesma chave e a segunda não enviava nada — era isto que fazia o teste acima falhar de vez
// em quando. Com o relógio PARADO, cada "Enviar agora" tem de ser uma rodada.
test('189: dois "Enviar agora" no mesmo milissegundo (relógio parado ou voltando) são duas rodadas, cada uma envia', async () => {
  const s = bi.listSaved(1, admin).find((x) => x.name === 'Faturamento por unidade');
  const sc = bi.createSchedule(1, agendador, { saved_report_id: s.id, frequency: 'diario', hour: 8, channels: { whatsapp: 1 }, recipients: [5] });
  const w = fakeWa();
  const real = Date.now; const parado = real();
  try {
    Date.now = () => parado;
    for (let i = 1; i <= 3; i++) { const r = await bi.runScheduleNow(1, agendador, sc.id); assert.equal(r.enviados, 1, `rodada ${i} com o relógio parado`); }
    Date.now = () => parado - 60000; // relógio do servidor voltou um minuto
    const r = await bi.runScheduleNow(1, agendador, sc.id); assert.equal(r.enviados, 1, 'relógio voltou: ainda é uma rodada nova');
  } finally { Date.now = real; }
  assert.equal(w.texts.length, 4);
  const chaves = db.prepare('SELECT run_key FROM bi_schedule_runs WHERE schedule_id = ? ORDER BY id').pluck().all(sc.id);
  assert.equal(new Set(chaves).size, 4, 'quatro rodadas, quatro chaves');
  assert.ok(chaves.every((k) => /^manual:\d+$/.test(k)), 'formato da chave não mudou');
  // o agendado continua sem repetir no mesmo dia (a trava que a chave existe para dar)
  const antes = w.texts.length;
  const ms = Date.UTC(2025, 5, 10, 12, 30); // 08:30 em Cuiabá: já passou das 8h
  const a1 = await bi.runSchedules({ ms, cid: 1, scheduleId: sc.id });
  const a2 = await bi.runSchedules({ ms: ms + 5 * 60000, cid: 1, scheduleId: sc.id });
  assert.equal(a1.enviados, 1); assert.equal(a2.enviados, 0, 'agendado: uma vez por dia');
  assert.equal(w.texts.length, antes + 1);
  bi.updateSchedule(1, agendador, sc.id, { active: 0 });
});

test('reportPdf: PDF válido com título, período e linhas (acentos em WinAnsi)', () => {
  const saved = { name: 'Relatório teste' };
  const r = { title: 'Faturamento por unidade', from: '2025-03-01', to: '2025-03-31', total_rows: 1, rows: [['Várzea Grande', 1, 50000]], columns: [{ label: 'Unidade', type: 'text' }, { label: 'Faturas', type: 'int' }, { label: 'Faturado', type: 'money' }] };
  const buf = bi.reportPdf(saved, r);
  assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
  const t = buf.toString('latin1');
  assert.match(t, /V\xe1rzea Grande/);
  assert.match(t, /01\/03\/2025 a 31\/03\/2025/);
});
