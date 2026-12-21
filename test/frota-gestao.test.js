// Frente SAL FLEET + SAL SERVICE (migração 087): plano de manutenção preventiva por modelo com agenda automática,
// documentos do veículo com vencimento (arquivo cifrado), controle de chaves, linha do tempo, TCO / renovação e
// desmobilização/venda (aceite e conclusão só por pessoa com frota.vender; Lion nunca), permissões, isolamento entre
// empresas e rotas HTTP. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-fgestao-'));
let db, f, g, dv, perms, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const frotista = U(2, 'agent', 1, '["frota.editar"]');
const vendedor = U(3, 'agent', 1, '["frota.editar","frota.vender","financeiro.ver"]');
const atendente = U(4); // só o padrão: vê a frota
const outra = U(5, 'admin', 2);
const lion = { type: 'lion' };
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\nSEGREDO-CRLV\ntrailer<<>>\n%%EOF');
const day = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  f = await import('../src/frota/store.js');
  g = await import('../src/frota/gestao.js');
  dv = await import('../src/frota/desmobilizacao.js');
  perms = await import('../src/core/permissions.js');
  const { frotaRouter } = await import('../src/frota/routes.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `fg${id}`, c);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: frotista.user, 3: vendedor.user, 4: atendente.user, 5: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/frota', frotaRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body && !(opts.body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) } });
let seq = 0;
const carro = (cid = 1, extra = {}) => { seq += 1; return f.createVehicle(cid, cid === 1 ? admin : outra, { plate: `FGT${seq % 10}A${String(seq).padStart(2, '0')}`, brand: 'Fiat', model: 'Argo', version: '1.0 Drive', km: 20000, ...extra }); };
const PLANO = { name: 'Fiat Argo 1.0', brand: 'FIAT', model: 'argo', items: [{ name: 'Troca de óleo e filtro', kind: 'preventiva', every_km: '10.000', every_months: 12 }, { name: 'Correia dentada', every_km: 60000 }, { name: 'Revisão do fabricante', kind: 'revisao', every_km: 10000, every_months: 12 }] };

test('permissão frota.vender existe, é só de pessoas e não vem no padrão', () => {
  assert.ok(perms.PERMISSIONS['frota.vender']);
  assert.ok(perms.HUMAN_ONLY.has('frota.vender'));
  assert.equal(perms.can(lion, 'frota.vender'), false);
  assert.equal(perms.can(atendente, 'frota.vender'), false);
  assert.equal(perms.can(admin, 'frota.vender'), true);
});

test('plano preventivo por modelo: casa pelo modelo, sem base até registrar, agenda e alerta de vencimento', () => {
  assert.throws(() => g.savePlan(1, atendente, null, PLANO), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.savePlan(1, lion, null, PLANO), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.savePlan(1, frotista, null, { name: 'X', items: [{ name: 'Sem intervalo' }] }), { code: 'INTERVALO_OBRIGATORIO' });
  const p = g.savePlan(1, frotista, null, PLANO);
  assert.equal(p.items.length, 3);
  assert.equal(p.items.find((i) => i.name === 'Troca de óleo e filtro').every_km, 10000);
  const v = carro();
  const outro = carro(1, { brand: 'VW', model: 'Gol' });
  let pm = g.vehiclePm(1, atendente, v.id);
  assert.equal(pm.plan.name, 'Fiat Argo 1.0');
  assert.ok(pm.items.every((i) => i.level === 'sem_base'));
  assert.equal(g.vehiclePm(1, atendente, outro.id).plan, null);
  const oleo = pm.items.find((i) => i.name.startsWith('Troca')).item_id;
  const correia = pm.items.find((i) => i.name.startsWith('Correia')).item_id;
  // registra feito (dois itens, custo só no primeiro)
  pm = g.registerDone(1, frotista, v.id, { item_ids: [oleo, correia], date: day(), km: '20.000', cost: '450,00', supplier_name: 'Oficina A' });
  const rows = db.prepare('SELECT pm_item_id, cost_cents, status FROM fleet_services WHERE vehicle_id = ? ORDER BY id').all(v.id);
  assert.equal(rows.length, 2);
  assert.equal(rows.reduce((s, r) => s + (r.cost_cents || 0), 0), 45000); // sem contar duas vezes
  assert.equal(pm.items.find((i) => i.item_id === oleo).due_km, 30000);
  assert.equal(pm.items.find((i) => i.item_id === oleo).level, 'ok');
  // carro rodou: faltam 500 km para o óleo → chegando; alerta na Frota e no resumo
  db.prepare('UPDATE fleet_vehicles SET km = 29500 WHERE id = ?').run(v.id);
  pm = g.vehiclePm(1, atendente, v.id);
  assert.equal(pm.items.find((i) => i.item_id === oleo).level, 'proximo');
  const det = f.listVehicles(1).find((x) => x.id === v.id);
  assert.ok(det.alerts.some((a) => a.kind === 'preventiva' && /Troca de óleo/.test(a.text)));
  assert.ok(f.fleetSummary(1).preventivas >= 1);
  db.prepare('UPDATE fleet_vehicles SET km = 31000 WHERE id = ?').run(v.id);
  assert.equal(g.vehiclePm(1, atendente, v.id).items.find((i) => i.item_id === oleo).level, 'vencido');
  // agenda automática da frota
  const ag = g.pmAgenda(1, atendente, { days: 60 });
  assert.ok(ag.list.some((x) => x.vehicle_id === v.id && x.item_id === oleo && x.level === 'vencido'));
  assert.ok(ag.summary.sem_plano >= 1);
  // agendar → aparece na 📅 Agenda; registrar feito fecha o agendamento (não duplica)
  g.scheduleItem(1, frotista, v.id, { item_id: oleo, date: addDays(day(), 3) });
  assert.throws(() => g.scheduleItem(1, frotista, v.id, { item_id: oleo }), { code: 'JA_AGENDADO' });
  assert.ok(f.agenda(1, {}).items.some((x) => x.kind === 'manutencao' && x.vehicle_id === v.id));
  g.registerDone(1, frotista, v.id, { item_id: oleo, km: 31000, date: day() });
  assert.equal(db.prepare("SELECT COUNT(*) FROM fleet_services WHERE vehicle_id = ? AND pm_item_id = ? AND status = 'agendada'").pluck().get(v.id, oleo), 0);
  assert.equal(g.vehiclePm(1, atendente, v.id).items.find((i) => i.item_id === oleo).level, 'ok');
  assert.throws(() => g.registerDone(1, frotista, v.id, { item_id: oleo, date: addDays(day(), 5) }), { code: 'DATA_INVALIDA' });
  // item de revisão do plano atualiza a "última revisão" do carro
  const rev = pm.items.find((i) => i.kind === 'revisao').item_id;
  g.registerDone(1, frotista, v.id, { item_id: rev, km: 31000, date: day() });
  assert.equal(db.prepare('SELECT last_rev_km FROM fleet_vehicles WHERE id = ?').pluck().get(v.id), 31000);
  // plano escolhido à mão vence o do modelo
  const p2 = g.savePlan(1, frotista, null, { name: 'Plano severo', items: [{ name: 'Óleo severo', every_km: 5000 }] });
  g.setVehiclePlan(1, frotista, outro.id, p2.id);
  assert.equal(g.vehiclePm(1, atendente, outro.id).plan.name, 'Plano severo');
  // editar o plano: item retirado fica inativo, nada é apagado
  const ed = g.savePlan(1, frotista, p.id, { ...PLANO, items: [{ id: p.items[0].id, name: 'Troca de óleo e filtro', every_km: 10000, every_months: 12 }] });
  assert.equal(ed.items.filter((i) => i.active).length, 1);
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_pm_items WHERE plan_id = ?').pluck().get(p.id), 3);
  // outra empresa não vê o plano nem o carro
  assert.equal(g.listPlans(2, outra).list.length, 0);
  assert.throws(() => g.vehiclePm(2, outra, v.id), { status: 404 });
});

test('data prevista pelo km médio do carro', () => {
  const v = carro(1, { km: 10000 });
  db.prepare('INSERT INTO fleet_services (company_id, vehicle_id, kind, status, date, km, created_at, updated_at) VALUES (1, ?, \'outro\', \'feita\', ?, 7000, 0, 0)').run(v.id, addDays(day(), -60));
  const per = g.kmPerDay(db.prepare('SELECT * FROM fleet_vehicles WHERE id = ?').get(v.id), day());
  assert.ok(per > 45 && per < 55, `km/dia ${per}`);
  const it = g.vehiclePm(1, atendente, v.id).items.find((i) => i.name.startsWith('Troca'));
  g.registerDone(1, frotista, v.id, { item_id: it.item_id, km: 10000, date: day() });
  const x = g.vehiclePm(1, atendente, v.id).items.find((i) => i.item_id === it.item_id);
  assert.ok(x.predicted_date > day() && x.predicted_date <= addDays(day(), 230), x.predicted_date);
});

test('documentos: arquivo cifrado, CRLV atualiza o vencimento, substituição, cancelamento e alerta de laudo', () => {
  const v = carro();
  assert.throws(() => g.addDoc(1, atendente, v.id, { kind: 'crlv', due_date: '2027-03-31' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.addDoc(1, frotista, v.id, { kind: 'crlv' }), { code: 'VAZIO' });
  assert.throws(() => g.addDoc(1, frotista, v.id, { kind: 'crlv', due_date: '2027-03-31' }, { buffer: Buffer.from('texto qualquer'), originalname: 'x.txt' }), { code: 'ARQUIVO_INVALIDO' });
  let r = g.addDoc(1, frotista, v.id, { kind: 'crlv', number: '123', due_date: '2027-03-31' }, { buffer: PDF, originalname: 'crlv.pdf' });
  assert.equal(r.list[0].has_file, true);
  assert.equal(db.prepare('SELECT licensing_due FROM fleet_vehicles WHERE id = ?').pluck().get(v.id), '2027-03-31');
  const doc = db.prepare('SELECT * FROM fleet_vehicle_docs WHERE vehicle_id = ?').get(v.id);
  const raw = fs.readFileSync(path.join(process.env.DATA_DIR, 'frota-documentos', doc.file));
  assert.ok(!raw.includes(Buffer.from('SEGREDO-CRLV')), 'arquivo gravado cifrado');
  assert.deepEqual(g.readDocFile(1, atendente, doc.id).buffer, PDF);
  assert.throws(() => g.readDocFile(2, outra, doc.id), { status: 404 });
  // documento novo do mesmo tipo substitui (o antigo fica)
  r = g.addDoc(1, frotista, v.id, { kind: 'crlv', due_date: '2028-03-31' });
  assert.equal(r.list.filter((d) => d.status === 'ativo').length, 1);
  assert.equal(r.list.filter((d) => d.status === 'substituido').length, 1);
  assert.equal(db.prepare('SELECT licensing_due FROM fleet_vehicles WHERE id = ?').pluck().get(v.id), '2028-03-31');
  // data mais antiga não volta o vencimento do carro
  g.addDoc(1, frotista, v.id, { kind: 'crlv', due_date: '2026-01-01', replace: '0' });
  assert.equal(db.prepare('SELECT licensing_due FROM fleet_vehicles WHERE id = ?').pluck().get(v.id), '2028-03-31');
  // laudo GNV vencendo vira pendência do carro
  g.addDoc(1, frotista, v.id, { kind: 'gnv', due_date: addDays(day(), 10) });
  assert.ok(f.listVehicles(1).find((x) => x.id === v.id).alerts.some((a) => a.kind === 'documento' && /GNV/.test(a.text)));
  const gnv = db.prepare("SELECT id FROM fleet_vehicle_docs WHERE vehicle_id = ? AND kind = 'gnv'").pluck().get(v.id);
  assert.throws(() => g.cancelDoc(1, frotista, gnv, { reason: '' }), { code: 'MOTIVO_OBRIGATORIO' });
  g.cancelDoc(1, frotista, gnv, { reason: 'Lançado errado' });
  assert.ok(!f.listVehicles(1).find((x) => x.id === v.id).alerts.some((a) => a.kind === 'documento'));
  const ov = g.docsOverview(1, atendente, { days: 60 });
  assert.ok(Array.isArray(ov.list) && ov.missing.some((m) => m.vehicle_id === v.id));
  assert.equal(g.docsOverview(2, outra).list.filter((x) => x.vehicle_id === v.id).length, 0);
});

test('chaves: retirada, não retira duas vezes, devolução, atraso vira pendência, extravio com motivo', () => {
  const v = carro();
  let k = g.addKey(1, frotista, v.id, { label: 'Principal', hook: '12' });
  assert.throws(() => g.addKey(1, frotista, v.id, { label: 'principal' }), { code: 'CHAVE_EXISTE' });
  const id = k.list[0].id;
  k = g.moveKey(1, frotista, id, 'retirada', { holder_name: 'Motorista João', expected_back: addDays(day(), 1) });
  assert.equal(k.list[0].status, 'retirada');
  assert.throws(() => g.moveKey(1, frotista, id, 'retirada', { holder_name: 'Outro' }), { code: 'CHAVE_FORA' });
  db.prepare('UPDATE fleet_keys SET expected_back = ? WHERE id = ?').run(addDays(day(), -2), id);
  assert.ok(f.listVehicles(1).find((x) => x.id === v.id).alerts.some((a) => a.kind === 'chave'));
  assert.equal(g.keysBoard(1, atendente).summary.atrasadas >= 1, true);
  k = g.moveKey(1, frotista, id, 'devolucao', {});
  assert.equal(k.list[0].status, 'no_quadro');
  assert.throws(() => g.moveKey(1, frotista, id, 'extravio', {}), { code: 'MOTIVO_OBRIGATORIO' });
  assert.throws(() => g.moveKey(1, atendente, id, 'retirada', { holder_name: 'X' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => g.moveKey(2, outra, id, 'retirada', { holder_name: 'X' }), { status: 404 });
  assert.equal(k.moves.length, 3);
});

test('linha do tempo junta tudo e esconde OS de quem não tem manutencao.ver', () => {
  const v = carro();
  f.startUse(1, admin, v.id, { customer_name: 'Cliente Teste', km_out: 20000 });
  const use = db.prepare('SELECT id FROM fleet_uses WHERE vehicle_id = ?').pluck().get(v.id);
  f.endUse(1, admin, use, { km_in: 20500 });
  f.addService(1, admin, v.id, { kind: 'corretiva', date: day(), km: 20500, cost: '100' });
  g.addDoc(1, frotista, v.id, { kind: 'ipva', due_date: '2027-01-31', amount: '1200', exercise_year: 2027 }); // 149: valor e exercício
  g.addKey(1, frotista, v.id, { label: 'Reserva' });
  db.prepare("INSERT INTO fleet_work_orders (company_id, number, vehicle_id, plate, kind, status, problem, opened_date, created_by, created_at, updated_at) VALUES (1, 999, ?, ?, 'corretiva', 'aberta', 'Teste', ?, 1, 0, 0)").run(v.id, v.plate, day());
  const t = g.timeline(1, admin, v.id);
  for (const k of ['cadastro', 'saida', 'devolucao', 'manutencao', 'documento', 'chave', 'os']) assert.ok(t.counts[k] >= 1, k);
  const t2 = g.timeline(1, atendente, v.id);
  assert.equal(t2.counts.os, undefined);
  assert.ok(g.timeline(1, admin, v.id, { kinds: 'chave' }).list.every((e) => e.kind === 'chave'));
  assert.throws(() => g.timeline(2, outra, v.id), { status: 404 });
  assert.throws(() => g.timeline(1, lion, v.id), { code: 'SEM_PERMISSAO' });
});

test('TCO: depreciação com valor de mercado informado, custos de operação e permissão de ver custos', () => {
  const v = carro(1, { purchase: '80.000,00', purchase_date: addDays(day(), -400) });
  f.addService(1, admin, v.id, { kind: 'corretiva', date: addDays(day(), -10), cost: '1.000,00' });
  assert.throws(() => dv.tco(1, atendente, v.id), { code: 'SEM_PERMISSAO' });
  let t = dv.tco(1, admin, v.id);
  assert.equal(t.depreciation_cents, null);
  assert.ok(t.missing.some((m) => /mercado/.test(m)));
  assert.equal(t.operating_cents, 100000);
  assert.throws(() => dv.setMarketValue(1, frotista, v.id, { value: '60000' }), { code: 'FONTE_OBRIGATORIA' });
  dv.setMarketValue(1, frotista, v.id, { value: '60.000,00', source: 'Tabela FIPE consultada' });
  t = dv.tco(1, admin, v.id);
  assert.equal(t.depreciation_cents, 2000000);
  assert.equal(t.tco_cents, 2100000);
  assert.ok(t.tco_month_cents > 0);
  assert.ok(t.series.length >= 13);
  assert.ok(t.economic_life.best_month);
  const r = dv.renewal(1, vendedor);
  assert.ok(r.list.some((x) => x.id === v.id));
  assert.equal(r.policy.max_months, null);
  assert.throws(() => dv.savePolicy(1, frotista, { max_months: 24 }), { code: 'SEM_PERMISSAO' });
  dv.savePolicy(1, vendedor, { max_months: 12 });
  assert.ok(dv.renewal(1, vendedor).list.find((x) => x.id === v.id).reasons.some((m) => /Idade/.test(m)));
  assert.equal(dv.renewal(2, outra).list.some((x) => x.id === v.id), false);
});

test('desmobilização e venda: anúncio, propostas, aceite e conclusão só com frota.vender e valor confirmado', () => {
  const v = carro(1, { purchase: '70000', purchase_date: addDays(day(), -700) });
  g.addKey(1, frotista, v.id, { label: 'Principal' });
  g.scheduleItem(1, frotista, v.id, { item_id: g.vehiclePm(1, admin, v.id).items[0].item_id, date: addDays(day(), 5) });
  assert.throws(() => dv.createDisposal(1, atendente, { vehicle_id: v.id }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => dv.createDisposal(1, lion, { vehicle_id: v.id }), { code: 'SEM_PERMISSAO' });
  let d = dv.createDisposal(1, frotista, { vehicle_id: v.id, reason: 'venda', motive: 'Idade' });
  assert.equal(d.status, 'planejada');
  assert.match(d.listing_text, /Fiat Argo/);
  assert.throws(() => dv.createDisposal(1, frotista, { vehicle_id: v.id }), { code: 'JA_EM_ANDAMENTO' });
  assert.throws(() => dv.announce(1, frotista, d.id, {}), { code: 'PRECO_OBRIGATORIO' });
  d = dv.announce(1, frotista, d.id, { asking: '65.000,00', channel: 'Site e lojistas' });
  assert.equal(d.status, 'anunciada');
  d = dv.addOffer(1, frotista, d.id, { buyer_name: 'Comprador A', amount: '60.000,00' });
  d = dv.addOffer(1, frotista, d.id, { buyer_name: 'Comprador B', amount: '62.000,00', buyer_doc: '12345678909' });
  const best = d.offers.find((o) => o.buyer_name === 'Comprador B');
  assert.throws(() => dv.decideOffer(1, frotista, d.id, best.id, 'aceitar', { confirm_cents: 6200000 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => dv.decideOffer(1, vendedor, d.id, best.id, 'aceitar', { confirm_cents: 6000000 }), { code: 'CONFIRMAR_VALOR' });
  d = dv.decideOffer(1, vendedor, d.id, best.id, 'aceitar', { confirm_cents: 6200000 });
  assert.equal(d.status, 'proposta_aceita');
  // carro com cliente não sai da frota
  f.startUse(1, admin, v.id, { customer_name: 'Cliente', km_out: 20000 });
  assert.throws(() => dv.complete(1, vendedor, d.id, { confirm_cents: 6200000 }), { code: 'CARRO_FORA' });
  f.endUse(1, admin, db.prepare('SELECT id FROM fleet_uses WHERE vehicle_id = ? AND returned_at IS NULL').pluck().get(v.id), { km_in: 20300 });
  assert.throws(() => dv.complete(1, frotista, d.id, { confirm_cents: 6200000 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => dv.complete(1, vendedor, d.id, { confirm_cents: 1 }), { code: 'CONFIRMAR_VALOR' });
  d = dv.complete(1, vendedor, d.id, { confirm_cents: 6200000, km: 20300 });
  assert.equal(d.status, 'concluida');
  const car = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ?').get(v.id);
  assert.equal(car.status, 'vendido');
  assert.equal(car.sale_cents, 6200000);
  assert.equal(car.sale_date, day());
  assert.equal(db.prepare("SELECT COUNT(*) FROM fleet_keys WHERE vehicle_id = ? AND status <> 'inativa'").pluck().get(v.id), 0);
  assert.equal(db.prepare("SELECT COUNT(*) FROM fleet_services WHERE vehicle_id = ? AND status = 'agendada'").pluck().get(v.id), 0);
  assert.equal(d.offers.find((o) => o.buyer_name === 'Comprador A').status, 'recusada');
  assert.ok(g.timeline(1, admin, v.id).counts.venda >= 4);
  assert.throws(() => dv.disposalDetail(2, outra, d.id), { status: 404 });
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'frota.desmobilizacao_concluida' AND entity_id = ?").get(String(v.id)));
  // carro vendido não gera mais pendência de preventiva
  assert.ok(!f.listVehicles(1).find((x) => x.id === v.id).alerts.some((a) => a.kind === 'preventiva'));
});

test('baixa sem venda (perda total) deixa o carro inativo; cancelar com proposta aceita exige frota.vender', () => {
  const v = carro();
  let d = dv.createDisposal(1, frotista, { vehicle_id: v.id, reason: 'perda_total' });
  d = dv.complete(1, vendedor, d.id, { confirm_cents: 0 });
  assert.equal(db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').pluck().get(v.id), 'inativo');
  const w = carro();
  let e = dv.createDisposal(1, frotista, { vehicle_id: w.id, asking: '50000' });
  e = dv.addOffer(1, frotista, e.id, { buyer_name: 'C', amount: '50000' });
  e = dv.decideOffer(1, vendedor, e.id, e.offers[0].id, 'aceitar', { confirm_cents: 5000000 });
  assert.throws(() => dv.cancelDisposal(1, frotista, e.id, { reason: 'Desistiu da venda' }), { code: 'SEM_PERMISSAO' });
  e = dv.cancelDisposal(1, vendedor, e.id, { reason: 'Comprador desistiu' });
  assert.equal(e.status, 'cancelada');
  assert.equal(db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').pluck().get(w.id), 'disponivel');
});

test('rotas HTTP: permissões, isolamento entre empresas e upload de documento', async () => {
  const v = carro();
  let r = await call(4, `/api/frota/veiculos/${v.id}/linha-do-tempo`);
  assert.equal(r.status, 200);
  r = await call(5, `/api/frota/veiculos/${v.id}/linha-do-tempo`);
  assert.equal(r.status, 404);
  r = await call(4, '/api/frota/preventiva/agenda');
  assert.equal(r.status, 200);
  r = await call(4, '/api/frota/preventiva/planos', { method: 'POST', body: JSON.stringify(PLANO) });
  assert.equal(r.status, 403);
  r = await call(4, `/api/frota/veiculos/${v.id}/tco`);
  assert.equal(r.status, 403);
  r = await call(3, `/api/frota/veiculos/${v.id}/tco`);
  assert.equal(r.status, 200);
  const fd = new FormData();
  fd.append('kind', 'seguro'); fd.append('due_date', '2027-06-30'); fd.append('amount', '3600'); fd.append('valid_from', '2026-07-01'); fd.append('valid_to', '2027-06-30'); // 149
  fd.append('file', new Blob([PDF], { type: 'application/pdf' }), 'apolice.pdf');
  r = await call(2, `/api/frota/veiculos/${v.id}/documentos`, { method: 'POST', body: fd });
  assert.equal(r.status, 200);
  const docId = (await r.json()).list[0].id;
  r = await call(4, `/api/frota/documentos/${docId}/arquivo`);
  assert.equal(r.status, 200);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), PDF);
  r = await call(5, `/api/frota/documentos/${docId}/arquivo`);
  assert.equal(r.status, 404);
  r = await call(2, '/api/frota/desmobilizacao', { method: 'POST', body: JSON.stringify({ vehicle_id: v.id }) });
  assert.equal(r.status, 200);
  const d = await r.json();
  r = await call(2, `/api/frota/desmobilizacao/${d.id}/concluir`, { method: 'POST', body: JSON.stringify({ buyer_name: 'X', amount: '10', confirm_cents: 1000 }) });
  assert.equal(r.status, 403);
  r = await call(5, `/api/frota/desmobilizacao/${d.id}`);
  assert.equal(r.status, 404);
  r = await call(2, '/api/frota/chaves/999999/retirada', { method: 'POST', body: JSON.stringify({ holder_name: 'X' }) });
  assert.equal(r.status, 404);
});

test('funcionário restrito às suas unidades: só vê e mexe nos carros delas', async () => {
  const unit = (name) => Number(db.prepare('INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, ?, 1, 0, 0)').run(name).lastInsertRowid);
  const ua = unit('Unidade A FG'); const ub = unit('Unidade B FG');
  db.prepare('INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (6, \'U6\', \'fg6\', \'x\', \'agent\', 1)').run();
  db.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (6, ?)').run(ua);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (6, 1, 1, 0)').run();
  const restrito = U(6, 'agent', 1, '["frota.editar"]');
  const va = carro(1, { unit_id: ua }); const vb = carro(1, { unit_id: ub });
  g.addKey(1, frotista, vb.id, { label: 'Principal' });
  assert.ok(g.vehiclePm(1, restrito, va.id));
  assert.throws(() => g.vehiclePm(1, restrito, vb.id), { status: 404 });
  assert.throws(() => g.addDoc(1, restrito, vb.id, { kind: 'ipva', due_date: '2027-01-31' }), { status: 404 });
  assert.equal(g.keysBoard(1, restrito).list.some((k) => k.vehicle_id === vb.id), false);
  assert.equal(g.pmAgenda(1, restrito).list.some((x) => x.vehicle_id === vb.id), false);
  assert.throws(() => dv.createDisposal(1, restrito, { vehicle_id: vb.id }), { status: 404 });
});
