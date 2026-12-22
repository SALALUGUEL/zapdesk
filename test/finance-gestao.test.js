// SAL FINANCE rodada 2 (migração 103): fluxo de caixa com cenários, conciliação por regras (sempre sugestão),
// rateio entre centros de custo refletido no Orçado × realizado e no BI sem contar em dobro, permissões
// (quem não pode recebe 403/404), isolamento entre empresas e o Lion bloqueado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-fingestao-'));
let db, g, cx, fin, orc, perms, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const editor = U(2, 'agent', 1, '["financeiro.ver","financeiro.editar","orcamento.ver","orcamento.editar","relatorios.ver"]');
const leitor = U(3, 'agent', 1, '["financeiro.ver"]');
const semFin = U(4, 'agent', 1, '[]');
const outra = U(5, 'admin', 2);
const lion = { type: 'lion' };
const CPF = '52998224725';
const CNPJ = '11222333000181';
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const day = (n, from = today()) => new Date(Date.parse(`${from}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
let acc, catTarifa, catManut, catComb;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  g = await import('../src/fin-gestao.js');
  cx = await import('../src/caixa.js');
  fin = await import('../src/financeiro.js');
  orc = await import('../src/orcamento.js');
  perms = await import('../src/core/permissions.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, co, role] of [[1, 1, 'admin'], [2, 1, 'agent'], [3, 1, 'agent'], [4, 1, 'agent'], [5, 2, 'admin']]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u${id}`, role, co);
  const express = (await import('express')).default;
  const { finGestaoRouter } = await import('../src/fin-gestao-routes.js');
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: editor.user, 3: leitor.user, 4: semFin.user, 5: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/financas', finGestaoRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  acc = cx.createAccount(1, editor, { name: 'Banco teste', opening_balance: '10000', opening_date: day(-30) }).id;
  const cats = cx.listCategories(1, editor);
  catTarifa = cats.find((c) => c.name === 'Tarifas bancárias').id;
  catManut = cats.find((c) => c.name === 'Manutenção' && !c.parent_id).id;
  catComb = cats.find((c) => c.name === 'Combustível').id;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });

test('permissões: financeiro.aprovar_despesas existe, é só humana e o Lion não executa nada da rodada 2', () => {
  assert.ok(perms.PERMISSIONS['financeiro.aprovar_despesas']);
  assert.ok(perms.HUMAN_ONLY.has('financeiro.aprovar_despesas'));
  assert.equal(perms.can(lion, 'financeiro.aprovar_despesas'), false);
  assert.throws(() => g.scenarioFlow(1, lion, {}), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.saveScenarios(1, lion, { cenarios: [{ key: 'base' }] }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.createRule(1, lion, { pattern: 'TARIFA', category_id: catTarifa }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.setSplits(1, lion, 1, {}), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.applySuggestion(1, lion, 1, {}), { code: 'SEM_PERMISSAO' });
});

test('cenários: premissas configuráveis, sem padrão inventado; base × pessimista em 13 semanas e 12 meses', () => {
  const rec = fin.createEntry(1, editor, { audience: 'cliente', doc: CPF, description: 'Locação', amount: '1000', due_date: day(10) });
  const pag = fin.createEntry(1, editor, { audience: 'fornecedor', doc: CNPJ, description: 'Peças', amount: '500', due_date: day(5) });
  const venc = fin.createEntry(1, editor, { audience: 'cliente', doc: CPF, description: 'Atrasada', amount: '200', due_date: day(-20) });
  // sem configuração: tudo zero (o que está a vencer entra inteiro; vencido recuperável = 0%)
  const s0 = g.getScenarios(1);
  assert.equal(s0.length, 3); assert.ok(s0.every((s) => s.inad_pct === 0 && s.atraso_dias === 0 && !s.configurado));
  assert.throws(() => g.saveScenarios(1, leitor, { cenarios: [{ key: 'base' }] }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.saveScenarios(1, editor, { cenarios: [{ key: 'base', inad_pct: '120' }] }), { code: 'PERCENTUAL_INVALIDO' });
  assert.throws(() => g.saveScenarios(1, editor, { cenarios: [{ key: 'x' }] }), { code: 'CENARIO_INVALIDO' });
  g.saveScenarios(1, editor, { cenarios: [
    { key: 'base', inad_pct: '0', atraso_dias: 0, recup_pct: '50', fonte: 'teste' },
    { key: 'otimista', inad_pct: '0', atraso_dias: 0, recup_pct: '100' },
    { key: 'pessimista', inad_pct: '10', atraso_dias: 30, recup_pct: '0', ajuste_pagar_pct: '10' },
  ] });
  const f = g.scenarioFlow(1, leitor, { horizonte: '13s' });
  assert.equal(f.granularidade, 'semana'); assert.equal(f.cenarios[0].series.length, 13);
  const [b, o, p] = f.cenarios;
  const ini = f.saldo_atual_cents;
  assert.equal(b.resumo.saldo_final_cents, ini + 100000 - 50000 + 10000); // + 50% do vencido
  assert.equal(o.resumo.saldo_final_cents, ini + 100000 - 50000 + 20000);
  // pessimista: recebe 90% com 30 dias de atraso (dia +40, dentro das 13 semanas) e paga 10% a mais
  assert.equal(p.resumo.saldo_final_cents, ini + 90000 - 55000);
  assert.equal(p.resumo.perda_inadimplencia_cents, 10000);
  assert.equal(p.resumo.vencidos_nao_recuperados_cents, 20000);
  const m = g.scenarioFlow(1, leitor, { horizonte: '12m' });
  assert.equal(m.granularidade, 'mes'); assert.ok(m.cenarios[0].series.length >= 12 && m.cenarios[0].series.length <= 13);
  // simular sem gravar
  const sim = g.scenarioFlow(1, leitor, { horizonte: '13s', cenarios: [{ key: 'pessimista', inad_pct: 100, atraso_dias: 0, recup_pct: 0, ajuste_pagar_pct: 0 }] });
  assert.equal(sim.cenarios[2].resumo.saldo_final_cents, ini - 50000);
  assert.equal(g.getScenarios(1)[2].inad_pct, 10); // não gravou
  const h = g.suggestFromHistory(1, leitor);
  assert.equal(h.suficiente, false);
  for (const e of [rec, pag, venc]) fin.updateEntry(1, editor, e.id, { status: 'cancelado' });
});

test('cenários pela API: quem não vê o financeiro recebe 403; outra empresa não vê as premissas', async () => {
  assert.equal((await call(4, '/api/financas/cenarios/fluxo')).status, 403);
  assert.equal((await call(3, '/api/financas/cenarios/fluxo?horizonte=12m')).status, 200);
  assert.equal((await call(3, '/api/financas/cenarios', { method: 'PUT', body: { cenarios: [{ key: 'base' }] } })).status, 403);
  const o = await (await call(5, '/api/financas/cenarios')).json();
  assert.ok(o.list.every((s) => !s.configurado));
});

function importCsv(lines) {
  const csv = `Data;Descrição;Valor\n${lines.map((l) => l.join(';')).join('\n')}\n`;
  return cx.importStatement(1, editor, acc, Buffer.from(csv, 'utf8'), { fileName: 'extrato.csv' });
}

test('regras de conciliação: sugestão confirmada pela pessoa; tolerância de valor contra cobrança da contraparte; lote', async () => {
  const br = (iso) => iso.split('-').reverse().join('/');
  importCsv([[br(day(-2)), 'TARIFA PACOTE SERVICOS', '-45,90'], [br(day(-1)), 'PIX RECEBIDO MARIA SOUZA', '98,50'], [br(day(-1)), 'TARIFA DOC', '-12,00'], [br(day(-1)), 'COMPRA QUALQUER', '-10,00']]);
  assert.throws(() => g.createRule(1, editor, { pattern: 'TA', category_id: catTarifa }), { code: 'SEM_TEXTO' });
  assert.throws(() => g.createRule(1, editor, { pattern: 'TARIFA' }), { code: 'SEM_ACAO' });
  assert.throws(() => g.createRule(1, leitor, { pattern: 'TARIFA', category_id: catTarifa }), { code: 'SEM_PERMISSAO' });
  const r1 = g.createRule(1, editor, { name: 'Tarifas', pattern: 'tarifa', direction: 'saida', category_id: catTarifa });
  const cob = fin.createEntry(1, editor, { audience: 'cliente', doc: CPF, name: 'Maria Souza', description: 'Locação dez', amount: '100', due_date: day(-1) });
  const r2 = g.createRule(1, editor, { name: 'Pix da Maria', pattern: 'PIX RECEBIDO', direction: 'entrada', counterparty_doc: CPF, valor_tol: '2,00', dias_tol: 2 });
  const s = g.ruleSuggestionList(1, leitor, {});
  const tar = s.list.find((l) => l.description === 'TARIFA PACOTE SERVICOS');
  assert.equal(tar.regras[0].type, 'regra'); assert.equal(tar.regras[0].category_id, catTarifa);
  const pix = s.list.find((l) => l.description.startsWith('PIX'));
  const sl = pix.regras.find((x) => x.type === 'lancamento');
  assert.equal(sl.id, cob.id); assert.equal(sl.diferenca_cents, -150);
  assert.ok(!s.list.find((l) => l.description === 'COMPRA QUALQUER').regras.length);
  // nada foi gravado só por listar
  assert.equal(db.prepare("SELECT COUNT(*) FROM fin_statement_lines WHERE company_id = 1 AND status = 'pendente'").pluck().get(), 4);
  // leitor não confirma (403 pela API)
  assert.equal((await call(3, `/api/financas/regras/aplicar/${tar.id}`, { method: 'POST', body: { rule_id: r1.id } })).status, 403);
  // confirmação humana
  const res = g.applySuggestion(1, editor, tar.id, { rule_id: r1.id, type: 'regra' });
  assert.equal(res.line.status, 'conciliado'); assert.equal(res.movement.category_id, catTarifa); assert.equal(res.movement.amount_cents, -4590);
  // contra a cobrança: dá baixa com o valor do extrato
  g.applySuggestion(1, editor, pix.id, { rule_id: r2.id, type: 'lancamento', id: cob.id });
  const e = fin.getEntry(1, cob.id);
  assert.equal(e.status, 'pago'); assert.equal(e.paid_cents, 9850);
  // regra não vale para a linha → recusa
  const other = s.list.find((l) => l.description === 'COMPRA QUALQUER');
  assert.throws(() => g.applySuggestion(1, editor, other.id, { rule_id: r1.id }), { code: 'REGRA_NAO_VALE' });
  // lote: só as linhas marcadas
  const doc = s.list.find((l) => l.description === 'TARIFA DOC');
  const lote = g.applyBatch(1, editor, { items: [{ line_id: doc.id, rule_id: r1.id }, { line_id: other.id, rule_id: r1.id }] });
  assert.equal(lote.ok, 1); assert.equal(lote.falhas, 1);
  assert.equal(db.prepare('SELECT hits FROM fin_recon_rules WHERE id = ?').pluck().get(r1.id), 2);
  // outra empresa não vê nem altera a regra
  assert.equal(g.listRules(2, outra).length, 0);
  assert.throws(() => g.updateRule(2, outra, r1.id, { active: 0 }), { code: 'NAO_ENCONTRADO' });
  assert.ok(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'financeiro.conciliacao_por_regra'").pluck().get() >= 3);
});

test('rateio: percentual e valor com soma conferida; Orçado × realizado e BI sem contar em dobro; estorno anula', () => {
  orc.createCostCenter(1, editor, { code: 'ADM', name: 'Administrativo' });
  orc.createCostCenter(1, editor, { code: 'OPER', name: 'Operação' });
  const m = cx.createMovement(1, editor, { account_id: acc, direction: 'saida', amount: '1000', description: 'Oficina X', category_id: catManut, date: day(-1) });
  assert.throws(() => g.setSplits(1, leitor, m.id, {}), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.setSplits(1, editor, m.id, { mode: 'pct', parts: [{ cost_center: 'ADM', pct: 60 }, { cost_center: 'OPER', pct: 30 }] }), { code: 'SOMA_DIFERENTE' });
  assert.throws(() => g.setSplits(1, editor, m.id, { mode: 'valor', parts: [{ cost_center: 'ADM', amount: '600' }, { cost_center: 'OPER', amount: '300' }] }), { code: 'SOMA_DIFERENTE' });
  assert.throws(() => g.setSplits(1, editor, m.id, { mode: 'pct', parts: [{ cost_center: 'XYZ', pct: 50 }, { cost_center: 'OPER', pct: 50 }] }), { code: 'CENTRO_INVALIDO' });
  assert.throws(() => g.setSplits(1, editor, m.id, { mode: 'pct', parts: [{ cost_center: 'ADM', pct: 100 }] }), { code: 'PARTES' });
  // 1/3 cada: centavos pelos maiores restos, soma exata
  const t3 = cx.createMovement(1, editor, { account_id: acc, direction: 'saida', amount: '100', description: 'Três', date: day(-1) });
  orc.createCostCenter(1, editor, { code: 'COM', name: 'Comercial' });
  const r3 = g.setSplits(1, editor, t3.id, { mode: 'pct', parts: [{ cost_center: 'ADM', pct: '33,34' }, { cost_center: 'OPER', pct: '33,33' }, { cost_center: 'COM', pct: '33,33' }] });
  assert.deepEqual(r3.parts.map((p) => p.amount_cents), [-3334, -3333, -3333]);
  const r = g.setSplits(1, editor, m.id, { mode: 'pct', parts: [{ cost_center: 'ADM', pct: 60 }, { cost_center: 'oper', pct: 40 }] });
  assert.deepEqual(r.parts.map((p) => [p.cost_center, p.amount_cents]), [['ADM', -60000], ['OPER', -40000]]);
  // trocar para valor guarda a versão anterior
  const r2 = g.setSplits(1, editor, m.id, { mode: 'valor', parts: [{ cost_center: 'ADM', amount: '700' }, { cost_center: 'OPER', amount: '300' }] });
  assert.equal(r2.versoes_anteriores, 2);
  // transferência não rateia
  const acc2 = cx.createAccount(1, editor, { name: 'Caixa loja', opening_balance: '0' }).id;
  const tr = cx.transfer(1, editor, { from_account_id: acc, to_account_id: acc2, amount: '10' });
  assert.throws(() => g.setSplits(1, editor, tr.movements[0].id, { mode: 'pct', parts: [{ cost_center: 'ADM', pct: 50 }, { cost_center: 'OPER', pct: 50 }] }), { code: 'NAO_RATEIA' });

  // Orçado × realizado: orçamento por centro de custo
  const Y = Number(day(-1).slice(0, 4)); const mes = Number(day(-1).slice(5, 7));
  const bud = orc.createBudget(1, editor, { year: Y, name: 'Teste rateio' });
  const vals = (v) => Array.from({ length: 12 }, (_, i) => (i + 1 === mes ? v : 0));
  const ccs = orc.listCostCenters(1, editor).list || orc.listCostCenters(1, editor);
  const id = (code) => ccs.find((c) => c.code === code).id;
  orc.setRows(1, editor, bud.id, { rows: [{ category_id: catManut, cost_center_id: id('ADM'), values: vals('1000') }, { category_id: catManut, cost_center_id: id('OPER'), values: vals('1000') }] });
  const cmp = orc.compare(1, editor, bud.id, { month: mes });
  const row = (code) => cmp.rows.find((x) => x.category_id === catManut && x.cost_center.startsWith(code));
  assert.equal(row('ADM').mes.realizado_cents, 70000);
  assert.equal(row('OPER').mes.realizado_cents, 30000);
  const totManut = cmp.rows.filter((x) => x.category_id === catManut).reduce((s, x) => s + x.mes.realizado_cents, 0);
  assert.equal(totManut, 100000); // a movimentação inteira não conta de novo
  // drill-down mostra as partes
  const dr = orc.drill(1, editor, bud.id, { month: mes, category_id: catManut, cost_center_id: id('ADM') });
  assert.equal(dr.total_cents, 70000);
  // BI: realizado por centro de custo e movimentações
  const rep = orc.runReport(1, editor, 'centros_custo', { from: day(-5), to: day(0) });
  const adm = rep.rows.filter((x) => x[0].startsWith('ADM')).reduce((s, x) => s + x[3], 0);
  assert.equal(adm, 70000 + 3334);
  const movs = orc.runReport(1, editor, 'movimentacoes', { from: day(-5), to: day(0) });
  const line = movs.rows.find((x) => x[2] === 'Oficina X');
  assert.match(line[4], /^Rateio: ADM 70% · OPER 30%/); assert.equal(line[6], 100000);
  // estorno: anula parte por parte
  // 189: o estorno leva a MESMA data da movimentação (ontem). Sem a data, o estorno cai em "hoje" — e no dia 1º de
  // cada mês "ontem" é do mês anterior: o estorno ia para o mês seguinte e o mês conferido não zerava (o teste
  // falhava o dia 1º inteiro, sem defeito no código).
  cx.reverseMovement(1, editor, m.id, { reason: 'lançado errado', date: day(-1) });
  const cmp2 = orc.compare(1, editor, bud.id, { month: mes });
  assert.equal(cmp2.rows.filter((x) => x.category_id === catManut).reduce((s, x) => s + x.mes.realizado_cents, 0), 0);
  assert.throws(() => g.setSplits(1, editor, m.id, { mode: 'pct', parts: [{ cost_center: 'ADM', pct: 50 }, { cost_center: 'OPER', pct: 50 }] }), { code: 'NAO_RATEIA' });
  // outra empresa não acha a movimentação
  assert.throws(() => g.getSplits(2, outra, t3.id), { code: 'NAO_ENCONTRADO' });
  assert.ok(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'financeiro.rateio'").pluck().get() >= 3);
});

test('rateio pela API: 403 para quem só vê, 404 para outra empresa', async () => {
  const m = cx.createMovement(1, editor, { account_id: acc, direction: 'saida', amount: '50', description: 'API', date: day(0) });
  const body = { mode: 'pct', parts: [{ cost_center: 'ADM', pct: 50 }, { cost_center: 'OPER', pct: 50 }] };
  assert.equal((await call(3, `/api/financas/rateio/${m.id}`, { method: 'PUT', body })).status, 403);
  assert.equal((await call(5, `/api/financas/rateio/${m.id}`)).status, 404);
  const ok = await call(2, `/api/financas/rateio/${m.id}`, { method: 'PUT', body });
  assert.equal(ok.status, 200);
  const list = await (await call(3, '/api/financas/rateio?situacao=rateadas')).json();
  assert.ok(list.list.some((x) => x.id === m.id && x.rateado));
});
