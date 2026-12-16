// Contas, caixa e fluxo projetado (Missão M08): saldos, transferência, estorno, baixa com conta,
// importação de extrato (OFX e CSV, sem duplicar), conciliação com sugestões, fluxo projetado,
// permissões (Lion bloqueado) e isolamento entre empresas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-caixa-'));
let db, m, fin, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const editor = U(2, 'agent', 1, '["financeiro.ver","financeiro.editar"]');
const leitor = U(3, 'agent', 1, '["financeiro.ver"]');
const atendente = U(4);
const outra = U(5, 'admin', 2);
const lion = { type: 'lion' };
const CPF = '529.982.247-25';
const CNPJ = '11222333000181';

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  m = await import('../src/caixa.js');
  fin = await import('../src/financeiro.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, c);
  const express = (await import('express')).default;
  const { financeiroRouter } = await import('../src/financeiro-routes.js');
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: editor.user, 3: leitor.user, 4: atendente.user, 5: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/caixa', m.caixaRouter({ auth }));
  app.use('/api/financeiro', financeiroRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body && !(opts.body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) } });
const conta = (name, extra = {}) => m.createAccount(1, editor, { name, type: 'conta_corrente', opening_balance: '1.000,00', opening_date: '2026-01-01', ...extra });
const bal = (id) => m.accountDetail(1, leitor, id).balance_all_cents;

test('saldo = saldo inicial + movimentações; categorias iniciais da locadora', () => {
  const cats = m.listCategories(1, leitor);
  for (const n of ['Locação', 'Multas repassadas', 'Venda de veículos', 'Manutenção', 'Combustível', 'Seguro', 'IPVA/Licenciamento', 'Folha', 'Impostos', 'Aluguel', 'Marketing', 'Tarifas bancárias', 'Juros']) {
    assert.ok(cats.some((c) => c.name === n && !c.parent_id), `categoria ${n}`);
  }
  assert.ok(cats.some((c) => c.label === 'Manutenção › Peças'));
  const a = conta('Banco Teste — movimento', { bank: 'Banco Teste', agency: '0001', number: '12345-6' });
  assert.equal(a.balance_cents, 100000);
  const comb = cats.find((c) => c.name === 'Combustível');
  m.createMovement(1, editor, { account_id: a.id, direction: 'entrada', amount: '250,50', description: 'Locação avulsa', date: '2026-02-01' });
  const s = m.createMovement(1, editor, { account_id: a.id, direction: 'saida', amount: '50', description: 'Abastecimento', date: '2026-02-02', category_id: comb.id, cost_center: 'ABC1D23' });
  assert.equal(s.amount_cents, -5000);
  assert.equal(s.category_label, 'Combustível');
  assert.equal(bal(a.id), 100000 + 25050 - 5000);
  assert.throws(() => m.createMovement(1, editor, { account_id: a.id, direction: 'saida', amount: '0', description: 'x' }), { code: 'VALOR_INVALIDO' });
  assert.throws(() => m.createMovement(1, editor, { account_id: a.id, direction: 'xx', amount: '1', description: 'x' }), { code: 'DIRECAO_INVALIDA' });
  assert.throws(() => m.updateMovement(1, editor, s.id, { amount: '10' }), { code: 'NAO_EDITAVEL' });
  assert.equal(m.updateMovement(1, editor, s.id, { description: 'Abastecimento posto' }).description, 'Abastecimento posto');
  assert.ok(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'caixa.movimentacao'").get().n >= 2);
  // categoria nova (editor) e subcategoria do mesmo tipo
  const nova = m.createCategory(1, editor, { kind: 'despesa', name: 'Rastreamento' });
  assert.throws(() => m.createCategory(1, editor, { kind: 'receita', name: 'X', parent_id: nova.id }), { code: 'CATEGORIA_MAE' });
  assert.equal(m.updateCategory(1, editor, nova.id, { active: false }).active, 0);
});

test('transferência cria duas movimentações ligadas e mantém o total', () => {
  const a = conta('Conta A'); const b = conta('Caixa da loja', { type: 'caixa', opening_balance: '0' });
  const total = bal(a.id) + bal(b.id);
  const t = m.transfer(1, editor, { from_account_id: a.id, to_account_id: b.id, amount: '300,00', date: '2026-03-01' });
  assert.equal(t.movements.length, 2);
  assert.equal(t.movements[0].transfer_group, t.movements[1].transfer_group);
  assert.deepEqual(t.movements.map((x) => x.amount_cents).sort((x, y) => x - y), [-30000, 30000]);
  assert.equal(bal(a.id), 70000); assert.equal(bal(b.id), 30000);
  assert.equal(bal(a.id) + bal(b.id), total);
  assert.throws(() => m.transfer(1, editor, { from_account_id: a.id, to_account_id: a.id, amount: '1' }), { code: 'MESMA_CONTA' });
  // estornar uma perna estorna as duas
  const r = m.reverseMovement(1, editor, t.movements[0].id, { reason: 'Transferência errada' });
  assert.equal(r.reversals.length, 2);
  assert.equal(bal(a.id), 100000); assert.equal(bal(b.id), 0);
});

test('estorno mantém as duas movimentações e zera o efeito; não estorna duas vezes', () => {
  const a = conta('Conta estorno');
  const mv = m.createMovement(1, editor, { account_id: a.id, direction: 'saida', amount: '80', description: 'Pagamento indevido', date: '2026-03-05' });
  assert.throws(() => m.reverseMovement(1, editor, mv.id, {}), { code: 'MOTIVO' });
  const r = m.reverseMovement(1, editor, mv.id, { reason: 'Lançado em duplicidade' });
  assert.equal(r.reversals[0].amount_cents, 8000);
  assert.equal(r.reversals[0].reversal_of, mv.id);
  const list = m.listMovements(1, leitor, { account_id: a.id }).list;
  assert.equal(list.length, 2, 'as duas continuam');
  assert.ok(list.find((x) => x.id === mv.id).estornado);
  assert.equal(bal(a.id), 100000);
  assert.throws(() => m.reverseMovement(1, editor, mv.id, { reason: 'de novo' }), { code: 'JA_ESTORNADA' });
  assert.throws(() => m.reverseMovement(1, editor, r.reversals[0].id, { reason: 'estorno do estorno' }), { code: 'JA_ESTORNO' });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'caixa.estorno' AND entity_id = ?").get(String(mv.id)).n, 1);
});

test('baixa com conta: marca pago e cria a movimentação na mesma transação; sem conta segue como antes', async () => {
  const a = conta('Conta baixa');
  const e1 = fin.createEntry(1, editor, { audience: 'cliente', doc: CPF, description: 'Locação de março', amount: '500,00', due_date: '2026-03-10' });
  const r = m.payEntry(1, editor, e1.id, { account_id: a.id, paid_at: '2026-03-11' });
  assert.equal(r.entry.status, 'pago');
  assert.equal(r.entry.paid_at, '2026-03-11');
  assert.equal(r.movement.amount_cents, 50000);
  assert.equal(r.movement.fin_entry_id, e1.id);
  assert.equal(bal(a.id), 150000);
  assert.throws(() => m.payEntry(1, editor, e1.id, { account_id: a.id }), { code: 'SITUACAO' });
  // pagamento a fornecedor sai da conta
  const e2 = fin.createEntry(1, editor, { audience: 'fornecedor', doc: CNPJ, description: 'Oficina', amount: '200', due_date: '2026-03-12' });
  assert.equal(m.payEntry(1, editor, e2.id, { account_id: a.id }).movement.amount_cents, -20000);
  // atomicidade: conta inativa → nada muda (nem a baixa)
  const inativa = conta('Conta inativa'); m.updateAccount(1, editor, inativa.id, { active: false });
  const e3 = fin.createEntry(1, editor, { audience: 'cliente', doc: CPF, description: 'Franquia', amount: '100', due_date: '2026-03-15' });
  assert.throws(() => m.payEntry(1, editor, e3.id, { account_id: inativa.id }), { code: 'CONTA_INATIVA' });
  assert.equal(fin.getEntry(1, e3.id).status, 'aberto', 'a baixa foi desfeita junto');
  // API antiga sem conta continua funcionando
  let res = await call(2, `/api/financeiro/lancamentos/${e3.id}`, { method: 'PUT', body: JSON.stringify({ status: 'pago', paid_at: '2026-03-16' }) });
  assert.equal(res.status, 200);
  assert.equal(fin.getEntry(1, e3.id).status, 'pago');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fin_movements WHERE fin_entry_id = ?').get(e3.id).n, 0);
  // PUT com account_id faz a baixa com conta
  const e4 = fin.createEntry(1, editor, { audience: 'cliente', doc: CPF, description: 'Diárias', amount: '70', due_date: '2026-03-20' });
  res = await call(2, `/api/financeiro/lancamentos/${e4.id}`, { method: 'PUT', body: JSON.stringify({ status: 'pago', paid_at: '2026-03-20', account_id: a.id }) });
  assert.equal(res.status, 200);
  assert.equal(db.prepare('SELECT amount_cents FROM fin_movements WHERE fin_entry_id = ?').get(e4.id).amount_cents, 7000);
  // estornar a baixa reabre a cobrança
  const mv = db.prepare('SELECT id FROM fin_movements WHERE fin_entry_id = ?').get(e4.id);
  const rv = m.reverseMovement(1, editor, mv.id, { reason: 'Pix devolvido' });
  assert.equal(rv.fin_entry_reopened, e4.id);
  assert.equal(fin.getEntry(1, e4.id).status, 'aberto');
});

const OFX = `OFXHEADER:100
DATA:OFXSGML
VERSION:102
CHARSET:1252

<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>BRL<BANKTRANLIST>
<DTSTART>20260401<DTEND>20260430
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260405120000[-4:AMT]<TRNAMT>350.00<FITID>T0001<MEMO>PIX RECEBIDO CLIENTE TESTE
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260406<TRNAMT>-12.90<FITID>T0002<NAME>TARIFA<MEMO>TARIFA PACOTE
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260407<TRNAMT>-99,00<FITID>T0003<MEMO>PAGAMENTO BOLETO
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

test('OFX: lê SGML e reimportar não duplica (FITID por conta); CSV com cabeçalho também', async () => {
  const parsed = m.parseOfx(OFX);
  assert.equal(parsed.length, 3);
  assert.deepEqual(parsed.map((l) => [l.date, l.amount_cents, l.fitid]), [['2026-04-05', 35000, 'T0001'], ['2026-04-06', -1290, 'T0002'], ['2026-04-07', -9900, 'T0003']]);
  assert.equal(parsed[1].description, 'TARIFA · TARIFA PACOTE');
  const a = conta('Conta extrato');
  const r1 = m.importStatement(1, editor, a.id, Buffer.from(OFX, 'latin1'), { fileName: 'extrato.ofx' });
  assert.equal(r1.formato, 'ofx'); assert.equal(r1.novas, 3);
  const r2 = m.importStatement(1, editor, a.id, Buffer.from(OFX, 'latin1'), { fileName: 'extrato.ofx' });
  assert.equal(r2.novas, 0); assert.equal(r2.repetidas, 3);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fin_statement_lines WHERE account_id = ?').get(a.id).n, 3);
  // outra conta pode ter o mesmo FITID
  const b = conta('Outra conta extrato');
  assert.equal(m.importStatement(1, editor, b.id, Buffer.from(OFX), { fileName: 'x.ofx' }).novas, 3);
  // CSV (separador ;, valor brasileiro, linha de saldo ignorada, duas linhas iguais contam as duas)
  const csv = 'Data;Histórico;Valor\n01/05/2026;Saldo anterior;1.000,00\n02/05/2026;PIX RECEBIDO;1.234,56\n03/05/2026;TARIFA;-10,00\n03/05/2026;TARIFA;-10,00\n';
  const c1 = m.importStatement(1, editor, a.id, Buffer.from(csv), { fileName: 'extrato.csv' });
  assert.equal(c1.formato, 'csv'); assert.equal(c1.novas, 3);
  assert.equal(m.importStatement(1, editor, a.id, Buffer.from(csv), { fileName: 'extrato.csv' }).novas, 0);
  // conferir não grava
  const csv2 = 'Data,Descrição,Crédito,Débito\n2026-05-10,"Recebimento, cliente",100.00,\n2026-05-11,Aluguel,,800.00\n';
  const dry = m.importStatement(1, editor, a.id, Buffer.from(csv2), { fileName: 'e.csv', dryRun: true });
  assert.equal(dry.novas, 2);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM fin_statement_lines WHERE account_id = ? AND date >= '2026-05-10'").get(a.id).n, 0);
  assert.throws(() => m.importStatement(1, editor, a.id, Buffer.from('a;b\n1;2\n'), { fileName: 'x.csv' }), { code: 'EXTRATO_INVALIDO' });
  // pela API (multipart)
  const fd = new FormData(); fd.append('file', new Blob([csv2]), 'e.csv');
  const res = await call(2, `/api/caixa/contas/${a.id}/extrato`, { method: 'POST', body: fd });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).novas, 2);
});

test('conciliação: sugere por valor exato e data ±3 dias; confirmar movimento, cobrança (dá baixa) ou lançar da linha', () => {
  const a = conta('Conta conciliação');
  const mvOk = m.createMovement(1, editor, { account_id: a.id, direction: 'saida', amount: '99,00', description: 'Boleto oficina', date: '2026-04-09' });
  m.createMovement(1, editor, { account_id: a.id, direction: 'saida', amount: '99,00', description: 'Fora da janela', date: '2026-04-20' });
  const e = fin.createEntry(1, editor, { audience: 'cliente', doc: CPF, description: 'Locação abril', amount: '350,00', due_date: '2026-04-03' });
  fin.createEntry(1, editor, { audience: 'cliente', doc: CPF, description: 'Valor diferente', amount: '351,00', due_date: '2026-04-05' });
  m.importStatement(1, editor, a.id, Buffer.from(OFX), { fileName: 'extrato.ofx' });
  const { list } = m.listStatement(1, leitor, { account_id: a.id });
  const l350 = list.find((l) => l.amount_cents === 35000); const l99 = list.find((l) => l.amount_cents === -9900); const lTar = list.find((l) => l.amount_cents === -1290);
  assert.deepEqual(l99.suggestions.map((s) => [s.type, s.id]), [['movimento', mvOk.id]], 'só a do valor exato dentro de ±3 dias');
  assert.deepEqual(l350.suggestions.map((s) => [s.type, s.id]), [['lancamento', e.id]]);
  assert.equal(lTar.suggestions.length, 0);
  // confirmar movimento
  m.reconcileLine(1, editor, l99.id, { movement_id: mvOk.id });
  assert.equal(db.prepare('SELECT reconciled FROM fin_movements WHERE id = ?').get(mvOk.id).reconciled, 1);
  assert.throws(() => m.reconcileLine(1, editor, l99.id, { movement_id: mvOk.id }), { code: 'SITUACAO' });
  // confirmar cobrança: cria movimento e dá baixa com a data do extrato
  const before = bal(a.id);
  const r = m.reconcileLine(1, editor, l350.id, { fin_entry_id: e.id });
  assert.equal(r.movement.amount_cents, 35000); assert.equal(r.movement.reconciled, 1);
  const ent = fin.getEntry(1, e.id);
  assert.equal(ent.status, 'pago'); assert.equal(ent.paid_at, '2026-04-05');
  assert.equal(bal(a.id), before + 35000);
  // lançar da linha (tarifa) com categoria
  const tar = m.listCategories(1, leitor).find((c) => c.name === 'Tarifas bancárias');
  const r3 = m.reconcileLine(1, editor, lTar.id, { create: { category_id: tar.id } });
  assert.equal(r3.movement.amount_cents, -1290); assert.equal(r3.movement.category_id, tar.id);
  assert.equal(m.listStatement(1, leitor, { account_id: a.id }).counts.conciliado, 3);
  // desfazer volta a pendente e solta o movimento; ignorar
  m.undoLine(1, editor, l99.id);
  assert.equal(db.prepare('SELECT reconciled FROM fin_movements WHERE id = ?').get(mvOk.id).reconciled, 0);
  assert.equal(m.ignoreLine(1, editor, l99.id, { reason: 'conferido à mão' }).status, 'ignorado');
  assert.ok(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'caixa.conciliado'").get().n >= 3);
});

test('fluxo projetado: saldo atual + a receber − a pagar por vencimento, vencidos à parte, alerta de saldo negativo', () => {
  // empresa isolada para a conta ficar exata
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (3, 'Fluxo', 'fluxo', 0)").run();
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (6, 'U6', 'u6', 'x', 'agent', 3)").run();
  const adm3 = U(6, 'admin', 3);
  const a = m.createAccount(3, adm3, { name: 'Conta fluxo', opening_balance: '1000', opening_date: '2026-06-01' });
  m.createMovement(3, adm3, { account_id: a.id, direction: 'saida', amount: '200', description: 'Aluguel', date: '2026-06-05' });
  const T = '2026-06-10';
  fin.createEntry(3, adm3, { audience: 'cliente', doc: CPF, description: 'Receber dia 12', amount: '300', due_date: '2026-06-12' });
  fin.createEntry(3, adm3, { audience: 'fornecedor', doc: CNPJ, description: 'Pagar dia 15', amount: '1500', due_date: '2026-06-15' });
  fin.createEntry(3, adm3, { audience: 'cliente', doc: CPF, description: 'Receber dia 20', amount: '1000', due_date: '2026-06-20' });
  fin.createEntry(3, adm3, { audience: 'fornecedor', doc: CNPJ, description: 'Fora do horizonte', amount: '9999', due_date: '2026-08-30' });
  fin.createEntry(3, adm3, { audience: 'cliente', doc: CPF, description: 'Vencido', amount: '400', due_date: '2026-06-01' });
  const p = m.projection(3, adm3, { dias: 30, granularidade: 'dia', today: T });
  assert.equal(p.resumo.saldo_atual_cents, 80000);
  assert.equal(p.resumo.a_receber_cents, 130000);
  assert.equal(p.resumo.a_pagar_cents, 150000);
  assert.equal(p.resumo.vencidos_receber_cents, 40000);
  assert.equal(p.resumo.saldo_final_cents, 80000 + 130000 - 150000);
  assert.equal(p.resumo.menor_saldo_cents, 80000 + 30000 - 150000);
  assert.equal(p.resumo.menor_saldo_data, '2026-06-15');
  assert.deepEqual(p.resumo.negativo, { data: '2026-06-15', saldo_cents: -40000 });
  assert.equal(p.series.length, 31);
  assert.equal(p.series.find((s) => s.start === '2026-06-15').saidas_cents, 150000);
  assert.equal(p.series.at(-1).saldo_final_cents, p.resumo.saldo_final_cents);
  assert.equal(p.vencidos.length, 1); assert.equal(p.vencidos[0].dias, 9);
  // incluir vencidos soma hoje: o saldo não fica negativo
  const p2 = m.projection(3, adm3, { dias: 30, incluir_vencidos: '1', today: T });
  assert.equal(p2.resumo.menor_saldo_cents, 80000 + 40000 + 30000 - 150000);
  assert.equal(p2.resumo.negativo, null);
  // mensal com realizado dos últimos 30 dias
  const p3 = m.projection(3, adm3, { dias: 90, granularidade: 'mes', passado: 30, today: T });
  const past = p3.series.filter((s) => s.realizado);
  assert.ok(past.length >= 1);
  assert.equal(past.reduce((s, x) => s + x.saidas_cents, 0), 20000);
  assert.equal(p3.series.filter((s) => !s.realizado).at(-1).saldo_final_cents, p3.resumo.saldo_final_cents);
  assert.equal(p3.resumo.a_pagar_cents, 150000 + 999900);
});

test('permissões: atendente sem financeiro.editar e o Lion são bloqueados; leitor só vê', async () => {
  const a = conta('Conta permissões');
  assert.throws(() => m.createAccount(1, leitor, { name: 'X' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => m.listAccounts(1, atendente), { code: 'SEM_PERMISSAO' });
  assert.throws(() => m.createMovement(1, atendente, { account_id: a.id, direction: 'entrada', amount: '1', description: 'x' }), { code: 'SEM_PERMISSAO' });
  for (const fn of [() => m.listAccounts(1, lion), () => m.projection(1, lion), () => m.createAccount(1, lion, { name: 'X' }), () => m.importStatement(1, lion, a.id, Buffer.from(OFX))]) assert.throws(fn, { code: 'SEM_PERMISSAO' });
  assert.ok(m.listAccounts(1, leitor).length >= 1);
  let res = await call(3, '/api/caixa/contas', { method: 'POST', body: JSON.stringify({ name: 'Y' }) });
  assert.equal(res.status, 403); assert.equal((await res.json()).code, 'SEM_PERMISSAO');
  res = await call(4, '/api/caixa/fluxo');
  assert.equal(res.status, 403);
  res = await call(3, '/api/caixa/fluxo?dias=60');
  assert.equal(res.status, 200); assert.equal((await res.json()).dias, 60);
  res = await call(2, '/api/caixa/transferencias', { method: 'POST', body: JSON.stringify({ from_account_id: a.id, to_account_id: a.id, amount: '1' }) });
  assert.equal(res.status, 400); assert.equal((await res.json()).code, 'MESMA_CONTA');
});

test('isolamento: outra empresa não vê nem usa contas, movimentos, extrato ou cobranças daqui', () => {
  const a = conta('Conta isolada');
  const mv = m.createMovement(1, editor, { account_id: a.id, direction: 'entrada', amount: '10', description: 'x' });
  assert.ok(!m.listAccounts(2, outra).some((x) => x.id === a.id));
  assert.throws(() => m.accountDetail(2, outra, a.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => m.createMovement(2, outra, { account_id: a.id, direction: 'entrada', amount: '1', description: 'x' }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => m.reverseMovement(2, outra, mv.id, { reason: 'tentativa' }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => m.importStatement(2, outra, a.id, Buffer.from(OFX)), { code: 'NAO_ENCONTRADO' });
  const line = db.prepare('SELECT id FROM fin_statement_lines WHERE company_id = 1 LIMIT 1').get();
  assert.throws(() => m.ignoreLine(2, outra, line.id), { code: 'NAO_ENCONTRADO' });
  const e = fin.createEntry(1, editor, { audience: 'cliente', doc: CPF, description: 'Daqui', amount: '5', due_date: '2026-07-01' });
  const b2 = m.createAccount(2, outra, { name: 'Conta da outra' });
  assert.throws(() => m.payEntry(2, outra, e.id, { account_id: b2.id }), { code: 'NAO_ENCONTRADO' });
  assert.equal(m.listMovements(2, outra).list.length, 0);
  assert.equal(m.projection(2, outra, { dias: 30 }).resumo.a_receber_cents, 0);
  assert.ok(m.listCategories(2, outra).every((c) => c.company_id === 2));
});

test('painel: resumo do caixa só para quem tem contas', async () => {
  const dash = await import('../src/lion/dashboard.js');
  const s1 = dash.dashboard(1, { period: '30d' }).operacao.caixa;
  assert.ok(s1 && s1.contas >= 1 && typeof s1.saldo_cents === 'number' && typeof s1.menor_saldo_30_cents === 'number');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (9, 'Vazia', 'vazia', 0)").run();
  assert.equal(dash.dashboard(9, { period: '30d' }).operacao.caixa, null);
});
