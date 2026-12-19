// Frente SAL FLEET + DRIVER, rodada 2 (migração 101): checklist de vistoria configurável por empresa (compatível com
// as vistorias antigas), checklist de retirada pelo celular do motorista (vistoria de saída para conferência da
// equipe, nunca fecha nada sozinha), pneus (posição, sulco, rodízio, recapagem, custo por km), recall por carro e
// garantia de peças/serviços por OS com alerta quando o defeito volta. Permissões, isolamento entre empresas, Lion
// barrado e rotas HTTP. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-fcuidados-'));
let db, f, vi, pn, rc, ga, ordens, portais, crm, perms, server, base, proutes;
const sent = [];
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const frotista = U(2, 'agent', 1, '["frota.editar"]');
const oficina = U(3, 'agent', 1, '["manutencao.ver","manutencao.editar","frota.editar"]');
const atendente = U(4); // só o padrão: vê a frota
const outra = U(5, 'admin', 2);
const lion = { type: 'lion' };
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 7)]);
const day = (n = 0) => new Date(Date.now() - 4 * 3600 * 1000 + n * 86400000).toISOString().slice(0, 10);
const CPF_D = '12345678909';
const CNPJ_A = '11222333000181';

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  f = await import('../src/frota/store.js');
  vi = await import('../src/frota/vistoria.js');
  pn = await import('../src/frota/pneus.js');
  rc = await import('../src/frota/recall.js');
  ga = await import('../src/frota/garantia.js');
  ordens = await import('../src/frota/ordens.js');
  portais = await import('../src/portal/portais.js');
  crm = await import('../src/crm/customers.js');
  perms = await import('../src/core/permissions.js');
  const { frotaRouter } = await import('../src/frota/routes.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `fc${id}`, c);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: frotista.user, 3: oficina.user, 4: atendente.user, 5: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/frota', frotaRouter({ auth }));
  const pstore = await import('../src/portal/store.js');
  proutes = await import('../src/portal/routes.js');
  pstore.setNotifier({ whatsapp: async (phone, text) => { sent.push({ phone, text }); }, staff: () => {} });
  proutes.mountPortal(app);
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body && !(opts.body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) } });
let seq = 0;
const carro = (cid = 1, extra = {}) => { seq += 1; return f.createVehicle(cid, cid === 1 ? admin : outra, { plate: `FCU${seq % 10}B${String(seq).padStart(2, '0')}`, brand: 'Fiat', model: 'Argo', version: '1.0', year: 2022, km: 20000, ...extra }); };
const file = (buf = JPG) => ({ buffer: buf, originalname: 'foto.jpg' });

test('permissão frota.checklist existe, é só de pessoas e não vem no padrão', () => {
  assert.ok(perms.PERMISSIONS['frota.checklist']);
  assert.ok(perms.HUMAN_ONLY.has('frota.checklist'));
  assert.equal(perms.can(lion, 'frota.checklist'), false);
  assert.equal(perms.can(frotista, 'frota.checklist'), false);
  assert.equal(perms.can(admin, 'frota.checklist'), true);
});

test('checklist configurável: padrão inicial, itens novos, inativos, obrigatórios e vistorias antigas continuam legíveis', () => {
  const v = carro();
  // vistoria antiga, com o checklist padrão
  const old = vi.createInspection(1, frotista, v.id, { kind: 'avulsa', items: JSON.stringify({ lataria: { s: 'avaria', n: 'risco porta' }, estepe: 'ok' }) });
  assert.equal(old.items.find((i) => i.k === 'lataria').label, vi.ITEMS.lataria);
  let ck = vi.checklistOf(1);
  assert.equal(ck.custom, false);
  assert.equal(ck.items.length, Object.keys(vi.ITEMS).length);
  assert.throws(() => vi.saveChecklist(1, frotista, ck.items), { code: 'SEM_PERMISSAO' });
  assert.throws(() => vi.saveChecklist(1, lion, ck.items), { code: 'SEM_PERMISSAO' });
  // renomeia lataria, tira estepe, acrescenta "Extintor" obrigatório e "Adesivo da empresa" só para a equipe
  const items = ck.items.filter((i) => i.k !== 'estepe').map((i) => (i.k === 'lataria' ? { ...i, label: 'Carroceria' } : i));
  items.push({ label: 'Extintor', required: true }, { label: 'Adesivo da empresa', for_driver: false });
  ck = vi.saveChecklist(1, admin, items);
  assert.equal(ck.custom, true);
  assert.equal(ck.items.find((i) => i.k === 'estepe').active, false); // nada é apagado
  const ext = ck.items.find((i) => i.label === 'Extintor');
  assert.equal(ext.k, 'extintor');
  assert.equal(ext.required, true);
  assert.ok(!vi.activeItems(1, { forDriver: true }).adesivo_da_empresa);
  assert.ok(vi.activeItems(1).adesivo_da_empresa);
  assert.equal(vi.activeItems(2).lataria, vi.ITEMS.lataria, 'outra empresa continua com o padrão');
  // vistoria antiga mantém o nome do momento? (não tinha "l": mostra o nome atual da mesma chave)
  assert.equal(vi.getInspection(1, old.id).items.find((i) => i.k === 'estepe').label, vi.ITEMS.estepe);
  // obrigatório
  assert.throws(() => vi.createInspection(1, frotista, v.id, { kind: 'avulsa', items: JSON.stringify({ lataria: 'ok' }) }), { code: 'ITEM_OBRIGATORIO' });
  const nova = vi.createInspection(1, frotista, v.id, { kind: 'avulsa', items: JSON.stringify({ lataria: 'ok', extintor: { s: 'falta' }, estepe: 'ok' }) });
  assert.equal(nova.items.find((i) => i.k === 'lataria').label, 'Carroceria');
  assert.ok(!nova.items.some((i) => i.k === 'estepe'), 'item inativo não entra em vistoria nova');
  // compara com a anterior incluindo o item novo
  assert.ok(nova.comparison.changes.some((c) => c.k === 'extintor' && c.worse));
  assert.ok(nova.comparison.changes.some((c) => c.k === 'lataria' && !c.worse));
  // renomear de novo não muda o nome gravado na vistoria
  vi.saveChecklist(1, admin, vi.checklistOf(1).items.filter((i) => i.active).map((i) => (i.k === 'lataria' ? { ...i, label: 'Lataria e para-choques' } : i)));
  assert.equal(vi.getInspection(1, nova.id).items.find((i) => i.k === 'lataria').label, 'Carroceria');
  assert.throws(() => vi.saveChecklist(1, admin, [{ label: 'A' }, { label: 'a' }]), { code: 'ITEM_REPETIDO' });
});

test('motorista: checklist de retirada pelo celular vira vistoria de saída pendente; equipe confere; nada fecha sozinho', () => {
  const v = carro();
  const cust = crm.createCustomer(1, admin, { name: 'Alfa Transportes Ltda', type: 'pj', doc: CNPJ_A, phone: '65911110000' }).id;
  const t = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO portal_profiles (company_id, kind, customer_id, active, created_at, updated_at) VALUES (1, 'frota', ?, 1, ?, ?)").run(cust, t, t);
  f.startUse(1, admin, v.id, { customer_name: 'Alfa Transportes', doc: CNPJ_A, start_date: day(-1), end_date: day(30), km_out: 20000 });
  const drv = Number(db.prepare("INSERT INTO customer_drivers (company_id, customer_id, name, cpf, phone, active, portal_access, vehicle_id, created_at) VALUES (1, ?, 'Davi Motorista', ?, '65988887777', 1, 1, ?, ?)").run(cust, CPF_D, v.id, t).lastInsertRowid);
  const acc = { id: 9001, audience: 'cliente', doc: CPF_D, name: 'Davi' };
  const view = portais.driverView(acc);
  assert.ok(view.checklist.items.extintor, 'checklist do motorista vem da empresa');
  assert.ok(!view.checklist.items.adesivo_da_empresa, 'item só da equipe não aparece para o motorista');
  assert.equal(view.assignments[0].checkout_pending, false);
  const all = Object.fromEntries(Object.keys(view.checklist.items).map((k) => [k, { s: 'ok' }]));
  assert.throws(() => portais.driverChecklist(acc, { km: '20100', fuel: 8, items: JSON.stringify({ lataria: 'ok', extintor: 'ok' }) }), { code: 'CHECKLIST_INCOMPLETO' });
  assert.throws(() => portais.driverChecklist(acc, { fuel: 8, items: JSON.stringify(all) }), { code: 'KM_INVALIDO' });
  all.vidros = { s: 'avaria', n: 'trinca no para-brisa' };
  const r = portais.driverChecklist(acc, { km: '20.150', fuel: '6', items: JSON.stringify(all), positions: JSON.stringify(['frente']) }, [file()]);
  assert.equal(r.photos, 1);
  const ins = db.prepare("SELECT * FROM fleet_inspections WHERE source = 'motorista' AND driver_id = ?").get(drv);
  assert.equal(ins.kind, 'saida');
  assert.equal(ins.review_status, 'pendente');
  assert.equal(ins.use_id, db.prepare('SELECT id FROM fleet_uses WHERE vehicle_id = ? AND returned_at IS NULL').pluck().get(v.id));
  assert.equal(ins.created_by, null);
  assert.equal(db.prepare('SELECT km FROM fleet_vehicles WHERE id = ?').pluck().get(v.id), 20000, 'km do carro só muda depois da conferência');
  assert.equal(db.prepare('SELECT returned_at FROM fleet_uses WHERE vehicle_id = ?').pluck().get(v.id), null, 'não fecha a saída');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'portal.motorista_checklist' AND entity_id = ?").get(String(ins.id)));
  assert.throws(() => portais.driverChecklist(acc, { km: '20150', fuel: 6, items: JSON.stringify(all) }), { code: 'JA_ENVIADO' });
  assert.equal(portais.driverView(acc).assignments[0].checkout_pending, true);
  assert.ok(portais.driverView(acc).assignments[0].inspections.some((i) => i.by_driver && /Aguardando/.test(i.review)));
  // pendência do carro e fila da equipe
  assert.ok(f.listVehicles(1).find((x) => x.id === v.id).alerts.some((a) => a.kind === 'vistoria'));
  assert.ok(vi.pendingDriverInspections(1).some((x) => x.id === ins.id && x.problems === 1 && x.driver_name === 'Davi Motorista'));
  assert.equal(vi.pendingDriverInspections(2).length, 0);
  // conferência: Lion e atendente não; divergente pede motivo; outra empresa não acha
  assert.throws(() => vi.reviewDriverInspection(1, lion, ins.id, { result: 'conferida' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => vi.reviewDriverInspection(1, atendente, ins.id, { result: 'conferida' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => vi.reviewDriverInspection(2, outra, ins.id, { result: 'conferida' }), { code: 'NAO_ENCONTRADA' });
  assert.throws(() => vi.reviewDriverInspection(1, frotista, ins.id, { result: 'divergente' }), { code: 'MOTIVO_OBRIGATORIO' });
  const ok = vi.reviewDriverInspection(1, frotista, ins.id, { result: 'conferida' });
  assert.equal(ok.review_status, 'conferida');
  assert.equal(db.prepare('SELECT km FROM fleet_vehicles WHERE id = ?').pluck().get(v.id), 20150);
  assert.throws(() => vi.reviewDriverInspection(1, frotista, ins.id, { result: 'conferida' }), { code: 'JA_CONFERIDA' });
  assert.ok(!f.listVehicles(1).find((x) => x.id === v.id).alerts.some((a) => a.kind === 'vistoria'));
  // sem acesso liberado, nada
  db.prepare('UPDATE customer_drivers SET portal_access = 0 WHERE id = ?').run(drv);
  assert.throws(() => portais.driverChecklist(acc, { km: '1', fuel: 1, items: '{}' }), { code: 'SEM_PERFIL' });
});

test('pneus: cadastro, posição, sulco no limite legal, rodízio, recapagem e custo por km', () => {
  const v = carro(1, { km: 10000 });
  assert.throws(() => pn.createTire(1, atendente, { code: 'P1' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => pn.createTire(1, lion, { code: 'P1' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => pn.createTire(1, frotista, { code: 'P1', tread_min_mm: '1,0' }), { code: 'LIMITE_ABAIXO_DO_LEGAL' });
  const a = pn.createTire(1, frotista, { code: 'P1', brand: 'Pirelli', model: 'Cinturato', size: '175/70 R14', purchase: '400,00', tread_new_mm: '8', vehicle_id: v.id, position: 'de', km: '10000' });
  assert.equal(a.status, 'montado');
  assert.equal(a.tread_min_mm, 1.6);
  assert.throws(() => pn.createTire(1, frotista, { code: 'p1' }), { code: 'CODIGO_REPETIDO' });
  const b = pn.createTire(1, frotista, { code: 'P2', brand: 'Pirelli', model: 'Cinturato', size: '175/70 R14', purchase: 400, tread_new_mm: 8 });
  assert.throws(() => pn.mountTire(1, frotista, b.id, { vehicle_id: v.id, position: 'de', km: 10000 }), { code: 'POSICAO_OCUPADA' });
  pn.mountTire(1, frotista, b.id, { vehicle_id: v.id, position: 'dd', km: 10000 });
  // rodou 20.000 km: sulco 5 mm → desgaste 0,15 mm/1000 km; ainda roda (5-1,6)/0,15 ≈ 22.667 km
  let x = pn.measure(1, frotista, a.id, { tread_mm: '5', km: '30000' });
  assert.equal(x.km, 20000);
  assert.equal(x.wear_um_per_1000km, 150);
  assert.equal(x.km_left, 22667);
  assert.equal(x.cost_per_km_cents, 2); // R$ 400 / 20.000 km = R$ 0,02
  assert.equal(x.level, 'ok');
  x = pn.measure(1, frotista, a.id, { tread_mm: '2,4', km: '40000' });
  assert.equal(x.level, 'proximo');
  x = pn.measure(1, frotista, a.id, { tread_mm: '1,6', km: '45000' });
  assert.equal(x.level, 'vencido');
  const al = f.listVehicles(1).find((y) => y.id === v.id).alerts;
  assert.ok(al.some((y) => y.kind === 'pneu' && y.level === 'vencido' && /P1/.test(y.text)));
  // rodízio: troca as dianteiras
  assert.throws(() => pn.rotate(1, frotista, v.id, { km: 45000, moves: [{ tire_id: a.id, position: 'dd' }] }), { code: 'POSICAO_REPETIDA' });
  const r = pn.rotate(1, frotista, v.id, { km: 45000, moves: [{ tire_id: a.id, position: 'dd' }, { tire_id: b.id, position: 'de' }] });
  assert.equal(r.slots.find((s) => s.position === 'dd').tire.code, 'P1');
  // desmonta P1 para a recapagem, volta com custo, monta de novo
  assert.throws(() => pn.removeTire(1, frotista, a.id, { km: 9000 }), { code: 'KM_INVALIDO' });
  x = pn.removeTire(1, frotista, a.id, { km: 45000, dest: 'recapagem', supplier_name: 'Recap MT' });
  assert.equal(x.status, 'recapagem');
  assert.equal(x.km, 35000);
  assert.throws(() => pn.returnRecap(1, frotista, a.id, { cost: '150', tread_mm: '1,5' }), { code: 'SULCO_INVALIDO' });
  x = pn.returnRecap(1, frotista, a.id, { cost: '150,00', tread_mm: '7' });
  assert.equal(x.life, 1);
  assert.equal(x.status, 'estoque');
  assert.equal(x.total_cost_cents, 55000);
  assert.equal(x.cost_per_km_cents, Math.round((55000 / 35000) * 10000) / 10000);
  assert.ok(x.moves.some((m) => m.action === 'recapagem_retorno' && m.cost_cents === 15000));
  assert.throws(() => pn.discard(1, frotista, a.id, {}), { code: 'MOTIVO_OBRIGATORIO' });
  // relatório por marca/modelo
  const rep = pn.costReport(1, atendente);
  assert.ok(rep.list.some((g) => g.brand === 'Pirelli' && g.tires >= 1));
  // outra empresa não vê
  assert.throws(() => pn.tireDetail(2, outra, a.id), { code: 'NAO_ENCONTRADO' });
  assert.equal(pn.listTires(2, outra).list.length, 0);
});

test('recall: campanha por marca/modelo/ano ou chassi, situação por carro e pendência', () => {
  const v1 = carro(1, { brand: 'Jeep', model: 'Renegade', year: 2021, chassis: '9BWZZZ377VT004251' });
  const v2 = carro(1, { brand: 'Jeep', model: 'Renegade', year: 2018, chassis: '9BWZZZ377VT000001' });
  const v3 = carro(1, { brand: 'Jeep', model: 'Compass', year: 2021 });
  carro(2, { brand: 'Jeep', model: 'Renegade', year: 2021 });
  assert.throws(() => rc.saveRecall(1, atendente, null, { title: 'X', brand: 'Jeep' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => rc.saveRecall(1, lion, null, { title: 'X', brand: 'Jeep' }), { code: 'SEM_PERMISSAO' });
  const r = rc.saveRecall(1, frotista, null, { title: 'Airbag do passageiro', brand: 'jeep', model: 'renegade', year_from: 2020, year_to: 2022, campaign_code: 'CAMP-01', source: 'https://exemplo.gov.br/aviso' });
  assert.equal(r.added, 1);
  assert.deepEqual(r.cars.map((c) => c.vehicle_id), [v1.id]);
  assert.ok(f.listVehicles(1).find((x) => x.id === v1.id).alerts.some((a) => a.kind === 'recall' && a.level === 'vencido'));
  // por chassi: só o da lista (prefixo), mesmo fora dos anos
  const rch = rc.saveRecall(1, frotista, null, { title: 'Bomba de combustível', brand: 'Jeep', chassis_list: '9BWZZZ377VT0000\n' });
  assert.deepEqual(rch.cars.map((c) => c.vehicle_id), [v2.id]);
  // inclusão manual e situação
  rc.addVehicle(1, frotista, r.id, v3.id);
  assert.throws(() => rc.addVehicle(1, frotista, r.id, v3.id), { code: 'JA_INCLUIDO' });
  const rv1 = rc.recallDetail(1, atendente, r.id).cars.find((c) => c.vehicle_id === v1.id);
  assert.throws(() => rc.setCarStatus(1, frotista, rv1.id, { status: 'feito' }), { code: 'DATA_OBRIGATORIA' });
  rc.setCarStatus(1, frotista, rv1.id, { status: 'agendado', scheduled_date: day(5), dealer: 'Concessionária X' });
  assert.ok(f.listVehicles(1).find((x) => x.id === v1.id).alerts.some((a) => a.kind === 'recall' && a.level === 'proximo'));
  rc.setCarStatus(1, frotista, rv1.id, { status: 'feito', done_date: day(0), done_km: 21000, protocol: 'P-123' });
  assert.ok(!f.listVehicles(1).find((x) => x.id === v1.id).alerts.some((a) => a.kind === 'recall'));
  const rv3 = rc.recallDetail(1, atendente, r.id).cars.find((c) => c.vehicle_id === v3.id);
  assert.throws(() => rc.setCarStatus(1, frotista, rv3.id, { status: 'nao_aplica' }), { code: 'MOTIVO_OBRIGATORIO' });
  rc.setCarStatus(1, frotista, rv3.id, { status: 'nao_aplica', note: 'Compass não está na campanha' });
  // carro novo que se encaixa entra ao procurar de novo
  const v4 = carro(1, { brand: 'Jeep', model: 'Renegade Sport', year: 2022 });
  assert.equal(rc.resync(1, frotista, r.id).added, 1);
  assert.ok(rc.vehicleRecalls(1, atendente, v4.id).list.some((x) => x.status === 'pendente'));
  assert.throws(() => rc.recallDetail(2, outra, r.id), { code: 'NAO_ENCONTRADO' });
  assert.equal(rc.listRecalls(2, outra).list.length, 0);
});

test('garantia por OS: registra na OS concluída, alerta quando o defeito volta dentro da validade e a equipe decide', () => {
  const v = carro(1, { km: 50000 });
  const t = Math.floor(Date.now() / 1000);
  const osDone = Number(db.prepare(`INSERT INTO fleet_work_orders (company_id, number, vehicle_id, plate, kind, status, km, problem, supplier_name, opened_date, finished_date, total_cents, final_cost_cents, created_by, created_at, updated_at)
    VALUES (1, 900, ?, ?, 'corretiva', 'concluida', 50000, 'Troca das pastilhas e discos dianteiros', 'Oficina Boa', ?, ?, 80000, 80000, 3, ?, ?)`).run(v.id, v.plate, day(-30), day(-30), t, t).lastInsertRowid);
  const item = Number(db.prepare("INSERT INTO fleet_work_order_items (work_order_id, kind, description, qty_milli, unit_cents, total_cents, position, created_at) VALUES (?, 'peca', 'Pastilha de freio dianteira', 1000, 30000, 30000, 0, ?)").run(osDone, t).lastInsertRowid);
  assert.throws(() => ga.createWarranty(1, atendente, { work_order_id: osDone, item_id: item, months: 6 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => ga.createWarranty(1, lion, { work_order_id: osDone, item_id: item, months: 6 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => ga.createWarranty(1, oficina, { work_order_id: osDone, item_id: item }), { code: 'PRAZO_OBRIGATORIO' });
  const w = ga.createWarranty(1, oficina, { work_order_id: osDone, item_id: item, category: 'freios', months: 6, km_limit: '10.000' });
  assert.equal(w.description, 'Pastilha de freio dianteira');
  assert.equal(w.start_date, day(-30));
  assert.equal(w.end_km, 60000);
  assert.equal(w.validity, 'vigente');
  assert.equal(w.supplier_name, 'Oficina Boa');
  // OS nova com problema parecido → alerta
  const nova = ordens.createOrder(1, oficina, { vehicle_id: v.id, kind: 'corretiva', problem: 'Barulho ao frear, chiado na roda dianteira', km: 52000 });
  const box = ga.orderWarranty(1, oficina, nova.id);
  assert.equal(box.hits.length, 1);
  assert.match(box.hits[0].reason, /Freios/);
  assert.ok(f.listVehicles(1).find((x) => x.id === v.id).alerts.some((a) => a.kind === 'garantia' && /pode estar na garantia/.test(a.text)));
  assert.ok(ga.listWarranties(1, oficina).alerts.some((a) => a.work_order_id === nova.id));
  // OS sem relação não alerta
  const outraOs = ordens.createOrder(1, oficina, { vehicle_id: v.id, kind: 'corretiva', problem: 'Ar-condicionado não gela', km: 52000 });
  assert.equal(ga.orderWarranty(1, oficina, outraOs.id).hits.length, 0);
  // decisão
  assert.throws(() => ga.claim(1, oficina, w.id, { work_order_id: nova.id, action: 'descartar' }), { code: 'MOTIVO_OBRIGATORIO' });
  const after = ga.claim(1, oficina, w.id, { work_order_id: nova.id, action: 'acionar', note: 'Oficina avisada' });
  assert.equal(after.hits[0].claim.status, 'acionada');
  assert.ok(db.prepare("SELECT 1 FROM fleet_work_order_events WHERE work_order_id = ? AND body LIKE '%Garantia acionada%'").get(nova.id));
  assert.ok(!f.listVehicles(1).find((x) => x.id === v.id).alerts.some((a) => a.kind === 'garantia'));
  assert.throws(() => ga.claim(1, oficina, w.id, { work_order_id: nova.id, action: 'acionar' }), { code: 'JA_DECIDIDO' });
  assert.throws(() => ga.decideClaim(1, oficina, after.hits[0].claim.id, { result: 'recusada' }), { code: 'MOTIVO_OBRIGATORIO' });
  const dec = ga.decideClaim(1, oficina, after.hits[0].claim.id, { result: 'aceita' });
  assert.equal(dec.hits[0].claim.status, 'aceita');
  // fora da validade por km: não alerta
  db.prepare('UPDATE fleet_vehicles SET km = 61000 WHERE id = ?').run(v.id);
  const tarde = ordens.createOrder(1, oficina, { vehicle_id: v.id, kind: 'corretiva', problem: 'Pastilha de freio gasta', km: 61000 });
  assert.equal(ga.orderWarranty(1, oficina, tarde.id).hits.length, 0);
  // cancelamento com motivo; outra empresa não vê
  assert.throws(() => ga.cancelWarranty(1, oficina, w.id, {}), { code: 'MOTIVO_OBRIGATORIO' });
  assert.throws(() => ga.orderWarranty(2, outra, nova.id), { code: 'NAO_ENCONTRADO' });
  assert.equal(ga.listWarranties(2, outra).list.length, 0);
});

test('rotas HTTP: permissões, isolamento entre empresas e o checklist da empresa na tela da vistoria', async () => {
  const v = carro();
  let r = await call(4, '/api/frota/pneus-meta');
  assert.equal(r.status, 200);
  assert.equal((await r.json()).legal_min_mm, 1.6);
  r = await call(4, '/api/frota/pneus', { method: 'POST', body: JSON.stringify({ code: 'H1' }) });
  assert.equal(r.status, 403);
  r = await call(2, '/api/frota/pneus', { method: 'POST', body: JSON.stringify({ code: 'H1', vehicle_id: v.id, position: 'te' }) });
  assert.equal(r.status, 200);
  const tire = await r.json();
  assert.equal((await call(5, `/api/frota/pneus/${tire.id}`)).status, 404, 'outra empresa');
  assert.equal((await call(5, `/api/frota/veiculos/${v.id}/pneus`)).status, 404);
  assert.equal((await call(1, `/api/frota/veiculos/${v.id}/pneus`)).status, 200);
  assert.equal((await call(2, `/api/frota/pneus/${tire.id}/xyz`, { method: 'POST', body: '{}' })).status, 404);
  // garantias: só quem tem manutencao.ver
  assert.equal((await call(4, '/api/frota/garantias')).status, 403);
  assert.equal((await call(3, '/api/frota/garantias')).status, 200);
  // recall
  assert.equal((await call(4, '/api/frota/recalls', { method: 'POST', body: JSON.stringify({ title: 'X', brand: 'Fiat' }) })).status, 403);
  assert.equal((await call(4, '/api/frota/recalls')).status, 200);
  // checklist: frotista não configura, administrador sim; a tela da vistoria recebe os itens da empresa
  const ck = await (await call(2, '/api/frota/checklist')).json();
  assert.equal(ck.can_config, false);
  assert.equal((await call(2, '/api/frota/checklist', { method: 'PUT', body: JSON.stringify({ items: ck.items }) })).status, 403);
  const meta = await (await call(4, '/api/frota/vistoria/meta')).json();
  assert.ok(meta.items.extintor);
  const meta2 = await (await call(5, '/api/frota/vistoria/meta')).json();
  assert.ok(!meta2.items.extintor, 'checklist é por empresa');
  assert.equal((await call(4, '/api/frota/checklist/pendentes')).status, 200);
  assert.equal((await call(4, '/api/frota/vistorias/1/conferir', { method: 'POST', body: JSON.stringify({ result: 'conferida' }) })).status, 403);
});

test('portal HTTP: motorista envia o checklist pelo celular com foto; sem sessão 401; segundo envio 409; fila só da empresa', async () => {
  db.prepare('UPDATE customer_drivers SET portal_access = 1 WHERE cpf = ?').run(CPF_D);
  const p = (u, opts = {}) => fetch(base + u, opts);
  assert.equal((await p('/portal/api/me/motorista/checklist', { method: 'POST' })).status, 401);
  proutes._resetLimits();
  const c = await p('/portal/api/login/code', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ audience: 'cliente', doc: CPF_D, channel: 'whatsapp' }) });
  assert.equal(c.status, 200);
  const code = /\*(\d{6})\*/.exec(sent[sent.length - 1].text)[1];
  const v = await (await p('/portal/api/login/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ audience: 'cliente', doc: CPF_D, code }) })).json();
  const H = { Authorization: `Bearer ${v.token}` };
  const me = await (await p('/portal/api/me/motorista', { headers: H })).json();
  const items = Object.fromEntries(Object.keys(me.checklist.items).map((k) => [k, { s: 'ok' }]));
  const fd = new FormData();
  fd.append('km', '20300'); fd.append('fuel', '8'); fd.append('items', JSON.stringify(items)); fd.append('positions', JSON.stringify(['painel']));
  fd.append('photos', new Blob([JPG], { type: 'image/jpeg' }), 'painel.jpg');
  const r = await p('/portal/api/me/motorista/checklist', { method: 'POST', headers: H, body: fd });
  const body = await r.json();
  assert.equal(r.status, 200, JSON.stringify(body));
  assert.equal(body.photos, 1);
  assert.ok(!('id' in body), 'o motorista não recebe os dados internos da vistoria');
  const again = new FormData();
  again.append('km', '20300'); again.append('fuel', '8'); again.append('items', JSON.stringify(items));
  assert.equal((await p('/portal/api/me/motorista/checklist', { method: 'POST', headers: H, body: again })).status, 409);
  // a fila da equipe mostra; quem não é da empresa não
  assert.equal((await (await call(4, '/api/frota/checklist/pendentes')).json()).list.length, 1);
  assert.equal((await (await call(5, '/api/frota/checklist/pendentes')).json()).list.length, 0);
});
