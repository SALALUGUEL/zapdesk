// Frente 203 — P-200g (Assistência 24h ligada ao cadastro do cliente, com a regra de carteira) e P-199f (tela do campo
// "carro reservado para cliente"). Dados FICTÍCIOS, sem rede: servidor de verdade (express + roteadores), pedidos por HTTP.
//  1. Chamado com cliente do cadastro; sugestão pelo carro (saída em aberto) e pelo telefone; ligar e desligar depois.
//  2. Carteira LIGADA: vínculo novo com cliente de outra carteira = 403 dizendo de quem é; chamado SEM vínculo continua
//     abrindo (é socorro); o vínculo automático pelo carro não é feito e o histórico diz por quê.
//  3. Carro reservado para cliente: ver, marcar, retirar; permissão, unidade, outra empresa, carteira; o Lion nunca.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-203-assist-'));

let db, crm, L, A, R, server, base;
const PERMS = ['assistencia.ver', 'assistencia.atender', 'frota.ver', 'frota.editar', 'crm.ver'];
const U = (id, name, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name, role, company_id, permissions } });
const admin = U(1, 'Ana Administradora', 'admin');
const bia = U(3, 'Bia Vendedora', 'agent', 1, JSON.stringify(PERMS)); // marcada como restrita à própria carteira
const caio = U(4, 'Caio Vendedor', 'agent', 1, JSON.stringify(PERMS));
const adminB = U(5, 'Dora Admin B', 'admin', 2);
const soVe = U(6, 'Eli So Ve', 'agent', 1, JSON.stringify(['assistencia.ver'])); // vê a frota (padrão), não edita nem atende
const daUnidade = U(7, 'Fabi Unidade A', 'agent', 1, JSON.stringify(PERMS)); // restrita à unidade A
const users = Object.fromEntries([admin, bia, caio, adminB, soVe, daUnidade].map((a) => [a.user.id, a.user]));
const lion = { type: 'lion' };
const c = {}; const v = {}; const x = {};
const now = () => Math.floor(Date.now() / 1000);
const chamado = (extra = {}) => ({ kind: 'pane', location: 'Av. Ficticia, 100 — Cuiabá', ...extra });

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  crm = await import('../src/crm/customers.js');
  L = await import('../src/crm/carteira-197.js');
  A = await import('../src/frota/assistencia.js');
  R = await import('../src/frota/reservado-203.js');
  const K = await import('../src/crm/carteira-196.js');
  const t = now();
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra Locadora Ficticia', 'outra-203', 0)").run();
  for (const a of Object.values(users)) db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(a.id, a.name, `u203b-${a.id}`, a.role, a.company_id, a.permissions);
  c.bia = crm.createCustomer(1, admin, { name: 'Zuleica Propria Ficticia', doc: '52998224725', phone: '65999990001', owner_id: bia.user.id });
  c.caio = crm.createCustomer(1, admin, { name: 'Zacarias Alheio Ficticio', doc: '11144477735', phone: '65999990002', owner_id: caio.user.id });
  c.sem = crm.createCustomer(1, admin, { name: 'Zenaide Livre Ficticia', doc: '39053344705', phone: '65999990003' });
  c.b = crm.createCustomer(2, adminB, { name: 'Zoraide Empresa B Ficticia' });
  const un = (nome, cod) => Number(db.prepare('INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, ?, ?, 1, ?, ?)').run(nome, cod, t, t).lastInsertRowid);
  x.unA = un('Matriz 203b', 'A203B'); x.unB = un('Filial 203b', 'B203B');
  db.prepare('INSERT OR IGNORE INTO user_units (user_id, unit_id) VALUES (7, ?)').run(x.unA);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (7, 1, 1, 0)').run();
  const car = (plate, unit, company = 1) => Number(db.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, km, status, unit_id, created_at, updated_at) VALUES (?, ?, 'Marca', 'Modelo Ficticio', 1000, 'disponivel', ?, ?, ?)").run(company, plate, unit, t, t).lastInsertRowid);
  v.a = car('ASS1A11', x.unA); v.b = car('ASS2B22', x.unB); v.c = car('ASS3C33', x.unA); v.d = car('ASS4D44', x.unA); v.x = car('ASS9X99', null, 2);
  // saídas em aberto: o carro A está com a cliente da Bia; o carro C, com o cliente do Caio
  const uso = (vid, cli) => db.prepare("INSERT INTO fleet_uses (company_id, vehicle_id, kind, customer_id, customer_name, phone, start_date, created_at, updated_at) VALUES (1, ?, 'locacao', ?, ?, ?, '2026-12-01', ?, ?)").run(vid, cli.id, cli.name, cli.phone, t, t);
  uso(v.a, c.bia); uso(v.c, c.caio);
  db.prepare("UPDATE fleet_vehicles SET status = 'alugado' WHERE id IN (?, ?)").run(v.a, v.c);

  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/crm-196', K.crm196Router({ auth }));
  app.use('/api/assistencia', A.assistenciaRouter({ auth }));
  app.use('/api/frota-203', R.reservado203Router({ auth }));
  app.use('/api/frota', (await import('../src/frota/cadastro-locavia.js')).cadastroFrotaRouter({ auth }));
  app.use('/api/frota', (await import('../src/frota/routes.js')).frotaRouter({ auth }));
  await new Promise((ok) => { server = app.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

const call = async (actor, method, url, body) => {
  const res = await fetch(base + url, { method, headers: { 'x-user': String(actor.user.id), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* texto */ }
  return { status: res.status, body: json, text };
};
const ok = (r, rotulo) => { assert.ok(r.status >= 200 && r.status < 300, `${rotulo}: ${r.status} ${r.text.slice(0, 300)}`); return r.body; };
const recusada = (r, rotulo, dono = 'Caio Vendedor') => {
  assert.equal(r.status, 403, `${rotulo}: ${r.status} ${r.text.slice(0, 300)}`);
  assert.equal(r.body.code, 'CARTEIRA_DE_OUTRO', rotulo);
  assert.match(r.body.error, new RegExp(`carteira de ${dono}`), rotulo);
};
const linhaDoTempo = (id) => db.prepare('SELECT body FROM ass_events WHERE call_id = ? ORDER BY id').pluck().all(id).join(' | ');

test('203 (P-200g) chamado ligado ao cadastro: campo opcional, sugestão pelo carro e pelo telefone, ligar e desligar depois', async () => {
  // sugestão: pelo carro (saída em aberto) e pelo telefone (cadastro único com aquele número)
  let s = ok(await call(admin, 'GET', '/api/assistencia/sugestao?plate=ASS1A11'), 'sugestão pela placa');
  assert.deepEqual(s.customer, { id: c.bia.id, name: 'Zuleica Propria Ficticia', por: 'carro' });
  s = ok(await call(admin, 'GET', '/api/assistencia/sugestao?phone=65999990003'), 'sugestão pelo telefone');
  assert.equal(s.vehicle, null, 'sem carro com esse cliente agora');
  assert.deepEqual(s.customer, { id: c.sem.id, name: 'Zenaide Livre Ficticia', por: 'telefone' });
  s = ok(await call(admin, 'GET', '/api/assistencia/sugestao?phone=65911112222'), 'telefone desconhecido');
  assert.equal(s.customer, null);
  // chamado SEM vínculo continua possível (carro sem saída em aberto, cliente não cadastrado)
  const semVinculo = ok(await call(admin, 'POST', '/api/assistencia/chamados', chamado({ plate: 'ASS4D44', customer_name: 'Pessoa Sem Cadastro', customer_phone: '65911112222' })), 'sem vínculo');
  assert.equal(semVinculo.customer_id, null); assert.equal(semVinculo.customer, null); assert.equal(semVinculo.customer_outra_carteira, false);
  // chamado COM o cliente escolhido na busca
  const com = ok(await call(admin, 'POST', '/api/assistencia/chamados', chamado({ plate: 'ASS4D44', customer_id: c.sem.id })), 'com vínculo');
  assert.equal(com.customer_id, c.sem.id); assert.deepEqual(com.customer, { id: c.sem.id, name: 'Zenaide Livre Ficticia' });
  assert.equal(com.customer_name, 'Zenaide Livre Ficticia', 'o nome vem do cadastro quando não foi digitado');
  // vínculo automático pelo carro que está com o cliente (como antes)
  const auto = ok(await call(admin, 'POST', '/api/assistencia/chamados', chamado({ plate: 'ASS1A11' })), 'automático pelo carro');
  assert.equal(auto.customer_id, c.bia.id);
  // ligar depois, trocar e desligar — com registro na linha do tempo e na auditoria
  let e = ok(await call(admin, 'PUT', `/api/assistencia/chamados/${semVinculo.id}`, { customer_id: c.sem.id }), 'ligar depois');
  assert.equal(e.customer.id, c.sem.id);
  assert.match(linhaDoTempo(semVinculo.id), /Chamado ligado ao cadastro do cliente Zenaide Livre Ficticia/);
  e = ok(await call(admin, 'PUT', `/api/assistencia/chamados/${semVinculo.id}`, { customer_id: c.sem.id, location: 'Av. Ficticia, 200' }), 'mesmo cliente + outro campo');
  assert.equal(e.customer.id, c.sem.id);
  e = ok(await call(admin, 'PUT', `/api/assistencia/chamados/${semVinculo.id}`, { customer_id: '' }), 'desligar');
  assert.equal(e.customer_id, null); assert.equal(e.customer, null);
  assert.match(linhaDoTempo(semVinculo.id), /Vínculo com o cadastro do cliente retirado/);
  const aud = db.prepare("SELECT detail FROM audit_log WHERE action = 'assistencia.alterado' AND entity_id = ? ORDER BY id DESC").pluck().get(String(semVinculo.id));
  assert.deepEqual(JSON.parse(aud), { campos: ['customer_id'], cliente: null, cliente_antes: c.sem.id });
  // cliente que não existe, de outra empresa, e o Lion
  assert.equal((await call(admin, 'POST', '/api/assistencia/chamados', chamado({ plate: 'ASS4D44', customer_id: c.b.id }))).body.code, 'CLIENTE_INVALIDO');
  assert.equal((await call(admin, 'PUT', `/api/assistencia/chamados/${semVinculo.id}`, { customer_id: c.b.id })).body.code, 'CLIENTE_INVALIDO');
  assert.equal((await call(adminB, 'PUT', `/api/assistencia/chamados/${semVinculo.id}`, { customer_id: c.b.id })).status, 404, 'chamado de outra empresa');
  assert.throws(() => A.createCall(1, lion, chamado({ plate: 'ASS4D44', customer_id: c.sem.id })), (err) => err.status === 403);
  assert.throws(() => A.updateCall(1, lion, semVinculo.id, { customer_id: c.sem.id }), (err) => err.status === 403);
  assert.equal((await call(soVe, 'PUT', `/api/assistencia/chamados/${semVinculo.id}`, { customer_id: c.sem.id })).status, 403, 'quem só vê não liga cliente');
  x.semVinculo = semVinculo.id; x.auto = auto.id;
});

test('203 (P-200g) carteira LIGADA: vínculo novo com cliente de outra carteira é recusado dizendo de quem é; sem vínculo o socorro continua', async () => {
  ok(await call(admin, 'PUT', `/api/crm-196/carteira/restritos/${bia.user.id}`, { restrito: true }), 'marcar a Bia');
  // desligada (padrão): a Bia liga o cliente do Caio normalmente
  const antes = ok(await call(bia, 'POST', '/api/assistencia/chamados', chamado({ plate: 'ASS4D44', customer_id: c.caio.id })), 'regra desligada');
  assert.equal(antes.customer_id, c.caio.id);
  ok(await call(admin, 'PUT', '/api/crm-196/carteira/restricao', { ligada: true }), 'ligar a regra');
  assert.equal(L.carteiraDe(1, bia), bia.user.id);
  // abrir já ligado a cliente de outra carteira: recusa nomeada
  recusada(await call(bia, 'POST', '/api/assistencia/chamados', chamado({ plate: 'ASS4D44', customer_id: c.caio.id })), 'chamado novo ligado ao cliente do Caio');
  // ligar depois um chamado existente: recusa nomeada, nada gravado
  recusada(await call(bia, 'PUT', `/api/assistencia/chamados/${x.semVinculo}`, { customer_id: c.caio.id }), 'ligar depois ao cliente do Caio');
  assert.equal(db.prepare('SELECT customer_id FROM ass_calls WHERE id = ?').pluck().get(x.semVinculo), null);
  // cliente da própria carteira e cliente sem responsável: passam
  assert.equal(ok(await call(bia, 'PUT', `/api/assistencia/chamados/${x.semVinculo}`, { customer_id: c.bia.id }), 'cliente da própria carteira').customer.id, c.bia.id);
  assert.equal(ok(await call(bia, 'PUT', `/api/assistencia/chamados/${x.semVinculo}`, { customer_id: c.sem.id }), 'cliente sem responsável').customer.id, c.sem.id);
  // SOCORRO: o carro C está com o cliente do Caio. A Bia abre o chamado do mesmo jeito — só que sem o vínculo, e o histórico diz por quê
  const socorro = ok(await call(bia, 'POST', '/api/assistencia/chamados', chamado({ plate: 'ASS3C33' })), 'socorro do carro que está com cliente de outra carteira');
  assert.equal(socorro.plate, 'ASS3C33'); assert.equal(socorro.customer_id, null); assert.equal(socorro.customer, null);
  assert.match(linhaDoTempo(socorro.id), /sem vínculo com o cadastro do cliente: o cliente deste carro é de outra carteira/);
  // a sugestão não revela o cadastro de outra carteira (nem pelo carro, nem pelo telefone)
  assert.equal(ok(await call(bia, 'GET', '/api/assistencia/sugestao?plate=ASS3C33'), 'sugestão restrita').customer, null);
  assert.equal(ok(await call(bia, 'GET', '/api/assistencia/sugestao?phone=65999990002'), 'sugestão restrita por telefone').customer, null);
  assert.equal(ok(await call(bia, 'GET', '/api/assistencia/sugestao?plate=ASS1A11'), 'sugestão da própria carteira').customer.id, c.bia.id);
  // chamado que JÁ estava ligado ao cliente do Caio: a Bia continua atendendo, sem ver o nome do cadastro
  const d = ok(await call(bia, 'GET', `/api/assistencia/chamados/${antes.id}`), 'chamado em andamento');
  assert.equal(d.customer, null); assert.equal(d.customer_outra_carteira, true);
  ok(await call(bia, 'PUT', `/api/assistencia/chamados/${antes.id}`, { location: 'Av. Ficticia, 300', customer_id: c.caio.id }), 'salvar de novo o que já estava ligado');
  // gerência (administrador) e quem não é marcado: como antes
  assert.equal(ok(await call(admin, 'PUT', `/api/assistencia/chamados/${socorro.id}`, { customer_id: c.caio.id }), 'administrador liga depois').customer.id, c.caio.id);
  assert.equal(ok(await call(caio, 'POST', '/api/assistencia/chamados', chamado({ plate: 'ASS4D44', customer_id: c.bia.id })), 'não marcado').customer_id, c.bia.id);
});

test('203 (P-199f) carro reservado para cliente: ver, marcar e retirar — permissão, unidade, outra empresa, carteira e Lion', async () => {
  // (a regra de carteira continua ligada do teste anterior)
  let r = ok(await call(admin, 'GET', `/api/frota-203/veiculos/${v.d}/cliente-reservado`), 'ver');
  assert.equal(r.reserved, false); assert.equal(r.customer, null); assert.equal(r.pode_editar, true);
  r = ok(await call(admin, 'PUT', `/api/frota-203/veiculos/${v.d}/cliente-reservado`, { customer_id: c.sem.id }), 'marcar');
  assert.deepEqual(r.customer, { id: c.sem.id, name: 'Zenaide Livre Ficticia', doc: '***.533.***-05' });
  assert.equal(db.prepare('SELECT reserved_customer_id FROM fleet_vehicles WHERE id = ?').pluck().get(v.d), c.sem.id);
  const aud = JSON.parse(db.prepare("SELECT detail FROM audit_log WHERE action = 'frota.carro_reservado_cliente' ORDER BY id DESC").pluck().get());
  assert.deepEqual(aud, { placa: 'ASS4D44', cliente: 'Zenaide Livre Ficticia', cliente_antes: null });
  assert.equal(db.prepare("SELECT status FROM fleet_vehicles WHERE id = ?").pluck().get(v.d), 'disponivel', 'é só marcação: a situação do carro não muda');
  // mesma coisa de novo: nada a gravar
  const n = db.prepare("SELECT COUNT(*) FROM audit_log WHERE action LIKE 'frota.carro_reserv%'").pluck().get();
  ok(await call(admin, 'PUT', `/api/frota-203/veiculos/${v.d}/cliente-reservado`, { customer_id: c.sem.id }), 'sem mudança');
  assert.equal(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action LIKE 'frota.carro_reserv%'").pluck().get(), n);
  // quem só vê a frota: vê, não grava; sem login: 401
  r = ok(await call(soVe, 'GET', `/api/frota-203/veiculos/${v.d}/cliente-reservado`), 'só vê');
  assert.equal(r.pode_editar, false); assert.equal(r.customer.name, 'Zenaide Livre Ficticia');
  assert.equal((await call(soVe, 'PUT', `/api/frota-203/veiculos/${v.d}/cliente-reservado`, { customer_id: c.bia.id })).status, 403);
  assert.equal((await fetch(`${base}/api/frota-203/veiculos/${v.d}/cliente-reservado`)).status, 401);
  // unidade: restrita à unidade A não alcança o carro da B; outra empresa = 404; cliente de outra empresa = inválido
  ok(await call(daUnidade, 'GET', `/api/frota-203/veiculos/${v.d}/cliente-reservado`), 'carro da própria unidade');
  assert.equal((await call(daUnidade, 'GET', `/api/frota-203/veiculos/${v.b}/cliente-reservado`)).status, 404);
  assert.equal((await call(daUnidade, 'PUT', `/api/frota-203/veiculos/${v.b}/cliente-reservado`, { customer_id: c.sem.id })).status, 404);
  assert.equal((await call(adminB, 'GET', `/api/frota-203/veiculos/${v.d}/cliente-reservado`)).status, 404);
  assert.equal((await call(admin, 'PUT', `/api/frota-203/veiculos/${v.d}/cliente-reservado`, { customer_id: c.b.id })).status, 400);
  assert.equal((await call(admin, 'PUT', `/api/frota-203/veiculos/${v.d}/cliente-reservado`, { customer_id: 'abc' })).status, 400);
  // carteira: a Bia (restrita) não reserva para o cliente do Caio — recusa dizendo de quem é; para a própria carteira, sim
  recusada(await call(bia, 'PUT', `/api/frota-203/veiculos/${v.b}/cliente-reservado`, { customer_id: c.caio.id }), 'reservar para cliente de outra carteira');
  assert.equal(db.prepare('SELECT reserved_customer_id FROM fleet_vehicles WHERE id = ?').pluck().get(v.b), null);
  assert.equal(ok(await call(bia, 'PUT', `/api/frota-203/veiculos/${v.b}/cliente-reservado`, { customer_id: c.bia.id }), 'própria carteira').customer.id, c.bia.id);
  // carro reservado (pela gerência) para o cliente do Caio: a Bia vê que está reservado, sem o nome, e não desfaz
  ok(await call(admin, 'PUT', `/api/frota-203/veiculos/${v.b}/cliente-reservado`, { customer_id: c.caio.id }), 'gerência troca');
  r = ok(await call(bia, 'GET', `/api/frota-203/veiculos/${v.b}/cliente-reservado`), 'restrita vê');
  assert.deepEqual([r.reserved, r.customer, r.outra_carteira, r.pode_editar], [true, null, true, false]);
  for (const corpo of [{ customer_id: '' }, { customer_id: c.bia.id }]) {
    const t = await call(bia, 'PUT', `/api/frota-203/veiculos/${v.b}/cliente-reservado`, corpo);
    assert.equal(t.status, 403); assert.equal(t.body.code, 'CARTEIRA_DE_OUTRO');
  }
  assert.equal(db.prepare('SELECT reserved_customer_id FROM fleet_vehicles WHERE id = ?').pluck().get(v.b), c.caio.id);
  // retirar (gerência) e o Lion
  r = ok(await call(admin, 'PUT', `/api/frota-203/veiculos/${v.b}/cliente-reservado`, { customer_id: '' }), 'retirar');
  assert.equal(r.reserved, false);
  assert.equal(JSON.parse(db.prepare("SELECT detail FROM audit_log WHERE action = 'frota.carro_reserva_cliente_retirada' ORDER BY id DESC").pluck().get()).cliente_antes, 'Zacarias Alheio Ficticio');
  assert.throws(() => R.setReservedCustomer(1, lion, v.d, { customer_id: c.sem.id }), (err) => err.status === 403 && /Lion/.test(err.message));
  assert.throws(() => R.reservedCustomer(1, lion, v.d), (err) => err.status === 403);
  // a busca de cliente usada pela tela (CRM) não mostra cliente de outra carteira para quem é restrito
  assert.ok(fs.readFileSync('public/frente-203.js', 'utf8').includes('/api/crm/customers?q='), 'a tela usa a busca do CRM, que respeita a carteira');
});
