// Planejamento, orçamento e BI (Missão M17): centros de custo hierárquicos, versões do orçamento (rascunho → aprovado
// só por pessoa com orcamento.aprovar; aprovado travado; revisão cria nova versão e substitui a anterior ao ser aprovada),
// cópia do realizado do ano anterior ± %, importação/exportação XLSX, orçado × realizado em regime de caixa (sem
// transferências, estorno anula, categoria-mãe e centro de custo pelo código), matemática da variação, drill-down,
// hub de relatórios filtrado pelas permissões de cada módulo, exportação XLSX (zip válido), isolamento, Painel e rotas.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-orcamento-'));

let db, orc, perms, caixa, dash, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const leitor = U(2, 'agent', 1, '["orcamento.ver"]');
const editor = U(3, 'agent', 1, '["orcamento.ver","orcamento.editar"]');
const aprovador = U(4, 'agent', 1, '["orcamento.ver","orcamento.aprovar","financeiro.ver"]');
const atendente = U(5);
const outra = U(6, 'admin', 2);
const relFin = U(7, 'agent', 1, '["relatorios.ver","financeiro.ver"]');
const lion = { type: 'lion' };
const Y = 2025; // ano fechado (mês de referência padrão = dezembro), não depende da data de hoje
let cat, acc, accOther, ccAdm, ccFrota, ccFrotaCgb;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  orc = await import('../src/orcamento.js');
  perms = await import('../src/core/permissions.js');
  caixa = await import('../src/caixa.js');
  dash = await import('../src/lion/dashboard.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 1], [6, 2], [7, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  const cats = caixa.listCategories(1, admin);
  const by = (name) => cats.find((c) => c.name === name).id;
  cat = { locacao: by('Locação'), diarias: by('Diárias e mensalidades'), manut: by('Manutenção'), pecas: by('Peças'), comb: by('Combustível'), aluguel: by('Aluguel') };
  acc = caixa.createAccount(1, admin, { name: 'Banco Teste', type: 'conta_corrente', opening_balance: '0', opening_date: `${Y - 1}-01-01` }).id;
  accOther = caixa.createAccount(1, admin, { name: 'Caixa', type: 'caixa', opening_balance: '0', opening_date: `${Y - 1}-01-01` }).id;
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  const users = { 1: admin.user, 2: leitor.user, 3: editor.user, 4: aprovador.user, 5: atendente.user, 6: outra.user, 7: relFin.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/orcamento', orc.orcamentoRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/orcamento`;
});
after(() => { server?.close(); });
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });
const mov = (date, amount, direction, category_id, cost_center = '', account_id = acc) => caixa.createMovement(1, admin, { account_id, date, amount, direction, description: `Mov ${date}`, category_id, cost_center });
const months = (v) => Array(12).fill(v);

test('permissões: só pessoas (HUMAN_ONLY); o Lion não vê; leitor não edita; editor não aprova', () => {
  for (const p of ['orcamento.ver', 'orcamento.editar', 'orcamento.aprovar', 'relatorios.ver']) {
    assert.ok(perms.PERMISSIONS[p], p);
    assert.ok(perms.HUMAN_ONLY.has(p), `${p} é HUMAN_ONLY`);
    assert.equal(perms.can(lion, p), false);
    assert.equal(perms.can(atendente, p), false);
    assert.equal(perms.can(admin, p), true);
  }
  assert.throws(() => orc.listBudgets(1, lion), { code: 'SEM_PERMISSAO' });
  assert.throws(() => orc.listBudgets(1, atendente), { code: 'SEM_PERMISSAO' });
  assert.throws(() => orc.createBudget(1, leitor, { year: Y }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => orc.createCostCenter(1, leitor, { code: 'X', name: 'X' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => orc.listReports(1, lion), { code: 'SEM_PERMISSAO' });
  assert.deepEqual(orc.listBudgets(1, leitor), []);
});

test('centros de custo: hierarquia, código único, unidade da empresa, sem ciclo, desativar (nunca apagar)', () => {
  ccAdm = orc.createCostCenter(1, editor, { code: 'ADM', name: 'Administrativo' }).id;
  ccFrota = orc.createCostCenter(1, editor, { code: 'FROTA', name: 'Frota' }).id;
  ccFrotaCgb = orc.createCostCenter(1, editor, { code: 'FROTA-CGB', name: 'Frota Cuiabá', parent_id: ccFrota }).id;
  assert.throws(() => orc.createCostCenter(1, editor, { code: 'adm', name: 'Outro' }), { code: 'CODIGO_REPETIDO' });
  assert.throws(() => orc.createCostCenter(1, editor, { code: 'Z', name: '' }), { code: 'SEM_NOME' });
  assert.throws(() => orc.updateCostCenter(1, editor, ccFrota, { parent_id: ccFrotaCgb }), { code: 'CENTRO_MAE' });
  assert.throws(() => orc.updateCostCenter(1, editor, ccFrota, { active: 0 }), { code: 'TEM_FILHOS' });
  const unitOther = db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (2, 'Filial da outra', 1, 0, 0)").run().lastInsertRowid;
  assert.throws(() => orc.updateCostCenter(1, editor, ccAdm, { unit_id: unitOther }), { code: 'UNIDADE_INVALIDA' });
  const tmp = orc.createCostCenter(1, editor, { code: 'TMP', name: 'Temporário' });
  orc.updateCostCenter(1, editor, tmp.id, { active: 0 });
  const list = orc.listCostCenters(1, leitor, { all: '1' });
  assert.ok(list.find((c) => c.code === 'TMP' && !c.active), 'desativado continua guardado');
  assert.equal(orc.listCostCenters(1, leitor).some((c) => c.code === 'TMP'), false, 'some da lista de ativos');
  const cgb = list.find((c) => c.id === ccFrotaCgb);
  assert.equal(cgb.level, 2); assert.equal(cgb.path, 'Frota › Frota Cuiabá');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'orcamento.centro_criado'").get());
});

test('versão: rascunho editável; aprovação só humana com orcamento.aprovar e total conferido; aprovada TRAVADA; revisão substitui', () => {
  const b = orc.createBudget(1, editor, { year: Y, name: 'Base' });
  assert.equal(b.status, 'rascunho'); assert.equal(b.version, 1);
  assert.throws(() => orc.approveBudget(1, aprovador, b.id, { confirm_total_cents: 0 }), { code: 'ORCAMENTO_VAZIO' });
  const d = orc.setRows(1, editor, b.id, { rows: [
    { category_id: cat.comb, cost_center_id: ccFrota, values: months('1.000,00') },
    { category_id: cat.manut, cost_center_id: '', values: months('500') },
    { category_id: cat.locacao, cost_center_id: '', values: months('10.000,00') },
  ] });
  assert.equal(d.despesas_cents, 12 * 150000); assert.equal(d.receitas_cents, 12 * 1000000);
  assert.equal(d.total_cents, d.despesas_cents + d.receitas_cents);
  assert.throws(() => orc.setRows(1, editor, b.id, { rows: [{ category_id: cat.comb, values: months('-5') }] }), { code: 'VALOR_INVALIDO' });
  assert.throws(() => orc.setRows(1, editor, b.id, { rows: [{ category_id: cat.comb, values: [1, 2] }] }), { code: 'MESES_INVALIDOS' });
  // só humano com orcamento.aprovar
  assert.throws(() => orc.approveBudget(1, editor, b.id, { confirm_total_cents: d.total_cents }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => orc.approveBudget(1, lion, b.id, { confirm_total_cents: d.total_cents }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => orc.approveBudget(1, aprovador, b.id, { confirm_total_cents: d.total_cents - 1 }), { code: 'TOTAL_DIVERGENTE' });
  const ap = orc.approveBudget(1, aprovador, b.id, { confirm_total_cents: d.total_cents });
  assert.equal(ap.status, 'aprovado'); assert.equal(ap.approved_by, 4); assert.equal(ap.approved_total_cents, d.total_cents); assert.equal(ap.locked, true);
  // travada
  assert.throws(() => orc.setRows(1, admin, b.id, { rows: [{ category_id: cat.comb, values: months('1') }] }), { code: 'VERSAO_TRAVADA' });
  assert.throws(() => orc.updateBudget(1, admin, b.id, { name: 'x' }), { code: 'VERSAO_TRAVADA' });
  assert.throws(() => orc.discardBudget(1, admin, b.id, { reason: 'x' }), { code: 'VERSAO_TRAVADA' });
  assert.throws(() => orc.approveBudget(1, admin, b.id, { confirm_total_cents: d.total_cents }), { code: 'VERSAO_TRAVADA' });
  // revisão: nova versão, cópia das linhas; a aprovada continua até a revisão ser aprovada
  const rv = orc.reviseBudget(1, editor, b.id);
  assert.equal(rv.version, 2); assert.equal(rv.status, 'rascunho'); assert.equal(rv.origin, 'revisao'); assert.equal(rv.total_cents, d.total_cents);
  assert.equal(orc.budgetDetail(1, leitor, b.id).status, 'aprovado');
  assert.throws(() => orc.reviseBudget(1, editor, rv.id), { code: 'SO_APROVADO' });
  const rv2 = orc.setRows(1, editor, rv.id, { rows: [{ category_id: cat.aluguel, values: months('2.000,00') }] });
  orc.approveBudget(1, admin, rv.id, { confirm_total_cents: rv2.total_cents });
  assert.equal(orc.budgetDetail(1, leitor, b.id).status, 'substituido', 'a aprovada anterior vira substituída (fica guardada)');
  assert.equal(db.prepare("SELECT COUNT(*) FROM budgets WHERE company_id = 1 AND year = ? AND status = 'aprovado'").pluck().get(Y), 1);
  assert.equal(orc.budgetDetail(1, leitor, b.id).rows.length, 3, 'linhas da versão antiga continuam');
  // descartar rascunho: fica guardado
  const lixo = orc.createBudget(1, editor, { year: Y, name: 'Teste' });
  assert.throws(() => orc.discardBudget(1, editor, lixo.id, {}), { code: 'SEM_MOTIVO' });
  assert.equal(orc.discardBudget(1, editor, lixo.id, { reason: 'errado' }).status, 'descartado');
  assert.ok(db.prepare('SELECT 1 FROM budgets WHERE id = ?').get(lixo.id));
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'orcamento.aprovado'").get());
});

test('realizado em regime de caixa: sem transferências, estorno anula, categoria-mãe, centro de custo pelo código; variação R$ e %', () => {
  const b = orc.listBudgets(1, leitor, { year: Y }).find((x) => x.status === 'aprovado');
  // março: combustível 1.300 no centro "frota-cgb" (filho de FROTA, orçado em FROTA) → estouro de 300 (30%)
  mov(`${Y}-03-05`, '800', 'saida', cat.comb, 'frota-cgb');
  mov(`${Y}-03-20`, '500', 'saida', cat.comb, 'Frota'); // pelo nome
  // peças (filha de Manutenção) vai para Manutenção (orçada)
  mov(`${Y}-03-10`, '200', 'saida', cat.pecas);
  // estorno anula
  const m = mov(`${Y}-03-11`, '999', 'saida', cat.pecas);
  caixa.reverseMovement(1, admin, m.id, { reason: 'lançado errado', date: `${Y}-03-12` });
  // transferência não entra
  caixa.transfer(1, admin, { from_account_id: acc, to_account_id: accOther, date: `${Y}-03-15`, amount: '5000', description: 'Transf' });
  // receita: diárias (filha de Locação)
  mov(`${Y}-03-25`, '9.000,00', 'entrada', cat.diarias);
  // categoria não orçada aparece como "não orçado"
  mov(`${Y}-03-26`, '50', 'saida', db.prepare("SELECT id FROM fin_categories WHERE company_id = 1 AND name = 'Tarifas bancárias'").pluck().get());
  // ano anterior (para a cópia do realizado)
  mov(`${Y - 1}-02-10`, '1.000,00', 'saida', cat.comb, 'ADM');
  mov(`${Y - 1}-02-11`, '2.000,00', 'entrada', cat.diarias);

  // a versão aprovada (v2) só tem aluguel; usamos a v1 (substituída) que tem as 3 linhas
  const v1 = orc.listBudgets(1, leitor, { year: Y }).find((x) => x.version === 1);
  const r = orc.compare(1, leitor, v1.id, { month: 3 });
  assert.equal(r.basis, 'caixa'); assert.equal(r.month, 3);
  const comb = r.rows.find((x) => x.category_id === cat.comb && x.cost_center_id === ccFrota);
  assert.deepEqual(comb.mes, { orcado_cents: 100000, realizado_cents: 130000, variacao_cents: 30000, variacao_pct: 30 });
  assert.equal(comb.estouro_mes, true);
  assert.deepEqual(comb.ytd, { orcado_cents: 300000, realizado_cents: 130000, variacao_cents: -170000, variacao_pct: -56.7 });
  assert.equal(comb.estouro_ytd, false, 'no acumulado está abaixo');
  const man = r.rows.find((x) => x.category_id === cat.manut);
  assert.equal(man.mes.realizado_cents, 20000, 'peças → Manutenção; estorno anulou; transferência fora');
  const rec = r.rows.find((x) => x.category_id === cat.locacao);
  assert.equal(rec.mes.realizado_cents, 900000);
  assert.equal(rec.mes.variacao_cents, -100000); assert.equal(rec.mes.variacao_pct, -10);
  assert.equal(rec.estouro_mes, true, 'receita abaixo do orçado é desfavorável');
  const naoOrc = r.rows.find((x) => x.nao_orcado);
  assert.ok(naoOrc && naoOrc.mes.realizado_cents === 5000 && naoOrc.mes.orcado_cents === 0 && naoOrc.mes.variacao_pct === null);
  assert.equal(r.totals.despesas.mes.realizado_cents, 130000 + 20000 + 5000);
  assert.equal(r.totals.resultado.mes.realizado_cents, 900000 - 155000);
  // filtros: tipo e centro de custo (inclui os de baixo)
  assert.ok(orc.compare(1, leitor, v1.id, { month: 3, kind: 'receita' }).rows.every((x) => x.kind === 'receita'));
  const byCc = orc.compare(1, leitor, v1.id, { month: 3, cost_center_id: ccFrota }).rows;
  assert.equal(byCc.length, 1); assert.equal(byCc[0].category_id, cat.comb);
  // matemática da variação
  assert.deepEqual(orc.variance(0, 500), { orcado_cents: 0, realizado_cents: 500, variacao_cents: 500, variacao_pct: null });
  assert.equal(orc.variance(300, 100).variacao_pct, -66.7);
  // drill-down: precisa ver o Financeiro
  assert.throws(() => orc.drill(1, leitor, v1.id, { month: 3, category_id: cat.comb, cost_center_id: ccFrota }), { code: 'SEM_PERMISSAO' });
  const dr = orc.drill(1, aprovador, v1.id, { month: 3, category_id: cat.comb, cost_center_id: ccFrota });
  assert.equal(dr.list.length, 2); assert.equal(dr.total_cents, 130000);
  const drMan = orc.drill(1, aprovador, v1.id, { month: 'ytd', ate: 3, category_id: cat.manut });
  assert.equal(drMan.list.length, 3, 'peças + movimentação estornada + estorno'); assert.equal(drMan.total_cents, 20000);
  // competência exige contabil.ver
  assert.throws(() => orc.compare(1, leitor, v1.id, { basis: 'competencia' }), { code: 'SEM_PERMISSAO' });
  const comp = orc.compare(1, admin, v1.id, { basis: 'competencia', month: 3 });
  assert.equal(comp.basis, 'competencia'); assert.ok(comp.notes.length, 'avisa que não há de-para/lançamentos');
  // exportação do comparativo
  const f = orc.compareFile(1, leitor, v1.id, 'xlsx', { month: 3 });
  assert.equal(f.body.slice(0, 2).toString(), 'PK');
});

test('cópia do realizado do ano anterior ± % e de outra versão', () => {
  const b = orc.createBudget(1, editor, { year: Y, origem: 'realizado', pct: 10, por_centro: '1' });
  assert.equal(b.origin, 'realizado'); assert.equal(b.origin_pct, 10);
  const comb = b.rows.find((r) => r.category_id === cat.comb);
  assert.equal(comb.values[1], 110000, 'fev do ano anterior 1.000 + 10%'); assert.equal(comb.cost_center_id, ccAdm);
  assert.equal(b.rows.find((r) => r.category_id === cat.diarias).values[1], 220000);
  const sem = orc.createBudget(1, editor, { year: Y, origem: 'realizado', pct: -50 });
  assert.equal(sem.rows.find((r) => r.category_id === cat.comb).cost_center_id, null, 'sem "por centro" soma na categoria');
  assert.equal(sem.rows.find((r) => r.category_id === cat.comb).values[1], 50000);
  const cp = orc.createBudget(1, editor, { year: Y + 1, origem: 'copia', base_id: b.id, pct: 0 });
  assert.equal(cp.total_cents, b.total_cents); assert.equal(cp.year, Y + 1); assert.equal(cp.version, 1);
  assert.throws(() => orc.createBudget(1, editor, { year: 1990 }), { code: 'ANO_INVALIDO' });
  assert.throws(() => orc.createBudget(1, editor, { year: Y, origem: 'realizado', pct: 'abc' }), { code: 'PERCENTUAL_INVALIDO' });
});

test('exportar XLSX (zip válido) e importar de volta; CSV; planilha com erro não grava nada', () => {
  const b = orc.createBudget(1, editor, { year: Y + 2, name: 'Import' });
  orc.setRows(1, editor, b.id, { rows: [{ category_id: cat.comb, cost_center_id: ccFrotaCgb, values: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, '12,34'] }] });
  const x = orc.exportBudget(1, leitor, b.id, 'xlsx');
  assert.equal(x.body.slice(0, 4).toString('hex'), '504b0304', 'cabeçalho de zip (PK\\x03\\x04)');
  assert.match(x.name, /\.xlsx$/);
  const csv = orc.exportBudget(1, leitor, b.id, 'csv');
  assert.match(csv.body, /categoria_id;categoria;tipo;centro_custo;jan/);
  const b2 = orc.createBudget(1, editor, { year: Y + 2, name: 'Destino' });
  const dry = orc.importBudget(1, editor, b2.id, { buffer: x.body, fileName: 'o.xlsx', dry: true });
  assert.equal(dry.rows, 1); assert.equal(dry.errors.length, 0); assert.equal(orc.budgetDetail(1, leitor, b2.id).total_cents, 0, 'conferir não grava');
  const ok = orc.importBudget(1, editor, b2.id, { buffer: x.body, fileName: 'o.xlsx' });
  assert.deepEqual(ok.budget.rows[0].values, [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100, 1234]);
  assert.equal(ok.budget.rows[0].cost_center_id, ccFrotaCgb);
  const bad = orc.importBudget(1, editor, b2.id, { csv: 'categoria;centro_custo;jan;fev;mar;abr;mai;jun;jul;ago;set;out;nov;dez\nNão existe;;1;1;1;1;1;1;1;1;1;1;1;1\nCombustível;XYZ;1;1;1;1;1;1;1;1;1;1;1;1\nCombustível;;-1;1;1;1;1;1;1;1;1;1;1;1' });
  assert.equal(bad.errors.length, 3); assert.equal(bad.dry, true);
  assert.equal(orc.budgetDetail(1, leitor, b2.id).total_cents, ok.budget.total_cents, 'nada gravado com erro');
  const byName = orc.importBudget(1, editor, b2.id, { csv: 'categoria;centro_custo;jan;fev;mar;abr;mai;jun;jul;ago;set;out;nov;dez\nManutenção › Peças;ADM;10;0;0;0;0;0;0;0;0;0;0;0' });
  assert.ok(byName.budget.rows.find((r) => r.category_id === cat.pecas && r.cost_center_id === ccAdm));
  assert.throws(() => orc.importBudget(1, editor, b2.id, { csv: 'a;b\n1;2' }), { code: 'LAYOUT_INVALIDO' });
});

test('relatórios: só com relatorios.ver e só dos módulos que a pessoa vê; exporta CSV e XLSX válidos', () => {
  assert.throws(() => orc.listReports(1, leitor), { code: 'SEM_PERMISSAO' }, 'orcamento.ver sem relatorios.ver');
  const keys = orc.listReports(1, relFin).map((r) => r.key);
  assert.ok(keys.includes('fluxo_caixa') && keys.includes('contas_receber') && keys.includes('rentabilidade'));
  for (const k of ['faturamento', 'os_manutencao', 'sinistros', 'rh_headcount', 'prazos_juridicos', 'dre', 'orcado_realizado', 'compras']) assert.equal(keys.includes(k), false, `${k} não aparece`);
  assert.throws(() => orc.runReport(1, relFin, 'rh_headcount', {}), { code: 'SEM_PERMISSAO' });
  assert.throws(() => orc.reportFile(1, relFin, 'faturamento', 'xlsx', {}), { code: 'SEM_PERMISSAO' });
  assert.throws(() => orc.runReport(1, relFin, 'nao-existe', {}), { code: 'NAO_ENCONTRADO' });
  const all = orc.listReports(1, admin);
  assert.ok(all.length >= 17, `admin vê todos (${all.length})`);
  const fx = orc.runReport(1, relFin, 'fluxo_caixa', { from: `${Y}-01-01`, to: `${Y}-12-31` });
  assert.equal(fx.rows.length, 12);
  const mar = fx.rows.find((r) => r[0] === `${Y}-03`);
  assert.equal(mar[1], 900000 + 99900, 'entradas: diárias + estorno (transferência fora)');
  assert.equal(mar[2], 80000 + 50000 + 20000 + 99900 + 5000);
  const x = orc.reportFile(1, relFin, 'fluxo_caixa', 'xlsx', { from: `${Y}-01-01`, to: `${Y}-12-31` });
  assert.equal(x.body.slice(0, 4).toString('hex'), '504b0304');
  const c = orc.reportFile(1, relFin, 'movimentacoes', 'csv', { from: `${Y}-03-01`, to: `${Y}-03-31` });
  assert.match(c.body, /Data;Conta;Descrição/);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'relatorios.exportado'").get());
  assert.throws(() => orc.runReport(1, relFin, 'fluxo_caixa', { from: `${Y}-05-01`, to: `${Y}-01-01` }), { code: 'PERIODO_INVALIDO' });
  // todos os relatórios rodam (mesmo vazios) e exportam
  for (const r of all) { const out = orc.runReport(1, admin, r.key, { from: `${Y}-01-01`, to: `${Y}-12-31` }); assert.ok(Array.isArray(out.rows), r.key); assert.equal(orc.reportFile(1, admin, r.key, 'xlsx', {}).body.slice(0, 2).toString(), 'PK'); }
  const ov = orc.runReport(1, admin, 'orcado_realizado', { from: `${Y}-01-01`, to: `${Y}-03-31` });
  assert.ok(ov.rows.length >= 1, 'usa a versão aprovada do ano');
});

test('isolamento entre empresas', () => {
  const b1 = orc.listBudgets(1, admin)[0];
  assert.deepEqual(orc.listBudgets(2, outra), []);
  assert.throws(() => orc.budgetDetail(2, outra, b1.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => orc.setRows(2, outra, b1.id, { rows: [{ category_id: cat.comb, values: months('1') }] }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => orc.updateCostCenter(2, outra, ccAdm, { name: 'x' }), { code: 'NAO_ENCONTRADO' });
  assert.deepEqual(orc.listCostCenters(2, outra), []);
  const b2 = orc.createBudget(2, outra, { year: Y });
  assert.throws(() => orc.setRows(2, outra, b2.id, { rows: [{ category_id: cat.comb, values: months('1') }] }), { code: 'CATEGORIA_INVALIDA' }, 'categoria de outra empresa');
  assert.throws(() => orc.setRows(1, admin, b2.id, { rows: [{ category_id: cat.comb, values: months('1') }] }), { code: 'NAO_ENCONTRADO' });
  assert.equal(orc.runReport(2, outra, 'fluxo_caixa', { from: `${Y}-03-01`, to: `${Y}-03-31` }).rows[0][1], 0, 'caixa da empresa 1 não aparece na 2');
});

test('Painel: variação do mês contra o orçamento aprovado do ano corrente (regime de caixa)', () => {
  const t = orc.today(); const y = Number(t.slice(0, 4)); const m = Number(t.slice(5, 7));
  assert.equal(orc.companySummary(1).tem_aprovado, false, 'sem aprovado no ano corrente');
  const b = orc.createBudget(1, admin, { year: y });
  const vals = months('0'); vals[m - 1] = '100';
  const d = orc.setRows(1, admin, b.id, { rows: [{ category_id: cat.comb, values: vals }] });
  orc.approveBudget(1, admin, b.id, { confirm_total_cents: d.total_cents });
  mov(t, '150', 'saida', cat.comb);
  const s = orc.companySummary(1);
  assert.equal(s.tem_aprovado, true);
  assert.deepEqual(s.despesas, { orcado_cents: 10000, realizado_cents: 15000, variacao_cents: 5000, variacao_pct: 50 });
  assert.equal(s.categorias_estouradas, 1);
  assert.equal(dash.dashboard(1, { period: '30d' }).operacao.orcamento.despesas.variacao_cents, 5000, 'cartão no Painel do gestor');
});

test('rotas HTTP: permissões, aprovação, exportações e relatórios', async () => {
  assert.equal((await call(5, '/versoes')).status, 403);
  assert.equal((await call(99, '/versoes')).status, 401);
  const meta = await (await call(2, '/meta')).json();
  assert.equal(meta.can_view, true); assert.equal(meta.can_edit, false); assert.equal(meta.can_reports, false);
  assert.equal((await call(5, '/meta')).status, 403);
  let r = await call(3, '/versoes', { method: 'POST', body: { year: Y + 3, name: 'HTTP' } });
  assert.equal(r.status, 200); const b = await r.json();
  r = await call(3, `/versoes/${b.id}/linhas`, { method: 'PUT', body: { rows: [{ category_id: cat.comb, cost_center_id: ccAdm, values: months('10') }] } });
  const d = await r.json(); assert.equal(d.total_cents, 12000);
  r = await call(3, `/versoes/${b.id}/aprovar`, { method: 'POST', body: { confirm_total_cents: d.total_cents } });
  assert.equal(r.status, 403, 'editor não aprova');
  r = await call(4, `/versoes/${b.id}/aprovar`, { method: 'POST', body: { confirm_total_cents: 1 } });
  assert.equal(r.status, 409);
  r = await call(4, `/versoes/${b.id}/aprovar`, { method: 'POST', body: { confirm_total_cents: d.total_cents } });
  assert.equal(r.status, 200); assert.equal((await r.json()).status, 'aprovado');
  r = await call(3, `/versoes/${b.id}/linhas`, { method: 'PUT', body: { rows: [{ category_id: cat.comb, values: months('1') }] } });
  assert.equal(r.status, 409); assert.equal((await r.json()).code, 'VERSAO_TRAVADA');
  r = await call(2, `/versoes/${b.id}/comparativo?month=6`);
  assert.equal(r.status, 200); assert.equal((await r.json()).month, 6);
  r = await call(2, `/versoes/${b.id}/exportar.xlsx`);
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /spreadsheetml/);
  assert.equal(Buffer.from(await r.arrayBuffer()).slice(0, 2).toString(), 'PK');
  r = await call(2, `/versoes/${b.id}/detalhe?month=3&category_id=${cat.comb}`);
  assert.equal(r.status, 403, 'drill-down sem Financeiro');
  r = await call(7, '/relatorios');
  const keys = (await r.json()).list.map((x) => x.key);
  assert.ok(keys.includes('fluxo_caixa')); assert.equal(keys.includes('rh_headcount'), false);
  r = await call(7, `/relatorios/fluxo_caixa/exportar.xlsx?from=${Y}-01-01&to=${Y}-12-31`);
  assert.equal(r.status, 200); assert.equal(Buffer.from(await r.arrayBuffer()).slice(0, 4).toString('hex'), '504b0304');
  r = await call(7, '/relatorios/rh_headcount/exportar.csv');
  assert.equal(r.status, 403);
  r = await call(3, '/centros', { method: 'POST', body: { code: 'COM', name: 'Comercial' } });
  assert.equal(r.status, 200);
  r = await call(2, '/centros', { method: 'POST', body: { code: 'X2', name: 'X' } });
  assert.equal(r.status, 403);
});
