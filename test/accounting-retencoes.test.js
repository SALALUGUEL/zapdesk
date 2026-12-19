// SAL ACCOUNTING rodada 2 (migração 110): rascunho contábil das retenções das notas de serviços tomados
// (src/fiscal-retencoes.js → src/contabil-retencoes.js → createEntry de src/contabilidade.js). Só rascunho, gerado por
// uma pessoa; sem contar em dobro (modo pelo valor com que o pagamento foi lançado no Financeiro: bruto → reclassifica
// fornecedor; líquido → complementa a despesa; sem pagamento ligado, a pessoa escolhe); idempotente; nota cancelada
// vira divergência; mês fechado = pendência; permissões só humanas (Lion bloqueado) e isolamento entre empresas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-accret110-'));
let db, ret, acc, cr, emp, server, base, ENT, IRRF, CSRF, N1, N2, N3;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const contador = U(2, 'agent', 1, '["contabil.ver","contabil.lancar","fiscal.ver"]');
const soContabil = U(3, 'agent', 1, '["contabil.ver","contabil.lancar"]');
const leitor = U(4, 'agent', 1, '["contabil.ver","fiscal.ver"]');
const atendente = U(5);
const outra = U(6, 'admin', 2);
const lion = { type: 'lion' };
const cnpj = (b12) => {
  const dv = (s, w) => { const r = s.split('').reduce((a, d, i) => a + Number(d) * w[i], 0) % 11; return r < 2 ? 0 : 11 - r; };
  const d1 = dv(b12, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return b12 + d1 + dv(b12 + d1, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
};
const PREST = cnpj('998887770001');
const accId = (code) => db.prepare('SELECT id FROM acc_accounts WHERE company_id = 1 AND code = ?').pluck().get(code);
const fin = (amount) => Number(db.prepare("INSERT INTO fin_entries (company_id, audience, doc, name, description, amount_cents, status, source, created_at, updated_at) VALUES (1, 'fornecedor', ?, 'Oficina', 'Serviço', ?, 'aberto', 'manual', ?, ?)")
  .run(PREST, amount, Math.floor(Date.parse('2026-05-12T15:00:00Z') / 1000), 0).lastInsertRowid);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  ret = await import('../src/fiscal-retencoes.js');
  acc = await import('../src/contabilidade.js');
  cr = await import('../src/contabil-retencoes.js');
  emp = await import('../src/empresas.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid, perms, role] of [[1, 1, '[]', 'admin'], [2, 1, contador.user.permissions], [3, 1, soContabil.user.permissions], [4, 1, leitor.user.permissions], [5, 1, '[]'], [6, 2, '[]', 'admin']]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(id, `U${id}`, `u${id}`, role || 'agent', cid, perms);
  }
  ENT = emp.createEntity(1, admin, { razao: 'SAL Locadora Ltda', cnpj: cnpj('112223330001') }).id;
  emp.createEntity(2, outra, { razao: 'Outra Ltda', cnpj: cnpj('556667770001') });
  acc.seedSuggested(1, admin);
  // regras de retenção de TESTE (valores fictícios só para o teste; nada disso vai para produção)
  IRRF = ret.saveRule(1, admin, { tributo: 'irrf', name: 'IRRF teste', rate_pct: '1,5', competence_basis: 'emissao', due_day: '20', month_offset: '1' });
  CSRF = ret.saveRule(1, admin, { tributo: 'csrf', name: 'CSRF teste', rate_pct: '4,65', competence_basis: 'emissao', due_day: '20', month_offset: '1' });
  const nota = { entity_id: ENT, supplier_doc: PREST, supplier_name: 'Oficina Boa', issue_date: '2026-05-10', gross: '2.000,00', rule_ids: [IRRF.id, CSRF.id] };
  // N1: pagamento lançado pelo BRUTO; N2: pelo LÍQUIDO; N3: sem pagamento ligado
  N1 = ret.registerNote(1, admin, { ...nota, number: '1', fin_entry_id: fin(200000) });
  N2 = ret.registerNote(1, admin, { ...nota, number: '2', fin_entry_id: fin(200000 - 3000 - 9300) });
  N3 = ret.registerNote(1, admin, { ...nota, number: '3' });
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: contador.user, 3: soContabil.user, 4: leitor.user, 5: atendente.user, 6: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/contabil/retencoes', cr.contabilRetencoesRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/contabil/retencoes`;
});
after(() => server?.close());
const call = async (user, url, opts = {}) => {
  const r = await fetch(base + url, { ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });
  return { status: r.status, body: await r.json() };
};

test('modo automático e partidas (puro)', () => {
  assert.equal(cr.autoMode({ gross_cents: 1000, net_cents: 900 }, { amount_cents: 1000, status: 'aberto' }), 'reclassifica');
  assert.equal(cr.autoMode({ gross_cents: 1000, net_cents: 900 }, { amount_cents: 900, status: 'pago' }), 'complementa');
  assert.equal(cr.autoMode({ gross_cents: 1000, net_cents: 900 }, { amount_cents: 950, status: 'aberto' }), null);
  assert.equal(cr.autoMode({ gross_cents: 1000, net_cents: 900 }, null), null);
  assert.equal(cr.autoMode({ gross_cents: 1000, net_cents: 900 }, { amount_cents: 1000, status: 'cancelado' }), null);
  const l = cr.whLines([{ tributo: 'irrf', amount_cents: 30 }, { tributo: 'csrf', amount_cents: 93 }], 'reclassifica', { fornecedores: { id: 9 }, 'ret:irrf': { id: 7 }, 'ret:csrf': { id: 8 } });
  assert.equal(l.total, 123);
  assert.deepEqual(l.lines.map((x) => [x.account_id, x.debit_cents, x.credit_cents]), [[9, 123, 0], [7, 0, 30], [8, 0, 93]]);
});

test('permissões: só pessoas com Contabilidade e Fiscal; Lion bloqueado', async () => {
  for (const a of [lion, atendente, soContabil]) assert.throws(() => cr.whPreview(1, a, { period: '2026-05' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => cr.whGenerate(1, leitor, { period: '2026-05' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => cr.setWhAccount(1, leitor, { key: 'ret:irrf', account_id: accId('2.1.3.01') }), { code: 'SEM_PERMISSAO' });
  assert.equal((await call(5, '/previa?period=2026-05')).status, 403);
  assert.equal((await call(4, '/gerar', { method: 'POST', body: { period: '2026-05' } })).status, 403);
});

test('contas: só passivo para o retido, despesa/custo para serviços; sem conta = pendência', () => {
  assert.throws(() => cr.setWhAccount(1, contador, { key: 'ret:irrf', account_id: accId('5.1.05') }), { code: 'TIPO_CONTA' });
  assert.throws(() => cr.setWhAccount(1, contador, { key: 'despesa_servicos', account_id: accId('2.1.3.01') }), { code: 'TIPO_CONTA' });
  assert.throws(() => cr.setWhAccount(1, contador, { key: 'xpto', account_id: accId('2.1.3.01') }), { code: 'REGRA_INVALIDA' });
  const pv = cr.whPreview(1, leitor, { period: '2026-05' });
  assert.equal(pv.proposals.length, 0);
  assert.equal(pv.pending.length, 3);
  assert.match(pv.pending.find((p) => p.note_id === N1.id).reason, /Sem conta/);
  assert.match(pv.pending.find((p) => p.note_id === N3.id).reason, /escolha o modo/);
  cr.setWhAccount(1, contador, { key: 'ret:irrf', account_id: accId('2.1.3.01') });
  cr.setWhAccount(1, contador, { key: 'ret:csrf', account_id: accId('2.1.3.01') });
  cr.setWhAccount(1, contador, { key: 'despesa_servicos', account_id: accId('5.1.05') });
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'contabil.retencao_conta'").get());
});

test('gera rascunhos sem contar em dobro; idempotente; nota sem pagamento só com o modo escolhido', () => {
  const pv = cr.whPreview(1, leitor, { period: '2026-05' });
  assert.deepEqual(pv.proposals.map((p) => [p.note_id, p.mode]), [[N1.id, 'reclassifica'], [N2.id, 'complementa']]);
  assert.equal(pv.pending.length, 1);
  const g = cr.whGenerate(1, contador, { period: '2026-05' });
  assert.equal(g.created, 2);
  for (const id of g.ids) assert.equal(db.prepare('SELECT status FROM acc_entries WHERE id = ?').pluck().get(id), 'rascunho', 'sempre rascunho');
  assert.equal(cr.whGenerate(1, contador, { period: '2026-05' }).created, 0, 'não duplica');
  assert.throws(() => cr.whGenerate(1, contador, { period: '2026-05', modes: { [N3.id]: 'xpto' } }), { code: 'MODO_INVALIDO' });
  const g3 = cr.whGenerate(1, contador, { period: '2026-05', modes: { [N3.id]: 'complementa' } });
  assert.equal(g3.created, 1);
  // gera também os rascunhos do Financeiro (D despesa / C fornecedores pelo valor lançado) e confere o total
  acc.setMapping(1, contador, { key: 'fin:fornecedor:manual', account_id: accId('5.1.05') });
  acc.generate(1, contador, { from: '2026-05-01', to: '2026-05-31' });
  const sum = (code, col) => db.prepare(`SELECT COALESCE(SUM(l.${col}), 0) FROM acc_lines l JOIN acc_entries e ON e.id = l.entry_id WHERE e.company_id = 1 AND e.status = 'rascunho' AND l.removed_at IS NULL AND l.account_id = ?`).pluck().get(accId(code));
  const desp = sum('5.1.05', 'debit_cents');
  // N1: Financeiro 2.000 (bruto); N2: Financeiro 1.877 + retido 123 (complementa); N3: só o retido 123 (o pagamento não está no Financeiro)
  assert.equal(desp, 200000 + (187700 + 12300) + 12300, 'a despesa de cada nota é o bruto, uma vez só');
  assert.equal(sum('2.1.1.01', 'credit_cents') - sum('2.1.1.01', 'debit_cents'), 200000 - 12300 + 187700, 'fornecedor fica com o líquido');
  assert.equal(sum('2.1.3.01', 'credit_cents'), 12300 * 3, 'retido a recolher das três notas');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'contabil.retencoes_rascunhos'").get());
});

test('rascunho descartado libera gerar de novo; nota cancelada vira divergência; mês fechado = pendência', () => {
  const p1 = cr.whPreview(1, leitor, { period: '2026-05' }).generated.find((x) => x.note_id === N1.id);
  acc.discardDraft(1, contador, p1.entry_id, { reason: 'refazer' });
  assert.equal(cr.whPreview(1, leitor, { period: '2026-05' }).proposals.length, 1);
  cr.whGenerate(1, contador, { period: '2026-05', note_ids: [N1.id] });
  ret.cancelNote(1, admin, N2.id, { reason: 'nota cancelada pelo prestador' });
  const pv = cr.whPreview(1, leitor, { period: '2026-05' });
  assert.equal(pv.divergences.length, 1);
  assert.equal(pv.divergences[0].note_id, N2.id);
  assert.equal(pv.divergences[0].action, 'Descarte o rascunho');
  // nova nota em junho com o mês fechado
  ret.registerNote(1, admin, { entity_id: ENT, supplier_doc: PREST, supplier_name: 'Oficina Boa', issue_date: '2026-06-03', gross: '1.000,00', number: '9', rule_ids: [IRRF.id] });
  db.prepare("INSERT INTO acc_periods (company_id, entity_id, period, status, closed_at, closed_by) VALUES (1, ?, '2026-06', 'fechado', 1, 1)").run(ENT);
  const jun = cr.whPreview(1, leitor, { period: '2026-06' });
  assert.equal(jun.pending.length, 1);
  assert.match(jun.pending[0].reason, /escolha o modo|Mês fechado/);
  const jun2 = cr.whGenerate(1, contador, { period: '2026-06', modes: { [jun.pending[0].note_id]: 'reclassifica' } });
  assert.equal(jun2.created, 0);
  assert.match(jun2.pending[0].reason, /Mês fechado/);
});

test('isolamento entre empresas e rotas HTTP', async () => {
  assert.equal((await call(6, '/previa?period=2026-05')).body.proposals.length, 0);
  assert.equal((await call(6, '/previa?period=2026-05')).body.generated.length, 0);
  assert.equal((await call(6, '/gerar', { method: 'POST', body: { period: '2026-05' } })).body.created, 0);
  const r = await call(4, '/previa?period=2026-05');
  assert.equal(r.status, 200);
  assert.ok(r.body.generated.length >= 2);
  assert.equal((await call(4, '/previa?period=xx')).status, 400);
  const contas = await call(4, '/contas');
  assert.equal(contas.body.list.find((x) => x.key === 'ret:irrf').account_id, accId('2.1.3.01'));
  assert.equal((await call(6, '/contas')).body.list.find((x) => x.key === 'ret:irrf').account_id, null);
});
