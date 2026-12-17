// Painel do gestor por unidade (M07, regra em src/core/escopo.js; painel em src/lion/dashboard.js).
// Para o funcionário restrito às suas unidades, os cartões que vêm de dados com unidade (frota e multas,
// OS, sinistros, combustível e pedágio, entregas e retiradas, Financeiro, caixa, faturamento, RH e compras)
// contam só as unidades dele. Administrador e não restritos: números idênticos aos de antes (escopo null).
// Cartões sem unidade (reservas, conversas, tarefas por setor...) continuam somando a empresa.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-painel-unidade-'));
let db, M, server, base;
const PERMS = JSON.stringify(['painel.ver', 'frota.ver', 'frota.editar', 'financeiro.ver', 'financeiro.editar', 'faturamento.ver', 'faturamento.emitir',
  'rh.ver', 'rh.gerenciar', 'estoque.ver', 'compras.solicitar', 'compras.gerenciar', 'manutencao.ver', 'manutencao.editar', 'sinistros.ver', 'sinistros.editar',
  'combustivel.ver', 'combustivel.editar', 'logistica.ver', 'logistica.gerenciar']);
const U = (id, role = 'agent', permissions = PERMS) => ({ type: 'user', user: { id, name: `U${id}`, role, company_id: 1, permissions } });
const admin = U(1, 'admin', '[]');
const gestor = U(2, 'agent', '["empresas.gerenciar"]');
const restrito = U(3);
const livre = U(4);
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (n) => new Date(Date.parse(`${today()}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const semHora = (d) => { const { gerado_em, ...resto } = d; return resto; };

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  M = {
    emp: await import('../src/empresas.js'),
    escopo: await import('../src/core/escopo.js'),
    frota: await import('../src/frota/store.js'),
    multas: await import('../src/frota/multas.js'),
    os: await import('../src/frota/ordens.js'),
    sin: await import('../src/frota/sinistros.js'),
    comb: await import('../src/frota/combustivel.js'),
    log: await import('../src/frota/logistica.js'),
    caixa: await import('../src/caixa.js'),
    fin: await import('../src/financeiro.js'),
    fat: await import('../src/faturamento.js'),
    rh: await import('../src/rh.js'),
    compras: await import('../src/compras.js'),
    dash: await import('../src/lion/dashboard.js'),
    routes: await import('../src/lion/routes.js'),
  };
  for (const [id, role] of [[1, 'admin'], [2, 'agent'], [3, 'agent'], [4, 'agent']]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, 1, ?)")
      .run(id, `U${id}`, `u${id}`, role, id === 1 ? '[]' : PERMS);
  }
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 3: restrito.user, 4: livre.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/lion', M.routes.lionRouter({ auth, sendText: async () => {}, recordOutgoing: () => {} }));
  app.use('/api/logistica', M.log.logisticaRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const painel = async (user) => {
  const r = await fetch(`${base}/api/lion/dashboard?period=30d`, { headers: { 'x-user': String(user) } });
  assert.equal(r.status, 200);
  return r.json();
};

let UA, UB, carA, carB, antes;
test('preparação: unidades A e B com um carro cada e registros dos dois lados em todos os módulos com unidade', () => {
  UA = M.emp.createUnit(1, admin, { name: 'Cuiabá', code: 'CBA', user_ids: [3, 4] });
  UB = M.emp.createUnit(1, admin, { name: 'Rondonópolis', code: 'ROO' });
  carA = M.frota.createVehicle(1, admin, { plate: 'PNL1A11', brand: 'VW', model: 'Gol', km: 100, unit_id: UA.id });
  carB = M.frota.createVehicle(1, admin, { plate: 'PNL2B22', brand: 'Fiat', model: 'Argo', km: 100, unit_id: UB.id });
  M.frota.createVehicle(1, admin, { plate: 'PNL3C33', brand: 'Fiat', model: 'Mobi', km: 100 }); // sem unidade
  // multas com prazo de indicação em até 7 dias
  for (const [v, n] of [[carA, 1], [carB, 2]]) {
    const f = M.multas.createFine(1, admin, { plate: v.plate, infraction_date: addDays(-5), ait: `AIT-PNL-${n}` });
    db.prepare('UPDATE fleet_fines SET indication_due = ? WHERE id = ?').run(addDays(3), f.id);
  }
  M.multas.createFine(1, admin, { plate: carB.plate, infraction_date: addDays(-4), ait: 'AIT-PNL-3' });
  db.prepare("UPDATE fleet_fines SET indication_due = ? WHERE ait = 'AIT-PNL-3'").run(addDays(2));
  // OS, sinistros e apólices
  M.os.createOrder(1, admin, { vehicle_id: carA.id, kind: 'corretiva', problem: 'Pneu furado' });
  M.os.createOrder(1, admin, { vehicle_id: carB.id, kind: 'corretiva', problem: 'Bateria' });
  M.os.createOrder(1, admin, { vehicle_id: carB.id, kind: 'corretiva', problem: 'Freio' });
  M.sin.createClaim(1, admin, { vehicle_id: carA.id, kind: 'avaria', description: 'Retrovisor quebrado', occurred_date: addDays(-1) });
  M.sin.createClaim(1, admin, { vehicle_id: carB.id, kind: 'avaria', description: 'Para-choque amassado', occurred_date: addDays(-1) });
  M.sin.createClaim(1, admin, { vehicle_id: carB.id, kind: 'avaria', description: 'Farol quebrado', occurred_date: addDays(-1) });
  M.sin.createPolicy(1, admin, { scope: 'veiculo', policy_number: 'AP-PNL-B', insurer_name: 'Seg', start_date: addDays(-10), end_date: addDays(200), vehicle_ids: [carB.id] });
  M.sin.createPolicy(1, admin, { scope: 'frota', policy_number: 'AP-PNL-AB', insurer_name: 'Seg', start_date: addDays(-10), end_date: addDays(200), vehicle_ids: [carA.id, carB.id] });
  // combustível, pedágio e logística de hoje
  M.comb.createFuel(1, admin, { vehicle_id: carA.id, date: today(), liters: '30', amount: '180,00' });
  M.comb.createFuel(1, admin, { vehicle_id: carB.id, date: today(), liters: '35', amount: '200,00' });
  M.comb.createToll(1, admin, { vehicle_id: carA.id, date: today(), amount: '9,90' });
  M.comb.createToll(1, admin, { vehicle_id: carB.id, date: today(), amount: '8,80' });
  M.log.createLogTask(1, admin, { kind: 'entrega', date: today(), vehicle_id: carA.id });
  M.log.createLogTask(1, admin, { kind: 'retirada', date: today(), vehicle_id: carB.id });
  M.log.createLogTask(1, admin, { kind: 'retirada', date: today(), vehicle_id: carB.id, driver_kind: 'usuario', driver_user_id: 3 }); // ele é o motorista
  M.log.createLogTask(1, admin, { kind: 'entrega', date: today(), vehicle_id: carB.id });
  // Financeiro, caixa e faturamento
  const base1 = { audience: 'cliente', doc: '529.982.247-25', amount: '100,00', due_date: '2099-12-31' };
  M.fin.createEntry(1, admin, { ...base1, description: 'Locação A', unit_id: UA.id });
  M.fin.createEntry(1, admin, { ...base1, description: 'Locação B', unit_id: UB.id, amount: '300,00' });
  M.fin.createEntry(1, admin, { ...base1, description: 'Sem unidade', amount: '50,00' });
  M.caixa.createAccount(1, admin, { name: 'Caixa Cuiabá', type: 'caixa', unit_id: UA.id, opening_balance: '100,00' });
  M.caixa.createAccount(1, admin, { name: 'Caixa Rondonópolis', type: 'caixa', unit_id: UB.id, opening_balance: '200,00' });
  M.caixa.createAccount(1, admin, { name: 'Banco matriz', type: 'conta_corrente', opening_balance: '300,00' });
  const inv = (extra) => M.fat.issueInvoice(1, admin, { customer_doc: '529.982.247-25', customer_name: 'Cliente Painel', due_date: '2099-12-31', items: [{ description: 'Diária', qty: 1, unit: '150,00' }], ...extra });
  inv({ unit_id: UA.id }); inv({ unit_id: UB.id }); inv({ plate: carB.plate }); inv({});
  // RH e compras
  M.rh.createEmployee(1, admin, { name: 'Ana da Silva', admission_date: '2023-01-10', unit_id: UA.id });
  M.rh.createEmployee(1, admin, { name: 'Bruno Souza', admission_date: '2023-01-10', unit_id: UB.id });
  M.rh.createEmployee(1, admin, { name: 'Carla Lima', admission_date: '2023-01-10' });
  M.compras.createPurchase(1, admin, { title: 'Filtros Cuiabá', unit_id: UA.id, items: [{ description: 'Filtro', qty: '2' }] });
  M.compras.createPurchase(1, admin, { title: 'Pneus Rondonópolis', unit_id: UB.id, items: [{ description: 'Pneu', qty: '4' }] });
  M.compras.createPurchase(1, admin, { title: 'Papel', items: [{ description: 'Papel', qty: '1' }] });
  // Painel como era antes de alguém ser restrito (ninguém tem escopo ainda)
  antes = M.dash.dashboard(1, { period: '30d' });
  assert.equal(antes.escopo, null);
});

test('administrador e não restrito: o Painel fica idêntico ao de antes (mesmos números de todos os cartões)', async () => {
  M.emp.setUserRestricted(1, gestor, 3, true);
  assert.deepEqual(M.escopo.unitScope(restrito.user, 1), [UA.id]);
  assert.equal(M.escopo.unitScope(livre.user, 1), null);
  const doAdmin = await painel(1);
  const doLivre = await painel(4);
  assert.deepEqual(semHora(doAdmin), semHora(antes), 'admin pela rota = painel sem escopo');
  assert.deepEqual(semHora(doLivre), semHora(antes), 'não restrito = painel sem escopo');
  assert.equal(doAdmin.escopo, null);
  // e "antes" bate com os resumos de cada módulo chamados sem escopo (a empresa toda)
  const o = antes.operacao;
  assert.deepEqual(o.frota, M.frota.fleetSummary(1));
  assert.deepEqual(o.ordens_servico, M.os.companySummary(1));
  assert.deepEqual(o.seguros, M.sin.companySummary(1));
  assert.deepEqual(o.financeiro, M.fin.summary(1));
  assert.deepEqual(o.caixa, M.caixa.companySummary(1));
  assert.deepEqual(o.faturamento, M.fat.companySummary(1));
  assert.deepEqual(o.rh, M.rh.companySummary(1));
  assert.deepEqual(o.compras_estoque, M.compras.companySummary(1));
  assert.deepEqual(o.combustivel_logistica, { ...M.comb.companySummary(1), ...M.log.companySummary(1) });
  assert.equal(o.frota.total, 3);
  assert.equal(o.frota.multas_prazo, 3);
  assert.equal(o.ordens_servico.abertas, 3);
  assert.equal(o.seguros.sinistros_abertos, 3);
  assert.equal(o.combustivel_logistica.abastecimentos_mes, 2);
  assert.equal(o.combustivel_logistica.entregas_hoje + o.combustivel_logistica.retiradas_hoje, 4);
  assert.equal(o.financeiro.a_receber, 3 + 4, '3 lançamentos + 4 cobranças das faturas');
  assert.equal(o.caixa.contas, 3);
  assert.equal(o.faturamento.faturas, 4);
  assert.equal(o.rh.colaboradores_ativos, 3);
  assert.equal(o.compras_estoque.requisicoes_abertas, 3);
});

test('restrito: os cartões com unidade contam só a unidade dele; a etiqueta traz as unidades', async () => {
  const d = await painel(3);
  assert.deepEqual(d.escopo, { restrito: true, unidades: [{ id: UA.id, name: 'Cuiabá', code: 'CBA' }] });
  const o = d.operacao;
  // frota e multas
  assert.equal(o.frota.total, 1);
  assert.equal(o.frota.multas_prazo, 1);
  // OS e sinistros (apólice conta se cobre ao menos um carro dele)
  assert.equal(o.ordens_servico.abertas, 1);
  assert.equal(o.seguros.sinistros_abertos, 1);
  assert.equal(o.seguros.apolices_vigentes, 1, 'só a apólice de frota que cobre o carro A');
  // combustível, pedágio e logística (as do carro dele e aquela em que ele é o motorista)
  const cl = o.combustivel_logistica;
  assert.equal(cl.abastecimentos_mes, 1);
  assert.equal(cl.combustivel_mes_cents, 18000);
  assert.equal(cl.pedagios_mes, 1);
  assert.equal(cl.entregas_hoje, 1);
  assert.equal(cl.retiradas_hoje, 1, 'a retirada do carro B em que ele é o motorista');
  // Financeiro: o lançamento da unidade A e a cobrança da fatura da unidade A
  assert.equal(o.financeiro.a_receber, 2);
  assert.equal(o.financeiro.a_receber_cents, 10000 + 15000);
  // caixa: só a conta da unidade A
  assert.equal(o.caixa.contas, 1);
  assert.equal(o.caixa.saldo_cents, 10000);
  // faturamento: só a fatura da unidade A (a da placa do carro B e a sem unidade ficam de fora)
  assert.equal(o.faturamento.faturas, 1);
  assert.equal(o.faturamento.a_receber, 1);
  // RH e compras
  assert.equal(o.rh.colaboradores_ativos, 1);
  assert.equal(o.compras_estoque.requisicoes_abertas, 1);
  // o mesmo que os resumos de cada módulo com o escopo dele
  const sc = [UA.id];
  assert.deepEqual(o.frota, M.frota.fleetSummary(1, sc));
  assert.deepEqual(o.financeiro, M.fin.summary(1, { scope: sc }));
  assert.deepEqual(o.rh, M.rh.companySummary(1, sc));
  assert.deepEqual(o.compras_estoque, M.compras.companySummary(1, sc));
  // cartões sem unidade continuam iguais aos da empresa
  assert.deepEqual(d.atual, antes.atual);
  assert.deepEqual(d.agora, antes.agora);
  assert.deepEqual(o.site, antes.operacao.site);
  assert.deepEqual(o.tarefas, antes.operacao.tarefas);
  assert.deepEqual(o.empresas, antes.operacao.empresas);
});

test('restrito: os resumos das abas de OS, sinistros e combustível também ficam por unidade', () => {
  assert.equal(M.os.summary(1, restrito).abertas, 1);
  assert.equal(M.os.summary(1, livre).abertas, 3);
  assert.equal(M.sin.summary(1, restrito).sinistros_abertos, 1);
  assert.equal(M.sin.summary(1, livre).sinistros_abertos, 3);
  assert.equal(M.comb.companySummary(1, [UA.id]).abastecimentos_mes, 1);
  assert.equal(M.comb.companySummary(1, []).abastecimentos_mes, 0, 'restrito sem unidade ativa não conta nada');
});

test('restrito sem nenhuma unidade ativa: cartões com unidade zerados, etiqueta vazia', async () => {
  db.prepare('UPDATE units SET active = 0 WHERE id = ?').run(UA.id); // unidade desativada deixa de contar
  try {
    const d = await painel(3);
    assert.deepEqual(d.escopo, { restrito: true, unidades: [] });
    assert.equal(d.operacao.frota.total, 0);
    assert.equal(d.operacao.ordens_servico.abertas, 0);
    assert.equal(d.operacao.caixa.contas, 0);
    assert.equal(d.operacao.faturamento.faturas, 0);
    assert.equal(d.operacao.combustivel_logistica.entregas_hoje, 0);
    assert.equal(d.operacao.combustivel_logistica.retiradas_hoje, 1, 'continua vendo a entrega em que é o motorista');
  } finally {
    db.prepare('UPDATE units SET active = 1 WHERE id = ?').run(UA.id);
  }
});

test('restrito: o resumo da aba Entregas e retiradas conta por unidade (carros dele + entregas em que é o motorista)', async () => {
  // uma atrasada de cada lado e uma em rota no carro B
  M.log.createLogTask(1, admin, { kind: 'entrega', date: addDays(-2), vehicle_id: carA.id });
  M.log.createLogTask(1, admin, { kind: 'entrega', date: addDays(-2), vehicle_id: carB.id });
  const rota = M.log.createLogTask(1, admin, { kind: 'retirada', date: addDays(1), vehicle_id: carB.id });
  M.log.moveLogTask(1, admin, rota.id, { status: 'em_rota' });
  const resumo = async (user) => {
    const r = await fetch(`${base}/api/logistica/resumo`, { headers: { 'x-user': String(user) } });
    assert.equal(r.status, 200);
    return r.json();
  };
  const empresa = M.log.companySummary(1);
  assert.deepEqual(empresa, { entregas_hoje: 2, retiradas_hoje: 2, concluidas_hoje: 0, em_rota: 1, atrasadas: 2 });
  assert.deepEqual(await resumo(1), empresa, 'administrador: a empresa toda, como antes');
  assert.deepEqual(await resumo(4), empresa, 'não restrito: a empresa toda, como antes');
  assert.deepEqual(M.log.companySummary(1, null, 3), empresa, 'escopo null ignora o motorista');
  const dele = await resumo(3);
  assert.deepEqual(dele, { entregas_hoje: 1, retiradas_hoje: 1, concluidas_hoje: 0, em_rota: 0, atrasadas: 1 });
  assert.deepEqual(dele, M.log.companySummary(1, [UA.id], 3));
  // a mesma regra da lista (agenda) dele
  const ag = M.log.listLog(1, restrito, {});
  assert.equal(ag.list.filter((x) => x.date === today() && x.status !== 'cancelada').length, dele.entregas_hoje + dele.retiradas_hoje);
  assert.equal(ag.list.filter((x) => x.late).length, dele.atrasadas);
  // o Painel usa a mesma função
  const d = await painel(3);
  for (const k of Object.keys(dele)) assert.equal(d.operacao.combustivel_logistica[k], dele[k], k);
  // sem unidade ativa: só a tarefa em que é o motorista
  assert.deepEqual(M.log.companySummary(1, [], 3), { entregas_hoje: 0, retiradas_hoje: 1, concluidas_hoje: 0, em_rota: 0, atrasadas: 0 });
  assert.deepEqual(M.log.companySummary(1, [], null), { entregas_hoje: 0, retiradas_hoje: 0, concluidas_hoje: 0, em_rota: 0, atrasadas: 0 });
});
