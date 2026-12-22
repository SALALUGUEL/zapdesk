// Frente 199 — restrição por carteira nos VÍNCULOS de cliente por código (P-197b e P-197c; docs/CARTEIRA-RESTRICAO.md).
// Dados FICTÍCIOS, sem rede. Servidor de verdade (express + os roteadores dos módulos), pedidos por HTTP.
//  1. DESLIGADA (padrão): nada muda — a pessoa marcada troca o cliente da reserva e liga cliente de qualquer carteira.
//  2. LIGADA · P-197b: trocar o cliente de uma reserva que já existe para cliente de outra carteira = 403 dizendo de quem é
//     + auditoria; salvar de novo a reserva em andamento (mesmo cliente) continua passando.
//  3. LIGADA · P-197c: sinistro, assistência, cadastro do carro (cliente reservado), contrato master (titular, pessoas,
//     grupo de faturamento) e indicação de marketing (indicador/indicado) — vínculo novo = 403 nomeado; leitura escondida.
//  4. Administrador, gerência (crm.carteira), não marcado, outra empresa e o Lion: iguais a antes.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-199-carteira-'));

let db, crm, L, server, base, resvMod, sinMod;
const PERMS = JSON.stringify(['reservas.ver', 'reservas.criar', 'sinistros.ver', 'sinistros.editar', 'assistencia.ver', 'assistencia.atender', 'frota.ver', 'frota.editar',
  'fleet.ver', 'fleet.editar', 'marketing.ver', 'marketing.gerenciar', 'marketing.atender', 'crm.ver', 'crm.editar']);
const U = (id, name, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name, role, company_id, permissions } });
const admin = U(1, 'Ana Administradora', 'admin');
const gerente = U(2, 'Gil Gerente', 'agent', 1, JSON.stringify([...JSON.parse(PERMS), 'crm.carteira']));
const bia = U(3, 'Bia Vendedora', 'agent', 1, PERMS); // marcada como restrita
const caio = U(4, 'Caio Vendedor', 'agent', 1, PERMS); // não marcado
const adminB = U(5, 'Dora Admin B', 'admin', 2);
const users = Object.fromEntries([admin, gerente, bia, caio, adminB].map((a) => [a.user.id, a.user]));
const c = {}; const r = {}; const v = {};
const DOC = { bia: '52998224725', caio: '11144477735', sem: '39053344705', novo: '15350946056' };
const recusas = () => db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'crm.carteira_recusa' AND company_id = 1").pluck().get();

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  crm = await import('../src/crm/customers.js');
  L = await import('../src/crm/carteira-197.js');
  const K = await import('../src/crm/carteira-196.js');
  resvMod = await import('../src/lion/reservations.js');
  sinMod = await import('../src/frota/sinistros.js');
  const t = Math.floor(Date.now() / 1000);
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra Locadora Ficticia', 'outra-199', 0)").run();
  for (const a of Object.values(users)) db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(a.id, a.name, `u199-${a.id}`, a.role, a.company_id, a.permissions);
  c.bia = crm.createCustomer(1, admin, { name: 'Zuleica Propria Ficticia', doc: DOC.bia, phone: '65999990001', owner_id: bia.user.id });
  c.caio = crm.createCustomer(1, admin, { name: 'Zacarias Alheio Ficticio', doc: DOC.caio, phone: '65999990002', owner_id: caio.user.id });
  c.sem = crm.createCustomer(1, admin, { name: 'Zenaide Livre Ficticia', doc: DOC.sem, phone: '65999990003' });
  c.b = crm.createCustomer(2, adminB, { name: 'Zoraide Empresa B Ficticia', owner_id: adminB.user.id });
  r.ent = db.prepare('SELECT id FROM legal_entities WHERE company_id = 1 ORDER BY is_default DESC LIMIT 1').pluck().get()
    || Number(db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'Locadora Ficticia Ltda', 'Ficticia', '11222333000181', 1, 1, ?, ?)").run(t, t).lastInsertRowid);
  const frota = await import('../src/frota/store.js');
  for (const k of ['a', 'b', 'c', 'd']) v[k] = frota.createVehicle(1, admin, { plate: `ZZZ9A9${'abcd'.indexOf(k)}`, brand: 'Marca', model: `Modelo Ficticio ${k}` });

  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  const M = async (p) => import(`../src/${p}`);
  app.use('/api/crm-196', K.crm196Router({ auth }));
  app.use('/api/lion', (await M('lion/routes.js')).lionRouter({ auth, sendText: async () => ({}), recordOutgoing: () => {} }));
  app.use('/api/sinistros', sinMod.sinistrosRouter({ auth }));
  app.use('/api/assistencia', (await M('frota/assistencia.js')).assistenciaRouter({ auth }));
  app.use('/api/frota-patrimonio', (await M('frota/p170-routes.js')).frotaPatrimonioRouter({ auth }));
  app.use('/api/frota', (await M('frota/cadastro-locavia.js')).cadastroFrotaRouter({ auth }));
  app.use('/api/frota', (await M('frota/routes.js')).frotaRouter({ auth }));
  app.use('/api/fleet-master', (await M('fleet-master/routes.js')).fleetMasterRouter({ auth }));
  app.use('/api/marketing', (await M('marketing-crescimento.js')).marketingCrescimentoRouter({ auth }));
  await new Promise((ok) => { server = app.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${server.address().port}`;
  // tabela de preços fictícia e três reservas que JÁ existem (uma de cada carteira)
  const cat = (await call(admin, 'GET', '/api/lion/catalog')).body.categories[0];
  r.modelo = (await call(admin, 'POST', '/api/lion/models', { category_id: cat.id, brand: 'Marca', model: 'Modelo Ficticio 199', year: 2026, market_value_cents: 7000000, daily_cents: 15000, units: 5 })).body.id;
  await call(admin, 'PUT', '/api/lion/km-prices', { category_id: cat.id, model_id: 0, prices: { 1: 0, 100: 2000, 300: 4000, 1000: 7000 } });
  const inicio = Math.floor((t + 30 * 86400) / 3600) * 3600;
  const resv = (code, cliente) => Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, customer_name, customer_doc, customer_phone, customer_id, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at)
    VALUES (1, ?, 'solicitada', ?, ?, ?, ?, ?, '{}', 'h', 10000, 'user', ?, ?)`).run(code, cliente.name, cliente.doc, cliente.phone, cliente.id,
    JSON.stringify({ model_id: r.modelo, start_at: inicio, end_at: inicio + 4 * 86400, km_package: '300' }), t, t).lastInsertRowid);
  r.bia = resv('RES-199-0001', c.bia); // reserva de cliente da própria carteira
  r.caio = resv('RES-199-0002', c.caio); // reserva EM ANDAMENTO de cliente de outra carteira
  r.livre = resv('RES-199-0003', c.sem);
});
after(() => { server?.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

const call = async (actor, method, url, body) => {
  const res = await fetch(base + url, { method, headers: { 'x-user': String(actor.user.id), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* CSV, HTML */ }
  return { status: res.status, body: json, text };
};
const get = (actor, url) => call(actor, 'GET', url);
const ok = (x, rotulo) => { assert.ok(x.status >= 200 && x.status < 300, `${rotulo}: ${x.status} ${x.text.slice(0, 300)}`); return x.body; };
const recusada = (x, rotulo, dono = 'Caio Vendedor') => {
  assert.equal(x.status, 403, `${rotulo}: ${x.status} ${x.text.slice(0, 300)}`);
  assert.equal(x.body.code, 'CARTEIRA_DE_OUTRO', rotulo);
  assert.match(x.body.error, new RegExp(`carteira de ${dono}`), rotulo);
  assert.match(x.body.error, /Peça a .+ ou à gerência/, rotulo);
};
const sinistro = (extra = {}) => ({ kind: 'avaria', description: 'Risco na porta (ficticio)', occurred_date: '2026-12-01', ...extra });
const master = (extra = {}) => ({ entity_id: r.ent, kind: 'fleet', start_date: '2027-01-01', term_value: 12, term_unit: 'meses', customer_name: 'Cliente Ficticio', ...extra });

/** Vínculos NOVOS com o cliente do Caio que a Bia (restrita) tenta fazer: [rótulo, método, url(), corpo()]. */
const VINCULOS = () => [
  ['Sinistro novo ligado pelo código do cliente', 'POST', '/api/sinistros/sinistros', sinistro({ vehicle_id: v.a.id, customer_id: c.caio.id })],
  ['Sinistro novo ligado pelo CPF', 'POST', '/api/sinistros/sinistros', sinistro({ vehicle_id: v.a.id, customer_doc: DOC.caio })],
  ['Sinistro existente: trocar o cliente (código)', 'PUT', `/api/sinistros/sinistros/${r.sinBia}`, { customer_id: c.caio.id }],
  ['Sinistro existente: trocar o cliente (CPF)', 'PUT', `/api/sinistros/sinistros/${r.sinBia}`, { customer_doc: DOC.caio }],
  ['Sinistro (ficha LOCAVIA): condutor = cliente cadastrado', 'PUT', `/api/frota-patrimonio/sinistros/${r.sinBia}`, { driver_customer_id: c.caio.id }],
  ['Assistência 24h: chamado novo com o código do cliente', 'POST', '/api/assistencia/chamados', { kind: 'pane', location: 'Av. Ficticia, 100', plate: v.b.plate, customer_id: c.caio.id }],
  ['Cadastro do carro: reservar para o cliente', 'PUT', `/api/frota/veiculos/${v.c.id}`, { reserved_customer_id: c.caio.id }],
  ['Contrato master novo pelo CPF/CNPJ', 'POST', '/api/fleet-master/masters', master({ customer_doc: DOC.caio })],
  ['Contrato master existente: trocar o cliente', 'PUT', `/api/fleet-master/masters/${r.masterBia}`, { customer_doc: DOC.caio }],
  ['Contrato master: pessoa (papel) pelo CPF', 'POST', `/api/fleet-master/filhos/pessoas/${r.masterBia}`, { name: 'Zacarias', doc: DOC.caio, role: r.papel }],
  ['Contrato master: grupo de faturamento pelo CPF', 'POST', `/api/fleet-master/filhos/grupo/${r.masterBia}`, { name: 'Zacarias', doc: DOC.caio }],
  ['Marketing: indicação com o indicador escolhido no cadastro', 'POST', '/api/marketing/indicacoes', { referrer_customer_id: c.caio.id, referred_name: 'Indicado Ficticio', referred_phone: '65988880001' }],
  ['Marketing: indicação com o indicado escolhido no cadastro', 'POST', '/api/marketing/indicacoes', { referrer_customer_id: c.bia.id, referred_customer_id: c.caio.id }],
  ['Marketing: indicação pelo WhatsApp de quem já é cliente de outra carteira', 'POST', '/api/marketing/indicacoes', { referrer_customer_id: c.bia.id, referred_name: 'Zacarias', referred_phone: '65999990002' }],
];

// ============================================================================ 1
test('199/1: regra DESLIGADA (padrão) — a pessoa marcada troca o cliente da reserva e liga cliente de qualquer carteira, como sempre', async () => {
  assert.equal(L.restricaoLigada(1), false);
  ok(await call(admin, 'PUT', `/api/crm-196/carteira/restritos/${bia.user.id}`, { restrito: true }), 'marcar a Bia');
  assert.equal(L.carteiraDe(1, bia), null, 'marcada, mas a opção está desligada: não é restrita');
  // registros da própria Bia, usados nos testes seguintes
  r.sinBia = ok(await call(bia, 'POST', '/api/sinistros/sinistros', sinistro({ vehicle_id: v.a.id, customer_id: c.bia.id })), 'sinistro da Bia').id;
  r.papel = 'condutor';
  r.masterBia = ok(await call(bia, 'POST', '/api/fleet-master/masters', master({ customer_doc: DOC.bia })), 'master da Bia').id;
  // com a regra desligada, cada vínculo com o cliente do Caio é aceito (ou recusado por outro motivo, nunca pela carteira)
  const antes = recusas();
  for (const [rotulo, metodo, url, corpo] of VINCULOS()) {
    const x = await call(bia, metodo, url, corpo);
    assert.notEqual(x.body?.code, 'CARTEIRA_DE_OUTRO', rotulo);
    assert.ok(x.status < 500, `${rotulo}: ${x.status} ${x.text.slice(0, 200)}`);
  }
  const troca = await call(bia, 'PUT', `/api/lion/reservations/${r.livre}`, { customer_name: 'Zacarias Alheio Ficticio', customer_doc: DOC.caio, customer_phone: '65999990002' });
  assert.notEqual(troca.body?.code, 'CARTEIRA_DE_OUTRO');
  assert.equal(db.prepare('SELECT customer_doc FROM reservation_requests WHERE id = ?').pluck().get(r.livre), DOC.caio, 'desligada: a troca de cliente da reserva foi gravada');
  assert.equal(recusas(), antes, 'nenhuma recusa de carteira com a regra desligada');
  // desfaz o que este teste ligou, para os testes com a regra ligada partirem do zero
  db.prepare('UPDATE reservation_requests SET customer_name = ?, customer_doc = ?, customer_phone = ? WHERE id = ?').run(c.sem.name, DOC.sem, '5565999990003', r.livre);
  db.prepare('UPDATE fleet_claims SET customer_id = ?, customer_name = ?, driver_customer_id = NULL WHERE id = ?').run(c.bia.id, c.bia.name, r.sinBia);
  db.prepare('UPDATE fleet_vehicles SET reserved_customer_id = NULL').run();
  db.prepare("UPDATE fm_masters SET customer_doc = ?, customer_id = ? WHERE id = ?").run(DOC.bia, c.bia.id, r.masterBia);
  db.prepare('DELETE FROM mkt_referrals').run(); // base de teste: zera as indicações do ensaio
});

// ============================================================================ 2
test('199/2 (P-197b): LIGADA — trocar o cliente de uma reserva existente para cliente de outra carteira é recusado dizendo de quem é', async () => {
  ok(await call(admin, 'PUT', '/api/crm-196/carteira/restricao', { ligada: true }), 'ligar a regra');
  assert.equal(L.carteiraDe(1, bia), bia.user.id);
  const antes = recusas();
  const linha = () => db.prepare('SELECT customer_name, customer_doc, customer_phone, customer_id, input_json FROM reservation_requests WHERE id = ?').get(r.bia);
  const original = linha();
  const tentativas = [
    ['pelo CPF', { customer_name: 'Zacarias Alheio Ficticio', customer_doc: DOC.caio }],
    ['pelo CPF com pontuação', { customer_name: 'Zacarias Alheio Ficticio', customer_doc: '111.444.777-35' }],
    ['pelo WhatsApp do cadastro', { customer_name: 'Zacarias Alheio Ficticio', customer_phone: '(65) 99999-0002' }],
    ['pelo código do cliente', { customer_id: c.caio.id }],
  ];
  for (const [rotulo, corpo] of tentativas) {
    recusada(await call(bia, 'PUT', `/api/lion/reservations/${r.bia}`, corpo), `troca ${rotulo}`);
    assert.match((await call(bia, 'PUT', `/api/lion/reservations/${r.bia}`, corpo)).body.error, /apontar esta reserva para ele/);
    assert.deepEqual(linha(), original, `troca ${rotulo}: a reserva não mudou`);
  }
  assert.equal(recusas(), antes + tentativas.length * 2, 'cada recusa vai para a auditoria');
  const aud = db.prepare("SELECT actor_id, entity, entity_id, detail FROM audit_log WHERE action = 'crm.carteira_recusa' ORDER BY id DESC LIMIT 1").get();
  assert.equal(aud.actor_id, String(bia.user.id)); assert.equal(aud.entity, 'customer'); assert.equal(aud.entity_id, String(c.caio.id));
  assert.equal(JSON.parse(aud.detail).carteira_de, caio.user.id);

  // trocar para o próprio cliente, para o sem responsável e para quem ainda não é cliente: a carteira não recusa
  for (const corpo of [{ customer_name: 'Zenaide Livre Ficticia', customer_doc: DOC.sem }, { customer_name: 'Pessoa Nova Ficticia', customer_doc: DOC.novo }, { customer_name: c.bia.name, customer_doc: DOC.bia }]) {
    const x = await call(bia, 'PUT', `/api/lion/reservations/${r.bia}`, corpo);
    assert.equal(x.status, 200, `${corpo.customer_name}: ${x.status} ${x.text.slice(0, 300)}`);
    assert.equal(linha().customer_doc, corpo.customer_doc, `${corpo.customer_name}: troca gravada`);
  }
  // reserva EM ANDAMENTO de cliente de outra carteira: salvar de novo com os MESMOS dados do cliente não é troca (o balcão segue atendendo)
  const mesma = await call(bia, 'PUT', `/api/lion/reservations/${r.caio}`, { customer_name: c.caio.name, customer_doc: '111.444.777-35', customer_phone: '(65) 99999-0002', customer_id: c.caio.id });
  assert.notEqual(mesma.body?.code, 'CARTEIRA_DE_OUTRO', `regravar a reserva em andamento: ${mesma.text.slice(0, 200)}`);
  // …mas tirar a reserva de um cliente de outra carteira e apontar para OUTRO cliente de outra carteira também é recusado
  const outroAlheio = crm.createCustomer(1, admin, { name: 'Zelia Alheia Ficticia', doc: '86288366757', owner_id: gerente.user.id });
  recusada(await call(bia, 'PUT', `/api/lion/reservations/${r.caio}`, { customer_name: outroAlheio.name, customer_doc: '86288366757' }), 'trocar para outro cliente alheio', 'Gil Gerente');

});

// ============================================================================ 3
test('199/3 (P-197c): LIGADA — vínculo NOVO de cliente por código em sinistros, assistência, cadastro do carro, contrato master e indicação é recusado dizendo de quem é', async () => {
  const antes = recusas();
  const conta = (t) => db.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get();
  const tabelas = ['fleet_claims', 'ass_calls', 'fm_masters', 'fm_people', 'fm_billing_group', 'mkt_referrals'];
  const n0 = Object.fromEntries(tabelas.map((t) => [t, conta(t)]));
  const lista = VINCULOS();
  for (const [rotulo, metodo, url, corpo] of lista) recusada(await call(bia, metodo, url, corpo), rotulo);
  assert.equal(recusas(), antes + lista.length, 'cada recusa vai para a auditoria (crm.carteira_recusa)');
  for (const t of tabelas) assert.equal(conta(t), n0[t], `${t}: nada foi gravado`);
  assert.equal(db.prepare('SELECT customer_id FROM fleet_claims WHERE id = ?').pluck().get(r.sinBia), c.bia.id);
  assert.equal(db.prepare('SELECT driver_customer_id FROM fleet_claims WHERE id = ?').pluck().get(r.sinBia), null);
  assert.equal(db.prepare('SELECT reserved_customer_id FROM fleet_vehicles WHERE id = ?').pluck().get(v.c.id), null);
  assert.equal(db.prepare('SELECT customer_doc FROM fm_masters WHERE id = ?').pluck().get(r.masterBia), DOC.bia);

  // os mesmos vínculos com o PRÓPRIO cliente, com o sem responsável e com quem não é cliente: a carteira não recusa
  for (const cli of [c.bia, c.sem]) {
    ok(await call(bia, 'PUT', `/api/sinistros/sinistros/${r.sinBia}`, { customer_id: cli.id }), `sinistro → ${cli.name}`);
    ok(await call(bia, 'PUT', `/api/frota-patrimonio/sinistros/${r.sinBia}`, { driver_customer_id: cli.id }), `condutor → ${cli.name}`);
    ok(await call(bia, 'PUT', `/api/frota/veiculos/${v.c.id}`, { reserved_customer_id: cli.id }), `carro reservado → ${cli.name}`);
    ok(await call(bia, 'POST', '/api/fleet-master/masters', master({ customer_doc: cli.doc })), `master → ${cli.name}`);
    ok(await call(bia, 'POST', `/api/fleet-master/filhos/grupo/${r.masterBia}`, { name: cli.name, doc: cli.doc }), `grupo → ${cli.name}`);
  }
  ok(await call(bia, 'POST', '/api/sinistros/sinistros', sinistro({ vehicle_id: v.d.id, customer_name: 'Pessoa Nova Ficticia', customer_doc: DOC.novo })), 'sinistro com CPF que não é cliente');
  ok(await call(bia, 'POST', '/api/fleet-master/masters', master({ customer_doc: DOC.novo })), 'master para quem não é cliente');
  ok(await call(bia, 'POST', '/api/assistencia/chamados', { kind: 'pane', location: 'Av. Ficticia, 100', plate: v.b.plate, customer_id: c.bia.id }), 'chamado para o próprio cliente');
  ok(await call(bia, 'POST', '/api/marketing/indicacoes', { referrer_customer_id: c.bia.id, referred_name: 'Indicado Proprio Ficticio', referred_phone: '65988880002' }), 'indicação do próprio cliente');

  // registro EM ANDAMENTO que já está ligado a cliente de outra carteira: regravar com o mesmo cliente não é vínculo novo
  const sinCaio = ok(await call(admin, 'POST', '/api/sinistros/sinistros', sinistro({ vehicle_id: v.d.id, customer_id: c.caio.id })), 'sinistro do Caio (admin)').id;
  ok(await call(bia, 'PUT', `/api/sinistros/sinistros/${sinCaio}`, { customer_id: c.caio.id, customer_doc: DOC.caio, description: 'Risco na porta — atualizado (ficticio)' }), 'regravar sinistro em andamento');
  const masterCaio = ok(await call(admin, 'POST', '/api/fleet-master/masters', master({ customer_doc: DOC.caio })), 'master do Caio (admin)').id;
  ok(await call(bia, 'PUT', `/api/fleet-master/masters/${masterCaio}`, { customer_doc: DOC.caio, seller_name: 'Bia' }), 'regravar master em andamento');
  // chamado da assistência que já tem o cliente (aberto pelo admin) vira sinistro pelas mãos da restrita: o cliente é herdado, não é vínculo novo
  const chamado = ok(await call(admin, 'POST', '/api/assistencia/chamados', { kind: 'acidente', location: 'Av. Ficticia, 200', plate: v.b.plate, customer_id: c.caio.id }), 'chamado do Caio (admin)');
  const viraSinistro = await call(bia, 'POST', `/api/assistencia/chamados/${chamado.id}/sinistro`, {});
  assert.notEqual(viraSinistro.body?.code, 'CARTEIRA_DE_OUTRO', `chamado → sinistro: ${viraSinistro.text.slice(0, 200)}`);
  assert.throws(() => sinMod.createClaim(1, bia, sinistro({ vehicle_id: v.d.id, customer_id: c.caio.id })), { code: 'CARTEIRA_DE_OUTRO' }, 'sem o sinal interno, a função recusa');
});

test('199/3b (P-197c): LIGADA — leitura: achar carro pelo código do cliente e indicações de outra carteira ficam escondidos', async () => {
  // Assistência › "achar pelo contrato ativo" pelo CÓDIGO do cliente: cliente de outra carteira responde como cliente sem carro
  const t = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO fleet_uses (company_id, vehicle_id, kind, customer_id, customer_name, start_date, created_at, updated_at) VALUES (1, ?, 'locacao', ?, ?, '2026-12-01', ?, ?)").run(v.a.id, c.caio.id, c.caio.name, t, t);
  const visto = ok(await get(admin, `/api/assistencia/sugestao?customer_id=${c.caio.id}`), 'sugestão (admin)');
  assert.equal(visto.vehicle?.plate, v.a.plate, 'quem vê tudo acha o carro pelo código do cliente');
  const escondido = ok(await get(bia, `/api/assistencia/sugestao?customer_id=${c.caio.id}`), 'sugestão (restrita)');
  assert.equal(escondido.vehicle, null); assert.equal(escondido.use, null);
  assert.ok(!JSON.stringify(escondido).includes('Zacarias'));
  const inexistente = ok(await get(bia, '/api/assistencia/sugestao?customer_id=987654'), 'sugestão (cliente que não existe)');
  assert.deepEqual(escondido, inexistente, 'outra carteira = igual a cliente que não existe');

  // Marketing › indicações: o administrador registra uma entre dois clientes do Caio e outra em que o cliente do Caio indica o da Bia
  const alheia = ok(await call(admin, 'POST', '/api/marketing/indicacoes', { referrer_customer_id: c.caio.id, referred_name: 'Indicado Alheio Ficticio', referred_phone: '65988880003' }), 'indicação alheia');
  const mista = ok(await call(admin, 'POST', '/api/marketing/indicacoes', { referrer_customer_id: c.caio.id, referred_customer_id: c.bia.id }), 'indicação mista');
  const doAdmin = ok(await get(admin, '/api/marketing/indicacoes'), 'lista (admin)');
  assert.ok(doAdmin.list.some((x) => x.id === alheia.id) && doAdmin.ranking.some((x) => x.id === c.caio.id));
  const daBia = await get(bia, '/api/marketing/indicacoes');
  ok(daBia, 'lista (restrita)');
  assert.ok(!daBia.body.list.some((x) => x.id === alheia.id), 'indicação só de outra carteira não aparece');
  const linha = daBia.body.list.find((x) => x.id === mista.id);
  assert.ok(linha, 'a indicação em que o cliente dela foi indicado aparece');
  assert.equal(linha.referrer_name, 'Cliente de outra carteira'); assert.equal(linha.referrer_customer_id, null); assert.equal(linha.code, null);
  assert.equal(linha.referred_label, c.bia.name);
  assert.ok(!daBia.text.includes('Zacarias') && !daBia.text.includes('Indicado Alheio'), 'nem nome nem indicado de outra carteira na resposta');
  assert.ok(!daBia.body.ranking.some((x) => x.id === c.caio.id), 'ranking sem indicador de outra carteira');
  assert.ok(daBia.body.ranking.some((x) => x.id === c.bia.id));
  // agir numa indicação escondida = 404, igual à que não existe
  const cancelar = await call(bia, 'POST', `/api/marketing/indicacoes/${alheia.id}/decidir`, { action: 'cancelar', note: 'teste' });
  assert.equal(cancelar.status, 404); assert.equal(cancelar.text, (await call(bia, 'POST', '/api/marketing/indicacoes/987654/decidir', { action: 'cancelar', note: 'teste' })).text);
  assert.equal(db.prepare('SELECT status FROM mkt_referrals WHERE id = ?').pluck().get(alheia.id), 'indicado');
  // pelo CÓDIGO de indicação (trazido pelo indicado) a restrita registra, sem ver quem é o indicador
  const codigo = ok(await call(admin, 'POST', '/api/marketing/indicacoes/codigo', { customer_id: c.caio.id }), 'código do Caio').code;
  assert.equal((await call(bia, 'POST', '/api/marketing/indicacoes/codigo', { customer_id: c.caio.id })).status, 404, 'gerar código de cliente de outra carteira: 404');
  const porCodigo = ok(await call(bia, 'POST', '/api/marketing/indicacoes', { code: codigo, referred_name: 'Indicado Novo Ficticio', referred_phone: '65988880004' }), 'indicação pelo código');
  assert.equal(porCodigo.referrer_name, 'Cliente de outra carteira'); assert.equal(porCodigo.referrer_customer_id, null);
  assert.equal(porCodigo.referred_label, 'Indicado Novo Ficticio');
});

// ============================================================================ 4
test('199/4: administrador, gerência, não marcado, outra empresa e o Lion seguem iguais; desligar devolve tudo', async () => {
  const antes = recusas();
  for (const quem of [admin, gerente, caio]) {
    const x = await call(quem, 'PUT', `/api/lion/reservations/${r.livre}`, { customer_name: c.caio.name, customer_doc: DOC.caio });
    assert.notEqual(x.body?.code, 'CARTEIRA_DE_OUTRO', `${quem.user.name}: troca de cliente da reserva`);
    const y = await call(quem, 'PUT', `/api/sinistros/sinistros/${r.sinBia}`, { customer_id: c.caio.id });
    assert.equal(y.status, 200, `${quem.user.name}: sinistro ${y.text.slice(0, 200)}`);
    const z = await call(quem, 'POST', '/api/fleet-master/masters', master({ customer_doc: DOC.caio }));
    assert.equal(z.status, 200, `${quem.user.name}: master ${z.text.slice(0, 200)}`);
    assert.ok((await get(quem, '/api/marketing/indicacoes')).text.includes('Zacarias'), `${quem.user.name}: vê as indicações`);
  }
  // Lion (não é pessoa): a regra de carteira não passa por ele (o que o Lion pode ou não fazer continua nas regras dele)
  assert.equal(L.carteiraDe(1, { type: 'lion' }), null);
  assert.doesNotThrow(() => L.conferirTrocaDeCliente(1, { type: 'lion' }, { customer_id: c.bia.id }, { customer_id: c.caio.id }));
  // outra empresa: a regra da empresa 1 não alcança a 2
  assert.equal(L.restricaoLigada(2), false);
  db.prepare('INSERT OR IGNORE INTO crm_carteira_restritos (company_id, user_id, marked_by, marked_at) VALUES (2, 5, 5, 0)').run();
  assert.equal(L.carteiraDe(2, adminB), null);
  assert.equal(recusas(), antes, 'nenhuma recusa nova');
  // desligar: a Bia volta a trocar e a ligar
  ok(await call(admin, 'PUT', '/api/crm-196/carteira/restricao', { ligada: false }), 'desligar');
  const x = await call(bia, 'PUT', `/api/lion/reservations/${r.bia}`, { customer_name: c.caio.name, customer_doc: DOC.caio });
  assert.notEqual(x.body?.code, 'CARTEIRA_DE_OUTRO');
  assert.equal((await call(bia, 'PUT', `/api/sinistros/sinistros/${r.sinBia}`, { customer_id: c.caio.id })).status, 200);
  assert.ok((await get(bia, '/api/marketing/indicacoes')).text.includes('Zacarias'));
  assert.equal(recusas(), antes);
});
