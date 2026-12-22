// SAL RENT rodada 2 (migração 102): aviso de restrição interna do cliente na aprovação e na emissão do contrato
// (só aviso), troca de categoria com preço congelado e decisão humana, mapa pela Frota/unidade (opção desligada
// por padrão), unidade do pedido/contrato e tarifa semanal/mensal (opção desligada: preço idêntico).
// Permissões (403), isolamento entre empresas e o Lion nunca executando operação humana. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-rent2-'));

let db, cat, res, crm, ct, f, ck, perms, pricing, L, F, T, C, server, base;
const U = (id, role, company_id, permissions = '[]', name = `U${id}`) => ({ type: 'user', user: { id, name, role, company_id, permissions } });
const admin = U(1, 'admin', 1);
const agent = U(2, 'agent', 1, '[]', 'Atendente');
const manager = U(3, 'agent', 1, '["reservas.aprovar","contratos.emitir","frota.editar","financeiro.editar","locacoes.gerenciar","locacoes.fechar","precos.gerenciar"]', 'Gerente');
const outra = U(4, 'admin', 2);
const restrito = U(5, 'agent', 1, '["reservas.aprovar"]', 'Restrito');
const lion = { type: 'lion' };
const day = 86400;
const T0 = Math.floor(Date.now() / 1000) + 10 * day;
let popularId, sedanId, mobi, corolla, cust, unitA, unitB; let offset = 0;
const nextStart = () => { offset += 40; return T0 + offset * day; };

function approved({ start = nextStart(), days = 4, model = mobi, extra = {} } = {}) {
  const r = res.createRequest(1, agent, { customer_name: cust.name, customer_doc: cust.doc, customer_phone: '65999990000', model_id: model, start_at: start, end_at: start + days * day, km_package: '300', ...extra });
  db.prepare('UPDATE reservation_requests SET customer_id = ? WHERE id = ?').run(cust.id, r.id);
  res.decide(1, manager, r.id, 'aprovar', 'ok, conferido');
  return res.getRequest(1, r.id);
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  cat = await import('../src/lion/catalog.js');
  res = await import('../src/lion/reservations.js');
  crm = await import('../src/crm/customers.js');
  ct = await import('../src/contracts/store.js');
  f = await import('../src/frota/store.js');
  ck = await import('../src/frota/checkout.js');
  perms = await import('../src/core/permissions.js');
  pricing = await import('../src/lion/pricing.js');
  L = await import('../src/rent/locacoes.js');
  F = await import('../src/rent/fechamento.js');
  T = await import('../src/rent/troca.js');
  C = await import('../src/rent/config.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c, role] of [[1, 1, 'admin'], [2, 1, 'agent'], [3, 1, 'agent'], [4, 2, 'admin'], [5, 1, 'agent']]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u${id}`, role, c);
  popularId = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get().id;
  sedanId = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'sedan_medio'").get().id;
  // a Frota pode ter mudado as unidades padrão: deixa cada categoria só com o modelo do teste
  db.prepare('UPDATE vehicle_models SET active = 0 WHERE company_id = 1').run();
  mobi = cat.saveModel(1, null, { category_id: popularId, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, weekly_cents: 84000, monthly_cents: 300000, units: 3 });
  corolla = cat.saveModel(1, null, { category_id: sedanId, brand: 'Toyota', model: 'Corolla', year: 2025, market_value_cents: 15000000, daily_cents: 25000, units: 1 });
  cat.saveKmPrices(1, popularId, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
  cat.saveKmPrices(1, sedanId, 0, { 1: 0, 100: 3000, 300: 6000, 1000: 9000 });
  cust = crm.createCustomer(1, agent, { name: 'Cliente Rent2', doc: '52998224725', phone: '65988887777', street: 'Rua A', number: '1', city: 'Cuiabá', state: 'MT', cnh_number: '01234567890', cnh_expires: '2035-01-01' });
  const t = Math.floor(Date.now() / 1000);
  unitA = Number(db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Cuiabá Centro', 1, ?, ?)").run(t, t).lastInsertRowid);
  unitB = Number(db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Várzea Grande', 1, ?, ?)").run(t, t).lastInsertRowid);
  db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (2, 'Unidade da outra', 1, ?, ?)").run(t, t);
  // funcionário 5 restrito à unidade B
  db.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (5, 1, 1, ?)').run(t);
  db.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (5, ?)').run(unitB);

  const express = (await import('express')).default;
  const { rentRouter } = await import('../src/rent/routes.js');
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: agent.user, 3: manager.user, 4: outra.user, 5: restrito.user };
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

// ----------------------------------------------------------------------------- (4) tarifa semanal/mensal
test('tarifa semanal/mensal: DESLIGADA por padrão não muda nada no preço; ligada usa semanal ÷ 7 e mensal ÷ 30', () => {
  const base8 = { model_id: mobi, days: 8, km_package: '300' };
  const off = cat.quoteFromCatalog(1, base8);
  // desligada: idêntico ao motor puro, sem nenhum campo novo (o hash da proposta não muda)
  const pure = pricing.calculateQuote({ days: 8, dailyCents: 15000, kmPackage: '300', kmPrices: { 1: 0, 100: 2000, 300: 4000, 1000: 7000 }, maxDiscountPct: 62, marketValueCents: 7000000, extraKmCents: null });
  assert.equal(off.totalCents, pure.totalCents);
  assert.equal(off.rental.cents, 15000 * 8);
  assert.deepEqual(Object.keys(off.rental).sort(), ['cents', 'dailyCents']);
  assert.equal(off.totalCents, Math.round((15000 * 8 + 4000 * 8) * 0.86));
  for (const days of [1, 3, 7, 29, 30, 45]) {
    const q = cat.quoteFromCatalog(1, { ...base8, days });
    assert.equal(q.rental.cents, 15000 * days, `${days} diárias: diária × dias`);
    assert.equal(q.rental.tier, undefined);
  }
  // pedido criado com a opção desligada: re-cotar não gera versão nova
  const s = nextStart();
  const r = res.createRequest(1, agent, { customer_name: 'Hash', model_id: mobi, start_at: s, end_at: s + 8 * day, km_package: '300' });
  assert.equal(res.updateProposal(1, agent, r.id, { km_package: '300' }).version, 1);

  // só pessoa com precos.gerenciar liga
  assert.throws(() => C.setOption(1, agent, 'rent_tarifa_periodo', true), (e) => e instanceof perms.PermissionError);
  assert.throws(() => C.setOption(1, lion, 'rent_tarifa_periodo', true), (e) => e instanceof perms.PermissionError);
  assert.throws(() => C.setOption(1, manager, 'nao_existe', true), { code: 'OPCAO_INVALIDA' });
  C.setOption(1, manager, 'rent_tarifa_periodo', true);
  assert.equal(C.getOptions(2).rent_tarifa_periodo.on, false, 'opção é por empresa');
  const w = cat.quoteFromCatalog(1, base8);
  assert.equal(w.rental.tier, 'semanal');
  assert.equal(w.rental.cents, Math.round((84000 * 8) / 7)); // 96000
  assert.equal(w.discount.baseCents, 4000 * 8, 'a locação sai do desconto progressivo; o km continua');
  assert.equal(w.totalCents, 96000 + 32000 - Math.round(32000 * 0.14));
  const m = cat.quoteFromCatalog(1, { ...base8, days: 31 });
  assert.equal(m.rental.tier, 'mensal');
  assert.equal(m.rental.cents, Math.round((300000 * 31) / 30));
  const d3 = cat.quoteFromCatalog(1, { ...base8, days: 3 });
  assert.equal(d3.rental.tier, 'diaria');
  assert.equal(d3.totalCents, cat.quoteFromCatalog(1, { ...base8, days: 3, model_id: mobi }).totalCents);
  assert.equal(d3.rental.cents, 45000);
  // veículo sem semanal/mensal cadastrada: nada muda mesmo ligada
  const c3 = cat.quoteFromCatalog(1, { model_id: corolla, days: 8, km_package: '300' });
  assert.equal(c3.rental.tier, undefined);
  assert.equal(c3.rental.cents, 25000 * 8);
  // prorrogação usa a tarifa congelada na proposta: 3 → 8 diárias passa a semanal
  const frozen = L.frozenTotal(1, d3, 8);
  assert.equal(frozen.totalCents, w.totalCents);
  C.setOption(1, manager, 'rent_tarifa_periodo', false);
  assert.equal(cat.quoteFromCatalog(1, base8).totalCents, off.totalCents, 'desligou: volta ao preço de sempre');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'locacao.opcao'").get());
  // motor puro: sem periodRates nada muda
  assert.equal(pricing.periodTier(undefined, 10), null);
  assert.equal(pricing.periodTier({ weeklyCents: null, monthlyCents: 0 }, 10), null);
});

// ----------------------------------------------------------------------------- (1) aviso de restrição
test('restrição interna ativa: aviso na aprovação e na emissão do contrato, sem bloquear; registro de ciência', () => {
  const s = nextStart();
  const r = res.createRequest(1, agent, { customer_name: cust.name, customer_doc: cust.doc, model_id: mobi, start_at: s, end_at: s + 3 * day, km_package: '300' });
  db.prepare('UPDATE reservation_requests SET customer_id = ? WHERE id = ?').run(cust.id, r.id);
  assert.deepEqual(res.requestDetail(1, r.id).avisos_cliente, []);
  const t = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO crm_restrictions (company_id, customer_id, category, reason, status, proposed_by, proposed_at, decided_by, decided_at, created_at, updated_at) VALUES (1, ?, 'inadimplencia', 'deve a locação 123', 'ativa', 1, ?, 1, ?, ?, ?)")
    .run(cust.id, t, t, t, t);
  const d = res.requestDetail(1, r.id);
  assert.equal(d.avisos_cliente.length, 1);
  assert.match(d.avisos_cliente[0].message, /Restrição interna ativa no CRM: Inadimplência/);
  assert.ok(!JSON.stringify(d.avisos_cliente).includes('deve a locação'), 'o motivo detalhado fica só no CRM');
  // pelo CPF também (pedido sem cadastro ligado)
  const r2 = res.createRequest(1, agent, { customer_name: 'Sem vínculo', customer_doc: cust.doc, model_id: mobi, start_at: s, end_at: s + day, km_package: '300' });
  assert.equal(res.requestDetail(1, r2.id).avisos_cliente.length, 1);
  // outra empresa não vê a restrição
  assert.deepEqual(res.requestDetail(1, r.id).avisos_cliente.map((a) => a.source), ['crm_restricao']);
  // aprova normalmente (não bloqueia) e o histórico registra que a pessoa estava ciente
  const out = res.decide(1, manager, r.id, 'aprovar', 'cliente pagou a dívida antiga, ok');
  assert.equal(out.status, 'aprovada');
  assert.equal(out.avisos_cliente.length, 1);
  const ev = db.prepare("SELECT * FROM reservation_events WHERE request_id = ? AND action = 'aprovado_ciente_aviso'").get(r.id);
  assert.match(ev.justification, /Aprovado ciente: Restrição interna ativa no CRM: Inadimplência/);
  // contrato: aviso no precheck, fora de blockers/pending, e emissão registra ciência
  const pre = ct.precheck(1, r.id);
  assert.equal(pre.avisos_cliente.length, 1);
  assert.ok(!pre.blockers.some((x) => /Restri/.test(x)) && !pre.pending.some((x) => /Restri/.test(x)));
  const k = ct.issueContract(1, manager, r.id, { override_reason: 'documentos no balcão' });
  assert.equal(k.avisos_cliente.length, 1);
  assert.ok(db.prepare("SELECT 1 FROM contract_events WHERE contract_id = ? AND action = 'emitido' AND detail LIKE '%Emitido ciente: Restrição interna%'").get(k.id));
  // restrição encerrada: some o aviso
  db.prepare("UPDATE crm_restrictions SET status = 'encerrada' WHERE customer_id = ?").run(cust.id);
  assert.deepEqual(res.requestDetail(1, r.id).avisos_cliente, []);
});

// ----------------------------------------------------------------------------- (2) troca de categoria
test('troca de categoria: diferença pelos preços congelados, decisão humana, cortesia justificada, permissões e isolamento', async () => {
  const r = approved({ days: 4 });
  // antigo (congelado): (15000+4000)·4·0,94 = 71440; novo (Tabela): (25000+6000)·4·0,94 = 116560 → +45120
  const sim = T.requestChange(1, agent, r.id, { model_id: corolla }, { simulate: true });
  assert.deepEqual([sim.old_total_cents, sim.new_total_cents, sim.diff_cents, sim.kind, sim.remaining_days], [71440, 116560, 45120, 'upgrade', 4]);
  assert.equal(db.prepare('SELECT COUNT(*) FROM rent_category_changes').pluck().get(), 0, 'simular não grava');
  // preço congelado: mudar a diária do Mobi na Tabela não muda o lado antigo
  cat.saveModel(1, mobi, { daily_cents: 99999 });
  assert.equal(T.requestChange(1, agent, r.id, { model_id: corolla }, { simulate: true }).old_total_cents, 71440);
  cat.saveModel(1, mobi, { daily_cents: 15000 });
  // troca no meio do período: proporcional às diárias que faltam
  const half = T.requestChange(1, agent, r.id, { model_id: corolla, effective_at: r.start_at + 2 * day + 60 }, { simulate: true });
  assert.equal(half.remaining_days, 2);
  assert.equal(half.diff_cents, 22560);
  assert.throws(() => T.requestChange(1, agent, r.id, { model_id: mobi }), { code: 'MESMA_CATEGORIA' });
  assert.throws(() => T.requestChange(1, lion, r.id, { model_id: corolla }), (e) => e instanceof perms.PermissionError);
  assert.throws(() => T.requestChange(2, outra, r.id, { model_id: corolla }), { code: 'NAO_ENCONTRADO' });
  const c = T.requestChange(1, agent, r.id, { model_id: corolla, reason: 'Cliente pediu carro maior' });
  assert.equal(c.status, 'pendente');
  assert.throws(() => T.requestChange(1, agent, r.id, { model_id: corolla }), { code: 'TROCA_PENDENTE' });
  // decisão: só pessoa com reservas.aprovar; outra empresa não acha
  assert.throws(() => T.decideChange(1, agent, c.id, { decision: 'aprovar', justification: 'ok' }), (e) => e instanceof perms.PermissionError);
  assert.throws(() => T.decideChange(1, lion, c.id, { decision: 'aprovar', justification: 'ok' }), (e) => e instanceof perms.PermissionError);
  assert.throws(() => T.decideChange(2, outra, c.id, { decision: 'aprovar', justification: 'ok' }), { code: 'NAO_ENCONTRADO' });
  const http = await call('POST', `/api/rent/trocas/${c.id}/decidir`, 2, { decision: 'aprovar', justification: 'ok' });
  assert.equal(http.status, 403);
  assert.equal((await call('POST', `/api/rent/trocas/${c.id}/decidir`, 4, { decision: 'aprovar', justification: 'ok' })).status, 404);
  // mudar o valor exige justificativa maior; cortesia (0) não lança cobrança
  assert.throws(() => T.decideChange(1, manager, c.id, { decision: 'aprovar', justification: 'ok', amount_cents: 0 }), { code: 'JUSTIFICATIVA_OBRIGATORIA' });
  assert.throws(() => T.decideChange(1, manager, c.id, { decision: 'aprovar', justification: 'upgrade cortesia por falta do Mobi', amount_cents: 0, generate_charge: true }), { code: 'SEM_COBRANCA' });
  const ok = T.decideChange(1, manager, c.id, { decision: 'aprovar', justification: 'upgrade cortesia por falta do Mobi', amount_cents: 0 });
  assert.equal(ok.status, 'aprovada');
  assert.equal(ok.agreed_cents, 0);
  const after = res.getRequest(1, r.id);
  assert.deepEqual([after.category_id, after.model_id], [sedanId, corolla]);
  assert.equal(after.quote_hash, r.quote_hash, 'a proposta aprovada não muda');
  assert.equal(after.status, 'aprovada');
  assert.ok(db.prepare("SELECT 1 FROM reservation_events WHERE request_id = ? AND action = 'troca_categoria_aprovada'").get(r.id));
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'locacao.troca_categoria'").get());
  assert.throws(() => T.decideChange(1, manager, c.id, { decision: 'aprovar', justification: 'de novo' }), { code: 'STATUS_INVALIDO' });
  // depois da troca, a prorrogação usa os preços congelados na troca (Corolla): 31000·5·0,92 − 31000·4·0,94 = 26040
  assert.equal(L.requestExtension(1, agent, r.id, { new_end_at: r.end_at + day }, { simulate: true }).amount_cents, 26040);
  assert.equal(T.listChanges(2).length, 0);
  assert.equal(T.listChanges(1, { reservationId: r.id }).length, 1);
});

test('troca de categoria: sem vaga só com overbooking; aditivo de troca e cobrança em aberto opcionais; downgrade vira crédito no fechamento', () => {
  const s = nextStart();
  const r = approved({ start: s, days: 4 });
  const k = ct.issueContract(1, manager, r.id, { override_reason: 'teste da troca' });
  db.prepare("UPDATE contracts SET status = 'aceito' WHERE id = ?").run(k.id);
  approved({ start: s, days: 4, model: corolla }); // ocupa o único Corolla no período
  const c = T.requestChange(1, agent, r.id, { model_id: corolla });
  assert.equal(c.availability.ok, false);
  assert.throws(() => T.decideChange(1, manager, c.id, { decision: 'aprovar', justification: 'tudo certo' }), { code: 'SEM_DISPONIBILIDADE' });
  assert.throws(() => T.decideChange(1, manager, c.id, { decision: 'aprovar', justification: 'tudo certo', overbooking: true, overbooking_reason: 'curto' }), { code: 'JUSTIFICATIVA_OBRIGATORIA' });
  // aditivo e cobrança exigem as permissões de cada um
  const semFin = U(6, 'agent', 1, '["reservas.aprovar"]');
  assert.throws(() => T.decideChange(1, semFin, c.id, { decision: 'aprovar', justification: 'tudo certo', overbooking: true, overbooking_reason: 'Corolla da locadora parceira', generate_charge: true }), (e) => e instanceof perms.PermissionError);
  const ok = T.decideChange(1, manager, c.id, { decision: 'aprovar', justification: 'cliente aceitou a diferença', overbooking: true, overbooking_reason: 'Corolla da locadora parceira', issue_amendment: true, generate_charge: true });
  assert.equal(ok.overbooking, 1);
  const a = db.prepare('SELECT * FROM contract_amendments WHERE id = ?').get(ok.amendment_id);
  assert.equal(a.type, 'troca_veiculo');
  assert.equal(a.value_delta_cents, 45120);
  const fe = db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(ok.fin_entry_id);
  assert.deepEqual([fe.source, fe.status, fe.amount_cents ?? Math.round(fe.amount * 100)], ['rent_troca', 'aberto', 45120]);
  // downgrade de volta (Corolla → Mobi): crédito decidido, sem lançamento automático
  const back = T.requestChange(1, agent, r.id, { model_id: mobi });
  assert.equal(back.kind, 'downgrade');
  assert.equal(back.diff_cents, -45120);
  assert.throws(() => T.decideChange(1, manager, back.id, { decision: 'aprovar', justification: 'tudo certo', generate_charge: true }), { code: 'SEM_COBRANCA' });
  const dn = T.decideChange(1, manager, back.id, { decision: 'aprovar', justification: 'devolve metade, combinado com o cliente', amount_cents: 20000 });
  assert.equal(dn.fin_entry_id, null);
  // fechamento soma as trocas aprovadas no contratado: +45120 − 20000
  const pv = F.previewClosing(1, r.id, {});
  assert.equal(pv.changes_cents, 25120);
  assert.equal(pv.contracted_cents, r.approved_total_cents + 25120);
  // rejeitar e cancelar
  const c3 = T.requestChange(1, agent, r.id, { model_id: corolla });
  assert.throws(() => T.cancelChange(1, U(7, 'agent', 1), c3.id, 'não quero'), (e) => e instanceof perms.PermissionError);
  T.decideChange(1, manager, c3.id, { decision: 'rejeitar', justification: 'sem carro' });
  assert.equal(T.listChanges(1, { reservationId: r.id }).find((x) => x.id === c3.id).status, 'rejeitada');
  const c4 = T.requestChange(1, agent, r.id, { model_id: corolla });
  assert.equal(T.cancelChange(1, agent, c4.id, 'cliente desistiu').status, 'cancelada');
});

// ----------------------------------------------------------------------------- (3) mapa pela Frota / unidade e (5) unidade do pedido
test('mapa pela Frota: desligado é o mapa de sempre; ligado conta os carros da Frota, filtra por unidade e respeita o escopo', async () => {
  const s = nextStart();
  const from = L.isoDay(s);
  const plain = L.availabilityMap(1, { from, days: 2 });
  const viaCfg = C.mapFor(1, admin, { from, days: 2 });
  assert.equal(viaCfg.capacity_source, 'tabela');
  assert.deepEqual(viaCfg.rows, plain.rows, 'opção desligada: mapa idêntico');
  assert.throws(() => C.mapFor(1, admin, { from, days: 2, unit_id: unitA }), { code: 'OPCAO_DESLIGADA' });
  // carros da Frota: 2 Popular na unidade A, 1 na B, 1 inativo, 1 com categoria desconhecida, 1 sedan sem unidade
  let n = 0;
  const mk = (category, unit_id, status) => {
    const v = f.createVehicle(1, manager, { plate: `UNI${n}B${String(10 + n++).slice(-2)}`, brand: 'X', model: 'Y', km: 1, category });
    db.prepare('UPDATE fleet_vehicles SET unit_id = ?, status = COALESCE(?, status) WHERE id = ?').run(unit_id, status || null, v.id);
    return v;
  };
  mk('Popular', unitA); mk('popular', unitA); mk('POPULAR', unitB); mk('Popular', unitA, 'inativo'); mk('Furgão', unitA); mk('Sedan médio', null);
  assert.throws(() => C.setOption(1, agent, 'rent_capacidade_frota', true), (e) => e instanceof perms.PermissionError);
  C.setOption(1, manager, 'rent_capacidade_frota', true);
  const all = C.mapFor(1, admin, { from, days: 2 });
  assert.equal(all.capacity_source, 'frota');
  const pop = all.rows.find((x) => x.category_id === popularId);
  assert.deepEqual([pop.capacity, pop.capacity_table], [3, 3]);
  assert.equal(all.rows.find((x) => x.category_id === sedanId).capacity, 1);
  assert.ok(all.unmatched.some((v) => v.category === 'Furgão'));
  // pedido aprovado da unidade A (pela unidade de retirada) e outro informado na B
  const ra = approved({ start: s, days: 2 });
  db.prepare("UPDATE reservation_requests SET pickup_mode = 'loja', pickup_unit_id = ? WHERE id = ?").run(unitA, ra.id);
  const rb = approved({ start: s, days: 2 });
  assert.throws(() => C.setReservationUnit(1, lion, rb.id, unitB), (e) => e instanceof perms.PermissionError);
  assert.throws(() => C.setReservationUnit(1, agent, rb.id, 9999), { code: 'UNIDADE_INVALIDA' });
  assert.throws(() => C.setReservationUnit(2, outra, rb.id, unitB), { code: 'NAO_ENCONTRADO' });
  const set = C.setReservationUnit(1, agent, rb.id, unitB);
  assert.deepEqual([set.unit_id, set.informed], [unitB, true]);
  assert.deepEqual([C.reservationUnit(1, ra.id).unit_id, C.reservationUnit(1, ra.id).from_pickup], [unitA, true]);
  const mA = C.mapFor(1, admin, { from, days: 1, unit_id: unitA }).rows.find((x) => x.category_id === popularId).cells[0];
  assert.deepEqual([mA.capacity, mA.reserved, mA.free], [2, 1, 1]);
  const mB = C.mapFor(1, admin, { from, days: 1, unit_id: unitB }).rows.find((x) => x.category_id === popularId).cells[0];
  assert.deepEqual([mB.capacity, mB.reserved, mB.free], [1, 1, 0]);
  // restrito à unidade B: não vê o mapa da A (404) nem informa unidade fora do escopo
  assert.throws(() => C.mapFor(1, restrito, { from, days: 1, unit_id: unitA }), { code: 'NAO_ENCONTRADO' });
  assert.ok(C.mapFor(1, restrito, { from, days: 1, unit_id: unitB }).rows.length);
  const outraUnit = db.prepare('SELECT id FROM units WHERE company_id = 2').pluck().get();
  assert.throws(() => C.mapFor(1, admin, { from, days: 1, unit_id: outraUnit }), { code: 'UNIDADE_INVALIDA' });
  // HTTP
  assert.equal((await call('GET', `/api/rent/disponibilidade?from=${from}&days=1&unit_id=${unitA}`, 5)).status, 404);
  assert.equal((await call('GET', `/api/rent/disponibilidade?from=${from}&days=1&unit_id=${unitB}`, 5)).status, 200);
  assert.equal((await call('PUT', '/api/rent/opcoes/rent_capacidade_frota', 2, { on: false })).status, 403);
  // a aprovação continua pela Tabela de preços (não muda com a opção)
  assert.equal(res.availability(1, { categoryId: popularId, startAt: s, endAt: s + day }).capacity, 3);
  C.setOption(1, manager, 'rent_capacidade_frota', false);
  assert.deepEqual(C.mapFor(1, admin, { from, days: 2 }).rows.map((x) => x.capacity), L.availabilityMap(1, { from, days: 2 }).rows.map((x) => x.capacity));
});

test('unidade do pedido vale para o contrato ativo e as expressões SQL para o BI', () => {
  const r = approved({ days: 2 });
  const k = ct.issueContract(1, manager, r.id, { override_reason: 'teste da unidade' });
  const out = C.setReservationUnit(1, agent, r.id, unitA);
  assert.equal(out.contract_id, k.id);
  assert.equal(db.prepare('SELECT unit_id FROM contracts WHERE id = ?').pluck().get(k.id), unitA);
  const q = db.prepare(`SELECT ${C.CONTRACT_UNIT_SQL} AS u FROM contracts k JOIN reservation_requests r ON r.id = k.reservation_id WHERE k.id = ?`).pluck().get(k.id);
  assert.equal(q, unitA);
  // sem unidade informada, vale a de retirada
  C.setReservationUnit(1, agent, r.id, null);
  db.prepare("UPDATE reservation_requests SET pickup_unit_id = ? WHERE id = ?").run(unitB, r.id);
  assert.equal(db.prepare(`SELECT ${C.RESV_UNIT_SQL} FROM reservation_requests r WHERE r.id = ?`).pluck().get(r.id), unitB);
  // restrito não tira a unidade (precisa escolher uma das suas)
  const rr = U(5, 'agent', 1, '["reservas.criar"]');
  assert.throws(() => C.setReservationUnit(1, rr, r.id, null), { code: 'UNIDADE_OBRIGATORIA' });
  assert.throws(() => C.setReservationUnit(1, rr, r.id, unitA), { code: 'NAO_ENCONTRADO' });
  assert.equal(C.setReservationUnit(1, rr, r.id, unitB).unit_id, unitB);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'locacao.unidade_informada'").get());
});

test('Lion: nenhuma permissão nova e nenhuma operação humana da rodada 2', () => {
  for (const p of ['reservas.aprovar', 'locacoes.gerenciar', 'precos.gerenciar', 'contratos.emitir', 'financeiro.editar']) assert.equal(perms.can(lion, p), false, p);
  const r = approved({ days: 2 });
  assert.throws(() => T.requestChange(1, lion, r.id, { model_id: corolla }, { simulate: true }), (e) => e instanceof perms.PermissionError);
  assert.throws(() => C.setOption(1, lion, 'rent_capacidade_frota', true), (e) => e instanceof perms.PermissionError);
  assert.throws(() => C.setReservationUnit(1, lion, r.id, unitA), (e) => e instanceof perms.PermissionError);
});
