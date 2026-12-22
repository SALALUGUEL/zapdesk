// Fiscal e tributário (Missão M16): ESTIMATIVA gerencial. Tabelas versionadas (valid_from; referência só por
// clique, marcada "conferir"), alíquota efetiva do Simples com tabela configurada, janela do RBT12, Lucro Presumido
// (PIS/COFINS mensais, IRPJ/CSLL trimestrais com adicional), troca de regime por período, Real só com dados da
// Contabilidade, fotografia rascunho → conferido (nunca "pago"), guias pagas (comprovante cifrado) e diferença,
// calendário de obrigações, simulação IBS/CBS, permissões só humanas (Lion bloqueado), isolamento, Painel e rotas.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-fiscal-'));

let db, fis, perms, dash, fat, emp, server, base, S, P, M, R;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const leitor = U(2, 'agent', 1, '["fiscal.ver"]');
const gestor = U(3, 'agent', 1, '["fiscal.ver","fiscal.gerenciar"]');
const atendente = U(5);
const outra = U(6, 'admin', 2);
const lion = { type: 'lion' };
const PDF = Buffer.from('%PDF-1.4\n% comprovante de teste\n'.repeat(20));
/** CNPJ válido a partir de 12 dígitos. */
const cnpj = (b12) => {
  const dv = (s, w) => { const r = s.split('').reduce((a, d, i) => a + Number(d) * w[i], 0) % 11; return r < 2 ? 0 : 11 - r; };
  const d1 = dv(b12, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return b12 + d1 + dv(b12 + d1, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
};
const invoice = (entity_id, issue_date, items) => fat.issueInvoice(1, admin, { entity_id, customer_doc: '529.982.247-25', customer_name: 'Cliente Fiscal', issue_date, due_date: '2099-12-31', create_fin: 0, items });
const trib = (r, key) => r.tributos.find((t) => t.key === key);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  fis = await import('../src/fiscal.js');
  perms = await import('../src/core/permissions.js');
  dash = await import('../src/lion/dashboard.js');
  fat = await import('../src/faturamento.js');
  emp = await import('../src/empresas.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[1, 1], [2, 1], [3, 1], [5, 1], [6, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  S = emp.createEntity(1, admin, { razao: 'SAL Simples Ltda', cnpj: cnpj('112223330001') }).id;
  P = emp.createEntity(1, admin, { razao: 'SAL Presumido Ltda', cnpj: cnpj('223334440001'), cidade: 'Cuiabá', uf: 'MT' }).id;
  M = emp.createEntity(1, admin, { razao: 'SAL Muda Regime Ltda', cnpj: cnpj('334445550001') }).id;
  R = emp.createEntity(1, admin, { razao: 'SAL Real Ltda', cnpj: cnpj('445556660001') }).id;
  emp.createEntity(2, outra, { razao: 'Outra Locadora Ltda', cnpj: cnpj('556667770001') });
  emp.addRegime(1, admin, S, { regime: 'simples', valid_from: '2025-01-01' });
  emp.addRegime(1, admin, P, { regime: 'presumido', valid_from: '2025-01-01' });
  emp.addRegime(1, admin, M, { regime: 'simples', valid_from: '2025-01-01' });
  emp.addRegime(1, admin, M, { regime: 'presumido', valid_from: '2026-07-01' });
  emp.addRegime(1, admin, R, { regime: 'real', valid_from: '2025-01-01' });
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  const users = { 1: admin.user, 2: leitor.user, 3: gestor.user, 5: atendente.user, 6: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/fiscal', fis.fiscalRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/fiscal`;
});
after(() => { server?.close(); });
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, body: opts.body && !(opts.body instanceof FormData) ? JSON.stringify(opts.body) : opts.body, headers: { 'x-user': String(user), ...(opts.body && !(opts.body instanceof FormData) ? { 'content-type': 'application/json' } : {}) } });

test('permissões: só pessoas (HUMAN_ONLY); o Lion não vê, não calcula nem confere; quem só vê não altera', () => {
  for (const p of ['fiscal.ver', 'fiscal.gerenciar']) {
    assert.ok(perms.PERMISSIONS[p], p);
    assert.ok(perms.HUMAN_ONLY.has(p), `${p} é HUMAN_ONLY`);
    assert.equal(perms.can(lion, p), false);
    assert.equal(perms.can(atendente, p), false);
    assert.equal(perms.can(admin, p), true);
  }
  assert.throws(() => fis.listTables(1, lion), { code: 'SEM_PERMISSAO' });
  assert.throws(() => fis.previewAssessment(1, lion, { entity_id: S, period: '2026-05' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => fis.saveAssessment(1, lion, { entity_id: S, period: '2026-05' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => fis.checkAssessment(1, lion, 1), { code: 'SEM_PERMISSAO' });
  assert.throws(() => fis.listTables(1, atendente), { code: 'SEM_PERMISSAO' });
  assert.throws(() => fis.seedReference(1, leitor), { code: 'SEM_PERMISSAO' });
  assert.throws(() => fis.registerPayment(1, leitor, {}), { code: 'SEM_PERMISSAO' });
  assert.deepEqual(fis.listTables(1, leitor), [], 'leitor vê (vazio)');
});

test('referência: NÃO entra sozinha; só por clique; idempotente; fonte legal e "conferir"; o duvidoso fica em branco', () => {
  assert.equal(fis.hasData(1), false, 'nada é semeado automaticamente');
  assert.equal(fis.listRevenueTypes(1, leitor).length, 0);
  const r = fis.seedReference(1, gestor);
  assert.equal(r.tipos, 5); assert.equal(r.tabelas, 5); assert.ok(r.obrigacoes >= 8);
  assert.deepEqual(fis.seedReference(1, gestor), { tipos: 0, tabelas: 0, obrigacoes: 0, ja_existiam: r.tipos + r.tabelas + r.obrigacoes }, 'segunda vez não duplica');
  const tables = fis.listTables(1, leitor);
  assert.ok(tables.every((t) => t.status === 'conferir' && t.source && t.reference === 1), 'tudo "a conferir", com fonte');
  const a3 = tables.find((t) => t.kind === 'simples' && t.scope === 'III');
  assert.match(a3.source, /LC 123\/2006/); assert.match(a3.source, /LC 155\/2016/);
  assert.deepEqual(a3.data.faixas.map((f) => [f.ate_cents / 100, f.aliquota, f.deduzir_cents / 100]), [[180000, 6, 0], [360000, 11.2, 9360], [720000, 13.5, 17640], [1800000, 16, 35640], [3600000, 21, 125640], [4800000, 33, 648000]]);
  assert.ok(a3.data.faixas.every((f) => f.reparticao === null), 'repartição (ISS) fica em branco para o contador');
  const pres = tables.find((t) => t.kind === 'presumido');
  assert.equal(pres.data.pis_aliquota, 0.65); assert.equal(pres.data.cofins_aliquota, 3); assert.equal(pres.data.csll_aliquota, 9);
  assert.equal(pres.data.presuncao.venda_ativo.irpj, null, 'venda de ativo: sem presunção (a definir)');
  assert.ok(!tables.some((t) => t.kind === 'iss'), 'ISS municipal não é inventado');
  const ibs = tables.find((t) => t.kind === 'ibs_cbs');
  assert.deepEqual([ibs.data.anos[0].cbs, ibs.data.anos[0].ibs], [0.9, 0.1], 'ano-teste 2026');
  assert.ok(ibs.data.anos.filter((a) => a.ano > 2026).every((a) => a.cbs == null && a.ibs == null), 'anos seguintes em branco');
  const types = fis.listRevenueTypes(1, leitor);
  assert.equal(types.find((t) => t.key === 'locacao').iss_applies, 0);
  assert.match(types.find((t) => t.key === 'locacao').note, /Súmula Vinculante 31/);
  assert.equal(types.find((t) => t.key === 'reembolso').in_gross, 0);
  assert.equal(types.find((t) => t.key === 'venda_ativo').in_gross, null, 'venda de ativo: a definir');
  assert.equal(fis.hasData(1), true);
});

test('Simples: alíquota efetiva com tabela configurada, RBT12 (meses informados) e parcela do ISS só quando preenchida', () => {
  // RBT12 de 2026-05 = 2025-05..2026-04; 10 meses × R$ 50.000 informados = R$ 500.000
  for (let i = 0; i < 10; i++) fis.saveRevenueHistory(1, gestor, { entity_id: S, period: fis.addMonths('2025-05', i), amount: '50000,00', note: 'teste' });
  invoice(S, '2026-05-10', [{ description: 'Diárias de locação', qty: 1, unit: '50000,00' }]);
  const r = fis.previewAssessment(1, leitor, { entity_id: S, period_type: 'mensal', period: '2026-05' });
  assert.equal(r.regime, 'simples');
  assert.equal(r.receita_bruta_cents, 5000000);
  assert.equal(r.rbt12.total_cents, 50000000);
  const das = trib(r, 'das');
  // (500.000 × 13,5% − 17.640) ÷ 500.000 = 9,972% → R$ 4.986,00 (sem tirar o ISS: repartição não preenchida)
  assert.equal(das.detalhe[0].faixa, 3);
  assert.equal(das.detalhe[0].efetiva, 9.972);
  assert.equal(das.valor_cents, 498600);
  assert.ok(r.warnings.some((w) => /parcela do ISS/.test(w)), 'avisa que o ISS não foi deduzido');
  assert.equal(das.vencimento, '2026-06-22', 'dia 20/06/2026 é sábado → próximo dia útil (calendário configurável)');
  // tabela configurada pelo contador: nova versão com o ISS da repartição na faixa 3
  const a3 = fis.listTables(1, leitor, { kind: 'simples' }).find((t) => t.scope === 'III');
  const faixas = a3.data.faixas.map((f, i) => ({ ...f, reparticao: i === 2 ? { iss: 32.5 } : null }));
  fis.saveTable(1, gestor, { kind: 'simples', scope: 'III', valid_from: '2019-01-01', data: { faixas }, source: 'tabela do contador (teste)' });
  const r2 = fis.previewAssessment(1, leitor, { entity_id: S, period_type: 'mensal', period: '2026-05' });
  assert.equal(trib(r2, 'das').valor_cents, 336555, '4.986,00 × (1 − 32,5%)');
  assert.ok(r2.tabelas.some((t) => t.valid_from === '2019-01-01'), 'usa a versão vigente');
});

test('RBT12: só os 12 meses anteriores; mês informado substitui as faturas; início de atividade', () => {
  const types = undefined;
  invoice(S, '2025-04-15', [{ description: 'Fora da janela (P−13)', qty: 1, unit: '999999,00' }]);
  invoice(S, '2026-04-20', [{ description: 'Dentro da janela (P−1)', qty: 1, unit: '20000,00' }]);
  invoice(S, '2025-06-20', [{ description: 'Mês informado à mão (não soma)', qty: 1, unit: '77777,00' }]);
  const r = fis.rbt12(1, S, '2026-05', { types });
  assert.equal(r.months.length, 12);
  assert.equal(r.months[0].period, '2025-05'); assert.equal(r.months[11].period, '2026-04');
  assert.equal(r.total_cents, 50000000 + 2000000, 'P−13 e o próprio mês ficam fora; 2025-06 informado vale no lugar da fatura');
  assert.equal(r.months.find((m) => m.period === '2025-06').source, 'informado');
  // início de atividade em 2026-03: média dos meses de atividade anteriores (mar: 0, abr: 20.000) × 12
  const ini = fis.rbt12(1, S, '2026-05', { activityStart: '2026-03-01' });
  assert.equal(ini.total_cents, Math.round((2000000 / 2) * 12));
  assert.match(ini.rule, /início de atividade/);
  const first = fis.rbt12(1, S, '2026-05', { activityStart: '2026-05-01', currentGross: 5000000 });
  assert.equal(first.total_cents, 60000000, '1º mês: receita do mês × 12');
});

test('Lucro Presumido: PIS/COFINS cumulativos mensais, ISS configurável por município e tipo, IRPJ/CSLL trimestrais com adicional', () => {
  const inv = invoice(P, '2026-03-05', [{ description: 'Locação mensal', qty: 1, unit: '100000,00' }, { description: 'Reembolso de multa', qty: 1, unit: '10000,00' }, { description: 'Lavagem', qty: 1, unit: '5000,00' }]);
  const items = db.prepare('SELECT id, position FROM invoice_items WHERE invoice_id = ? ORDER BY position').all(inv.id);
  assert.throws(() => fis.classifyItems(1, leitor, { item_ids: [items[1].id], revenue_type: 'reembolso' }), { code: 'SEM_PERMISSAO' });
  fis.classifyItems(1, gestor, { item_ids: [items[1].id], revenue_type: 'reembolso' });
  fis.classifyItems(1, gestor, { item_ids: [items[2].id], revenue_type: 'servicos' });
  let r = fis.previewAssessment(1, leitor, { entity_id: P, period_type: 'mensal', period: '2026-03' });
  assert.equal(r.receita_bruta_cents, 10500000, 'reembolso fora da receita bruta');
  assert.equal(r.receita_excluida_cents, 1000000);
  assert.equal(trib(r, 'pis').valor_cents, 68250, '105.000 × 0,65%');
  assert.equal(trib(r, 'cofins').valor_cents, 315000, '105.000 × 3%');
  assert.equal(trib(r, 'pis').vencimento, '2026-04-24', '25/04/2026 é sábado → antecipa');
  assert.ok(!trib(r, 'irpj'), 'IRPJ/CSLL só na apuração trimestral');
  assert.ok(r.warnings.some((w) => /ISS a definir/.test(w)), 'serviços: ISS a definir');
  // ISS: o tipo passa a ter ISS e o município ganha alíquota (dados configuráveis)
  fis.saveRevenueType(1, gestor, { key: 'servicos', iss_applies: '1' });
  r = fis.previewAssessment(1, leitor, { entity_id: P, period_type: 'mensal', period: '2026-03' });
  assert.equal(trib(r, 'iss').valor_cents, null, 'sem alíquota do município: não calcula');
  fis.saveTable(1, gestor, { kind: 'iss', scope: 'Cuiabá/MT', valid_from: '2020-01-01', data: { aliquotas: { servicos: '5' } }, source: 'teste' });
  r = fis.previewAssessment(1, leitor, { entity_id: P, period_type: 'mensal', period: '2026-03' });
  assert.equal(trib(r, 'iss').valor_cents, 25000, '5.000 × 5%; locação sem ISS');
  // trimestre: fev 200.000 + mar 105.000 → presunção 32% = 97.600; IRPJ 15% + 10% sobre (97.600 − 60.000); CSLL 9%
  invoice(P, '2026-02-10', [{ description: 'Locação de frota', qty: 1, unit: '200000,00' }]);
  const q = fis.previewAssessment(1, leitor, { entity_id: P, period_type: 'trimestral', period: '2026-T1' });
  assert.equal(trib(q, 'irpj').base_cents, 9760000);
  assert.equal(trib(q, 'irpj').valor_cents, 1464000 + 376000);
  assert.equal(trib(q, 'csll').valor_cents, 878400);
  assert.equal(trib(q, 'irpj').competence, '2026-T1');
  assert.equal(trib(q, 'irpj').vencimento, '2026-04-30', 'último dia útil de abril');
  assert.ok(trib(q, 'pis').informativo, 'PIS no trimestre é só informativo');
  assert.equal(q.total_estimado_cents, 1840000 + 878400, 'total do trimestre: só IRPJ/CSLL');
});

test('regime por período: o mesmo CNPJ muda de Simples para Presumido; regime sem cadastro não calcula', () => {
  const jun = fis.previewAssessment(1, leitor, { entity_id: M, period_type: 'mensal', period: '2026-06' });
  const ago = fis.previewAssessment(1, leitor, { entity_id: M, period_type: 'mensal', period: '2026-08' });
  assert.equal(jun.regime, 'simples'); assert.ok(trib(jun, 'das'));
  assert.equal(ago.regime, 'presumido'); assert.ok(trib(ago, 'pis') && trib(ago, 'cofins')); assert.ok(!trib(ago, 'das'));
  assert.equal(trib(ago, 'pis').valor_cents, 0, 'sem receita: zero');
  const old = fis.previewAssessment(1, leitor, { entity_id: M, period_type: 'mensal', period: '2024-06' });
  assert.equal(old.regime, null); assert.equal(old.tributos.length, 0);
  assert.ok(old.warnings.some((w) => /sem regime/i.test(w)));
  const real = fis.previewAssessment(1, leitor, { entity_id: R, period_type: 'trimestral', period: '2026-T1' });
  assert.equal(real.regime, 'real'); assert.equal(trib(real, 'irpj').valor_cents, null);
  assert.ok(real.warnings.some((w) => /não há lançamentos contábeis/.test(w)), 'Real: sem dados da Contabilidade, não estima');
  assert.throws(() => fis.previewAssessment(1, leitor, { entity_id: S, period_type: 'mensal', period: '2026-13' }), { code: 'PERIODO_INVALIDO' });
});

test('Lucro Real: só referência — IRPJ/CSLL estimados sobre o resultado da Contabilidade (M15) quando há lançamentos', async () => {
  const ct = await import('../src/contabilidade.js');
  ct.seedSuggested(1, admin);
  const acc = (code) => db.prepare('SELECT id FROM acc_accounts WHERE company_id = 1 AND code = ?').pluck().get(code);
  ct.createEntry(1, admin, { entity_id: R, date: '2026-02-10', history: 'Receita de locação (teste)', lancar: '1', lines: [{ account_id: acc('1.1.1.02'), debit: '100000,00' }, { account_id: acc('3.1.01'), credit: '100000,00' }] });
  const q = fis.previewAssessment(1, leitor, { entity_id: R, period_type: 'trimestral', period: '2026-T1' });
  assert.equal(trib(q, 'irpj').base_cents, 10000000);
  assert.equal(trib(q, 'irpj').valor_cents, 1500000 + 400000, '15% + 10% sobre (100.000 − 60.000)');
  assert.equal(trib(q, 'csll').valor_cents, 900000);
  assert.match(trib(q, 'irpj').obs, /sem LALUR/);
  assert.ok(!trib(q, 'pis'), 'PIS/COFINS não cumulativos não são estimados');
});

test('tabelas versionadas: vale a partir de; correção na mesma data guarda a anterior; conferência por pessoa', () => {
  const before = fis.tableAt(1, 'simples', 'III', '2026-08-31');
  const faixas = before.data.faixas.map((f, i) => (i === 0 ? { ...f, aliquota: 7 } : f));
  const v2 = fis.saveTable(1, gestor, { kind: 'simples', scope: 'III', valid_from: '2026-09-01', data: { faixas }, source: 'TESTE (valor fictício)' });
  assert.equal(fis.tableAt(1, 'simples', 'III', '2026-08-31').id, before.id);
  assert.equal(fis.tableAt(1, 'simples', 'III', '2026-09-01').id, v2.id);
  const fix = fis.saveTable(1, gestor, { kind: 'simples', scope: 'III', valid_from: '2026-09-01', data: { faixas: before.data.faixas } });
  assert.equal(fis.tableAt(1, 'simples', 'III', '2026-10-01').id, fix.id, 'correção vale');
  const all = fis.listTables(1, leitor, { kind: 'simples', all: '1' });
  assert.ok(all.find((t) => t.id === v2.id && !t.active && t.replaced_by_id === fix.id), 'a versão corrigida fica guardada');
  assert.equal(fis.listTables(1, leitor, { kind: 'simples' }).some((t) => t.id === v2.id), false);
  assert.equal(fix.source, 'TESTE (valor fictício)', 'mantém a fonte quando não informada');
  assert.throws(() => fis.saveTable(1, gestor, { kind: 'simples', scope: 'III', valid_from: '2026-09-01', data: { faixas: [{ ate: '100', aliquota: 1 }, { ate: '50', aliquota: 2 }] } }), { code: 'FAIXAS_FORA_DE_ORDEM' });
  assert.throws(() => fis.saveTable(1, gestor, { kind: 'presumido', valid_from: '2026-01-01', data: { pis_aliquota: '150' } }), { code: 'PERCENTUAL_INVALIDO' });
  assert.throws(() => fis.checkTable(1, gestor, v2.id), { code: 'SUBSTITUIDA' });
  assert.throws(() => fis.checkTable(1, lion, fix.id), { code: 'SEM_PERMISSAO' });
  assert.equal(fis.checkTable(1, gestor, fix.id).status, 'conferido');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'fiscal.tabela_corrigida'").get());
});

test('fotografia da apuração: rascunho → conferido por pessoa; nova substitui (guardada); nunca "pago"', () => {
  assert.throws(() => fis.saveAssessment(1, leitor, { entity_id: P, period: '2026-03' }), { code: 'SEM_PERMISSAO' });
  const a1 = fis.saveAssessment(1, gestor, { entity_id: P, period_type: 'mensal', period: '2026-03' });
  assert.equal(a1.status, 'rascunho');
  assert.equal(a1.total_cents, 68250 + 315000 + 25000);
  const a2 = fis.saveAssessment(1, gestor, { entity_id: P, period_type: 'mensal', period: '2026-03' });
  assert.equal(fis.assessmentDetail(1, leitor, a1.id).status, 'substituido');
  assert.equal(fis.assessmentDetail(1, leitor, a1.id).replaced_by_id, a2.id);
  assert.throws(() => fis.checkAssessment(1, gestor, a1.id), { code: 'SITUACAO' });
  assert.throws(() => fis.checkAssessment(1, leitor, a2.id), { code: 'SEM_PERMISSAO' });
  const ok = fis.checkAssessment(1, gestor, a2.id, { note: 'conferido com o contador' });
  assert.equal(ok.status, 'conferido'); assert.equal(ok.checked_by, 3);
  assert.throws(() => fis.checkAssessment(1, gestor, a2.id), { code: 'SITUACAO' });
  fis.saveAssessment(1, gestor, { entity_id: P, period_type: 'trimestral', period: '2026-T1' });
  assert.ok(!Object.keys(fis.ASSESS_STATUS).includes('pago'));
  assert.equal(db.prepare("SELECT COUNT(*) FROM fiscal_assessments WHERE status NOT IN ('rascunho','conferido','substituido')").pluck().get(), 0);
  assert.equal(fis.listAssessments(1, leitor).length, 2, 'lista sem as substituídas');
  assert.equal(fis.listAssessments(1, leitor, { all: '1' }).length, 3);
});

test('guias pagas: comprovante cifrado, anular só o registro (com motivo), diferença estimado × pago', () => {
  assert.throws(() => fis.registerPayment(1, gestor, { entity_id: P, tributo: 'pis', competence: '2026-03', amount: '600,00', paid_at: '2099-01-01' }), { code: 'DATA_FUTURA' });
  assert.throws(() => fis.registerPayment(1, gestor, { entity_id: P, tributo: 'xyz', competence: '2026-03', amount: '1', paid_at: '2026-04-24' }), { code: 'TRIBUTO_INVALIDO' });
  assert.throws(() => fis.registerPayment(1, gestor, { entity_id: P, tributo: 'pis', competence: '03/2026', amount: '1', paid_at: '2026-04-24' }), { code: 'COMPETENCIA' });
  assert.throws(() => fis.registerPayment(1, gestor, { entity_id: P, tributo: 'pis', competence: '2026-03', amount: '1', paid_at: '2026-04-24' }, { buffer: Buffer.from('<html>x</html>'.repeat(5)), originalname: 'x.pdf' }), { code: 'ARQUIVO_INVALIDO' });
  const g = fis.registerPayment(1, gestor, { entity_id: P, tributo: 'pis', competence: '2026-03', amount: '600,00', paid_at: '2026-04-24', doc_number: 'DARF 1' }, { buffer: PDF, originalname: 'darf.pdf' });
  assert.equal(g.has_file, true);
  const row = db.prepare('SELECT file FROM fiscal_payments WHERE id = ?').get(g.id);
  const raw = fs.readFileSync(path.join(process.env.DATA_DIR, 'fiscal', row.file));
  assert.equal(raw.includes(Buffer.from('comprovante de teste')), false, 'cifrado no disco');
  assert.deepEqual(fis.readPaymentFile(1, leitor, g.id).buffer, PDF);
  const errada = fis.registerPayment(1, gestor, { entity_id: P, tributo: 'cofins', competence: '2026-03', amount: '9999,00', paid_at: '2026-04-24' });
  assert.throws(() => fis.voidPayment(1, gestor, errada.id, {}), { code: 'SEM_MOTIVO' });
  fis.voidPayment(1, gestor, errada.id, { reason: 'lançada errada' });
  assert.ok(db.prepare('SELECT voided_at FROM fiscal_payments WHERE id = ?').get(errada.id).voided_at, 'fica guardada');
  fis.registerPayment(1, gestor, { entity_id: P, tributo: 'irpj', competence: '2026-T1', amount: '18400,00', paid_at: '2026-04-30' });
  const diff = fis.differences(1, leitor, { entity_id: P });
  const pis = diff.find((d) => d.tributo === 'pis' && d.competence === '2026-03');
  assert.equal(pis.estimado_cents, 68250); assert.equal(pis.pago_cents, 60000); assert.equal(pis.diferenca_cents, -8250);
  const cof = diff.find((d) => d.tributo === 'cofins' && d.competence === '2026-03');
  assert.equal(cof.pago_cents, 0, 'guia anulada não conta');
  const irpj = diff.find((d) => d.tributo === 'irpj' && d.competence === '2026-T1');
  assert.equal(irpj.estimado_cents, 1840000); assert.equal(irpj.diferenca_cents, 0);
  assert.ok(!diff.some((d) => d.tributo === 'pis' && d.competence === null), 'PIS informativo do trimestre não entra');
});

test('obrigações: vencimento configurável (dia útil), calendário por regime, guia registrada e Painel', () => {
  const das = { periodicity: 'mensal', due_day: 20, month_offset: 1, business_rule: 'posterga' };
  assert.equal(fis.dueDate(das, '2026-05'), '2026-06-22');
  assert.equal(fis.dueDate({ ...das, business_rule: 'antecipa' }, '2026-05'), '2026-06-19');
  assert.equal(fis.dueDate({ periodicity: 'trimestral', last_business_day: 1, month_offset: 1 }, '2026-T3'), '2026-10-30', '31/10/2026 é sábado');
  assert.equal(fis.dueDate({ periodicity: 'anual', due_day: 31, annual_month: 3 }, '2025'), '2026-03-31');
  assert.equal(fis.dueDate({ periodicity: 'mensal', due_day: null, month_offset: 1 }, '2026-05'), null, 'a definir');
  const cal = fis.calendarData(1, { from: '2026-06-15', days: 7 });
  const dasS = cal.find((c) => c.entity_id === S && c.tributo === 'das' && c.competence === '2026-05');
  assert.equal(dasS.due, '2026-06-22'); assert.equal(dasS.status, 'vencendo');
  assert.ok(!cal.some((c) => c.entity_id === P && c.tributo === 'das'), 'Presumido não tem DAS');
  assert.ok(cal.some((c) => c.status === 'a_definir'), 'obrigação sem prazo aparece como "a definir"');
  fis.registerPayment(1, gestor, { entity_id: S, tributo: 'das', competence: '2026-05', amount: '3365,55', paid_at: '2026-06-15' });
  assert.equal(fis.calendarData(1, { from: '2026-06-15', days: 7 }).find((c) => c.entity_id === S && c.tributo === 'das').status, 'guia_registrada');
  const o = fis.saveObligation(1, gestor, { regime: 'presumido', name: 'ISS Cuiabá (teste)', tributo: 'iss', periodicity: 'mensal', due_day: '10', month_offset: '1' });
  assert.equal(o.due_day, 10);
  assert.throws(() => fis.saveObligation(1, gestor, { regime: 'presumido', name: 'x', periodicity: 'mensal', due_day: '40' }), { code: 'DIA_INVALIDO' });
  assert.throws(() => fis.saveObligation(1, leitor, { regime: 'presumido', name: 'x', periodicity: 'mensal' }), { code: 'SEM_PERMISSAO' });
  const op = dash.dashboard(1, { period: '30d' }).operacao.fiscal;
  assert.ok(op && typeof op.a_conferir === 'number' && typeof op.obrigacoes_vencendo === 'number');
  assert.equal(op.a_conferir, fis.listAssessments(1, leitor, { status: 'rascunho' }).length);
  assert.match(op.nfse, /bloqueada — falta o certificado digital/); assert.doesNotMatch(op.nfse, /P-11/); // 195
  assert.equal(dash.dashboard(2, { period: '30d' }).operacao.fiscal, null, 'outra empresa sem dados: sem cartão');
});

test('Reforma IBS/CBS: simulação com a tabela (ano-teste) ou alíquotas da tela; ano sem alíquota não calcula', () => {
  const t26 = fis.simulateReform(1, leitor, { entity_id: P, ano: 2026 });
  assert.equal(t26.aliquota_total, 1);
  assert.equal(t26.simulado_cents, Math.round(t26.receita_12m_cents / 100));
  assert.equal(t26.meses.length, 12);
  const t27 = fis.simulateReform(1, leitor, { entity_id: P, ano: 2027 });
  assert.equal(t27.simulado_cents, null); assert.ok(t27.avisos.some((a) => /não preenchidas/.test(a)));
  const tela = fis.simulateReform(1, leitor, { entity_id: P, ano: 2033, cbs: '8,8', ibs: '17,7' });
  assert.equal(tela.aliquota_total, 26.5);
  assert.ok(tela.avisos[0].includes('SIMULAÇÃO'));
  assert.throws(() => fis.simulateReform(1, lion, { entity_id: P }), { code: 'SEM_PERMISSAO' });
});

test('isolamento entre empresas do sistema', () => {
  assert.deepEqual(fis.listTables(2, outra), []);
  assert.deepEqual(fis.listAssessments(2, outra), []);
  assert.deepEqual(fis.listPayments(2, outra), []);
  assert.deepEqual(fis.differences(2, outra), []);
  assert.throws(() => fis.previewAssessment(2, outra, { entity_id: P, period: '2026-03' }), { code: 'EMPRESA_INVALIDA' });
  const a = fis.listAssessments(1, leitor)[0];
  assert.throws(() => fis.assessmentDetail(2, outra, a.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => fis.checkAssessment(2, outra, a.id), { code: 'NAO_ENCONTRADO' });
  const item = db.prepare('SELECT id FROM invoice_items LIMIT 1').pluck().get();
  assert.throws(() => fis.classifyItems(2, outra, { item_ids: [item], revenue_type: 'locacao' }), { code: 'TIPO_INVALIDO' });
  fis.seedReference(2, outra);
  assert.throws(() => fis.classifyItems(2, outra, { item_ids: [item], revenue_type: 'locacao' }), { code: 'ITEM_INVALIDO' });
  assert.throws(() => fis.readPaymentFile(2, outra, 1), { code: 'NAO_ENCONTRADO' });
});

test('rotas HTTP: meta com NFS-e bloqueada (P-11), prévia, guia com comprovante, permissões', async () => {
  let res = await call(1, '/meta');
  assert.equal(res.status, 200);
  const m = await res.json();
  assert.equal(m.nfse.status, 'bloqueado'); assert.equal(m.nfse.pendencia, 'P-11');
  assert.match(m.disclaimer, /não transmite/);
  assert.equal((await call(5, '/meta')).status, 403, 'atendente sem permissão');
  res = await call(2, `/apuracao?entity_id=${P}&period_type=mensal&period=2026-03`);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).receita_bruta_cents, 10500000);
  assert.equal((await call(2, '/apuracoes', { method: 'POST', body: { entity_id: P, period: '2026-03' } })).status, 403, 'leitor não salva');
  const fd = new FormData();
  for (const [k, v] of Object.entries({ entity_id: String(P), tributo: 'cofins', competence: '2026-03', amount: '3150,00', paid_at: '2026-04-24' })) fd.append(k, v);
  fd.append('file', new Blob([PDF], { type: 'application/pdf' }), 'darf.pdf');
  res = await call(3, '/guias', { method: 'POST', body: fd });
  assert.equal(res.status, 200);
  const g = await res.json();
  res = await call(2, `/guias/${g.id}/arquivo`);
  assert.equal(res.status, 200);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), PDF);
  assert.equal((await call(6, `/guias/${g.id}/arquivo`)).status, 404, 'outra empresa não baixa');
  for (const url of ['/tabelas', '/tipos-receita', '/obrigacoes', '/calendario', '/diferencas', '/guias', '/apuracoes', '/resumo', `/reforma?entity_id=${P}&ano=2026`, `/itens?entity_id=${P}&period=2026-03`, `/empresas/${P}/config`, `/receita-historica?entity_id=${S}`]) {
    assert.equal((await call(2, url)).status, 200, url);
  }
  res = await call(3, `/empresas/${S}/config`, { method: 'PUT', body: { revenue_basis: 'caixa' } });
  assert.equal((await res.json()).revenue_basis, 'caixa');
  const caixa = fis.previewAssessment(1, leitor, { entity_id: S, period_type: 'mensal', period: '2026-05' });
  assert.equal(caixa.receita_bruta_cents, 0, 'base caixa: fatura não paga não conta');
});
