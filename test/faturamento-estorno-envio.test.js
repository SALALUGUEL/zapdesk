// Faturamento — estorno de baixa (desfaz "paga" sem apagar nada; recibo estornado mantém o número;
// cobrança volta a ficar em aberto; baixa com conta do Caixa recebe a movimentação de estorno) e envio
// da fatura ao cliente por WhatsApp/e-mail (ação humana, link com validade, nada fingido sem configuração).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-fat-estorno-'));
delete process.env.PUBLIC_URL;
let db, m, caixa, mailer, server, base, origin;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const emissor = U(2, 'agent', 1, '["faturamento.ver","faturamento.emitir"]');
const leitor = U(3, 'agent', 1, '["faturamento.ver"]');
const emissorFin = U(4, 'agent', 1, '["faturamento.ver","faturamento.emitir","financeiro.ver","financeiro.editar"]');
const outra = U(5, 'admin', 2);
const lion = { type: 'lion' };
const nova = (extra = {}) => m.issueInvoice(1, emissor, { customer_doc: '529.982.247-25', customer_name: 'Cliente Teste', customer_phone: '(65) 99999-1234', customer_email: 'cliente@exemplo.com', due_date: '2099-12-31', items: [{ description: 'Diária', qty: 2, unit: '150,00' }], ...extra });

// WhatsApp de mentira (mesmo formato do envio dos avisos: connected/check/send)
const wa = { on: true, sent: [], fail: false, connected() { return this.on; }, async check(p) { return p.endsWith('0000') ? null : `55${p}@s.whatsapp.net`; }, async send(jid, text) { if (this.fail) throw new Error('caiu a conexão'); this.sent.push({ jid, text }); } };

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  m = await import('../src/faturamento.js');
  caixa = await import('../src/caixa.js');
  mailer = await import('../src/core/mailer.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, c);
  const emp = await import('../src/empresas.js');
  emp.defaultEntity(1);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: emissor.user, 3: leitor.user, 4: emissorFin.user, 5: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/faturamento', m.faturamentoRouter({ auth, sender: wa }));
  await new Promise((r) => { server = app.listen(0, r); });
  origin = `http://127.0.0.1:${server.address().port}`;
  base = `${origin}/api/faturamento`;
});
after(() => { server?.close(); mailer._setMailer(null); });
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) } });

test('estorno da baixa: recibo estornado mantém o número, fatura volta a receber, cobrança reaberta', () => {
  const f = nova();
  const paid = m.markPaid(1, emissor, f.id, { paid_at: '2026-03-10', method: 'pix', receipt: true });
  assert.equal(paid.status, 'paga');
  const rec = paid.receipts[0];
  assert.equal(db.prepare('SELECT status FROM fin_entries WHERE id = ?').get(f.fin_entry_id).status, 'pago');

  assert.throws(() => m.reverseBaixa(1, emissor, f.id, { reason: 'abc' }), { code: 'MOTIVO' });
  assert.throws(() => m.reverseBaixa(1, leitor, f.id, { reason: 'Cheque devolvido' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => m.reverseBaixa(1, lion, f.id, { reason: 'Cheque devolvido' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => m.reverseBaixa(2, outra, f.id, { reason: 'Cheque devolvido' }), { code: 'NAO_ENCONTRADO' });

  const r = m.reverseBaixa(1, emissor, f.id, { reason: 'Cheque devolvido pelo banco' });
  assert.equal(r.status, 'emitida');
  assert.equal(r.paid_at, null);
  assert.equal(r.balance_cents, 30000, 'o saldo volta a ser o total');
  assert.deepEqual(r.receipts_reversed, [rec.number]);
  assert.equal(r.fin_action, 'reaberta');
  const rr = db.prepare('SELECT status, number, cancel_reason, reversal_id FROM receipts WHERE id = ?').get(rec.id);
  assert.equal(rr.status, 'estornado');
  assert.equal(rr.number, rec.number, 'o recibo continua com o número (não é apagado)');
  assert.match(rr.cancel_reason, /Estorno da baixa da Fatura nº \d+: Cheque devolvido/);
  assert.equal(rr.reversal_id, r.reversal_id);
  assert.equal(db.prepare('SELECT status FROM fin_entries WHERE id = ?').get(f.fin_entry_id).status, 'aberto');
  assert.equal(r.reversals.length, 1);
  assert.equal(r.reversals[0].paid_at, '2026-03-10', 'a baixa desfeita fica guardada');
  assert.ok(r.history.some((h) => h.kind === 'estorno'), 'aparece no histórico da fatura');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'faturamento.baixa_estornada' AND entity_id = ?").get(String(f.id)));
  assert.throws(() => m.reverseBaixa(1, emissor, f.id, { reason: 'De novo, por engano' }), { code: 'SITUACAO' }, 'fatura já em aberto');
  assert.throws(() => m.cancelReceipt(1, emissor, rec.id, 'Cancelar o estornado'), { code: 'JA_ESTORNADO' });

  // o número do recibo estornado não volta para a fila: a nova baixa gera o próximo número
  const again = m.markPaid(1, emissor, f.id, { paid_at: '2026-03-20', receipt: true });
  const novo = again.receipts.find((x) => x.status === 'emitido');
  assert.equal(novo.number, rec.number + 1);
  assert.equal(again.status, 'paga');
});

test('estorno: recibos parciais só com a opção; fatura sem cobrança; cancelada não estorna', () => {
  const f = nova({ create_fin: false });
  m.issueReceipt(1, emissor, { invoice_id: f.id, amount: '100,00' });
  const paid = m.markPaid(1, emissor, f.id, { receipt: true });
  assert.equal(paid.receipts.length, 2);
  const r = m.reverseBaixa(1, emissor, f.id, { reason: 'Baixa na fatura errada' });
  assert.equal(r.receipts_reversed.length, 1, 'sem a opção, só o recibo da baixa');
  assert.equal(r.fin_action, 'sem_cobranca');
  assert.equal(r.received_cents, 10000, 'o parcial continua valendo');
  m.markPaid(1, emissor, f.id, {});
  const r2 = m.reverseBaixa(1, emissor, f.id, { reason: 'Pagamento não compensou', todos_recibos: true });
  assert.equal(r2.receipts_reversed.length, 1, 'baixa sem recibo + parcial estornado pela opção');
  assert.equal(r2.received_cents, 0);
  const c = nova();
  m.cancelInvoice(1, emissor, c.id, 'Emitida em duplicidade');
  assert.throws(() => m.reverseBaixa(1, emissor, c.id, { reason: 'Não pode estornar' }), { code: 'SITUACAO' });
});

test('baixa antiga (antes da coluna nova): acha o recibo pela auditoria', () => {
  const f = nova({ create_fin: false });
  const paid = m.markPaid(1, emissor, f.id, { receipt: true });
  db.prepare('UPDATE invoices SET paid_receipt_id = NULL WHERE id = ?').run(f.id);
  const r = m.reverseBaixa(1, emissor, f.id, { reason: 'Teste de baixa antiga' });
  assert.deepEqual(r.receipts_reversed, [paid.receipts[0].number]);
});

test('baixa que entrou numa conta do Caixa: estorno pelo Caixa (contrapartida), exige financeiro.editar', () => {
  const f = nova();
  const acc = caixa.createAccount(1, emissorFin, { name: 'Banco Teste', type: 'conta_corrente', opening_balance: '0,00', opening_date: '2026-01-01' });
  caixa.payEntry(1, emissorFin, f.fin_entry_id, { account_id: acc.id, paid_at: '2026-04-01' });
  // 122: a baixa da cobrança pelo Caixa já deixa a fatura paga (antes era preciso dar baixa também no faturamento)
  assert.equal(m.invoiceDetail(1, emissor, f.id).status, 'paga');
  assert.throws(() => m.markPaid(1, emissor, f.id, { paid_at: '2026-04-01' }), { code: 'SITUACAO' });
  const mov = db.prepare("SELECT * FROM fin_movements WHERE fin_entry_id = ? AND kind = 'baixa'").get(f.fin_entry_id);
  assert.equal(caixa.balanceOf(acc.id), 30000);
  // lançamento contábil da movimentação já existia
  db.prepare("INSERT INTO acc_entries (company_id, entity_id, number, date, history, origin, source_type, source_id, source_key, status, total_cents, created_at, updated_at) VALUES (1, ?, 99001, '2026-04-01', 'x', 'caixa', 'caixa_mov', ?, ?, 'lancado', 30000, 0, 0)")
    .run(f.entity_id, mov.id, `caixa_mov:${mov.id}`);

  assert.throws(() => m.reverseBaixa(1, emissor, f.id, { reason: 'Pix devolvido ao cliente' }), { code: 'SEM_PERMISSAO' });
  assert.equal(m.invoiceDetail(1, emissor, f.id).status, 'paga', 'nada muda quando é recusado');

  const r = m.reverseBaixa(1, emissorFin, f.id, { reason: 'Pix devolvido ao cliente' });
  assert.equal(r.status, 'emitida');
  assert.equal(r.caixa_reversals.length, 1);
  const orig = db.prepare('SELECT * FROM fin_movements WHERE id = ?').get(mov.id);
  assert.ok(orig.reversed_at, 'a movimentação original fica marcada como estornada (não é editada no valor)');
  assert.equal(orig.amount_cents, 30000);
  const est = db.prepare('SELECT * FROM fin_movements WHERE id = ?').get(r.caixa_reversals[0].estorno);
  assert.equal(est.kind, 'estorno');
  assert.equal(est.amount_cents, -30000);
  assert.equal(est.reversal_of, mov.id);
  assert.equal(caixa.balanceOf(acc.id), 0);
  assert.equal(db.prepare('SELECT status FROM fin_entries WHERE id = ?').get(f.fin_entry_id).status, 'aberto');
  assert.equal(r.contabil_pendente.length, 1);
  assert.match(r.contabil_pendente[0].action, /Estorne/);
});

test('estorno pela API', async () => {
  const f = nova();
  m.markPaid(1, emissor, f.id, { receipt: true });
  let res = await call(3, `/faturas/${f.id}/estornar-baixa`, { method: 'POST', body: JSON.stringify({ reason: 'Teste pela API' }) });
  assert.equal(res.status, 403);
  res = await call(2, `/faturas/${f.id}/estornar-baixa`, { method: 'POST', body: JSON.stringify({ reason: 'Teste pela API' }) });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).status, 'emitida');
  const list = await (await call(2, '/recibos?status=estornado')).json();
  assert.ok(list.list.length >= 1);
  assert.equal(list.list[0].status_label, 'Estornado (baixa desfeita)');
});

test('envio por WhatsApp: link próprio da página da fatura, registrado no histórico e no audit', async () => {
  const f = nova();
  wa.sent = [];
  const r = await m.sendInvoice(1, emissor, f.id, { channel: 'whatsapp' }, { sender: wa, baseUrl: origin });
  assert.equal(r.ok, true);
  assert.equal(r.to, '65999991234', 'usa o telefone da fatura');
  assert.equal(wa.sent.length, 1);
  const msg = wa.sent[0].text;
  assert.match(msg, new RegExp(`Fatura nº ${f.number}`));
  assert.match(msg, /R\$ 300,00/);
  assert.doesNotMatch(msg, /pix|boleto/i, 'Pix/boleto continua fora (P-05)');
  const url = msg.match(/https?:\/\/\S+/)[0];
  assert.ok(url.startsWith(`${origin}/api/faturamento/publica/`));
  // a página abre sem login e é a mesma página para imprimir
  const page = await fetch(url);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /FATURA/);
  assert.match(html, /Código de verificação/);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  const d = m.invoiceDetail(1, emissor, f.id);
  assert.ok(d.history.some((h) => h.kind === 'envio_whatsapp' && h.ok === 1));
  assert.ok(d.history.some((h) => h.kind === 'fatura_vista_link'), 'registra que o cliente abriu');
  const a = db.prepare("SELECT detail FROM audit_log WHERE action = 'faturamento.fatura_enviada' AND entity_id = ?").get(String(f.id));
  assert.ok(a);
  assert.doesNotMatch(a.detail, /99999/, 'o audit não guarda o telefone inteiro');
  // token: no banco só o hash
  const token = url.split('/').pop();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM invoice_links WHERE token_hash = ?').get(token).n, 0);
  // revogar: o link deixa de abrir
  m.revokeLinks(1, emissor, f.id);
  assert.equal((await fetch(url)).status, 404);
  assert.equal((await fetch(`${base}/publica/token-que-nao-existe-123456`)).status, 404);
});

test('WhatsApp desconectado ou número sem WhatsApp: recusa e não registra envio', async () => {
  const f = nova();
  wa.on = false;
  await assert.rejects(m.sendInvoice(1, emissor, f.id, { channel: 'whatsapp' }, { sender: wa, baseUrl: origin }), { code: 'WHATSAPP_DESCONECTADO' });
  await assert.rejects(m.sendInvoice(1, emissor, f.id, { channel: 'whatsapp' }, { sender: null, baseUrl: origin }), { code: 'WHATSAPP_DESCONECTADO' });
  wa.on = true;
  await assert.rejects(m.sendInvoice(1, emissor, f.id, { channel: 'whatsapp', to: '65 98888-0000' }, { sender: wa, baseUrl: origin }), { code: 'SEM_WHATSAPP' });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM invoice_events WHERE invoice_id = ?').get(f.id).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM invoice_links WHERE invoice_id = ?').get(f.id).n, 0, 'nenhum link criado');
  // falha do provedor: registra como FALHA (não como enviado) e o link é revogado
  wa.fail = true;
  await assert.rejects(m.sendInvoice(1, emissor, f.id, { channel: 'whatsapp' }, { sender: wa, baseUrl: origin }), { code: 'WHATSAPP_FALHOU' });
  wa.fail = false;
  const ev = db.prepare('SELECT ok FROM invoice_events WHERE invoice_id = ?').all(f.id);
  assert.deepEqual(ev.map((e) => e.ok), [0]);
  assert.ok(db.prepare('SELECT revoked_at FROM invoice_links WHERE invoice_id = ?').get(f.id).revoked_at);
  // permissões e situação
  await assert.rejects(m.sendInvoice(1, leitor, f.id, { channel: 'whatsapp' }, { sender: wa, baseUrl: origin }), { code: 'SEM_PERMISSAO' });
  await assert.rejects(m.sendInvoice(1, lion, f.id, { channel: 'whatsapp' }, { sender: wa, baseUrl: origin }), { code: 'SEM_PERMISSAO' });
  await assert.rejects(m.sendInvoice(1, emissor, f.id, { channel: 'sms' }, { sender: wa, baseUrl: origin }), { code: 'CANAL' });
  m.cancelInvoice(1, emissor, f.id, 'Cancelada para o teste');
  await assert.rejects(m.sendInvoice(1, emissor, f.id, { channel: 'whatsapp' }, { sender: wa, baseUrl: origin }), { code: 'SITUACAO' });
});

test('envio por e-mail: sem SMTP configurado recusa; configurado manda o link', async () => {
  const f = nova();
  mailer._setMailer(null);
  await assert.rejects(m.sendInvoice(1, emissor, f.id, { channel: 'email' }, { baseUrl: origin }), { code: 'EMAIL_DESLIGADO' });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM invoice_events WHERE invoice_id = ?').get(f.id).n, 0);
  const mails = [];
  mailer._setMailer(async (x) => { mails.push(x); });
  await assert.rejects(m.sendInvoice(1, emissor, f.id, { channel: 'email', to: 'nao-e-email' }, { baseUrl: origin }), { code: 'EMAIL' });
  const r = await m.sendInvoice(1, emissor, f.id, { channel: 'email' }, { baseUrl: origin });
  assert.equal(r.to, 'cliente@exemplo.com');
  assert.equal(mails.length, 1);
  assert.match(mails[0].subject, new RegExp(`Fatura nº ${f.number}`));
  assert.match(mails[0].text, /\/api\/faturamento\/publica\//);
  assert.doesNotMatch(mails[0].text, /\*/, 'sem a formatação do WhatsApp no e-mail');
  // fatura cancelada depois: o link mostra o aviso, não a fatura
  const url = mails[0].text.match(/https?:\/\/\S+/)[0];
  m.cancelInvoice(1, emissor, f.id, 'Cancelada depois do envio');
  const res = await fetch(url);
  assert.equal(res.status, 404);
  assert.match(await res.text(), /foi cancelada/);
  mailer._setMailer(null);
});

test('envio pela API usa o endereço do pedido e o envio de WhatsApp informado', async () => {
  const f = nova();
  wa.sent = [];
  const res = await call(2, `/faturas/${f.id}/enviar`, { method: 'POST', body: JSON.stringify({ channel: 'whatsapp', to: '65 97777-1111' }) });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).to, '65977771111');
  assert.match(wa.sent[0].text, new RegExp(`${origin.replace(/[.]/g, '\\.')}/api/faturamento/publica/`));
  const meta = await (await call(2, '/meta')).json();
  assert.equal(meta.whatsapp_ok, true);
  assert.equal(typeof meta.email_ok, 'boolean');
});
