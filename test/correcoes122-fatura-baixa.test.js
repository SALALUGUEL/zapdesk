// 122 — Baixa/conciliação no Financeiro refletem na fatura: a cobrança ligada baixada INTEIRA pelo Financeiro, pelo
// Caixa (baixa com conta) ou pela conciliação do extrato deixa a fatura paga (data e forma da baixa), uma vez só, com
// auditoria; o estorno da baixa volta a fatura para emitida. Recibo parcial da fatura abate o saldo da cobrança
// (received_cents) no resumo, no aging e na baixa pelo Caixa, sem criar cobrança nova (nenhuma receita nova).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-122-fat-'));
let db, F, fin, caixa, cob, rot;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const fat = U(2, 'agent', 1, '["faturamento.ver","faturamento.emitir","financeiro.ver","financeiro.editar"]');
const outra = U(5, 'admin', 2);
const nova = (extra = {}) => F.issueInvoice(1, fat, { customer_doc: '529.982.247-25', customer_name: 'Cliente Teste', due_date: '2099-12-31', items: [{ description: 'Diária', qty: 2, unit: '150,00' }], ...extra });
const finRow = (id) => db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(id);
const invRow = (id) => db.prepare('SELECT * FROM invoices WHERE id = ?').get(id);
const audits = (action, id) => db.prepare('SELECT detail FROM audit_log WHERE action = ? AND entity_id = ?').all(action, String(id)).map((a) => JSON.parse(a.detail || '{}'));
let conta;

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  F = await import('../src/faturamento.js');
  fin = await import('../src/financeiro.js');
  caixa = await import('../src/caixa.js');
  cob = await import('../src/cobranca.js');
  rot = await import('../src/fin-rotinas.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c] of [[2, 1], [5, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, c);
  (await import('../src/empresas.js')).defaultEntity(1);
  conta = caixa.createAccount(1, fat, { name: 'Banco', type: 'conta_corrente', opening_balance: '0,00', opening_date: '2026-01-01' });
});

test('baixa inteira no Financeiro (sem conta) deixa a fatura paga uma vez só; estorno no Financeiro volta a emitida', () => {
  const f = nova();
  fin.updateEntry(1, fat, f.fin_entry_id, { status: 'pago', paid_at: '2026-05-10', method: 'pix' });
  const x = invRow(f.id);
  assert.equal(x.status, 'paga');
  assert.equal(x.paid_at, '2026-05-10');
  assert.equal(x.paid_method, 'pix');
  assert.equal(x.paid_by, 2);
  const a = audits('faturamento.fatura_paga', f.id);
  assert.equal(a.length, 1);
  assert.equal(a[0].origem, 'financeiro');
  assert.ok(F.invoiceDetail(1, fat, f.id).history.some((h) => /Financeiro/.test(h.text)));
  // a baixa pelo faturamento não roda de novo
  assert.throws(() => F.markPaid(1, fat, f.id, {}), { code: 'SITUACAO' });
  // reeditar a cobrança paga não gera outra baixa
  fin.updateEntry(1, fat, f.fin_entry_id, { notes: 'conferido' });
  assert.equal(audits('faturamento.fatura_paga', f.id).length, 1);
  // estorno: cobrança volta a aberto → fatura volta a emitida, com auditoria e histórico
  fin.updateEntry(1, fat, f.fin_entry_id, { status: 'aberto' });
  const y = invRow(f.id);
  assert.equal(y.status, 'emitida');
  assert.equal(y.paid_at, null);
  assert.equal(audits('faturamento.baixa_estornada', f.id)[0].origem, 'financeiro');
  assert.equal(db.prepare('SELECT COUNT(*) FROM invoice_reversals WHERE invoice_id = ?').pluck().get(f.id), 1);
});

test('baixa pelo Caixa (com conta) e estorno da movimentação refletem na fatura; baixa da fatura não duplica', () => {
  const f = nova();
  const r = caixa.payEntry(1, fat, f.fin_entry_id, { account_id: conta.id, paid_at: '2026-05-11', method: 'boleto' });
  assert.equal(r.movement.amount_cents, 30000);
  assert.equal(invRow(f.id).status, 'paga');
  assert.equal(invRow(f.id).paid_method, 'boleto');
  caixa.reverseMovement(1, fat, r.movement.id, { reason: 'Boleto devolvido' });
  assert.equal(finRow(f.fin_entry_id).status, 'aberto');
  assert.equal(invRow(f.id).status, 'emitida');
  // agora pelo faturamento: a cobrança fica paga, uma auditoria de baixa (origem manual) só
  const antes = audits('faturamento.fatura_paga', f.id).length;
  F.markPaid(1, fat, f.id, { paid_at: '2026-05-12', method: 'pix', receipt: true });
  assert.equal(finRow(f.fin_entry_id).status, 'pago');
  assert.equal(audits('faturamento.fatura_paga', f.id).length, antes + 1);
  // estorno pelo Faturamento: não cria um segundo estorno pelo gancho do Financeiro
  F.reverseBaixa(1, fat, f.id, { reason: 'Pagamento devolvido' });
  assert.equal(db.prepare('SELECT COUNT(*) FROM invoice_reversals WHERE invoice_id = ?').pluck().get(f.id), 2, 'um do Caixa, um do Faturamento');
  assert.equal(invRow(f.id).status, 'emitida');
});

test('conciliação do extrato com a cobrança da fatura deixa a fatura paga', () => {
  const f = nova();
  const t = Math.floor(Date.now() / 1000);
  const lid = Number(db.prepare("INSERT INTO fin_statement_lines (company_id, account_id, fitid, date, amount_cents, description, created_at) VALUES (1, ?, 'x122', '2026-05-13', 30000, 'PIX RECEBIDO', ?)").run(conta.id, t).lastInsertRowid);
  caixa.reconcileLine(1, fat, lid, { fin_entry_id: f.fin_entry_id });
  const x = invRow(f.id);
  assert.equal(x.status, 'paga');
  assert.equal(x.paid_at, '2026-05-13');
});

test('recibo parcial abate o saldo da cobrança (resumo, aging, Caixa) sem cobrança nova; baixa parcial recusada', () => {
  const f = nova({ customer_doc: '111.444.777-35', customer_name: 'Outro Cliente' });
  const n0 = db.prepare('SELECT COUNT(*) FROM fin_entries').pluck().get();
  const s0 = fin.summary(1).a_receber_cents;
  const ag0 = cob.aging(1).totals.total;
  const rec = F.issueReceipt(1, fat, { invoice_id: f.id, amount: '100,00', paid_at: '2026-05-14', method: 'pix' });
  const e = finRow(f.fin_entry_id);
  assert.equal(e.received_cents, 10000);
  assert.equal(e.amount_cents, 30000, 'o valor da cobrança não muda (nenhuma receita nova)');
  assert.equal(e.status, 'aberto');
  assert.equal(db.prepare('SELECT COUNT(*) FROM fin_entries').pluck().get(), n0, 'nenhuma cobrança nova');
  assert.equal(fin.summary(1).a_receber_cents, s0 - 10000);
  assert.equal(cob.aging(1).totals.total, ag0 - 10000);
  assert.equal(fin.listEntries(1, { status: 'aberto' }).find((x) => x.id === e.id).saldo_cents, 20000);
  // cancelar o recibo devolve o saldo; emitir de novo abate outra vez
  F.cancelReceipt(1, fat, rec.id, 'Recibo emitido errado');
  assert.equal(finRow(f.fin_entry_id).received_cents, null);
  F.issueReceipt(1, fat, { invoice_id: f.id, amount: '100,00', paid_at: '2026-05-14', method: 'pix' });
  // a baixa parcial do Financeiro (114) não vale para cobrança de fatura; baixar menos que o saldo também não
  assert.throws(() => rot.partialPay(1, fat, f.fin_entry_id, { paid: '50,00' }), { code: 'E_DE_FATURA' });
  assert.throws(() => caixa.payEntry(1, fat, f.fin_entry_id, { account_id: conta.id, paid: '50,00' }), { code: 'E_DE_FATURA' });
  assert.equal(invRow(f.id).status, 'emitida');
  // baixa do saldo pelo Caixa: movimentação = saldo; pago total = total da fatura; fatura paga
  const r = caixa.payEntry(1, fat, f.fin_entry_id, { account_id: conta.id, paid_at: '2026-05-15', method: 'pix' });
  assert.equal(r.movement.amount_cents, 20000);
  assert.equal(finRow(f.fin_entry_id).paid_cents, 30000);
  assert.equal(invRow(f.id).status, 'paga');
  // estorno pelo Caixa: fatura emitida e o recibo parcial (ativo) volta a abater o saldo
  caixa.reverseMovement(1, fat, r.movement.id, { reason: 'Pix devolvido' });
  assert.equal(invRow(f.id).status, 'emitida');
  assert.equal(finRow(f.fin_entry_id).received_cents, 10000);
  // baixa pelo faturamento com recibo parcial: pago total = total (sem somar duas vezes)
  F.markPaid(1, fat, f.id, { paid_at: '2026-05-16', method: 'pix' });
  assert.equal(finRow(f.fin_entry_id).paid_cents, 30000);
});

test('isolamento: outra empresa não alcança a fatura nem a cobrança', () => {
  const f = nova();
  assert.throws(() => fin.updateEntry(2, outra, f.fin_entry_id, { status: 'pago' }), { code: 'NAO_ENCONTRADO' });
  assert.equal(invRow(f.id).status, 'emitida');
  assert.throws(() => F.issueReceipt(2, outra, { invoice_id: f.id, amount: '10,00' }), (e) => e.status === 404 || e.code === 'NAO_ENCONTRADO' || e.code === 'SEM_PERMISSAO');
  assert.equal(finRow(f.fin_entry_id).received_cents, null);
});
