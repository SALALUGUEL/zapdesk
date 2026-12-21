// Frente 168 — Faturamento completo (paridade LOCAVIA): rascunho/medição, parcelas com dia útil e feriados,
// lote agrupado por cliente, nota de débito, RAC sem cobrança em dobro (adiantamento já faturado), multa com
// taxa administrativa e conta a pagar ao órgão em rascunho, OS reembolsável (liberar/faturar), sinistro/franquia,
// cancelamento devolvendo as origens, consolidação, campos fiscais, permissões (403/404), isolamento e Lion bloqueado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-168-'));
let db, fat, fc, fin, closing, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const emissor = U(2, 'agent', 1, '["faturamento.ver","faturamento.emitir","financeiro.ver"]');
const leitor = U(3, 'agent', 1, '["faturamento.ver"]');
const atendente = U(4);
const outra = U(5, 'admin', 2);
const lion = { type: 'lion' };
const sistema = { type: 'system', id: 'contrato-master' };
const CPF = '52998224725';
const CNPJ_CLI = '11222333000181';
const now = () => Math.floor(Date.now() / 1000);
let vehicleId;

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  fat = await import('../src/faturamento.js');
  fc = await import('../src/faturamento-completo.js');
  fin = await import('../src/financeiro.js');
  closing = await import('../src/rent/fechamento.js');
  const emp = await import('../src/empresas.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, c);
  emp.defaultEntity(1);
  emp.createEntity(2, outra, { razao: 'Outra Locadora Ltda', cnpj: '11444777000161' });
  vehicleId = Number(db.prepare("INSERT INTO fleet_vehicles (company_id, plate, created_at, updated_at) VALUES (1, 'ABC1D23', ?, ?)").run(now(), now()).lastInsertRowid);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: emissor.user, 3: leitor.user, 4: atendente.user, 5: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/faturamento', fat.faturamentoRouter({ auth }));
  app.use('/api/faturamento', fc.faturamentoCompletoRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/faturamento`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });
const openReceivables = (doc) => db.prepare("SELECT COALESCE(SUM(amount_cents), 0) FROM fin_entries WHERE company_id = 1 AND audience = 'cliente' AND doc = ? AND status = 'aberto'").pluck().get(doc);

/** Locação: pedido aprovado (R$ 300), opcional fechamento com R$ 50 de extras (conta a receber em aberto). */
function makeRental({ code, approved = 30000, extras = 5000, doc = CPF }) {
  db.prepare('INSERT OR IGNORE INTO customers (company_id, name, doc, created_at, updated_at) VALUES (1, ?, ?, ?, ?)').run(`Cliente ${code}`, doc, now(), now());
  const cust = db.prepare('SELECT id FROM customers WHERE company_id = 1 AND doc = ?').pluck().get(doc);
  const rid = Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, customer_name, customer_doc, customer_id, input_json, quote_json, quote_hash, total_cents, approved_total_cents, created_by_type, created_at, updated_at)
    VALUES (1, ?, 'aprovado', ?, ?, ?, '{}', '{}', 'h', ?, ?, 'user', ?, ?)`).run(code, `Cliente ${code}`, doc, cust, approved, approved, now(), now()).lastInsertRowid);
  let closingFin = null;
  if (extras != null) {
    const lines = JSON.stringify([{ key: 'km', kind: 'cobranca', label: 'Km excedente', amount_cents: extras }]);
    const cl = Number(db.prepare(`INSERT INTO rent_closings (company_id, reservation_id, status, returned_at, days_contracted, days_charged, lines_json, charges_cents, credits_cents, net_cents, contracted_cents, paid_cents, sha256, closed_by, closed_at)
      VALUES (1, ?, 'fechado', ?, 3, 3, ?, ?, 0, ?, ?, 0, 'x', 1, ?)`).run(rid, now(), lines, extras, extras, approved, now()).lastInsertRowid);
    if (extras > 0) {
      closingFin = fin.createEntry(1, admin, { audience: 'cliente', doc, name: `Cliente ${code}`, description: `Fechamento da locação ${code}`, amount: extras / 100, due_date: '2099-01-10', source: 'rent_fechamento', source_ref: `fech:${cl}` }).id;
      db.prepare('UPDATE rent_closings SET fin_entry_id = ? WHERE id = ?').run(closingFin, cl);
    }
  }
  return { rid, closingFin };
}

test('RAC: adiantamento já faturado é abatido no encerramento — sem cobrança em dobro (prova)', () => {
  const { rid, closingFin } = makeRental({ code: 'RAC-1' });
  // adiantamento/caução faturado ANTES (fatura antecipada de R$ 200 ligada ao pedido)
  const adv = fat.issueInvoice(1, emissor, { customer_doc: CPF, customer_name: 'Cliente RAC-1', due_date: '2099-01-05', reservation_id: rid, meio: 'antecipada', items: [{ description: 'Adiantamento da locação', qty: 1, unit: '200,00' }] });
  assert.equal(adv.meio, 'antecipada');
  const comp = fc.racComposition(1, rid);
  assert.deepEqual(comp.blocking, []);
  assert.equal(comp.charges_cents, 35000, 'locação R$ 300 + km excedente R$ 50');
  assert.equal(comp.deductions_cents, 20000, 'fatura antecipada de R$ 200 abatida');
  assert.equal(comp.total_cents, 15000);
  assert.deepEqual(comp.substitutions.map((s) => s.fin_entry_id), [closingFin], 'a conta do fechamento em aberto é substituída pela fatura');
  const before = openReceivables(CPF);
  assert.equal(before, 20000 + 5000, 'antes: adiantamento + fechamento');
  const d = fc.draftFromOrigin(1, emissor, 'rac', rid, { due_date: '2099-01-20' });
  assert.equal(d.meio, 'rac_final');
  assert.equal(d.total_cents, 15000);
  const x = fc.emitDraft(1, emissor, d.id);
  assert.equal(x.total_cents, 15000);
  assert.equal(x.discount_cents, 20000, 'o abatimento sai na fatura (desconto/abatimento)');
  assert.equal(db.prepare('SELECT status FROM fin_entries WHERE id = ?').pluck().get(closingFin), 'cancelado', 'conta do fechamento substituída');
  // total em aberto do cliente = exatamente o que ele deve: R$ 300 + R$ 50 = R$ 350 (200 antecipada + 150 final)
  assert.equal(openReceivables(CPF), 35000, 'sem cobrança em dobro');
  const html = db.prepare('SELECT html FROM invoices WHERE id = ?').pluck().get(x.id);
  assert.match(html, /Descontos e abatimentos/);
  assert.match(html, /antecipada/);
  // faturar de novo é recusado
  assert.throws(() => fc.draftFromOrigin(1, emissor, 'rac', rid), /já tem a fatura de encerramento|já está na fatura/);
  assert.equal(fc.pendingToBill(1, emissor, { origem: 'rac' }).list.filter((r) => r.id === rid).length, 0, 'sai da lista "a faturar"');
  // o fechamento não pode ser cancelado depois de faturado (reabrir só se não faturado)
  assert.throws(() => closing.cancelClosing(1, U(1, 'admin'), db.prepare('SELECT id FROM rent_closings WHERE reservation_id = ?').pluck().get(rid), 'Refazer o fechamento'), { code: 'JA_FATURADO' });
  assert.equal(db.prepare("SELECT COUNT(*) FROM invoices WHERE reservation_id = ? AND status <> 'cancelada'").pluck().get(rid), 2, 'antecipada + encerramento');
  // cancelar a fatura devolve tudo: conta do fechamento volta, a locação volta para "a faturar"
  fat.cancelInvoice(1, emissor, x.id, 'Erro de valor no encerramento');
  assert.equal(db.prepare('SELECT status FROM fin_entries WHERE id = ?').pluck().get(closingFin), 'aberto');
  assert.equal(openReceivables(CPF), 25000);
  assert.equal(fc.pendingToBill(1, emissor, { origem: 'rac' }).list.filter((r) => r.id === rid).length, 1);
  assert.equal(db.prepare('SELECT status FROM invoice_drafts WHERE id = ?').pluck().get(d.id), 'cancelada');
});

test('RAC: pagamento do pedido e cobrança já paga também abatem; recebimento parcial bloqueia', () => {
  const { rid, closingFin } = makeRental({ code: 'RAC-2', doc: CNPJ_CLI });
  db.prepare("INSERT INTO payments (company_id, request_id, version, provider, provider_ref, amount_cents, status, created_at) VALUES (1, ?, 1, 'asaas', 'p1', 10000, 'pago', ?)").run(rid, now());
  fin.updateEntry(1, admin, closingFin, { status: 'pago', paid_at: '2099-01-02' });
  const c = fc.racComposition(1, rid);
  assert.equal(c.total_cents, 35000 - 10000 - 5000, 'pago no pedido (R$ 100) e fechamento já recebido (R$ 50)');
  assert.equal(c.substitutions.length, 0);
  const r3 = makeRental({ code: 'RAC-3' });
  db.prepare('UPDATE fin_entries SET received_cents = 1000 WHERE id = ?').run(r3.closingFin);
  assert.ok(fc.racComposition(1, r3.rid).blocking.some((m) => /recebimento parcial/.test(m)));
  const r4 = makeRental({ code: 'RAC-4', extras: null });
  assert.ok(fc.racComposition(1, r4.rid).blocking.some((m) => /não foi encerrada/.test(m)), 'sem fechamento não fatura');
  assert.throws(() => fat.issueInvoice(1, emissor, { customer_doc: CPF, customer_name: 'X', meio: 'rac_final', items: [{ description: 'x', qty: 1, unit: 10 }] }), { code: 'MEIO' }, 'fatura de encerramento não se faz à mão');
});

test('parcelas com vencimentos, regra de dia útil e feriados configuráveis', () => {
  // 2099-01-03 é sábado; 2099-01-05 (segunda) cadastrado como feriado local
  fc.addHoliday(1, admin, { date: '2099-01-05', name: 'Feriado municipal teste' });
  assert.equal(fc.adjustDueDate(1, '2099-01-03', 'manter'), '2099-01-03');
  assert.equal(fc.adjustDueDate(1, '2099-01-03', 'antecipar'), '2099-01-02', 'sexta');
  assert.equal(fc.adjustDueDate(1, '2099-01-03', 'postergar'), '2099-01-06', 'segunda é feriado → terça');
  assert.equal(fc.adjustDueDate(1, '2099-12-25', 'postergar'), '2099-12-28', 'Natal (sexta) → segunda');
  assert.equal(fc.adjustDueDate(1, '2099-01-03', 'antecipar', '2099-01-03'), '2099-01-06', 'antecipar nunca fica antes da emissão');
  const x = fat.issueInvoice(1, emissor, { customer_doc: CPF, customer_name: 'Parcelado', issue_date: '2098-12-20', due_date: '2099-01-03', parcelas: 3, intervalo_dias: 30, regra_fim_semana: 'postergar',
    items: [{ description: 'Locação mensal', qty: 1, unit: '1000,00' }] });
  assert.equal(x.installments.length, 3);
  assert.deepEqual(x.installments.map((p) => p.amount_cents), [33334, 33333, 33333], 'resto dos centavos na 1ª');
  assert.equal(x.installments[0].due_date, '2099-01-06');
  assert.equal(x.due_date, '2099-01-06', 'vencimento da fatura = 1ª parcela');
  assert.equal(x.fin_entry_id, null, 'parcelada: uma cobrança por parcela, não uma só');
  const fins = x.installments.map((p) => db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(p.fin_entry_id));
  assert.ok(fins.every((f) => f.source === 'faturamento' && f.status === 'aberto'), 'parcelas no Financeiro (a Contabilidade conta pela fatura, não duas vezes)');
  assert.equal(fins.reduce((s, f) => s + f.amount_cents, 0), 100000);
  assert.throws(() => fat.issueInvoice(1, emissor, { customer_doc: CPF, customer_name: 'X', parcelas: 2, items: [{ description: 'x', qty: 1, unit: 10 }] }), { code: 'INTERVALO' });
  // parcela não se cancela nem se baixa pela metade no Financeiro
  assert.throws(() => fin.updateEntry(1, admin, fins[0].id, { status: 'cancelado' }), { code: 'E_DE_FATURA' });
  assert.throws(() => fin.updateEntry(1, admin, fins[0].id, { status: 'pago', paid: '10,00' }), { code: 'E_DE_FATURA' });
  // baixa das parcelas no Financeiro: só a última quita a fatura
  fin.updateEntry(1, admin, fins[0].id, { status: 'pago', paid_at: '2099-01-06' });
  fin.updateEntry(1, admin, fins[1].id, { status: 'pago', paid_at: '2099-02-05' });
  assert.equal(fat.invoiceDetail(1, emissor, x.id).status, 'emitida');
  assert.throws(() => fat.cancelInvoice(1, emissor, x.id, 'teste de cancelamento'), { code: 'PARCELA_PAGA' });
  fin.updateEntry(1, admin, fins[2].id, { status: 'pago', paid_at: '2099-03-07' });
  assert.equal(fat.invoiceDetail(1, emissor, x.id).status, 'paga');
  // estorno no Financeiro de uma parcela devolve a fatura para "a receber"
  fin.updateEntry(1, admin, fins[2].id, { status: 'aberto' });
  assert.equal(fat.invoiceDetail(1, emissor, x.id).status, 'emitida');
  // baixa pela fatura quita as parcelas em aberto; estorno da baixa reabre
  fat.markPaid(1, emissor, x.id, { paid_at: '2099-03-08', method: 'pix' });
  assert.ok(fat.invoiceDetail(1, emissor, x.id).installments.every((p) => p.status === 'paga'));
  const rev = fat.reverseBaixa(1, emissor, x.id, { reason: 'Pagamento devolvido pelo banco' });
  assert.equal(rev.fin_action, 'parcelas_reabertas');
  assert.ok(rev.installments.every((p) => p.status === 'aberta'));
});

test('parâmetros do cliente: condição de pagamento, dia de vencimento; formas de pagamento conferidas', () => {
  assert.throws(() => fc.saveCustomerParams(1, emissor, { doc: CNPJ_CLI }), { code: 'SEM_PERMISSAO' }, 'só quem tem faturamento.parametros');
  fc.saveCustomerParams(1, admin, { doc: CNPJ_CLI, name: 'Empresa Cliente', due_day: 10, installments: 2, interval_days: 30, payment_method: 'boleto' });
  const x = fat.issueInvoice(1, emissor, { customer_doc: CNPJ_CLI, customer_name: 'Empresa Cliente', issue_date: '2099-03-15', items: [{ description: 'Mensal', qty: 1, unit: '500,00' }] });
  assert.equal(x.installments.length, 2, 'parcelas do cliente');
  assert.equal(x.installments[0].due_date, '2099-04-10', 'dia 10 do mês seguinte à emissão');
  assert.equal(x.ext.payment_method, 'boleto');
  assert.throws(() => fat.issueInvoice(1, emissor, { customer_doc: CPF, customer_name: 'Y', items: [{ description: 'x', qty: 1, unit: '100,00' }], formas_pagamento: [{ method: 'cartao', amount: '50,00' }] }), { code: 'FORMAS' });
  const y = fat.issueInvoice(1, emissor, { customer_doc: CPF, customer_name: 'Y', items: [{ description: 'x', qty: 1, unit: '100,00' }], formas_pagamento: [{ method: 'cartao', amount: '100,00', card_number: '4111 1111 1111 1234', installments: 3, card_brand: 'Visa' }] });
  assert.equal(y.payment_forms[0].card_last4, '1234');
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM invoice_payment_forms').all()).includes('41111111'), 'número do cartão nunca é guardado');
});

test('nota de débito: mesma sequência do CNPJ, título próprio', () => {
  const a = fat.issueInvoice(1, emissor, { customer_doc: CPF, customer_name: 'ND', items: [{ description: 'Reembolso', qty: 1, unit: '80,00' }], doc_type: 'nota_debito' });
  const b = fat.issueInvoice(1, emissor, { customer_doc: CPF, customer_name: 'ND', items: [{ description: 'Locação', qty: 1, unit: '80,00' }] });
  assert.equal(b.number, a.number + 1);
  assert.equal(a.doc_type_label, 'Nota de débito');
  const html = fat.invoicePrintPage(1, emissor, a.id);
  assert.match(html, /NOTA DE DÉBITO/);
  assert.match(html, /<title>Nota de débito nº/);
  assert.ok(db.prepare('SELECT printed_at FROM invoice_ext WHERE invoice_id = ?').pluck().get(a.id), 'marca impressa');
  const lst = fat.listInvoices(1, emissor, { doc_type: 'nota_debito' });
  assert.ok(lst.every((x) => x.id !== b.id) && lst.some((x) => x.id === a.id));
});

test('multa: taxa administrativa configurável (desligada por padrão), conta a pagar ao órgão em rascunho', () => {
  const fid = Number(db.prepare("INSERT INTO fleet_fines (company_id, plate, ait, organ, infraction_date, amount_cents, doc, customer_name, charge, created_at, updated_at) VALUES (1, 'ABC1D23', 'A123', 'DETRAN-MT', '2099-01-02', 19515, ?, 'Cliente Multa', 'cobrar', ?, ?)").run(CPF, now(), now()).lastInsertRowid);
  assert.equal(fc.fineComposition(1, fid).admin_fee_cents, Math.round(19515 * 0.2), 'padrão decidido pelo dono: 20%');
  fc.saveCompanyParams(1, admin, { fine_admin_fee_mode: 'percentual', fine_admin_fee_percent: '10', fine_generate_payable: 1, fine_payment_discount_percent: '20' });
  fc.saveCustomerParams(1, admin, { doc: CPF, admin_fee_mode: 'valor', admin_fee_value: '25,00' });
  const c = fc.fineComposition(1, fid);
  assert.equal(c.admin_fee_cents, 2500, 'o do cliente vale sobre o da empresa');
  assert.equal(c.total_cents, 19515 + 2500);
  const r = fc.billBatch(1, emissor, { origem: 'multa', ids: [fid], emitir: true });
  assert.equal(r.errors.length, 0, JSON.stringify(r.errors));
  const x = fat.invoiceDetail(1, emissor, r.emitted[0].invoice_id);
  assert.equal(x.doc_type, 'nota_debito', 'documento padrão da multa: nota de débito');
  assert.equal(x.total_cents, 22015);
  assert.equal(db.prepare('SELECT charge FROM fleet_fines WHERE id = ?').pluck().get(fid), 'cobrada');
  const pay = db.prepare('SELECT * FROM fine_payable_drafts WHERE fine_id = ?').get(fid);
  assert.equal(pay.status, 'rascunho', 'conta a pagar ao órgão em RASCUNHO');
  assert.equal(pay.amount_cents, Math.round(19515 * 0.8));
  assert.throws(() => fc.confirmFinePayable(1, emissor, pay.id, {}), { code: 'SEM_PERMISSAO' }, 'confirmar exige financeiro.editar');
  assert.throws(() => fc.confirmFinePayable(1, admin, pay.id, {}), { code: 'CNPJ' });
  const ok = fc.confirmFinePayable(1, admin, pay.id, { organ_doc: '11444777000161' });
  assert.equal(ok.status, 'confirmada');
  assert.equal(db.prepare('SELECT audience FROM fin_entries WHERE id = ?').pluck().get(ok.fin_entry_id), 'fornecedor');
  fat.cancelInvoice(1, emissor, x.id, 'Cliente contestou a multa');
  assert.equal(db.prepare('SELECT charge FROM fleet_fines WHERE id = ?').pluck().get(fid), 'cobrar', 'cancelar devolve a multa para "a cobrar"');
  fc.saveCustomerParams(1, admin, { doc: CPF });
  fc.saveCompanyParams(1, admin, { fine_generate_payable: 0 });
});

test('OS reembolsável: marcar itens, liberar para faturamento e faturar', () => {
  const os1 = Number(db.prepare("INSERT INTO fleet_work_orders (company_id, number, vehicle_id, plate, kind, status, problem, opened_date, created_by, created_at, updated_at) VALUES (1, 7, ?, 'ABC1D23', 'corretiva', 'em_execucao', 'Para-choque', '2099-01-01', 1, ?, ?)").run(vehicleId, now(), now()).lastInsertRowid);
  const it1 = Number(db.prepare("INSERT INTO fleet_work_order_items (work_order_id, kind, description, qty_milli, unit_cents, total_cents, created_at) VALUES (?, 'peca', 'Para-choque', 1000, 80000, 80000, ?)").run(os1, now()).lastInsertRowid);
  const it2 = Number(db.prepare("INSERT INTO fleet_work_order_items (work_order_id, kind, description, qty_milli, unit_cents, total_cents, created_at) VALUES (?, 'servico', 'Revisão', 1000, 20000, 20000, ?)").run(os1, now()).lastInsertRowid);
  fc.saveCustomerParams(1, admin, { doc: CNPJ_CLI, name: 'Empresa Cliente', os_requires_approval: 1 });
  fc.saveOsBilling(1, emissor, os1, { customer_doc: CNPJ_CLI, items: [{ item_id: it1, reimbursable: 1, reimb: '600,00' }, { item_id: it2, reimbursable: 0 }] });
  assert.throws(() => fc.releaseOs(1, emissor, os1), { code: 'SITUACAO' }, 'só OS concluída');
  db.prepare("UPDATE fleet_work_orders SET status = 'concluida' WHERE id = ?").run(os1);
  assert.throws(() => fc.releaseOs(1, emissor, os1), { code: 'APROVACAO_CLIENTE' }, 'cliente exige aprovação prévia');
  fc.saveOsBilling(1, emissor, os1, { client_approval: 'aprovada', approval_responsible: 'Gestor do cliente' });
  const rel = fc.releaseOs(1, emissor, os1);
  assert.ok(rel.billing.released_at);
  assert.equal(rel.reimb_cents, 60000);
  const pend = fc.pendingToBill(1, emissor, { origem: 'os' }).list;
  assert.equal(pend.find((p) => p.id === os1).total_cents, 72000, 'reembolso R$ 600 + taxa administrativa 20%');
  const d = fc.draftFromOrigin(1, emissor, 'os', os1);
  assert.throws(() => fc.saveOsBilling(1, emissor, os1, {}), { code: 'JA_FATURADO' });
  const x = fc.emitDraft(1, emissor, d.id);
  assert.equal(x.total_cents, 72000);
  assert.equal(fc.osBilling(1, emissor, os1).invoices[0].number, x.number, 'aba Faturas da OS');
});

test('lote agrupado por cliente e medição exigida pelo cliente; rascunho por rotina (contrato master) sem emitir', () => {
  const ch1 = fc.createCharge(1, emissor, { kind: 'avaria', customer_doc: CNPJ_CLI, customer_name: 'Empresa Cliente', amount: '150,00', plate: 'ABC1D23' });
  const ch2 = fc.createCharge(1, emissor, { kind: 'combustivel', customer_doc: CNPJ_CLI, customer_name: 'Empresa Cliente', amount: '50,00' });
  const ch3 = fc.createCharge(1, emissor, { kind: 'diversos', customer_doc: CPF, customer_name: 'Outro', amount: '30,00', description: 'Lavagem' });
  fc.saveCustomerParams(1, admin, { doc: CNPJ_CLI, name: 'Empresa Cliente', generate_measurement: 1 });
  const r = fc.billBatch(1, emissor, { origem: 'cobranca', ids: [ch1.id, ch2.id, ch3.id], agrupar: 1, emitir: 1 });
  assert.equal(r.drafts.length, 2, 'um rascunho por cliente');
  assert.equal(r.emitted.length, 1, 'o cliente que exige medição não é emitido direto');
  assert.ok(r.errors.some((e) => /medição/.test(e.error)));
  const grp = r.drafts.find((d) => d.items === 2);
  assert.equal(grp.total_cents, 24000, 'avaria + combustível + 20% de taxa nos repasses');
  assert.throws(() => fc.emitDraft(1, emissor, grp.id), { code: 'MEDICAO_PENDENTE' });
  const m1 = fc.generateMeasurement(1, emissor, grp.id);
  assert.ok(m1.measurement_number >= 1);
  assert.match(fc.measurementPage(1, emissor, grp.id), /MEDIÇÃO/);
  fc.decideMeasurement(1, emissor, grp.id, false, 'Cliente pediu revisão');
  assert.throws(() => fc.emitDraft(1, emissor, grp.id), { code: 'MEDICAO_REPROVADA' });
  fc.generateMeasurement(1, emissor, grp.id);
  fc.decideMeasurement(1, emissor, grp.id, true);
  const x = fc.emitDraft(1, emissor, grp.id);
  assert.equal(x.total_cents, 24000);
  assert.equal(db.prepare('SELECT status FROM billing_charges WHERE id = ?').pluck().get(ch1.id), 'faturada');
  // rotina (frente 167 / contrato master) só cria RASCUNHO; Lion nunca
  const rd = fc.createDraft(1, sistema, { customer_doc: CPF, customer_name: 'Master', contract_master_number: 'CM-1', origin: 'contrato_master', parcelas: 2, intervalo_dias: 15, source_ref: 'cm:1:2099-01',
    items: [{ kind: 'cobranca', category: 'locacao', description: 'Mensalidade 10 carros', qty: 10, unit: '2.000,00' }, { kind: 'desconto', category: 'locacao', description: 'Desconto contratual', unit: '1.000,00' }] });
  assert.equal(rd.status, 'rascunho');
  assert.equal(rd.total_cents, 1900000);
  assert.equal(fc.createDraft(1, sistema, { customer_doc: CPF, customer_name: 'Master', source_ref: 'cm:1:2099-01', items: [{ description: 'x', unit: 1 }] }).id, rd.id, 'idempotente por source_ref');
  assert.throws(() => fc.createDraft(1, lion, { customer_doc: CPF, customer_name: 'L', items: [{ description: 'x', unit: 1 }] }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => fc.emitDraft(1, sistema, rd.id), { code: 'SEM_PERMISSAO' }, 'rotina não emite');
  assert.throws(() => fc.billBatch(1, sistema, { origem: 'cobranca', ids: [1], emitir: 1 }), { code: 'SEM_PERMISSAO' });
  const ex = fc.emitDraft(1, emissor, rd.id);
  assert.equal(ex.installments.length, 2);
  assert.equal(ex.ext.contract_master_number, 'CM-1');
});

test('desconto por categoria com motivo; não passa do valor da categoria', () => {
  const d = fc.createDraft(1, emissor, { customer_doc: CPF, customer_name: 'Desc', items: [{ category: 'locacao', description: 'Diárias', qty: 2, unit: '100,00' }, { category: 'taxas', description: 'Taxa de limpeza', unit: '50,00' }] });
  assert.throws(() => fc.addDraftDiscount(1, emissor, d.id, { category: 'taxas', amount: '10,00' }), { code: 'MOTIVO' });
  assert.throws(() => fc.addDraftDiscount(1, emissor, d.id, { category: 'taxas', amount: '60,00', reason: 'Cliente fiel' }), { code: 'DESCONTO' });
  const d2 = fc.addDraftDiscount(1, emissor, d.id, { category: 'locacao', percent: '10', reason: 'Cliente fiel', origin: 'comercial' });
  assert.equal(d2.total_cents, 25000 - 2000);
  const disc = d2.items.find((i) => i.kind === 'desconto');
  const d3 = fc.removeDraftItem(1, emissor, d.id, disc.id);
  assert.equal(d3.total_cents, 25000);
  fc.discardDraft(1, emissor, d.id, 'Não vai mais faturar');
  assert.throws(() => fc.emitDraft(1, emissor, d.id), { code: 'SITUACAO' });
});

test('sinistro/franquia: cobrança já lançada pelo Sinistros não é cobrada de novo', () => {
  const cl = Number(db.prepare("INSERT INTO fleet_claims (company_id, number, vehicle_id, plate, kind, occurred_date, description, customer_name, franchise_cents, created_by, created_at, updated_at) VALUES (1, 1, ?, 'ABC1D23', 'colisao', '2099-01-01', 'Batida', 'Cliente', 300000, 1, ?, ?)").run(vehicleId, now(), now()).lastInsertRowid);
  const ch = fc.createCharge(1, emissor, { kind: 'franquia', claim_id: cl, customer_doc: CPF });
  assert.equal(ch.amount_cents, 300000, 'valor da franquia do sinistro');
  assert.equal(fc.pendingToBill(1, emissor, { origem: 'cobranca' }).list.find((p) => p.id === ch.id).total_cents, 300000, 'franquia é valor do contrato: sem taxa administrativa');
  const r = fc.billBatch(1, emissor, { origem: 'cobranca', ids: [ch.id], emitir: 1 });
  assert.equal(r.emitted.length, 1, JSON.stringify(r.errors));
  assert.ok(db.prepare('SELECT charge_fin_entry_id FROM fleet_claims WHERE id = ?').pluck().get(cl), 'o Sinistros passa a ver a cobrança (não lança outra)');
  assert.throws(() => fc.createCharge(1, emissor, { kind: 'franquia', claim_id: cl, customer_doc: CPF }), { code: 'JA_COBRADO' });
});

test('consolidação só de fatura recebida; consolidada não se cancela; campos fiscais sem emitir NFS-e', () => {
  const x = fat.issueInvoice(1, emissor, { customer_doc: CPF, customer_name: 'Cons', items: [{ description: 'x', qty: 1, unit: '100,00' }] });
  assert.throws(() => fc.consolidate(1, emissor, x.id), { code: 'NAO_RECEBIDA' });
  const f = fc.saveInvoiceFiscal(1, emissor, x.id, { identify_nfse: 1, service_code: '10.05', cnae: '7711-0/00', iss_rate: '3', iss_withheld: 1 });
  assert.equal(f.nfse_status, 'nao_emitida');
  assert.equal(f.iss_rate_bp, 300);
  fat.markPaid(1, emissor, x.id, { paid_at: '2099-01-01' });
  fc.consolidate(1, emissor, x.id);
  assert.equal(fat.invoiceDetail(1, emissor, x.id).consolidated, true);
  fc.consolidate(1, emissor, x.id, false);
  assert.equal(fat.listInvoices(1, emissor, { consolidada: '1' }).length, 0);
});

test('HTTP: permissões (403), isolamento (404), Lion bloqueado e rota nova', async () => {
  let r = await call(4, '/completo/meta');
  assert.equal(r.status, 403, 'sem faturamento.ver');
  r = await call(3, '/completo/meta');
  assert.equal(r.status, 200);
  assert.equal((await r.json()).nfse.status, 'nao_disponivel');
  r = await call(3, '/rascunhos', { method: 'POST', body: JSON.stringify({ customer_doc: CPF, customer_name: 'X', items: [{ description: 'x', unit: 10 }] }) });
  assert.equal(r.status, 403, 'leitor não cria rascunho');
  r = await call(2, '/parametros/empresa', { method: 'PUT', body: JSON.stringify({ fine_admin_fee_mode: 'percentual' }) });
  assert.equal(r.status, 403, 'parâmetros só com faturamento.parametros');
  r = await call(2, '/rascunhos', { method: 'POST', body: JSON.stringify({ customer_doc: CPF, customer_name: 'HTTP', items: [{ description: 'Serviço', unit: '10,00' }] }) });
  assert.equal(r.status, 200);
  const d = await r.json();
  r = await call(5, `/rascunhos/${d.id}`);
  assert.equal(r.status, 404, 'outra empresa não vê');
  r = await call(5, `/rascunhos/${d.id}/emitir`, { method: 'POST', body: '{}' });
  assert.equal(r.status, 404);
  r = await call(2, '/rascunhos', { method: 'POST', body: JSON.stringify({ customer_doc: CPF, customer_name: 'HTTP', meio: 'rac_final', items: [{ description: 'Serviço', unit: '10,00' }] }) });
  assert.equal((await r.json()).meio, 'normal', 'rac_final não vem do navegador');
  r = await call(2, `/rascunhos/${d.id}/emitir`, { method: 'POST', body: '{}' });
  assert.equal(r.status, 200);
  r = await call(2, '/exportar.csv');
  assert.equal(r.status, 200);
  assert.match(await r.text(), /Número;Tipo/);
  r = await call(5, '/a-faturar?origem=multa');
  assert.deepEqual((await r.json()).list, [], 'isolamento: a outra empresa não vê multas da primeira');
  assert.throws(() => fc.pendingToBill(1, lion, {}), { code: 'SEM_PERMISSAO' });
  assert.throws(() => fc.saveCompanyParams(1, lion, {}), { code: 'SEM_PERMISSAO' });
  const { HUMAN_ONLY } = await import('../src/core/permissions.js');
  assert.ok(HUMAN_ONLY.has('faturamento.parametros'));
});

test('decisões do dono 21/12: inadimplente bloqueado (só o administrador desbloqueia) e desconto acima de 10% exige alçada', () => {
  const DEV = '39053344705';
  fin.createEntry(1, admin, { audience: 'cliente', doc: DEV, name: 'Devedor', description: 'Locação atrasada', amount: 100, due_date: '2020-01-01' });
  const b = fc.customerBlock(1, DEV);
  assert.equal(b.blocked, true);
  assert.throws(() => fat.issueInvoice(1, emissor, { customer_doc: DEV, customer_name: 'Devedor', meio: 'antecipada', items: [{ description: 'Adiantamento', qty: 1, unit: '100,00' }] }), { code: 'CLIENTE_INADIMPLENTE' });
  assert.ok(fat.issueInvoice(1, emissor, { customer_doc: DEV, customer_name: 'Devedor', items: [{ description: 'Cobrança da dívida', qty: 1, unit: '10,00' }] }).id, 'cobrar o que ele já deve continua possível');
  assert.throws(() => fc.releaseCustomer(1, emissor, { doc: DEV, reason: 'Pagou no balcão hoje' }), { code: 'SEM_PERMISSAO' }, 'só o administrador');
  assert.throws(() => fc.releaseCustomer(1, admin, { doc: DEV, reason: 'curto' }), { code: 'MOTIVO' });
  const rel = fc.releaseCustomer(1, admin, { doc: DEV, reason: 'Acordo de pagamento assinado hoje' });
  assert.equal(rel.blocked, false);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'faturamento.inadimplente_desbloqueado'").get());
  fc.revokeRelease(1, admin, rel.release.id);
  assert.equal(fc.customerBlock(1, DEV).blocked, true);
  // alçada de desconto: até 10% quem emite; acima, só o administrador
  assert.throws(() => fat.issueInvoice(1, emissor, { customer_doc: CPF, customer_name: 'Alçada', discount: '15,00', items: [{ description: 'x', qty: 1, unit: '100,00' }] }), { code: 'ALCADA' });
  assert.ok(fat.issueInvoice(1, emissor, { customer_doc: CPF, customer_name: 'Alçada', discount: '10,00', items: [{ description: 'x', qty: 1, unit: '100,00' }] }).id);
  assert.ok(fat.issueInvoice(1, admin, { customer_doc: CPF, customer_name: 'Alçada', discount: '15,00', items: [{ description: 'x', qty: 1, unit: '100,00' }] }).id, 'administrador = alçada superior');
  const d = fc.createDraft(1, emissor, { customer_doc: CPF, customer_name: 'Alçada', items: [{ category: 'locacao', description: 'Diárias', unit: '100,00' }] });
  assert.throws(() => fc.addDraftDiscount(1, emissor, d.id, { category: 'locacao', percent: '12', reason: 'Cliente pediu' }), { code: 'ALCADA' });
  assert.equal(fc.addDraftDiscount(1, admin, d.id, { category: 'locacao', percent: '12', reason: 'Aprovado pela diretoria' }).total_cents, 8800);
});
