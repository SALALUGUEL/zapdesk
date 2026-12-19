// Sobras rodada 5 (frente 121) — baixa do GATEWAY como movimentação na conta "Gateway (Asaas)" do Caixa
// (src/fin-gateway-conta.js). Sem rede: o evento do gateway é entregue direto ao núcleo (processarEvento) e ao gancho
// da 119. Sem conta do gateway: nada muda. Com conta: uma entrada só (idempotente), estorno revertendo uma vez só,
// estorno humano da baixa não estorna de novo; isolamento entre empresas; o Lion não cria a conta.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-sobras5-gw-'));
let db, fat, pg, cx, fro, gw, perms;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const leitor = U(3, 'agent', 1, '["financeiro.ver"]');
const outra = U(4, 'admin', 2);
const lion = { type: 'lion' };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  fat = await import('../src/faturamento.js');
  pg = await import('../src/pagamentos/index.js');
  cx = await import('../src/caixa.js');
  fro = await import('../src/fin-reserva-online.js');
  gw = await import('../src/fin-gateway-conta.js');
  perms = await import('../src/core/permissions.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c, role] of [[1, 1, 'admin'], [3, 1, 'agent'], [4, 2, 'admin']]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u${id}`, role, c);
  const emp = await import('../src/empresas.js');
  emp.defaultEntity(1);
  emp.createEntity(2, outra, { razao: 'Outra Locadora Ltda', cnpj: '11444777000161' });
});

let seq = 0;
function faturaComCobranca(cid = 1, actor = admin) {
  const x = fat.issueInvoice(cid, actor, { customer_doc: '529.982.247-25', customer_name: 'Cliente Pagador', customer_phone: '(65) 99999-1234', due_date: '2099-12-31', items: [{ description: 'Diária', qty: 2, unit: '150,00' }] });
  const inv = db.prepare('SELECT * FROM invoices WHERE id = ?').get(x.id);
  seq += 1;
  const ref = `pay_teste_${cid}_${seq}`;
  const t = Math.floor(Date.now() / 1000);
  const id = Number(db.prepare(`INSERT INTO gateway_charges (company_id, provider, environment, invoice_id, fin_entry_id, kind, status, amount_cents, due_date, provider_ref, created_by, created_at, updated_at)
    VALUES (?, 'asaas', 'sandbox', ?, ?, 'pix', 'pendente', ?, '2099-12-31', ?, 1, ?, ?)`).run(cid, inv.id, inv.fin_entry_id, inv.total_cents, ref, t, t).lastInsertRowid);
  return { inv, ref, chargeId: id };
}
const paga = (cid, ref, id, valor = 30000) => pg.processarEvento(cid, 'asaas', { eventoId: id, tipo: 'PAYMENT_RECEIVED', acao: 'paga', ref, valorCents: valor, liquidoCents: valor - 159, pagoEm: '2026-12-17', forma: 'pix' });
const estorna = (cid, ref, id) => pg.processarEvento(cid, 'asaas', { eventoId: id, tipo: 'PAYMENT_REFUNDED', acao: 'estornada', ref });
const movs = (cid) => db.prepare('SELECT * FROM fin_movements WHERE company_id = ? ORDER BY id').all(cid);

test('sem conta do gateway: baixa automática igual à de sempre (nenhuma movimentação)', () => {
  assert.equal(gw.gatewayAccount(1), null);
  const { inv, ref } = faturaComCobranca();
  assert.equal(paga(1, ref, 'ev-sem-conta').result, 'baixa_registrada');
  assert.equal(db.prepare('SELECT status FROM invoices WHERE id = ?').get(inv.id).status, 'paga');
  assert.equal(movs(1).length, 0);
});

test('conta do gateway: só pessoa com financeiro.editar cadastra; aparece nos tipos do Caixa', () => {
  assert.equal(cx.ACCOUNT_TYPES.gateway, 'Gateway de pagamento (Asaas)');
  assert.throws(() => cx.createAccount(1, lion, { name: 'Asaas', type: 'gateway' }), (e) => e instanceof perms.PermissionError);
  assert.throws(() => cx.createAccount(1, leitor, { name: 'Asaas', type: 'gateway' }), (e) => e instanceof perms.PermissionError);
  const a = cx.createAccount(1, admin, { name: 'Asaas (gateway)', type: 'gateway' });
  assert.equal(a.type_label, 'Gateway de pagamento (Asaas)');
  assert.equal(gw.gatewayAccount(1).id, a.id);
  assert.equal(gw.gatewayAccount(2), null, 'outra empresa sem conta');
});

test('fatura paga pelo gateway: uma entrada só (evento repetido e outro id de evento não duplicam); estorno reverte uma vez', () => {
  const acc = gw.gatewayAccount(1);
  const { inv, ref, chargeId } = faturaComCobranca();
  assert.equal(paga(1, ref, 'ev-1').result, 'baixa_registrada');
  assert.equal(paga(1, ref, 'ev-1').duplicate, true);
  assert.equal(paga(1, ref, 'ev-1b').result, 'ja_registrada');
  const m = movs(1).filter((x) => x.gateway_ref === gw.refFatura(chargeId));
  assert.equal(m.length, 1);
  assert.equal(m[0].account_id, acc.id);
  assert.equal(m[0].amount_cents, 30000, 'valor bruto');
  assert.equal(m[0].kind, 'baixa');
  assert.equal(m[0].fin_entry_id, inv.fin_entry_id);
  assert.equal(m[0].date, '2026-12-17');
  assert.match(m[0].description, /líquido informado pelo gateway/);
  assert.equal(cx.balanceOf(acc.id), 30000);
  // estorno no gateway: inversa uma vez; a fatura continua paga (regra de sempre: a pessoa estorna a baixa)
  assert.equal(estorna(1, ref, 'ev-2').result, 'estornada');
  estorna(1, ref, 'ev-2b');
  const e = movs(1).filter((x) => x.gateway_ref === `${gw.refFatura(chargeId)}:estorno`);
  assert.equal(e.length, 1);
  assert.equal(e[0].amount_cents, -30000);
  assert.equal(e[0].reversal_of, m[0].id);
  assert.ok(db.prepare('SELECT reversed_at FROM fin_movements WHERE id = ?').get(m[0].id).reversed_at);
  assert.equal(cx.balanceOf(acc.id), 0);
  assert.equal(db.prepare('SELECT status FROM invoices WHERE id = ?').get(inv.id).status, 'paga');
  // estorno humano da baixa no Faturamento não estorna de novo a movimentação
  const r = fat.reverseBaixa(1, admin, inv.id, { reason: 'Pagamento devolvido pelo gateway' });
  assert.deepEqual(r.caixa_reversals, []);
  assert.equal(cx.balanceOf(acc.id), 0);
});

test('estorno humano da baixa (sem estorno no gateway) devolve a entrada pela regra do Caixa', () => {
  const acc = gw.gatewayAccount(1);
  const { inv, ref } = faturaComCobranca();
  paga(1, ref, 'ev-3');
  assert.equal(cx.balanceOf(acc.id), 30000);
  const r = fat.reverseBaixa(1, admin, inv.id, { reason: 'Baixa feita por engano' });
  assert.equal(r.caixa_reversals.length, 1);
  assert.equal(cx.balanceOf(acc.id), 0);
});

test('reserva paga online (119): entrada na conta do gateway uma vez; reembolso reverte; isolamento', () => {
  const acc = gw.gatewayAccount(1);
  const before = cx.balanceOf(acc.id);
  const info = { providerName: 'demo', payment: { id: 777001, company_id: 1, amount_cents: 45000 }, request: { code: 'RS-121', customer_doc: '52998224725', customer_name: 'Cliente Reserva', pickup_unit_id: null }, result: 'confirmado', ev: { amountCents: 45000, pagoEm: '2026-12-18' } };
  fro.aoEventoDoGateway(info);
  fro.aoEventoDoGateway(info);
  const m = movs(1).filter((x) => x.gateway_ref === gw.refReserva(777001));
  assert.equal(m.length, 1);
  const fe = db.prepare("SELECT id FROM fin_entries WHERE company_id = 1 AND source = 'reserva_online' AND source_ref = 'pagamento:777001'").get();
  assert.equal(m[0].fin_entry_id, fe.id);
  assert.equal(cx.balanceOf(acc.id), before + 45000);
  fro.aoEventoDoGateway({ ...info, result: 'reembolsado' });
  fro.aoEventoDoGateway({ ...info, result: 'reembolsado' });
  assert.equal(cx.balanceOf(acc.id), before);
  assert.equal(movs(1).filter((x) => x.gateway_ref === `${gw.refReserva(777001)}:estorno`).length, 1);
  // empresa 2 sem conta do gateway: lançamento da 119 normal, nenhuma movimentação (nem na conta da empresa 1)
  fro.aoEventoDoGateway({ ...info, payment: { id: 777002, company_id: 2, amount_cents: 45000 } });
  assert.equal(movs(2).length, 0);
  assert.equal(cx.balanceOf(acc.id), before);
  assert.ok(db.prepare("SELECT id FROM fin_entries WHERE company_id = 2 AND source_ref = 'pagamento:777002'").get());
});

test('conta do gateway inativa: volta ao comportamento de sempre', () => {
  const acc = gw.gatewayAccount(1);
  cx.updateAccount(1, admin, acc.id, { active: 0 });
  assert.equal(gw.gatewayAccount(1), null);
  const n = movs(1).length;
  const { ref } = faturaComCobranca();
  paga(1, ref, 'ev-inativa');
  assert.equal(movs(1).length, n);
});
