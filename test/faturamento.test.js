// Faturamento (Missão M06): fatura com numeração por CNPJ (continua a sequência do sistema antigo),
// recibo com numeração própria, registro de nota fiscal já emitida (arquivo cifrado), ligação com o
// Financeiro, página para imprimir, permissões (Lion bloqueado) e isolamento entre empresas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-faturamento-'));
let db, m, emp, server, base, salId, filialId, outraEntityId;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const emissor = U(2, 'agent', 1, '["faturamento.ver","faturamento.emitir"]');
const leitor = U(3, 'agent', 1, '["faturamento.ver"]');
const atendente = U(4);
const outra = U(5, 'admin', 2);
const lion = { type: 'lion' };
const item = (description, qty, unit) => ({ description, qty, unit });
const base1 = { customer_doc: '529.982.247-25', customer_name: 'Cliente Teste', due_date: '2099-12-31', items: [item('Diária', 2, '150,00')] };

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  m = await import('../src/faturamento.js');
  emp = await import('../src/empresas.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, c);
  salId = emp.defaultEntity(1).id;
  filialId = emp.createEntity(1, admin, { razao: 'SAL Filial Teste Ltda', fantasia: 'SAL Filial', cnpj: '11222333000181', cidade: 'Cuiabá', uf: 'MT' }).id;
  outraEntityId = emp.createEntity(2, outra, { razao: 'Outra Locadora Ltda', cnpj: '11444777000161' }).id;
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: emissor.user, 3: leitor.user, 4: atendente.user, 5: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/faturamento', m.faturamentoRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/faturamento`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body && !(opts.body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) } });

test('numeração sequencial por CNPJ, independente entre as empresas do grupo', () => {
  const a1 = m.issueInvoice(1, emissor, { ...base1 });
  const a2 = m.issueInvoice(1, emissor, { ...base1, entity_id: salId });
  const b1 = m.issueInvoice(1, emissor, { ...base1, entity_id: filialId });
  const a3 = m.issueInvoice(1, admin, { ...base1 });
  assert.equal(a1.entity_id, salId, 'sem escolher, sai pela empresa padrão');
  assert.deepEqual([a1.number, a2.number, a3.number], [1, 2, 3]);
  assert.equal(b1.number, 1, 'a filial tem a sua própria sequência');
  assert.equal(b1.entity_cnpj, '11222333000181');
});

test('continua a sequência do sistema antigo (LOCAVIA) e nunca volta nem reaproveita', () => {
  assert.throws(() => m.setNumbering(1, emissor, filialId, { next_invoice: 5001 }), { code: 'SEM_PERMISSAO' }, 'só o administrador');
  const n = m.setNumbering(1, admin, filialId, { next_invoice: 5001, next_receipt: 801 });
  const row = n.list.find((x) => x.entity_id === filialId);
  assert.equal(row.next_invoice, 5001);
  assert.equal(row.next_receipt, 801);
  const f = m.issueInvoice(1, emissor, { ...base1, entity_id: filialId });
  assert.equal(f.number, 5001);
  assert.equal(m.issueInvoice(1, emissor, { ...base1, entity_id: filialId }).number, 5002);
  assert.throws(() => m.setNumbering(1, admin, filialId, { next_invoice: 5002 }), { code: 'NUMERO_USADO' });
  assert.throws(() => m.setNumbering(1, admin, filialId, { next_invoice: 10 }), { code: 'NUMERO_USADO' });
  assert.throws(() => m.setNumbering(1, admin, filialId, { next_invoice: 'abc' }), { code: 'NUMERO' });
  assert.throws(() => m.setNumbering(1, admin, filialId, {}), { code: 'NUMERO' });
  const audits = db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'faturamento.numeracao' AND entity_id = ?").get(String(filialId)).n;
  assert.equal(audits, 1);
  // a SAL não foi afetada
  assert.equal(m.numbering(1, leitor).list.find((x) => x.entity_id === salId).next_invoice, 4);
});

test('cancelar mantém o número; a próxima fatura não reaproveita', () => {
  const f = m.issueInvoice(1, emissor, { ...base1 });
  assert.throws(() => m.cancelInvoice(1, emissor, f.id, 'abc'), { code: 'MOTIVO' });
  const c = m.cancelInvoice(1, emissor, f.id, 'Emitida em duplicidade');
  assert.equal(c.status, 'cancelada');
  assert.equal(c.number, f.number);
  assert.equal(c.cancel_reason, 'Emitida em duplicidade');
  assert.throws(() => m.cancelInvoice(1, emissor, f.id, 'de novo, não'), { code: 'JA_CANCELADA' });
  const g = m.issueInvoice(1, emissor, { ...base1 });
  assert.equal(g.number, f.number + 1);
});

test('totais calculados no servidor (o total enviado pelo navegador é ignorado)', () => {
  const f = m.issueInvoice(1, emissor, {
    ...base1, total_cents: 1, subtotal_cents: 1, discount: '10,00',
    items: [{ ...item('Diárias', '1,5', '200,00'), total_cents: 5 }, item('Taxa de limpeza', 1, 49.9), item('Km excedente', '0,25', '1,00')],
  });
  assert.equal(f.items.length, 3);
  assert.deepEqual(f.items.map((x) => x.total_cents), [30000, 4990, 25]);
  assert.deepEqual(f.items.map((x) => x.qty_milli), [1500, 1000, 250]);
  assert.equal(f.subtotal_cents, 35015);
  assert.equal(f.discount_cents, 1000);
  assert.equal(f.total_cents, 34015);
  assert.throws(() => m.issueInvoice(1, emissor, { ...base1, items: [] }), { code: 'ITENS' });
  assert.throws(() => m.issueInvoice(1, emissor, { ...base1, items: [item('', 1, 10)] }), { code: 'ITEM_DESCRICAO' });
  assert.throws(() => m.issueInvoice(1, emissor, { ...base1, items: [item('X', 0, 10)] }), { code: 'QUANTIDADE' });
  assert.throws(() => m.issueInvoice(1, emissor, { ...base1, discount: '999,00' }), { code: 'DESCONTO' });
  assert.throws(() => m.issueInvoice(1, emissor, { ...base1, customer_doc: '52998224724' }), { code: 'DOCUMENTO' });
  assert.throws(() => m.issueInvoice(1, emissor, { ...base1, plate: 'XX12' }), { code: 'PLACA' });
  assert.throws(() => m.issueInvoice(1, emissor, { ...base1, competence: '2026-13' }), { code: 'COMPETENCIA' });
  assert.throws(() => m.issueInvoice(1, emissor, { ...base1, issue_date: '2026-05-10', due_date: '2026-05-01' }), { code: 'VENCIMENTO' });
  assert.throws(() => m.issueInvoice(1, emissor, { ...base1, contract_number: '9999/1' }), { code: 'CONTRATO' });
});

test('cobrança no Financeiro criada, cancelada e paga junto com a fatura', () => {
  const f = m.issueInvoice(1, emissor, { ...base1, plate: 'abc-1d23', items: [item('Locação mensal', 1, '2.500,00')] });
  assert.equal(f.plate, 'ABC1D23');
  let fin = db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(f.fin_entry_id);
  assert.ok(fin, 'cobrança criada');
  assert.equal(fin.audience, 'cliente');
  assert.equal(fin.doc, '52998224725');
  assert.equal(fin.amount_cents, 250000);
  assert.equal(fin.due_date, '2099-12-31');
  assert.equal(fin.plate, 'ABC1D23');
  assert.equal(fin.visible, 1);
  assert.equal(fin.status, 'aberto');
  assert.match(fin.description, new RegExp(`^Fatura nº ${f.number} — SAL ALUGUEL DE CARROS LTDA$`));
  assert.equal(fin.source_ref, `fatura:${f.id}`);
  m.cancelInvoice(1, emissor, f.id, 'Cliente desistiu');
  fin = db.prepare('SELECT status FROM fin_entries WHERE id = ?').get(f.fin_entry_id);
  assert.equal(fin.status, 'cancelado');

  const p = m.issueInvoice(1, emissor, { ...base1 });
  const pd = m.markPaid(1, emissor, p.id, { paid_at: '2026-12-10', method: 'pix' });
  assert.equal(pd.status, 'paga');
  assert.equal(pd.paid_at, '2026-12-10');
  assert.equal(pd.receipt_id, null, 'sem pedir, não emite recibo');
  fin = db.prepare('SELECT status, paid_at, paid_cents, method FROM fin_entries WHERE id = ?').get(p.fin_entry_id);
  assert.deepEqual({ ...fin }, { status: 'pago', paid_at: '2026-12-10', paid_cents: 30000, method: 'pix' });
  assert.throws(() => m.markPaid(1, emissor, p.id, {}), { code: 'SITUACAO' });
  assert.throws(() => m.cancelInvoice(1, emissor, p.id, 'tentativa de cancelar'), { code: 'PAGA' });

  const s = m.issueInvoice(1, emissor, { ...base1, create_fin: false });
  assert.equal(s.fin_entry_id, null, 'sem cobrança quando desmarcado');
});

test('recibo: numeração própria (separada da fatura) e valor até o saldo', () => {
  const f = m.issueInvoice(1, emissor, { ...base1, items: [item('Locação', 1, '1.000,00')] });
  const n0 = m.numbering(1, leitor).list.find((x) => x.entity_id === salId).next_receipt;
  assert.equal(n0, 1, 'recibo começa no 1, mesmo com várias faturas');
  assert.throws(() => m.issueReceipt(1, emissor, { invoice_id: f.id, amount: '1.000,01' }), { code: 'VALOR_ACIMA' });
  const r1 = m.issueReceipt(1, emissor, { invoice_id: f.id, amount: '400,00', method: 'dinheiro', paid_at: '2026-12-01' });
  assert.equal(r1.number, 1);
  assert.equal(r1.invoice_number, f.number);
  assert.match(r1.description, /parcial/);
  let d = m.invoiceDetail(1, leitor, f.id);
  assert.equal(d.balance_cents, 60000);
  assert.equal(d.status, 'emitida', 'recibo parcial não dá baixa');
  assert.throws(() => m.issueReceipt(1, emissor, { invoice_id: f.id, amount: '600,01' }), { code: 'VALOR_ACIMA' });
  assert.throws(() => m.cancelInvoice(1, emissor, f.id, 'tem recibo emitido'), { code: 'TEM_RECIBO' });
  const pd = m.markPaid(1, emissor, f.id, { receipt: true, method: 'pix', paid_at: '2026-12-05' });
  const r2 = m.receiptDetail(1, leitor, pd.receipt_id);
  assert.equal(r2.number, 2);
  assert.equal(r2.amount_cents, 60000, 'baixa com recibo emite o saldo');
  d = m.invoiceDetail(1, leitor, f.id);
  assert.equal(d.balance_cents, 0);
  assert.equal(d.receipts.length, 2);
  // avulso, na filial (sequência 801 definida antes)
  const av = m.issueReceipt(1, emissor, { entity_id: filialId, payer_name: 'Pagador Avulso', payer_doc: '11.222.333/0001-81', amount: '75,50', description: 'caução devolvida' });
  assert.equal(av.number, 801);
  assert.equal(av.invoice_id, null);
  assert.throws(() => m.issueReceipt(1, emissor, { payer_name: 'X', amount: '1', description: 'x', payer_doc: '123' }), { code: 'DOCUMENTO' });
  assert.throws(() => m.issueReceipt(1, emissor, { payer_name: 'X', amount: '0', description: 'x' }), { code: 'VALOR' });
  assert.throws(() => m.cancelReceipt(1, emissor, av.id, 'curto'.slice(0, 3)), { code: 'MOTIVO' });
  const c = m.cancelReceipt(1, emissor, av.id, 'Lançado no CNPJ errado');
  assert.equal(c.status, 'cancelado');
  assert.equal(m.issueReceipt(1, emissor, { entity_id: filialId, payer_name: 'Pagador Avulso', amount: '75,50', description: 'caução devolvida' }).number, 802, 'cancelado não libera o número');
  const html = m.receiptPrintPage(1, leitor, av.id);
  assert.match(html, /setenta e cinco reais e cinquenta centavos/);
  assert.match(html, /CANCELADO/);
  assert.match(html, /11\.222\.333\/0001-81/);
});

test('nota fiscal: só registro da nota já emitida, com arquivo cifrado no disco', async () => {
  const f = m.issueInvoice(1, emissor, { ...base1 });
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('NOTA-FISCAL-CONTEUDO-SECRETO '.repeat(30))]);
  assert.throws(() => m.registerNf(1, emissor, f.id, { number: '123', issued_at: '2026-12-10' }, { buffer: Buffer.from('arquivo qualquer sem formato'), originalname: 'x.txt' }), { code: 'ARQUIVO_INVALIDO' });
  assert.throws(() => m.registerNf(1, emissor, f.id, { number: '', issued_at: '2026-12-10' }), { code: 'NUMERO' });
  assert.throws(() => m.registerNf(1, emissor, f.id, { number: '123' }), { code: 'DATA' });
  const d = m.registerNf(1, emissor, f.id, { number: '123', serie: '1', issued_at: '2026-12-10', verification_code: 'ABCD-1234' }, { buffer: pdf, originalname: 'nfse-123.pdf' });
  assert.equal(d.nfs.length, 1);
  const nf = d.nfs[0];
  assert.equal(nf.amount_cents, f.total_cents, 'valor da fatura quando não informado');
  assert.equal(nf.mime, 'application/pdf');
  const stored = db.prepare('SELECT file FROM invoice_nfs WHERE id = ?').get(nf.id).file;
  const raw = fs.readFileSync(path.join(process.env.DATA_DIR, 'faturamento', stored));
  assert.ok(!raw.includes(Buffer.from('NOTA-FISCAL-CONTEUDO-SECRETO')), 'arquivo cifrado no disco');
  assert.ok(m.readNfFile(1, leitor, nf.id).buffer.equals(pdf), 'volta igual');
  assert.throws(() => m.registerNf(1, emissor, f.id, { number: '123', serie: '1', issued_at: '2026-12-10' }), { code: 'NF_REPETIDA' });
  const xml = Buffer.from('﻿<?xml version="1.0"?><CompNfse><Numero>124</Numero></CompNfse>');
  const d2 = m.registerNf(1, emissor, f.id, { number: '124', issued_at: '2026-12-10', amount: '100,00' }, { buffer: xml, originalname: 'nfse.xml' });
  assert.equal(d2.nfs[1].mime, 'application/xml');
  assert.equal(d2.nfs[1].amount_cents, 10000);
  const v = m.voidNf(1, emissor, nf.id, 'Registrada por engano');
  assert.ok(v.nfs[0].voided_at);
  assert.equal(m.registerNf(1, emissor, f.id, { number: '123', serie: '1', issued_at: '2026-12-10' }).nfs.length, 3, 'número anulado pode ser registrado de novo');
  // pela API: download devolve o original
  const r = await call(3, `/notas/${nf.id}/arquivo`);
  assert.equal(r.status, 200);
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(pdf));
  const fd = new FormData();
  fd.append('number', '900'); fd.append('issued_at', '2026-12-11');
  fd.append('file', new Blob([pdf], { type: 'application/pdf' }), 'n.pdf');
  const up = await call(2, `/faturas/${f.id}/notas`, { method: 'POST', body: fd });
  assert.equal(up.status, 200);
  assert.ok((await up.json()).nfs.some((x) => x.number === '900' && x.has_file));
  const c = m.issueInvoice(1, emissor, { ...base1 });
  m.cancelInvoice(1, emissor, c.id, 'cancelada antes da nota');
  assert.throws(() => m.registerNf(1, emissor, c.id, { number: '1', issued_at: '2026-12-10' }), { code: 'SITUACAO' });
});

test('página para imprimir: escapa o HTML, mostra o CNPJ emissor e nunca as observações internas', async () => {
  const f = m.issueInvoice(1, emissor, {
    ...base1, entity_id: filialId, customer_name: '<script>alert(1)</script> Cliente', notes: 'Pagar via Pix <b>até</b> o vencimento',
    internal_notes: 'SEGREDO-INTERNO cliente pediu desconto', items: [item('Diária <img src=x onerror=alert(2)>', 1, 100)],
  });
  const html = m.invoicePrintPage(1, leitor, f.id);
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt; Cliente'));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('11.222.333/0001-81'), 'CNPJ da empresa emissora');
  assert.ok(html.includes('SAL Filial Teste Ltda'));
  assert.ok(html.includes('Pagar via Pix &lt;b&gt;até&lt;/b&gt;'));
  assert.ok(!html.includes('SEGREDO-INTERNO'), 'observação interna não sai');
  assert.ok(html.includes(`Código de verificação (SHA-256): ${f.sha256}`));
  assert.ok(html.includes('não é nota fiscal'));
  const row = db.prepare('SELECT html, data_json FROM invoices WHERE id = ?').get(f.id);
  assert.ok(!row.html.includes('SEGREDO-INTERNO') && !row.data_json.includes('SEGREDO-INTERNO'));
  // documento congelado: mudar a empresa depois não altera a fatura emitida
  emp.updateEntity(1, admin, filialId, { razao: 'Filial Renomeada Ltda' });
  assert.ok(m.invoicePrintPage(1, leitor, f.id).includes('SAL Filial Teste Ltda'));
  const r = await call(3, `/faturas/${f.id}/imprimir`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/html/);
  assert.equal((await call(4, `/faturas/${f.id}/imprimir`)).status, 403, 'sem permissão não vê');
});

test('permissões: atendente sem permissão, leitor só vê, Lion bloqueado', async () => {
  const { can } = await import('../src/core/permissions.js');
  assert.equal(can(lion, 'faturamento.ver'), false);
  assert.equal(can(lion, 'faturamento.emitir'), false);
  assert.equal(can(atendente, 'faturamento.ver'), false);
  assert.throws(() => m.listInvoices(1, atendente), { code: 'SEM_PERMISSAO' });
  assert.throws(() => m.issueInvoice(1, atendente, { ...base1 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => m.issueInvoice(1, leitor, { ...base1 }), { code: 'SEM_PERMISSAO' });
  assert.ok(m.listInvoices(1, leitor).length > 0);
  for (const fn of [() => m.issueInvoice(1, lion, { ...base1 }), () => m.listInvoices(1, lion), () => m.cancelInvoice(1, lion, 1, 'motivo qualquer'), () => m.markPaid(1, lion, 1), () => m.issueReceipt(1, lion, {}), () => m.registerNf(1, lion, 1, {}), () => m.setNumbering(1, lion, salId, { next_invoice: 9999 })]) {
    assert.throws(fn, { code: 'SEM_PERMISSAO' });
  }
  let r = await call(4, '/faturas');
  assert.equal(r.status, 403);
  assert.equal((await r.json()).code, 'SEM_PERMISSAO');
  r = await call(3, '/faturas', { method: 'POST', body: JSON.stringify(base1) });
  assert.equal(r.status, 403);
  r = await call(2, '/faturas', { method: 'POST', body: JSON.stringify(base1) });
  assert.equal(r.status, 200);
  r = await call(2, `/numeracao/${salId}`, { method: 'PUT', body: JSON.stringify({ next_invoice: 9000 }) });
  assert.equal(r.status, 403, 'numeração só o administrador');
  const meta = await (await call(3, '/meta')).json();
  assert.equal(meta.can_emit, false);
  assert.ok(meta.entities.some((e) => e.id === salId));
  const audits = db.prepare("SELECT action, COUNT(*) AS n FROM audit_log WHERE action LIKE 'faturamento.%' GROUP BY action").all().map((x) => x.action);
  for (const a of ['faturamento.fatura_emitida', 'faturamento.fatura_cancelada', 'faturamento.fatura_paga', 'faturamento.recibo_emitido', 'faturamento.recibo_cancelado', 'faturamento.nf_registrada', 'faturamento.nf_anulada', 'faturamento.numeracao']) {
    assert.ok(audits.includes(a), `auditoria: ${a}`);
  }
});

test('isolamento: a empresa 2 não vê nem mexe nas faturas da empresa 1', async () => {
  const f = m.issueInvoice(1, emissor, { ...base1 });
  assert.throws(() => m.invoiceDetail(2, outra, f.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => m.cancelInvoice(2, outra, f.id, 'tentativa de fora'), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => m.markPaid(2, outra, f.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => m.issueInvoice(2, outra, { ...base1, entity_id: salId }), { code: 'NAO_ENCONTRADO' }, 'não emite pelo CNPJ de outra empresa');
  assert.throws(() => m.setNumbering(2, outra, salId, { next_invoice: 7000 }), { code: 'NAO_ENCONTRADO' });
  assert.equal(m.listInvoices(2, outra).length, 0);
  const o = m.issueInvoice(2, outra, { ...base1 });
  assert.equal(o.entity_id, outraEntityId);
  assert.equal(o.number, 1, 'sequência própria da outra empresa');
  let r = await call(5, `/faturas/${f.id}`);
  assert.equal(r.status, 404);
  r = await call(5, `/faturas/${f.id}/imprimir`);
  assert.equal(r.status, 404);
  r = await call(5, '/faturas');
  assert.deepEqual((await r.json()).list.map((x) => x.id), [o.id]);
  assert.equal(m.summary(2, outra).a_receber, 1);
});

test('resumo e Painel do gestor', async () => {
  const s = m.summary(1, leitor);
  assert.ok(s.a_receber > 0 && s.a_receber_cents > 0);
  assert.ok(s.emitido_mes >= 0);
  assert.ok(s.por_empresa.some((e) => e.entity_id === filialId && e.a_receber > 0));
  const old = m.issueInvoice(1, emissor, { ...base1, issue_date: '2020-01-01', due_date: '2020-01-10' });
  assert.equal(m.invoiceDetail(1, leitor, old.id).overdue, true);
  assert.ok(m.listInvoices(1, leitor, { status: 'vencida' }).some((x) => x.id === old.id));
  assert.ok(m.summary(1, leitor).vencidas >= 1);
  assert.ok(m.listInvoices(1, leitor, { q: 'Cliente Teste' }).length > 0);
  assert.ok(m.listInvoices(1, leitor, { entity_id: filialId }).every((x) => x.entity_id === filialId));
  const { dashboard } = await import('../src/lion/dashboard.js');
  assert.ok(dashboard(1, {}).operacao.faturamento.a_receber > 0);
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (3, 'Sem faturas', 'sem-faturas', 0)").run();
  assert.equal(dashboard(3, {}).operacao.faturamento, null);
});
