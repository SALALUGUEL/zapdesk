// 125 — três OPÇÕES por empresa (desligadas / no modo mais seguro por padrão), aguardando a decisão do dono:
//  1) Compras: justificativa obrigatória (mín. 10 letras) ao escolher cotação que não é a mais barata;
//  2) Financeiro: reajuste de recorrentes por índice (percentual INFORMADO por pessoa; aplica só com aprovação humana);
//  3) Cobrança (P-53): cobrança com fatura emitida que entra em acordo — avisar (padrão) | bloquear | cancelar fatura.
// Permissões (403), Lion nunca, isolamento entre empresas, auditoria e histórico.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-125-opcoes-'));
let db, c, F, fin, cob, rj, rot, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const almox = U(2, 'agent', 1, '["estoque.ver","estoque.movimentar"]');
const gestorCompras = U(3, 'agent', 1, '["compras.aprovar","estoque.ver"]');
const comprador = U(5, 'agent', 1, '["compras.solicitar","compras.gerenciar","estoque.ver"]');
const finEditor = U(6, 'agent', 1, '["financeiro.ver","financeiro.editar","faturamento.ver","faturamento.emitir"]');
const finNeg = U(9, 'agent', 1, '["financeiro.ver","financeiro.editar","financeiro.negociar","faturamento.ver","faturamento.emitir"]');
const finAprova = U(10, 'agent', 1, '["financeiro.ver","financeiro.editar","financeiro.reajustar"]');
const atendente = U(7);
const outra = U(8, 'admin', 2);
const lion = { type: 'lion' };
const CPF = '52998224725';
let LOC, OLEO, FILTRO;
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const day = (n) => new Date(Date.parse(`${today()}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const lastAudit = (action) => db.prepare('SELECT * FROM audit_log WHERE action = ? ORDER BY id DESC LIMIT 1').get(action);

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  c = await import('../src/compras.js');
  F = await import('../src/faturamento.js');
  fin = await import('../src/financeiro.js');
  cob = await import('../src/cobranca.js');
  rj = await import('../src/fin-reajuste.js');
  rot = await import('../src/fin-rotinas.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[1, 1], [2, 1], [3, 1], [5, 1], [6, 1], [7, 1], [8, 2], [9, 1], [10, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  (await import('../src/empresas.js')).defaultEntity(1);
  LOC = c.createLocation(1, almox, { name: 'Almoxarifado' });
  OLEO = c.createItem(1, almox, { code: 'OLEO', description: 'Óleo 5W30', unit: 'L', category: 'oleo', location_id: LOC.id });
  FILTRO = c.createItem(1, almox, { code: 'FILTRO', description: 'Filtro de óleo', category: 'peca', location_id: LOC.id });
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = Object.fromEntries([admin, almox, gestorCompras, comprador, finEditor, atendente, outra, finNeg, finAprova].map((a) => [a.user.id, a.user]));
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/compras', c.comprasRouter({ auth }));
  app.use('/api/financeiro', (await import('../src/financeiro-routes.js')).financeiroRouter({ auth }));
  app.use('/api/cobranca', (await import('../src/cobranca-routes.js')).cobrancaRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = async (user, url, opts = {}) => {
  const r = await fetch(base + url, { ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });
  const txt = await r.text();
  let body; try { body = JSON.parse(txt); } catch { body = txt; }
  return { status: r.status, body };
};

// ============================================================ 1) Compras
function comCotacoes() {
  let p = c.createPurchase(1, comprador, { title: 'Óleo e filtros', location_id: LOC.id, items: [{ item_id: OLEO.id, qty: 10 }, { item_id: FILTRO.id, qty: 4 }] });
  const [l1, l2] = p.items;
  p = c.addQuote(1, comprador, p.id, { supplier_name: 'Loja A (cara)', prices: { [l1.id]: '32', [l2.id]: '20' } }); // 400
  p = c.addQuote(1, comprador, p.id, { supplier_name: 'Loja B (barata)', prices: { [l1.id]: '30', [l2.id]: '22' } }); // 388
  return { p, cara: p.quotes.find((q) => /cara/.test(q.supplier_name)), barata: p.quotes.find((q) => /barata/.test(q.supplier_name)) };
}

test('compras: opção desligada por padrão — escolher a mais cara sem justificativa continua permitido', () => {
  assert.equal(c.justificativaObrigatoria(1), false);
  const { p, cara } = comCotacoes();
  const r = c.chooseQuote(1, comprador, p.id, cara.id);
  assert.equal(r.quote_id, cara.id);
});

test('compras: só quem tem compras.aprovar liga; Lion e comprador não; auditado', async () => {
  assert.throws(() => c.setComprasOpcao(1, comprador, 'compras_justificativa_cotacao', true), { status: 403 });
  assert.throws(() => c.setComprasOpcao(1, lion, 'compras_justificativa_cotacao', true), { status: 403 });
  assert.equal((await call(5, '/api/compras/opcoes', { method: 'PUT', body: { key: 'compras_justificativa_cotacao', on: true } })).status, 403);
  assert.equal((await call(7, '/api/compras/opcoes')).status, 403, 'atendente sem compras não vê');
  const r = await call(3, '/api/compras/opcoes', { method: 'PUT', body: { key: 'compras_justificativa_cotacao', on: true } });
  assert.equal(r.status, 200);
  assert.equal(r.body.opcoes.compras_justificativa_cotacao.on, true);
  assert.equal(JSON.parse(lastAudit('compras.opcao').detail).para, true);
  assert.equal(c.justificativaObrigatoria(2), false, 'outra empresa continua desligada');
});

test('compras: ligada, recusa sem justificativa (ou com menos de 10 letras), grava e audita a justificativa', async () => {
  const { p, cara, barata } = comCotacoes();
  assert.throws(() => c.chooseQuote(1, comprador, p.id, cara.id), { code: 'JUSTIFICATIVA_OBRIGATORIA' });
  assert.throws(() => c.chooseQuote(1, comprador, p.id, cara.id, { reason: 'prazo 123456789' }), { code: 'JUSTIFICATIVA_OBRIGATORIA' }, '5 letras não bastam');
  const http = await call(5, `/api/compras/pedidos/${p.id}/cotacoes/${cara.id}/escolher`, { method: 'POST', body: { reason: '' } });
  assert.equal(http.status, 400);
  assert.equal(http.body.code, 'JUSTIFICATIVA_OBRIGATORIA');
  const r = c.chooseQuote(1, comprador, p.id, cara.id, { reason: 'Entrega em dois dias' });
  assert.equal(r.choice_reason, 'Entrega em dois dias');
  const a = JSON.parse(lastAudit('compras.cotacao_escolhida').detail);
  assert.equal(a.justificativa, 'Entrega em dois dias');
  assert.equal(a.mais_barata, false);
  assert.equal(a.menor_quote_id, barata.id);
  // a mais barata não precisa de justificativa
  const { p: p2, barata: b2 } = comCotacoes();
  assert.equal(c.chooseQuote(1, comprador, p2.id, b2.id).quote_id, b2.id);
});

// ============================================================ 2) Reajuste por índice
function recorrente(start = '2024-03', amount = '1000') {
  return rot.createRecurring(1, finEditor, { audience: 'cliente', doc: CPF, name: 'Cliente Mensal', description: 'Locação mensal', amount, due_day: 10, start_month: start });
}
const thisMonth = () => today().slice(0, 7);
const curMonthNum = () => Number(thisMonth().slice(5, 7));

test('reajuste: desligado por padrão — nada é proposto; só financeiro.reajustar liga (Lion nunca)', async () => {
  const r = recorrente();
  assert.equal(rj.reajusteLigado(1), false);
  assert.equal(rj.overview(1, finEditor).enabled, false);
  assert.throws(() => rj.setIndex(1, finEditor, r.id, { index_kind: 'ipca', base_month: 1 }), { code: 'REAJUSTE_DESLIGADO' });
  assert.throws(() => rj.propose(1, finEditor, { recurring_id: r.id, pct: '4', source: 'IBGE teste' }), { code: 'REAJUSTE_DESLIGADO' });
  assert.throws(() => rj.setOption(1, finEditor, true), { status: 403 });
  assert.throws(() => rj.setOption(1, lion, true), { status: 403 });
  assert.equal((await call(6, '/api/financeiro/reajustes/opcao', { method: 'PUT', body: { on: true } })).status, 403);
  const ok = await call(10, '/api/financeiro/reajustes/opcao', { method: 'PUT', body: { on: true } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.enabled, true);
  assert.equal(rj.reajusteLigado(2), false, 'outra empresa continua desligada');
});

test('reajuste: lista na data-base, percentual informado, aprovação humana aplica e guarda o valor anterior', async () => {
  const r = recorrente('2024-01', '1000');
  rj.setIndex(1, finEditor, r.id, { index_kind: 'ipca', base_month: curMonthNum() });
  const ov = rj.overview(1, finEditor);
  const pend = ov.pendentes.find((x) => x.recurring_id === r.id);
  assert.ok(pend, 'aparece entre os que chegam à data-base');
  assert.equal(pend.apply_from, thisMonth());
  assert.throws(() => rj.propose(1, finEditor, { recurring_id: r.id, pct: '4,62' }), { code: 'SEM_FONTE' });
  assert.throws(() => rj.propose(1, finEditor, { recurring_id: r.id, pct: 'abc', source: 'IBGE — IPCA' }), { code: 'PERCENTUAL_INVALIDO' });
  assert.throws(() => rj.propose(1, lion, { recurring_id: r.id, pct: '4,62', source: 'IBGE — IPCA' }), { status: 403 });
  const p = rj.propose(1, finEditor, { recurring_id: r.id, pct: '4,62', source: 'IBGE — IPCA 12 meses (teste)' });
  assert.equal(p.status, 'proposto');
  assert.equal(p.old_cents, 100000);
  assert.equal(p.new_cents, 104620);
  assert.equal(rot.listRecurring(1, finEditor).list.find((x) => x.id === r.id).amount_cents, 100000, 'sem aprovação nada muda');
  assert.throws(() => rj.propose(1, finEditor, { recurring_id: r.id, pct: '5', source: 'IBGE — IPCA' }), { code: 'JA_EXISTE' });
  // quem só edita não aprova; Lion nunca
  assert.throws(() => rj.approve(1, finEditor, p.id), { status: 403 });
  assert.throws(() => rj.approve(1, lion, p.id), { status: 403 });
  assert.equal((await call(6, `/api/financeiro/reajustes/${p.id}/aprovar`, { method: 'POST', body: {} })).status, 403);
  assert.equal((await call(8, `/api/financeiro/reajustes/${p.id}/aprovar`, { method: 'POST', body: {} })).status, 404, 'outra empresa não enxerga');
  const ap = await call(10, `/api/financeiro/reajustes/${p.id}/aprovar`, { method: 'POST', body: {} });
  assert.equal(ap.status, 200);
  assert.equal(ap.body.status, 'aplicado');
  assert.equal(db.prepare('SELECT amount_cents FROM fin_recurring WHERE id = ?').get(r.id).amount_cents, 104620);
  const h = rj.overview(1, finEditor).historico.find((x) => x.id === p.id);
  assert.equal(h.old_cents, 100000, 'valor anterior no histórico');
  const aud = JSON.parse(lastAudit('financeiro.reajuste_aplicado').detail);
  assert.equal(aud.valor_anterior_cents, 100000);
  assert.equal(aud.valor_novo_cents, 104620);
  assert.ok(!rj.overview(1, finEditor).pendentes.find((x) => x.recurring_id === r.id), 'sai da lista de pendentes');
});

test('reajuste: menos de 12 meses é recusado (Lei 10.192/2001, art. 2º, § 1º); valor mudado após a proposta = 409', () => {
  const novo = recorrente(thisMonth(), '500');
  rj.setIndex(1, finEditor, novo.id, { index_kind: 'outro', index_label: 'IPC-Fipe (contrato)', base_month: curMonthNum() });
  assert.throws(() => rj.propose(1, finEditor, { recurring_id: novo.id, pct: '3', source: 'Contrato, cláusula 5ª' }), { code: 'MENOS_DE_12_MESES' });
  assert.throws(() => rj.setIndex(1, finEditor, novo.id, { index_kind: 'outro', base_month: 1 }), { code: 'INDICE_INVALIDO' }, '"outro" sem nome');
  const r = recorrente('2023-01', '2000');
  rj.setIndex(1, finEditor, r.id, { index_kind: 'igpm', base_month: curMonthNum() });
  const p = rj.propose(1, finEditor, { recurring_id: r.id, pct: '-0,5', source: 'FGV — IGP-M (teste)' });
  assert.equal(p.new_cents, 199000, 'índice negativo reduz');
  rot.updateRecurring(1, finEditor, r.id, { amount: '2100' });
  assert.throws(() => rj.approve(1, finAprova, p.id), { code: 'MUDOU' });
  const cx = rj.cancel(1, finEditor, p.id, { reason: 'Valor mudou' });
  assert.equal(cx.status, 'cancelado');
  assert.ok(rj.overview(1, finEditor).pendentes.find((x) => x.recurring_id === r.id), 'cancelada, volta para a lista');
  const p2 = rj.propose(1, finEditor, { recurring_id: r.id, pct: '1', source: 'FGV — IGP-M (teste)' });
  assert.equal(rj.reject(1, finAprova, p2.id, { reason: 'Contrato prevê outro índice' }).status, 'recusado');
});

// ============================================================ 3) Acordo × fatura emitida (P-53)
function cobrancaFaturada(valor = '900') {
  const e = fin.createEntry(1, finNeg, { audience: 'cliente', doc: CPF, name: 'Maria Souza', description: 'Locação', amount: valor, due_date: day(-10) });
  const x = F.issueInvoice(1, finNeg, { customer_doc: CPF, customer_name: 'Maria Souza', issue_date: day(-15), due_date: day(-10), fin_entry_id: e.id, items: [{ description: 'Locação', qty: 1, unit: valor }] });
  return { e, x };
}
const invStatus = (id) => db.prepare('SELECT status FROM invoices WHERE id = ?').get(id).status;
const events = (id) => db.prepare("SELECT detail FROM invoice_events WHERE invoice_id = ? AND kind = 'acordo' ORDER BY id").all(id).map((r) => r.detail);

test('acordo × fatura: padrão "avisar" — aviso na proposta e na aprovação, anotado no histórico; fatura continua emitida', () => {
  assert.equal(cob.acordoFaturaModo(1), 'avisar');
  const { e, x } = cobrancaFaturada();
  const sim = cob.simulate(1, { entry_ids: [e.id], parcelas: 2, first_due: day(30) });
  assert.match(sim.aviso_fatura, /fatura emitida/i);
  const p = cob.proposeAgreement(1, finNeg, { entry_ids: [e.id], parcelas: 2, first_due: day(30) });
  assert.match(p.aviso_fatura, /continua emitida/);
  const a = cob.approveAgreement(1, finNeg, p.id);
  assert.equal(a.status, 'ativo');
  assert.match(a.aviso_fatura, /continua emitida/);
  assert.equal(invStatus(x.id), 'emitida');
  assert.equal(events(x.id).length, 2, 'proposta e aprovação anotadas na fatura');
  assert.ok(F.invoiceHistory(1, x.id).some((h) => h.kind === 'acordo' && /FATURA CONTINUA EMITIDA/.test(h.text)));
});

test('acordo × fatura: só financeiro.negociar muda o modo; Lion não; inválido recusado; auditado', async () => {
  assert.throws(() => cob.setAcordoFaturaModo(1, finEditor, 'bloquear'), { status: 403 });
  assert.throws(() => cob.setAcordoFaturaModo(1, lion, 'bloquear'), { status: 403 });
  assert.equal((await call(6, '/api/cobranca/acordo-fatura', { method: 'PUT', body: { modo: 'bloquear' } })).status, 403);
  assert.equal((await call(9, '/api/cobranca/acordo-fatura', { method: 'PUT', body: { modo: 'apagar' } })).status, 400);
  const r = await call(9, '/api/cobranca/acordo-fatura', { method: 'PUT', body: { modo: 'bloquear' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.modo, 'bloquear');
  assert.equal(JSON.parse(lastAudit('financeiro.acordo_fatura_opcao').detail).para, 'bloquear');
  assert.equal(cob.acordoFaturaModo(2), 'avisar', 'outra empresa continua no padrão');
});

test('acordo × fatura: "bloquear" recusa proposta (409) e também a aprovação de proposta feita antes', async () => {
  cob.setAcordoFaturaModo(1, finNeg, 'avisar');
  const { e, x } = cobrancaFaturada('700');
  const p = cob.proposeAgreement(1, finNeg, { entry_ids: [e.id], parcelas: 1, first_due: day(20) });
  cob.setAcordoFaturaModo(1, finNeg, 'bloquear');
  const { e: outraFat } = cobrancaFaturada('300');
  assert.throws(() => cob.simulate(1, { entry_ids: [outraFat.id], parcelas: 1, first_due: day(20) }), { code: 'FATURA_EMITIDA', status: 409 });
  assert.equal((await call(9, '/api/cobranca/acordos', { method: 'POST', body: { entry_ids: [outraFat.id], parcelas: 1, first_due: day(20) } })).status, 409);
  const http = await call(9, `/api/cobranca/acordos/${p.id}/aprovar`, { method: 'POST', body: {} });
  assert.equal(http.status, 409);
  assert.equal(http.body.code, 'FATURA_EMITIDA');
  assert.equal(fin.getEntry(1, e.id).status, 'aberto');
  assert.equal(invStatus(x.id), 'emitida');
  // cobrança sem fatura segue normal mesmo bloqueando
  const solta = fin.createEntry(1, finNeg, { audience: 'cliente', doc: CPF, description: 'Avaria', amount: '200', due_date: day(-2) });
  assert.equal(cob.simulate(1, { entry_ids: [solta.id], parcelas: 1, first_due: day(10) }).faturas.length, 0);
  cob.cancelAgreement(1, finNeg, p.id, 'Teste de bloqueio');
});

test('acordo × fatura: "cancelar" cancela a fatura na aprovação (com auditoria, nunca apaga); com recibo = 409', () => {
  cob.setAcordoFaturaModo(1, finNeg, 'cancelar');
  const { e, x } = cobrancaFaturada('600');
  const p = cob.proposeAgreement(1, finNeg, { entry_ids: [e.id], parcelas: 2, first_due: day(30) });
  assert.match(p.aviso_fatura, /será CANCELADA/);
  assert.equal(invStatus(x.id), 'emitida', 'a proposta não cancela nada');
  const a = cob.approveAgreement(1, finNeg, p.id);
  assert.equal(a.faturas_canceladas.length, 1);
  const inv = db.prepare('SELECT * FROM invoices WHERE id = ?').get(x.id);
  assert.equal(inv.status, 'cancelada');
  assert.match(inv.cancel_reason, new RegExp(a.number));
  assert.equal(inv.cancelled_by, finNeg.user.id);
  const aud = JSON.parse(lastAudit('faturamento.fatura_cancelada').detail);
  assert.equal(aud.origem, 'acordo');
  assert.equal(aud.acordo, a.number);
  assert.ok(F.invoiceHistory(1, x.id).some((h) => /Fatura cancelada/.test(h.text)));
  // cancelar o acordo reabre a cobrança; a fatura continua cancelada (anotado)
  cob.cancelAgreement(1, finNeg, a.id, 'Cliente desistiu');
  assert.equal(fin.getEntry(1, e.id).status, 'aberto');
  assert.equal(invStatus(x.id), 'cancelada');
  assert.ok(events(x.id).some((t) => /continua cancelada/.test(t)));

  // fatura com recibo parcial: aprovação recusada e nada muda
  const { e: e2, x: x2 } = cobrancaFaturada('1000');
  F.issueReceipt(1, finNeg, { invoice_id: x2.id, amount: '100,00', paid_at: day(-3), method: 'pix' });
  const p2 = cob.proposeAgreement(1, finNeg, { entry_ids: [e2.id], parcelas: 1, first_due: day(15) });
  assert.throws(() => cob.approveAgreement(1, finNeg, p2.id), { code: 'FATURA_COM_RECIBO', status: 409 });
  assert.equal(invStatus(x2.id), 'emitida');
  assert.equal(fin.getEntry(1, e2.id).status, 'aberto');
  assert.equal(cob.getAgreement(1, p2.id).status, 'proposta');
  cob.setAcordoFaturaModo(1, finNeg, 'avisar');
});

test('isolamento: outra empresa não vê opções, reajustes nem acordos desta', async () => {
  const r = await call(8, '/api/financeiro/reajustes');
  assert.equal(r.status, 200);
  assert.equal(r.body.enabled, false);
  assert.equal((await call(8, '/api/cobranca/acordo-fatura')).body.modo, 'avisar');
  assert.equal(c.comprasOpcoes(2, outra).opcoes.compras_justificativa_cotacao.on, false);
});
