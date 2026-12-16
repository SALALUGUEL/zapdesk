// Sinistros e seguros (Missão M10): apólices por veículo/frota com alerta de vencimento, sinistros com fluxo,
// decisões com dinheiro só por pessoa com sinistros.decidir (Lion nunca), carro "Sinistrado", OS do conserto (M09),
// nenhuma conta paga/cobrada sozinha, rentabilidade sem contar duas vezes, anexos cifrados, isolamento e rotas.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-sin-'));
let db, s, f, ordens, rent, perms, dash, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const operador = U(2, 'agent', 1, '["sinistros.ver","sinistros.editar"]');
const gestor = U(3, 'agent', 1, '["sinistros.ver","sinistros.decidir"]');
const atendente = U(4); // permissões padrão: vê a frota, não vê sinistros
const outra = U(5, 'admin', 2);
const financeiro = U(6, 'agent', 1, '["sinistros.ver","sinistros.editar","sinistros.decidir","financeiro.ver","financeiro.editar","manutencao.ver","manutencao.editar"]');
const lion = { type: 'lion' };
const CNPJ = '11222333000181';
const CPF = '52998224725';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (n) => new Date(Date.parse(`${today()}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  s = await import('../src/frota/sinistros.js');
  f = await import('../src/frota/store.js');
  ordens = await import('../src/frota/ordens.js');
  rent = await import('../src/frota/rentabilidade.js');
  perms = await import('../src/core/permissions.js');
  dash = await import('../src/lion/dashboard.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2], [6, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, c);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: operador.user, 3: gestor.user, 4: atendente.user, 5: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/sinistros', s.sinistrosRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body && !(opts.body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) } });
let seq = 0;
const carro = (cid = 1, extra = {}) => { seq += 1; return f.createVehicle(cid, cid === 1 ? admin : outra, { plate: `SNA${seq % 10}${String.fromCharCode(65 + Math.floor(seq / 10))}${String(seq).padStart(2, '0')}`, brand: 'VW', model: 'Polo', km: 5000, ...extra }); };
const apolice = (cid, actor, ids, extra = {}) => s.createPolicy(cid, actor, { scope: ids.length > 1 ? 'frota' : 'veiculo', policy_number: `AP-${seq}-${Math.random().toString(36).slice(2, 6)}`, insurer_name: 'Seguradora Teste', insurer_doc: CNPJ, start_date: addDays(-300), end_date: addDays(65), franchise: '3.500,00', premium: '4.800,00', vehicle_ids: ids, ...extra });

test('permissões novas existem e são só de pessoas; Lion nunca vê nem decide', () => {
  for (const p of ['sinistros.ver', 'sinistros.editar', 'sinistros.decidir']) {
    assert.ok(perms.PERMISSIONS[p], p);
    assert.ok(perms.HUMAN_ONLY.has(p), `${p} é HUMAN_ONLY`);
    assert.equal(perms.can(lion, p), false);
  }
  assert.equal(perms.can(atendente, 'sinistros.ver'), false);
  assert.equal(perms.can(admin, 'sinistros.decidir'), true);
  assert.throws(() => s.listClaims(1, lion), { code: 'SEM_PERMISSAO' });
  assert.throws(() => s.listPolicies(1, atendente), { code: 'SEM_PERMISSAO' });
  assert.ok(f.STATUS.sinistrado, 'Frota tem a situação Sinistrado');
});

test('apólice por veículo e de frota: validação, vigência, vencimento do seguro na Frota e alerta de vencendo', () => {
  const v1 = carro(); const v2 = carro(); const v3 = carro();
  assert.throws(() => s.createPolicy(1, operador, { policy_number: 'X', insurer_name: 'Y', start_date: today(), end_date: addDays(10) }), { code: 'SEM_VEICULO' });
  assert.throws(() => s.createPolicy(1, operador, { policy_number: 'X', insurer_name: 'Y', start_date: addDays(5), end_date: today(), vehicle_ids: [v1.id] }), { code: 'DATA_INVALIDA' });
  assert.throws(() => s.createPolicy(1, operador, { scope: 'veiculo', policy_number: 'X', insurer_name: 'Y', start_date: today(), end_date: addDays(10), vehicle_ids: [v1.id, v2.id] }), { code: 'VEICULOS_DEMAIS' });
  assert.throws(() => s.createPolicy(1, operador, { policy_number: 'X', insurer_name: 'Y', insurer_doc: '123', start_date: today(), end_date: addDays(10), vehicle_ids: [v1.id] }), { code: 'DOC_INVALIDO' });
  assert.throws(() => s.createPolicy(1, gestor, { policy_number: 'X', insurer_name: 'Y', start_date: today(), end_date: addDays(10), vehicle_ids: [v1.id] }), { code: 'SEM_PERMISSAO' }); // decide mas não edita
  const p = s.createPolicy(1, operador, { scope: 'veiculo', policy_number: 'AP-001', insurer_name: 'Seguradora A', broker_name: 'Corretora B', start_date: addDays(-340), end_date: addDays(20), franchise: '2.000', premium: '3000', installments: 4, coverages: 'Colisão\nRoubo', vehicle_ids: [v1.id] });
  assert.equal(p.vigencia, 'vencendo');
  assert.equal(p.franchise_cents, 200000);
  assert.equal(p.vehicles.length, 1);
  assert.equal(db.prepare('SELECT insurance_due FROM fleet_vehicles WHERE id = ?').get(v1.id).insurance_due, addDays(20)); // Frota acompanha
  const fp = s.createPolicy(1, operador, { scope: 'frota', policy_number: 'FROTA-1', insurer_name: 'Seguradora A', start_date: addDays(-10), end_date: addDays(355), vehicle_ids: [v2.id, v3.id] });
  assert.equal(fp.vigencia, 'vigente');
  assert.equal(fp.vehicles.length, 2);
  // retirar veículo de apólice de frota não apaga o vínculo
  const fp2 = s.updatePolicy(1, operador, fp.id, { vehicle_ids: [v2.id] });
  assert.equal(fp2.vehicles.length, 1);
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_insurance_policy_vehicles WHERE policy_id = ?').pluck().get(fp.id), 2);
  assert.ok(db.prepare('SELECT removed_at FROM fleet_insurance_policy_vehicles WHERE policy_id = ? AND vehicle_id = ?').get(fp.id, v3.id).removed_at);
  // alerta de vencimento
  assert.ok(s.expiringPolicies(1).some((x) => x.id === p.id));
  assert.ok(!s.expiringPolicies(1).some((x) => x.id === fp.id));
  // renovada: não alerta mais
  s.createPolicy(1, operador, { policy_number: 'AP-001-R', insurer_name: 'Seguradora A', start_date: addDays(21), end_date: addDays(385), vehicle_ids: [v1.id] });
  assert.ok(!s.expiringPolicies(1).some((x) => x.id === p.id));
  assert.equal(db.prepare('SELECT insurance_due FROM fleet_vehicles WHERE id = ?').get(v1.id).insurance_due, addDays(385));
  // vencida sem renovação
  const v4 = carro();
  const old = s.createPolicy(1, operador, { policy_number: 'OLD', insurer_name: 'S', start_date: addDays(-370), end_date: addDays(-5), vehicle_ids: [v4.id] });
  const e = s.expiringPolicies(1).find((x) => x.id === old.id);
  assert.equal(e.vigencia, 'vencida');
  assert.deepEqual(e.uncovered, [v4.plate]);
  assert.ok(s.listPolicies(1, operador, { vigencia: 'vencidas' }).some((x) => x.id === old.id));
  // cancelar exige motivo e não apaga
  assert.throws(() => s.cancelPolicy(1, operador, old.id, {}), { code: 'SEM_MOTIVO' });
  const c = s.cancelPolicy(1, operador, old.id, { reason: 'Carro vai ser vendido' });
  assert.equal(c.status, 'cancelada');
  assert.ok(db.prepare('SELECT 1 FROM fleet_insurance_policies WHERE id = ?').get(old.id));
  assert.throws(() => s.updatePolicy(1, operador, old.id, { notes: 'x' }), { code: 'SITUACAO_INVALIDA' });
  const sum = s.companySummary(1);
  assert.ok(sum.apolices_vigentes >= 2); // AP-001 e FROTA-1 (a renovação ainda não começou)
});

test('prêmio: conta a pagar opcional EM ABERTO (nunca paga), exige financeiro.editar e CNPJ; rentabilidade não soma', () => {
  const v = carro();
  const p = apolice(1, financeiro, [v.id]);
  assert.throws(() => s.premiumPayable(1, operador, p.id, {}), { code: 'SEM_PERMISSAO' });
  const semCnpj = apolice(1, financeiro, [carro().id], { insurer_doc: '' });
  assert.throws(() => s.premiumPayable(1, financeiro, semCnpj.id, {}), { code: 'SEM_CNPJ' });
  const x = s.premiumPayable(1, financeiro, p.id, { due_date: today() });
  const e = db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(x.fin_entry_id);
  assert.equal(e.status, 'aberto');
  assert.equal(e.paid_at, null);
  assert.equal(e.audience, 'fornecedor');
  assert.equal(e.amount_cents, 480000);
  assert.equal(e.source, 'seguro');
  assert.equal(e.source_ref, `apolice:${p.id}`);
  assert.equal(e.visible, 0);
  assert.equal(e.plate, null);
  assert.throws(() => s.premiumPayable(1, financeiro, p.id, {}), { code: 'JA_LANCADA' });
  // mesmo que alguém ponha a placa na conta no Financeiro, a rentabilidade não soma seguro (vai pelo custo fixo mensal)
  db.prepare('UPDATE fin_entries SET plate = ? WHERE id = ?').run(v.plate, e.id);
  const r = rent.profitability(1, { preset: '30' }).list.find((y) => y.plate === v.plate);
  assert.equal(r.supplier_cents, 0);
});

test('sinistro: fluxo completo, ligação com saída/cliente/apólice, decisões só por quem decide, histórico e auditoria', () => {
  const v = carro();
  const p = apolice(1, operador, [v.id]);
  const cust = db.prepare("INSERT INTO customers (company_id, name, doc, created_at, updated_at) VALUES (1, 'Cliente Sinistro', ?, 0, 0)").run(CPF).lastInsertRowid;
  f.startUse(1, admin, v.id, { customer_name: 'Cliente Sinistro', doc: CPF, start_date: addDays(-2) });
  assert.throws(() => s.createClaim(1, operador, { vehicle_id: v.id, kind: 'xx', description: 'x' }), { code: 'TIPO_INVALIDO' });
  assert.throws(() => s.createClaim(1, operador, { vehicle_id: v.id, kind: 'colisao', description: ' ' }), { code: 'SEM_DESCRICAO' });
  assert.throws(() => s.createClaim(1, operador, { vehicle_id: v.id, kind: 'colisao', description: 'x', occurred_date: addDays(3) }), { code: 'DATA_INVALIDA' });
  assert.throws(() => s.createClaim(1, lion, { vehicle_id: v.id, kind: 'colisao', description: 'x' }), { code: 'SEM_PERMISSAO' });
  let c = s.createClaim(1, operador, {
    vehicle_id: v.id, kind: 'colisao', description: 'Batida no cruzamento', occurred_date: addDays(-1), occurred_time: '14:30', place: 'Av. Teste, Cuiabá', police_report: 'BO-123',
    estimated: '8.000,00', third_parties: [{ name: 'Terceiro Um', plate: 'abc-1d23', insurer: 'Outra Seg' }],
  });
  assert.equal(c.code, 'SIN-00001');
  assert.equal(c.status, 'aberto');
  assert.equal(c.use.customer_name, 'Cliente Sinistro');      // quem estava com o carro
  assert.equal(c.customer_id, Number(cust));                    // cliente do CRM pela saída
  assert.equal(c.policy_id, p.id);                              // apólice vigente
  assert.equal(c.franchise_cents, 350000);                      // franquia da apólice
  assert.equal(c.third_parties[0].plate, 'ABC1D23');
  assert.equal(c.vehicle_blocked, 0);
  assert.throws(() => s.createClaim(1, operador, { vehicle_id: v.id, kind: 'colisao', description: 'x', occurred_time: '25:00' }), { code: 'HORA_INVALIDA' });
  // decisões não passam pela mudança de situação comum
  assert.throws(() => s.moveClaim(1, operador, c.id, { status: 'aprovado' }), { code: 'DECISAO_HUMANA' });
  assert.throws(() => s.moveClaim(1, operador, c.id, { status: 'indenizado' }), { code: 'DECISAO_HUMANA' });
  c = s.moveClaim(1, operador, c.id, { status: 'em_analise' });
  c = s.moveClaim(1, operador, c.id, { status: 'aguardando_seguradora', note: 'Aviso feito na seguradora' });
  assert.equal(c.status, 'aguardando_seguradora');
  assert.deepEqual(c.decisions.sort(), ['aprovado', 'negado']);
  // quem só edita não decide; Lion não decide
  assert.throws(() => s.decide(1, operador, c.id, { decision: 'aprovado', amount: '7000' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => s.decide(1, lion, c.id, { decision: 'aprovado', amount: '7000' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => s.decide(1, gestor, c.id, { decision: 'indenizado', amount: '7000' }), { code: 'SITUACAO_INVALIDA' });
  assert.throws(() => s.decide(1, gestor, c.id, { decision: 'aprovado' }), { code: 'VALOR_INVALIDO' });
  c = s.decide(1, gestor, c.id, { decision: 'aprovado', amount: '7.000,00', note: 'Regulação ok' });
  assert.equal(c.status, 'aprovado');
  assert.equal(c.insurer_approved_cents, 700000);
  assert.equal(c.decided_by, 3);
  assert.ok(c.decided_at > 0);
  assert.throws(() => s.decide(1, gestor, c.id, { decision: 'indenizado', amount: '6900', confirm_cents: 1 }), { code: 'VALOR_MUDOU' });
  c = s.decide(1, gestor, c.id, { decision: 'indenizado', amount: '6.900,00', date: today() });
  assert.equal(c.status, 'indenizado');
  assert.equal(c.indemnity_cents, 690000);
  assert.equal(c.indemnity_date, today());
  assert.equal(db.prepare("SELECT COUNT(*) FROM fin_entries WHERE source = 'sinistro'").pluck().get(), 0); // indenização não lança nada sozinha
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'sinistros.decisao_indenizado' AND actor_id = '3' AND entity_id = ?").get(String(c.id)));
  c = s.moveClaim(1, operador, c.id, { status: 'encerrado', note: 'Pago e consertado' });
  assert.equal(c.status, 'encerrado');
  assert.throws(() => s.updateClaim(1, operador, c.id, { description: 'x' }), { code: 'SITUACAO_INVALIDA' });
  assert.throws(() => s.cancelClaim(1, operador, c.id, { reason: 'x' }), { code: 'SITUACAO_INVALIDA' });
  const hist = s.claimDetail(1, gestor, c.id).history.map((h) => h.body).join('\n');
  assert.match(hist, /SIN-00001 registrado/);
  assert.match(hist, /Seguradora aprovou/);
  assert.match(hist, /Indenização de/);
  assert.match(hist, /Encerrado/);
  // negado: motivo obrigatório; recurso volta para análise
  const n = s.createClaim(1, operador, { vehicle_id: v.id, kind: 'vidros', description: 'Para-brisa trincado' });
  s.moveClaim(1, operador, n.id, { status: 'aguardando_seguradora' });
  assert.throws(() => s.decide(1, gestor, n.id, { decision: 'negado' }), { code: 'SEM_MOTIVO' });
  assert.equal(s.decide(1, gestor, n.id, { decision: 'negado', note: 'Fora da cobertura' }).status, 'negado');
  assert.equal(s.moveClaim(1, operador, n.id, { status: 'em_analise' }).status, 'em_analise');
  assert.throws(() => s.moveClaim(1, operador, n.id, { status: 'indenizado' }), { code: 'DECISAO_HUMANA' });
  assert.throws(() => s.moveClaim(1, operador, n.id, { status: 'xx' }), { code: 'SITUACAO_INVALIDA' });
});

test('cobrar o cliente: decisão humana; conta a receber opcional EM ABERTO (nunca cobrada sozinha)', () => {
  const v = carro();
  const c = s.createClaim(1, operador, { vehicle_id: v.id, kind: 'avaria', description: 'Retrovisor quebrado', customer_name: 'Fulano', driver_doc: CPF });
  assert.throws(() => s.chargeCustomer(1, operador, c.id, { amount: '500' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => s.chargeCustomer(1, lion, c.id, { amount: '500' }), { code: 'SEM_PERMISSAO' });
  // sem lançamento: só registra
  let x = s.chargeCustomer(1, gestor, c.id, { amount: '500,00', note: 'Franquia de avaria' });
  assert.equal(x.charged_cents, 50000);
  assert.equal(x.charged_by, 3);
  assert.equal(x.charge_fin_entry_id, null);
  // com lançamento precisa de financeiro.editar
  assert.throws(() => s.chargeCustomer(1, gestor, c.id, { amount: '500', lancamento: '1' }), { code: 'SEM_PERMISSAO' });
  x = s.chargeCustomer(1, financeiro, c.id, { amount: '500,00', lancamento: '1', due_date: addDays(10) });
  const e = db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(x.charge_fin_entry_id);
  assert.equal(e.status, 'aberto');
  assert.equal(e.paid_at, null);
  assert.equal(e.audience, 'cliente');
  assert.equal(e.doc, CPF);
  assert.equal(e.source, 'sinistro');
  assert.equal(e.source_ref, `sin:${c.id}`);
  assert.equal(e.visible, 0);
  assert.equal(e.plate, v.plate);
  assert.throws(() => s.chargeCustomer(1, financeiro, c.id, { amount: '500', lancamento: '1' }), { code: 'JA_LANCADA' });
  const semDoc = s.createClaim(1, operador, { vehicle_id: v.id, kind: 'avaria', description: 'Sem documento' });
  assert.throws(() => s.chargeCustomer(1, financeiro, semDoc.id, { amount: '100', lancamento: '1' }), { code: 'SEM_DOC' });
});

test('carro "Sinistrado": roubo/furto imobiliza; cancelar libera; encerrar só libera se pedido; outro sinistro mantém', () => {
  const v = carro();
  let c = s.createClaim(1, operador, { vehicle_id: v.id, kind: 'roubo_furto', description: 'Furtado no estacionamento', police_report: 'BO-9' });
  assert.equal(c.vehicle_blocked, 1);
  assert.equal(db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').get(v.id).status, 'sinistrado');
  assert.equal(f.fleetSummary(1).sinistrado >= 1, true);
  c = s.cancelClaim(1, operador, c.id, { reason: 'Carro encontrado no mesmo dia' });
  assert.equal(db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').get(v.id).status, 'disponivel');
  // colisão com carro parado + outro sinistro: liberar um não libera enquanto o outro segura
  const a = s.createClaim(1, operador, { vehicle_id: v.id, kind: 'colisao', description: 'A', vehicle_blocked: '1' });
  const b = s.createClaim(1, operador, { vehicle_id: v.id, kind: 'avaria', description: 'B' });
  s.setVehicleBlock(1, operador, b.id, true);
  s.setVehicleBlock(1, operador, a.id, false);
  assert.equal(db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').get(v.id).status, 'sinistrado');
  s.moveClaim(1, operador, b.id, { status: 'encerrado' }); // sem liberar_carro: continua sinistrado (ex.: perda total)
  assert.equal(db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').get(v.id).status, 'sinistrado');
  const b2 = s.claimDetail(1, operador, b.id);
  assert.equal(b2.vehicle_blocked, 1);
  assert.throws(() => s.setVehicleBlock(1, operador, b.id, false), { code: 'SITUACAO_INVALIDA' }); // encerrado
  // libera pela Frota à mão, como sempre
  f.updateVehicle(1, admin, v.id, { status: 'disponivel' });
  assert.equal(db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').get(v.id).status, 'disponivel');
});

test('OS de sinistro (M09) ligada ao sinistro; exige manutencao.editar', () => {
  const v = carro();
  const c = s.createClaim(1, financeiro, { vehicle_id: v.id, kind: 'colisao', description: 'Para-choque amassado' });
  assert.throws(() => s.openWorkOrder(1, operador, c.id, {}), { code: 'SEM_PERMISSAO' }); // sem manutencao.editar
  const x = s.openWorkOrder(1, financeiro, c.id, { supplier_name: 'Funilaria X' });
  assert.ok(x.opened_work_order.id);
  assert.equal(x.work_order.id, x.opened_work_order.id);
  const w = ordens.orderDetail(1, financeiro, x.work_order.id);
  assert.equal(w.kind, 'sinistro');
  assert.equal(w.vehicle_id, v.id);
  assert.match(w.problem, /^SIN-\d{5}/);
  assert.throws(() => s.openWorkOrder(1, financeiro, c.id, {}), { code: 'JA_TEM_OS' });
  // OS de outro carro não pode ser ligada
  const outroCarro = carro();
  const w2 = ordens.createOrder(1, financeiro, { vehicle_id: outroCarro.id, kind: 'corretiva', problem: 'x' });
  assert.throws(() => s.updateClaim(1, financeiro, c.id, { work_order_id: w2.id }), { code: 'OS_INVALIDA' });
});

test('isolamento entre empresas: sinistro, apólice, veículo, cliente, contrato e numeração', () => {
  const v1 = carro(1);
  const c1 = s.createClaim(1, operador, { vehicle_id: v1.id, kind: 'outro', description: 'Empresa 1' });
  const v2 = carro(2);
  const p2 = apolice(2, outra, [v2.id]);
  assert.throws(() => s.createClaim(1, operador, { vehicle_id: v2.id, kind: 'outro', description: 'x' }), { code: 'VEICULO_INVALIDO' });
  assert.throws(() => s.createPolicy(1, operador, { policy_number: 'X', insurer_name: 'Y', start_date: today(), end_date: addDays(5), vehicle_ids: [v2.id] }), { code: 'VEICULO_INVALIDO' });
  assert.throws(() => s.createClaim(1, operador, { vehicle_id: v1.id, kind: 'outro', description: 'x', policy_id: p2.id }), { code: 'APOLICE_INVALIDA' });
  const cust2 = db.prepare("INSERT INTO customers (company_id, name, created_at, updated_at) VALUES (2, 'Cliente da outra', 0, 0)").run().lastInsertRowid;
  assert.throws(() => s.createClaim(1, operador, { vehicle_id: v1.id, kind: 'outro', description: 'x', customer_id: cust2 }), { code: 'CLIENTE_INVALIDO' });
  assert.throws(() => s.createClaim(1, operador, { vehicle_id: v1.id, kind: 'outro', description: 'x', contract_number: 'NAO-EXISTE' }), { code: 'CONTRATO_INVALIDO' });
  const c2 = s.createClaim(2, outra, { vehicle_id: v2.id, kind: 'outro', description: 'Empresa 2' });
  assert.equal(c2.code, 'SIN-00001'); // numeração própria
  assert.throws(() => s.claimDetail(2, outra, c1.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => s.claimDetail(1, admin, c2.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => s.policyDetail(1, admin, p2.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => s.cancelClaim(2, outra, c1.id, { reason: 'x' }), { code: 'NAO_ENCONTRADO' });
  assert.ok(s.listClaims(2, outra, { status: '' }).every((x) => x.company_id === 2));
  assert.ok(!s.listPolicies(1, admin, { vigencia: '' }).some((x) => x.id === p2.id));
  assert.equal(s.companySummary(2).sinistros_abertos, 1);
  assert.ok(!s.meta(1, admin).vehicles.some((x) => x.id === v2.id));
});

test('anexos cifrados em DATA_DIR/sinistros e na lista do backup', async () => {
  const v = carro();
  const c = s.createClaim(1, operador, { vehicle_id: v.id, kind: 'colisao', description: 'Anexos' });
  assert.throws(() => s.addFile(1, operador, 'sinistro', c.id, { buffer: Buffer.from('texto'), originalname: 'a.txt' }), { code: 'ARQUIVO_INVALIDO' });
  assert.throws(() => s.addFile(1, gestor, 'sinistro', c.id, { buffer: PDF, originalname: 'bo.pdf' }), { code: 'SEM_PERMISSAO' });
  const x = s.addFile(1, operador, 'sinistro', c.id, { buffer: PDF, originalname: 'bo.pdf' }, 'bo');
  assert.equal(x.files.length, 1);
  assert.equal(x.files[0].kind, 'bo');
  const row = db.prepare("SELECT file FROM fleet_insurance_files WHERE owner = 'sinistro' AND owner_id = ?").get(c.id);
  const raw = fs.readFileSync(path.join(process.env.DATA_DIR, 'sinistros', row.file));
  assert.ok(!raw.includes(Buffer.from('%PDF')), 'gravado cifrado');
  assert.deepEqual(s.readFile(1, gestor, 'sinistro', c.id, x.files[0].id).buffer, PDF);
  assert.throws(() => s.readFile(2, outra, 'sinistro', c.id, x.files[0].id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => s.readFile(1, admin, 'apolice', c.id, x.files[0].id), { code: 'NAO_ENCONTRADO' }); // anexo de sinistro não sai pela apólice
  const p = apolice(1, operador, [v.id]);
  const y = s.addFile(1, operador, 'apolice', p.id, { buffer: PDF, originalname: 'apolice.pdf' }, 'apolice');
  assert.equal(y.files[0].kind, 'apolice');
  const { FOLDERS } = await import('../src/backup-arquivos.js');
  assert.ok(FOLDERS.some((d) => d.dir === 'sinistros' && d.cifrado));
});

test('painel: sinistros abertos e apólices vencendo', () => {
  const o = dash.dashboard(1, { period: '30d' }).operacao;
  assert.ok(o.seguros);
  assert.ok(o.seguros.sinistros_abertos >= 1);
  assert.ok('apolices_vencendo' in o.seguros);
  assert.ok('aguardando_seguradora' in o.seguros);
});

test('rotas HTTP: permissão, fluxo, decisão e isolamento', async () => {
  const v = carro();
  assert.equal((await call(4, '/api/sinistros/sinistros')).status, 403);
  assert.equal((await call(9, '/api/sinistros/sinistros')).status, 401);
  let r = await call(2, '/api/sinistros/apolices', { method: 'POST', body: JSON.stringify({ policy_number: 'HTTP-1', insurer_name: 'Seg HTTP', start_date: today(), end_date: addDays(10), vehicle_ids: [v.id] }) });
  assert.equal(r.status, 200);
  const p = await r.json();
  assert.equal(p.vigencia, 'vencendo');
  r = await call(1, '/api/sinistros/vencendo');
  assert.ok((await r.json()).list.some((x) => x.id === p.id));
  r = await call(2, '/api/sinistros/sinistros', { method: 'POST', body: JSON.stringify({ vehicle_id: v.id, kind: 'colisao', description: 'Pelo HTTP', third_parties: [] }) });
  assert.equal(r.status, 200);
  const c = await r.json();
  assert.equal(c.policy_id, p.id);
  assert.equal((await call(2, `/api/sinistros/sinistros/${c.id}/situacao`, { method: 'POST', body: JSON.stringify({ status: 'aguardando_seguradora' }) })).status, 200);
  r = await call(2, `/api/sinistros/sinistros/${c.id}/decisao`, { method: 'POST', body: JSON.stringify({ decision: 'aprovado', amount: '100' }) });
  assert.equal(r.status, 403);
  r = await call(3, `/api/sinistros/sinistros/${c.id}/decisao`, { method: 'POST', body: JSON.stringify({ decision: 'aprovado', amount: '100' }) });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).status, 'aprovado');
  r = await call(2, `/api/sinistros/sinistros/${c.id}/situacao`, { method: 'POST', body: JSON.stringify({ status: 'indenizado' }) });
  assert.equal(r.status, 409);
  assert.equal((await call(5, `/api/sinistros/sinistros/${c.id}`)).status, 404);
  assert.equal((await call(5, `/api/sinistros/apolices/${p.id}`)).status, 404);
  const fd = new FormData();
  fd.append('kind', 'foto');
  fd.append('file', new Blob([PDF], { type: 'application/pdf' }), 'laudo.pdf');
  r = await call(2, `/api/sinistros/sinistros/${c.id}/anexos`, { method: 'POST', body: fd });
  assert.equal(r.status, 200);
  const fid = (await r.json()).files[0].id;
  r = await call(3, `/api/sinistros/sinistros/${c.id}/anexos/${fid}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.equal((await call(5, `/api/sinistros/sinistros/${c.id}/anexos/${fid}`)).status, 404);
  r = await call(1, `/api/sinistros/sugestao?vehicle_id=${v.id}&date=${today()}`);
  assert.equal((await r.json()).policy.id, p.id);
  r = await call(1, '/api/sinistros/meta');
  const meta = await r.json();
  assert.equal(meta.can_decide, true);
  assert.ok(meta.kinds.roubo_furto);
  r = await call(3, `/api/sinistros/sinistros?status=&vehicle_id=${v.id}`);
  assert.equal((await r.json()).list.length, 1);
});
