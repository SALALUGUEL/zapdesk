// Combustível, pedágio e logística (Missão M12): consumo entre tanques cheios, km do carro, alertas, importação
// CSV/XLSX sem duplicar, pedágio ligado a quem estava com o carro, repasse só por pessoa (nada cobrado sozinho),
// rentabilidade com um caminho só, isolamento, permissões (Lion bloqueado), fluxo de entregas/retiradas e rotas.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-cl-'));
let db, cl, lg, f, rent, perms, dash, xlsx, fin, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const frotista = U(2, 'agent', 1, '["frota.editar"]');
const atendente = U(3); // padrão: vê a frota, não vê a logística
const outra = U(4, 'admin', 2);
const motorista = U(5, 'agent', 1, '["logistica.ver"]');
const gestorLog = U(6, 'agent', 1, '["logistica.ver","logistica.gerenciar"]');
const financeiro = U(7, 'agent', 1, '["frota.editar","financeiro.ver","financeiro.editar"]');
const lion = { type: 'lion' };
const CPF = '52998224725';
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (n) => new Date(Date.parse(`${today()}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const br = (iso) => iso.split('-').reverse().join('/');

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  cl = await import('../src/frota/combustivel.js');
  lg = await import('../src/frota/logistica.js');
  f = await import('../src/frota/store.js');
  rent = await import('../src/frota/rentabilidade.js');
  perms = await import('../src/core/permissions.js');
  dash = await import('../src/lion/dashboard.js');
  xlsx = await import('../src/core/xlsx.js');
  fin = await import('../src/financeiro.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [4, 2], [5, 1], [6, 1], [7, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, c);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: frotista.user, 3: atendente.user, 4: outra.user, 5: motorista.user, 6: gestorLog.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/combustivel', cl.combustivelRouter({ auth }));
  app.use('/api/logistica', lg.logisticaRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body && !(opts.body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) } });
let seq = 0;
const carro = (cid = 1, extra = {}) => { seq += 1; return f.createVehicle(cid, cid === 1 ? admin : outra, { plate: `CLB${seq % 10}${String.fromCharCode(65 + Math.floor(seq / 10))}${String(seq).padStart(2, '0')}`, brand: 'Fiat', model: 'Argo', km: 10000, ...extra }); };

test('permissões: logística só de pessoas; Lion bloqueado em combustível e logística; atendente vê combustível, não a logística', () => {
  for (const p of ['logistica.ver', 'logistica.gerenciar']) {
    assert.ok(perms.PERMISSIONS[p], p);
    assert.ok(perms.HUMAN_ONLY.has(p), `${p} é HUMAN_ONLY`);
    assert.equal(perms.can(lion, p), false);
  }
  assert.equal(perms.can(atendente, 'logistica.ver'), false);
  assert.throws(() => cl.listFuel(1, lion), { code: 'SEM_PERMISSAO' });
  assert.throws(() => cl.createFuel(1, lion, {}), { code: 'SEM_PERMISSAO' });
  assert.throws(() => lg.listLog(1, lion), { code: 'SEM_PERMISSAO' });
  assert.throws(() => lg.listLog(1, atendente), { code: 'SEM_PERMISSAO' });
  assert.doesNotThrow(() => cl.listFuel(1, atendente));
  assert.throws(() => cl.createFuel(1, atendente, {}), { code: 'SEM_PERMISSAO' });
});

test('consumo: km/l entre tanques cheios soma os parciais do meio; média e alerta fora da média', () => {
  const c = cl.consumption([
    { id: 1, date: '2026-01-01', km: 10000, liters_milli: 40000, full_tank: 1 },
    { id: 2, date: '2026-01-05', km: 10200, liters_milli: 10000, full_tank: 0 },
    { id: 3, date: '2026-01-10', km: 10500, liters_milli: 30000, full_tank: 1 },
  ]);
  const byId = Object.fromEntries(c.fills.map((x) => [x.id, x]));
  assert.equal(byId[1].kml, null, 'primeiro cheio não tem trecho');
  assert.equal(byId[2].kml, null, 'parcial não tem consumo');
  assert.equal(byId[3].kml, 12.5, '500 km ÷ (10 + 30) L');
  assert.equal(byId[3].segment_km, 500);
  assert.equal(c.avg_kml, 12.5);
  // 4 trechos: três ~12 km/l e um de 6 km/l → só o fora da média ganha alerta
  const fills = [{ id: 1, date: '2026-02-01', km: 0, liters_milli: 40000, full_tank: 1 }];
  const kms = [480, 960, 1440, 1740]; // 12, 12, 12 e 300 km com 40 L = 7,5
  kms.forEach((k, i) => fills.push({ id: i + 2, date: `2026-02-0${i + 2}`, km: k, liters_milli: 40000, full_tank: 1 }));
  const c2 = cl.consumption(fills);
  const flagged = c2.fills.filter((x) => x.alerts.some((a) => a.kind === 'consumo')).map((x) => x.id);
  assert.deepEqual(flagged, [5]);
  // com menos de 3 trechos não acusa consumo
  assert.equal(cl.consumption(fills.slice(0, 3)).fills.some((x) => x.alerts.length), false);
});

test('abastecimento: km do carro só sobe, km regressivo e litros acima do tanque viram alerta; pago pelo cliente não é custo', () => {
  const v = carro(1, { tank_liters: '50' });
  assert.equal(f.vehicleDetail(1, v.id).tank_liters, 50);
  assert.throws(() => cl.createFuel(1, frotista, { vehicle_id: v.id, date: addDays(-9), liters: '0', amount: '100' }), { code: 'LITROS_INVALIDO' });
  assert.throws(() => cl.createFuel(1, frotista, { vehicle_id: v.id, date: addDays(1), liters: '10', amount: '100' }), { code: 'DATA_INVALIDA' });
  let r = cl.createFuel(1, frotista, { vehicle_id: v.id, date: addDays(-9), km: '10.100', liters: '40', amount: '240,00', full_tank: '1' });
  assert.equal(f.vehicleDetail(1, v.id).km, 10100, 'km subiu');
  r = cl.createFuel(1, frotista, { vehicle_id: v.id, date: addDays(-5), km: '10500', liters: '32,5', amount: '195,00', full_tank: '1', station: 'Posto A', who_kind: 'usuario', who_user_id: 2 });
  assert.equal(r.last_kml, Number((400 / 32.5).toFixed(2)));
  assert.equal(r.list[0].who_name, 'U2');
  assert.equal(r.list[0].unit_price_cents, 600);
  // lançamento antigo com km menor: não volta o hodômetro; mas km menor que um anterior em data posterior = regressivo
  cl.createFuel(1, frotista, { vehicle_id: v.id, date: addDays(-3), km: '10300', liters: '55', amount: '300', full_tank: '0', payment: 'cliente' });
  const d = cl.vehicleFuel(1, frotista, v.id);
  assert.equal(f.vehicleDetail(1, v.id).km, 10500, 'km não volta');
  const bad = d.list.find((x) => x.km === 10300);
  assert.ok(bad.alerts.some((a) => a.kind === 'km_regressivo'));
  assert.ok(bad.alerts.some((a) => a.kind === 'acima_tanque'), '55 L num tanque de 50 L');
  assert.equal(bad.paid_by, 'cliente');
  assert.equal(d.month.cost_cents >= 0, true);
  // duplicado (placa + data/hora + valor) é recusado, a não ser que a pessoa confirme
  assert.throws(() => cl.createFuel(1, frotista, { vehicle_id: v.id, date: addDays(-5), km: '10500', liters: '32,5', amount: '195,00' }), { code: 'DUPLICADO' });
  assert.doesNotThrow(() => cl.createFuel(1, frotista, { vehicle_id: v.id, date: addDays(-5), liters: '1', amount: '195,00', allow_duplicate: '1' }));
  // cancelar não apaga
  const id = d.list[0].id;
  assert.throws(() => cl.cancelFuel(1, frotista, id, {}), { code: 'SEM_MOTIVO' });
  cl.cancelFuel(1, frotista, id, { reason: 'lançado errado' });
  assert.equal(db.prepare('SELECT status FROM fleet_fuelings WHERE id = ?').get(id).status, 'cancelado');
});

test('importação CSV: colunas por apelido, conferência não grava, sem duplicar (no arquivo e no banco), relatório de erros; XLSX também', () => {
  const v = carro();
  const csv = [
    'Placa;Data/Hora;Hodômetro;Quantidade;Valor Total;Produto;Estabelecimento;Motorista',
    `${v.plate};${br(addDays(-20))} 08:15;10.400;40,000;R$ 240,00;GASOLINA COMUM;Posto Bom;João`,
    `${v.plate};${br(addDays(-10))} 09:30;10.900;38,5;231,00;ETANOL;Posto Bom;João`,
    `${v.plate};${br(addDays(-10))} 09:30;10.900;38,5;231,00;ETANOL;Posto Bom;João`,
    'ZZZ9Z99;01/01/2026;1;10;50;GASOLINA;X;Y',
    `${v.plate};data ruim;1;10;50;GASOLINA;X;Y`,
  ].join('\n');
  const dry = cl.importFile(1, frotista, 'combustivel', Buffer.from(csv, 'utf8'), 'cartao.csv', { dryRun: true, full_tank_default: true });
  assert.equal(dry.lidas, 5); assert.equal(dry.novas, 2); assert.equal(dry.duplicadas, 1); assert.equal(dry.erros.length, 2);
  assert.match(dry.erros[0].erro, /não cadastrada/);
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_fuelings WHERE vehicle_id = ?').pluck().get(v.id), 0, 'conferência não grava');
  const res = cl.importFile(1, frotista, 'combustivel', Buffer.from(csv, 'utf8'), 'cartao.csv', { full_tank_default: true });
  assert.equal(res.novas, 2);
  const rows = db.prepare("SELECT * FROM fleet_fuelings WHERE vehicle_id = ? ORDER BY date").all(v.id);
  assert.equal(rows[0].fuel, 'gasolina'); assert.equal(rows[1].fuel, 'etanol'); assert.equal(rows[1].time, '09:30'); assert.equal(rows[1].who_name, 'João');
  assert.equal(rows[0].source, 'importacao'); assert.ok(rows[0].import_id);
  assert.equal(f.vehicleDetail(1, v.id).km, 10900);
  assert.equal(cl.vehicleFuel(1, frotista, v.id).last_kml, Number((500 / 38.5).toFixed(2)));
  const again = cl.importFile(1, frotista, 'combustivel', Buffer.from(csv, 'utf8'), 'cartao.csv');
  assert.equal(again.novas, 0); assert.equal(again.duplicadas, 3);
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_fuelings WHERE vehicle_id = ?').pluck().get(v.id), 2);
  assert.throws(() => cl.importFile(1, frotista, 'combustivel', Buffer.from('a;b\n1;2'), 'x.csv'), { code: 'COLUNAS' });
  assert.throws(() => cl.importFile(1, atendente, 'combustivel', Buffer.from(csv), 'x.csv'), { code: 'SEM_PERMISSAO' });
  // XLSX de pedágios
  const buf = xlsx.writeXlsx([['Placa', 'Data', 'Hora', 'Praça', 'Valor', 'Tag'], [v.plate, addDays(-4), '14:05', 'Praça Norte', '12,40', '123'], [v.plate, addDays(-4), '18:10', 'Praça Sul', '12,40', '123']]);
  const tr = cl.importFile(1, frotista, 'pedagio', buf, 'tag.xlsx');
  assert.equal(tr.novas, 2); assert.equal(tr.erros.length, 0);
  assert.equal(cl.importFile(1, frotista, 'pedagio', buf, 'tag.xlsx').duplicadas, 2);
  assert.ok(cl.listImports(1, frotista).length >= 3);
});

test('pedágio: liga a quem estava com o carro (repassar), fora da locação é custo; conta a receber só por pessoa, em aberto e oculta', () => {
  const v = carro();
  f.startUse(1, admin, v.id, { customer_name: 'Cliente Pedágio', doc: CPF, start_date: addDays(-6), end_date: addDays(3) });
  const t1 = cl.createToll(1, frotista, { vehicle_id: v.id, date: addDays(-2), time: '10:00', plaza: 'Praça 1', amount: '8,90', provider: 'Operadora X' });
  assert.equal(t1.charge, 'repassar'); assert.equal(t1.customer_name, 'Cliente Pedágio'); assert.equal(t1.doc, CPF); assert.ok(t1.use_id);
  const t2 = cl.createToll(1, frotista, { vehicle_id: v.id, date: addDays(-1), amount: '5,10' });
  const t0 = cl.createToll(1, frotista, { vehicle_id: v.id, date: addDays(-20), amount: '7,00' });
  assert.equal(t0.charge, 'empresa', 'carro estava na locadora');
  // nada foi cobrado sozinho
  assert.equal(db.prepare("SELECT COUNT(*) FROM fin_entries WHERE source = 'pedagio'").pluck().get(), 0);
  assert.throws(() => cl.chargeTolls(1, frotista, { ids: [t1.id, t2.id] }), { code: 'SEM_PERMISSAO' }, 'precisa do financeiro');
  assert.throws(() => cl.chargeTolls(1, financeiro, { ids: [t0.id] }), { code: 'NAO_REPASSAR' });
  const r = cl.chargeTolls(1, financeiro, { ids: [t1.id, t2.id] });
  assert.equal(r.fin_entry.amount_cents, 1400);
  const e = db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(r.fin_entry.id);
  assert.equal(e.status, 'aberto'); assert.equal(e.visible, 0); assert.equal(e.audience, 'cliente'); assert.equal(e.source, 'pedagio'); assert.equal(e.plate, v.plate); assert.equal(e.paid_at, null);
  assert.equal(cl.getToll(1, frotista, t1.id).charge, 'repassado');
  assert.throws(() => cl.chargeTolls(1, financeiro, { ids: [t1.id] }), { code: 'NAO_REPASSAR' }, 'não cobra duas vezes');
  assert.throws(() => cl.setTollCharge(1, frotista, t1.id, { charge: 'empresa' }), { code: 'JA_REPASSADO' });
  assert.throws(() => cl.cancelToll(1, frotista, t1.id, { reason: 'x' }), { code: 'JA_REPASSADO' });
  // mudar destino
  assert.equal(cl.setTollCharge(1, frotista, t0.id, { charge: 'repassar' }).charge, 'repassar');
  assert.equal(cl.listTolls(1, atendente, { charge: 'repassar' }).list.some((x) => x.id === t0.id), true);
});

test('rentabilidade: combustível da empresa e pedágios entram uma vez; conta a pagar de combustível com placa não conta; repasse é receita', () => {
  const v = carro();
  cl.createFuel(1, frotista, { vehicle_id: v.id, date: addDays(-8), liters: '40', amount: '250,00', full_tank: '1' });
  cl.createFuel(1, frotista, { vehicle_id: v.id, date: addDays(-7), liters: '10', amount: '60,00', payment: 'cliente' }); // só consumo
  const cx = cl.createFuel(1, frotista, { vehicle_id: v.id, date: addDays(-6), liters: '10', amount: '999,00' });
  cl.cancelFuel(1, frotista, cx.list.find((x) => x.amount_cents === 99900).id, { reason: 'errado' });
  f.startUse(1, admin, v.id, { customer_name: 'Cliente R', doc: CPF, start_date: addDays(-5), end_date: addDays(2) });
  const t = cl.createToll(1, frotista, { vehicle_id: v.id, date: addDays(-3), amount: '10,00' });
  // a fatura do cartão de combustível lançada como conta a pagar com a placa NÃO conta de novo
  fin.createEntry(1, admin, { audience: 'fornecedor', doc: '11222333000181', description: 'Cartão combustível', amount: '250,00', plate: v.plate, source: 'combustivel' });
  const row = () => rent.profitability(1, { preset: '30' }).list.find((x) => x.id === v.id);
  let x = row();
  assert.equal(x.fuel_cents, 25000, 'só o da empresa, ativo');
  assert.equal(x.tolls_cents, 1000);
  assert.equal(x.tolls_pending_cents, 1000);
  assert.equal(x.supplier_cents, 0, 'conta a pagar de combustível fora');
  assert.equal(x.costs_cents, 26000);
  assert.equal(x.revenue_fin_cents, 0, 'sem conta a receber ainda não é receita');
  cl.chargeTolls(1, financeiro, { ids: [t.id] });
  x = row();
  assert.equal(x.revenue_fin_cents, 1000, 'repasse vira receita pela conta a receber');
  assert.equal(x.tolls_cents, 1000, 'custo continua uma vez');
  assert.equal(x.tolls_pending_cents, 0);
});

test('isolamento entre empresas', () => {
  const v1 = carro(1);
  const r = cl.createFuel(1, frotista, { vehicle_id: v1.id, date: addDays(-2), liters: '20', amount: '120' });
  const fid = r.list[0].id;
  const t = cl.createToll(1, frotista, { vehicle_id: v1.id, date: addDays(-2), amount: '3' });
  assert.throws(() => cl.vehicleFuel(2, outra, v1.id), { code: 'VEICULO_NAO_ENCONTRADO' });
  assert.throws(() => cl.createFuel(2, outra, { vehicle_id: v1.id, date: addDays(-1), liters: '1', amount: '1' }), { code: 'VEICULO_NAO_ENCONTRADO' });
  assert.throws(() => cl.cancelFuel(2, outra, fid, { reason: 'x' }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => cl.getToll(2, outra, t.id), { code: 'NAO_ENCONTRADO' });
  assert.equal(cl.listFuel(2, outra, { from: addDays(-60) }).list.length, 0);
  const imp = cl.importFile(2, outra, 'pedagio', Buffer.from(`Placa,Data,Valor\n${v1.plate},${addDays(-1)},5.00`), 'x.csv', { dryRun: true });
  assert.equal(imp.novas, 0); assert.match(imp.erros[0].erro, /não cadastrada/);
  const lt = lg.createLogTask(1, gestorLog, { kind: 'entrega', date: today() });
  assert.throws(() => lg.getTask(2, outra, lt.id), { code: 'NAO_ENCONTRADA' });
  assert.equal(lg.listLog(2, outra).list.length, 0);
});

test('logística: agendada → em rota → concluída (km e combustível), cancelar com motivo, motorista move a sua, tarefa e sugestões da reserva', () => {
  const v = carro();
  assert.throws(() => lg.createLogTask(1, motorista, { kind: 'entrega', date: today() }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => lg.createLogTask(1, gestorLog, { kind: 'xx', date: today() }), { code: 'TIPO_INVALIDO' });
  const t = lg.createLogTask(1, gestorLog, { kind: 'entrega', date: today(), time: '09:00', place: 'Rua A, 10', vehicle_id: v.id, customer_name: 'Cliente L', driver_kind: 'usuario', driver_user_id: 5, create_task: '1' });
  assert.equal(t.status, 'agendada'); assert.equal(t.driver_name, 'U5'); assert.ok(t.task_id, 'tarefa criada para o motorista');
  assert.equal(db.prepare('SELECT assignee_id FROM tasks WHERE id = ?').get(t.task_id).assignee_id, 5);
  assert.throws(() => lg.moveLogTask(1, motorista, t.id, { status: 'cancelada', reason: 'x' }), { code: 'SEM_PERMISSAO' }, 'motorista não cancela');
  let m = lg.moveLogTask(1, motorista, t.id, { status: 'em_rota' });
  assert.equal(m.status, 'em_rota');
  assert.throws(() => lg.moveLogTask(1, motorista, t.id, { status: 'em_rota' }), { code: 'SITUACAO_INVALIDA' });
  assert.throws(() => lg.moveLogTask(1, motorista, t.id, { status: 'concluida', fuel: 9 }), { code: 'COMBUSTIVEL_INVALIDO' });
  m = lg.moveLogTask(1, motorista, t.id, { status: 'concluida', km: '12.345', fuel: '6' });
  assert.equal(m.status, 'concluida'); assert.equal(m.km, 12345); assert.equal(m.fuel_label, '3/4');
  assert.equal(f.vehicleDetail(1, v.id).km, 12345, 'km do carro subiu');
  assert.ok(m.history.length >= 3);
  assert.throws(() => lg.moveLogTask(1, gestorLog, t.id, { status: 'cancelada', reason: 'x' }), { code: 'SITUACAO_INVALIDA' }, 'concluída não volta');
  // outro motorista (sem ser o desta tarefa) não move
  const t2 = lg.createLogTask(1, gestorLog, { kind: 'retirada', date: addDays(1), driver_kind: 'outro', driver_name: 'Terceiro' });
  assert.throws(() => lg.moveLogTask(1, motorista, t2.id, { status: 'em_rota' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => lg.moveLogTask(1, gestorLog, t2.id, { status: 'cancelada' }), { code: 'SEM_MOTIVO' });
  assert.equal(lg.moveLogTask(1, gestorLog, t2.id, { status: 'cancelada', reason: 'cliente desistiu' }).status, 'cancelada');
  assert.ok(db.prepare('SELECT 1 FROM fleet_logistics WHERE id = ?').get(t2.id), 'cancelada não é apagada');
  // agenda do dia
  const ag = lg.listLog(1, motorista, { from: today(), days: 1 });
  assert.ok(ag.by_day[today()].some((x) => x.id === t.id));
  // sugestão a partir de reserva aprovada (início = entrega, fim = retirada), uma vez só
  const start = Math.floor(Date.parse(`${addDays(2)}T14:00:00Z`) / 1000); const end = start + 3 * 86400;
  const rid = Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, customer_name, customer_phone, input_json, quote_json, quote_hash, total_cents, start_at, end_at, created_by_type, created_at, updated_at)
    VALUES (1, 'R-M12-1', 'confirmada', 'Cliente Reserva', '5565999990000', '{}', '{}', 'h', 10000, ?, ?, 'user', 0, 0)`).run(start, end).lastInsertRowid);
  const sug = lg.suggestions(1, motorista, { from: today(), days: 7 }).list.filter((s) => s.reservation_id === rid);
  assert.deepEqual(sug.map((s) => s.kind).sort(), ['entrega', 'retirada']);
  assert.equal(sug.find((s) => s.kind === 'entrega').time, '10:00', 'horário de Cuiabá');
  const fromResv = lg.createLogTask(1, gestorLog, { kind: 'entrega', date: sug[0].date, reservation_id: rid, customer_name: 'Cliente Reserva' });
  assert.equal(fromResv.reservation_code, 'R-M12-1');
  assert.throws(() => lg.createLogTask(1, gestorLog, { kind: 'entrega', date: sug[0].date, reservation_id: rid }), { code: 'JA_AGENDADA' });
  assert.equal(lg.suggestions(1, motorista, { from: today(), days: 7 }).list.filter((s) => s.reservation_id === rid).length, 1);
  // painel
  const s = lg.companySummary(1);
  assert.ok(s.entregas_hoje >= 1);
  const o = dash.dashboard(1, { period: '7d' }).operacao;
  assert.ok(o.combustivel_logistica, 'cartão no painel');
  assert.ok('pedagios_repassar' in o.combustivel_logistica && 'combustivel_mes_cents' in o.combustivel_logistica && 'entregas_hoje' in o.combustivel_logistica);
});

test('rotas: login, permissões, lançamento, importação multipart e agenda', async () => {
  assert.equal((await call(99, '/api/combustivel/meta')).status, 401);
  assert.equal((await call(3, '/api/logistica/agenda')).status, 403, 'atendente não vê a logística');
  assert.equal((await call(3, '/api/combustivel/abastecimentos', { method: 'POST', body: JSON.stringify({}) })).status, 403);
  const v = carro();
  let r = await call(2, '/api/combustivel/abastecimentos', { method: 'POST', body: JSON.stringify({ vehicle_id: v.id, date: addDays(-2), km: '10200', liters: '30', amount: '180', full_tank: '1' }) });
  assert.equal(r.status, 200);
  r = await call(2, '/api/combustivel/abastecimentos', { method: 'POST', body: JSON.stringify({ vehicle_id: v.id, date: addDays(-2), km: '10200', liters: '30', amount: '180' }) });
  assert.equal(r.status, 409);
  const fd = new FormData();
  fd.append('kind', 'pedagio'); fd.append('dry_run', '1');
  fd.append('file', new Blob([`placa;data;valor;praca\n${v.plate};${br(addDays(-1))} 07:00;9,80;Praça X`]), 'tag.csv');
  r = await call(2, '/api/combustivel/importar', { method: 'POST', body: fd });
  const j = await r.json();
  assert.equal(r.status, 200); assert.equal(j.novas, 1); assert.equal(j.previa[0].time, '07:00');
  assert.equal((await call(3, '/api/combustivel/importar', { method: 'POST', body: fd })).status, 403);
  r = await call(6, '/api/logistica/tarefas', { method: 'POST', body: JSON.stringify({ kind: 'retirada', date: today(), vehicle_id: v.id }) });
  assert.equal(r.status, 200);
  const lt = await r.json();
  assert.equal((await call(5, `/api/logistica/tarefas/${lt.id}/situacao`, { method: 'POST', body: JSON.stringify({ status: 'em_rota' }) })).status, 403, 'não é o motorista dela');
  assert.equal((await call(6, `/api/logistica/tarefas/${lt.id}/situacao`, { method: 'POST', body: JSON.stringify({ status: 'em_rota' }) })).status, 200);
  const ag = await (await call(5, '/api/logistica/agenda?days=1')).json();
  assert.ok(ag.list.some((x) => x.id === lt.id));
  const meta = await (await call(3, '/api/combustivel/meta')).json();
  assert.equal(meta.can_edit, false); assert.ok(meta.fuels.gasolina);
});
