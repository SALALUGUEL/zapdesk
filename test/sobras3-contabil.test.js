// Sobras rodada 3 (frente 115) — Contabilidade: PROVISÕES e ENCERRAMENTO por unidade (acc_entries.unit_id da 108/113),
// sem mudar os totais por CNPJ. Modelo de provisão com unidade opcional (rascunho leva a unidade; reversão herda;
// unidade de outro CNPJ recusada); encerramento opcional "por unidade" (um rascunho por unidade + sem unidade, soma
// igual ao encerramento único; idempotente; não mistura com rascunho único; confere na hora de lançar). Lion e quem
// só vê não geram; isolamento entre empresas.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-sobras3-ctb-'));
let db, ct, emp, salId, filialId, UA, UB, UF;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const leitor = U(2, 'agent', 1, '["contabil.ver"]');
const contador = U(3, 'agent', 1, '["contabil.ver","contabil.lancar"]');
const fechador = U(4, 'agent', 1, '["contabil.ver","contabil.lancar","contabil.fechar"]');
const outra = U(6, 'admin', 2);
const lion = { type: 'lion' };
const acc = (code, cid = 1) => db.prepare('SELECT id FROM acc_accounts WHERE company_id = ? AND code = ?').pluck().get(cid, code);
const L = (code, debit, credit) => ({ account_id: acc(code), debit: debit || '', credit: credit || '' });
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const addMonths = (p, n) => { const [y, m] = p.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
const monthEnd = (p) => { const [y, m] = p.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const CUR = today().slice(0, 7);
const P1 = addMonths(CUR, -3);
const P2 = addMonths(CUR, -2);
const P3 = addMonths(CUR, -1);
const entry = (id) => db.prepare('SELECT * FROM acc_entries WHERE id = ?').get(id);
const linesOf = (id) => db.prepare('SELECT a.code, l.debit_cents AS d, l.credit_cents AS c FROM acc_lines l JOIN acc_accounts a ON a.id = l.account_id WHERE l.entry_id = ? AND l.removed_at IS NULL').all(id);
const count = () => db.prepare('SELECT COUNT(*) FROM acc_entries WHERE company_id = 1').pluck().get();
/** Lançamento manual lançado e marcado com a unidade (como os gerados de fatura/caixa/carro com unidade). */
const lanc = (E, date, lines, unit) => { const r = ct.createEntry(1, contador, { entity_id: E, date, history: 'Teste 115', lines, lancar: 1 }); if (unit) db.prepare('UPDATE acc_entries SET unit_id = ? WHERE id = ?').run(unit, r.id); return r.id; };
const net = (lines) => { const m = {}; for (const l of lines) m[l.code || l.account_id] = (m[l.code || l.account_id] || 0) + l.d - l.c; return m; };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  ct = await import('../src/contabilidade.js');
  emp = await import('../src/empresas.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[1, 1], [2, 1], [3, 1], [4, 1], [6, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  salId = emp.defaultEntity(1).id;
  filialId = emp.createEntity(1, admin, { razao: 'SAL Filial Teste Ltda', fantasia: 'SAL Filial', cnpj: '11222333000181' }).id;
  emp.createEntity(2, outra, { razao: 'Outra Locadora Ltda', cnpj: '11444777000161' });
  ct.seedSuggested(1, contador);
  ct.seedSuggested(2, outra);
  ct.createAccount(1, contador, { code: '2.1.5.03', name: 'Outras provisões', type: 'passivo' });
  UA = emp.createUnit(1, admin, { name: 'Cuiabá 115', code: 'C115', entity_id: salId }).id;
  UB = emp.createUnit(1, admin, { name: 'Várzea 115', code: 'V115', entity_id: salId }).id;
  UF = emp.createUnit(1, admin, { name: 'Filial 115', code: 'F115', entity_id: filialId }).id;
  ct.saveClosingSettings(1, contador, { apuracao_account_id: acc('2.3.2.01') });
});

test('migração 115 só adiciona colunas', () => {
  const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  assert.ok(cols('acc_provision_models').includes('unit_id'));
  assert.ok(cols('acc_closings').includes('unit_id') && cols('acc_closings').includes('por_unidade'));
});

test('provisão por unidade: rascunho com a unidade, mesmo valor; reversão herda; unidade de outro CNPJ e de outra empresa recusadas', () => {
  assert.throws(() => ct.createProvisionModel(1, contador, { name: 'Outras', kind: 'valor_fixo', entity_id: salId, unit_id: UF }), { code: 'UNIDADE_OUTRO_CNPJ' });
  assert.throws(() => ct.createProvisionModel(2, outra, { name: 'Outras', kind: 'valor_fixo', unit_id: UA }), { code: 'UNIDADE_INVALIDA' });
  assert.throws(() => ct.createProvisionModel(1, lion, { name: 'Outras', kind: 'valor_fixo', unit_id: UA }), { code: 'SEM_PERMISSAO' });
  const base = { kind: 'valor_fixo', entity_id: salId, debit_account_id: acc('5.1.02'), credit_account_id: acc('2.1.5.03'), amount: '500,00', reverse_next: '1' };
  const mA = ct.createProvisionModel(1, contador, { ...base, name: 'Provisão Cuiabá', unit_id: UA });
  const mT = ct.createProvisionModel(1, contador, { ...base, name: 'Provisão geral' });
  assert.equal(mA.unit_id, UA);
  assert.equal(mA.unit_name, 'Cuiabá 115');
  assert.equal(mT.unit_id ?? null, null);
  const r = ct.generateProvisions(1, contador, { period: P1, entity_id: salId });
  const eA = entry(r.items.find((i) => i.model_id === mA.id).entry_id);
  const eT = entry(r.items.find((i) => i.model_id === mT.id).entry_id);
  assert.equal(eA.unit_id, UA);
  assert.equal(eT.unit_id, null, 'sem unidade no modelo = como antes');
  assert.equal(eA.total_cents, eT.total_cents, 'a unidade não muda o valor');
  ct.postEntry(1, contador, eA.id); ct.postEntry(1, contador, eT.id);
  const r2 = ct.generateProvisions(1, contador, { period: P2, entity_id: salId });
  const rev = r2.items.find((i) => i.model_id === mA.id && i.type === 'reversao');
  assert.equal(entry(rev.entry_id).unit_id, UA, 'reversão herda a unidade da provisão revertida');
  // tirar a unidade do modelo volta ao comportamento de antes
  assert.equal(ct.updateProvisionModel(1, contador, mA.id, { unit_id: '' }).unit_id, null);
});

test('encerramento por unidade: um rascunho por unidade + sem unidade; soma = encerramento único do CNPJ; idempotente', () => {
  const E = filialId;
  // filial: receita 10.000 (Filial 115), receita 5.000 sem unidade, despesa 3.000 (Filial 115)
  lanc(E, `${P1}-05`, [L('1.1.1.02', '10.000,00'), L('3.1.01', '', '10.000,00')], UF);
  lanc(E, `${P1}-06`, [L('1.1.1.02', '5.000,00'), L('3.1.01', '', '5.000,00')], null);
  lanc(E, `${P1}-07`, [L('5.1.04', '3.000,00'), L('1.1.1.02', '', '3.000,00')], UF);
  const unico = ct.generateClosing(1, contador, { entity_id: E, from: P1, to: P1, dry: '1' });
  assert.equal(unico.por_unidade, undefined, 'sem a opção: resposta de sempre');
  const before = count();
  const dry = ct.generateClosing(1, contador, { entity_id: E, from: P1, to: P1, por_unidade: '1', dry: '1' });
  assert.equal(count(), before, 'prévia não grava');
  assert.equal(dry.por_unidade, true);
  assert.equal(dry.status, 'novo');
  assert.equal(dry.result_cents, unico.result_cents, 'resultado do CNPJ igual');
  assert.deepEqual(dry.groups.map((g) => [g.unit_id, g.result_cents]), [[UF, 700000], [null, 500000]]);
  // soma das partidas por conta = encerramento único
  const sum = {}; for (const g of dry.groups) for (const l of g.lines) sum[l.account_id] = (sum[l.account_id] || 0) + l.debit_cents - l.credit_cents;
  const one = {}; for (const l of unico.lines) one[l.account_id] = (one[l.account_id] || 0) + l.debit_cents - l.credit_cents;
  assert.deepEqual(sum, one);
  assert.throws(() => ct.generateClosing(1, leitor, { entity_id: E, from: P1, por_unidade: '1' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => ct.generateClosing(1, lion, { entity_id: E, from: P1, por_unidade: '1' }), { code: 'SEM_PERMISSAO' });
  const r = ct.generateClosing(1, contador, { entity_id: E, from: P1, to: P1, por_unidade: '1' });
  assert.equal(r.created, true);
  assert.equal(count(), before + 2);
  const [gF, gN] = r.groups;
  assert.equal(entry(gF.entry_id).unit_id, UF);
  assert.equal(entry(gN.entry_id).unit_id, null);
  assert.equal(entry(gF.entry_id).origin, 'encerramento');
  assert.match(entry(gF.entry_id).history, /Filial 115/);
  assert.deepEqual(net(linesOf(gF.entry_id)), { '3.1.01': 1000000, '5.1.04': -300000, '2.3.2.01': -700000 });
  // de novo: nada muda; modo único recusa enquanto houver rascunho por unidade
  const again = ct.generateClosing(1, contador, { entity_id: E, from: P1, to: P1, por_unidade: '1' });
  assert.equal(again.status, 'rascunho_existente');
  assert.equal(count(), before + 2);
  const mix = ct.generateClosing(1, contador, { entity_id: E, from: P1, to: P1 });
  assert.equal(mix.status, 'pendente');
  assert.equal(mix.created, false);
  assert.match(mix.warnings.join(' '), /por unidade/);
  // lançamento novo na unidade: o rascunho dela é recusado ao lançar; o sem unidade lança normalmente
  lanc(E, `${P1}-20`, [L('5.3.02', '1.000,00'), L('1.1.1.02', '', '1.000,00')], UF);
  assert.throws(() => ct.postEntry(1, fechador, gF.entry_id), { code: 'RESULTADO_MUDOU' });
  ct.postEntry(1, fechador, gN.entry_id);
  const re = ct.generateClosing(1, contador, { entity_id: E, from: P1, to: P1, por_unidade: '1' });
  assert.equal(re.updated, true);
  assert.equal(re.groups.length, 1, 'o sem unidade já foi zerado');
  assert.equal(re.groups[0].entry_id, gF.entry_id, 'recalcula o MESMO rascunho');
  assert.equal(re.groups[0].result_cents, 600000);
  ct.postEntry(1, fechador, gF.entry_id);
  // CNPJ: contas de resultado zeradas; apuração com o lucro todo; por unidade também zerada
  const bal = ct.balancete(1, leitor, { entity_id: E, from: `${P1}-01`, to: monthEnd(P1) });
  for (const c of ['3.1.01', '5.1.04', '5.3.02']) assert.equal(bal.rows.find((x) => x.code === c).saldo_atual_cents, 0, c);
  assert.equal(bal.rows.find((x) => x.code === '2.3.2.01').saldo_atual_cents, -1100000);
  assert.equal(bal.totals.ok, true);
  const balU = ct.balancete(1, leitor, { entity_id: E, from: `${P1}-01`, to: monthEnd(P1), unit_id: UF });
  for (const c of ['3.1.01', '5.1.04', '5.3.02']) assert.equal(balU.rows.find((x) => x.code === c).saldo_atual_cents, 0, `unidade: ${c}`);
  assert.equal(balU.rows.find((x) => x.code === '2.3.2.01').saldo_atual_cents, -600000, 'lucro da unidade na apuração');
  assert.equal(ct.dre(1, leitor, { entity_id: E, from: `${P1}-01`, to: monthEnd(P1) }).resultado_cents, 1100000, 'DRE do CNPJ intacta');
  assert.equal(ct.generateClosing(1, contador, { entity_id: E, from: P1, to: P1, por_unidade: '1' }).status, 'encerrado');
  const ov = ct.closingOverview(1, leitor, { entity_id: E });
  assert.ok(ov.closings.some((c) => c.por_unidade && c.unit_name === 'Filial 115'));
  assert.equal(ov.months.find((m) => m.period === P1).encerramento, 'encerrado');
});

test('encerramento único continua igual (sem a opção) e outra empresa não vê a unidade', () => {
  const E = filialId;
  lanc(E, `${P3}-05`, [L('1.1.1.02', '2.000,00'), L('3.1.01', '', '2.000,00')], UF);
  const r = ct.generateClosing(1, contador, { entity_id: E, from: P3, to: P3 });
  assert.equal(r.created, true);
  assert.equal(entry(r.entry_id).unit_id, null, 'encerramento único sem unidade, como antes');
  const split = ct.generateClosing(1, contador, { entity_id: E, from: P3, to: P3, por_unidade: '1' });
  assert.equal(split.status, 'pendente', 'não mistura com o rascunho único');
  assert.throws(() => ct.balancete(2, outra, { from: `${P3}-01`, to: monthEnd(P3), unit_id: UF }), { code: 'UNIDADE_INVALIDA' });
});

test('provisão sobre recebíveis vencidos com unidade: base só da unidade; sem unidade: todos (como antes)', () => {
  const old = `${addMonths(P2, -2)}-10`;
  const ins = (cents, unit) => db.prepare("INSERT INTO fin_entries (company_id, audience, doc, description, amount_cents, due_date, status, unit_id, created_at, updated_at) VALUES (1, 'cliente', '52998224725', 'Locação 115', ?, ?, 'aberto', ?, 0, 0)").run(cents, old, unit);
  ins(100000, UA); ins(40000, UB); ins(10000, null);
  const base = { kind: 'recebiveis_vencidos', entity_id: salId, debit_account_id: acc('5.1.02'), credit_account_id: acc('2.1.5.03'), rate_pct: '10', overdue_days: '30' };
  const mU = ct.createProvisionModel(1, contador, { ...base, name: 'PDD Cuiabá', unit_id: UA });
  const mT = ct.createProvisionModel(1, contador, { ...base, name: 'PDD geral' });
  const r = ct.generateProvisions(1, contador, { period: P2, entity_id: salId, dry: '1' });
  const iU = r.items.find((i) => i.model_id === mU.id && i.type === 'provisao');
  const iT = r.items.find((i) => i.model_id === mT.id && i.type === 'provisao');
  assert.equal(iU.base_cents, 100000);
  assert.equal(iU.amount_cents, 10000);
  assert.equal(iT.base_cents, 150000, 'sem unidade: todos os recebíveis do CNPJ');
});
