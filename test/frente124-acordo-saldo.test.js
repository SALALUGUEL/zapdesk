// 124 — Acordo de dívida sobre cobrança com recibo parcial de fatura (received_cents, 122): negocia o SALDO
// (valor − já recebido), não o valor cheio; encargos incidem sobre o saldo; termo mostra o já recebido; se o saldo
// mudar entre proposta e aprovação (recibo emitido/cancelado), a aprovação é recusada. Isolamento entre empresas.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-124-acordo-'));
let db, F, fin, cob;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const gestor = U(2, 'agent', 1, '["faturamento.ver","faturamento.emitir","financeiro.ver","financeiro.editar","financeiro.negociar"]');
const outra = U(5, 'admin', 2);
const CPF = '52998224725';
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const day = (n) => new Date(Date.parse(`${today()}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  F = await import('../src/faturamento.js');
  fin = await import('../src/financeiro.js');
  cob = await import('../src/cobranca.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c] of [[2, 1], [5, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, c);
  (await import('../src/empresas.js')).defaultEntity(1);
});

/** Cobrança de locação (vencida há 10 dias) faturada (fatura usa a cobrança existente) com recibo parcial. */
function cobrancaComRecibo(valor = '1000', recebido = '400,00') {
  const e = fin.createEntry(1, gestor, { audience: 'cliente', doc: CPF, name: 'Maria Souza', description: 'Locação', amount: valor, due_date: day(-10) });
  const x = F.issueInvoice(1, gestor, { customer_doc: CPF, customer_name: 'Maria Souza', issue_date: day(-15), due_date: day(-10), fin_entry_id: e.id, items: [{ description: 'Locação', qty: 1, unit: valor }] });
  const rec = F.issueReceipt(1, gestor, { invoice_id: x.id, amount: recebido, paid_at: day(-5), method: 'pix' });
  return { e, x, rec };
}

test('acordo usa o saldo (valor − recibo parcial) e os encargos incidem só sobre o saldo', () => {
  cob.saveLateRules(1, gestor, { multa_pct: '2', juros_mes_pct: '1', carencia_dias: 0, fonte: 'Contrato de teste, cláusula 9ª' });
  const { e } = cobrancaComRecibo();
  const row = fin.getEntry(1, e.id);
  assert.equal(row.amount_cents, 100000);
  assert.equal(row.received_cents, 40000);
  const sim = cob.simulate(1, { entry_ids: [e.id], parcelas: 3, first_due: day(30), incluir_encargos: true });
  assert.equal(sim.items[0].amount_cents, 60000, 'negocia o saldo, não o valor cheio');
  assert.equal(sim.items[0].received_cents, 40000);
  assert.equal(sim.original_cents, 60000);
  const enc = cob.encargosOf(1, row, today());
  assert.equal(enc.multa_cents, 1200, 'multa de 2% sobre o saldo de R$ 600');
  assert.equal(enc.juros_cents, Math.round(60000 * 100 / 10000 * 10 / 30));
  assert.equal(sim.total_cents, 60000 + enc.encargos_cents);
  assert.equal(sim.installments.reduce((s, p) => s + p.amount_cents, 0), sim.total_cents);

  const p = cob.proposeAgreement(1, gestor, { entry_ids: [e.id], parcelas: 2, first_due: day(30) });
  assert.equal(p.original_cents, 60000);
  assert.equal(p.total_cents, 60000);
  assert.equal(p.items[0].received_cents, 40000, 'guarda o já recebido');
  assert.match(cob.agreementText(p), /já recebidos/);
  const a = cob.approveAgreement(1, gestor, p.id);
  assert.equal(a.status, 'ativo');
  const parc = db.prepare("SELECT amount_cents FROM fin_entries WHERE source = 'acordo' AND agreement_id = ?").all(a.id);
  assert.equal(parc.reduce((s, x) => s + x.amount_cents, 0), 60000, 'as parcelas somam o saldo (sem cobrar de novo o que já foi recebido)');
});

test('cobrança sem recibo continua com o valor cheio; saldo zerado não entra', () => {
  const e = fin.createEntry(1, gestor, { audience: 'cliente', doc: CPF, description: 'Avaria', amount: '500', due_date: day(-3) });
  assert.equal(cob.simulate(1, { entry_ids: [e.id], parcelas: 1, first_due: day(5) }).original_cents, 50000);
  const { e: e2 } = cobrancaComRecibo('300', '300,00');
  assert.equal(fin.getEntry(1, e2.id).status, 'aberto');
  assert.throws(() => cob.simulate(1, { entry_ids: [e2.id], parcelas: 1, first_due: day(5) }), { code: 'SEM_SALDO' });
});

test('saldo mudou entre a proposta e a aprovação (recibo cancelado): aprovação recusada', () => {
  const { e, rec } = cobrancaComRecibo('800', '200,00');
  const p = cob.proposeAgreement(1, gestor, { entry_ids: [e.id], parcelas: 2, first_due: day(20) });
  assert.equal(p.total_cents, 60000);
  F.cancelReceipt(1, gestor, rec.id, 'Recibo emitido errado');
  assert.throws(() => cob.approveAgreement(1, gestor, p.id), { code: 'MUDOU' });
  assert.equal(fin.getEntry(1, e.id).status, 'aberto', 'nada foi cancelado');
});

test('outra empresa não simula nem enxerga a cobrança', () => {
  const { e } = cobrancaComRecibo('700', '100,00');
  assert.throws(() => cob.simulate(2, { entry_ids: [e.id], parcelas: 1, first_due: day(5) }), (err) => err.status === 404 || /não encontrad/i.test(err.message));
  void outra;
});
