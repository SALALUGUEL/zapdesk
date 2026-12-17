// Escopo por unidade nos módulos que não são do carro (migração 072, regra em src/core/escopo.js).
// Funcionário "restrito às suas unidades" vê e altera só o que é das suas unidades em: contas e caixa,
// cobranças/pagamentos do Financeiro, faturas e recibos, colaboradores do RH, locais de estoque e requisições
// de compra. Registro sem unidade não aparece para ele; fora do escopo = 404; cadastrar em unidade de outro = 403;
// com uma unidade só, ela é usada por padrão. Quem não é restrito (e o administrador) continua vendo tudo.
// A suíte de isolamento entre empresas e o escopo dos módulos do carro ficam em test/isolamento.test.js.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-escopo-modulos-'));
let db, M, server, base;
const PERMS = JSON.stringify(['frota.ver', 'frota.editar', 'financeiro.ver', 'financeiro.editar', 'faturamento.ver', 'faturamento.emitir',
  'rh.ver', 'rh.gerenciar', 'rh.aprovar_ferias', 'estoque.ver', 'estoque.movimentar', 'estoque.ajustar', 'compras.solicitar', 'compras.gerenciar', 'compras.aprovar']);
const U = (id, role = 'agent', permissions = PERMS) => ({ type: 'user', user: { id, name: `U${id}`, role, company_id: 1, permissions } });
const admin = U(1, 'admin', '[]');
const gestor = U(2, 'agent', '["empresas.gerenciar"]');
const restrito = U(3);
const livre = U(4);
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const listOf = (x) => (Array.isArray(x) ? x : x?.list || x?.items || []);
const ids = (x) => listOf(x).map((r) => r.id);
const is404 = (fn, label) => assert.throws(fn, (err) => err.status === 404, label);
const is403 = (fn, label) => assert.throws(fn, (err) => err.status === 403 && err.code === 'FORA_DA_UNIDADE', label);

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  M = {
    emp: await import('../src/empresas.js'),
    escopo: await import('../src/core/escopo.js'),
    frota: await import('../src/frota/store.js'),
    caixa: await import('../src/caixa.js'),
    fin: await import('../src/financeiro.js'),
    finRoutes: await import('../src/financeiro-routes.js'),
    fat: await import('../src/faturamento.js'),
    rh: await import('../src/rh.js'),
    compras: await import('../src/compras.js'),
  };
  for (const [id, role] of [[1, 'admin'], [2, 'agent'], [3, 'agent'], [4, 'agent']]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, 1)").run(id, `U${id}`, `u${id}`, role);
  }
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 3: restrito.user, 4: livre.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/financeiro', M.finRoutes.financeiroRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });
const get = async (user, url) => { const r = await call(user, url); return { status: r.status, body: await r.json() }; };

let UA, UB, carA;
test('preparação: unidades A e B; o funcionário 3 fica restrito à unidade A; o 4 também está em A, mas não é restrito', () => {
  UA = M.emp.createUnit(1, admin, { name: 'Cuiabá', code: 'CBA', user_ids: [3, 4] });
  UB = M.emp.createUnit(1, admin, { name: 'Rondonópolis', code: 'ROO' });
  M.emp.setUserRestricted(1, gestor, 3, true);
  carA = M.frota.createVehicle(1, admin, { plate: 'ESC1A23', brand: 'VW', model: 'Gol', km: 100, unit_id: UA.id });
  assert.deepEqual(M.escopo.unitScope(restrito.user, 1), [UA.id]);
  assert.equal(M.escopo.unitScope(livre.user, 1), null);
  assert.equal(M.escopo.scopeOf({ type: 'lion' }, 1), null, 'Lion e automações sem escopo');
  // as tabelas ganharam a unidade (072)
  for (const t of ['fin_accounts', 'fin_entries', 'invoices', 'receipts', 'purchases']) {
    assert.ok(db.prepare(`PRAGMA table_info(${t})`).all().some((c) => c.name === 'unit_id'), `${t}.unit_id`);
  }
});

test('Contas e caixa: restrito vê e movimenta só as contas das suas unidades; conta sem unidade não aparece', () => {
  const cA = M.caixa.createAccount(1, admin, { name: 'Caixa Cuiabá', type: 'caixa', unit_id: UA.id, opening_balance: '100,00' });
  const cB = M.caixa.createAccount(1, admin, { name: 'Caixa Rondonópolis', type: 'caixa', unit_id: UB.id, opening_balance: '200,00' });
  const cSem = M.caixa.createAccount(1, admin, { name: 'Banco matriz', type: 'conta_corrente', opening_balance: '300,00' });
  assert.equal(cA.unit_id, UA.id);
  assert.equal(cA.unit_name, 'Cuiabá');
  assert.equal(cSem.unit_id ?? null, null);
  const l3 = ids(M.caixa.listAccounts(1, restrito));
  assert.ok(l3.includes(cA.id) && !l3.includes(cB.id) && !l3.includes(cSem.id));
  const l4 = ids(M.caixa.listAccounts(1, livre));
  for (const id of [cA.id, cB.id, cSem.id]) assert.ok(l4.includes(id), 'não restrito vê tudo');
  is404(() => M.caixa.accountDetail(1, restrito, cB.id), 'conta de outra unidade');
  is404(() => M.caixa.accountDetail(1, restrito, cSem.id), 'conta sem unidade');
  is404(() => M.caixa.createMovement(1, restrito, { account_id: cB.id, direction: 'entrada', amount: '10', description: 'x' }), 'lançar em conta de fora');
  is404(() => M.caixa.transfer(1, restrito, { from_account_id: cA.id, to_account_id: cB.id, amount: '5' }), 'transferir para fora');
  const mA = M.caixa.createMovement(1, restrito, { account_id: cA.id, direction: 'saida', amount: '15,00', description: 'Lavagem' });
  const mB = M.caixa.createMovement(1, admin, { account_id: cB.id, direction: 'entrada', amount: '20,00', description: 'Diária' });
  const mv3 = ids(M.caixa.listMovements(1, restrito, {}));
  assert.ok(mv3.includes(mA.id) && !mv3.includes(mB.id));
  assert.ok(ids(M.caixa.listMovements(1, livre, {})).includes(mB.id));
  is404(() => M.caixa.reverseMovement(1, restrito, mB.id, { reason: 'engano' }), 'estornar movimentação de fora');
  // cadastro: com uma unidade só, ela é usada; outra unidade = 403
  assert.equal(M.caixa.createAccount(1, restrito, { name: 'Caixa 2', type: 'caixa' }).unit_id, UA.id);
  is403(() => M.caixa.createAccount(1, restrito, { name: 'Caixa 3', type: 'caixa', unit_id: UB.id }));
  assert.throws(() => M.caixa.updateAccount(1, restrito, cA.id, { unit_id: '' }), { code: 'UNIDADE_OBRIGATORIA' });
  // fluxo projetado: só as contas dele
  const p3 = M.caixa.projection(1, restrito, { dias: 30 });
  assert.ok(p3.contas.every((c) => c.id !== cB.id && c.id !== cSem.id));
  const p4 = M.caixa.projection(1, livre, { dias: 30 });
  assert.ok(p4.resumo.saldo_atual_cents > p3.resumo.saldo_atual_cents);
  assert.equal(M.caixa.meta(1, restrito).restricted, true);
  assert.deepEqual(M.caixa.meta(1, restrito).units.map((x) => x.id), [UA.id]);
});

let eA, eB, ePlaca, eSem;
test('Financeiro: restrito lista, abre e altera só os lançamentos das suas unidades (ou do carro delas)', async () => {
  const base1 = { audience: 'cliente', doc: '529.982.247-25', amount: '100,00', due_date: '2099-12-31' };
  eA = M.fin.createEntry(1, admin, { ...base1, description: 'Locação A', unit_id: UA.id });
  eB = M.fin.createEntry(1, admin, { ...base1, description: 'Locação B', unit_id: UB.id });
  ePlaca = M.fin.createEntry(1, admin, { ...base1, description: 'Multa do carro A', plate: carA.plate });
  eSem = M.fin.createEntry(1, admin, { ...base1, description: 'Sem unidade' });
  assert.equal(eA.unit_id, UA.id);
  assert.equal(ePlaca.unit_id ?? null, null, 'não restrito: nada muda, a unidade vem do carro na hora de filtrar');
  const l3 = ids((await get(3, '/api/financeiro/lancamentos?status=')).body);
  assert.ok(l3.includes(eA.id) && l3.includes(ePlaca.id), 'a dele e a do carro dele');
  assert.ok(!l3.includes(eB.id) && !l3.includes(eSem.id), 'de outra unidade e sem unidade');
  const l4 = ids((await get(4, '/api/financeiro/lancamentos?status=')).body);
  for (const id of [eA.id, eB.id, ePlaca.id, eSem.id]) assert.ok(l4.includes(id), 'não restrito vê tudo');
  assert.equal((await call(3, `/api/financeiro/lancamentos/${eB.id}`, { method: 'PUT', body: { description: 'Invasão' } })).status, 404);
  assert.equal((await call(3, `/api/financeiro/lancamentos/${eSem.id}/avisar`, { method: 'POST', body: {} })).status, 404);
  assert.equal((await call(3, `/api/financeiro/lancamentos/${eA.id}`, { method: 'PUT', body: { description: 'Locação A (março)' } })).status, 200);
  assert.equal((await call(4, `/api/financeiro/lancamentos/${eB.id}`, { method: 'PUT', body: { description: 'Locação B (março)' } })).status, 200);
  // cadastro
  const fora = await call(3, '/api/financeiro/lancamentos', { method: 'POST', body: { ...base1, description: 'Fora', unit_id: UB.id } });
  assert.equal(fora.status, 403);
  assert.equal((await fora.json()).code, 'FORA_DA_UNIDADE');
  const nova = await call(3, '/api/financeiro/lancamentos', { method: 'POST', body: { ...base1, description: 'Nova do restrito' } });
  assert.equal(nova.status, 200);
  assert.equal((await nova.json()).unit_id, UA.id, 'com uma unidade só, ela é usada');
  // resumo, importação e meta
  const r3 = (await get(3, '/api/financeiro/resumo')).body;
  const r4 = (await get(4, '/api/financeiro/resumo')).body;
  assert.ok(r3.a_receber < r4.a_receber && r3.total < r4.total, 'resumo por unidade');
  assert.equal((await call(3, '/api/financeiro/importar', { method: 'POST' })).status, 403);
  const meta = (await get(3, '/api/financeiro/meta')).body;
  assert.equal(meta.restricted, true);
  assert.deepEqual(meta.units.map((x) => x.id), [UA.id]);
  // baixa com conta (Caixa): cobrança de fora = 404
  is404(() => M.caixa.payEntry(1, restrito, eB.id, {}), 'baixa de cobrança de outra unidade');
});

test('Faturamento: restrito vê e mexe só nas faturas e recibos das suas unidades (fatura sem unidade vale pela placa)', () => {
  const inv = (actor, extra) => M.fat.issueInvoice(1, actor, { customer_doc: '529.982.247-25', customer_name: 'Cliente Escopo', due_date: '2099-12-31', items: [{ description: 'Diária', qty: 1, unit: '150,00' }], ...extra });
  const fA = inv(admin, { unit_id: UA.id });
  const fB = inv(admin, { unit_id: UB.id });
  const fPlaca = inv(admin, { plate: carA.plate });
  const fSem = inv(admin, {});
  assert.equal(fPlaca.unit_id, UA.id, 'sem unidade escolhida, herda a do carro da placa');
  assert.equal(db.prepare('SELECT unit_id FROM fin_entries WHERE id = ?').pluck().get(fA.fin_entry.id), UA.id, 'a cobrança gerada leva a unidade');
  const l3 = ids(M.fat.listInvoices(1, restrito, {}));
  assert.ok(l3.includes(fA.id) && l3.includes(fPlaca.id) && !l3.includes(fB.id) && !l3.includes(fSem.id));
  const l4 = ids(M.fat.listInvoices(1, livre, {}));
  for (const id of [fA.id, fB.id, fPlaca.id, fSem.id]) assert.ok(l4.includes(id));
  is404(() => M.fat.invoiceDetail(1, restrito, fB.id), 'fatura de outra unidade');
  is404(() => M.fat.cancelInvoice(1, restrito, fSem.id, 'cancelar sem poder'), 'fatura sem unidade');
  is404(() => M.fat.issueReceipt(1, restrito, { invoice_id: fB.id, amount: '10' }), 'recibo em fatura de fora');
  assert.equal(M.fat.invoiceDetail(1, livre, fB.id).id, fB.id);
  // cadastro
  assert.equal(inv(restrito, {}).unit_id, UA.id, 'com uma unidade só, ela é usada');
  is403(() => inv(restrito, { unit_id: UB.id }));
  // recibos: avulso com unidade; da fatura, pela fatura
  const rB = M.fat.issueReceipt(1, admin, { payer_name: 'Pagador', description: 'Caução', amount: '50', unit_id: UB.id });
  const rA = M.fat.issueReceipt(1, admin, { invoice_id: fA.id, amount: '10' });
  const rr3 = ids(M.fat.listReceipts(1, restrito, {}));
  assert.ok(rr3.includes(rA.id) && !rr3.includes(rB.id));
  is404(() => M.fat.receiptDetail(1, restrito, rB.id), 'recibo de outra unidade');
  assert.ok(ids(M.fat.listReceipts(1, livre, {})).includes(rB.id));
  const s3 = M.fat.summary(1, restrito); const s4 = M.fat.summary(1, livre);
  assert.ok(s3.a_receber < s4.a_receber, 'resumo por unidade');
  assert.deepEqual(M.fat.meta(1, restrito).units.map((x) => x.id), [UA.id]);
});

test('RH: restrito vê e mexe só nos colaboradores das suas unidades (e no que é deles)', () => {
  const cA = M.rh.createEmployee(1, admin, { name: 'Ana da Silva', admission_date: '2023-01-10', unit_id: UA.id });
  const cB = M.rh.createEmployee(1, admin, { name: 'Bruno Souza', admission_date: '2023-01-10', unit_id: UB.id });
  const cSem = M.rh.createEmployee(1, admin, { name: 'Carla Lima', admission_date: '2023-01-10' });
  const l3 = ids(M.rh.listEmployees(1, restrito));
  assert.ok(l3.includes(cA.id) && !l3.includes(cB.id) && !l3.includes(cSem.id));
  const l4 = ids(M.rh.listEmployees(1, livre));
  for (const id of [cA.id, cB.id, cSem.id]) assert.ok(l4.includes(id));
  is404(() => M.rh.employeeDetail(1, restrito, cB.id), 'colaborador de outra unidade');
  is404(() => M.rh.updateEmployee(1, restrito, cSem.id, { role_title: 'Gerente' }), 'colaborador sem unidade');
  is404(() => M.rh.addLeave(1, restrito, cB.id, { kind: 'falta', start_date: today() }), 'afastamento de fora');
  const lvB = M.rh.addLeave(1, admin, cB.id, { kind: 'atestado', start_date: today() });
  const lvA = M.rh.addLeave(1, admin, cA.id, { kind: 'atestado', start_date: today() });
  const lv3 = ids(M.rh.listLeaves(1, restrito, {}));
  assert.ok(lv3.includes(lvA.id) && !lv3.includes(lvB.id));
  is404(() => M.rh.cancelLeave(1, restrito, lvB.id, { reason: 'engano' }), 'cancelar afastamento de fora');
  assert.equal(M.rh.createEmployee(1, restrito, { name: 'Diego Ramos', admission_date: '2024-02-01' }).unit_id, UA.id, 'com uma unidade só, ela é usada');
  is403(() => M.rh.createEmployee(1, restrito, { name: 'Eva Costa', admission_date: '2024-02-01', unit_id: UB.id }));
  is403(() => M.rh.updateEmployee(1, restrito, cA.id, { unit_id: UB.id }), 'não manda o colaborador para outra unidade');
  is403(() => M.rh.importPonto(1, restrito, Buffer.from('cpf;data;entrada\n'), 'ponto.csv'), 'ponto é da empresa toda');
  assert.ok(M.rh.summary(1, restrito).colaboradores_ativos < M.rh.summary(1, livre).colaboradores_ativos, 'resumo por unidade');
  assert.ok(M.rh.monthSummary(1, restrito, {}).list.every((r) => r.employee_id !== cB.id));
  // não restrito continua livre para escolher qualquer unidade ou nenhuma
  assert.equal(M.rh.updateEmployee(1, livre, cSem.id, { unit_id: UB.id }).unit_id, UB.id);
});

test('Compras e estoque: restrito vê só os locais, saldos, movimentos e requisições das suas unidades', () => {
  const locA = M.compras.createLocation(1, admin, { name: 'Almox Cuiabá', unit_id: UA.id });
  const locB = M.compras.createLocation(1, admin, { name: 'Almox Rondonópolis', unit_id: UB.id });
  const locSem = M.compras.createLocation(1, admin, { name: 'Almox geral' });
  const l3 = ids(M.compras.listLocations(1, restrito));
  assert.ok(l3.includes(locA.id) && !l3.includes(locB.id) && !l3.includes(locSem.id));
  assert.ok(ids(M.compras.listLocations(1, livre)).includes(locB.id));
  const item = M.compras.createItem(1, admin, { code: 'ESC-OLEO', description: 'Óleo 5W30', unit: 'L', location_id: locA.id, min: '100' });
  M.compras.entry(1, admin, { item_id: item.id, location_id: locA.id, qty: '5', unit_cost: '30' });
  const mvB = M.compras.entry(1, admin, { item_id: item.id, location_id: locB.id, qty: '7', unit_cost: '30' });
  const i3 = M.compras.itemDetail(1, restrito, item.id);
  assert.equal(i3.qty, 5, 'saldo só dos locais dele');
  assert.deepEqual(i3.balances.map((b) => b.location_id), [locA.id]);
  assert.equal(M.compras.itemDetail(1, livre, item.id).qty, 12, 'não restrito vê o total');
  assert.equal(i3.below_min, true, 'o mínimo é da empresa toda');
  assert.ok(!ids(M.compras.listMovements(1, restrito, {})).includes(mvB.id));
  assert.ok(ids(M.compras.listMovements(1, livre, {})).includes(mvB.id));
  is404(() => M.compras.entry(1, restrito, { item_id: item.id, location_id: locB.id, qty: '1', unit_cost: '30' }), 'entrada em local de fora');
  is404(() => M.compras.transfer(1, restrito, { item_id: item.id, from_location_id: locA.id, to_location_id: locB.id, qty: '1' }), 'transferir para fora');
  is404(() => M.compras.listItems(1, restrito, { location_id: locB.id }), 'filtrar por local de fora');
  assert.equal(M.compras.createLocation(1, restrito, { name: 'Almox do restrito' }).unit_id, UA.id);
  is403(() => M.compras.createLocation(1, restrito, { name: 'Almox fora', unit_id: UB.id }));
  // requisições: unidade escolhida ou a do local de entrega
  const pB = M.compras.createPurchase(1, admin, { title: 'Pneus Rondonópolis', location_id: locB.id, items: [{ description: 'Pneu', qty: '4' }] });
  const pA = M.compras.createPurchase(1, admin, { title: 'Filtros Cuiabá', unit_id: UA.id, items: [{ description: 'Filtro', qty: '2' }] });
  const pSem = M.compras.createPurchase(1, admin, { title: 'Material de escritório', items: [{ description: 'Papel', qty: '1' }] });
  assert.equal(pB.unit_effective_id, UB.id, 'herda a unidade do local de entrega');
  const p3 = ids(M.compras.listPurchases(1, restrito, { status: '' }));
  assert.ok(p3.includes(pA.id) && !p3.includes(pB.id) && !p3.includes(pSem.id));
  const p4 = ids(M.compras.listPurchases(1, livre, { status: '' }));
  for (const id of [pA.id, pB.id, pSem.id]) assert.ok(p4.includes(id));
  is404(() => M.compras.purchaseDetail(1, restrito, pB.id), 'requisição de outra unidade');
  is404(() => M.compras.cancel(1, restrito, pSem.id, { reason: 'x' }), 'requisição sem unidade');
  assert.equal(M.compras.createPurchase(1, restrito, { title: 'Estopa', items: [{ description: 'Estopa', qty: '1' }] }).unit_id, UA.id);
  is403(() => M.compras.createPurchase(1, restrito, { title: 'Fora', unit_id: UB.id, items: [{ description: 'x', qty: '1' }] }));
  const s3 = M.compras.summary(1, restrito); const s4 = M.compras.summary(1, livre);
  assert.ok(s3.requisicoes_abertas < s4.requisicoes_abertas && s3.valor_estoque_cents < s4.valor_estoque_cents, 'resumo por unidade');
  const meta = M.compras.meta(1, restrito);
  assert.deepEqual(meta.units_company.map((x) => x.id), [UA.id]);
  assert.ok(meta.locations.every((l) => l.unit_id === UA.id));
});

test('desmarcar o restrito: volta a ver tudo em todos os módulos', () => {
  M.emp.setUserRestricted(1, gestor, 3, false);
  assert.ok(ids(M.caixa.listAccounts(1, restrito)).length >= 3);
  assert.ok(M.fin.listEntries(1, { status: '' }, { scope: M.escopo.unitScope(restrito.user, 1) }).some((e) => e.id === eSem.id));
  assert.equal(M.rh.listEmployees(1, restrito).length, M.rh.listEmployees(1, livre).length);
  assert.equal(M.compras.listLocations(1, restrito).length, M.compras.listLocations(1, livre).length);
});
