// Frente SAL TAX (migração 097): obrigações com responsável, cumprimento por competência (desfazer com motivo),
// atrasadas no calendário e aviso ao responsável uma vez só; retenções na fonte em notas de serviços tomados (regras
// cadastradas pela empresa, sem alíquota pronta; sugestão por código de serviço; base mínima e dispensa; ajuste com
// justificativa; competência pela emissão ou pelo pagamento; retido a recolher × guias; calendário; CSV),
// permissões só humanas (Lion bloqueado), isolamento entre empresas e rotas HTTP.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-tax097-'));

let db, fis, ret, emp, fin, server, base, S, P;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const leitor = U(2, 'agent', 1, '["fiscal.ver"]');
const gestor = U(3, 'agent', 1, '["fiscal.ver","fiscal.gerenciar"]');
const atendente = U(5);
const outra = U(6, 'admin', 2);
const finEditor = U(7, 'agent', 1, '["financeiro.ver","financeiro.editar"]');
const lion = { type: 'lion' };
const cnpj = (b12) => {
  const dv = (s, w) => { const r = s.split('').reduce((a, d, i) => a + Number(d) * w[i], 0) % 11; return r < 2 ? 0 : 11 - r; };
  const d1 = dv(b12, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return b12 + d1 + dv(b12 + d1, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
};
const PREST = cnpj('998887770001');
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  fis = await import('../src/fiscal.js');
  ret = await import('../src/fiscal-retencoes.js');
  emp = await import('../src/empresas.js');
  fin = await import('../src/financeiro.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[1, 1], [2, 1], [3, 1], [5, 1], [6, 2], [7, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  db.prepare(`UPDATE users SET permissions = '["fiscal.ver"]' WHERE id = 2`).run();
  db.prepare(`UPDATE users SET permissions = '["fiscal.ver","fiscal.gerenciar"]' WHERE id = 3`).run();
  S = emp.createEntity(1, admin, { razao: 'SAL Simples Ltda', cnpj: cnpj('112223330001') }).id;
  P = emp.createEntity(1, admin, { razao: 'SAL Presumido Ltda', cnpj: cnpj('223334440001'), cidade: 'Cuiabá', uf: 'MT' }).id;
  emp.createEntity(2, outra, { razao: 'Outra Locadora Ltda', cnpj: cnpj('556667770001') });
  emp.addRegime(1, admin, S, { regime: 'simples', valid_from: '2025-01-01' });
  emp.addRegime(1, admin, P, { regime: 'presumido', valid_from: '2025-01-01' });
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: leitor.user, 3: gestor.user, 5: atendente.user, 6: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/fiscal/retencoes', ret.retencoesRouter({ auth }));
  app.use('/api/fiscal', fis.fiscalRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/fiscal`;
});
after(() => { server?.close(); });

test('migrações 097 só adicionam; tributos de retenção nas guias; Lion e atendente sem acesso', () => {
  for (const t of ['fiscal_obligation_done', 'fiscal_alerts_sent', 'fiscal_wh_rules', 'fiscal_service_notes', 'fiscal_service_note_wh']) assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(t), t);
  const cols = db.prepare('PRAGMA table_info(fiscal_obligations)').all().map((c) => c.name);
  assert.ok(cols.includes('responsible_user_id') && cols.includes('alert_days'));
  assert.ok(fis.TRIBUTOS.irrf_ret && fis.TRIBUTOS.csrf_ret && fis.TRIBUTOS.iss_ret && fis.TRIBUTOS.inss_ret);
  for (const fn of [() => ret.listRules(1, lion), () => ret.saveRule(1, lion, { tributo: 'irrf', name: 'x' }), () => ret.listNotes(1, atendente),
    () => ret.saveRule(1, leitor, { tributo: 'irrf', name: 'x' }), () => fis.markObligationDone(1, lion, {}), () => ret.payable(1, lion)]) assert.throws(fn, { code: 'SEM_PERMISSAO' });
});

test('obrigação com responsável: cumprida por competência, desfazer com motivo, atrasada no calendário e aviso uma vez só', async () => {
  assert.throws(() => fis.saveObligation(1, gestor, { regime: 'simples', name: 'x', periodicity: 'mensal', responsible_user_id: 6 }), { code: 'RESPONSAVEL_INVALIDO' });
  assert.throws(() => fis.saveObligation(1, gestor, { regime: 'simples', name: 'x', periodicity: 'mensal', alert_days: '99' }), { code: 'ALERTA_INVALIDO' });
  const o = fis.saveObligation(1, gestor, { regime: 'simples', name: 'DAS (teste)', tributo: 'das', periodicity: 'mensal', due_day: '20', month_offset: '1', business_rule: 'posterga', responsible_user_id: '2', alert_days: '3' });
  assert.equal(o.responsible_name, 'U2');
  assert.equal(o.alert_days_eff, 3);
  // em 25/06/2026 o DAS de 05/2026 (venceu 22/06) está atrasado
  let cal = fis.calendarData(1, { from: '2026-06-25', days: 30, overdue_days: 45 });
  const late = cal.find((c) => c.obligation_id === o.id && c.competence === '2026-05');
  assert.equal(late.status, 'atrasada');
  assert.equal(late.responsible_user_id, 2);
  assert.ok(!fis.calendarData(1, { from: '2026-06-25', days: 30 }).some((c) => c.obligation_id === o.id && c.competence === '2026-05'), 'sem overdue_days não aparece (compatível)');
  // avisos: um "atrasada" do 05 e nada do 06 (vence 20/07, fora da antecedência de 3 dias)
  const sent = [];
  const notify = async (ids, payload) => { sent.push({ ids, payload }); };
  let r = await fis.runObligationAlerts({ from: '2026-06-25', notify });
  assert.equal(r.sent, 1);
  assert.deepEqual(sent[0].ids, [2]);
  assert.match(sent[0].payload.title, /DAS \(teste\)/);
  r = await fis.runObligationAlerts({ from: '2026-06-25', notify });
  assert.equal(r.sent, 0, 'não repete');
  r = await fis.runObligationAlerts({ from: '2026-07-17', notify });
  assert.ok(sent.some((x) => /vence em 3 dia/.test(x.payload.body)), 'aviso antes do vencimento (20/07)');
  // responsável (só fiscal.ver) marca a própria obrigação como cumprida; outra pessoa sem gerenciar não pode
  assert.throws(() => fis.markObligationDone(1, atendente, { obligation_id: o.id, entity_id: S, competence: '2026-05' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => fis.markObligationDone(1, leitor, { obligation_id: o.id, entity_id: S, competence: '05/2026' }), { code: 'COMPETENCIA' });
  fis.markObligationDone(1, leitor, { obligation_id: o.id, entity_id: S, competence: '2026-05', done_date: '2026-06-24', protocol: 'PGDAS 123' });
  assert.throws(() => fis.markObligationDone(1, gestor, { obligation_id: o.id, entity_id: S, competence: '2026-05' }), { code: 'JA_CUMPRIDA' });
  cal = fis.calendarData(1, { from: '2026-06-25', days: 30, overdue_days: 45 });
  assert.ok(!cal.some((c) => c.obligation_id === o.id && c.competence === '2026-05'), 'cumprida e vencida sai do calendário');
  cal = fis.calendarData(1, { from: '2026-06-15', days: 30 });
  assert.equal(cal.find((c) => c.obligation_id === o.id && c.competence === '2026-05').status, 'cumprida');
  const done = fis.listDone(1, leitor, {});
  assert.equal(done[0].protocol, 'PGDAS 123');
  assert.throws(() => fis.undoObligationDone(1, leitor, done[0].id, { reason: 'marcado errado' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => fis.undoObligationDone(1, gestor, done[0].id, { reason: '' }), { code: 'SEM_MOTIVO' });
  fis.undoObligationDone(1, gestor, done[0].id, { reason: 'marcado no CNPJ errado' });
  assert.equal(fis.calendarData(1, { from: '2026-06-25', days: 30, overdue_days: 45 }).find((c) => c.obligation_id === o.id && c.competence === '2026-05').status, 'atrasada');
  // Painel
  const s = fis.companySummary(1);
  assert.equal(typeof s.obrigacoes_atrasadas, 'number');
  // meta traz as pessoas que podem ver o Fiscal (para escolher o responsável)
  const m = fis.meta(1, gestor);
  assert.ok(m.users.some((x) => x.id === 2) && !m.users.some((x) => x.id === 5));
  for (const a of ['fiscal.obrigacao_cumprida', 'fiscal.obrigacao_cumprida_desfeita']) assert.ok(db.prepare('SELECT 1 FROM audit_log WHERE action = ?').get(a), a);
});

test('regras de retenção: nada pré-preenchido; incompleta não calcula; conferir; alterar desmarca', () => {
  const r0 = ret.saveRule(1, gestor, { tributo: 'irrf', name: 'IRRF — serviços profissionais' });
  assert.equal(r0.rate_ppm, null);
  assert.deepEqual(r0.missing, ['alíquota', 'competência (emissão ou pagamento)']);
  assert.throws(() => ret.checkRule(1, gestor, r0.id), { code: 'REGRA_INCOMPLETA' });
  assert.throws(() => ret.saveRule(1, gestor, { tributo: 'xpto', name: 'x' }), { code: 'TRIBUTO_INVALIDO' });
  assert.throws(() => ret.saveRule(1, gestor, { tributo: 'irrf', name: 'x', rate_pct: '0' }), { code: 'PERCENTUAL_INVALIDO' });
  const r1 = ret.saveRule(1, gestor, { id: r0.id, rate_pct: '1,5', competence_basis: 'emissao', due_day: '20', month_offset: '1', business_rule: 'antecipa', min_tax: '10,00', service_codes: '17.19, 7.10', legal_ref: 'informada pelo contador' });
  assert.equal(r1.rate_ppm, 15000);
  assert.equal(r1.service_codes, '17.19, 7.10');
  assert.deepEqual(r1.missing, []);
  assert.equal(ret.checkRule(1, gestor, r1.id).checked, true);
  assert.equal(ret.saveRule(1, gestor, { id: r1.id, rate_pct: '1,5000', note: 'só nota' }).checked, true, 'mesma alíquota e nota não desmarcam');
  assert.equal(ret.saveRule(1, gestor, { id: r1.id, rate_pct: '2' }).checked, false, 'mudar a alíquota desmarca o conferido');
  ret.saveRule(1, gestor, { id: r1.id, rate_pct: '1,5' });
  ret.saveRule(1, gestor, { tributo: 'csrf', name: 'PIS/COFINS/CSLL', rate_pct: '4,65', competence_basis: 'pagamento', due_day: '20', month_offset: '1', min_base: '100,00', responsible_user_id: '2' });
  ret.saveRule(1, gestor, { tributo: 'iss', name: 'ISS retido Cuiabá', rate_pct: '5', competence_basis: 'emissao', service_codes: '14.01' });
  assert.equal(ret.listRules(1, leitor).length, 3);
});

test('nota de serviço tomado: sugestão por código, cálculo, dispensa, base mínima, ajuste justificado, repetida, cancelamento', () => {
  const rules = ret.listRules(1, leitor);
  const irrf = rules.find((r) => r.tributo === 'irrf'); const csrf = rules.find((r) => r.tributo === 'csrf'); const iss = rules.find((r) => r.tributo === 'iss');
  const nota = { entity_id: P, supplier_doc: PREST, supplier_name: 'Escritório Contábil XYZ', number: '1001', issue_date: '2026-05-10', service_code: '17.19', gross: '2.000,00' };
  const pv = ret.previewNote(1, leitor, nota);
  assert.deepEqual(pv.suggested.map((r) => r.tributo).sort(), ['csrf', 'irrf'], 'ISS (14.01) não é sugerido para 17.19; CSRF sem códigos é sugerido');
  const pi = pv.withholdings.find((w) => w.tributo === 'irrf');
  assert.equal(pi.amount_cents, 3000, '2.000 × 1,5%');
  assert.equal(pi.competence, '2026-05');
  assert.equal(pi.due_date, '2026-06-19', 'dia 20/06/2026 é sábado → antecipa');
  const pc = pv.withholdings.find((w) => w.tributo === 'csrf');
  assert.equal(pc.amount_cents, 9300);
  assert.equal(pc.competence, null, 'pelo pagamento: aguarda a data do pagamento');
  assert.equal(pv.net_cents, 200000 - 3000 - 9300);
  assert.throws(() => ret.registerNote(1, gestor, nota), { code: 'ESCOLHA_REGRAS' });
  assert.throws(() => ret.registerNote(1, leitor, { ...nota, rule_ids: [irrf.id] }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => ret.registerNote(1, gestor, { ...nota, rule_ids: [irrf.id], overrides: { [irrf.id]: { amount: '25,00' } } }), { code: 'SEM_JUSTIFICATIVA' });
  const n = ret.registerNote(1, gestor, { ...nota, rule_ids: [irrf.id, csrf.id], overrides: { [irrf.id]: { amount: '25,00', reason: 'prestador apresentou decisão judicial' } } });
  assert.equal(n.withheld_cents, 2500 + 9300);
  assert.equal(n.net_cents, 200000 - 11800);
  assert.equal(n.withholdings.find((w) => w.tributo === 'irrf').manual, 1);
  assert.throws(() => ret.registerNote(1, gestor, { ...nota, rule_ids: [] }), { code: 'NOTA_REPETIDA' });
  // dispensa (IRRF abaixo de R$ 10) e base mínima (CSRF abaixo de R$ 100)
  const n2 = ret.registerNote(1, gestor, { ...nota, number: '1002', gross: '90,00', rule_ids: [irrf.id, csrf.id] });
  assert.deepEqual(n2.withholdings.map((w) => [w.tributo, w.status, w.amount_cents]), [['irrf', 'dispensado', 0], ['csrf', 'abaixo_base', 0]]);
  assert.equal(n2.net_cents, 9000);
  // ISS de outro código
  const n3 = ret.registerNote(1, gestor, { ...nota, number: '77', supplier_name: 'Oficina Boa', service_code: '14.01', gross: '1.000,00', rule_ids: [iss.id] });
  assert.equal(n3.withheld_cents, 5000);
  // pagamento informado: competência e vencimento das retenções "pelo pagamento"
  assert.throws(() => ret.setPaidDate(1, gestor, n.id, { paid_date: '2026-05-01' }), { code: 'DATA_INVALIDA' });
  const paid = ret.setPaidDate(1, gestor, n.id, { paid_date: '2026-06-03' });
  const wc = paid.withholdings.find((w) => w.tributo === 'csrf');
  assert.equal(wc.competence, '2026-06');
  assert.equal(wc.due_date, '2026-07-20');
  // cancelar
  assert.throws(() => ret.cancelNote(1, gestor, n3.id, { reason: '' }), { code: 'SEM_MOTIVO' });
  assert.equal(ret.cancelNote(1, gestor, n3.id, { reason: 'nota cancelada pelo prestador' }).status, 'cancelada');
  // nota ligada a pagamento a fornecedor do Financeiro
  const f = fin.createEntry(1, finEditor, { audience: 'fornecedor', doc: PREST, description: 'Honorários', amount: '1970', due_date: '2026-05-20' });
  const n4 = ret.registerNote(1, gestor, { ...nota, number: '1003', fin_entry_id: f.id, rule_ids: [irrf.id] });
  assert.equal(n4.fin_entry_id, f.id);
  const c = fin.createEntry(1, finEditor, { audience: 'cliente', doc: PREST, description: 'x', amount: '10', due_date: '2026-05-20' });
  assert.throws(() => ret.registerNote(1, gestor, { ...nota, number: '1004', fin_entry_id: c.id, rule_ids: [] }), { code: 'PAGAMENTO_INVALIDO' });
});

test('retido a recolher × guias registradas; calendário e aviso; CSV; isolamento; rotas', async () => {
  let p = ret.payableData(1, { entity_id: P, ref: '2026-06-25' });
  const irrfMay = p.find((x) => x.tributo === 'irrf' && x.competence === '2026-05');
  assert.equal(irrfMay.retido_cents, 2500 + 3000, 'nota 1001 (ajustada) + 1003; dispensada e cancelada fora');
  assert.equal(irrfMay.status, 'vencida');
  assert.equal(irrfMay.guia_tributo, 'irrf_ret');
  fis.registerPayment(1, gestor, { entity_id: P, tributo: 'irrf_ret', competence: '2026-05', amount: '30,00', paid_at: '2026-06-18' });
  p = ret.payableData(1, { entity_id: P, ref: '2026-06-25' });
  assert.equal(p.find((x) => x.tributo === 'irrf' && x.competence === '2026-05').status, 'parcial');
  fis.registerPayment(1, gestor, { entity_id: P, tributo: 'irrf_ret', competence: '2026-05', amount: '25,00', paid_at: '2026-06-18' });
  p = ret.payableData(1, { entity_id: P, ref: '2026-06-25' });
  assert.equal(p.find((x) => x.tributo === 'irrf' && x.competence === '2026-05').status, 'recolhida');
  const csrfJun = p.find((x) => x.tributo === 'csrf' && x.competence === '2026-06');
  assert.equal(csrfJun.status, 'a_recolher');
  assert.equal(csrfJun.responsible_user_id, 2);
  // calendário: CSRF de 06 vence 20/07; aparece com o responsável; aviso antes do vencimento
  const cal = fis.calendarData(1, { from: '2026-07-16', days: 10 });
  const item = cal.find((c) => c.kind === 'retencao' && c.competence === '2026-06');
  assert.ok(item, 'retenção entra no calendário');
  assert.equal(item.responsible_user_id, 2);
  const sent = [];
  await fis.runObligationAlerts({ from: '2026-07-16', notify: async (ids, payload) => { sent.push(payload); } });
  assert.ok(sent.some((x) => /retido de serviços tomados/.test(x.title)));
  // CSV
  const csv = ret.notesCsv(1, leitor, { entity_id: P, period: '2026-05' });
  assert.match(csv, /cnpj_tomador;prestador_doc/);
  assert.match(csv, /Escritório Contábil XYZ/);
  assert.match(csv, /sim: prestador apresentou decisão judicial/);
  assert.match(csv, /Cancelada/);
  // isolamento
  assert.deepEqual(ret.listRules(2, outra), []);
  assert.deepEqual(ret.listNotes(2, outra), []);
  assert.deepEqual(ret.payableData(2), []);
  const n = ret.listNotes(1, leitor)[0];
  assert.throws(() => ret.noteDetail(2, outra, n.id), { code: 'NOTA_NAO_ENCONTRADA' });
  assert.throws(() => ret.registerNote(2, outra, { entity_id: P, supplier_doc: PREST, supplier_name: 'x', number: '1', issue_date: '2026-05-10', gross: '10', rule_ids: [] }), { code: 'EMPRESA_INVALIDA' });
  assert.throws(() => ret.saveRule(2, outra, { id: ret.listRules(1, leitor)[0].id, rate_pct: '9' }), { code: 'REGRA_NAO_ENCONTRADA' });
  // HTTP
  const call = (user, url, body) => fetch(base + url, { method: body ? 'POST' : 'GET', headers: { 'x-user': String(user), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  let res = await call(2, '/retencoes/a-recolher');
  assert.equal(res.status, 200);
  res = await call(2, '/retencoes/regras', { tributo: 'irrf', name: 'x' });
  assert.equal(res.status, 403);
  res = await call(5, '/retencoes/notas');
  assert.equal(res.status, 403);
  res = await call(2, '/retencoes/notas/exportar.csv?period=2026-05');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/csv/);
  res = await call(6, `/retencoes/notas/${n.id}`);
  assert.equal(res.status, 404);
  res = await call(5, '/obrigacoes/cumprir', { obligation_id: 1, entity_id: S, competence: '2026-05' });
  assert.equal(res.status, 403);
  res = await call(2, '/calendario?days=30');
  assert.equal(res.status, 200);
});
