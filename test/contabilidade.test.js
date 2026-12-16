// Contabilidade gerencial (Missão M15): plano de contas (sugerido só por clique, importar/exportar CSV), partidas
// dobradas (débitos = créditos sempre), rascunho → lançado, estorno sem apagar, fechamento do mês por CNPJ
// (reabrir só o administrador, com motivo), geração assistida de RASCUNHOS a partir de faturas, Financeiro e
// caixa (idempotente, nada lançado sozinho), divergências, balancete (débitos = créditos), DRE, razão,
// exportação ao contador (CSV/XLSX), permissões só humanas (Lion bloqueado), isolamento, Painel e rotas HTTP.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-contabil-'));

let db, ct, perms, dash, fin, caixa, fat, emp, xlsx, server, base, salId, filialId;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const leitor = U(2, 'agent', 1, '["contabil.ver"]');
const contador = U(3, 'agent', 1, '["contabil.ver","contabil.lancar"]');
const fechador = U(4, 'agent', 1, '["contabil.ver","contabil.lancar","contabil.fechar"]');
const atendente = U(5);
const outra = U(6, 'admin', 2);
const lion = { type: 'lion' };
const acc = (code) => db.prepare('SELECT id FROM acc_accounts WHERE company_id = 1 AND code = ?').pluck().get(code);
const L = (code, debit, credit) => ({ account_id: acc(code), debit: debit || '', credit: credit || '' });
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const saldo = (r, code) => r.rows.find((x) => x.code === code)?.saldo_atual_cents ?? 0;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  ct = await import('../src/contabilidade.js');
  perms = await import('../src/core/permissions.js');
  dash = await import('../src/lion/dashboard.js');
  fin = await import('../src/financeiro.js');
  caixa = await import('../src/caixa.js');
  fat = await import('../src/faturamento.js');
  emp = await import('../src/empresas.js');
  xlsx = await import('../src/core/xlsx.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 1], [6, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  salId = emp.defaultEntity(1).id;
  filialId = emp.createEntity(1, admin, { razao: 'SAL Filial Teste Ltda', fantasia: 'SAL Filial', cnpj: '11222333000181' }).id;
  emp.createEntity(2, outra, { razao: 'Outra Locadora Ltda', cnpj: '11444777000161' });
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  const users = { 1: admin.user, 2: leitor.user, 3: contador.user, 4: fechador.user, 5: atendente.user, 6: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/contabil', ct.contabilRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/contabil`;
});
after(() => { server?.close(); });
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });

test('permissões: só pessoas (HUMAN_ONLY); o Lion não vê nem lança; quem só vê não lança', () => {
  for (const p of ['contabil.ver', 'contabil.lancar', 'contabil.fechar']) {
    assert.ok(perms.PERMISSIONS[p], p);
    assert.ok(perms.HUMAN_ONLY.has(p), `${p} é HUMAN_ONLY`);
    assert.equal(perms.can(lion, p), false);
    assert.equal(perms.can(atendente, p), false);
    assert.equal(perms.can(admin, p), true);
  }
  assert.throws(() => ct.listAccounts(1, lion), { code: 'SEM_PERMISSAO' });
  assert.throws(() => ct.balancete(1, lion), { code: 'SEM_PERMISSAO' });
  assert.throws(() => ct.listEntries(1, atendente), { code: 'SEM_PERMISSAO' });
  assert.throws(() => ct.seedSuggested(1, leitor), { code: 'SEM_PERMISSAO' });
  assert.throws(() => ct.createEntry(1, lion, {}), { code: 'SEM_PERMISSAO' });
  assert.throws(() => ct.closePeriod(1, contador, { period: '2026-01' }), { code: 'SEM_PERMISSAO' });
  assert.deepEqual(ct.listAccounts(1, leitor), [], 'leitor vê (vazio)');
});

test('plano sugerido: NÃO entra sozinho; só por clique; idempotente; preenche o de-para vazio; validações do plano', () => {
  assert.equal(ct.hasData(1), false, 'nada é semeado automaticamente');
  caixa.ensureCategories(1);
  const r = ct.seedSuggested(1, contador);
  assert.ok(r.created > 80, `criou ${r.created}`);
  assert.ok(r.mapped > 10, 'regras do de-para sugeridas');
  assert.equal(ct.seedSuggested(1, contador).created, 0, 'segunda vez não duplica');
  const plan = ct.listAccounts(1, leitor);
  const caixaAcc = plan.find((a) => a.code === '1.1.1.01');
  assert.equal(caixaAcc.analytic, 1); assert.equal(caixaAcc.type, 'ativo'); assert.equal(caixaAcc.nature, 'devedora'); assert.equal(caixaAcc.suggested, 1);
  assert.equal(plan.find((a) => a.code === '1.1').analytic, 0);
  assert.equal(plan.find((a) => a.code === '1.2.2.91').nature, 'credora', 'depreciação acumulada é retificadora');
  const m = ct.listMappings(1, leitor);
  assert.equal(m.fixed.find((x) => x.key === 'clientes').account_label, '1.1.2.01 Clientes — locações a receber');
  assert.ok(m.categories.find((x) => /Diárias e mensalidades/.test(x.label)).account_id, 'categoria do caixa ganhou conta sugerida');
  // validações
  assert.throws(() => ct.createAccount(1, contador, { code: '1.x', name: 'X', type: 'ativo' }), { code: 'CODIGO_INVALIDO' });
  assert.throws(() => ct.createAccount(1, contador, { code: '1.1.1.01', name: 'X' }), { code: 'CODIGO_REPETIDO' });
  assert.throws(() => ct.createAccount(1, contador, { code: '7.1', name: 'X', type: 'ativo' }), { code: 'SEM_CONTA_MAE' });
  assert.throws(() => ct.createAccount(1, contador, { code: '1.1.1.01.1', name: 'X' }), { code: 'MAE_ANALITICA' });
  const nova = ct.createAccount(1, contador, { code: '1.1.1.04', name: 'Banco Sicredi' });
  assert.equal(nova.type, 'ativo', 'herda o tipo da conta-mãe'); assert.equal(nova.nature, 'devedora');
  assert.throws(() => ct.updateAccount(1, contador, nova.id, { code: '1.1.1.05' }), { code: 'CODIGO_FIXO' });
  assert.equal(ct.updateAccount(1, contador, nova.id, { name: 'Banco Sicredi c/c', referential_code: '1.01.01.02' }).referential_code, '1.01.01.02');
  assert.throws(() => ct.updateAccount(1, contador, acc('1.1'), { analytic: '1' }), { code: 'TEM_SUBCONTAS' });
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'contabil.plano_sugerido'").get());
});

test('plano: exportar e importar CSV (cria, atualiza, nunca apaga; dry só confere; erros por linha)', () => {
  const csv = ct.planCsv(1, leitor);
  assert.ok(csv.startsWith('﻿codigo;nome;tipo;natureza;analitica;ativa;codigo_referencial'));
  assert.match(csv, /1\.1\.1\.01;Caixa;ativo;devedora;S;S;/);
  const before = db.prepare('SELECT COUNT(*) FROM acc_accounts WHERE company_id = 1').pluck().get();
  const file = 'codigo;nome;tipo;natureza;analitica;ativa;codigo_referencial\n5.6;Despesas com tecnologia;despesa;;N;S;\n5.6.01;Software e nuvem;;;S;S;3.01.06\n1.1.1.01;Caixa geral;;;;;\n9..1;Inválida;ativo;;S;S;\n';
  const dry = ct.importPlan(1, contador, file, { dry: true });
  assert.equal(dry.created, 2); assert.equal(dry.updated, 1); assert.equal(dry.errors.length, 1);
  assert.equal(db.prepare('SELECT COUNT(*) FROM acc_accounts WHERE company_id = 1').pluck().get(), before, 'dry não grava');
  const r = ct.importPlan(1, contador, file);
  assert.equal(r.created, 2); assert.equal(r.updated, 1);
  assert.equal(db.prepare("SELECT name FROM acc_accounts WHERE company_id = 1 AND code = '1.1.1.01'").pluck().get(), 'Caixa geral');
  const sw = db.prepare("SELECT * FROM acc_accounts WHERE company_id = 1 AND code = '5.6.01'").get();
  assert.equal(sw.type, 'despesa'); assert.equal(sw.analytic, 1); assert.equal(sw.referential_code, '3.01.06');
  assert.equal(db.prepare("SELECT analytic FROM acc_accounts WHERE company_id = 1 AND code = '5.6'").pluck().get(), 0);
  assert.throws(() => ct.importPlan(1, leitor, file), { code: 'SEM_PERMISSAO' });
});

test('partidas dobradas: débitos = créditos, uma só coluna por linha, conta analítica ativa; rascunho editável, lançado não', () => {
  const day = today();
  assert.throws(() => ct.createEntry(1, contador, { date: day, history: 'Teste', lines: [L('1.1.1.02', '100,00'), L('3.1.01', '', '90,00')] }), { code: 'NAO_BALANCEADO' });
  assert.throws(() => ct.createEntry(1, contador, { date: day, history: 'Teste', lines: [L('1.1.1.02', '100,00')] }), { code: 'SEM_PARTIDAS' });
  assert.throws(() => ct.createEntry(1, contador, { date: day, history: 'Teste', lines: [{ account_id: acc('1.1.1.02'), debit: '10', credit: '10' }, L('3.1.01', '', '10')] }), { code: 'LINHA_INVALIDA' });
  assert.throws(() => ct.createEntry(1, contador, { date: day, history: 'Teste', lines: [L('1.1', '10'), L('3.1.01', '', '10')] }), { code: 'CONTA_SINTETICA' });
  assert.throws(() => ct.createEntry(1, contador, { date: day, history: '', lines: [L('1.1.1.02', '10'), L('3.1.01', '', '10')] }), { code: 'SEM_HISTORICO' });
  const e = ct.createEntry(1, contador, { date: day, history: 'Aporte de capital', doc_ref: 'Ata 1', lines: [L('1.1.1.02', '10.000,00'), L('2.3.1.01', '', '10.000,00')] });
  assert.equal(e.status, 'rascunho'); assert.equal(e.total_cents, 1000000); assert.equal(e.origin, 'manual'); assert.match(e.code, /^LC-\d{6}$/);
  assert.equal(e.entity_id, salId, 'sem escolher, vai para o CNPJ padrão');
  const ed = ct.updateDraft(1, contador, e.id, { lines: [L('1.1.1.02', '12.000,00'), L('2.3.1.01', '', '12.000,00')] });
  assert.equal(ed.total_cents, 1200000);
  assert.equal(db.prepare('SELECT COUNT(*) FROM acc_lines WHERE entry_id = ?').pluck().get(e.id), 4, 'as partidas trocadas ficam guardadas');
  assert.equal(db.prepare('SELECT COUNT(*) FROM acc_lines WHERE entry_id = ? AND removed_at IS NULL').pluck().get(e.id), 2);
  assert.throws(() => ct.postEntry(1, leitor, e.id), { code: 'SEM_PERMISSAO' });
  const p = ct.postEntry(1, contador, e.id);
  assert.equal(p.status, 'lancado'); assert.equal(p.posted_by, 3);
  assert.throws(() => ct.updateDraft(1, contador, e.id, { history: 'mudar' }), { code: 'NAO_EDITAVEL' });
  assert.throws(() => ct.postEntry(1, contador, e.id), { code: 'NAO_RASCUNHO' });
  assert.throws(() => ct.discardDraft(1, contador, e.id, { reason: 'teste' }), { code: 'NAO_RASCUNHO' });
  assert.throws(() => ct.updateAccount(1, contador, acc('1.1.1.02'), { analytic: '0' }), { code: 'TEM_LANCAMENTOS' });
  // descartar e restaurar rascunho
  const d = ct.createEntry(1, contador, { date: day, history: 'Rascunho a descartar', lines: [L('5.3.02', '5'), L('1.1.1.02', '', '5')] });
  assert.throws(() => ct.discardDraft(1, contador, d.id, {}), { code: 'MOTIVO' });
  assert.equal(ct.discardDraft(1, contador, d.id, { reason: 'lançado por engano' }).status, 'descartado');
  assert.equal(ct.restoreDraft(1, contador, d.id).status, 'rascunho');
  ct.discardDraft(1, contador, d.id, { reason: 'lançado por engano' });
});

test('estorno: cria o inverso já lançado, liga ao original, não apaga; não estorna duas vezes; saldo volta a zero', () => {
  const day = today();
  const e = ct.createEntry(1, contador, { date: day, entity_id: filialId, history: 'Tarifa de manutenção de conta', lines: [L('5.3.02', '35,90'), L('1.1.1.02', '', '35,90')], lancar: '1' });
  assert.equal(e.status, 'lancado'); assert.equal(e.entity_id, filialId);
  assert.throws(() => ct.reverseEntry(1, contador, e.id, {}), { code: 'MOTIVO' });
  assert.throws(() => ct.reverseEntry(1, contador, e.id, { reason: 'valor errado', date: '2020-01-01' }), { code: 'DATA_ANTERIOR' });
  const r = ct.reverseEntry(1, contador, e.id, { reason: 'valor errado' });
  assert.equal(r.status, 'lancado'); assert.equal(r.origin, 'estorno'); assert.equal(r.reversal_of, e.id);
  assert.deepEqual(r.lines.map((l) => [l.account_code, l.debit_cents, l.credit_cents]), [['5.3.02', 0, 3590], ['1.1.1.02', 3590, 0]]);
  const orig = ct.entryDetail(1, leitor, e.id);
  assert.equal(orig.reversed_by_entry, r.id); assert.ok(orig.reversed_at); assert.equal(orig.status, 'lancado', 'o original continua lá');
  assert.throws(() => ct.reverseEntry(1, contador, e.id, { reason: 'de novo' }), { code: 'JA_ESTORNADO' });
  assert.throws(() => ct.reverseEntry(1, contador, r.id, { reason: 'estorno do estorno' }), { code: 'JA_ESTORNO' });
  const b = ct.balancete(1, leitor, { entity_id: filialId, from: day, to: day });
  assert.equal(b.rows.find((x) => x.code === '5.3.02').debitos_cents, 3590);
  assert.equal(saldo(b, '5.3.02'), 0, 'lançamento + estorno = zero');
  assert.ok(b.totals.ok);
});

test('fechamento do mês por CNPJ: trava lançar/estornar; rascunho pendente impede fechar; reabrir só admin com motivo', () => {
  const p = '2026-09';
  const e = ct.createEntry(1, contador, { date: '2026-09-10', history: 'Venda de veículo usado', lines: [L('1.1.1.02', '45.000,00'), L('3.1.04', '', '45.000,00')], lancar: 1 });
  const d = ct.createEntry(1, contador, { date: '2026-09-20', history: 'Rascunho de setembro', lines: [L('5.1.04', '2.000'), L('1.1.1.02', '', '2.000')] });
  assert.throws(() => ct.closePeriod(1, fechador, { period: p }), { code: 'RASCUNHOS_PENDENTES' });
  ct.discardDraft(1, contador, d.id, { reason: 'refazer em outubro' });
  assert.throws(() => ct.closePeriod(1, fechador, { period: '2999-01' }), { code: 'PERIODO_FUTURO' });
  const r = ct.closePeriod(1, fechador, { period: p });
  assert.equal(r.last_closed, p);
  assert.throws(() => ct.closePeriod(1, fechador, { period: p }), { code: 'JA_FECHADO' });
  assert.throws(() => ct.createEntry(1, contador, { date: '2026-09-15', history: 'Atrasado', lines: [L('5.1.04', '1'), L('1.1.1.02', '', '1')] }), { code: 'PERIODO_FECHADO' });
  assert.throws(() => ct.restoreDraft(1, contador, d.id), { code: 'PERIODO_FECHADO' });
  assert.throws(() => ct.reverseEntry(1, contador, e.id, { reason: 'erro', date: '2026-09-30' }), { code: 'PERIODO_FECHADO' });
  // outro CNPJ não é afetado
  assert.equal(ct.createEntry(1, contador, { entity_id: filialId, date: '2026-09-15', history: 'Filial em setembro', lines: [L('5.1.04', '1'), L('1.1.1.02', '', '1')] }).status, 'rascunho');
  ct.discardDraft(1, contador, ct.listEntries(1, leitor, { q: 'Filial em setembro' })[0].id, { reason: 'só teste' });
  // estorno com data em mês aberto é permitido (o original fica no mês fechado)
  const rv = ct.reverseEntry(1, contador, e.id, { reason: 'venda desfeita', date: '2026-10-05' });
  assert.equal(rv.date, '2026-10-05');
  // reabrir
  assert.throws(() => ct.reopenPeriod(1, fechador, { period: p, reason: 'precisa corrigir' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => ct.reopenPeriod(1, admin, { period: p, reason: 'curto' }), { code: 'MOTIVO' });
  const ro = ct.reopenPeriod(1, admin, { period: p, reason: 'Contador pediu ajuste da depreciação de setembro' });
  assert.equal(ro.periods.find((x) => x.period === p).status, 'reaberto');
  assert.deepEqual(ro.log.map((l) => l.action), ['reaberto', 'fechado']);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'contabil.mes_reaberto'").get());
  assert.equal(ct.restoreDraft(1, contador, d.id).status, 'rascunho', 'reaberto aceita de novo');
  ct.discardDraft(1, contador, d.id, { reason: 'refazer em outubro' });
  ct.closePeriod(1, fechador, { period: p });
});

test('geração assistida: faturas, Financeiro, baixa sem conta e caixa viram RASCUNHOS; idempotente; pendências; lote; divergências', () => {
  const day = today();
  const cats = caixa.listCategories(1, admin, { all: true });
  const catDiarias = cats.find((c) => c.name === 'Diárias e mensalidades').id;
  const catCombust = cats.find((c) => c.name === 'Combustível').id;
  const conta = caixa.createAccount(1, admin, { name: 'Banco Teste', type: 'conta_corrente', opening_balance: '0', entity_id: salId });
  const dinheiro = caixa.createAccount(1, admin, { name: 'Caixa loja', type: 'caixa', opening_balance: '0', entity_id: salId });
  // origens
  const inv = fat.issueInvoice(1, admin, { entity_id: filialId, customer_doc: '529.982.247-25', customer_name: 'Cliente Contábil', issue_date: day, due_date: '2099-12-31', items: [{ description: 'Diárias', qty: 3, unit: '200,00' }] });
  const os = fin.createEntry(1, admin, { audience: 'fornecedor', doc: '11222333000181', name: 'Oficina X', description: 'OS 12 - freios', amount: '800,00', source: 'manutencao', source_ref: 'os:12' });
  const avulsa = fin.createEntry(1, admin, { audience: 'cliente', doc: '52998224725', name: 'Cliente Y', description: 'Franquia de avaria', amount: '1.500,00' });
  caixa.payEntry(1, admin, os.id, { account_id: conta.id, paid_at: day });        // baixa COM conta → movimentação de caixa
  fin.updateEntry(1, admin, avulsa.id, { status: 'pago', paid_at: day });          // baixa SEM conta
  const entrada = caixa.createMovement(1, admin, { account_id: conta.id, direction: 'entrada', amount: '450,00', description: 'Diária balcão', category_id: catDiarias, date: day });
  const saida = caixa.createMovement(1, admin, { account_id: dinheiro.id, direction: 'saida', amount: '120,00', description: 'Combustível carro reserva', category_id: catCombust, date: day });
  caixa.transfer(1, admin, { from_account_id: conta.id, to_account_id: dinheiro.id, amount: '300,00', date: day });
  caixa.reverseMovement(1, admin, saida.id, { reason: 'lançado na conta errada', date: day });
  // sem regra para transferências → pendência
  ct.setMapping(1, contador, { key: 'transferencias', account_id: '' });
  const dry = ct.generate(1, contador, { from: day, to: day, dry: 1 });
  assert.equal(dry.created, 0); assert.equal(dry.dry, true);
  assert.equal(db.prepare("SELECT COUNT(*) FROM acc_entries WHERE source_key IS NOT NULL").pluck().get(), 0, 'prévia não grava');
  const types = dry.proposals.map((p) => p.source_type).sort();
  assert.deepEqual([...new Set(types)], ['caixa_mov', 'fatura', 'fin_baixa', 'fin_lancamento']);
  assert.equal(dry.pending.length, 2, 'as duas pernas da transferência esperam a regra');
  assert.match(dry.pending[0].reason, /Transferências/);
  const fatP = dry.proposals.find((p) => p.source_type === 'fatura');
  assert.equal(fatP.entity_id, filialId, 'fatura vai para o CNPJ que emitiu');
  assert.deepEqual(fatP.lines.map((l) => [l.account_code, l.debit_cents, l.credit_cents]), [['1.1.2.01', 60000, 0], ['3.1.01', 0, 60000]]);
  const osP = dry.proposals.find((p) => p.source_type === 'fin_lancamento' && p.source_id === os.id);
  assert.deepEqual(osP.lines.map((l) => [l.account_code, l.debit_cents]), [['4.1.01', 80000], ['2.1.1.01', 0]], 'OS: D manutenção / C fornecedores (regra por origem)');
  const g = ct.generate(1, contador, { from: day, to: day });
  assert.equal(g.created, dry.proposals.length);
  assert.ok(g.ids.every((id) => ct.entryDetail(1, leitor, id).status === 'rascunho'), 'nada é lançado sozinho');
  assert.equal(ct.generate(1, contador, { from: day, to: day }).created, 0, 'idempotente: não duplica');
  ct.setMapping(1, contador, { key: 'transferencias', account_id: acc('1.1.1.09') });
  const g2 = ct.generate(1, contador, { from: day, to: day });
  assert.equal(g2.created, 2); assert.equal(g2.pending.length, 0); assert.equal(g2.already_accounted, g.created);
  // movimentação de caixa: entrada com categoria → D banco / C receita; estorno de saída → inverso
  const byMov = (id) => ct.listEntries(1, leitor, {}).find((e) => e.source_type === 'caixa_mov' && e.source_id === id);
  assert.deepEqual(byMov(entrada.id).lines.map((l) => [l.account_code, l.debit_cents, l.credit_cents]), [['1.1.1.02', 45000, 0], ['3.1.01', 0, 45000]]);
  assert.deepEqual(byMov(saida.id).lines.map((l) => [l.account_code, l.debit_cents]), [['4.1.03', 12000], ['1.1.1.01', 0]]);
  const est = db.prepare("SELECT id FROM fin_movements WHERE reversal_of = ? AND kind = 'estorno'").pluck().get(saida.id);
  assert.deepEqual(byMov(est).lines.map((l) => [l.account_code, l.debit_cents]), [['1.1.1.01', 12000], ['4.1.03', 0]]);
  // lote: lança todos; balancete fecha
  const drafts = ct.listEntries(1, leitor, { status: 'rascunho', from: day, to: day }).map((e) => e.id);
  assert.throws(() => ct.postBatch(1, leitor, { ids: drafts }), { code: 'SEM_PERMISSAO' });
  const pb = ct.postBatch(1, contador, { ids: [...drafts, 999999] });
  assert.equal(pb.posted, drafts.length); assert.equal(pb.errors.length, 1);
  const b = ct.balancete(1, leitor, { from: day, to: day });
  assert.ok(b.totals.ok, 'débitos = créditos');
  assert.equal(b.totals.debitos_cents, b.totals.creditos_cents);
  assert.equal(saldo(b, '1.1.1.09'), 0, 'transferência zera a transitória');
  assert.equal(saldo(b, '2.1.1.01'), 0, 'fornecedor lançado e pago');
  // Clientes: fatura 600 (aberta) + franquia 1500 − baixa 1500 = 600 a receber
  assert.equal(saldo(ct.balancete(1, leitor, { from: day, to: day }), '1.1.2.01'), 60000);
  // sintéticas somam as filhas
  const b1 = b.rows.find((x) => x.code === '1.1.1');
  const kids = b.rows.filter((x) => x.code.startsWith('1.1.1.')).reduce((s, x) => s + x.saldo_atual_cents, 0);
  assert.equal(b1.saldo_atual_cents, kids);
  // divergência: fatura cancelada depois de contabilizada → estornar; origem cancelada não volta a gerar
  fat.cancelInvoice(1, admin, inv.id, 'Emitida para o cliente errado');
  const g3 = ct.generate(1, contador, { from: day, to: day, dry: 1 });
  const dv = g3.divergences.find((x) => /fatura foi cancelada/.test(x.reason));
  assert.ok(dv); assert.equal(dv.action, 'Estorne o lançamento');
  ct.reverseEntry(1, contador, dv.id, { reason: 'fatura cancelada' });
  const g4 = ct.generate(1, contador, { from: day, to: day });
  assert.equal(g4.created, 0, 'fatura cancelada não é gerada de novo');
  assert.ok(!g4.divergences.some((x) => x.id === dv.id));
  // período fechado: geração não cria rascunho nele
  caixa.createMovement(1, admin, { account_id: conta.id, direction: 'entrada', amount: '10,00', description: 'Setembro esquecido', category_id: catDiarias, date: '2026-09-28' });
  const g5 = ct.generate(1, contador, { from: '2026-09-01', to: '2026-09-30' });
  assert.equal(g5.created, 0); assert.match(g5.pending[0].reason, /fechado/);
});

test('DRE gerencial: receitas (líquidas das deduções) − custos − despesas; razão com saldo corrido', () => {
  const ent = emp.createEntity(1, admin, { razao: 'SAL DRE Teste Ltda', cnpj: '11444777000161' }).id;
  const d = '2026-11-10';
  const mk = (h, lines) => ct.createEntry(1, contador, { entity_id: ent, date: d, history: h, lines, lancar: 1 });
  mk('Locações do mês', [L('1.1.2.01', '1.000,00'), L('3.1.01', '', '1.000,00')]);
  mk('ISS sobre o faturamento', [L('3.2.01', '100,00'), L('2.1.3.01', '', '100,00')]);
  mk('Peças', [L('4.1.01', '300,00'), L('2.1.1.01', '', '300,00')]);
  mk('Aluguel', [L('5.1.04', '200,00'), L('1.1.1.02', '', '200,00')]);
  const r = ct.dre(1, leitor, { entity_id: ent, from: '2026-11-01', to: '2026-11-30' });
  assert.equal(r.receitas_cents, 90000); assert.equal(r.custos_cents, 30000); assert.equal(r.resultado_bruto_cents, 60000);
  assert.equal(r.despesas_cents, 20000); assert.equal(r.resultado_cents, 40000);
  assert.deepEqual(r.groups[0].contas.map((c) => [c.code, c.valor_cents]), [['3.1.01', 100000], ['3.2.01', -10000]]);
  const z = ct.razao(1, leitor, { entity_id: ent, account_id: acc('3'), from: '2026-11-01', to: '2026-11-30' });
  assert.equal(z.lines.length, 2, 'conta sintética: soma as filhas');
  assert.equal(z.saldo_final_cents, -90000);
  const bal = ct.balancete(1, leitor, { entity_id: ent, from: '2026-12-01', to: '2026-12-31' });
  assert.equal(bal.rows.find((x) => x.code === '3.1.01').saldo_anterior_cents, -100000, 'saldo anterior vem dos meses antes');
  // arquivos
  const csv = ct.reportFile(1, leitor, 'dre', 'csv', { entity_id: ent, from: '2026-11-01', to: '2026-11-30' });
  assert.match(csv.body, /= Resultado do período;400,00/);
  const x = ct.reportFile(1, leitor, 'balancete', 'xlsx', { entity_id: ent, from: '2026-11-01', to: '2026-11-30' });
  const rows = xlsx.readXlsx(x.body);
  assert.equal(rows[0][0], 'Código'); assert.equal(rows.at(-1)[5], '1600'); assert.equal(rows.at(-1)[6], '1600');
  const h = ct.reportFile(1, leitor, 'razao', 'html', { entity_id: ent, account_id: acc('3.1.01'), from: '2026-11-01', to: '2026-11-30' });
  assert.match(h.body, /Razão — 3\.1\.01/); assert.match(h.body, /GERENCIAL/);
  const ex = ct.exportEntries(1, leitor, { entity_id: ent, from: '2026-11-01', to: '2026-11-30' });
  const lines = ex.body.trim().split('\r\n');
  assert.equal(lines[0].replace('﻿', ''), ct.EXPORT_COLUMNS.join(';'));
  assert.equal(lines.length, 1 + 8, 'uma linha por partida');
  assert.match(lines[1], /^10\/11\/2026;LC-\d{6};11\.444\.777\/0001-61;SAL DRE Teste Ltda;/);
  assert.equal(xlsx.readXlsx(ct.exportEntries(1, leitor, { entity_id: ent, from: '2026-11-01', to: '2026-11-30' }, 'xlsx').body).length, 9);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'contabil.exportado_contador'").get());
});

test('isolamento entre empresas e Painel do gestor (rascunhos e último mês fechado)', () => {
  assert.deepEqual(ct.listAccounts(2, outra), []);
  assert.deepEqual(ct.listEntries(2, outra), []);
  const anyId = db.prepare('SELECT id FROM acc_entries WHERE company_id = 1 LIMIT 1').pluck().get();
  assert.throws(() => ct.entryDetail(2, outra, anyId), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => ct.reverseEntry(2, outra, anyId, { reason: 'invasão' }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => ct.createEntry(2, outra, { entity_id: salId, history: 'x', lines: [] }), { code: 'EMPRESA_INVALIDA' });
  assert.throws(() => ct.createEntry(2, outra, { history: 'Usando conta da outra', lines: [{ account_id: acc('1.1.1.02'), debit: '1' }, { account_id: acc('3.1.01'), credit: '1' }] }), { code: 'CONTA_NAO_ENCONTRADA' });
  assert.equal(ct.balancete(2, outra, {}).rows.length, 0);
  ct.createEntry(1, contador, { history: 'Rascunho para o painel', lines: [L('5.3.02', '1'), L('1.1.1.02', '', '1')] });
  const o = dash.dashboard(1, { period: '30d' }).operacao.contabilidade;
  assert.ok(o.rascunhos >= 1); assert.equal(o.ultimo_mes_fechado, '2026-09');
  assert.equal(dash.dashboard(2, { period: '30d' }).operacao.contabilidade, null, 'outra empresa sem plano: sem cartão');
});

test('rotas HTTP: permissões, lançamento, relatórios e exportações', async () => {
  assert.equal((await call(5, '/meta')).status, 403);
  assert.equal((await call(99, '/meta')).status, 401);
  const meta = await (await call(2, '/meta')).json();
  assert.equal(meta.can_post, false); assert.equal(meta.has_plan, true); assert.ok(meta.entities.length >= 2);
  assert.equal((await call(2, '/lancamentos', { method: 'POST', body: { history: 'x' } })).status, 403);
  const bad = await call(3, '/lancamentos', { method: 'POST', body: { history: 'Desbalanceado', lines: [L('1.1.1.02', '10'), L('3.1.01', '', '9')] } });
  assert.equal(bad.status, 400); assert.equal((await bad.json()).code, 'NAO_BALANCEADO');
  const e = await (await call(3, '/lancamentos', { method: 'POST', body: { history: 'Pela rota', lines: [L('1.1.1.02', '10'), L('3.1.01', '', '10')] } })).json();
  assert.equal(e.status, 'rascunho');
  const p = await (await call(3, `/lancamentos/${e.id}/lancar`, { method: 'POST', body: {} })).json();
  assert.equal(p.status, 'lancado');
  const est = await call(3, `/lancamentos/${e.id}/estornar`, { method: 'POST', body: { reason: 'teste de rota' } });
  assert.equal(est.status, 200);
  const list = await (await call(2, '/lancamentos?status=lancado')).json();
  assert.ok(list.list.some((x) => x.id === e.id));
  const b = await (await call(2, `/balancete?from=${today()}&to=${today()}`)).json();
  assert.equal(b.totals.ok, true);
  const csv = await call(2, `/relatorios/balancete.csv?from=${today()}&to=${today()}`);
  assert.equal(csv.status, 200); assert.match(csv.headers.get('content-type'), /text\/csv/); assert.match(csv.headers.get('content-disposition'), /attachment/);
  const html = await call(2, '/relatorios/dre.html');
  assert.equal(html.status, 200); assert.match(await html.text(), /DRE gerencial/);
  assert.equal((await call(2, '/relatorios/xpto.csv')).status, 400);
  const xl = await call(2, '/exportar/lancamentos.xlsx');
  assert.equal(xl.status, 200); assert.equal(xlsx.readXlsx(Buffer.from(await xl.arrayBuffer()))[0][0], 'data');
  const plano = await call(2, '/contas/exportar.csv');
  assert.match(await plano.text(), /^﻿?codigo;nome/);
  assert.equal((await call(2, '/periodos/fechar', { method: 'POST', body: { period: '2026-10' } })).status, 403);
  assert.equal((await call(4, '/periodos/fechar', { method: 'POST', body: { period: '2026-08' } })).status, 200);
  assert.equal((await call(4, '/periodos/reabrir', { method: 'POST', body: { period: '2026-08', reason: 'tentativa sem ser admin' } })).status, 403);
  const dp = await (await call(3, '/de-para', { method: 'PUT', body: { key: 'cat:999999', account_id: acc('3.1.01') } })).json();
  assert.equal(dp.code, 'REGRA_INVALIDA');
  assert.equal((await call(6, `/lancamentos/${e.id}`)).status, 404, 'outra empresa não enxerga');
});
