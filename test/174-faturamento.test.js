// Frente 174 — Faturamento: "Alterar empresa" (rascunho e fatura não paga) e "Substituir fatura" (cancela a original com
// motivo e emite a nova vinculada, nada apagado), fatura avulsa e fatura de rascunho (origens não ficam soltas nem são
// faturadas duas vezes), transação (falhou a nova = original intacta), permissões (403/404), isolamento e Lion bloqueado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-174f-'));
let db, fat, fc, F, server, base, ent1, ent2;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const subst = U(2, 'agent', 1, '["faturamento.ver","faturamento.emitir","faturamento.substituir","financeiro.ver"]');
const emissor = U(3, 'agent', 1, '["faturamento.ver","faturamento.emitir"]'); // sem faturamento.substituir
const outra = U(5, 'admin', 2);
const lion = { type: 'lion' };
const CPF = '52998224725';

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  fat = await import('../src/faturamento.js');
  fc = await import('../src/faturamento-completo.js');
  F = await import('../src/faturamento-174.js');
  const emp = await import('../src/empresas.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [5, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, c);
  ent1 = emp.defaultEntity(1).id;
  ent2 = emp.createEntity(1, admin, { razao: 'SAL Filial Ltda', cnpj: '11444777000161' }).id;
  emp.createEntity(2, outra, { razao: 'Outra Locadora Ltda', cnpj: '11222333000181' });
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: subst.user, 3: emissor.user, 5: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/faturamento', fat.faturamentoRouter({ auth }));
  app.use('/api/faturamento', fc.faturamentoCompletoRouter({ auth }));
  app.use('/api/faturamento', F.faturamento174Router({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/faturamento`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });
const avulsa = (extra = {}) => fat.issueInvoice(1, admin, { customer_doc: CPF, customer_name: 'Cliente Teste', due_date: '2099-01-10', plate: 'ABC1D23',
  items: [{ description: 'Diárias', qty: 3, unit: '100,00' }, { description: 'Taxa de entrega', qty: 1, unit: '50,00' }], ...extra });

test('alterar empresa do RASCUNHO: troca o CNPJ com motivo e registro; sem permissão 403; Lion não; outra empresa 404', async () => {
  const d = fc.createDraft(1, admin, { customer_doc: CPF, customer_name: 'Cliente Teste', items: [{ kind: 'cobranca', category: 'diversos', description: 'Serviço', unit_cents: 10000 }] });
  assert.equal(d.entity_id, ent1);
  assert.throws(() => F.changeDraftEntity(1, subst, d.id, { entity_id: ent2, motivo: 'x' }), /motivo/);
  assert.throws(() => F.changeDraftEntity(1, subst, d.id, { entity_id: ent1, motivo: 'mesma empresa' }), (e) => e.code === 'MESMA_EMPRESA');
  const out = F.changeDraftEntity(1, subst, d.id, { entity_id: ent2, motivo: 'Cliente atendido pela filial' });
  assert.equal(out.entity_id, ent2);
  assert.equal(out.trocas_empresa.length, 1);
  assert.equal(out.trocas_empresa[0].reason, 'Cliente atendido pela filial');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'faturamento.rascunho_empresa_alterada' AND entity_id = ?").get(String(d.id)));
  assert.equal((await call(3, `/rascunhos/${d.id}/alterar-empresa`, { method: 'POST', body: JSON.stringify({ entity_id: ent1, motivo: 'tentativa sem permissão' }) })).status, 403);
  assert.equal((await call(5, `/rascunhos/${d.id}/alterar-empresa`, { method: 'POST', body: JSON.stringify({ entity_id: ent1, motivo: 'outra empresa tentando' }) })).status, 404);
  assert.throws(() => F.changeDraftEntity(1, lion, d.id, { entity_id: ent1, motivo: 'Lion tentando' }), (e) => e.status === 403);
  // emitido: não troca mais por aqui (é substituição)
  const inv = fc.emitDraft(1, admin, d.id, {});
  assert.equal(inv.entity_id, ent2);
  assert.throws(() => F.changeDraftEntity(1, subst, d.id, { entity_id: ent1, motivo: 'depois de emitido' }), (e) => e.code === 'SITUACAO');
});

test('substituir fatura avulsa: original cancelada com motivo (número fica), nova vinculada com os mesmos itens; cobrança trocada', () => {
  const x = avulsa();
  const finOld = x.fin_entry_id;
  const r = F.replaceInvoice(1, subst, x.id, { motivo: 'Vencimento combinado errado', due_date: '2099-02-15' });
  assert.equal(r.original.status, 'cancelada');
  assert.match(r.original.cancel_reason, /Substituição: Vencimento combinado errado/);
  assert.equal(r.original.number, x.number, 'o número continua da original');
  assert.equal(r.nova.status, 'emitida');
  assert.equal(r.nova.total_cents, x.total_cents);
  assert.equal(r.nova.due_date, '2099-02-15');
  assert.equal(r.nova.plate, 'ABC1D23');
  assert.deepEqual(r.nova.items.map((i) => i.description), ['Diárias', 'Taxa de entrega']);
  assert.ok(r.nova.number > x.number);
  assert.equal(r.substituicoes.substituida_por.new_invoice_id, r.nova.id);
  assert.equal(db.prepare('SELECT status FROM fin_entries WHERE id = ?').pluck().get(finOld), 'cancelado');
  assert.equal(db.prepare('SELECT status FROM fin_entries WHERE id = ?').pluck().get(r.nova.fin_entry.id), 'aberto');
  assert.ok(r.nova.history.some((h) => /substituição à fatura nº/.test(h.text)));
  assert.ok(r.original.history.some((h) => /substituída pela fatura nº/.test(h.text)));
  assert.equal(db.prepare('SELECT COUNT(*) FROM invoices WHERE id IN (?, ?)').pluck().get(x.id, r.nova.id), 2, 'nada apagado');
  assert.throws(() => F.replaceInvoice(1, subst, x.id, { motivo: 'de novo a mesma' }), /cancelada|substituída/);
  assert.throws(() => F.replaceInvoice(1, subst, r.nova.id, { motivo: 'sem motivo bom', due_date: '2099-13-40' }), /Vencimento inválido/);
});

test('alterar empresa da FATURA emitida: nova no outro CNPJ (numeração dele), original fica com o número dela', async () => {
  const x = avulsa();
  const before2 = db.prepare('SELECT COALESCE(MAX(number), 0) FROM invoices WHERE entity_id = ?').pluck().get(ent2);
  assert.throws(() => F.replaceInvoice(1, subst, x.id, { motivo: 'mesmo CNPJ', entity_id: ent1 }, 'troca_empresa'), (e) => e.code === 'EMPRESA');
  const res = await call(2, `/faturas/${x.id}/alterar-empresa`, { method: 'POST', body: JSON.stringify({ entity_id: ent2, motivo: 'Faturar pela filial (contrato da filial)' }) });
  assert.equal(res.status, 200);
  const r = await res.json();
  assert.equal(r.nova.entity_id, ent2);
  assert.equal(r.nova.number, before2 + 1);
  assert.equal(r.original.entity_id, ent1);
  assert.equal(r.original.status, 'cancelada');
  assert.equal(r.substituicoes.substituida_por.kind, 'troca_empresa');
  assert.ok(db.prepare('SELECT 1 FROM invoice_entity_changes WHERE invoice_id = ? AND to_entity_id = ?').get(x.id, ent2));
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'faturamento.fatura_empresa_alterada' AND entity_id = ?").get(String(x.id)));
  const h = await (await call(2, `/faturas/${r.nova.id}/substituicoes`)).json();
  assert.equal(h.substitui.original_invoice_id, x.id);
});

test('fatura paga, com recibo ou cancelada não se substitui; falhou a nova = original continua emitida (transação)', () => {
  const p = avulsa();
  fat.markPaid(1, admin, p.id, { paid_at: '2099-01-01', method: 'pix' });
  assert.throws(() => F.replaceInvoice(1, subst, p.id, { motivo: 'fatura paga' }), (e) => e.code === 'PAGA');
  const rc = avulsa();
  fat.issueReceipt(1, admin, { invoice_id: rc.id, amount: '10,00', paid_at: '2099-01-01', method: 'pix' });
  assert.throws(() => F.replaceInvoice(1, subst, rc.id, { motivo: 'tem recibo' }), (e) => e.code === 'TEM_RECIBO');
  const ok = avulsa();
  assert.throws(() => F.replaceInvoice(1, subst, ok.id, { motivo: 'vencimento antes da emissão', issue_date: '2099-12-31', due_date: '2099-01-01' }), /vencimento/i);
  const still = db.prepare('SELECT status, cancel_reason FROM invoices WHERE id = ?').get(ok.id);
  assert.equal(still.status, 'emitida', 'a original não foi cancelada');
  assert.equal(db.prepare('SELECT status FROM fin_entries WHERE id = ?').pluck().get(ok.fin_entry_id), 'aberto');
  assert.equal(db.prepare('SELECT COUNT(*) FROM invoice_replacements WHERE original_invoice_id = ?').pluck().get(ok.id), 0);
});

test('fatura de RASCUNHO (cobrança avulsa): a cópia do rascunho é emitida e trava de novo a origem — sem faturar duas vezes', () => {
  const ch = fc.createCharge(1, admin, { kind: 'avaria', customer_doc: CPF, customer_name: 'Cliente Teste', amount: '150,00' });
  const d = fc.draftFromOrigin(1, admin, 'cobranca', ch.id, { due_date: '2099-03-10' });
  const inv = fc.emitDraft(1, admin, d.id, {});
  assert.equal(db.prepare('SELECT status FROM billing_charges WHERE id = ?').pluck().get(ch.id), 'faturada');
  const r = F.replaceInvoice(1, subst, inv.id, { motivo: 'Trocar a empresa e o vencimento', entity_id: ent2, due_date: '2099-04-10' });
  assert.equal(r.nova.entity_id, ent2);
  assert.equal(r.nova.total_cents, inv.total_cents);
  const c = db.prepare('SELECT status, invoice_id FROM billing_charges WHERE id = ?').get(ch.id);
  assert.deepEqual(c, { status: 'faturada', invoice_id: r.nova.id });
  const locks = db.prepare("SELECT invoice_id FROM billing_origin_locks WHERE origin_type = 'cobranca' AND origin_id = ? AND status = 'ativa'").all(ch.id);
  assert.deepEqual(locks, [{ invoice_id: r.nova.id }], 'uma só trava ativa, na nova');
  const drafts = db.prepare('SELECT status FROM invoice_drafts WHERE id IN (?, ?) ORDER BY id').pluck().all(d.id, r.substituicoes.substituida_por.new_draft_id);
  assert.deepEqual(drafts, ['cancelada', 'emitida']);
  assert.throws(() => fc.draftFromOrigin(1, admin, 'cobranca', ch.id), /já está|faturad|pendente/i);
});

test('substituir: sem faturamento.substituir 403; Lion não; outra empresa 404', async () => {
  const x = avulsa();
  assert.equal((await call(3, `/faturas/${x.id}/substituir`, { method: 'POST', body: JSON.stringify({ motivo: 'sem a permissão nova' }) })).status, 403);
  assert.equal((await call(5, `/faturas/${x.id}/substituir`, { method: 'POST', body: JSON.stringify({ motivo: 'de outra empresa' }) })).status, 404);
  assert.throws(() => F.replaceInvoice(1, lion, x.id, { motivo: 'Lion tentando substituir' }), (e) => e.status === 403);
  assert.equal(db.prepare('SELECT status FROM invoices WHERE id = ?').pluck().get(x.id), 'emitida');
});
