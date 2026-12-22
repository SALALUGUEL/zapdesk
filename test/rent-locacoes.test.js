// SAL RENT (migração 086, src/rent/): bloqueios de calendário na disponibilidade, mapa com overbooking,
// prorrogação com preço congelado e decisão humana, fechamento da locação (atraso com tolerância, devolução
// antecipada, km excedente, combustível, avarias) com conta a receber em aberto, lista de espera,
// permissões (403), isolamento entre empresas e o Lion nunca executando operação humana. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-rent-'));

let db, cat, res, crm, ct, f, vi, ck, perms, L, F, server, base;
const U = (id, role, company_id, permissions = '[]', name = `U${id}`) => ({ type: 'user', user: { id, name, role, company_id, permissions } });
const admin = U(1, 'admin', 1);
const agent = U(2, 'agent', 1, '[]', 'Atendente');
const manager = U(3, 'agent', 1, '["reservas.aprovar","contratos.emitir","frota.editar","financeiro.editar","locacoes.gerenciar","locacoes.fechar"]', 'Gerente');
const outra = U(4, 'admin', 2);
const lion = { type: 'lion' };
const day = 86400;
const T0 = Math.floor(Date.now() / 1000) + 10 * day;
let modelId, popularId, cust; let plateN = 0; let offset = 0;

function approved({ start = T0, days = 3, extra = {} } = {}) {
  const r = res.createRequest(1, agent, { customer_name: cust.name, customer_doc: cust.doc, customer_phone: '65999990000', model_id: modelId, start_at: start, end_at: start + days * day, km_package: '300', protection: 'prata', ...extra });
  db.prepare('UPDATE reservation_requests SET customer_id = ? WHERE id = ?').run(cust.id, r.id);
  res.decide(1, manager, r.id, 'aprovar', 'ok, conferido');
  return res.getRequest(1, r.id);
}
// cada cenário usa um período próprio, para não disputar vaga com os outros
const nextStart = () => { offset += 40; return T0 + offset * day; };
const car = () => f.createVehicle(1, manager, { plate: `RNT${plateN++}A${String(10 + plateN).slice(-2)}`, brand: 'Fiat', model: 'Mobi', km: 10000, category: 'Popular' });
const openUse = (vid) => db.prepare('SELECT * FROM fleet_uses WHERE vehicle_id = ? AND returned_at IS NULL ORDER BY id DESC LIMIT 1').get(vid);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  cat = await import('../src/lion/catalog.js');
  res = await import('../src/lion/reservations.js');
  crm = await import('../src/crm/customers.js');
  ct = await import('../src/contracts/store.js');
  f = await import('../src/frota/store.js');
  vi = await import('../src/frota/vistoria.js');
  ck = await import('../src/frota/checkout.js');
  perms = await import('../src/core/permissions.js');
  L = await import('../src/rent/locacoes.js');
  F = await import('../src/rent/fechamento.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c, role] of [[1, 1, 'admin'], [2, 1, 'agent'], [3, 1, 'agent'], [4, 2, 'admin']]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u${id}`, role, c);
  popularId = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get().id;
  cat.saveCategory(1, popularId, { extra_km_cents: 100 });
  modelId = cat.saveModel(1, null, { category_id: popularId, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 2 });
  cat.saveKmPrices(1, popularId, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
  cust = crm.createCustomer(1, agent, { name: 'Cliente Rent', doc: '52998224725', phone: '65988887777', street: 'Rua A', number: '1', city: 'Cuiabá', state: 'MT', cnh_number: '01234567890', cnh_expires: '2035-01-01' });

  const express = (await import('express')).default;
  const { rentRouter } = await import('../src/rent/routes.js');
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: agent.user, 3: manager.user, 4: outra.user };
  const auth = (req, res2, next) => { const u = users[req.get('x-user')]; if (!u) return res2.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/rent', rentRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  // 183: este arquivo confere preços exatos de tabela; a tarifa por calendário (padrão do dono, ligada por padrão) fica DESLIGADA aqui
  for (const c of db.prepare('SELECT id FROM companies').all()) db.prepare('INSERT INTO tarifa_calendario (company_id, ativo, updated_at) VALUES (?, 0, 0) ON CONFLICT(company_id) DO UPDATE SET ativo = 0').run(c.id);
});
after(() => server?.close());
const call = async (method, url, user, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(user ? { 'x-user': String(user) } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};

test('bloqueio tira a vaga da aprovação; mapa mostra bloqueado/reservado e alerta de overbooking; permissões e isolamento', () => {
  const s = nextStart();
  const r1 = approved({ start: s });
  assert.equal(res.availability(1, { categoryId: popularId, startAt: s, endAt: s + 3 * day }).free, 1);
  assert.throws(() => L.createBlock(1, agent, { category_id: popularId, start_at: s, end_at: s + day, qty: 1, reason: 'Revisão programada' }), (e) => e instanceof perms.PermissionError);
  assert.throws(() => L.createBlock(1, lion, { category_id: popularId, start_at: s, end_at: s + day, qty: 1, reason: 'Revisão programada' }), (e) => e instanceof perms.PermissionError);
  assert.throws(() => L.createBlock(1, manager, { category_id: popularId, start_at: s, end_at: s + day, qty: 1, reason: 'x' }), { code: 'MOTIVO_OBRIGATORIO' });
  const bl = L.createBlock(1, manager, { category_id: popularId, start_at: s, end_at: s + 2 * day, qty: 1, reason: 'Revisão programada do Mobi' });
  assert.equal(bl.overbooking, false);
  const av = res.availability(1, { categoryId: popularId, startAt: s, endAt: s + 3 * day });
  assert.deepEqual([av.capacity, av.occupied, av.blocked, av.ok], [2, 1, 1, false]);
  // outro pedido no mesmo período não aprova (o bloqueio vale na aprovação)
  const r2 = res.createRequest(1, agent, { customer_name: 'Outro', model_id: modelId, start_at: s, end_at: s + 3 * day, km_package: '300' });
  assert.throws(() => res.decide(1, manager, r2.id, 'aprovar', 'tentativa'), { code: 'SEM_DISPONIBILIDADE' });
  const map = L.availabilityMap(1, { from: L.isoDay(s), days: 3 });
  const row = map.rows.find((x) => x.category_id === popularId);
  assert.deepEqual([row.cells[0].capacity, row.cells[0].blocked, row.cells[0].reserved, row.cells[0].free, row.cells[0].pending], [2, 1, 1, 0, 1]);
  assert.equal(map.alerts.length, 0);
  // bloqueio a mais deixa reserva aprovada sem carro: avisa (overbooking), não cancela nada
  const bl2 = L.createBlock(1, manager, { category_id: popularId, start_at: s, end_at: s + day, qty: 1, reason: 'Carro separado para licitação' });
  assert.equal(bl2.overbooking, true);
  assert.ok(L.availabilityMap(1, { from: L.isoDay(s), days: 2 }).alerts.some((a) => a.reservations.includes(r1.code)));
  assert.equal(res.getRequest(1, r1.id).status, 'aprovada');
  // outra empresa não remove; remoção exige motivo e permissão
  assert.throws(() => L.removeBlock(2, outra, bl2.id, 'não é meu'), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => L.removeBlock(1, agent, bl2.id, 'liberado'), (e) => e instanceof perms.PermissionError);
  L.removeBlock(1, manager, bl2.id, 'Licitação adiada');
  L.removeBlock(1, manager, bl.id, 'Revisão feita antes');
  assert.equal(res.availability(1, { categoryId: popularId, startAt: s, endAt: s + 3 * day }).ok, true);
  assert.equal(L.listBlocks(2).length, 0);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'locacao.bloqueio'").get());
});

test('prorrogação: valor com preço congelado, decisão humana, sem vaga só com overbooking justificado, aditivo e cobrança opcionais', () => {
  const s = nextStart();
  const r = approved({ start: s });
  const k = ct.issueContract(1, manager, r.id, { override_reason: 'teste da prorrogação' });
  db.prepare("UPDATE contracts SET status = 'aceito' WHERE id = ?").run(k.id);
  const v = car();
  ck.startLinkedUse(1, manager, v.id, { kind: 'locacao', reservation_id: r.id, km_out: 10000 });
  // 3 → 5 diárias: (75000+20000)·0,92 − (45000+12000)·0,96 = 87400 − 54720 = 32680; proteção 24150 → 40250 (+16100)
  const sim = L.requestExtension(1, agent, r.id, { new_end_at: r.end_at + 2 * day }, { simulate: true });
  assert.equal(sim.added_days, 2);
  assert.equal(sim.amount_cents, 32680 + 16100);
  assert.equal(db.prepare('SELECT COUNT(*) FROM rent_extensions').pluck().get(), 0, 'simular não grava');
  assert.throws(() => L.requestExtension(1, lion, r.id, { new_end_at: r.end_at + 2 * day }), (e) => e instanceof perms.PermissionError);
  assert.throws(() => L.requestExtension(1, agent, r.id, { new_end_at: r.end_at - day }), { code: 'DATA_INVALIDA' });
  const e = L.requestExtension(1, agent, r.id, { new_end_at: r.end_at + 2 * day, reason: 'Cliente pediu mais dois dias' });
  assert.equal(e.status, 'pendente');
  assert.throws(() => L.requestExtension(1, agent, r.id, { new_end_at: r.end_at + 3 * day }), { code: 'PRORROGACAO_PENDENTE' });
  assert.throws(() => L.decideExtension(1, agent, e.id, { decision: 'aprovar', justification: 'ok' }), (x) => x instanceof perms.PermissionError);
  assert.throws(() => L.decideExtension(1, lion, e.id, { decision: 'aprovar', justification: 'ok' }), (x) => x instanceof perms.PermissionError);
  assert.throws(() => L.decideExtension(2, outra, e.id, { decision: 'aprovar', justification: 'ok' }), { code: 'NAO_ENCONTRADO' });
  // sem vaga no período a mais (2 carros bloqueados): só com overbooking consciente
  const bl = L.createBlock(1, manager, { category_id: popularId, start_at: r.end_at, end_at: r.end_at + 2 * day, qty: 2, reason: 'Evento com a frota toda' });
  assert.throws(() => L.decideExtension(1, manager, e.id, { decision: 'aprovar', justification: 'cliente fiel' }), { code: 'SEM_DISPONIBILIDADE' });
  assert.throws(() => L.decideExtension(1, manager, e.id, { decision: 'aprovar', justification: 'cliente fiel', overbooking: true, overbooking_reason: 'curto' }), { code: 'JUSTIFICATIVA_OBRIGATORIA' });
  const ok = L.decideExtension(1, manager, e.id, { decision: 'aprovar', justification: 'cliente fiel', overbooking: true, overbooking_reason: 'Carro da oficina volta antes do evento', issue_amendment: true, generate_charge: true });
  assert.equal(ok.status, 'aprovada');
  assert.equal(ok.overbooking, 1);
  assert.ok(ok.amendment_id, 'aditivo de prazo emitido');
  assert.equal(db.prepare('SELECT type, value_delta_cents FROM contract_amendments WHERE id = ?').get(ok.amendment_id).type, 'alteracao_prazo');
  const fe = db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(ok.fin_entry_id);
  assert.deepEqual([fe.status, fe.amount_cents, fe.source, fe.audience, fe.plate], ['aberto', 48780, 'rent_prorrogacao', 'cliente', v.plate]);
  assert.equal(res.getRequest(1, r.id).end_at, r.end_at + 2 * day, 'devolução prevista do pedido mudou');
  assert.equal(openUse(v.id).end_date, L.isoDay(r.end_at + 2 * day), 'devolução prevista da saída mudou');
  assert.ok(db.prepare("SELECT 1 FROM reservation_events WHERE request_id = ? AND action = 'prorrogacao_aprovada'").get(r.id));
  L.removeBlock(1, manager, bl.id, 'Evento acabou');
  // cobrança exige financeiro.editar
  const e2 = L.requestExtension(1, agent, r.id, { new_end_at: r.end_at + 3 * day });
  const semFin = U(5, 'agent', 1, '["reservas.aprovar"]');
  assert.throws(() => L.decideExtension(1, semFin, e2.id, { decision: 'aprovar', justification: 'cliente pediu', generate_charge: true }), (x) => x instanceof perms.PermissionError);
  L.decideExtension(1, manager, e2.id, { decision: 'rejeitar', justification: 'sem carro' });
  assert.equal(L.listExtensions(1, { reservationId: r.id }).length, 2);
  assert.equal(L.listExtensions(2, { reservationId: r.id }).length, 0);
  f.endUse(1, manager, openUse(v.id).id, { km_in: 10100 });
});

test('fechamento: atraso além da tolerância, km excedente, combustível, avaria; valores a informar, justificativa, conta a receber em aberto e cancelamento', () => {
  const s = nextStart();
  const r = approved({ start: s });
  const v = car();
  ck.startLinkedUse(1, manager, v.id, { kind: 'locacao', reservation_id: r.id, km_out: 10000 });
  const use = openUse(v.id);
  vi.createInspection(1, manager, v.id, { kind: 'saida', use_id: use.id, km: 10000, fuel: 8, items: { lataria: { s: 'ok' }, vidros: { s: 'ok' } } });
  // ainda com o cliente: não fecha
  assert.ok(F.previewClosing(1, r.id, {}).blocking.length);
  f.endUse(1, manager, use.id, { km_in: 11500 });
  vi.createInspection(1, manager, v.id, { kind: 'devolucao', use_id: use.id, km: 11500, fuel: 6, items: { lataria: { s: 'avaria', n: 'risco na porta' }, vidros: { s: 'ok' } } });
  assert.ok(F.toClose(1).some((x) => x.id === r.id), 'aparece na fila "A fechar"');

  // tolerância de 60 min: 30 min de atraso não cobra diária
  L.saveRule(1, admin, 0, { late_tolerance_min: 60 });
  assert.throws(() => L.saveRule(1, agent, 0, { late_tolerance_min: 10 }), (e) => e instanceof perms.PermissionError);
  let p = F.previewClosing(1, r.id, { returned_at: r.end_at + 30 * 60 });
  assert.equal(p.days_charged, 3);
  assert.ok(!p.lines.some((l) => l.key === 'diarias_extras'));
  // 3 h de atraso: 1 diária extra (diária, km do pacote, proteção por dia)
  p = F.previewClosing(1, r.id, { returned_at: r.end_at + 3 * 3600 });
  const line = (k) => p.lines.find((l) => l.key === k);
  assert.equal(p.days_charged, 4);
  assert.equal(line('diarias_extras').suggested_cents, 15000);
  assert.equal(line('km_pacote_extra').suggested_cents, 4000);
  assert.equal(line('protecao_extra').suggested_cents, 8050);
  // franquia 300 km × 4 diárias = 1200; rodou 1500 → 300 km × R$ 1,00
  assert.equal(p.km.driven, 1500);
  assert.equal(line('km_excedente').suggested_cents, 30000);
  // combustível sem valor cadastrado e avaria: ficam "a informar"
  assert.equal(line('combustivel').suggested_cents, null);
  const avKey = `avaria:${use.id}:lataria`;
  assert.ok(line(avKey));
  assert.ok(p.missing.length >= 2);
  assert.throws(() => F.confirmClosing(1, manager, r.id, { returned_at: r.end_at + 3 * 3600 }), { code: 'VALOR_PENDENTE' });
  L.saveRule(1, admin, popularId, { fuel_eighth_cents: 5000 });
  p = F.previewClosing(1, r.id, { returned_at: r.end_at + 3 * 3600 });
  assert.equal(line('combustivel').suggested_cents, 10000, '2/8 × R$ 50');
  // permissões: atendente e Lion não fecham
  const body = { returned_at: r.end_at + 3 * 3600, amounts: { [avKey]: 30000, km_excedente: 20000 } };
  assert.throws(() => F.confirmClosing(1, agent, r.id, body), (e) => e instanceof perms.PermissionError);
  assert.throws(() => F.confirmClosing(1, lion, r.id, body), (e) => e instanceof perms.PermissionError);
  assert.throws(() => F.confirmClosing(1, manager, r.id, body), { code: 'JUSTIFICATIVA_OBRIGATORIA' });
  assert.throws(() => F.confirmClosing(2, outra, r.id, { ...body, justification: 'desconto combinado' }), { code: 'NAO_ENCONTRADO' });
  // 169 (decidido pelo dono em 21/12/2026): alçada de desconto base 10%; este desconto (11,84%) exige alçada maior
  assert.throws(() => F.confirmClosing(1, manager, r.id, { ...body, justification: 'Desconto no km combinado com o cliente' }), { code: 'DESCONTO_ACIMA_DO_LIMITE' });
  db.prepare("INSERT OR REPLACE INTO rac_discount_limits (company_id, profile_name, max_pct, updated_at) VALUES (1, '*', 15, 0)").run();
  const c = F.confirmClosing(1, manager, r.id, { ...body, justification: 'Desconto no km combinado com o cliente' });
  const base = 15000 + 4000 + 8050 + 20000 + 10000 + 30000;
  const total = base + Math.round(base * 0.2); // + taxa administrativa padrão de 20% (169)
  assert.equal(c.charges_cents, total);
  assert.equal(c.intact, true);
  const fe = db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(c.fin_entry_id);
  assert.deepEqual([fe.status, fe.amount_cents, fe.source, fe.plate, fe.doc], ['aberto', total, 'rent_fechamento', v.plate, '52998224725']);
  assert.throws(() => F.confirmClosing(1, manager, r.id, { ...body, justification: 'de novo' }), { code: 'JA_FECHADA' });
  assert.throws(() => L.requestExtension(1, agent, r.id, { new_end_at: r.end_at + 5 * day }), { code: 'LOCACAO_FECHADA' });
  assert.ok(!F.toClose(1).some((x) => x.id === r.id));
  assert.equal(F.listClosings(2).length, 0);
  // cancelar: conta em aberto é cancelada; paga não cancela
  assert.throws(() => F.cancelClosing(1, agent, c.id, 'refazer conta'), (e) => e instanceof perms.PermissionError);
  db.prepare("UPDATE fin_entries SET status = 'pago' WHERE id = ?").run(fe.id);
  assert.throws(() => F.cancelClosing(1, manager, c.id, 'refazer conta'), { code: 'JA_PAGO' });
  db.prepare("UPDATE fin_entries SET status = 'aberto' WHERE id = ?").run(fe.id);
  F.cancelClosing(1, manager, c.id, 'Refazer: avaria era antiga');
  assert.equal(db.prepare('SELECT status FROM fin_entries WHERE id = ?').pluck().get(fe.id), 'cancelado');
  assert.ok(F.toClose(1).some((x) => x.id === r.id), 'volta para a fila');
});

test('devolução antecipada: mostra a diferença pelo preço congelado e exige que a pessoa informe quanto devolver', () => {
  const s = nextStart();
  const r = approved({ start: s });
  const v = car();
  ck.startLinkedUse(1, manager, v.id, { kind: 'locacao', reservation_id: r.id, km_out: 20000 });
  f.endUse(1, manager, openUse(v.id).id, { km_in: 20100 });
  const p = F.previewClosing(1, r.id, { returned_at: r.start_at + day + 3600 });
  assert.equal(p.days_charged, 2);
  const cr = p.lines.find((l) => l.key === 'credito_antecipada');
  assert.equal(cr.kind, 'credito');
  assert.equal(cr.suggested_cents, null);
  // 3 diárias: 54720 + 24150 = 78870; 2 diárias: (30000+8000)·0,98 = 37240 + 16100 = 53340 → 25530
  assert.equal(cr.reference_cents, 25530);
  assert.throws(() => F.confirmClosing(1, manager, r.id, { returned_at: r.start_at + day + 3600 }), { code: 'VALOR_PENDENTE' });
  const c = F.confirmClosing(1, manager, r.id, { returned_at: r.start_at + day + 3600, amounts: { credito_antecipada: 0 } });
  assert.equal(c.net_cents, 0);
  assert.equal(c.fin_entry_id, null, 'sem cobrança, nada vai para o Financeiro');
});

test('lista de espera: mostra quando abriu vaga, converte em pedido para análise humana; Lion não usa; isolamento', () => {
  const s = nextStart();
  assert.throws(() => L.addWaitlist(1, lion, { category_id: popularId, start_at: s, end_at: s + day, customer_name: 'X' }), (e) => e instanceof perms.PermissionError);
  const bl = L.createBlock(1, manager, { category_id: popularId, start_at: s, end_at: s + 2 * day, qty: 2, reason: 'Frota toda em evento' });
  const w = L.addWaitlist(1, agent, { category_id: popularId, start_at: s, end_at: s + 2 * day, customer_name: 'Cliente Espera', customer_phone: '(65) 99999-1111', customer_doc: cust.doc });
  assert.equal(w.has_room, false);
  assert.equal(w.customer_id, cust.id);
  assert.equal(L.availabilityMap(1, { from: L.isoDay(s), days: 1 }).rows.find((x) => x.category_id === popularId).cells[0].waiting, 1);
  L.removeBlock(1, manager, bl.id, 'Evento cancelado');
  assert.equal(L.listWaitlist(1).find((x) => x.id === w.id).has_room, true);
  L.setWaitStatus(1, agent, w.id, 'avisado', 'Liguei para o cliente');
  assert.throws(() => L.convertWaitlist(1, agent, w.id, { model_id: 999999, km_package: '300' }), { code: 'VEICULO_INVALIDO' });
  const out = L.convertWaitlist(1, agent, w.id, { model_id: modelId, km_package: '300' });
  assert.equal(out.reservation.status, 'solicitada', 'vira pedido aguardando análise');
  assert.equal(res.getRequest(1, out.reservation.id).customer_id, cust.id);
  assert.throws(() => L.setWaitStatus(1, agent, w.id, 'aguardando'), { code: 'JA_CONVERTIDO' });
  assert.equal(L.listWaitlist(2, { status: '' }).length, 0);
  assert.throws(() => L.setWaitStatus(2, outra, w.id, 'desistiu'), { code: 'NAO_ENCONTRADO' });
});

test('HTTP: login obrigatório, 403 sem permissão, isolamento por empresa e mapa disponível', async () => {
  assert.equal((await call('GET', '/api/rent/meta')).status, 401);
  const meta = await call('GET', '/api/rent/meta', 2);
  assert.equal(meta.status, 200);
  assert.equal(meta.body.perms.fechar, false);
  assert.equal((await call('GET', '/api/rent/meta', 3)).body.perms.fechar, true);
  const map = await call('GET', `/api/rent/disponibilidade?from=${L.isoDay(T0)}&days=7`, 2);
  assert.equal(map.status, 200);
  assert.equal(map.body.dates.length, 7);
  assert.equal((await call('POST', '/api/rent/bloqueios', 2, { category_id: popularId, start_at: T0, end_at: T0 + day, reason: 'tentativa do atendente' })).status, 403);
  const list = await call('GET', '/api/rent/fechamentos', 3);
  assert.equal(list.status, 200);
  const anyId = db.prepare('SELECT id FROM rent_closings LIMIT 1').pluck().get();
  assert.equal((await call('GET', `/api/rent/fechamentos/${anyId}`, 4)).status, 404);
  assert.equal((await call('POST', `/api/rent/reservas/${db.prepare('SELECT id FROM reservation_requests LIMIT 1').pluck().get()}/fechamento`, 4, {})).status, 404);
  assert.equal((await call('GET', '/api/rent/espera', 4)).body.list.length, 0);
  // HUMAN_ONLY: as permissões novas nunca vão para o Lion
  assert.ok(perms.HUMAN_ONLY.has('locacoes.fechar') && perms.HUMAN_ONLY.has('locacoes.gerenciar'));
  assert.equal(perms.can(lion, 'locacoes.fechar'), false);
});
