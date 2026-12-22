// Marketing (114): benefício aprovado (cupom ou indicação) lançado na COBRANÇA AVULSA do Financeiro (sem fatura).
// Confere: escolha humana com financeiro.editar (403 sem ela; Lion nunca); nunca acima do valor aprovado; não zera a
// cobrança; nunca duplica (nem entre fatura e cobrança; uma cobrança = um benefício); cancelar a cobrança libera e
// devolve o valor; desfazer; acordo de dívida mantém o benefício usado; mexer no valor com benefício é recusado;
// cobrança de fatura/fornecedor/com Pix recusada; escopo de unidade (404) e isolamento entre empresas. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-fpm-benef-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, fin, fat, mkt, mg, mb, emp, cob, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const financeiro = U(2, 'agent', 1, '["financeiro.ver","financeiro.editar"]');
const gestor = U(3, 'agent', 1, '["marketing.gerenciar","marketing.ver"]');
const aprovador = U(4, 'agent', 1, '["marketing.ver","marketing.desconto.aprovar"]');
const soVer = U(5, 'agent', 1, '["financeiro.ver"]');
const outra = U(6, 'admin', 2, '[]');
const restrito = U(7, 'agent', 1, '["financeiro.ver","financeiro.editar"]');
const emissor = U(8, 'agent', 1, '["faturamento.ver","faturamento.emitir"]');
const lion = { type: 'lion' };
const t0 = Math.floor(Date.now() / 1000);
const CPF = '52998224725';
const CPF2 = '11144477735';
const deny = (fn) => assert.throws(fn, (e) => e.status === 403 || e.code === 'SEM_PERMISSAO');
let ana; let beto; let unitA; let unitB;

const customer = (cid, name, doc) => Number(db.prepare("INSERT INTO customers (company_id, type, name, doc, created_at, updated_at) VALUES (?, 'pf', ?, ?, ?, ?)").run(cid, name, doc, t0, t0).lastInsertRowid);
const cobranca = (amount, extra = {}, actor = financeiro, cid = 1) => fin.createEntry(cid, actor, { audience: 'cliente', doc: CPF, description: 'Franquia de avaria', amount, due_date: '2026-12-30', ...extra });
const amountOf = (id) => db.prepare('SELECT amount_cents FROM fin_entries WHERE id = ?').pluck().get(id);
function cupomAprovado(code, valor, base = '1000,00') {
  mkt.createCoupon(1, gestor, { code, kind: 'valor', value: valor, valid_from: '2020-01-01', valid_until: '2099-12-31' });
  const use = mkt.registerUse(1, gestor, { code, customer_id: ana, base });
  mkt.decideUse(1, aprovador, use.id, { status: 'aplicado' });
  return use;
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  fin = await import('../src/financeiro.js');
  fat = await import('../src/faturamento.js');
  mkt = await import('../src/marketing.js');
  mg = await import('../src/marketing-crescimento.js');
  mb = await import('../src/marketing-beneficios.js');
  emp = await import('../src/empresas.js');
  cob = await import('../src/cobranca.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [admin, financeiro, gestor, aprovador, soVer, outra, restrito, emissor]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `u${a.user.id}`, a.user.role, a.user.company_id);
    db.prepare('UPDATE users SET role = ?, company_id = ?, permissions = ? WHERE id = ?').run(a.user.role, a.user.company_id, a.user.permissions, a.user.id);
  }
  emp.defaultEntity(1);
  ana = customer(1, 'Ana Benefício', CPF);
  beto = customer(1, 'Beto Indicado', CPF2);
  customer(2, 'Ana na outra', CPF);
  unitA = Number(db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Unidade A', 1, ?, ?)").run(t0, t0).lastInsertRowid);
  unitB = Number(db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Unidade B', 1, ?, ?)").run(t0, t0).lastInsertRowid);
  db.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (?, 1, 1, ?)').run(restrito.user.id, t0);
  db.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (?, ?)').run(restrito.user.id, unitA);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = Object.fromEntries([admin, financeiro, gestor, soVer, outra, restrito].map((a) => [a.user.id, a.user]));
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/marketing', mb.marketingBeneficiosRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (u, method, url, body) => fetch(`${base}${url}`, { method, headers: { 'x-user': String(u), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });

test('114: migração aditiva (fin_entry_id/original_cents) e nenhuma permissão nova', async () => {
  const cols = db.prepare('PRAGMA table_info(mkt_benefit_launches)').all().map((c) => c.name);
  assert.ok(cols.includes('fin_entry_id') && cols.includes('original_cents'));
  const perms = await import('../src/core/permissions.js');
  assert.ok(perms.HUMAN_ONLY.has('financeiro.editar'));
});

test('cupom aprovado vira desconto na cobrança avulsa (até o aprovado), sem duplicar; cancelar libera e devolve o valor', () => {
  const use = cupomAprovado('AVULSO50', '50,00');
  const e = cobranca('300,00');
  const d = mb.entryBenefits(1, financeiro, e.id);
  assert.equal(d.customer.id, ana); assert.equal(d.bloqueio, null);
  assert.ok(d.list.some((b) => b.ref === `cupom:${use.id}`));
  // permissões: sem financeiro.editar (403), Lion nunca, quem só emite fatura também não
  deny(() => mb.entryBenefits(1, soVer, e.id));
  deny(() => mb.applyEntryBenefit(1, gestor, e.id, { ref: `cupom:${use.id}` }));
  deny(() => mb.applyEntryBenefit(1, emissor, e.id, { ref: `cupom:${use.id}` }));
  deny(() => mb.applyEntryBenefit(1, lion, e.id, { ref: `cupom:${use.id}` }));
  assert.equal(amountOf(e.id), 30000, 'recusas não mexem no valor');
  const r = mb.applyEntryBenefit(1, financeiro, e.id, { ref: `cupom:${use.id}` });
  assert.equal(r.entry.amount_cents, 25000);
  assert.equal(r.lancado.discount_cents, 5000); assert.equal(r.lancado.original_cents, 30000); assert.equal(r.lancado.invoice_id, 0);
  assert.equal(r.lancado.alvo, 'cobranca');
  assert.match(fin.getEntry(1, e.id).notes, /Benefício lançado/);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'marketing.beneficio_lancado_cobranca'").get());
  // não duplica: nem em outra cobrança, nem na fatura, nem um segundo benefício na mesma cobrança
  const e2 = cobranca('400,00');
  assert.throws(() => mb.applyEntryBenefit(1, financeiro, e2.id, { ref: `cupom:${use.id}` }), { code: 'BENEFICIO_JA_LANCADO' });
  assert.throws(() => fat.issueInvoice(1, emissor, { customer_doc: CPF, items: [{ description: 'Diárias', qty: 1, unit: '400,00' }], beneficio: `cupom:${use.id}` }), { code: 'BENEFICIO_JA_LANCADO' });
  const outro = cupomAprovado('OUTRO10', '10,00');
  assert.throws(() => mb.applyEntryBenefit(1, financeiro, e.id, { ref: `cupom:${outro.id}` }), { code: 'COBRANCA_JA_TEM_BENEFICIO' });
  // mexer no valor com benefício lançado: recusado
  assert.throws(() => fin.updateEntry(1, financeiro, e.id, { amount: '280,00' }), { code: 'COBRANCA_COM_BENEFICIO' });
  assert.equal(amountOf(e.id), 25000);
  // cancelou a cobrança: benefício volta e o valor original volta
  fin.updateEntry(1, financeiro, e.id, { status: 'cancelado' });
  assert.equal(amountOf(e.id), 30000);
  const l = mb.benefitLaunches(1, admin, {}).find((x) => x.fin_entry_id === e.id);
  assert.equal(l.status, 'liberado'); assert.match(l.status_label, /cobrança/);
  const r2 = mb.applyEntryBenefit(1, financeiro, e2.id, { ref: `cupom:${use.id}` });
  assert.equal(r2.entry.amount_cents, 35000, 'liberado: pode ser usado em outra cobrança');
});

test('nunca acima do aprovado e não zera a cobrança; cobrança de fatura, de fornecedor, com Pix ou paga é recusada', () => {
  const use = cupomAprovado('GRANDE', '200,00');
  const pequena = cobranca('150,00');
  assert.throws(() => mb.applyEntryBenefit(1, financeiro, pequena.id, { ref: `cupom:${use.id}` }), { code: 'BENEFICIO_MAIOR_QUE_A_COBRANCA' });
  const forn = fin.createEntry(1, financeiro, { audience: 'fornecedor', doc: '11444777000161', description: 'Peças', amount: '500,00' });
  assert.match(mb.entryBenefits(1, financeiro, forn.id).bloqueio, /cliente/);
  assert.throws(() => mb.applyEntryBenefit(1, financeiro, forn.id, { ref: `cupom:${use.id}` }), { code: 'COBRANCA_NAO_ACEITA_BENEFICIO' });
  const comPix = cobranca('500,00', { pix_code: '00020126580014br.gov.bcb.pix-teste' });
  assert.match(mb.entryBenefits(1, financeiro, comPix.id).bloqueio, /Pix/);
  assert.throws(() => mb.applyEntryBenefit(1, financeiro, comPix.id, { ref: `cupom:${use.id}` }), { code: 'COBRANCA_NAO_ACEITA_BENEFICIO' });
  const daFatura = cobranca('500,00', { source: 'faturamento', source_ref: 'fat-teste-1' });
  assert.match(mb.entryBenefits(1, financeiro, daFatura.id).bloqueio, /fatura/);
  const paga = cobranca('500,00');
  fin.updateEntry(1, financeiro, paga.id, { status: 'pago' });
  assert.throws(() => mb.applyEntryBenefit(1, financeiro, paga.id, { ref: `cupom:${use.id}` }), { code: 'COBRANCA_NAO_ACEITA_BENEFICIO' });
  // outro CPF não usa o benefício da Ana
  const doBeto = cobranca('500,00', { doc: CPF2 });
  assert.throws(() => mb.applyEntryBenefit(1, financeiro, doBeto.id, { ref: `cupom:${use.id}` }), { code: 'BENEFICIO_INDISPONIVEL' });
  // e o aprovado cabe numa cobrança maior, no valor exato aprovado
  const ok = cobranca('900,00');
  assert.equal(mb.applyEntryBenefit(1, financeiro, ok.id, { ref: `cupom:${use.id}` }).entry.amount_cents, 70000);
});

test('indicação (R$ e %): vira "concedido"; desfazer volta a "aprovado" e restaura o valor; paga não desfaz', () => {
  mg.saveProgram(1, gestor, { active: 1, benefit_kind: 'pct', benefit_value: '10', conditions: 'próxima locação' });
  const ref = mg.createReferral(1, gestor, { referrer_customer_id: ana, referred_customer_id: beto });
  db.prepare("UPDATE mkt_referrals SET status = 'convertido', benefit_kind = 'pct', benefit_pct = 10, benefit_cents = NULL WHERE id = ?").run(ref.id);
  mg.approveBenefit(1, aprovador, ref.id, {});
  const e = cobranca('800,00');
  const r = mb.applyEntryBenefit(1, financeiro, e.id, { ref: `indicacao:${ref.id}` });
  assert.equal(r.entry.amount_cents, 72000, '10% sobre a cobrança');
  assert.equal(db.prepare('SELECT status FROM mkt_referrals WHERE id = ?').pluck().get(ref.id), 'beneficio_concedido');
  const u = mb.undoEntryBenefit(1, financeiro, e.id, {});
  assert.equal(u.entry.amount_cents, 80000); assert.equal(u.lancado, null);
  assert.equal(db.prepare('SELECT status FROM mkt_referrals WHERE id = ?').pluck().get(ref.id), 'beneficio_aprovado');
  assert.throws(() => mb.undoEntryBenefit(1, financeiro, e.id, {}), { code: 'SEM_BENEFICIO' });
  mb.applyEntryBenefit(1, financeiro, e.id, { ref: `indicacao:${ref.id}` });
  fin.updateEntry(1, financeiro, e.id, { status: 'pago' });
  assert.throws(() => mb.undoEntryBenefit(1, financeiro, e.id, {}), { code: 'COBRANCA_FECHADA' });
  deny(() => mb.undoEntryBenefit(1, lion, e.id, {}));
});

test('acordo de dívida: a cobrança renegociada mantém o benefício usado (não libera para usar de novo)', () => {
  const use = cupomAprovado('ACORDO30', '30,00');
  const e = cobranca('600,00', { due_date: '2026-01-10' });
  mb.applyEntryBenefit(1, financeiro, e.id, { ref: `cupom:${use.id}` });
  // 189: a 1ª parcela vence daqui a 20 dias (data relativa). Era '2027-01-10' fixo: a partir de 11/01/2027 o acordo era
  // recusado ("A 1ª parcela não pode vencer no passado") e o teste passava a falhar para sempre.
  const primeira = new Date(Date.now() - 4 * 3600 * 1000 + 20 * 86400000).toISOString().slice(0, 10); // Cuiabá
  const a = cob.proposeAgreement(1, financeiro, { entry_ids: [e.id], parcelas: 2, first_due: primeira });
  assert.equal(a.original_cents, 57000, 'acordo sobre o valor já descontado');
  cob.approveAgreement(1, admin, a.id);
  assert.equal(fin.getEntry(1, e.id).status, 'cancelado');
  assert.equal(amountOf(e.id), 57000, 'valor não volta');
  assert.equal(db.prepare("SELECT status FROM mkt_benefit_launches WHERE fin_entry_id = ? ORDER BY id DESC").pluck().get(e.id), 'lancado');
  assert.ok(!mb.entryBenefits(1, financeiro, cobranca('700,00').id).list.some((b) => b.ref === `cupom:${use.id}`), 'não aparece como disponível');
});

test('rotas: 403 sem permissão, escopo de unidade 404, outra empresa 404', async () => {
  const use = cupomAprovado('ROTA20', '20,00');
  const naB = cobranca('500,00', { unit_id: unitB }, admin);
  const naA = cobranca('500,00', { unit_id: unitA }, admin);
  assert.equal((await call(soVer.user.id, 'GET', `/api/marketing/beneficios/cobranca/${naA.id}`)).status, 403);
  assert.equal((await call(gestor.user.id, 'POST', `/api/marketing/beneficios/cobranca/${naA.id}`, { ref: `cupom:${use.id}` })).status, 403);
  assert.equal((await call(restrito.user.id, 'GET', `/api/marketing/beneficios/cobranca/${naB.id}`)).status, 404, 'fora das unidades do restrito');
  assert.equal((await call(restrito.user.id, 'GET', `/api/marketing/beneficios/cobranca/${naA.id}`)).status, 200);
  assert.equal((await call(outra.user.id, 'GET', `/api/marketing/beneficios/cobranca/${naA.id}`)).status, 404, 'outra empresa');
  const outraE = fin.createEntry(2, outra, { audience: 'cliente', doc: CPF, description: 'Cobrança da outra', amount: '500,00' });
  assert.equal((await call(outra.user.id, 'POST', `/api/marketing/beneficios/cobranca/${outraE.id}`, { ref: `cupom:${use.id}` })).status, 400, 'benefício da empresa 1 não existe na 2');
  const ok = await call(financeiro.user.id, 'POST', `/api/marketing/beneficios/cobranca/${naA.id}`, { ref: `cupom:${use.id}` });
  assert.equal(ok.status, 200); assert.equal((await ok.json()).entry.amount_cents, 48000);
  const un = await call(financeiro.user.id, 'POST', `/api/marketing/beneficios/cobranca/${naA.id}/desfazer`, {});
  assert.equal(un.status, 200); assert.equal((await un.json()).entry.amount_cents, 50000);
});
