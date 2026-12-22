// Frente 187 (bloco B, src/locavia-187-frota.js): reabrir OS concluída e desfazer cancelamento (conta paga ou em
// aberto = 409, sem conta em dobro), etapas do orçamento travando "Gerar compra", equipamentos do modelo ligados ao
// estoque e movimentação automática do implemento com o trator. Permissão, outra empresa, unidade e Lion.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-187b-'));

let db, F, ORD, O170, IM, B, FIN, unA, unB, n = 0;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const mecanico = U(2, 'agent', 1, '["manutencao.ver","manutencao.editar","frota.editar"]');
const outra = U(5, 'admin', 2);
const restrito = U(6, 'agent', 1, '["manutencao.ver","manutencao.editar","manutencao.aprovar","frota.editar"]');
const lion = { type: 'lion' };
const CNPJ = '11222333000181';
const now = () => Math.floor(Date.now() / 1000);
const code = (fn) => { try { fn(); return 'OK'; } catch (e) { return e.code || e.name; } };
const stat = (fn) => { try { fn(); return 200; } catch (e) { return e.status || (e.name === 'PermissionError' ? 403 : e.code === 'NAO_ENCONTRADO' ? 404 : 400); } };
const count = (sql, ...a) => db.prepare(sql).pluck().get(...a);
const car = ({ unit = null, company = 1, brand = 'Fiat', model = 'Mobi' } = {}) => { n += 1; const plate = `OSB${n}A${String(n).padStart(2, '0')}`; return { id: Number(db.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, km, status, unit_id, created_at, updated_at) VALUES (?, ?, ?, ?, 1000, 'disponivel', ?, ?, ?)").run(company, plate, brand, model, unit, now(), now()).lastInsertRowid), plate }; };
const statusOf = (id) => db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').pluck().get(id);
/** OS aprovada, em execução e concluída (com ou sem conta a pagar). */
function concluida(v, { conta = false } = {}) {
  const w = ORD.createOrder(1, admin, { vehicle_id: v.id, kind: 'corretiva', km: '1100', problem: 'Troca de pastilhas', supplier_name: 'Oficina X', supplier_doc: CNPJ });
  ORD.setItems(1, admin, w.id, [{ kind: 'servico', description: 'Mão de obra', qty: 1, unit: '200,00' }]);
  ORD.submitQuote(1, admin, w.id); ORD.approve(1, admin, w.id, {}); ORD.start(1, admin, w.id, {});
  return ORD.finish(1, admin, w.id, conta ? { conta_pagar: 1, due_date: '2030-01-10' } : {});
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  F = await import('../src/locavia-187-frota.js');
  ORD = await import('../src/frota/ordens.js'); O170 = await import('../src/frota/os-170.js'); IM = await import('../src/frota/implementos.js');
  B = await import('../src/frota/p170-base.js'); FIN = await import('../src/financeiro.js');
  const t = now();
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, co, role] of [[1, 1, 'admin'], [2, 1, 'agent'], [5, 2, 'admin'], [6, 1, 'agent']]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u187b_${id}`, role, co);
  const un = (nome, cod) => Number(db.prepare('INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, ?, ?, 1, ?, ?)').run(nome, cod, t, t).lastInsertRowid);
  unA = un('Matriz 187b', 'A87B'); unB = un('Filial 187b', 'B87B');
  db.prepare('INSERT OR IGNORE INTO user_units (user_id, unit_id) VALUES (6, ?)').run(unA);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (6, 1, 1, 0)').run();
});

test('187.7 reabrir OS concluída: volta à execução, carro na oficina, manutenção antiga cancelada e nenhuma conta criada', () => {
  const v = car({ unit: unA });
  const w = concluida(v);
  assert.equal(statusOf(v.id), 'disponivel');
  assert.equal(stat(() => F.reopenOrder(1, mecanico, w.id, { reason: 'faltou trocar o disco' })), 403, 'quem só edita não reabre');
  assert.equal(stat(() => F.reopenOrder(1, lion, w.id, { reason: 'faltou trocar o disco' })), 403);
  assert.equal(stat(() => F.reopenOrder(2, outra, w.id, { reason: 'faltou trocar o disco' })), 404);
  assert.equal(code(() => F.reopenOrder(1, admin, w.id, {})), 'SEM_MOTIVO');
  const fin = count('SELECT COUNT(*) FROM fin_entries');
  const r = F.reopenOrder(1, admin, w.id, { reason: 'faltou trocar o disco' });
  assert.equal(r.status, 'em_execucao'); assert.equal(statusOf(v.id), 'manutencao');
  const row = db.prepare('SELECT status, finished_date, final_cost_cents, service_id FROM fleet_work_orders WHERE id = ?').get(w.id);
  assert.deepEqual(row, { status: 'em_execucao', finished_date: null, final_cost_cents: null, service_id: null });
  assert.equal(count("SELECT COUNT(*) FROM fleet_services WHERE work_order_id = ? AND status = 'feita'", w.id), 0, 'custo antigo sai da rentabilidade');
  assert.equal(count('SELECT COUNT(*) FROM fin_entries'), fin, 'reabrir não cria conta');
  ORD.finish(1, admin, w.id, {});
  assert.equal(count("SELECT COUNT(*) FROM fleet_services WHERE work_order_id = ? AND status = 'feita'", w.id), 1, 'depois de concluir de novo: uma manutenção só');
  assert.equal(statusOf(v.id), 'disponivel');
  assert.equal(F.closedOrders(1, admin).history[0].action, 'reabrir');
  assert.equal(code(() => F.reopenOrder(1, admin, ORD.createOrder(1, admin, { vehicle_id: v.id, kind: 'corretiva', km: '1200', problem: 'Aberta' }).id, { reason: 'não está concluída' })), 'SITUACAO_INVALIDA');
});

test('187.7 conta a pagar da OS: paga = não reabre (409); em aberto = cancela antes; sem conta em dobro', () => {
  const v = car({ unit: unA });
  const w = concluida(v, { conta: true });
  const finId = db.prepare('SELECT fin_entry_id FROM fleet_work_orders WHERE id = ?').pluck().get(w.id);
  assert.ok(finId);
  let e; try { F.reopenOrder(1, admin, w.id, { reason: 'serviço incompleto' }); } catch (x) { e = x; }
  assert.equal(e.code, 'CONTA_ABERTA'); assert.equal(e.status, 409);
  db.prepare("UPDATE fin_entries SET status = 'pago', paid_at = '2030-01-10' WHERE id = ?").run(finId);
  try { F.reopenOrder(1, admin, w.id, { reason: 'serviço incompleto' }); } catch (x) { e = x; }
  assert.equal(e.code, 'CONTA_PAGA'); assert.equal(e.status, 409);
  assert.equal(F.closedOrders(1, admin).list.find((x) => x.id === w.id).block, 'conta a pagar já paga');
  db.prepare("UPDATE fin_entries SET status = 'cancelado' WHERE id = ?").run(finId);
  assert.equal(F.reopenOrder(1, admin, w.id, { reason: 'serviço incompleto' }).status, 'em_execucao');
  ORD.finish(1, admin, w.id, { conta_pagar: 1, due_date: '2030-02-10' });
  assert.equal(count("SELECT COUNT(*) FROM fin_entries WHERE source_ref = ? AND status <> 'cancelado'", `os:${w.id}`), 1, 'uma conta viva só');
  // rascunho aprovado e pago da frente 170 também trava
  const v2 = car({ unit: unA }); const w2 = concluida(v2);
  const [d] = B.createDrafts(1, admin, 'os', w2.id, [{ label: 'OS', audience: 'fornecedor', doc: CNPJ, name: 'Oficina X', description: 'Pagamento da OS', amount_cents: 20000, due_date: '2030-01-10' }]);
  assert.equal(F.reopenOrder(1, admin, w2.id, { reason: 'rascunho não trava' }).status, 'em_execucao', 'rascunho ainda não aprovado não impede');
  ORD.finish(1, admin, w2.id, {});
  B.approveDrafts(1, admin, [d]);
  assert.equal(code(() => F.reopenOrder(1, admin, w2.id, { reason: 'agora tem conta' })), 'CONTA_ABERTA');
  db.prepare("UPDATE fin_entries SET status = 'pago' WHERE id = (SELECT fin_entry_id FROM p170_fin_drafts WHERE id = ?)").run(d);
  assert.equal(code(() => F.reopenOrder(1, admin, w2.id, { reason: 'agora está paga' })), 'CONTA_PAGA');
});

test('187.7 reabrir: unidade do usuário restrito e carro em uso', () => {
  const vB = car({ unit: unB }); const wB = concluida(vB);
  assert.equal(stat(() => F.reopenOrder(1, restrito, wB.id, { reason: 'outra unidade' })), 404);
  assert.equal(F.closedOrders(1, restrito).list.some((x) => x.id === wB.id), false);
  db.prepare("INSERT INTO fleet_uses (company_id, vehicle_id, kind, customer_name, start_date, created_at, updated_at) VALUES (1, ?, 'locacao', 'Cliente', '2027-01-01', ?, ?)").run(vB.id, now(), now());
  assert.equal(code(() => F.reopenOrder(1, admin, wB.id, { reason: 'carro alugado' })), 'VEICULO_EM_USO');
});

test('187.7 desfazer cancelamento: volta para aprovada (orçamento igual) ou aberta; nunca direto para execução', () => {
  const v = car({ unit: unA });
  const w = ORD.createOrder(1, admin, { vehicle_id: v.id, kind: 'corretiva', km: '1100', problem: 'Barulho', supplier_name: 'Oficina X' });
  ORD.setItems(1, admin, w.id, [{ kind: 'servico', description: 'Diagnóstico', qty: 1, unit: '100,00' }]);
  ORD.submitQuote(1, admin, w.id); ORD.approve(1, admin, w.id, {}); ORD.start(1, admin, w.id, {});
  ORD.cancel(1, admin, w.id, { reason: 'cliente desistiu' });
  assert.equal(stat(() => F.undoCancel(1, mecanico, w.id, { reason: 'cancelada por engano' })), 403);
  assert.equal(stat(() => F.undoCancel(1, lion, w.id, { reason: 'cancelada por engano' })), 403);
  assert.equal(stat(() => F.undoCancel(2, outra, w.id, { reason: 'cancelada por engano' })), 404);
  assert.equal(F.undoCancel(1, admin, w.id, { reason: 'cancelada por engano' }).status, 'aprovada');
  assert.equal(statusOf(v.id), 'disponivel', 'o carro não volta sozinho para a oficina');
  assert.equal(db.prepare('SELECT cancel_reason FROM fleet_work_orders WHERE id = ?').pluck().get(w.id), null);
  assert.equal(ORD.start(1, admin, w.id, {}).status, 'em_execucao', 'segue o fluxo normal');
  const w2 = ORD.createOrder(1, admin, { vehicle_id: v.id, kind: 'corretiva', km: '1100', problem: 'Sem orçamento' });
  ORD.cancel(1, admin, w2.id, { reason: 'duplicada' });
  assert.equal(F.undoCancel(1, admin, w2.id, { reason: 'não era duplicada' }).status, 'aberta');
  assert.equal(code(() => F.undoCancel(1, admin, w2.id, { reason: 'de novo não pode' })), 'SITUACAO_INVALIDA');
});

test('187.11 etapas do orçamento: ordem das etapas e trava do "Gerar compra" (opção da empresa, ligada por padrão)', () => {
  const v = car({ unit: unA });
  const w = ORD.createOrder(1, admin, { vehicle_id: v.id, kind: 'corretiva', km: '1100', problem: 'Embreagem', supplier_name: 'Oficina X' });
  assert.equal(F.quoteSteps(1, mecanico, w.id).required, true, 'padrão do LOCAVIA: exigir');
  assert.equal(code(() => F.assertQuoteSteps(1, w.id)), 'ORCAMENTO_ETAPAS');
  assert.equal(stat(() => F.saveQuoteSteps(1, U(9), w.id, { requested_on: '2026-12-01' })), 403);
  assert.equal(stat(() => F.saveQuoteSteps(1, lion, w.id, { requested_on: '2026-12-01' })), 403);
  assert.equal(stat(() => F.saveQuoteSteps(2, outra, w.id, { requested_on: '2026-12-01' })), 404);
  assert.equal(code(() => F.saveQuoteSteps(1, mecanico, w.id, { received_on: '2026-12-02' })), 'ETAPA_FORA_DE_ORDEM');
  assert.equal(code(() => F.saveQuoteSteps(1, mecanico, w.id, { requested_on: '2026-12-05', received_on: '2026-12-02' })), 'DATA_INVALIDA');
  assert.equal(F.saveQuoteSteps(1, mecanico, w.id, { requested_on: '2026-12-01', requested_note: 'por WhatsApp' }).complete, false);
  assert.equal(code(() => F.assertQuoteSteps(1, w.id)), 'ORCAMENTO_ETAPAS');
  const s = F.saveQuoteSteps(1, mecanico, w.id, { received_on: '2026-12-03', received_value: '1.250,00' });
  assert.equal(s.complete, true); assert.equal(s.received_cents, 125000); assert.equal(s.requested_by_name, 'U2');
  assert.equal(code(() => F.assertQuoteSteps(1, w.id)), 'OK');
  // a opção: só o administrador desliga; desligada, não trava
  const w2 = ORD.createOrder(1, admin, { vehicle_id: v.id, kind: 'corretiva', km: '1100', problem: 'Sem etapas' });
  assert.equal(stat(() => F.setOption(1, mecanico, 'lv187_os_orcamento_etapas', 0)), 403);
  assert.equal(stat(() => F.setOption(1, admin, 'nao_existe', 0)), 404);
  assert.equal(F.setOption(1, admin, 'lv187_os_orcamento_etapas', 0).options.lv187_os_orcamento_etapas.on, false);
  assert.equal(code(() => F.assertQuoteSteps(1, w2.id)), 'OK');
  F.setOption(1, admin, 'lv187_os_orcamento_etapas', 1);
  assert.equal(code(() => F.assertQuoteSteps(1, w2.id)), 'ORCAMENTO_ETAPAS');
  assert.equal(code(() => F.assertQuoteSteps(2, w2.id)), 'ORCAMENTO_ETAPAS', 'outra empresa não aproveita as etapas desta');
  // a rota de "Gerar compra" passa pelo guarda
  const guard = F.osQuoteGuard({ auth: (req, res, next) => { req.user = admin.user; next(); }, companyOf: (u) => u.company_id });
  const call = (url, method = 'POST') => { const out = { status: 200 }; guard({ method, path: url }, { status(c) { out.status = c; return { json: (j) => { out.body = j; } }; } }, () => { out.next = true; }); return out; };
  assert.equal(call(`/os/${w2.id}/gerar-compra`).status, 409);
  assert.equal(call(`/os/${w.id}/gerar-compra`).next, true);
  assert.equal(call(`/os/${w2.id}`, 'GET').next, true, 'outras rotas passam direto');
  assert.equal(F.openOrdersSteps(1, restrito).some((x) => x.id === w.id), true);
});

test('187.8 equipamentos do modelo: item de série e acessório, ligação com o estoque, carros do modelo', async () => {
  const CP = await import('../src/compras.js');
  const cat = Number(db.prepare("INSERT INTO vehicle_categories (company_id, name, code, active) VALUES (1, 'Econômico 187', 'E187', 1)").run().lastInsertRowid);
  const m1 = Number(db.prepare("INSERT INTO vehicle_models (company_id, category_id, brand, model, year, created_at, updated_at) VALUES (1, ?, 'Fiat', 'Mobi', 2025, 0, 0)").run(cat).lastInsertRowid);
  const catX = Number(db.prepare("INSERT INTO vehicle_categories (company_id, name, code, active) VALUES (2, 'Outra', 'X', 1)").run().lastInsertRowid);
  const mX = Number(db.prepare("INSERT INTO vehicle_models (company_id, category_id, brand, model, year, created_at, updated_at) VALUES (2, ?, 'Fiat', 'Mobi', 2025, 0, 0)").run(catX).lastInsertRowid);
  const item = CP.createItem(1, admin, { code: 'TRI-01', description: 'Triângulo de sinalização', unit: 'un', category: 'acessorio' });
  assert.equal(stat(() => F.saveEquipment(1, U(9), m1, null, { name: 'Triângulo' })), 403);
  assert.equal(stat(() => F.saveEquipment(1, lion, m1, null, { name: 'Triângulo' })), 403);
  assert.equal(stat(() => F.saveEquipment(1, admin, mX, null, { name: 'Triângulo' })), 404, 'modelo de outra empresa');
  assert.equal(code(() => F.saveEquipment(1, admin, m1, null, { name: 'Triângulo', stock_item_id: 99999 })), 'OPCAO_INVALIDA');
  const r = F.saveEquipment(1, mecanico, m1, null, { name: 'Triângulo', kind: 'serie', qty: 1, stock_item_id: item.id });
  assert.equal(r.items[0].stock_label, 'TRI-01 — Triângulo de sinalização');
  assert.equal(code(() => F.saveEquipment(1, admin, m1, null, { name: 'triângulo' })), 'JA_EXISTE');
  F.saveEquipment(1, admin, m1, null, { name: 'Cadeirinha', kind: 'acessorio', qty: 2 });
  const d = F.modelEquipment(1, admin, m1);
  assert.equal(d.items.length, 2); assert.ok(d.vehicles.length >= 4, 'carros Fiat Mobi da frota');
  assert.equal(F.modelEquipment(1, restrito, m1).vehicles.every((x) => db.prepare('SELECT unit_id FROM fleet_vehicles WHERE id = ?').pluck().get(x.id) === unA), true, 'restrito só vê os carros da unidade dele');
  assert.equal(F.saveEquipment(1, admin, m1, r.items[0].id, { active: 0 }).items.find((x) => x.name === 'Triângulo').active, 0, 'desativa, não apaga');
  assert.equal(F.models(1, admin).find((x) => x.id === m1).equipment, 1);
  assert.equal(F.models(2, outra).some((x) => x.id === m1), false);
  assert.equal(stat(() => F.modelEquipment(2, outra, m1)), 404);
});

test('187.14 implemento acompanha o trator sozinho (padrão ligado); desligado, não acompanha', () => {
  const cls = IM.saveClass(1, admin, null, { name: 'Carreta 187', implement: 1 });
  const trator = car({ unit: unA, brand: 'Scania', model: 'R450' }); const carreta = car({ unit: unA, brand: 'Randon', model: 'SR' });
  IM.setVehicleClass(1, admin, carreta.id, cls.id);
  IM.couple(1, admin, trator.id, { implement_id: carreta.id });
  db.prepare("UPDATE fleet_vehicles SET status = 'locado' WHERE id = ?").run(trator.id); // qualquer caminho que mude o trator
  assert.equal(statusOf(carreta.id), 'locado');
  const m = F.implementMoves(1, admin);
  assert.equal(m.on, true); assert.equal(m.moves[0].implement_plate, carreta.plate); assert.equal(m.moves[0].status_after, 'locado');
  assert.equal(F.implementMoves(2, outra).moves.length, 0);
  assert.equal(stat(() => F.setOption(1, mecanico, 'lv187_implemento_auto', 0)), 403);
  F.setOption(1, admin, 'lv187_implemento_auto', 0);
  db.prepare("UPDATE fleet_vehicles SET status = 'disponivel' WHERE id = ?").run(trator.id);
  assert.equal(statusOf(carreta.id), 'locado', 'opção desligada: fica como estava (vale o botão Sincronizar)');
  assert.equal(IM.syncFromTractor(1, admin, trator.id).moved.length, 1);
  F.setOption(1, admin, 'lv187_implemento_auto', 1);
  IM.uncouple(1, admin, db.prepare('SELECT id FROM p170_implement_links WHERE implement_id = ?').pluck().get(carreta.id), {});
  db.prepare("UPDATE fleet_vehicles SET status = 'manutencao' WHERE id = ?").run(trator.id);
  assert.equal(statusOf(carreta.id), 'disponivel', 'desengatado não acompanha');
  db.prepare("UPDATE fleet_vehicles SET status = 'vendido' WHERE id = ?").run(trator.id);
  assert.equal(count('SELECT COUNT(*) FROM lv187_implement_moves'), 1);
});
