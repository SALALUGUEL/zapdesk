// Financeiro (114): baixa parcial com saldo em aberto e lançamentos recorrentes (contas fixas e mensalidades).
// Confere: parcial deixa a original paga com o recebido e cria o saldo (mesmo cliente/unidade, vencimento escolhido),
// com conta = movimentação no caixa; recusa fatura/acordo/valor cheio; recorrente gera o mês sem duplicar
// (botão e automático pela antecedência), respeita início/fim e dia 31; desativar para; permissões (403), escopo
// de unidade (404), isolamento entre empresas e o Lion bloqueado. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fixarRelogio } from './apoio-relogio.js';

// 189: RELÓGIO FIXO (test/apoio-relogio.js). A recorrente do teste começa em 01/2027 e vai a 03/2027 (datas absolutas, para
// provar "dia 31 em fevereiro = último dia"); o "próximo mês a gerar" depende do mês de hoje e mudava a partir de 02/2027.
fixarRelogio('2026-12-22T10:00:00-04:00');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-fpm-rotinas-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, fin, rot, cx, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const fineditor = U(2, 'agent', 1, '["financeiro.ver","financeiro.editar"]');
const leitor = U(3, 'agent', 1, '["financeiro.ver"]');
const semNada = U(4);
const outra = U(5, 'admin', 2);
const restrito = U(6, 'agent', 1, '["financeiro.ver","financeiro.editar"]');
const lion = { type: 'lion' };
const t0 = Math.floor(Date.now() / 1000);
const CPF = '52998224725';
const CNPJ = '11444777000161';
const deny = (fn) => assert.throws(fn, (e) => e.status === 403 || e.code === 'SEM_PERMISSAO');
let unitA; let unitB;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  fin = await import('../src/financeiro.js');
  rot = await import('../src/fin-rotinas.js');
  cx = await import('../src/caixa.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [admin, fineditor, leitor, semNada, outra, restrito]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `u${a.user.id}`, a.user.role, a.user.company_id);
    db.prepare('UPDATE users SET role = ?, company_id = ?, permissions = ? WHERE id = ?').run(a.user.role, a.user.company_id, a.user.permissions, a.user.id);
  }
  unitA = Number(db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Unidade A', 1, ?, ?)").run(t0, t0).lastInsertRowid);
  unitB = Number(db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Unidade B', 1, ?, ?)").run(t0, t0).lastInsertRowid);
  db.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (?, 1, 1, ?)').run(restrito.user.id, t0);
  db.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (?, ?)').run(restrito.user.id, unitA);
  const express = (await import('express')).default;
  const { financeiroRouter } = await import('../src/financeiro-routes.js');
  const app = express();
  app.use(express.json());
  const users = Object.fromEntries([admin, fineditor, leitor, semNada, outra, restrito].map((a) => [a.user.id, a.user]));
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/financeiro', financeiroRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (u, method, url, body) => fetch(`${base}${url}`, { method, headers: { 'x-user': String(u), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
const cobranca = (amount, extra = {}, actor = fineditor, cid = 1) => fin.createEntry(cid, actor, { audience: 'cliente', doc: CPF, name: 'Cliente Parcial', description: 'Locação de dezembro', ref: 'C-10', plate: 'ABC1D23', amount, due_date: '2026-12-20', ...extra });

// ============================================================ baixa parcial
test('baixa parcial: original paga com o recebido; saldo vira cobrança nova em aberto (mesmos dados, vencimento escolhido)', () => {
  const e = cobranca('1.000,00', { unit_id: unitA }, admin);
  const r = rot.partialPay(1, fineditor, e.id, { paid: '400,00', paid_at: '18/12/2026', saldo_due: '2027-01-10', method: 'pix' });
  assert.equal(r.entry.status, 'pago'); assert.equal(r.entry.amount_cents, 40000); assert.equal(r.entry.paid_cents, 40000);
  assert.equal(r.entry.paid_at, '2026-12-18'); assert.equal(r.entry.method, 'pix');
  assert.match(r.entry.notes, /parcial: R\$\s?400,00 de R\$\s?1\.000,00/);
  assert.equal(r.saldo.status, 'aberto'); assert.equal(r.saldo.amount_cents, 60000); assert.equal(r.saldo.due_date, '2027-01-10');
  assert.equal(r.saldo.doc, CPF); assert.equal(r.saldo.name, 'Cliente Parcial'); assert.equal(r.saldo.plate, 'ABC1D23'); assert.equal(r.saldo.ref, 'C-10');
  assert.equal(r.saldo.unit_id, unitA); assert.equal(r.saldo.source, 'saldo'); assert.equal(r.saldo.source_ref, `${e.id}:1`);
  assert.match(r.saldo.description, /^Saldo de: Locação de dezembro/);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'financeiro.baixa_parcial' AND entity_id = ?").get(String(e.id)));
  // o saldo também pode ser recebido em parte (gera o saldo do saldo)
  const r2 = rot.partialPay(1, fineditor, r.saldo.id, { paid: '100,00' });
  assert.equal(r2.saldo.amount_cents, 50000); assert.equal(r2.saldo.due_date, '2027-01-10', 'sem vencimento novo: o mesmo');
  // total a receber continua certo: 1.000 = 400 + 100 pagos + 500 em aberto
  const paid = db.prepare("SELECT SUM(paid_cents) FROM fin_entries WHERE id IN (?, ?)").pluck().get(e.id, r.saldo.id);
  assert.equal(paid + r2.saldo.amount_cents, 100000);
});

test('baixa parcial com conta: gera a movimentação no caixa com o valor recebido', () => {
  const conta = cx.createAccount(1, fineditor, { name: 'Banco Parcial', type: 'conta_corrente', opening_balance: '0', opening_date: '2026-01-01' });
  const e = cobranca('500,00');
  const r = rot.partialPay(1, fineditor, e.id, { paid: '200,00', account_id: conta.id, paid_at: '2026-12-18' });
  const mv = db.prepare('SELECT * FROM fin_movements WHERE fin_entry_id = ?').all(e.id);
  assert.equal(mv.length, 1); assert.equal(mv[0].amount_cents, 20000); assert.equal(mv[0].account_id, conta.id);
  assert.equal(r.saldo.amount_cents, 30000);
  // fornecedor: pagamento parcial sai negativo
  const f = fin.createEntry(1, fineditor, { audience: 'fornecedor', doc: CNPJ, description: 'Peças', amount: '300,00' });
  rot.partialPay(1, fineditor, f.id, { paid: '100,00', account_id: conta.id });
  assert.equal(db.prepare('SELECT amount_cents FROM fin_movements WHERE fin_entry_id = ?').pluck().get(f.id), -10000);
});

test('baixa parcial: recusa valor cheio, fatura, acordo, já paga; sem permissão 403; Lion nunca; nada muda nas recusas', () => {
  const e = cobranca('300,00');
  assert.throws(() => rot.partialPay(1, fineditor, e.id, { paid: '300,00' }), { code: 'NAO_E_PARCIAL' });
  assert.throws(() => rot.partialPay(1, fineditor, e.id, { paid: '0' }), { code: 'VALOR_INVALIDO' });
  assert.throws(() => rot.partialPay(1, fineditor, e.id, { paid: '10,00', paid_at: '31/02/2026' }), { code: 'DATA_INVALIDA' });
  deny(() => rot.partialPay(1, leitor, e.id, { paid: '100,00' }));
  deny(() => rot.partialPay(1, semNada, e.id, { paid: '100,00' }));
  assert.throws(() => rot.partialPay(1, lion, e.id, { paid: '100,00' }), (x) => x.status === 403 || /Lion/.test(x.message));
  const fat = cobranca('300,00', { source: 'faturamento', source_ref: 'fat-1' });
  assert.throws(() => rot.partialPay(1, fineditor, fat.id, { paid: '100,00' }), { code: 'E_DE_FATURA' });
  const acc = cobranca('300,00', { source: 'acordo', source_ref: '99:1' });
  assert.throws(() => rot.partialPay(1, fineditor, acc.id, { paid: '100,00' }), { code: 'E_DE_ACORDO' });
  fin.updateEntry(1, fineditor, e.id, { status: 'pago' });
  assert.throws(() => rot.partialPay(1, fineditor, e.id, { paid: '100,00' }), { code: 'SITUACAO' });
  assert.equal(db.prepare("SELECT COUNT(*) FROM fin_entries WHERE source = 'saldo' AND source_ref LIKE ?").pluck().get(`${e.id}:%`), 0);
});

test('baixa parcial pela rota: escopo de unidade 404, outra empresa 404, 403 sem editar', async () => {
  const naB = cobranca('500,00', { unit_id: unitB }, admin);
  const naA = cobranca('500,00', { unit_id: unitA }, admin);
  assert.equal((await call(restrito.user.id, 'POST', `/api/financeiro/lancamentos/${naB.id}/parcial`, { paid: '100,00' })).status, 404);
  assert.equal((await call(outra.user.id, 'POST', `/api/financeiro/lancamentos/${naA.id}/parcial`, { paid: '100,00' })).status, 404);
  assert.equal((await call(leitor.user.id, 'POST', `/api/financeiro/lancamentos/${naA.id}/parcial`, { paid: '100,00' })).status, 403);
  const ok = await call(restrito.user.id, 'POST', `/api/financeiro/lancamentos/${naA.id}/parcial`, { paid: '100,00' });
  assert.equal(ok.status, 200);
  const j = await ok.json();
  assert.equal(j.saldo.amount_cents, 40000); assert.equal(j.saldo.unit_id, unitA);
});

// ============================================================ recorrentes
test('recorrente: cadastro validado, "Gerar o mês" cria uma vez só (dia 31 em fevereiro = último dia), respeita início e fim', () => {
  assert.throws(() => rot.createRecurring(1, fineditor, { audience: 'fornecedor', doc: CNPJ, description: 'Aluguel', amount: '5.000,00', due_day: 32, start_month: '2027-01' }), { code: 'DIA_INVALIDO' });
  assert.throws(() => rot.createRecurring(1, fineditor, { audience: 'fornecedor', doc: CNPJ, description: 'Aluguel', amount: '5.000,00', due_day: 5, start_month: '2027-03', end_month: '2027-01' }), { code: 'MES_INVALIDO' });
  assert.throws(() => rot.createRecurring(1, fineditor, { audience: 'fornecedor', doc: CNPJ, description: '', amount: '5.000,00', due_day: 5, start_month: '2027-01' }), { code: 'SEM_DESCRICAO' });
  const r = rot.createRecurring(1, fineditor, { audience: 'fornecedor', doc: CNPJ, name: 'Imobiliária Pátio', description: 'Aluguel do pátio', amount: '5.000,00', due_day: 31, start_month: '2027-01', end_month: '2027-03' });
  assert.equal(r.amount_cents, 500000); assert.equal(r.auto, 0); assert.equal(r.next.month, '2027-01');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'financeiro.recorrente_criado'").get());
  let g = rot.generateRecurring(1, fineditor, { month: '2027-02', id: r.id });
  assert.equal(g.created, 1);
  const e = g.list[0];
  assert.equal(e.due_date, '2027-02-28'); assert.equal(e.amount_cents, 500000); assert.equal(e.status, 'aberto'); assert.equal(e.audience, 'fornecedor');
  assert.equal(e.source, 'recorrente'); assert.equal(e.source_ref, `${r.id}:2027-02`); assert.match(e.description, /Aluguel do pátio — 02\/2027/);
  assert.equal(rot.generateRecurring(1, fineditor, { month: '2027-02', id: r.id }).created, 0, 'não duplica');
  assert.equal(rot.generateRecurring(1, fineditor, { month: '2026-12', id: r.id }).created, 0, 'antes do início');
  assert.equal(rot.generateRecurring(1, fineditor, { month: '2027-04', id: r.id }).created, 0, 'depois do fim');
  g = rot.generateRecurring(1, fineditor, { month: '2027-03' });
  assert.equal(g.list.filter((x) => x.source_ref === `${r.id}:2027-03`).length, 1, 'gerar todos inclui este');
  // desativar: para as próximas, as criadas continuam
  rot.updateRecurring(1, fineditor, r.id, { active: 0 });
  assert.equal(rot.generateRecurring(1, fineditor, { month: '2027-01', id: r.id }).created, 0);
  assert.equal(db.prepare("SELECT COUNT(*) FROM fin_entries WHERE source = 'recorrente' AND source_ref LIKE ?").pluck().get(`${r.id}:%`), 2);
  assert.equal(rot.listRecurring(1, leitor).list.some((x) => x.id === r.id), false, 'desativado some da lista padrão');
  assert.equal(rot.listRecurring(1, leitor, { all: '1' }).list.some((x) => x.id === r.id), true);
});

test('recorrente automático: só os marcados "gerar sozinho", dentro da antecedência, uma vez só, sem pagar', () => {
  const auto = rot.createRecurring(1, fineditor, { audience: 'cliente', doc: CPF, description: 'Locação mensal — 3 carros', amount: '9.000,00', due_day: 10, start_month: '2027-01', auto: 1, lead_days: 5 });
  const manual = rot.createRecurring(1, fineditor, { audience: 'cliente', doc: CPF, description: 'Mensalidade manual', amount: '100,00', due_day: 10, start_month: '2027-01' });
  assert.equal(rot.runRecurring('2027-01-01'), 0, 'faltam 9 dias: ainda não');
  assert.equal(rot.runRecurring('2027-01-05'), 1, 'faltam 5 dias: gera');
  assert.equal(rot.runRecurring('2027-01-06'), 0, 'não duplica');
  const e = db.prepare("SELECT * FROM fin_entries WHERE source = 'recorrente' AND source_ref = ?").get(`${auto.id}:2027-01`);
  assert.equal(e.status, 'aberto'); assert.equal(e.due_date, '2027-01-10'); assert.equal(e.amount_cents, 900000); assert.equal(e.audience, 'cliente');
  assert.equal(db.prepare("SELECT COUNT(*) FROM fin_entries WHERE source = 'recorrente' AND source_ref LIKE ?").pluck().get(`${manual.id}:%`), 0, 'o manual não gera sozinho');
  assert.equal(rot.runRecurring('2027-02-07'), 1, 'mês seguinte dentro da antecedência');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'financeiro.recorrente_gerado_auto'").get());
});

test('recorrente: permissões, Lion, escopo de unidade e isolamento entre empresas', async () => {
  deny(() => rot.createRecurring(1, leitor, { audience: 'cliente', doc: CPF, description: 'X', amount: '10', due_day: 1, start_month: '2027-01' }));
  deny(() => rot.listRecurring(1, semNada));
  assert.throws(() => rot.createRecurring(1, lion, { audience: 'cliente', doc: CPF, description: 'X', amount: '10', due_day: 1, start_month: '2027-01' }), (x) => x.status === 403 || /Lion/.test(x.message));
  const naB = rot.createRecurring(1, admin, { audience: 'cliente', doc: CPF, description: 'Na unidade B', amount: '10', due_day: 1, start_month: '2027-01', unit_id: unitB });
  assert.equal(rot.listRecurring(1, restrito).list.some((x) => x.id === naB.id), false, 'restrito não vê a da outra unidade');
  assert.throws(() => rot.updateRecurring(1, restrito, naB.id, { amount: '20' }), { status: 404 });
  assert.throws(() => rot.generateRecurring(1, restrito, { id: naB.id, month: '2027-01' }), { status: 404 });
  const meu = rot.createRecurring(1, restrito, { audience: 'cliente', doc: CPF, description: 'Da minha unidade', amount: '10', due_day: 1, start_month: '2027-01' });
  assert.equal(meu.unit_id, unitA, 'restrito com uma unidade: usa a dele');
  assert.throws(() => rot.updateRecurring(2, outra, naB.id, { amount: '20' }), { status: 404 });
  assert.equal(rot.listRecurring(2, outra).list.length, 0);
  assert.equal((await call(leitor.user.id, 'POST', '/api/financeiro/recorrentes', { audience: 'cliente', doc: CPF, description: 'X', amount: '10', due_day: 1, start_month: '2027-01' })).status, 403);
  assert.equal((await call(leitor.user.id, 'GET', '/api/financeiro/recorrentes')).status, 200);
  assert.equal((await call(outra.user.id, 'PUT', `/api/financeiro/recorrentes/${naB.id}`, { amount: '20' })).status, 404);
  const g = await call(fineditor.user.id, 'POST', '/api/financeiro/recorrentes/gerar', { month: '2027-05' });
  assert.equal(g.status, 200);
});
