// Suíte única de isolamento (Missão M07).
// 1) Entre empresas do sistema: para cada módulo com dados por empresa, a empresa B não lista nem acessa por id
//    o que é da empresa A (Frota, OS, sinistros, combustível, pedágios, logística, multas, caixa, compras, RH,
//    jurídico, contabilidade, fiscal, orçamento, precificação, faturamento, tarefas, empresas/unidades).
// 2) Escopo por unidade (migração 059): funcionário "restrito às suas unidades" vê e altera só os carros das suas
//    unidades e os registros deles; carro sem unidade não aparece para ele; quem não é restrito (e o administrador)
//    continua vendo tudo. Pelas funções dos módulos e pelas rotas HTTP reais.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-isolamento-'));
let db, M, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const FROTA_PERMS = JSON.stringify(['frota.ver', 'frota.editar', 'manutencao.ver', 'manutencao.editar', 'sinistros.ver', 'sinistros.editar', 'logistica.ver', 'logistica.gerenciar', 'financeiro.ver']);
const admin = U(1, 'admin');
const gestor = U(2, 'agent', 1, '["empresas.gerenciar"]');
const restrito = U(3, 'agent', 1, FROTA_PERMS);
const livre = U(4, 'agent', 1, FROTA_PERMS);
const outra = U(5, 'admin', 2);
const outroFrota = U(6, 'agent', 2, FROTA_PERMS);
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (n) => new Date(Date.parse(`${today()}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const listOf = (x) => (Array.isArray(x) ? x : x?.list || x?.items || []);
const has = (x, id) => listOf(x).some((r) => r.id === id);
const throwsNotFound = (fn, label) => assert.throws(fn, (err) => err.status === 404 || /NAO_ENCONTRAD|INVALID/.test(err.code || ''), label);

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  M = {
    emp: await import('../src/empresas.js'),
    escopo: await import('../src/core/escopo.js'),
    frota: await import('../src/frota/store.js'),
    routes: await import('../src/frota/routes.js'),
    multas: await import('../src/frota/multas.js'),
    os: await import('../src/frota/ordens.js'),
    sin: await import('../src/frota/sinistros.js'),
    comb: await import('../src/frota/combustivel.js'),
    log: await import('../src/frota/logistica.js'),
    caixa: await import('../src/caixa.js'),
    compras: await import('../src/compras.js'),
    rh: await import('../src/rh.js'),
    jur: await import('../src/juridico.js'),
    ct: await import('../src/contabilidade.js'),
    fis: await import('../src/fiscal.js'),
    orc: await import('../src/orcamento.js'),
    prec: await import('../src/precificacao.js'),
    fat: await import('../src/faturamento.js'),
    tar: await import('../src/tarefas.js'),
  };
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c, role] of [[1, 1, 'admin'], [2, 1, 'agent'], [3, 1, 'agent'], [4, 1, 'agent'], [5, 2, 'admin'], [6, 2, 'agent']]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u${id}`, role, c);
  }
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: gestor.user, 3: restrito.user, 4: livre.user, 5: outra.user, 6: outroFrota.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/empresas', M.emp.empresasRouter({ auth }));
  app.use('/api/frota', M.routes.frotaRouter({ auth }));
  app.use('/api/manutencao', M.os.manutencaoRouter({ auth }));
  app.use('/api/sinistros', M.sin.sinistrosRouter({ auth }));
  app.use('/api/combustivel', M.comb.combustivelRouter({ auth }));
  app.use('/api/logistica', M.log.logisticaRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });
const get = async (user, url) => { const r = await call(user, url); return { status: r.status, body: await r.json() }; };

let seq = 0;
const plate = (p = 'ISO') => { seq += 1; return `${p}${seq % 10}${String.fromCharCode(65 + (Math.floor(seq / 10) % 26))}${String(seq % 100).padStart(2, '0')}`; };
const carro = (cid, actor, extra = {}) => M.frota.createVehicle(cid, actor, { plate: plate(), brand: 'VW', model: 'Gol', km: 1000, ...extra });

// =====================================================================================================
// 1) ISOLAMENTO ENTRE EMPRESAS
// =====================================================================================================

test('Frota (carros, manutenções, saídas, vistorias) e multas: empresa B não lista nem abre os da A', async () => {
  const v = carro(1, admin);
  M.frota.addService(1, admin, v.id, { kind: 'corretiva', date: today(), description: 'Freio' });
  const fine = M.multas.createFine(1, admin, { plate: v.plate, infraction_date: addDays(-3), ait: `AIT-ISO-${seq}` });
  assert.ok(!has(M.frota.listVehicles(2), v.id));
  throwsNotFound(() => M.frota.vehicleDetail(2, v.id), 'detalhe do carro');
  throwsNotFound(() => M.frota.updateVehicle(2, outra, v.id, { color: 'Azul' }), 'editar carro');
  throwsNotFound(() => M.frota.startUse(2, outra, v.id, { customer_name: 'Invasor' }), 'saída do carro');
  assert.ok(!has(M.multas.listFines(2), fine.id));
  throwsNotFound(() => M.multas.getFine(2, fine.id), 'multa');
  // pelas rotas
  assert.equal((await get(6, `/api/frota/veiculos/${v.id}`)).status, 404);
  assert.ok(!has((await get(6, '/api/frota/veiculos')).body, v.id));
  assert.equal((await get(6, `/api/frota/multas/${fine.id}`)).status, 404);
  assert.ok(!has((await get(6, '/api/frota/multas')).body, fine.id));
});

test('OS, sinistros e apólices: empresa B não lista nem abre os da A', async () => {
  const v = carro(1, admin);
  const w = M.os.createOrder(1, admin, { vehicle_id: v.id, kind: 'corretiva', problem: 'Barulho no motor' });
  const c = M.sin.createClaim(1, admin, { vehicle_id: v.id, kind: 'colisao', description: 'Batida leve no estacionamento', occurred_date: addDays(-1) });
  const p = M.sin.createPolicy(1, admin, { scope: 'veiculo', policy_number: `AP-ISO-${seq}`, insurer_name: 'Seguradora', start_date: addDays(-10), end_date: addDays(300), vehicle_ids: [v.id] });
  assert.ok(!has(M.os.listOrders(2, outra, { status: '' }), w.id));
  throwsNotFound(() => M.os.orderDetail(2, outra, w.id), 'OS');
  throwsNotFound(() => M.os.createOrder(2, outra, { vehicle_id: v.id, kind: 'corretiva', problem: 'x' }), 'abrir OS em carro da A');
  assert.ok(!has(M.sin.listClaims(2, outra, { status: '' }), c.id));
  throwsNotFound(() => M.sin.claimDetail(2, outra, c.id), 'sinistro');
  assert.ok(!has(M.sin.listPolicies(2, outra, { vigencia: '' }), p.id));
  throwsNotFound(() => M.sin.policyDetail(2, outra, p.id), 'apólice');
  assert.equal((await get(6, `/api/manutencao/os/${w.id}`)).status, 404);
  assert.equal((await get(6, `/api/sinistros/sinistros/${c.id}`)).status, 404);
  assert.equal((await get(6, `/api/sinistros/apolices/${p.id}`)).status, 404);
});

test('Combustível, pedágios e logística: empresa B não lista nem abre os da A', async () => {
  const v = carro(1, admin);
  const fuel = M.comb.createFuel(1, admin, { vehicle_id: v.id, date: addDays(-2), liters: '40', amount: '250,00' });
  const fuelId = fuel.list[0].id;
  const toll = M.comb.createToll(1, admin, { vehicle_id: v.id, date: addDays(-2), amount: '12,30', plaza: 'Praça 1' });
  const lt = M.log.createLogTask(1, admin, { kind: 'entrega', date: today(), vehicle_id: v.id, place: 'Aeroporto' });
  assert.ok(!has(M.comb.listFuel(2, outra, { from: addDays(-30) }), fuelId));
  throwsNotFound(() => M.comb.vehicleFuel(2, outra, v.id), 'combustível do carro');
  throwsNotFound(() => M.comb.cancelFuel(2, outra, fuelId, { reason: 'x' }), 'cancelar abastecimento');
  assert.ok(!has(M.comb.listTolls(2, outra, { from: addDays(-30) }), toll.id));
  throwsNotFound(() => M.comb.getToll(2, outra, toll.id), 'pedágio');
  assert.ok(!has(M.log.listLog(2, outra, { from: addDays(-1), days: 7 }), lt.id));
  throwsNotFound(() => M.log.getTask(2, outra, lt.id), 'entrega');
  assert.equal((await get(6, `/api/combustivel/pedagios/${toll.id}`)).status, 404);
  assert.equal((await get(6, `/api/logistica/tarefas/${lt.id}`)).status, 404);
});

test('Caixa, compras/estoque, RH e jurídico: empresa B não lista nem abre os da A', () => {
  const acc = M.caixa.createAccount(1, admin, { name: 'Conta isolamento', type: 'conta_corrente' });
  assert.ok(!has(M.caixa.listAccounts(2, outra), acc.id));
  throwsNotFound(() => M.caixa.accountDetail(2, outra, acc.id), 'conta do caixa');

  const loc = M.compras.createLocation(1, admin, { name: 'Almox isolamento' });
  const item = M.compras.createItem(1, admin, { code: 'ISO-1', description: 'Item isolado', location_id: loc.id });
  assert.ok(!has(M.compras.listLocations(2, outra), loc.id));
  assert.ok(!has(M.compras.listItems(2, outra), item.id));
  throwsNotFound(() => M.compras.itemDetail(2, outra, item.id), 'item do estoque');

  const e = M.rh.createEmployee(1, admin, { name: 'Colaborador Isolado', admission_date: '2024-01-10' });
  assert.ok(!has(M.rh.listEmployees(2, outra), e.id));
  throwsNotFound(() => M.rh.employeeDetail(2, outra, e.id), 'colaborador');

  const k = M.jur.createCase(1, admin, { kind: 'civel', side: 'reu', subject: 'Processo isolado' });
  assert.ok(!has(M.jur.listCases(2, outra), k.id));
  throwsNotFound(() => M.jur.caseDetail(2, outra, k.id), 'processo');
});

test('Contabilidade, fiscal, orçamento e precificação: empresa B não lista nem altera os da A', () => {
  const a = M.ct.createAccount(1, admin, { code: '9', name: 'Conta isolada', type: 'despesa' });
  assert.ok(!has(M.ct.listAccounts(2, outra), a.id));
  throwsNotFound(() => M.ct.updateAccount(2, outra, a.id, { name: 'Invasão' }), 'conta contábil');

  const ob = M.fis.saveObligation(1, admin, { regime: 'todos', name: 'Obrigação isolada', periodicity: 'mensal', due_day: 20 });
  const obId = ob.id ?? listOf(M.fis.listObligations(1, admin)).find((x) => x.name === 'Obrigação isolada').id;
  assert.ok(!listOf(M.fis.listObligations(2, outra, { all: '1' })).some((x) => x.id === obId));
  throwsNotFound(() => M.fis.saveObligation(2, outra, { id: obId, name: 'Invasão' }), 'obrigação fiscal');

  const cc = M.orc.createCostCenter(1, admin, { code: 'ISO', name: 'Centro isolado' });
  assert.ok(!has(M.orc.listCostCenters(2, outra, { all: '1' }), cc.id));
  throwsNotFound(() => M.orc.updateCostCenter(2, outra, cc.id, { name: 'Invasão' }), 'centro de custo');
  const b = M.orc.createBudget(1, admin, { year: 2027 });
  assert.ok(!has(M.orc.listBudgets(2, outra), b.id));
  throwsNotFound(() => M.orc.budgetDetail(2, outra, b.id), 'orçamento');

  const s = M.prec.createSeason(1, admin, { name: 'Feriado isolado', start_date: '2027-04-21', pct: '10' });
  assert.ok(!has(M.prec.listSeasons(2, outra, { all: true }), s.id));
  throwsNotFound(() => M.prec.updateSeason(2, outra, s.id, { pct: '50' }), 'temporada de preço');
});

test('Faturamento, tarefas e empresas/unidades: empresa B não lista nem abre os da A', () => {
  const f = M.fat.issueInvoice(1, admin, { customer_doc: '529.982.247-25', customer_name: 'Cliente Isolado', due_date: '2099-12-31', items: [{ description: 'Diária', qty: 1, unit: '100,00' }] });
  assert.ok(!has(M.fat.listInvoices(2, outra), f.id));
  throwsNotFound(() => M.fat.invoiceDetail(2, outra, f.id), 'fatura');

  const t = M.tar.createTask(1, admin, { title: 'Tarefa isolada' });
  assert.ok(!has(M.tar.listTasks(2, outra, { scope: 'todas', status: '' }), t.id));
  throwsNotFound(() => M.tar.taskDetail(2, outra, t.id), 'tarefa');

  const un = M.emp.createUnit(1, admin, { name: 'Unidade isolada' });
  assert.ok(!M.emp.listUnits(2).some((x) => x.id === un.id));
  throwsNotFound(() => M.emp.updateUnit(2, outra, un.id, { name: 'Invasão' }), 'unidade');
  assert.throws(() => M.emp.setUserRestricted(2, outra, 3, true), { code: 'USUARIO' }, 'não marca usuário de outra empresa');
});

// =====================================================================================================
// 2) ESCOPO POR UNIDADE (funcionário restrito às suas unidades)
// =====================================================================================================

let UA, UB, carA, carB, carSem;
test('preparação: unidades A e B, carros com e sem unidade; marcar restrito exige empresas.gerenciar e é auditado', async () => {
  UA = M.emp.createUnit(1, admin, { name: 'Cuiabá Centro', code: 'CGB', user_ids: [3, 4] });
  UB = M.emp.createUnit(1, admin, { name: 'Várzea Grande', code: 'VG' });
  carA = carro(1, admin, { unit_id: UA.id });
  carB = carro(1, admin, { unit_id: UB.id });
  carSem = carro(1, admin);
  assert.equal(carA.unit_id, UA.id);
  assert.equal(carA.unit_name, 'Cuiabá Centro');
  assert.equal(carSem.unit_id ?? null, null);
  assert.throws(() => carro(1, admin, { unit_id: 999999 }), { code: 'UNIDADE_INVALIDA' });

  // só quem tem empresas.gerenciar marca; administrador nunca é restrito
  assert.throws(() => M.emp.setUserRestricted(1, livre, 3, true), { code: 'SEM_PERMISSAO' });
  assert.throws(() => M.emp.setUserRestricted(1, gestor, 1, true), { code: 'ADMINISTRADOR' });
  assert.equal((await call(4, '/api/empresas/usuarios/3/restrito', { method: 'PUT', body: { restricted: true } })).status, 403);
  const r = await call(2, '/api/empresas/usuarios/3/restrito', { method: 'PUT', body: { restricted: true } });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).restricted, true);
  const a = db.prepare("SELECT * FROM audit_log WHERE action = 'unidade.usuario_restrito' AND entity_id = '3' ORDER BY id DESC").get();
  assert.ok(a, 'auditado');
  assert.equal(JSON.parse(a.detail).restrito, true);
  const lista = await get(2, '/api/empresas/unidades');
  assert.equal(lista.body.users.find((u) => u.id === 3).restricted, true);
  assert.equal(lista.body.list.find((x) => x.id === UA.id).vehicles, 1, 'carros por unidade');
});

test('unitScope e GET /api/empresas/escopo: restrito = suas unidades; não restrito e admin = tudo', async () => {
  assert.deepEqual(M.emp.unitScope(restrito.user, 1), [UA.id]);
  assert.equal(M.emp.unitScope(livre.user, 1), null);
  assert.equal(M.emp.unitScope(admin.user, 1), null);
  assert.equal(M.escopo.scopeOf({ type: 'lion' }, 1), null, 'Lion sem escopo');
  const e3 = (await get(3, '/api/empresas/escopo')).body;
  assert.equal(e3.restricted, true);
  assert.deepEqual(e3.unit_ids, [UA.id]);
  assert.deepEqual(e3.selectable.map((x) => x.id), [UA.id]);
  const e4 = (await get(4, '/api/empresas/escopo')).body;
  assert.equal(e4.restricted, false);
  assert.ok(e4.selectable.some((x) => x.id === UB.id));
  const meta = (await get(3, '/api/frota/meta')).body;
  assert.equal(meta.restricted, true);
  assert.deepEqual(meta.units.map((x) => x.id), [UA.id]);
});

test('Frota: restrito vê e abre só os carros das suas unidades; carro sem unidade não aparece', async () => {
  const l3 = (await get(3, '/api/frota/veiculos')).body.list.map((v) => v.id);
  assert.ok(l3.includes(carA.id));
  assert.ok(!l3.includes(carB.id), 'carro de outra unidade');
  assert.ok(!l3.includes(carSem.id), 'carro sem unidade');
  const l4 = (await get(4, '/api/frota/veiculos')).body.list.map((v) => v.id);
  for (const id of [carA.id, carB.id, carSem.id]) assert.ok(l4.includes(id), 'não restrito vê tudo');
  assert.equal((await get(3, `/api/frota/veiculos/${carA.id}`)).status, 200);
  assert.equal((await get(3, `/api/frota/veiculos/${carB.id}`)).status, 404);
  assert.equal((await get(3, `/api/frota/veiculos/${carSem.id}`)).status, 404);
  assert.equal((await get(4, `/api/frota/veiculos/${carB.id}`)).status, 200);
  assert.equal((await call(3, `/api/frota/veiculos/${carB.id}`, { method: 'PUT', body: { color: 'Preto' } })).status, 404);
  assert.equal((await call(3, `/api/frota/veiculos/${carB.id}/saida`, { method: 'POST', body: { customer_name: 'X' } })).status, 404);
  assert.equal((await get(3, `/api/frota/veiculos/${carB.id}/vistorias`)).status, 404);
  const resumo3 = (await get(3, '/api/frota/resumo')).body;
  const resumo4 = (await get(4, '/api/frota/resumo')).body;
  assert.ok(resumo3.total < resumo4.total, 'resumo também por unidade');
  const ag = (await get(3, '/api/frota/agenda')).body;
  assert.ok(ag.items.every((x) => x.vehicle_id === carA.id || l3.includes(x.vehicle_id)));
});

test('Frota: restrito só cadastra carro nas suas unidades (com uma unidade só, ela é usada) e não muda o carro de unidade', async () => {
  const fora = await call(3, '/api/frota/veiculos', { method: 'POST', body: { plate: plate(), unit_id: UB.id } });
  assert.equal(fora.status, 403);
  const semUnidade = await call(3, '/api/frota/veiculos', { method: 'POST', body: { plate: plate() } });
  assert.equal(semUnidade.status, 200);
  assert.equal((await semUnidade.json()).unit_id, UA.id, 'usa a única unidade dele');
  const ok = await call(3, '/api/frota/veiculos', { method: 'POST', body: { plate: plate(), unit_id: UA.id } });
  assert.equal(ok.status, 200);
  assert.equal((await call(3, `/api/frota/veiculos/${carA.id}`, { method: 'PUT', body: { unit_id: UB.id } })).status, 403);
  assert.equal((await call(3, `/api/frota/veiculos/${carA.id}`, { method: 'PUT', body: { unit_id: '' } })).status, 400, 'restrito não tira a unidade');
  // não restrito pode trocar e tirar a unidade; fica auditado
  const mv = await call(4, `/api/frota/veiculos/${carSem.id}`, { method: 'PUT', body: { unit_id: UB.id } });
  assert.equal((await mv.json()).unit_id, UB.id);
  const a = db.prepare("SELECT detail FROM audit_log WHERE action = 'frota.veiculo_editado' AND entity_id = ? ORDER BY id DESC").get(String(carSem.id));
  assert.equal(JSON.parse(a.detail).unidade, UB.id);
  await call(4, `/api/frota/veiculos/${carSem.id}`, { method: 'PUT', body: { unit_id: '' } });
  assert.equal(M.frota.vehicleDetail(1, carSem.id).unit_id, null);
  // planilha da frota inteira: restrito não importa
  assert.equal((await call(3, '/api/frota/importar', { method: 'POST' })).status, 403);
});

test('OS de manutenção: restrito vê só as dos carros das suas unidades', async () => {
  const wA = M.os.createOrder(1, admin, { vehicle_id: carA.id, kind: 'corretiva', problem: 'Pneu furado' });
  const wB = M.os.createOrder(1, admin, { vehicle_id: carB.id, kind: 'corretiva', problem: 'Bateria' });
  const l3 = (await get(3, '/api/manutencao/os?status=')).body.list.map((w) => w.id);
  assert.ok(l3.includes(wA.id) && !l3.includes(wB.id));
  const l4 = (await get(4, '/api/manutencao/os?status=')).body.list.map((w) => w.id);
  assert.ok(l4.includes(wA.id) && l4.includes(wB.id));
  assert.equal((await get(3, `/api/manutencao/os/${wB.id}`)).status, 404);
  assert.equal((await get(3, `/api/manutencao/os/${wA.id}`)).status, 200);
  assert.equal((await call(3, `/api/manutencao/os/${wB.id}/cancelar`, { method: 'POST', body: { reason: 'x' } })).status, 404);
  assert.equal((await call(3, '/api/manutencao/os', { method: 'POST', body: { vehicle_id: carB.id, kind: 'corretiva', problem: 'x' } })).status, 403);
  assert.deepEqual((await get(3, '/api/manutencao/meta')).body.vehicles.map((v) => v.id).filter((id) => [carA.id, carB.id].includes(id)), [carA.id]);
});

test('Sinistros e apólices: restrito vê só os dos carros das suas unidades', async () => {
  const cA = M.sin.createClaim(1, admin, { vehicle_id: carA.id, kind: 'avaria', description: 'Retrovisor quebrado', occurred_date: addDays(-1) });
  const cB = M.sin.createClaim(1, admin, { vehicle_id: carB.id, kind: 'avaria', description: 'Para-choque', occurred_date: addDays(-1) });
  const pB = M.sin.createPolicy(1, admin, { scope: 'veiculo', policy_number: `AP-B-${seq}`, insurer_name: 'Seg', start_date: addDays(-10), end_date: addDays(200), vehicle_ids: [carB.id] });
  const pAB = M.sin.createPolicy(1, admin, { scope: 'frota', policy_number: `AP-AB-${seq}`, insurer_name: 'Seg', start_date: addDays(-10), end_date: addDays(200), vehicle_ids: [carA.id, carB.id] });
  const l3 = (await get(3, '/api/sinistros/sinistros?status=')).body.list.map((c) => c.id);
  assert.ok(l3.includes(cA.id) && !l3.includes(cB.id));
  assert.equal((await get(3, `/api/sinistros/sinistros/${cB.id}`)).status, 404);
  assert.equal((await get(4, `/api/sinistros/sinistros/${cB.id}`)).status, 200);
  assert.equal((await call(3, '/api/sinistros/sinistros', { method: 'POST', body: { vehicle_id: carB.id, kind: 'avaria', description: 'x' } })).status, 403);
  const p3 = (await get(3, '/api/sinistros/apolices?vigencia=')).body.list.map((p) => p.id);
  assert.ok(!p3.includes(pB.id), 'apólice só de carro de outra unidade');
  assert.ok(p3.includes(pAB.id), 'apólice de frota com carro dele aparece');
  const d = (await get(3, `/api/sinistros/apolices/${pAB.id}`)).body;
  assert.deepEqual(d.vehicles.map((v) => v.id), [carA.id], 'dentro da apólice, só os carros dele');
  assert.equal((await call(3, `/api/sinistros/apolices/${pAB.id}/cancelar`, { method: 'POST', body: { reason: 'x' } })).status, 404, 'alterar exige todos os carros no escopo');
  assert.equal((await get(3, `/api/sinistros/apolices/${pB.id}`)).status, 404);
});

test('Combustível e pedágios: restrito lista, abre e lança só nos carros das suas unidades', async () => {
  M.comb.createFuel(1, admin, { vehicle_id: carA.id, date: addDays(-2), liters: '30', amount: '180,00' });
  const fB = M.comb.createFuel(1, admin, { vehicle_id: carB.id, date: addDays(-2), liters: '35', amount: '200,00' }).list[0];
  const tA = M.comb.createToll(1, admin, { vehicle_id: carA.id, date: addDays(-2), amount: '9,90' });
  const tB = M.comb.createToll(1, admin, { vehicle_id: carB.id, date: addDays(-2), amount: '8,80' });
  const f3 = (await get(3, `/api/combustivel/abastecimentos?de=${addDays(-30)}`)).body;
  assert.ok(f3.list.every((x) => x.vehicle_id === carA.id) && f3.list.length >= 1);
  assert.equal(f3.totals.fills, f3.list.filter((x) => x.status === 'ativo').length, 'totais só do escopo');
  const f4 = (await get(4, `/api/combustivel/abastecimentos?de=${addDays(-30)}`)).body;
  assert.ok(f4.list.some((x) => x.vehicle_id === carB.id));
  const t3 = (await get(3, `/api/combustivel/pedagios?de=${addDays(-30)}`)).body.list.map((x) => x.id);
  assert.ok(t3.includes(tA.id) && !t3.includes(tB.id));
  assert.equal((await get(3, `/api/combustivel/pedagios/${tB.id}`)).status, 404);
  assert.equal((await get(3, `/api/combustivel/veiculos/${carB.id}`)).status, 404);
  assert.equal((await call(3, `/api/combustivel/abastecimentos/${fB.id}/cancelar`, { method: 'POST', body: { reason: 'x' } })).status, 404);
  assert.equal((await call(3, '/api/combustivel/abastecimentos', { method: 'POST', body: { vehicle_id: carB.id, date: addDays(-1), liters: '10', amount: '60' } })).status, 403);
  assert.equal((await call(3, '/api/combustivel/pedagios', { method: 'POST', body: { plate: carB.plate, date: addDays(-1), amount: '5' } })).status, 403);
  assert.equal((await call(3, '/api/combustivel/abastecimentos', { method: 'POST', body: { vehicle_id: carA.id, date: addDays(-1), liters: '10', amount: '60' } })).status, 200);
});

test('Logística: restrito vê as entregas dos carros das suas unidades e as em que ele é o motorista', async () => {
  const lA = M.log.createLogTask(1, admin, { kind: 'entrega', date: today(), vehicle_id: carA.id });
  const lB = M.log.createLogTask(1, admin, { kind: 'retirada', date: today(), vehicle_id: carB.id });
  const lMot = M.log.createLogTask(1, admin, { kind: 'entrega', date: today(), vehicle_id: carB.id, driver_kind: 'usuario', driver_user_id: 3 });
  const l3 = (await get(3, `/api/logistica/agenda?from=${addDays(-1)}&days=7`)).body.list.map((x) => x.id);
  assert.ok(l3.includes(lA.id), 'carro da unidade dele');
  assert.ok(!l3.includes(lB.id), 'carro de outra unidade');
  assert.ok(l3.includes(lMot.id), 'ele é o motorista');
  assert.equal((await get(3, `/api/logistica/tarefas/${lB.id}`)).status, 404);
  assert.equal((await get(3, `/api/logistica/tarefas/${lMot.id}`)).status, 200);
  const l4 = (await get(4, `/api/logistica/agenda?from=${addDays(-1)}&days=7`)).body.list.map((x) => x.id);
  assert.ok(l4.includes(lB.id));
  assert.equal((await call(3, '/api/logistica/tarefas', { method: 'POST', body: { kind: 'entrega', date: today(), vehicle_id: carB.id } })).status, 403);
  assert.equal((await call(3, '/api/logistica/tarefas', { method: 'POST', body: { kind: 'entrega', date: today() } })).status, 403, 'restrito agenda sempre com carro dele');
});

test('Multas: restrito vê e lança só as dos carros das suas unidades', async () => {
  const mA = M.multas.createFine(1, admin, { plate: carA.plate, infraction_date: addDays(-5), ait: `AIT-A-${seq}` });
  const mB = M.multas.createFine(1, admin, { plate: carB.plate, infraction_date: addDays(-5), ait: `AIT-B-${seq}` });
  const l3 = (await get(3, '/api/frota/multas')).body.list.map((x) => x.id);
  assert.ok(l3.includes(mA.id) && !l3.includes(mB.id));
  assert.equal((await get(3, `/api/frota/multas/${mB.id}`)).status, 404);
  assert.equal((await get(4, `/api/frota/multas/${mB.id}`)).status, 200);
  assert.equal((await call(3, '/api/frota/multas', { method: 'POST', body: { plate: carB.plate, infraction_date: addDays(-2) } })).status, 403);
  assert.equal((await get(3, `/api/frota/multas/quem?plate=${carB.plate}&date=${addDays(-2)}`)).body.use, null);
});

test('desmarcar o restrito: volta a ver tudo (auditado); restrito sem unidade não vê carro nenhum', async () => {
  M.emp.setUserRestricted(1, gestor, 3, false);
  assert.equal(M.emp.unitScope(restrito.user, 1), null);
  assert.ok((await get(3, '/api/frota/veiculos')).body.list.some((v) => v.id === carB.id));
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'unidade.usuario_liberado' AND entity_id = '3'").get());
  // restrito numa unidade desativada (ou sem unidade): lista vazia
  M.emp.setUserRestricted(1, gestor, 4, true);
  M.emp.updateUnit(1, admin, UA.id, { active: false });
  assert.deepEqual(M.emp.unitScope(livre.user, 1), []);
  assert.equal((await get(4, '/api/frota/veiculos')).body.list.length, 0);
  M.emp.updateUnit(1, admin, UA.id, { active: true });
  M.emp.setUserRestricted(1, gestor, 4, false);
  assert.ok((await get(4, '/api/frota/veiculos')).body.list.length >= 3);
});
