// SAL FINANCE rodada 2 (migração 103): adiantamentos e reembolsos da equipe (comprovante cifrado, alçada
// despesa_equipe, pagamento gera movimentação, prestação de contas com saldo a devolver/complementar) e cartões
// corporativos (limite, portador, despesas com comprovante e conferência, fechamento gera a conta a pagar,
// baixa rateada). Permissões (403/404), isolamento entre empresas e o Lion bloqueado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-findesp-'));
let db, d, cx, fin, orc, alc, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const editor = U(2, 'agent', 1, '["financeiro.ver","financeiro.editar","orcamento.ver","orcamento.editar","relatorios.ver"]');
const leitor = U(3, 'agent', 1, '["financeiro.ver"]');
const func = U(4, 'agent', 1, '[]');                                   // funcionário comum
const outra = U(5, 'admin', 2);
const aprov = U(6, 'agent', 1, '["financeiro.aprovar_despesas"]');
const aprov2 = U(7, 'agent', 1, '["financeiro.aprovar_despesas"]');
const func2 = U(8, 'agent', 1, '[]');
const lion = { type: 'lion' };
const CNPJ = '11222333000181';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('comprovante-de-teste-0000')]);
const file = (name = 'nota.png') => ({ buffer: PNG, originalname: name });
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const day = (n, from = today()) => new Date(Date.parse(`${from}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
let acc, catComb, catManut;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  d = await import('../src/fin-despesas.js');
  cx = await import('../src/caixa.js');
  fin = await import('../src/financeiro.js');
  orc = await import('../src/orcamento.js');
  alc = await import('../src/alcadas.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  const all = { 1: admin, 2: editor, 3: leitor, 4: func, 5: outra, 6: aprov, 7: aprov2, 8: func2 };
  for (const [id, a] of Object.entries(all)) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(Number(id), a.user.name, `u${id}`, a.user.role, a.user.company_id, a.user.permissions);
  const express = (await import('express')).default;
  const { finGestaoRouter } = await import('../src/fin-gestao-routes.js');
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => { const a = all[req.get('x-user')]; if (!a) return res.status(401).json({ error: 'login' }); req.user = a.user; return next(); };
  app.use('/api/financas', finGestaoRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  acc = cx.createAccount(1, editor, { name: 'Banco', opening_balance: '50000', opening_date: day(-60) }).id;
  const cats = cx.listCategories(1, editor);
  catComb = cats.find((c) => c.name === 'Combustível').id;
  catManut = cats.find((c) => c.name === 'Manutenção' && !c.parent_id).id;
  orc.createCostCenter(1, editor, { code: 'ADM', name: 'Administrativo' });
  orc.createCostCenter(1, editor, { code: 'OPER', name: 'Operação' });
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });

test('Lion bloqueado em despesas e cartões', () => {
  assert.throws(() => d.createRequest(1, lion, { kind: 'reembolso', purpose: 'x' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => d.approve(1, lion, 1), { code: 'SEM_PERMISSAO' });
  assert.throws(() => d.pay(1, lion, 1, {}), { code: 'SEM_PERMISSAO' });
  assert.throws(() => d.createCard(1, lion, { name: 'x' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => d.closeInvoice(1, lion, 1), { code: 'SEM_PERMISSAO' });
  assert.throws(() => alc.checkAlcada(1, 'despesa_equipe', 100, lion, { refId: 1 }), { code: 'SEM_PERMISSAO' });
  assert.ok(alc.TIPOS.despesa_equipe);
});

test('reembolso: comprovante obrigatório e cifrado, aprovação sem autoaprovação, pagamento gera movimentação rateada', () => {
  const r = d.createRequest(1, func, { kind: 'reembolso', purpose: 'Viagem a Rondonópolis' });
  assert.equal(r.status, 'rascunho'); assert.match(r.number, /^DP-\d{4}-0001$/);
  assert.throws(() => d.submit(1, func, r.id), { code: 'SEM_ITENS' });
  assert.throws(() => d.addItem(1, func, r.id, { date: day(-2), description: 'Combustível', amount: '150' }), { code: 'SEM_COMPROVANTE' });
  assert.throws(() => d.addItem(1, func, r.id, { date: day(2), description: 'Futuro', amount: '1' }, file()), { code: 'DATA_FUTURA' });
  d.addItem(1, func, r.id, { date: day(-2), description: 'Combustível', amount: '150', category_id: catComb, cost_center: 'OPER' }, file());
  const v = d.addItem(1, func, r.id, { date: day(-2), description: 'Peça', amount: '50', category_id: catManut, cost_center: 'ADM' }, file('peca.png'));
  assert.equal(v.amount_cents, 20000);
  // comprovante cifrado no disco; só a pessoa e o financeiro abrem
  const it = db.prepare('SELECT * FROM fin_expense_items WHERE request_id = ? ORDER BY id LIMIT 1').get(r.id);
  const raw = fs.readFileSync(path.join(process.env.DATA_DIR, 'despesas', it.file));
  assert.ok(!raw.includes(PNG.subarray(0, 8))); assert.ok(!raw.includes(Buffer.from('comprovante-de-teste')));
  assert.deepEqual(d.itemFile(1, func, r.id, it.id).buffer, PNG);
  assert.deepEqual(d.itemFile(1, leitor, r.id, it.id).buffer, PNG);
  assert.throws(() => d.itemFile(1, func2, r.id, it.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => d.getRequest(2, outra, r.id), { code: 'NAO_ENCONTRADO' });
  // outra pessoa não mexe nos itens
  assert.throws(() => d.addItem(1, func2, r.id, { date: day(-1), description: 'x', amount: '1' }, file()), { code: 'NAO_ENCONTRADO' });
  d.submit(1, func, r.id);
  assert.throws(() => d.addItem(1, func, r.id, { date: day(-1), description: 'x', amount: '1' }, file()), { code: 'SITUACAO' });
  // quem pede não aprova; quem não tem a permissão também não
  assert.throws(() => d.approve(1, func, r.id), { code: 'SEM_PERMISSAO' });
  assert.throws(() => d.approve(1, editor, r.id), { code: 'SEM_PERMISSAO' });
  assert.throws(() => d.pay(1, editor, r.id, { account_id: acc }), { code: 'SITUACAO' });
  const ap = d.approve(1, aprov, r.id, { comentario: 'ok' });
  assert.equal(ap.status, 'aprovado');
  assert.throws(() => d.pay(1, leitor, r.id, { account_id: acc }), { code: 'SEM_PERMISSAO' });
  const paid = d.pay(1, editor, r.id, { account_id: acc, date: day(-1) });
  assert.equal(paid.status, 'encerrado');
  const m = db.prepare('SELECT * FROM fin_movements WHERE id = ?').get(paid.movement_id);
  assert.equal(m.amount_cents, -20000); assert.equal(m.kind, 'reembolso');
  const sp = db.prepare('SELECT * FROM fin_movement_splits WHERE movement_id = ? AND removed_at IS NULL ORDER BY n').all(m.id);
  assert.deepEqual(sp.map((s) => [s.category_id, s.cost_center, s.amount_cents]), [[catComb, 'OPER', -15000], [catManut, 'ADM', -5000]]);
  assert.ok(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action IN ('despesas.aprovada','despesas.paga','despesas.comprovante_aberto')").pluck().get() >= 3);
});

test('segregação: aprovador não aprova o próprio pedido; financeiro não paga o próprio', () => {
  const r = d.createRequest(1, aprov, { kind: 'adiantamento', purpose: 'Evento', amount: '100' });
  d.submit(1, aprov, r.id);
  assert.throws(() => d.approve(1, aprov, r.id), { code: 'AUTOAPROVACAO' });
  assert.ok(!d.approvalQueue(1, aprov).some((x) => x.id === r.id));
  assert.ok(d.approvalQueue(1, aprov2).some((x) => x.id === r.id));
  d.approve(1, aprov2, r.id);
  const own = d.createRequest(1, editor, { kind: 'adiantamento', purpose: 'Compra', amount: '10' });
  d.submit(1, editor, own.id); d.approve(1, aprov, own.id);
  assert.throws(() => d.pay(1, editor, own.id, { account_id: acc }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => d.cancelRequest(1, aprov, r.id, {}), { code: 'SITUACAO' }); // já aprovado: não cancela
});

test('alçada com 2 etapas para despesa_equipe e fila "Aguardando minha aprovação"', () => {
  const l1 = alc.createLevel(1, admin, { name: 'Gestor', user_ids: [6] });
  const l2 = alc.createLevel(1, admin, { name: 'Diretoria', user_ids: [7] });
  alc.createRule(1, admin, { tipo: 'despesa_equipe', min: '5000', max: '', level1_id: l1.id, level2_id: l2.id });
  const r = d.createRequest(1, func, { kind: 'adiantamento', purpose: 'Viagem longa', amount: '6000' });
  d.submit(1, func, r.id);
  assert.ok(alc.myQueue(1, aprov).some((x) => x.tipo === 'despesa_equipe' && x.ref_id === r.id));
  assert.throws(() => d.approve(1, aprov2, r.id), { code: 'FORA_DA_ALCADA' });
  const s1 = d.approve(1, aprov, r.id);
  assert.equal(s1.status, 'solicitado'); assert.equal(s1.alcada_resultado.concluida, false);
  const s2 = d.approve(1, aprov2, r.id);
  assert.equal(s2.status, 'aprovado');
  // reprovação de outro pedido
  const x = d.createRequest(1, func, { kind: 'adiantamento', purpose: 'Outra viagem', amount: '5500' });
  d.submit(1, func, x.id);
  assert.throws(() => d.reject(1, aprov, x.id, {}), { code: 'MOTIVO' });
  assert.equal(d.reject(1, aprov, x.id, { reason: 'Sem orçamento' }).status, 'reprovado');
});

test('adiantamento: pagamento, prestação de contas com saldo a devolver; realizado só conta o gasto', () => {
  const r = d.createRequest(1, func, { kind: 'adiantamento', purpose: 'Viagem a Sinop', amount: '1000', cost_center: 'OPER' });
  assert.equal(r.amount_cents, 100000);
  d.submit(1, func, r.id); d.approve(1, aprov, r.id);
  const p = d.pay(1, editor, r.id, { account_id: acc, date: day(-3) });
  assert.equal(p.status, 'pago');
  assert.equal(db.prepare('SELECT kind FROM fin_movements WHERE id = ?').pluck().get(p.movement_id), 'adiantamento');
  assert.throws(() => d.submit(1, func, r.id), { code: 'SEM_ITENS' });
  d.addItem(1, func, r.id, { date: day(-2), description: 'Diesel', amount: '600', category_id: catComb }, file());
  d.addItem(1, func, r.id, { date: day(-2), description: 'Pneu', amount: '100', category_id: catManut }, file());
  const s = d.submit(1, func, r.id);
  assert.equal(s.status, 'prestacao'); assert.equal(s.prestacao_cents, 70000);
  // prestação devolvida para correção e reenviada
  assert.equal(d.reject(1, aprov, r.id, { reason: 'Falta nota do pedágio' }).status, 'pago');
  d.submit(1, func, r.id);
  const ok = d.approve(1, aprov, r.id);
  assert.equal(ok.status, 'devolver'); assert.equal(ok.saldo_cents, 30000);
  const sp = db.prepare('SELECT * FROM fin_movement_splits WHERE movement_id = ? AND removed_at IS NULL ORDER BY n').all(p.movement_id);
  assert.deepEqual(sp.map((x) => [x.category_id, x.amount_cents, x.transit]), [[catComb, -60000, 0], [catManut, -10000, 0], [null, -30000, 1]]);
  assert.throws(() => d.registerReturn(1, leitor, r.id, { account_id: acc }), { code: 'SEM_PERMISSAO' });
  const end = d.registerReturn(1, editor, r.id, { account_id: acc, date: day(-1) });
  assert.equal(end.status, 'encerrado');
  assert.equal(db.prepare('SELECT amount_cents FROM fin_movements WHERE id = ?').pluck().get(end.settle_movement_id), 30000);
  // BI por centro de custo: combustível 600 (o adiantamento inteiro e a devolução não entram)
  const rep = orc.runReport(1, editor, 'centros_custo', { from: day(-3), to: day(-1) });
  const comb = rep.rows.filter((x) => x[2] === 'Combustível').reduce((a, x) => a + x[3], 0);
  const semCat = rep.rows.filter((x) => x[2] === 'Sem categoria').reduce((a, x) => a + x[3], 0);
  assert.equal(comb, 60000 + 15000); // + o reembolso do teste anterior (dia -1)
  assert.equal(semCat, 0);
});

test('adiantamento com gasto maior: complemento pago pela empresa, soma por categoria exata', () => {
  const r = d.createRequest(1, func2, { kind: 'adiantamento', purpose: 'Feira', amount: '100' });
  d.submit(1, func2, r.id); d.approve(1, aprov, r.id);
  const p = d.pay(1, editor, r.id, { account_id: acc });
  d.addItem(1, func2, r.id, { date: day(0), description: 'Hotel', amount: '100', category_id: catManut }, file());
  d.addItem(1, func2, r.id, { date: day(0), description: 'Combustível', amount: '50', category_id: catComb }, file());
  d.submit(1, func2, r.id);
  const ok = d.approve(1, aprov, r.id);
  assert.equal(ok.status, 'complementar'); assert.equal(ok.saldo_cents, -5000);
  const c = d.pay(1, editor, r.id, { account_id: acc });
  assert.equal(c.status, 'encerrado');
  const mov = [p.movement_id, c.settle_movement_id];
  const parts = db.prepare(`SELECT category_id, SUM(amount_cents) AS v FROM fin_movement_splits WHERE removed_at IS NULL AND movement_id IN (${mov.join(',')}) GROUP BY category_id`).all();
  assert.deepEqual(Object.fromEntries(parts.map((x) => [x.category_id, x.v])), { [catManut]: -10000, [catComb]: -5000 });
});

test('despesas pela API: funcionário vê só as suas, não aprova (403); outra empresa 404', async () => {
  const mine = await (await call(4, '/api/financas/despesas')).json();
  assert.ok(mine.list.length && mine.list.every((x) => x.user_id === 4));
  const all = await (await call(4, '/api/financas/despesas?todas=1')).json();
  assert.equal(all.todas, false);
  assert.equal((await call(4, '/api/financas/despesas/aprovar')).status, 403);
  const id = mine.list[0].id;
  assert.equal((await call(5, `/api/financas/despesas/${id}`)).status, 404);
  assert.equal((await call(8, `/api/financas/despesas/${id}`)).status, 404);
  assert.equal((await call(4, `/api/financas/despesas/${id}/pagar`, { method: 'POST', body: { account_id: acc } })).status, 403);
  const res = await (await call(4, '/api/financas/despesas/resumo')).json();
  assert.equal(typeof res.total, 'number');
});

test('cartões: só 4 dígitos, portador lança, outra pessoa confere, fechamento gera a conta a pagar, baixa rateada', () => {
  assert.throws(() => d.createCard(1, func, { name: 'X', closing_day: 5, due_day: 15 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => d.createCard(1, editor, { name: 'X', last4: '4111111111111111', closing_day: 5, due_day: 15 }), { code: 'NUMERO_COMPLETO' });
  const card = d.createCard(1, editor, { name: 'Corporativo Comercial', brand: 'Visa', last4: '1234', holder_user_id: 4, limit: '1000', closing_day: 28, due_day: 10 });
  assert.equal(card.holder, 'U4');
  assert.equal(d.listCards(1, func).list.length, 1); assert.equal(d.listCards(1, func2).list.length, 0);
  assert.throws(() => d.listInvoices(1, func2, card.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => d.listInvoices(2, outra, card.id), { code: 'NAO_ENCONTRADO' });
  // datas da fatura
  assert.equal(d.refMonthFor({ closing_day: 28 }, '2026-12-29'), '2027-01');
  assert.equal(d.refMonthFor({ closing_day: 28 }, '2026-12-28'), '2026-12');
  assert.deepEqual(d.invoiceDates({ closing_day: 28, due_day: 10 }, '2026-02'), { closing_date: '2026-02-28', due_date: '2026-03-10' });
  assert.deepEqual(d.invoiceDates({ closing_day: 5, due_day: 15 }, '2026-02'), { closing_date: '2026-02-05', due_date: '2026-02-15' });
  const dt = day(-1);
  const a = d.addExpense(1, func, card.id, { date: dt, description: 'Posto', amount: '300', category_id: catComb, cost_center: 'OPER' }, file());
  const inv = a.invoice;
  d.addExpense(1, editor, card.id, { date: dt, description: 'Oficina', amount: '900', category_id: catManut, cost_center: 'ADM', invoice_id: inv.id });
  const w = d.addExpense(1, editor, card.id, { date: dt, description: 'Estorno posto', amount: '-50', category_id: catComb, cost_center: 'OPER', invoice_id: inv.id });
  assert.match(w.aviso, /passou do limite/);
  assert.equal(d.listCards(1, editor).list[0].usado_cents, 115000);
  // o portador não confere (nem tem a permissão); sem comprovante precisa de explicação
  const ids = d.invoiceDetail(1, editor, inv.id).list.map((x) => x.id);
  assert.throws(() => d.checkExpense(1, func, ids[0], { status: 'conferida' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => d.closeInvoice(1, editor, inv.id), { code: 'A_CONFERIR' });
  d.checkExpense(1, editor, ids[0], { status: 'conferida' });
  assert.throws(() => d.checkExpense(1, editor, ids[1], { status: 'conferida' }), { code: 'SEM_COMPROVANTE' });
  d.updateExpense(1, func, ids[1], {}, file('oficina.png')); // o portador anexa depois
  d.checkExpense(1, editor, ids[1], { status: 'conferida' });
  assert.throws(() => d.checkExpense(1, editor, ids[2], { status: 'contestada' }), { code: 'MOTIVO' });
  d.checkExpense(1, editor, ids[2], { status: 'conferida', note: 'crédito do posto, sem comprovante' });
  assert.throws(() => d.closeInvoice(1, editor, inv.id), { code: 'SEM_EMISSOR' });
  d.updateCard(1, editor, card.id, { issuer_doc: CNPJ, issuer_name: 'Banco Emissor' });
  assert.throws(() => d.closeInvoice(1, leitor, inv.id), { code: 'SEM_PERMISSAO' });
  const closed = d.closeInvoice(1, editor, inv.id);
  assert.equal(closed.invoice.status, 'fechada'); assert.equal(closed.invoice.total_cents, 115000);
  const e = fin.getEntry(1, closed.invoice.fin_entry_id);
  assert.equal(e.audience, 'fornecedor'); assert.equal(e.doc, CNPJ); assert.equal(e.amount_cents, 115000); assert.equal(e.visible, 0); assert.equal(e.source, 'cartao_fatura'); assert.equal(e.status, 'aberto');
  assert.throws(() => d.addExpense(1, editor, card.id, { date: dt, description: 'Tarde', amount: '1', invoice_id: inv.id }), { code: 'FATURA_FECHADA' });
  // reabre (conta cancelada) e fecha de novo sem colidir
  d.reopenInvoice(1, editor, inv.id, { reason: 'conferir valor' });
  assert.equal(fin.getEntry(1, e.id).status, 'cancelado');
  const again = d.closeInvoice(1, editor, inv.id);
  assert.notEqual(again.invoice.fin_entry_id, e.id);
  // baixa com conta: movimentação rateada por categoria/centro
  const pay = cx.payEntry(1, editor, again.invoice.fin_entry_id, { account_id: acc });
  const sp = db.prepare('SELECT category_id, cost_center, amount_cents, source FROM fin_movement_splits WHERE movement_id = ? AND removed_at IS NULL ORDER BY n').all(pay.movement.id);
  assert.deepEqual(sp.map((x) => [x.category_id, x.cost_center, x.amount_cents, x.source]), [[catComb, 'OPER', -25000, 'cartao'], [catManut, 'ADM', -90000, 'cartao']]);
  assert.throws(() => d.reopenInvoice(1, editor, inv.id, { reason: 'x' }), { code: 'JA_PAGA' });
  assert.equal(d.listCards(1, editor).list[0].usado_cents, 0);
  // comprovante: portador e financeiro abrem; outra pessoa não
  assert.deepEqual(d.expenseFile(1, func, ids[0]).buffer, PNG);
  assert.throws(() => d.expenseFile(1, func2, ids[0]), { code: 'NAO_ENCONTRADO' });
});

test('cartões: importação da fatura (OFX) sem duplicar; API 403 para quem não gerencia', async () => {
  const card = d.createCard(1, editor, { name: 'Frota', last4: '9876', closing_day: 31, due_day: 10, issuer_doc: CNPJ });
  const ymd = day(-1).replace(/-/g, '');
  const ofx = `OFXHEADER:100\n<OFX><CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>${ymd}<TRNAMT>-120.50<FITID>A1<MEMO>POSTO SHELL</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>${ymd}<TRNAMT>20.00<FITID>A2<MEMO>ESTORNO</STMTTRN>
</BANKTRANLIST></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>`;
  const dry = d.importExpenses(1, editor, card.id, Buffer.from(ofx), { fileName: 'fatura.ofx', dryRun: true });
  assert.equal(dry.novas, 2); assert.equal(db.prepare('SELECT COUNT(*) FROM fin_card_expenses WHERE card_id = ?').pluck().get(card.id), 0);
  const r = d.importExpenses(1, editor, card.id, Buffer.from(ofx), { fileName: 'fatura.ofx' });
  assert.equal(r.novas, 2);
  const amounts = db.prepare('SELECT amount_cents FROM fin_card_expenses WHERE card_id = ? ORDER BY id').pluck().all(card.id);
  assert.deepEqual(amounts, [12050, -2000]);
  assert.equal(d.importExpenses(1, editor, card.id, Buffer.from(ofx), { fileName: 'fatura.ofx' }).repetidas, 2);
  assert.equal((await call(4, '/api/financas/cartoes', { method: 'POST', body: { name: 'x', closing_day: 1, due_day: 10 } })).status, 403);
  assert.equal((await call(3, `/api/financas/cartoes/${card.id}/faturas`)).status, 200);
  assert.equal((await call(5, `/api/financas/cartoes/${card.id}/faturas`)).status, 404);
});

test('restrito às suas unidades: não gerencia cartões nem regras/premissas; continua pedindo a própria despesa', async () => {
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (9, 'U9', 'u9', 'x', 'agent', 1, '[\"financeiro.ver\",\"financeiro.editar\"]')").run();
  db.prepare("INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (9, 1, 1, datetime('now'))").run();
  const rest = U(9, 'agent', 1, '["financeiro.ver","financeiro.editar"]');
  assert.throws(() => d.createCard(1, rest, { name: 'X', closing_day: 5, due_day: 15 }), { code: 'SEM_PERMISSAO' });
  assert.equal(d.listCards(1, rest).meus, true);
  assert.equal(d.listRequests(1, rest, { todas: '1' }).todas, false);
  const r = d.createRequest(1, rest, { kind: 'adiantamento', purpose: 'Própria', amount: '10' });
  assert.equal(r.user_id, 9);
  const g = await import('../src/fin-gestao.js');
  assert.ok(g.scenarioFlow(1, rest, {}).cenarios.length === 3);
});
