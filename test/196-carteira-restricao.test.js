// Frente 196 — restrição por carteira de vendedor (P-182a; docs/CARTEIRA-RESTRICAO.md). Dados FICTÍCIOS, sem rede.
// Servidor de verdade (express + os roteadores do CRM, do RAC e da 196), pedidos por HTTP.
//  1. DESLIGADA (padrão): nada muda — a pessoa marcada altera cliente de qualquer carteira nos três pontos.
//  2. Quem liga/desliga e quem marca; auditoria; Lion fora.
//  3. LIGADA: a pessoa restrita só altera a própria carteira (ficha, Tarifa Acordo, taxa administrativa); cliente sem
//     responsável segue a regra de hoje; leitura não muda; recusa 403 com o nome do dono da carteira, auditada.
//  4. Não restrito, gerência (crm.carteira) e administrador seguem como antes.
//  5. Outra empresa: regra e marcas isoladas.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-196-carteira-'));

let db, crm, rac, K, server, base, catId;
const PERMS_VENDEDOR = '["precos.acordos"]'; // + padrão do atendente (crm.ver, crm.editar)
const U = (id, name, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name, role, company_id, permissions } });
const admin = U(1, 'Ana Administradora', 'admin');
const gerente = U(2, 'Gil Gerente', 'agent', 1, '["crm.carteira","precos.acordos"]');
const bia = U(3, 'Bia Vendedora', 'agent', 1, PERMS_VENDEDOR); // será marcada como restrita
const caio = U(4, 'Caio Vendedor', 'agent', 1, PERMS_VENDEDOR); // não marcado
const adminB = U(5, 'Dora Admin B', 'admin', 2);
const vendB = U(6, 'Edu Vendedor B', 'agent', 2, PERMS_VENDEDOR);
const lion = { type: 'lion' };
const users = Object.fromEntries([admin, gerente, bia, caio, adminB, vendB].map((a) => [a.user.id, a.user]));
const c = {}; // clientes fictícios
const auditoria = (action, company = 1) => db.prepare('SELECT COUNT(*) FROM audit_log WHERE action = ? AND company_id = ?').pluck().get(action, company);

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  crm = await import('../src/crm/customers.js');
  rac = await import('../src/rent/rac-locavia.js');
  K = await import('../src/crm/carteira-196.js');
  const R = await import('../src/crm/routes.js');
  const P = await import('../src/crm/pessoas-locavia.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra Locadora Ficticia', 'outra-196', 0)").run();
  for (const a of Object.values(users)) db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(a.id, a.name, `u196-${a.id}`, a.role, a.company_id, a.permissions);
  catId = Number(db.prepare("INSERT INTO vehicle_categories (company_id, code, name, daily_cents) VALUES (1, 'T196', 'Econômico 196', 20000)").run().lastInsertRowid);
  c.bia = crm.createCustomer(1, admin, { name: 'Cliente da Bia Ficticio', doc: '52998224725', owner_id: bia.user.id });
  c.caio = crm.createCustomer(1, admin, { name: 'Cliente do Caio Ficticio', doc: '11144477735', owner_id: caio.user.id });
  c.caio2 = crm.createCustomer(1, admin, { name: 'Outro Cliente do Caio', owner_id: caio.user.id });
  c.sem = crm.createCustomer(1, admin, { name: 'Cliente Sem Responsavel' });
  c.b = crm.createCustomer(2, adminB, { name: 'Cliente da Empresa B', owner_id: adminB.user.id });
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/crm', R.crmRouter({ auth }));
  app.use('/api/crm', P.pessoasRouter({ auth }));
  app.use('/api/rent', rac.racRouter({ auth }));
  app.use('/api/crm-196', K.crm196Router({ auth }));
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

const call = async (actor, method, url, body) => {
  const res = await fetch(base + url, { method, headers: { 'x-user': String(actor.user.id), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => null) };
};
let seq = 0;
const acordo = (actor, cliente, extra = {}) => call(actor, 'POST', '/api/rent/rac/acordos', { customer_id: cliente.id, category_id: catId, identifier: `ACORDO-196-${++seq}`, mode: 'percentual', discount_pct: 5, start_date: '2027-01-01', ...extra });
/** Os três pontos de alteração sobre um cliente; devolve os status na ordem: ficha, endereço, condutor, categorias, acordo, taxa. */
async function tresPontos(actor, cliente) {
  const ficha = await call(actor, 'PUT', `/api/crm/customers/${cliente.id}`, { notes: `observação ${++seq}` });
  const endereco = await call(actor, 'POST', '/api/crm/pessoas/enderecos', { customer_id: cliente.id, street: 'Rua Ficticia', city: 'Cuiabá', state: 'MT' });
  const condutor = await call(actor, 'POST', `/api/crm/customers/${cliente.id}/drivers`, { name: `Condutor Ficticio ${++seq}` });
  const categorias = await call(actor, 'PUT', `/api/crm/pessoas/clientes/${cliente.id}/categorias`, { ids: [] });
  const ac = await acordo(actor, cliente);
  const taxa = await call(actor, 'PUT', `/api/rent/rac/clientes/${cliente.id}/taxa-administrativa`, { pct: '15' });
  return { status: [ficha, endereco, condutor, categorias, ac, taxa].map((r) => r.status), respostas: { ficha, endereco, condutor, categorias, ac, taxa } };
}
const SEIS_OK = [200, 200, 200, 200, 200, 200];
const SEIS_403 = [403, 403, 403, 403, 403, 403];

// ============================================================================ 1
test('196/1: desligada por padrão — mesmo a pessoa marcada altera cliente de outra carteira (nada muda)', async () => {
  assert.equal(K.restricaoLigada(1), false, 'a opção nasce desligada');
  const s = await call(admin, 'GET', '/api/crm-196/carteira/restricao');
  assert.equal(s.status, 200); assert.equal(s.body.ligada, false); assert.equal(s.body.pode_configurar, true);
  assert.deepEqual((await tresPontos(bia, c.caio)).status, SEIS_OK, 'sem marca e com a regra desligada');
  // marcar com a regra desligada não tem efeito
  const m = await call(gerente, 'PUT', `/api/crm-196/carteira/restritos/${bia.user.id}`, { restrito: true });
  assert.equal(m.status, 200);
  assert.equal(m.body.usuarios.find((u) => u.id === bia.user.id).marcado, true);
  assert.equal(K.restrito(1, bia), false, 'marcada, mas a regra da empresa está desligada');
  assert.deepEqual((await tresPontos(bia, c.caio)).status, SEIS_OK, 'marcada + desligada = como hoje');
  const selo = await call(bia, 'GET', `/api/crm-196/carteira/clientes/${c.caio.id}/acesso`);
  assert.equal(selo.body.pode_alterar, true);
  assert.equal(auditoria('crm.carteira_recusa'), 0);
});

// ============================================================================ 2
test('196/2: só o administrador liga; marcar é do administrador ou de quem tem crm.carteira; tudo auditado; Lion fora', async () => {
  for (const quem of [gerente, bia, caio]) {
    const r = await call(quem, 'PUT', '/api/crm-196/carteira/restricao', { ligada: true });
    assert.equal(r.status, 403, `${quem.user.name} não liga`);
    assert.match(r.body.error, /administrador/);
  }
  assert.equal(K.restricaoLigada(1), false);
  assert.equal((await call(bia, 'PUT', `/api/crm-196/carteira/restritos/${caio.user.id}`, { restrito: true })).status, 403, 'vendedor não marca ninguém');
  assert.equal((await call(bia, 'PUT', `/api/crm-196/carteira/restritos/${bia.user.id}`, { restrito: false })).status, 403, 'nem se desmarca');
  assert.equal((await call(admin, 'PUT', `/api/crm-196/carteira/restritos/${vendB.user.id}`, { restrito: true })).status, 404, 'usuário de outra empresa');
  assert.equal((await call(admin, 'PUT', '/api/crm-196/carteira/restricao', {})).status, 400);
  assert.throws(() => K.configurar(1, lion, { ligada: true }), (e) => e.status === 403);
  assert.throws(() => K.marcar(1, lion, bia.user.id, { restrito: true }), (e) => e.status === 403);
  assert.throws(() => K.situacao(1, lion), (e) => e.status === 403);
  // quem não pode marcar não recebe a lista de usuários
  const visao = await call(bia, 'GET', '/api/crm-196/carteira/restricao');
  assert.equal(visao.status, 200); assert.deepEqual(visao.body.usuarios, []); assert.equal(visao.body.eu.marcado, true);
  // 197: a regra passou a ter dois alcances; este arquivo confere o "vê, mas não altera" (esconder: false). O padrão
  // ("não vê nem altera") é conferido em test/197-carteira-leitura.test.js.
  const on = await call(admin, 'PUT', '/api/crm-196/carteira/restricao', { ligada: true, esconder: false });
  assert.equal(on.status, 200); assert.equal(on.body.ligada, true);
  assert.equal(auditoria('crm.carteira_restricao_ligada'), 1);
  assert.equal(auditoria('crm.carteira_restrito_marcado'), 1);
  await call(admin, 'PUT', '/api/crm-196/carteira/restricao', { ligada: true });
  assert.equal(auditoria('crm.carteira_restricao_ligada'), 1, 'ligar o que já está ligado não repete a auditoria');
  const u = on.body.usuarios;
  assert.equal(u.find((x) => x.id === admin.user.id).isento, true);
  assert.equal(u.find((x) => x.id === gerente.user.id).isento, true);
  assert.equal(u.find((x) => x.id === bia.user.id).isento, false);
  assert.ok(!u.some((x) => x.id === vendB.user.id), 'a lista só traz gente desta empresa');
});

// ============================================================================ 3
test('196/3: ligada — a pessoa restrita só altera a própria carteira nos três pontos; sem responsável segue igual; leitura não muda', async () => {
  assert.equal(K.restrito(1, bia), true);
  const antes = crm.getCustomer(1, c.caio.id);
  const fora = await tresPontos(bia, c.caio);
  assert.deepEqual(fora.status, SEIS_403, 'cliente da carteira do Caio');
  for (const r of Object.values(fora.respostas)) {
    assert.equal(r.body.code, 'CARTEIRA_DE_OUTRO');
    assert.match(r.body.error, /carteira de Caio Vendedor/, 'a recusa diz de quem é a carteira');
    assert.match(r.body.error, /restrito\(a\) à própria carteira/);
  }
  const depois = crm.getCustomer(1, c.caio.id);
  assert.equal(depois.notes, antes.notes); assert.equal(depois.admin_fee_pct, antes.admin_fee_pct); assert.equal(depois.updated_at, antes.updated_at);
  assert.equal(auditoria('crm.carteira_recusa'), 6, 'cada recusa fica na auditoria');
  const det = JSON.parse(db.prepare("SELECT detail FROM audit_log WHERE action = 'crm.carteira_recusa' ORDER BY id DESC").pluck().get());
  assert.equal(det.carteira_de, caio.user.id);

  // a própria carteira e o cliente sem responsável: como sempre
  assert.deepEqual((await tresPontos(bia, c.bia)).status, SEIS_OK, 'a própria carteira');
  assert.deepEqual((await tresPontos(bia, c.sem)).status, SEIS_OK, 'cliente sem responsável segue a regra de hoje');

  // acordo que já existe de cliente de outra carteira: não altera nem desativa
  const ac = await acordo(admin, c.caio);
  assert.equal(ac.status, 200);
  assert.equal((await call(bia, 'PUT', `/api/rent/rac/acordos/${ac.body.id}`, { description: 'tentativa' })).status, 403);
  assert.equal((await call(bia, 'POST', `/api/rent/rac/acordos/${ac.body.id}/desativar`, { reason: 'tentativa de desativar' })).status, 403);
  assert.equal(db.prepare('SELECT active FROM rac_tariff_agreements WHERE id = ?').pluck().get(ac.body.id), 1);

  // endereço e contato já existentes; condutor existente; gerar condutor; unir cadastros (nos dois sentidos)
  const end = await call(admin, 'POST', '/api/crm/pessoas/enderecos', { customer_id: c.caio.id, street: 'Av. Ficticia', city: 'Cuiabá', state: 'MT' });
  assert.equal((await call(bia, 'PUT', `/api/crm/pessoas/enderecos/${end.body.id}`, { number: '10' })).status, 403);
  const cont = await call(admin, 'POST', '/api/crm/pessoas/contatos', { customer_id: c.caio.id, name: 'Contato Ficticio' });
  assert.equal(cont.status, 200);
  assert.equal((await call(bia, 'PUT', `/api/crm/pessoas/contatos/${cont.body.id}`, { role: 'compras' })).status, 403);
  assert.equal((await call(bia, 'POST', '/api/crm/pessoas/contatos', { customer_id: c.caio.id, name: 'Outro Contato' })).status, 403);
  const drv = await call(admin, 'POST', `/api/crm/customers/${c.caio.id}/drivers`, { name: 'Condutor do Caio' });
  assert.equal((await call(bia, 'PUT', `/api/crm/customers/${c.caio.id}/drivers/${drv.body.id}`, { name: 'Trocado' })).status, 403);
  assert.equal((await call(bia, 'POST', '/api/crm/pessoas/enderecos', { driver_id: drv.body.id, street: 'Rua do Condutor', city: 'Cuiabá' })).status, 403, 'endereço do condutor de cliente de outra carteira');
  assert.equal((await call(bia, 'POST', `/api/crm/pessoas/clientes/${c.caio.id}/gerar-condutor`)).status, 403);
  assert.equal((await call(bia, 'POST', `/api/crm/customers/${c.bia.id}/merge`, { from_id: c.caio2.id })).status, 403, 'unir trazendo cliente de outra carteira');
  assert.equal((await call(bia, 'POST', `/api/crm/customers/${c.caio2.id}/merge`, { from_id: c.bia.id })).status, 403);
  assert.ok(crm.getCustomer(1, c.caio2.id), 'o cadastro não foi unido');
  // não "pega" cliente de outra carteira trocando o responsável pela ficha
  assert.equal((await call(bia, 'PUT', `/api/crm/customers/${c.caio.id}`, { owner_id: bia.user.id })).status, 403);
  assert.equal(crm.getCustomer(1, c.caio.id).owner_id, caio.user.id);

  // LEITURA não muda
  assert.equal((await call(bia, 'GET', `/api/crm/customers/${c.caio.id}`)).status, 200);
  const lista = await call(bia, 'GET', '/api/crm/customers');
  assert.ok(lista.body.list.some((x) => x.id === c.caio.id), 'a lista de clientes continua mostrando todos');
  assert.equal((await call(bia, 'GET', `/api/rent/rac/acordos?customer_id=${c.caio.id}&all=1`)).status, 200);
  assert.equal((await call(bia, 'GET', `/api/rent/rac/clientes/${c.caio.id}/taxa-administrativa`)).status, 200);
  // selo da ficha
  const selo = await call(bia, 'GET', `/api/crm-196/carteira/clientes/${c.caio.id}/acesso`);
  assert.equal(selo.body.pode_alterar, false); assert.equal(selo.body.carteira_de, 'Caio Vendedor'); assert.match(selo.body.aviso, /pode ver, mas não alterar/);
  assert.equal((await call(bia, 'GET', `/api/crm-196/carteira/clientes/${c.bia.id}/acesso`)).body.pode_alterar, true);
  assert.equal((await call(bia, 'GET', `/api/crm-196/carteira/clientes/${c.sem.id}/acesso`)).body.pode_alterar, true);
  assert.equal((await call(bia, 'GET', `/api/crm-196/carteira/clientes/${c.b.id}/acesso`)).status, 404, 'cliente de outra empresa');
  // criar cliente continua como hoje
  assert.equal((await call(bia, 'POST', '/api/crm/customers', { name: 'Cliente Novo da Bia' })).status, 200);
  // a carteira transferida para a Bia passa a ser dela
  db.prepare('UPDATE customers SET owner_id = ? WHERE id = ?').run(bia.user.id, c.caio2.id);
  assert.equal((await call(bia, 'PUT', `/api/crm/customers/${c.caio2.id}`, { notes: 'agora é minha' })).status, 200);
});

// ============================================================================ 4
test('196/4: ligada — não restrito, gerência (crm.carteira) e administrador seguem como antes; desmarcar e desligar devolvem tudo', async () => {
  assert.deepEqual((await tresPontos(caio, c.bia)).status, SEIS_OK, 'vendedor não marcado altera cliente de outra carteira');
  assert.deepEqual((await tresPontos(gerente, c.bia)).status, SEIS_OK, 'gerência');
  assert.deepEqual((await tresPontos(admin, c.caio)).status, SEIS_OK, 'administrador');
  // marcar quem é isento não restringe (a permissão crm.carteira e o administrador ficam fora da regra)
  assert.equal((await call(admin, 'PUT', `/api/crm-196/carteira/restritos/${gerente.user.id}`, { restrito: true })).status, 200);
  assert.equal(K.restrito(1, gerente), false);
  assert.deepEqual((await tresPontos(gerente, c.caio)).status, SEIS_OK);
  // as travas que já existiam continuam: sem precos.acordos não grava acordo, com ou sem carteira
  const semAcordos = U(3, 'Bia Vendedora', 'agent', 1, '[]');
  assert.throws(() => rac.saveAgreement(1, semAcordos, null, { customer_id: c.bia.id, category_id: catId, identifier: 'X', mode: 'percentual', discount_pct: 5, start_date: '2027-01-01' }), (e) => e.status === 403 && e.code === 'SEM_PERMISSAO');
  assert.throws(() => rac.setCustomerAdminFee(1, lion, c.bia.id, '10'), (e) => e.status === 403, 'o Lion não muda a taxa do cliente');
  assert.throws(() => rac.saveAgreement(1, lion, null, {}), (e) => e.status === 403, 'o Lion não grava acordo');
  // desmarcar a Bia devolve o acesso
  const des = await call(gerente, 'PUT', `/api/crm-196/carteira/restritos/${bia.user.id}`, { restrito: false });
  assert.equal(des.status, 200);
  assert.equal(auditoria('crm.carteira_restrito_desmarcado'), 1);
  assert.deepEqual((await tresPontos(bia, c.caio)).status, SEIS_OK);
  // marca de novo e desliga a regra: também devolve
  await call(admin, 'PUT', `/api/crm-196/carteira/restritos/${bia.user.id}`, { restrito: true });
  assert.equal((await call(bia, 'PUT', `/api/crm/customers/${c.caio.id}`, { notes: 'x' })).status, 403);
  const off = await call(admin, 'PUT', '/api/crm-196/carteira/restricao', { ligada: false });
  assert.equal(off.body.ligada, false);
  assert.equal(auditoria('crm.carteira_restricao_desligada'), 1);
  assert.deepEqual((await tresPontos(bia, c.caio)).status, SEIS_OK, 'regra desligada: como antes');
});

// ============================================================================ 5
test('196/5: outra empresa isolada — a regra e as marcas de uma não valem na outra', async () => {
  await call(admin, 'PUT', '/api/crm-196/carteira/restricao', { ligada: true });
  assert.equal(K.restricaoLigada(1), true);
  assert.equal(K.restricaoLigada(2), false, 'ligar na empresa 1 não liga na 2');
  const sB = await call(adminB, 'GET', '/api/crm-196/carteira/restricao');
  assert.equal(sB.body.ligada, false);
  assert.ok(sB.body.usuarios.every((u) => [adminB.user.id, vendB.user.id].includes(u.id)), 'a empresa B só vê a própria gente');
  assert.ok(sB.body.usuarios.every((u) => !u.marcado), 'as marcas da empresa 1 não aparecem na B');
  assert.equal((await call(adminB, 'PUT', `/api/crm-196/carteira/restritos/${bia.user.id}`, { restrito: false })).status, 404);
  assert.equal(K.marcado(1, bia.user.id), true);
  // empresa B: marcada mas desligada → altera; ligada → recusa
  await call(adminB, 'PUT', `/api/crm-196/carteira/restritos/${vendB.user.id}`, { restrito: true });
  assert.equal((await call(vendB, 'PUT', `/api/crm/customers/${c.b.id}`, { notes: 'empresa B desligada' })).status, 200);
  await call(adminB, 'PUT', '/api/crm-196/carteira/restricao', { ligada: true, esconder: false });
  const r = await call(vendB, 'PUT', `/api/crm/customers/${c.b.id}`, { notes: 'empresa B ligada' });
  assert.equal(r.status, 403); assert.match(r.body.error, /Dora Admin B/);
  assert.equal(auditoria('crm.carteira_recusa', 2), 1);
  // cliente de uma empresa nunca é alcançado pela outra (404, como sempre)
  assert.equal((await call(vendB, 'PUT', `/api/crm/customers/${c.bia.id}`, { notes: 'x' })).status, 404);
  assert.equal((await call(bia, 'PUT', `/api/rent/rac/clientes/${c.b.id}/taxa-administrativa`, { pct: '5' })).status, 404);
  await call(adminB, 'PUT', '/api/crm-196/carteira/restricao', { ligada: false });
  assert.equal(K.restricaoLigada(1), true, 'desligar na B não desliga na 1');
});
