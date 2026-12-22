// Frente 139 — SAL BI r2: DRE gerencial mês a mês, TCO por carro (vida toda), aging de contas a pagar por faixa,
// PDF do relatório do hub (cabeçalho de critérios) e favoritos (reaproveitam os Relatórios salvos).
// Permissões (403/404), escopo de unidade do funcionário restrito, isolamento entre empresas e o Lion de fora.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fixarRelogio } from './apoio-relogio.js';

// 189: RELÓGIO FIXO (test/apoio-relogio.js). O favorito "de 1º de janeiro até hoje" é reconhecido como "ano atual" — mas
// em janeiro esse mesmo intervalo também é "mês atual" (a plataforma escolhe o mês) e o teste falhava o mês inteiro.
fixarRelogio('2026-12-22T10:00:00-04:00');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-bi139-'));

let db, orc, bi, r2, des, pdfLib, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const ctb = U(2, 'agent', 1, '["relatorios.ver","contabil.ver","financeiro.ver"]');
const semCtb = U(3, 'agent', 1, '["relatorios.ver","financeiro.ver"]');
const frotaFin = U(5, 'agent', 1, '["relatorios.ver","financeiro.ver","frota.ver","contabil.ver"]');
const soCtb = U(6, 'agent', 1, '["relatorios.ver","contabil.ver"]'); // sem painel/financeiro: não vê custos da frota
const restrito = U(7, 'agent', 1, '["relatorios.ver","financeiro.ver","frota.ver","contabil.ver"]');
const outra = U(4, 'admin', 2);
const lion = { type: 'lion' };
let ent; let u1; let u2; let uOutra; let rec; let desp; let caixa; let v1; let v2;
const Q = { from: '2026-01-01', to: '2026-03-31' };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  orc = await import('../src/orcamento.js');
  bi = await import('../src/bi.js');
  r2 = await import('../src/bi-gerencial.js');
  des = await import('../src/frota/desmobilizacao.js');
  pdfLib = await import('../src/bi-pdf.js');
  const ctbMod = await import('../src/contabilidade.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[1, 1], [2, 1], [3, 1], [4, 2], [5, 1], [6, 1], [7, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  ent = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, active, is_default, created_at, updated_at) VALUES (1, 'SAL Locadora LTDA', 'SAL Cuiabá', '11222333000181', 1, 0, 0, 0)").run().lastInsertRowid);
  db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, active, is_default, created_at, updated_at) VALUES (2, 'Outra LTDA', 'Outra', '11444777000161', 1, 0, 0, 0)").run();
  u1 = Number(db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Cuiabá Centro', 1, 0, 0)").run().lastInsertRowid);
  u2 = Number(db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Várzea Grande', 1, 0, 0)").run().lastInsertRowid);
  uOutra = Number(db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (2, 'Unidade da outra', 1, 0, 0)").run().lastInsertRowid);
  // restrito à unidade 1
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (7, 1, 1, 0)').run();
  db.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (7, ?)').run(u1);

  // contabilidade: plano sugerido + lançamentos lançados em jan, fev e mar (um sem unidade, outros com unidade)
  ctbMod.seedSuggested(1, admin);
  const acc = (type) => db.prepare('SELECT id FROM acc_accounts WHERE company_id = 1 AND type = ? AND analytic = 1 AND active = 1 ORDER BY code LIMIT 1').pluck().get(type);
  rec = acc('receita'); desp = acc('despesa'); caixa = acc('ativo');
  const lanca = (date, conta, valor, lado, unit) => {
    const lines = lado === 'receita' ? [{ account_id: caixa, debit_cents: valor }, { account_id: conta, credit_cents: valor }] : [{ account_id: conta, debit_cents: valor }, { account_id: caixa, credit_cents: valor }];
    const e = ctbMod.createEntry(1, admin, { date, history: `Teste ${date}`, lines, lancar: '1', entity_id: ent });
    if (unit) db.prepare('UPDATE acc_entries SET unit_id = ? WHERE id = ?').run(unit, e.id);
  };
  lanca('2026-01-10', rec, 1000000, 'receita', u1);
  lanca('2026-01-15', desp, 300000, 'despesa', u1);
  lanca('2026-02-10', rec, 500000, 'receita', u2);
  lanca('2026-03-05', rec, 200000, 'receita', null);
  lanca('2026-03-20', desp, 100000, 'despesa', u2);

  // frota: dois carros (unidade 1 e 2) com compra, valor de mercado, manutenção e documentos com valor
  const ins = db.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, status, unit_id, purchase_cents, purchase_date, market_cents, market_date, market_source, created_at, updated_at) VALUES (1, ?, 'Fiat', 'Mobi', 'disponivel', ?, ?, '2025-01-01', ?, '2026-12-01', 'FIPE', 0, 0)");
  v1 = Number(ins.run('QBC1D23', u1, 6000000, 4800000).lastInsertRowid);
  v2 = Number(ins.run('RTA2B34', u2, 7000000, null).lastInsertRowid);
  db.prepare("INSERT INTO fleet_services (company_id, vehicle_id, kind, date, cost_cents, status, created_at, updated_at) VALUES (1, ?, 'revisao', '2026-06-10', 85000, 'feita', 0, 0)").run(v1);
  // 149: seguro e IPVA entram no custo pelos documentos (aqui, documentos antigos: seguro pela emissão→vencimento, IPVA sem vigência no mês da emissão)
  db.prepare("INSERT INTO fleet_vehicle_docs (company_id, vehicle_id, kind, amount_cents, status, issued_date, due_date, created_at, updated_at) VALUES (1, ?, 'ipva', 240000, 'ativo', '2025-03-10', '2025-03-31', 0, 0), (1, ?, 'seguro', 310000, 'substituido', '2025-01-01', '2025-12-31', 0, 0), (1, ?, 'crlv', 15000, 'cancelado', '2025-02-01', NULL, 0, 0)").run(v1, v1, v1);
  // outra empresa: carro que não pode aparecer
  db.prepare("INSERT INTO fleet_vehicles (company_id, plate, status, purchase_cents, created_at, updated_at) VALUES (2, 'ZZZ9Z99', 'disponivel', 100, 0, 0)").run();

  // contas a pagar em aberto: faixas diferentes, unidades diferentes; uma paga e uma cancelada (não entram)
  const cp = db.prepare("INSERT INTO fin_entries (company_id, audience, doc, name, description, amount_cents, due_date, status, unit_id, source, created_at, updated_at) VALUES (?, 'fornecedor', ?, ?, 'NF', ?, ?, ?, ?, 'manual', 0, 0)");
  cp.run(1, '11222333000181', 'Oficina Pantanal', 100000, '2099-01-10', 'aberto', u1); // a vencer
  cp.run(1, '11222333000181', 'Oficina Pantanal', 20000, '2026-03-20', 'aberto', u1); // 11 dias até 31/03
  cp.run(1, '11222333000181', 'Oficina Pantanal', 30000, '2026-01-15', 'aberto', u1); // 75 dias
  cp.run(1, '11444777000161', 'Auto Peças', 40000, '2025-11-01', 'aberto', u2); // > 90
  cp.run(1, '11444777000161', 'Auto Peças', 50000, null, 'aberto', null); // sem vencimento → a vencer, sem unidade
  cp.run(1, '11444777000161', 'Auto Peças', 999999, '2026-01-01', 'pago', u2);
  cp.run(1, '11444777000161', 'Auto Peças', 888888, '2026-01-01', 'cancelado', u2);
  cp.run(2, '19131243000197', 'Fornecedor da outra', 777777, '2026-01-01', 'aberto', uOutra);

  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: ctb.user, 3: semCtb.user, 4: outra.user, 5: frotaFin.user, 6: soCtb.user, 7: restrito.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/orcamento', orc.orcamentoRouter({ auth }));
  app.use('/api/relatorios', r2.relatoriosR2Router({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); });
const get = (user, url) => fetch(base + url, { headers: { 'x-user': String(user) } });
const post = (user, url, body) => fetch(base + url, { method: 'POST', headers: { 'x-user': String(user), 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
const col = (r, label) => r.columns.findIndex((c) => c.label === label);

// ------------------------------------------------------------------ DRE mês a mês
test('DRE mês a mês: uma coluna por mês, Total e % da receita; resultado bate com o DRE do período', () => {
  const r = orc.runReport(1, ctb, 'dre_mensal', Q);
  assert.deepEqual(r.columns.map((c) => c.label), ['Código', 'Descrição', 'jan/26', 'fev/26', 'mar/26', 'Total', '% da receita']);
  assert.equal(r.columns[2].type, 'money');
  const receitas = r.rows.find((x) => x[1] === 'Receitas (líquidas das deduções)');
  assert.deepEqual(receitas.slice(2, 6), [1000000, 500000, 200000, 1700000]);
  assert.equal(receitas[6], 1);
  const res = r.rows.find((x) => x[1] === '= Resultado do período');
  assert.deepEqual(res.slice(2, 6), [700000, 500000, 100000, 1300000]);
  assert.ok(Math.abs(res[6] - 1300000 / 1700000) < 1e-9);
  // mesmo total do DRE gerencial do período (mesma classificação, nada inventado)
  const dre = orc.runReport(1, ctb, 'dre', Q);
  assert.equal(dre.rows.find((x) => x[1] === '= Resultado do período')[2], 1300000);
  assert.equal(r.kpis.find((k) => k.label === 'Receitas').value, 1700000);
  assert.equal(r.chart_series.series.length, 3);
  assert.deepEqual(r.chart_series.rotulos, ['jan/26', 'fev/26', 'mar/26']);
});

test('DRE mês a mês: filtro de unidade, restrito só vê as suas unidades, unidade fora do escopo = 404', () => {
  const r = orc.runReport(1, ctb, 'dre_mensal', { ...Q, unit_id: String(u2) });
  assert.deepEqual(r.rows.find((x) => x[1] === '= Resultado do período').slice(2, 6), [0, 500000, -100000, 400000]);
  const rr = orc.runReport(1, restrito, 'dre_mensal', Q); // só a unidade 1 (sem o lançamento sem unidade)
  assert.deepEqual(rr.rows.find((x) => x[1] === '= Resultado do período').slice(2, 6), [700000, 0, 0, 700000]);
  assert.throws(() => orc.runReport(1, restrito, 'dre_mensal', { ...Q, unit_id: String(u2) }), { status: 404 });
  assert.throws(() => orc.runReport(1, ctb, 'dre_mensal', { ...Q, unit_id: String(uOutra) }), { status: 404 });
});

test('DRE mês a mês: no máximo 24 meses; sem contabil.ver = 403; Lion não vê; outra empresa não vê os números', () => {
  assert.throws(() => orc.runReport(1, ctb, 'dre_mensal', { from: '2024-01-01', to: '2026-03-31' }), { code: 'PERIODO_LONGO' });
  assert.throws(() => orc.runReport(1, semCtb, 'dre_mensal', Q), { status: 403 });
  assert.ok(!orc.listReports(1, semCtb).some((x) => x.key === 'dre_mensal'));
  assert.throws(() => orc.runReport(1, lion, 'dre_mensal', Q), { status: 403 });
  const o = orc.runReport(2, outra, 'dre_mensal', Q);
  assert.equal(o.rows.find((x) => x[1] === '= Resultado do período')[5], 0);
});

// ------------------------------------------------------------------ TCO
test('TCO por carro: mesmo cálculo da ficha do carro, quebra por custo, seguro e IPVA pelos documentos (149) e linha Total', () => {
  const r = orc.runReport(1, frotaFin, 'tco_frota', Q);
  const row = r.rows.find((x) => x[0] === 'QBC1D23');
  const t = des.tco(1, frotaFin, v1, { series: false });
  assert.equal(row[col(r, 'TCO')], t.tco_cents);
  assert.equal(row[col(r, 'Depreciação')], 6000000 - 4800000);
  assert.equal(row[col(r, 'Manutenção e pneus')], 85000);
  assert.equal(row[col(r, 'Seguro (documentos do carro)')], 310000); // substituído conta (ano anterior)
  assert.equal(row[col(r, 'IPVA e licenciamento (documentos do carro)')], 240000); // CRLV cancelado não conta
  assert.equal(row[col(r, 'Custos de operação')], 85000 + 310000 + 240000, '149: seguro e IPVA entram nos custos de operação');
  assert.equal(row[col(r, 'TCO')], row[col(r, 'Depreciação')] + row[col(r, 'Custos de operação')]);
  const semMercado = r.rows.find((x) => x[0] === 'RTA2B34');
  assert.equal(semMercado[col(r, 'TCO')], null);
  assert.match(semMercado[col(r, 'Falta informar')], /valor de mercado/);
  const tot = r.rows.at(-1);
  assert.equal(tot[0], 'Total');
  assert.equal(tot[col(r, 'TCO')], t.tco_cents);
  assert.ok(!r.rows.some((x) => x[0] === 'ZZZ9Z99'), 'carro de outra empresa não aparece');
  assert.equal(r.kpis[0].value, 2);
});

test('TCO: precisa do painel ou do financeiro (e frota.ver); restrito só vê os carros das suas unidades', () => {
  assert.ok(!orc.listReports(1, soCtb).some((x) => x.key === 'tco_frota'));
  assert.throws(() => orc.runReport(1, soCtb, 'tco_frota', Q), { status: 403 });
  // frota.ver faz parte do padrão de todo funcionário; o requisito extra é conferido pelo hub (requires)
  const def = orc.REPORTS.find((x) => x.key === 'tco_frota');
  assert.deepEqual(def.requires, ['frota.ver']);
  const rr = orc.runReport(1, restrito, 'tco_frota', Q);
  assert.deepEqual(rr.rows.map((x) => x[0]), ['QBC1D23']);
  assert.throws(() => orc.runReport(1, restrito, 'tco_frota', { ...Q, unit_id: String(u2) }), { status: 404 });
  assert.deepEqual(orc.runReport(1, frotaFin, 'tco_frota', { ...Q, unit_id: String(u2) }).rows.map((x) => x[0]), ['RTA2B34']);
  assert.throws(() => orc.runReport(1, lion, 'tco_frota', Q), { status: 403 });
});

// ------------------------------------------------------------------ aging
test('Aging de contas a pagar: faixas, fornecedor × unidade, só em aberto, isolado por empresa', () => {
  const r = orc.runReport(1, ctb, 'aging_pagar', Q); // posição em 31/03/2026
  const ofi = r.rows.find((x) => x[0] === 'Oficina Pantanal');
  assert.equal(ofi[2], 'Cuiabá Centro');
  assert.deepEqual(ofi.slice(3, 8), [100000, 20000, 0, 30000, 0]);
  assert.equal(ofi[col(r, 'Vencido')], 50000);
  assert.equal(ofi[col(r, 'Maior atraso (dias)')], 75);
  const ap = r.rows.filter((x) => x[0] === 'Auto Peças');
  assert.equal(ap.length, 2, 'Auto Peças aparece por unidade (Várzea Grande e Sem unidade)');
  assert.equal(ap.find((x) => x[2] === 'Várzea Grande')[7], 40000);
  assert.equal(ap.find((x) => x[2] === 'Sem unidade')[3], 50000);
  const tot = r.rows.at(-1);
  assert.equal(tot[0], 'Total');
  assert.equal(tot[col(r, 'Total em aberto')], 240000);
  assert.deepEqual(r.chart.map((c) => c.value), [150000, 20000, 0, 30000, 40000]);
  assert.equal(orc.runReport(2, outra, 'aging_pagar', Q).rows[0][col(r, 'Total em aberto')], 777777);
});

test('Aging: restrito só as suas unidades (sem unidade não aparece); unidade de fora = 404; sem financeiro = 403', () => {
  const rr = orc.runReport(1, restrito, 'aging_pagar', Q);
  assert.deepEqual(rr.rows.map((x) => `${x[0]}|${x[2]}`), ['Oficina Pantanal|Cuiabá Centro']);
  assert.throws(() => orc.runReport(1, restrito, 'aging_pagar', { ...Q, unit_id: String(u2) }), { status: 404 });
  assert.throws(() => orc.runReport(1, soCtb, 'aging_pagar', Q), { status: 403 });
});

// ------------------------------------------------------------------ PDF
test('PDF do hub: abre no navegador, com título, critérios e tabela; permissões iguais às do relatório', async () => {
  const r = await get(2, `/api/orcamento/relatorios/aging_pagar/exportar.pdf?from=${Q.from}&to=${Q.to}&unit_id=${u1}&cabecalho=1`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.match(r.headers.get('content-disposition'), /^inline; filename="aging_pagar_2026-01-01_2026-03-31\.pdf"/);
  const buf = Buffer.from(await r.arrayBuffer());
  assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
  const txt = buf.toString('latin1');
  assert.match(txt, /Aging de contas a pagar/);
  assert.match(txt, /Unidade: Cuiab\xe1 Centro/);
  assert.match(txt, /Gerado por: U2/);
  assert.match(txt, /Oficina Pantanal/);
  assert.match(txt, /p\xe1gina 1 de 1/);
  assert.ok(/MediaBox \[0 0 841\.89 595\.28\]/.test(txt), 'A4 deitado');
  // DRE mês a mês também (colunas dinâmicas)
  const d = await get(2, `/api/orcamento/relatorios/dre_mensal/exportar.pdf?from=${Q.from}&to=${Q.to}`);
  assert.equal(d.status, 200);
  assert.match(Buffer.from(await d.arrayBuffer()).toString('latin1'), /\(jan\/26 \\\(R\$\\\)\)/);
  assert.equal((await get(3, `/api/orcamento/relatorios/dre_mensal/exportar.pdf?from=${Q.from}&to=${Q.to}`)).status, 403);
  assert.equal((await get(7, `/api/orcamento/relatorios/aging_pagar/exportar.pdf?unit_id=${u2}`)).status, 404);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'relatorios.exportado' AND detail LIKE '%\"formato\":\"pdf\"%'").get(), 'exportação em PDF auditada');
});

test('PDF: muitas linhas quebram página repetindo o cabeçalho; texto longo é cortado e números não', () => {
  const rows = Array.from({ length: 120 }, (_, i) => [`Fornecedor com nome bem comprido número ${i} `.repeat(3), '1.234,56']);
  const out = pdfLib.buildTablePdf({ title: 'Teste', criterios: [['Período', '01/01/2026 a 31/01/2026']], columns: [{ label: 'Nome', type: 'text' }, { label: 'Valor (R$)', type: 'money' }], rows, footer: 'SAL' });
  assert.ok(out.pages >= 2);
  const txt = out.buffer.toString('latin1');
  assert.equal((txt.match(/\(Valor \(R\$\)\)/g) || txt.match(/Valor \\\(R\$\\\)/g) || []).length, out.pages, 'cabeçalho repetido em cada página');
  assert.equal((txt.match(/1\.234,56/g) || []).length, 120);
  assert.ok(pdfLib.fitText('x'.repeat(500), 8, 100).endsWith('…'));
});

// ------------------------------------------------------------------ favoritos
test('Favoritos: favoritar guarda filtros (período pronto acompanha o calendário), lista, não duplica e desfavorita', async () => {
  const t = bi.today();
  const ano = { from: `${t.slice(0, 4)}-01-01`, to: t };
  let r = await post(2, '/api/relatorios/favoritos', { report_key: 'aging_pagar', name: 'Aging Centro', ...ano, unit_id: String(u1) });
  assert.equal(r.status, 200);
  const f = await r.json();
  assert.equal(f.period, 'ano_atual');
  assert.equal(f.unit_id, u1);
  r = await post(2, '/api/relatorios/favoritos', { report_key: 'aging_pagar', name: 'De novo', ...ano, unit_id: String(u1) });
  assert.equal((await r.json()).already, true);
  const fixo = await (await post(2, '/api/relatorios/favoritos', { report_key: 'dre_mensal', ...Q })).json();
  assert.equal(fixo.period, 'fixo');
  assert.equal(fixo.name, 'DRE gerencial comparativo mês a mês (lançamentos contábeis)');
  const list = (await (await get(2, '/api/relatorios/favoritos')).json()).list;
  assert.deepEqual(list.map((x) => x.name).sort(), ['Aging Centro', 'DRE gerencial comparativo mês a mês (lançamentos contábeis)']);
  // reaproveita os Relatórios salvos: aparece lá com a estrela e roda com a unidade guardada
  const saved = bi.listSaved(1, ctb).find((s) => s.id === f.id);
  assert.equal(saved.favorite, true);
  assert.equal(saved.config.unit_id, u1);
  const run = bi.runSaved(1, ctb, f.id);
  assert.ok(run.rows.every((x) => x[2] === 'Cuiabá Centro' || x[0] === 'Total'));
  // outra pessoa não vê nem tira o favorito alheio
  assert.equal((await (await get(5, '/api/relatorios/favoritos')).json()).list.length, 0);
  assert.equal((await post(5, `/api/relatorios/favoritos/${f.id}/remover`)).status, 404);
  assert.equal((await post(4, `/api/relatorios/favoritos/${f.id}/remover`)).status, 404);
  r = await post(2, `/api/relatorios/favoritos/${f.id}/remover`);
  assert.equal(r.status, 200);
  assert.ok(!(await (await get(2, '/api/relatorios/favoritos')).json()).list.some((x) => x.id === f.id));
  assert.ok(bi.listSaved(1, ctb).some((s) => s.id === f.id && !s.favorite), 'continua em Relatórios salvos');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'bi.relatorio_favoritado'").get());
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'bi.relatorio_desfavoritado'").get());
});

test('Favoritos: permissão do relatório, escopo de unidade e Lion', async () => {
  assert.equal((await post(3, '/api/relatorios/favoritos', { report_key: 'dre_mensal', ...Q })).status, 403);
  assert.equal((await post(6, '/api/relatorios/favoritos', { report_key: 'tco_frota', ...Q })).status, 403);
  assert.equal((await post(6, '/api/relatorios/favoritos', { report_key: 'aging_pagar', ...Q })).status, 403);
  assert.equal((await post(2, '/api/relatorios/favoritos', { report_key: 'nao_existe', ...Q })).status, 404);
  assert.equal((await post(7, '/api/relatorios/favoritos', { report_key: 'aging_pagar', ...Q, unit_id: String(u2) })).status, 404);
  assert.equal((await post(2, '/api/relatorios/favoritos', { report_key: 'aging_pagar', ...Q, unit_id: String(uOutra) })).status, 404);
  assert.throws(() => r2.addFavorite(1, lion, { report_key: 'aging_pagar' }), { status: 403 });
  assert.throws(() => r2.listFavorites(1, lion), { status: 403 });
  assert.equal((await get(9, '/api/relatorios/favoritos')).status, 401);
});

test('Página: hub tem PDF e ⭐ Favoritar; CSS próprio ligado depois do ds.css com cache-busting', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const js = fs.readFileSync(path.join(root, 'public/orcamento.js'), 'utf8');
  assert.match(js, /exportar\.pdf\?/);
  assert.match(js, /data-orc="fav-rel"/);
  assert.match(js, /\/api\/relatorios\/favoritos/);
  const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.ok(html.indexOf('href="/css/bi-gerencial.css"') > html.indexOf('href="/css/ds.css"'));
  assert.match(fs.readFileSync(path.join(root, 'src/server.js'), 'utf8'), /\.replace\('href="\/css\/bi-gerencial\.css"', `href="\/css\/bi-gerencial\.css\?v=\$\{BUILD\}"`\)/);
});
