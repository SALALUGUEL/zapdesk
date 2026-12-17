// Assistência 24h (073): chamado a partir da solicitação do site, do WhatsApp ou da equipe; carro pelo contrato ativo;
// prazo-alvo da 1ª resposta (padrão 2 h, configurável) com indicador; fluxo de situações; plantonista; despacho de
// prestador cadastrado com horários e custo; carro reserva na Logística; encaminhamento para OS e sinistro; avisos à
// equipe pelo mecanismo existente (nunca ao cliente sozinho); modelos de mensagem; escopo por unidade; LGPD; Lion fora.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-assist-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, as, perms, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const PERMS_ALL = '["assistencia.atender","assistencia.ver","manutencao.editar","manutencao.ver","sinistros.editar","sinistros.ver","logistica.gerenciar","logistica.ver"]';
const admin = U(1, 'admin');
const plantonista = U(2, 'agent', 1, PERMS_ALL);
const so_ver = U(3, 'agent', 1, '["assistencia.ver"]');
const atendente = U(4); // sem permissão da assistência
const restrito = U(5, 'agent', 1, '["assistencia.atender"]');
const outraEmpresa = U(6, 'admin', 2);
const plant2 = U(7, 'agent', 1, '["assistencia.atender"]');
const lion = { type: 'lion' };
const pushes = [];
let unitA, unitB, carA, carB, carReserva, supGuincho, supPneu, now;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  as = await import('../src/frota/assistencia.js');
  perms = await import('../src/core/permissions.js');
  as.setNotifier((ids, payload) => { pushes.push({ ids, payload }); });
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [admin, plantonista, so_ver, atendente, restrito, outraEmpresa, plant2]) {
    const u = a.user;
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(u.id, u.name, `u${u.id}`, u.role, u.company_id);
    db.prepare('UPDATE users SET name = ?, role = ?, company_id = ?, permissions = ?, active = 1 WHERE id = ?').run(u.name, u.role, u.company_id, u.permissions, u.id);
  }
  const unit = (name) => Number(db.prepare('INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, ?, 1, 0, 0)').run(name).lastInsertRowid);
  unitA = unit('Cuiabá'); unitB = unit('Sinop');
  db.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (5, ?)').run(unitA);
  db.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (5, 1, 1, 0)').run();
  const car = (plate, unitId, status = 'locado') => Number(db.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, year, status, unit_id, km, created_at, updated_at) VALUES (1, ?, 'Fiat', 'Argo', 2024, ?, ?, 10000, 0, 0)").run(plate, status, unitId).lastInsertRowid);
  carA = car('AAA1A11', unitA); carB = car('BBB2B22', unitB); carReserva = car('RES9R99', unitA, 'disponivel');
  // saída em aberto do carro A com o cliente (contrato ativo)
  db.prepare("INSERT INTO fleet_uses (company_id, vehicle_id, kind, customer_name, phone, start_date, contract_ref, created_at, updated_at) VALUES (1, ?, 'locacao', 'Maria Souza', '65999998888', '2026-12-01', 'CT-2026-0042', 0, 0)").run(carA);
  db.prepare("INSERT INTO fleet_uses (company_id, vehicle_id, kind, customer_name, phone, start_date, created_at, updated_at) VALUES (1, ?, 'locacao', 'João Lima', '66988887777', '2026-12-05', 0, 0)").run(carB);
  const sup = (cnpj, name, cats, phone) => Number(db.prepare("INSERT INTO suppliers (company_id, cnpj, name, phone, categories, status, created_at, updated_at) VALUES (1, ?, ?, ?, ?, 'aprovado', 0, 0)").run(cnpj, name, phone, JSON.stringify(cats)).lastInsertRowid);
  supGuincho = sup('11111111000191', 'Guincho Rápido', ['Guincho e reboque'], '65933334444');
  supPneu = sup('22222222000191', 'Borracharia Central', ['Pneus e alinhamento'], '65955556666');
  now = Math.floor(Date.now() / 1000);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = Object.fromEntries([admin, plantonista, so_ver, atendente, restrito, outraEmpresa, plant2].map((a) => [a.user.id, a.user]));
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/assistencia', as.assistenciaRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

const call = async (method, url, user, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-user': String(user) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
};
const sitePedido = (minutosAtras, extra = {}) => {
  const t = now - minutosAtras * 60;
  const data = { location: 'BR-163 km 500, sentido Cuiabá — https://maps.app.goo.gl/abc123', problem: 'Pneu furado', can_drive: 'Não', details: 'Estepe também vazio', ...extra };
  const id = Number(db.prepare(`INSERT INTO portal_requests (company_id, audience, type, status, priority, name, phone, plate, summary, data, access_key_hash, due_at, created_at, updated_at)
    VALUES (1, 'cliente', 'assistencia', 'nova', 'urgente', 'Maria Souza', '65999998888', 'AAA1A11', 'Pneu furado', ?, ?, ?, ?, ?)`).run(JSON.stringify(data), crypto.randomBytes(8).toString('hex'), t + 7200, t, t).lastInsertRowid);
  db.prepare("UPDATE portal_requests SET protocol = ? WHERE id = ?").run(`SOL-${String(id).padStart(6, '0')}`, id);
  return id;
};

test('073: migração, permissões só de pessoas e prazo padrão de 2 h (o das solicitações do site)', () => {
  for (const t of ['ass_calls', 'ass_dispatches', 'ass_events']) assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t), t);
  assert.ok(perms.PERMISSIONS['assistencia.ver'] && perms.PERMISSIONS['assistencia.atender']);
  assert.ok(perms.HUMAN_ONLY.has('assistencia.atender') && perms.HUMAN_ONLY.has('assistencia.ver'));
  assert.equal(perms.can(lion, 'assistencia.ver'), false);
  assert.equal(as.DEFAULT_SLA_MIN, 120);
  assert.equal(as.slaMinutes(1), 120);
  assert.throws(() => as.listCalls(1, atendente), (e) => e.status === 403);
  assert.throws(() => as.createCall(1, lion, { kind: 'pane', location: 'x' }), (e) => e.status === 403 && /Lion/.test(e.message));
  assert.throws(() => as.createCall(1, so_ver, { kind: 'pane', location: 'x' }), (e) => e.status === 403);
});

test('Solicitação do site vira chamado (por clique): carro pelo contrato ativo, prazo desde o pedido, aviso à equipe', async () => {
  const rid = sitePedido(30);
  const pend = as.pendingRequests(1, plantonista);
  assert.ok(pend.site.some((r) => r.id === rid));
  pushes.length = 0;
  const c = await as.openFromPortal(1, plantonista, rid, {});
  assert.equal(c.source, 'site'); assert.equal(c.portal_request_id, rid);
  assert.equal(c.kind, 'pneu'); assert.equal(c.vehicle_id, carA); assert.equal(c.plate, 'AAA1A11');
  assert.equal(c.contract_number, 'CT-2026-0042'); assert.equal(c.customer_name, 'Maria Souza');
  assert.equal(c.map_url, 'https://maps.app.goo.gl/abc123');
  assert.equal(c.can_drive, 0);
  assert.equal(c.opened_at, now - 1800);
  assert.equal(c.due_at, c.opened_at + 120 * 60);
  assert.equal(c.status, 'aberto');
  assert.equal(c.sla.state, 'no_prazo');
  assert.ok(c.sla.minutes_left <= 90 && c.sla.minutes_left >= 88);
  // a solicitação some da lista de pendentes e não vira chamado duas vezes
  assert.ok(!as.pendingRequests(1, plantonista).site.some((r) => r.id === rid));
  await assert.rejects(() => as.openFromPortal(1, plantonista, rid, {}), (e) => e.code === 'JA_TEM_CHAMADO');
  // aviso à equipe pelo mecanismo existente (não ao cliente): admin e plant2 recebem; o restrito também (carro da unidade dele)
  assert.equal(pushes.length, 1);
  assert.ok(pushes[0].ids.includes(1) && pushes[0].ids.includes(7) && pushes[0].ids.includes(5));
  assert.ok(!pushes[0].ids.includes(2), 'quem abriu não é avisado'); assert.ok(!pushes[0].ids.includes(4));
  assert.match(pushes[0].payload.title, /Assistência 24h/);
  // nota interna registrada na solicitação (sem mensagem ao cliente)
  const ev = db.prepare("SELECT * FROM portal_events WHERE request_id = ? AND kind = 'nota'").get(rid);
  assert.ok(ev && ev.internal === 1 && ev.text.includes(c.code));
  assert.equal(db.prepare("SELECT COUNT(*) FROM portal_events WHERE request_id = ? AND kind = 'mensagem'").pluck().get(rid), 0);
});

test('Fluxo completo: plantonista (1ª resposta), despacho, chegada, custo, carro reserva, OS, sinistro, encerramento', async () => {
  const rid = sitePedido(10, { problem: 'Acidente' });
  let c = await as.openFromPortal(1, admin, rid, {});
  assert.equal(c.kind, 'acidente');
  // plantonista atribuído pelo admin: 1ª resposta no prazo, aviso ao plantonista
  pushes.length = 0;
  c = as.assign(1, admin, c.id, { user_id: 2 });
  assert.equal(c.assigned_user_id, 2); assert.equal(c.status, 'em_atendimento');
  assert.ok(c.first_response_at); assert.equal(c.sla.state, 'cumprido');
  assert.deepEqual(pushes.map((p) => p.ids), [[2]]);
  assert.throws(() => as.assign(1, admin, c.id, { user_id: 4 }), (e) => e.code === 'PLANTONISTA_INVALIDO');
  // fluxo inválido
  assert.throws(() => as.moveStatus(1, plantonista, c.id, { status: 'encerrado' }), (e) => e.code === 'SITUACAO_INVALIDA');
  assert.throws(() => as.closeCall(1, plantonista, c.id, {}), (e) => e.code === 'SITUACAO_INVALIDA');
  // prestadores: lista com os de guincho primeiro; despacho exige telefone; passa a "prestador a caminho"
  const prov = as.providers(1, plantonista, 'guincho');
  assert.equal(prov[0].id, supGuincho); assert.equal(prov[0].match, true);
  assert.throws(() => as.addDispatch(1, plantonista, c.id, { service: 'guincho', provider_name: 'Fulano' }), (e) => e.code === 'SEM_TELEFONE');
  c = as.addDispatch(1, plantonista, c.id, { service: 'guincho', supplier_id: supGuincho, eta_minutes: '40', cost: '350,00' });
  assert.equal(c.status, 'prestador_a_caminho');
  assert.equal(c.dispatches.length, 1);
  const d = c.dispatches[0];
  assert.equal(d.provider_name, 'Guincho Rápido'); assert.equal(d.provider_phone, '65933334444'); assert.equal(d.cost_cents, 35000); assert.equal(d.eta_minutes, 40);
  c = as.updateDispatch(1, plantonista, c.id, d.id, { action: 'chegou' });
  assert.equal(c.dispatches[0].status, 'chegou'); assert.ok(c.dispatches[0].arrived_at);
  c = as.updateDispatch(1, plantonista, c.id, d.id, { cost: '380,00' });
  assert.equal(c.dispatch_cost_cents, 38000);
  // custo informado não gera nada no Financeiro
  assert.equal(db.prepare("SELECT COUNT(*) FROM fin_entries WHERE description LIKE '%ASS-%'").pluck().get(), 0);
  // carro reserva: entrega na Logística existente
  assert.throws(() => as.replacementCar(1, plantonista, c.id, { vehicle_id: carB }), (e) => e.code === 'VEICULO_INDISPONIVEL');
  c = as.replacementCar(1, plantonista, c.id, { vehicle_id: carReserva, date: '2026-12-17', time: '15:00', driver_name: 'Carlos' });
  const lg = db.prepare('SELECT * FROM fleet_logistics WHERE id = ?').get(c.logistics_id);
  assert.equal(lg.kind, 'entrega'); assert.equal(lg.vehicle_id, carReserva); assert.equal(lg.status, 'agendada'); assert.equal(lg.driver_name, 'Carlos');
  assert.match(lg.notes, new RegExp(c.code));
  assert.equal(lg.customer_name, 'Maria Souza');
  assert.throws(() => as.replacementCar(1, plantonista, c.id, { vehicle_id: carReserva }), (e) => e.code === 'JA_TEM_RESERVA');
  // carro reserva exige também logistica.gerenciar
  assert.throws(() => as.replacementCar(1, plant2, c.id, { vehicle_id: carReserva }), (e) => e.status === 403 || e.code === 'JA_TEM_RESERVA');
  // OS e sinistro pelos fluxos existentes, ligados ao chamado
  const os1 = as.openWorkOrder(1, plantonista, c.id, {});
  assert.ok(os1.opened_work_order.id);
  const w = db.prepare('SELECT * FROM fleet_work_orders WHERE id = ?').get(os1.opened_work_order.id);
  assert.equal(w.kind, 'sinistro'); assert.equal(w.status, 'aberta'); assert.equal(w.vehicle_id, carA); assert.match(w.problem, new RegExp(c.code));
  assert.throws(() => as.openWorkOrder(1, plantonista, c.id, {}), (e) => e.code === 'JA_TEM_OS');
  assert.throws(() => as.openWorkOrder(1, plant2, c.id, {}), (e) => e.status === 403 || e.code === 'JA_TEM_OS');
  const s1 = as.openClaim(1, plantonista, c.id, {});
  const cl = db.prepare('SELECT * FROM fleet_claims WHERE id = ?').get(s1.opened_claim.id);
  assert.equal(cl.kind, 'colisao'); assert.equal(cl.status, 'aberto'); assert.equal(cl.vehicle_id, carA);
  c = as.callDetail(1, plantonista, c.id);
  assert.equal(c.work_order.id, w.id); assert.equal(c.claim.id, cl.id);
  // desfecho e encerramento (prestador em aberto pede confirmação)
  c = as.moveStatus(1, plantonista, c.id, { status: 'rebocado', note: 'Levado à oficina' });
  assert.equal(c.outcome, 'rebocado'); assert.ok(c.resolved_at);
  assert.throws(() => as.closeCall(1, plantonista, c.id, {}), (e) => e.code === 'PRESTADOR_EM_ABERTO');
  c = as.updateDispatch(1, plantonista, c.id, d.id, { action: 'concluido' });
  c = as.moveStatus(1, plantonista, c.id, { status: 'substituido' });
  c = as.closeCall(1, plantonista, c.id, { note: 'Cliente com carro reserva' });
  assert.equal(c.status, 'encerrado');
  assert.throws(() => as.addDispatch(1, plantonista, c.id, { service: 'guincho', supplier_id: supGuincho }), (e) => e.code === 'SITUACAO_INVALIDA');
  // linha do tempo com horários, em ordem
  const kinds = c.timeline.map((e) => e.kind);
  for (const k of ['pedido', 'aberto', 'plantao', 'despacho', 'prestador', 'reserva', 'os', 'sinistro', 'situacao']) assert.ok(kinds.includes(k), k);
  assert.ok(c.timeline.every((e, i) => i === 0 || e.at >= c.timeline[i - 1].at));
  assert.ok(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action LIKE 'assistencia.%' AND entity_id = ?").pluck().get(String(c.id)) >= 8);
});

test('Prazo: estourado, aviso único à equipe pela varredura; resposta fora do prazo; prazo configurável só pelo admin', async () => {
  const rid = sitePedido(180);
  let c = await as.openFromPortal(1, plantonista, rid, {});
  assert.equal(c.sla.state, 'estourado'); assert.ok(c.sla.minutes_left < 0);
  pushes.length = 0;
  assert.ok(as.sweepSla() >= 1);
  const p = pushes.find((x) => x.payload.assistId === c.id);
  assert.ok(p && /sem resposta/.test(p.payload.title));
  assert.equal(as.sweepSla(), 0, 'avisa uma vez só');
  c = as.moveStatus(1, plantonista, c.id, { status: 'em_atendimento' });
  assert.equal(c.sla.state, 'fora_do_prazo');
  assert.ok(c.timeline.some((e) => e.kind === 'prazo'));
  // configurável: só o admin muda; vale para os próximos chamados
  assert.throws(() => as.saveSettings(1, plantonista, { sla_minutes: 60 }), (e) => e.status === 403);
  assert.throws(() => as.saveSettings(1, admin, { sla_minutes: 2 }), (e) => e.code === 'PRAZO_INVALIDO');
  as.saveSettings(1, admin, { sla_minutes: 60 });
  const novo = as.createCall(1, plantonista, { kind: 'chaveiro', plate: 'AAA1A11', location: 'Shopping Pantanal, estacionamento G2' });
  assert.equal(novo.sla_minutes, 60); assert.equal(novo.due_at - novo.opened_at, 3600);
  assert.equal(c.sla_minutes, 120, 'chamado antigo mantém o prazo com que abriu');
  as.saveSettings(1, admin, { sla_minutes: 120 });
});

test('Aberto pela equipe e pelo WhatsApp; carro achado pelo telefone do cliente (contrato ativo); validações', async () => {
  // sem placa: acha o carro pelo telefone da saída em aberto
  const sug = as.suggest(1, plantonista, { phone: '(65) 99999-8888' });
  assert.equal(sug.vehicle.id, carA); assert.equal(sug.use.customer_name, 'Maria Souza');
  const c = as.createCall(1, plantonista, { kind: 'bateria', customer_phone: '65999998888', location: 'Rua das Flores, 100', assign_me: '1' });
  assert.equal(c.vehicle_id, carA); assert.equal(c.assigned_user_id, 2); assert.equal(c.status, 'em_atendimento'); assert.equal(c.sla.state, 'cumprido');
  assert.throws(() => as.createCall(1, plantonista, { kind: 'pane', location: '' }), (e) => e.code === 'SEM_LOCAL');
  assert.throws(() => as.createCall(1, plantonista, { kind: 'xx', location: 'a' }), (e) => e.code === 'TIPO_INVALIDO');
  assert.throws(() => as.createCall(1, plantonista, { kind: 'pane', location: 'a', plate: 'ZZZ9Z99' }), (e) => e.code === 'VEICULO_NAO_ENCONTRADO');
  // link do mapa só http(s)
  const m = as.createCall(1, plantonista, { kind: 'pane', plate: 'AAA1A11', location: 'Av. CPA', map_url: 'javascript:alert(1)' });
  assert.equal(m.map_url, null);
  // WhatsApp (pedido coletado pelo robô, empresa 1)
  const mr = Number(db.prepare("INSERT INTO maintenance_requests (protocol, chat_id, customer_name, contact_phone, category, problem, can_drive, plate, location, created_at) VALUES ('MNT-000777', '5565999998888@s.whatsapp.net', 'Maria Souza', '65999998888', 'Motor ou não liga', 'Não pega', 0, 'AAA1A11', 'Av. Fernando Corrêa, 2000', ?)").run(now - 600).lastInsertRowid);
  assert.ok(as.pendingRequests(1, plantonista).whatsapp.some((r) => r.id === mr));
  const w = as.openFromWhatsapp(1, plantonista, mr, { assign_me: '1' });
  assert.equal(w.source, 'whatsapp'); assert.equal(w.kind, 'pane'); assert.equal(w.chat_id, '5565999998888@s.whatsapp.net'); assert.equal(w.opened_at, now - 600);
  assert.throws(() => as.openFromWhatsapp(1, plantonista, mr, {}), (e) => e.code === 'JA_TEM_CHAMADO');
  // cancelar exige motivo
  assert.throws(() => as.cancelCall(1, plantonista, m.id, {}), (e) => e.code === 'SEM_MOTIVO');
  assert.equal(as.cancelCall(1, plantonista, m.id, { reason: 'Pedido duplicado' }).status, 'cancelado');
});

test('Mensagem ao cliente só por ação humana: modelo preenchido, link do WhatsApp e registro na linha do tempo', async () => {
  const c = as.createCall(1, plantonista, { kind: 'pneu', plate: 'AAA1A11', location: 'Av. Miguel Sutil, 500' });
  as.addDispatch(1, plantonista, c.id, { service: 'borracharia', supplier_id: supPneu, eta_minutes: '25' });
  const t = as.renderTemplate(1, plantonista, c.id, 'prestador');
  assert.match(t.text, /Borracharia Central/); assert.match(t.text, /25 minutos/); assert.match(t.text, /Maria/);
  assert.ok(t.wa_link.startsWith('https://wa.me/5565999998888?text='));
  assert.throws(() => as.renderTemplate(1, plantonista, c.id, 'xx'), (e) => e.code === 'MODELO_INVALIDO');
  // nada foi enviado: só registra quando a pessoa confirma
  const before = db.prepare("SELECT COUNT(*) FROM ass_events WHERE call_id = ? AND kind = 'mensagem'").pluck().get(c.id);
  assert.equal(before, 0);
  const r = await as.recordMessage(1, plantonista, c.id, { text: t.text, via: 'manual' });
  assert.ok(r.timeline.some((e) => e.kind === 'mensagem'));
  await assert.rejects(() => as.recordMessage(1, plantonista, c.id, { text: 'oi', via: 'solicitacao' }), (e) => e.code === 'SEM_SOLICITACAO');
});

test('Escopo por unidade: restrito só vê e atende chamados dos carros das suas unidades', async () => {
  const cb = as.createCall(1, admin, { kind: 'pane', plate: 'BBB2B22', location: 'Sinop, Av. das Embaúbas' });
  const semCarro = as.createCall(1, admin, { kind: 'outro', location: 'Local sem carro informado' });
  const lr = as.listCalls(1, restrito, { status: '' }).map((x) => x.id);
  assert.ok(!lr.includes(cb.id)); assert.ok(!lr.includes(semCarro.id));
  assert.ok(lr.length > 0 && as.listCalls(1, restrito, { status: '' }).every((x) => x.vehicle_id === carA || x.vehicle_id === carReserva));
  assert.throws(() => as.callDetail(1, restrito, cb.id), (e) => e.status === 404);
  assert.throws(() => as.assign(1, restrito, cb.id, { user_id: 5 }), (e) => e.status === 404);
  assert.throws(() => as.createCall(1, restrito, { kind: 'pane', plate: 'BBB2B22', location: 'x' }), (e) => e.status === 403);
  assert.ok(as.listCalls(1, admin, { status: '' }).some((x) => x.id === cb.id));
  // HTTP
  assert.equal((await call('GET', `/api/assistencia/chamados/${cb.id}`, 5)).status, 404);
  assert.equal((await call('GET', `/api/assistencia/chamados/${cb.id}`, 2)).status, 200);
  // o aviso de chamado novo do carro de Sinop não vai para o restrito de Cuiabá
  assert.ok(!as.staffFor(1, carB).includes(5)); assert.ok(as.staffFor(1, carA).includes(5));
  // isolamento entre empresas
  assert.throws(() => as.callDetail(2, outraEmpresa, cb.id), (e) => e.status === 404);
  assert.equal((await call('GET', `/api/assistencia/chamados/${cb.id}`, 6)).status, 404);
  // HTTP: só leitura não abre chamado
  assert.equal((await call('POST', '/api/assistencia/chamados', 3, { kind: 'pane', plate: 'AAA1A11', location: 'x' })).status, 403);
  const res = await call('GET', '/api/assistencia/resumo', 3);
  assert.equal(res.status, 200); assert.equal(res.data.sla_minutes, 120);
});

test('LGPD: anonimizar o cliente apaga nome, telefone, local e textos do chamado', async () => {
  const cust = Number(db.prepare("INSERT INTO customers (company_id, name, created_at, updated_at) VALUES (1, 'Cliente LGPD', 0, 0)").run().lastInsertRowid);
  const c = as.createCall(1, plantonista, { kind: 'pane', plate: 'AAA1A11', location: 'Rua X, 1', description: 'Detalhes pessoais', customer_id: cust });
  const { anonymizeHooks } = await import('../src/crm/hooks.js');
  for (const h of anonymizeHooks) h(1, cust);
  const row = db.prepare('SELECT * FROM ass_calls WHERE id = ?').get(c.id);
  assert.equal(row.customer_name, 'Cliente anonimizado'); assert.equal(row.customer_phone, null); assert.equal(row.location, null); assert.equal(row.description, null);
  assert.equal(row.plate, 'AAA1A11');
});
