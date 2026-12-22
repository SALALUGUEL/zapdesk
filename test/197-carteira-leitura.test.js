// Frente 197 — restrição por carteira, parte de LEITURA (P-196a, P-180f; docs/CARTEIRA-RESTRICAO.md). Dados FICTÍCIOS, sem rede.
// Servidor de verdade (express + os roteadores de cada módulo da varredura), pedidos por HTTP.
//  1. DESLIGADA (padrão): nada muda — a pessoa marcada lista, busca, abre e exporta cliente de qualquer carteira.
//  2. LIGADA (padrão "não vê nem altera"): a restrita não lista / busca / abre / exporta cliente de outra carteira em
//     cada rota da varredura; os próprios e os sem responsável continuam visíveis.
//  3. Fronteira do balcão: reserva que já existe continua visível; pedido novo e ficha são recusados dizendo de quem é.
//  4. Administrador, gerência (crm.carteira) e não marcado: iguais. Alcance "vê, mas não altera": volta a ver.
//  5. Outra empresa isolada.  6. Junto com o escopo de unidade: os dois valem, nenhum amplia o outro.  7. Lion fora.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-197-carteira-'));

let db, crm, K, L, server, base, catId, unA, unB;
const PERMS = JSON.stringify(['precos.acordos', 'relatorios.ver', 'juridico.gerenciar', 'marketing.ver', 'marketing.gerenciar', 'licitacoes.ver', 'licitacoes.editar',
  'reservas.aprovar', 'contratos.emitir', 'financeiro.ver', 'faturamento.ver', 'ged.ver', 'email.usar', 'solicitacoes.ver']); // + padrão do atendente (crm.ver, crm.editar, docs.ver, reservas.*)
const U = (id, name, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name, role, company_id, permissions } });
const admin = U(1, 'Ana Administradora', 'admin');
const gerente = U(2, 'Gil Gerente', 'agent', 1, JSON.stringify([...JSON.parse(PERMS), 'crm.carteira']));
const bia = U(3, 'Bia Vendedora', 'agent', 1, PERMS); // marcada como restrita
const caio = U(4, 'Caio Vendedor', 'agent', 1, PERMS); // não marcado
const adminB = U(5, 'Dora Admin B', 'admin', 2);
const vendB = U(6, 'Edu Vendedor B', 'agent', 2, PERMS);
const uli = U(7, 'Uli Unidade A', 'agent', 1, PERMS); // restrita à própria carteira E às suas unidades (só a unidade A)
const mig = U(8, 'Mila Migracao', 'agent', 1, JSON.stringify([...JSON.parse(PERMS), 'migracao.ver']));
const lion = { type: 'lion' };
const users = Object.fromEntries([admin, gerente, bia, caio, adminB, vendB, uli, mig].map((a) => [a.user.id, a.user]));
const c = {}; const r = {}; // clientes e reservas fictícios
const auditoria = (action, company = 1) => db.prepare('SELECT COUNT(*) FROM audit_log WHERE action = ? AND company_id = ?').pluck().get(action, company);
const DOC = { bia: '52998224725', caio: '11144477735', sem: '39053344705', pj: '11222333000181', pjBia: '11444777000161' };

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  crm = await import('../src/crm/customers.js');
  const docs = await import('../src/crm/documents.js');
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  K = await import('../src/crm/carteira-196.js');
  L = await import('../src/crm/carteira-197.js');
  const t = Math.floor(Date.now() / 1000);
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra Locadora Ficticia', 'outra-197', 0)").run();
  for (const a of Object.values(users)) db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(a.id, a.name, `u197-${a.id}`, a.role, a.company_id, a.permissions);
  catId = Number(db.prepare("INSERT INTO vehicle_categories (company_id, code, name, daily_cents) VALUES (1, 'T197', 'Econômico 197', 20000)").run().lastInsertRowid);
  c.bia = crm.createCustomer(1, admin, { name: 'Zuleica Propria Ficticia', doc: DOC.bia, phone: '65999990001', email: 'zuleica@exemplo.test', city: 'Cuiabá', owner_id: bia.user.id });
  c.caio = crm.createCustomer(1, admin, { name: 'Zacarias Alheio Ficticio', doc: DOC.caio, phone: '65999990002', email: 'zacarias@exemplo.test', city: 'Cuiabá', owner_id: caio.user.id });
  c.sem = crm.createCustomer(1, admin, { name: 'Zenaide Livre Ficticia', doc: DOC.sem, phone: '65999990003', city: 'Cuiabá' });
  c.pj = crm.createCustomer(1, admin, { type: 'pj', name: 'Zeta Alheia Locacoes Ficticia Ltda', doc: DOC.pj, owner_id: caio.user.id });
  c.pjBia = crm.createCustomer(1, admin, { type: 'pj', name: 'Zeta Propria Transportes Ficticia Ltda', doc: DOC.pjBia, owner_id: bia.user.id });
  c.uli = crm.createCustomer(1, admin, { name: 'Zilda da Uli Ficticia', owner_id: uli.user.id });
  c.b = crm.createCustomer(2, adminB, { name: 'Zoraide Empresa B Ficticia', owner_id: adminB.user.id });
  c.bVend = crm.createCustomer(2, adminB, { name: 'Zito Empresa B Ficticio', owner_id: vendB.user.id });
  const ent = db.prepare('SELECT id FROM legal_entities WHERE company_id = 1 ORDER BY is_default DESC LIMIT 1').pluck().get()
    || Number(db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'Locadora Ficticia Ltda', 'Ficticia', '11222333000181', 1, 1, ?, ?)").run(t, t).lastInsertRowid);
  for (const x of [c.bia, c.caio]) {
    x.driver = {}; x.driver.id = crm.saveDriver(1, x.id, null, { name: `Condutor de ${x.name}`, cpf: x === c.bia ? '86288366757' : '71428793860' });
    crm.addNote(1, admin, x.id, `nota sigilosa de ${x.name}`);
    crm.saveOpportunity(1, admin, null, { customer_id: x.id, title: `Oportunidade ${x.name}`, owner_id: x.owner_id });
    docs.saveDocument(1, admin, x.id, { type: 'cnh', buffer: Buffer.concat([PNG, Buffer.from(String(x.id))]), originalName: `cnh-${x.id}.png` });
    db.prepare("INSERT INTO crm_addresses (company_id, customer_id, kind, street, city, state, is_main, active, created_at, updated_at) VALUES (1, ?, 'residencial', 'Rua Ficticia', 'Cuiabá', 'MT', 1, 1, ?, ?)").run(x.id, t, t);
    db.prepare("INSERT INTO rac_tariff_agreements (company_id, customer_id, category_id, identifier, mode, discount_pct, start_date, active, created_at, updated_at) VALUES (1, ?, ?, ?, 'percentual', 5, '2027-01-01', 1, ?, ?)").run(x.id, catId, `ACORDO-197-${x.id}`, t, t);
    db.prepare('INSERT INTO crm_nps (company_id, customer_id, score, channel, answered_at) VALUES (1, ?, 9, ?, ?)').run(x.id, 'equipe', t);
    db.prepare(`INSERT INTO invoices (company_id, entity_id, number, customer_id, customer_name, customer_doc, issue_date, due_date, status, subtotal_cents, total_cents, data_json, html, sha256, created_at, updated_at)
      VALUES (1, ?, ?, ?, ?, ?, '2027-01-10', '2027-01-20', 'emitida', 10000, 10000, '{}', '<p></p>', 'x', ?, ?)`).run(ent, 9000 + x.id, x.id, x.name, x.doc, t, t);
  }
  c.caio.docId = db.prepare('SELECT id FROM customer_documents WHERE customer_id = ?').pluck().get(c.caio.id);
  c.bia.docId = db.prepare('SELECT id FROM customer_documents WHERE customer_id = ?').pluck().get(c.bia.id);
  c.caio.acordoId = db.prepare('SELECT id FROM rac_tariff_agreements WHERE customer_id = ?').pluck().get(c.caio.id);
  c.caio.enderecoId = db.prepare('SELECT id FROM crm_addresses WHERE customer_id = ?').pluck().get(c.caio.id);
  // dados de origem da migração (P-180f): um lote importado com a linha bruta de cada cliente
  const lote = Number(db.prepare("INSERT INTO migr_batches (company_id, entity, status, file_name, headers_json, created_by, created_at, updated_at) VALUES (1, 'clientes', 'importado', 'ficticio.csv', '[]', 1, ?, ?)").run(t, t).lastInsertRowid);
  for (const x of [c.bia, c.caio]) db.prepare("INSERT INTO migr_raw (company_id, batch_id, entity, source_key, line, target_table, target_id, data_json, unmapped_json, created_at) VALUES (1, ?, 'clientes', ?, 1, 'customers', ?, ?, '[]', ?)").run(lote, `L${x.id}`, x.id, JSON.stringify({ nome: x.name, rg: 'RG-FICTICIO' }), t);
  // unidades e reservas que JÁ existem (balcão)
  unA = Number(db.prepare("INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, 'Cuiabá Centro 197', 'C97', 1, ?, ?)").run(t, t).lastInsertRowid);
  unB = Number(db.prepare("INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, 'Várzea Grande 197', 'V97', 1, ?, ?)").run(t, t).lastInsertRowid);
  db.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (?, ?)').run(uli.user.id, unA);
  db.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (?, 1, 1, ?)').run(uli.user.id, t);
  const resv = (code, cliente, unit) => Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, customer_name, customer_doc, customer_id, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at, unit_id)
    VALUES (1, ?, 'solicitada', ?, ?, ?, '{}', '{}', 'h', 10000, 'user', ?, ?, ?)`).run(code, cliente.name, cliente.doc || null, cliente.id, t, t, unit).lastInsertRowid);
  r.caioA = resv('RES-197-0001', c.caio, unA); // cliente de outra carteira, unidade A
  r.uliB = resv('RES-197-0002', c.uli, unB); // cliente da Uli, unidade B (fora das unidades dela)
  r.uliA = resv('RES-197-0003', c.uli, unA);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  const M = async (p) => import(`../src/${p}`);
  app.use('/api/crm', (await M('crm/routes.js')).crmRouter({ auth, sendText: async () => ({}), recordOutgoing: () => {} }));
  app.use('/api/crm', (await M('crm/pessoas-locavia.js')).pessoasRouter({ auth }));
  app.use('/api/rent', (await M('rent/rac-locavia.js')).racRouter({ auth }));
  app.use('/api/rent', (await M('rent/routes.js')).rentRouter({ auth }));
  app.use('/api/crm-196', K.crm196Router({ auth }));
  app.use('/api/crm-174', (await M('crm/carteira-174.js')).crm174Router({ auth }));
  app.use('/api/busca', (await M('busca-global.js')).buscaRouter({ auth }));
  app.use('/api/locavia-186', (await M('locavia-186.js')).locavia186Router({ auth }));
  app.use('/api/locavia-187', (await M('locavia-187-index.js')).locavia187Router({ auth }));
  app.use('/api/migracao', (await M('migracao.js')).migracaoRouter({ auth }));
  app.use('/api/licitacoes', (await M('licitacoes/routes.js')).licitacoesRouter({ auth }));
  app.use('/api/lion', (await M('lion/routes.js')).lionRouter({ auth, sendText: async () => ({}), recordOutgoing: () => {} }));
  app.use('/api/juridico', (await M('juridico.js')).juridicoRouter({ auth }));
  app.use('/api/marketing', (await M('marketing.js')).marketingRouter({ auth }));
  app.use('/api/marketing', (await M('marketing-crescimento.js')).marketingCrescimentoRouter({ auth }));
  app.use('/api/ged', (await M('ged/routes.js')).gedRouter({ auth }));
  app.use('/api/email', (await M('email.js')).emailRouter({ auth, autoSync: false }));
  app.use('/api/portal', (await M('portal/routes.js')).portalRouter({ auth }));
  await new Promise((ok) => { server = app.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

const call = async (actor, method, url, body) => {
  const res = await fetch(base + url, { method, headers: { 'x-user': String(actor.user.id), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* CSV, HTML */ }
  return { status: res.status, body: json, text };
};
const get = (actor, url) => call(actor, 'GET', url);
/** O texto inteiro da resposta cita o cliente? (nome ou documento — serve para JSON, CSV e HTML) */
const cita = (resp, cliente) => resp.text.includes(cliente.name) || (!!cliente.doc && resp.text.includes(cliente.doc));

/** Rotas que LISTAM/BUSCAM/EXPORTAM clientes: [rótulo, url]. Cada uma tem de citar o cliente do Caio para quem vê tudo. */
const LISTAS = () => [
  ['CRM: lista de clientes', '/api/crm/customers'],
  ['CRM: busca por nome (seletor de cliente dos outros módulos)', '/api/crm/customers?q=Zacarias'],
  ['CRM: busca por CPF', `/api/crm/customers?q=${DOC.caio}`],
  ['Busca global da tela inicial', '/api/busca?q=Zacarias'],
  ['Funil de oportunidades', '/api/crm/pipeline'],
  ['Relatório de NPS', '/api/crm/relacionamento/nps'],
  ['Cadastros LOCAVIA › Pessoas: condutores', '/api/crm/pessoas/condutores?q=Condutor'],
  ['Relatório de pessoas (clientes)', '/api/locavia-186/pessoas?kind=clientes'],
  ['Relatório de pessoas (clientes) em CSV', '/api/locavia-186/pessoas.csv?kind=clientes'],
  ['Relatório de pessoas (condutores)', '/api/locavia-186/pessoas?kind=condutores'],
  ['Carteira de vendedores: clientes do Caio', `/api/crm-174/carteira?owner=${caio.user.id}`],
  ['Tarifa Acordo: lista', '/api/rent/rac/acordos'],
  ['Comparativo de clientes (faturas)', '/api/locavia-187/relatorios/comparativo-clientes?from=2027-01-01&to=2027-01-31&from2=2027-02-01&to2=2027-02-28'],
  ['Jurídico: buscar cliente para ligar', '/api/juridico/buscar?tipo=cliente&q=Zacarias'],
  ['Marketing: buscar cliente para marcar origem', '/api/marketing/origens/buscar?q=Zacarias'],
  ['Marketing: consentimentos', '/api/marketing/consentimentos'],
  ['Licitações: buscar órgão (cliente PJ)', '/api/licitacoes/orgaos?q=Zeta'],
  ['SAL DOCS: busca de documentos de clientes', '/api/ged/busca?q=Zacarias'],
];
const citaAlheio = (resp, url) => (url.includes('/api/busca') ? !!(resp.body?.grupos || []).find((g) => g.id === 'clientes')?.itens.some((i) => i.id === c.caio.id) // faturas e reservas que já existem continuam citando o nome (fronteira do balcão)
  : url.includes('origens/buscar') ? !!resp.body?.list?.some((x) => x.subject_type === 'cliente' && x.subject_id === String(c.caio.id)) // a reserva que já existe continua na busca
  : url.includes('acordos') ? resp.text.includes(`ACORDO-197-${c.caio.id}`) : url.includes('licitacoes') ? cita(resp, c.pj) : url.includes('condutor') ? resp.text.includes(`Condutor de ${c.caio.name}`) : cita(resp, c.caio));

/** Rotas da FICHA de um cliente (por id): devolvem 200 para quem vê, 404 para a restrita quando é de outra carteira. */
const FICHAS = (x) => [
  ['ficha', `/api/crm/customers/${x.id}`],
  ['ficha 360º', `/api/crm/customers/${x.id}/360`],
  ['relacionamento', `/api/crm/customers/${x.id}/relacionamento`],
  ['classificação', `/api/crm/customers/${x.id}/classificacao`],
  ['documentos', `/api/crm/customers/${x.id}/documents`],
  ['Pessoas LOCAVIA: complemento da ficha', `/api/crm/pessoas/clientes/${x.id}`],
  ['condutores do cliente (186)', `/api/locavia-186/clientes/${x.id}/condutores`],
  ['taxa administrativa', `/api/rent/rac/clientes/${x.id}/taxa-administrativa`],
  ['selo da carteira', `/api/crm-196/carteira/clientes/${x.id}/acesso`],
  ['anexos do condutor', `/api/crm-174/condutores/driver/${x.driver.id}/anexos`],
  ['dados de origem da migração', `/api/migracao/origem?tabela=customers&id=${x.id}`],
  ['e-mails do cliente', `/api/email/cliente/${x.id}`],
  ['perfis do portal do cliente', `/api/portal/perfis/clientes/${x.id}`],
  ['histórico de consentimento', `/api/marketing/consentimentos/${x.id}`],
];

// ============================================================================ 1
test('197/1: desligada (padrão) — a pessoa marcada continua vendo cliente de qualquer carteira em todas as rotas', async () => {
  assert.equal(K.restricaoLigada(1), false);
  await call(admin, 'PUT', `/api/crm-196/carteira/restritos/${bia.user.id}`, { restrito: true });
  await call(admin, 'PUT', `/api/crm-196/carteira/restritos/${uli.user.id}`, { restrito: true });
  await call(admin, 'PUT', `/api/crm-196/carteira/restritos/${mig.user.id}`, { restrito: true });
  assert.equal(L.carteiraDe(1, bia), null, 'marcada, mas a regra da empresa está desligada');
  for (const [nome, url] of LISTAS()) {
    for (const quem of [admin, bia]) {
      const x = await get(quem, url);
      assert.equal(x.status, 200, `${nome} (${quem.user.name}): ${x.text.slice(0, 200)}`);
      assert.ok(citaAlheio(x, url), `${nome}: ${quem.user.name} vê o cliente do Caio com a regra desligada`);
    }
  }
  for (const [nome, url] of FICHAS(c.caio)) assert.equal((await get(bia, url)).status, 200, `${nome}: aberta com a regra desligada`);
  assert.equal((await get(bia, `/api/crm/documents/${c.caio.docId}/file`)).status !== 404, true, 'arquivo do documento não é escondido');
  assert.equal((await call(bia, 'POST', '/api/rent/espera', { category_id: catId, start_at: '2027-03-01T10:00', end_at: '2027-03-05T10:00', customer_name: c.caio.name, customer_doc: DOC.caio })).status, 200, 'lista de espera para cliente de outra carteira');
  assert.equal(auditoria('crm.carteira_recusa'), 0);
});

// ============================================================================ 2
test('197/2: ligada — a restrita não lista, não busca e não exporta cliente de outra carteira; próprios e sem responsável ficam', async () => {
  const on = await call(admin, 'PUT', '/api/crm-196/carteira/restricao', { ligada: true });
  assert.equal(on.status, 200); assert.equal(on.body.ligada, true); assert.equal(on.body.esconde, true, 'o padrão da regra ligada é esconder');
  assert.equal(L.carteiraDe(1, bia), bia.user.id);
  assert.equal((await get(bia, '/api/crm-196/carteira/restricao')).body.eu.nao_ve, true);
  for (const [nome, url] of LISTAS()) {
    const x = await get(bia, url);
    assert.equal(x.status, 200, `${nome}: ${x.text.slice(0, 200)}`);
    assert.ok(!citaAlheio(x, url), `${nome}: a restrita NÃO recebe o cliente de outra carteira`);
    if (!url.includes('/api/busca') && !url.includes('origens/buscar')) assert.ok(!cita(x, c.pj), `${nome}: nem o cliente PJ de outra carteira`);
  }
  // os próprios e os sem responsável continuam
  const lista = (await get(bia, '/api/crm/customers')).body.list.map((x) => x.id);
  assert.ok(lista.includes(c.bia.id) && lista.includes(c.sem.id) && lista.includes(c.pjBia.id));
  assert.ok(!lista.includes(c.caio.id) && !lista.includes(c.pj.id) && !lista.includes(c.uli.id));
  assert.ok(cita(await get(bia, '/api/busca?q=Zuleica'), c.bia), 'busca global acha o próprio');
  assert.ok(cita(await get(bia, '/api/busca?q=Zenaide'), c.sem), 'busca global acha o sem responsável');
  assert.ok(cita(await get(bia, '/api/locavia-186/pessoas.csv?kind=clientes'), c.bia), 'exportação traz o próprio');
  assert.ok(cita(await get(bia, '/api/locavia-186/pessoas.csv?kind=clientes'), c.sem), 'exportação traz o sem responsável');
  assert.ok((await get(bia, '/api/rent/rac/acordos')).text.includes(`ACORDO-197-${c.bia.id}`), 'Tarifa Acordo do próprio cliente');
  assert.ok(cita(await get(bia, '/api/licitacoes/orgaos?q=Zeta'), c.pjBia), 'órgão da própria carteira');
  assert.ok(cita(await get(bia, '/api/locavia-187/relatorios/comparativo-clientes?from=2027-01-01&to=2027-01-31&from2=2027-02-01&to2=2027-02-28'), c.bia));
  // carteira de vendedores: só a própria linha e a dos sem responsável
  const cart = (await get(bia, '/api/crm-174/carteira')).body.resumo.map((x) => x.owner_id);
  assert.deepEqual(cart.sort(), [bia.user.id, null].sort());
  // segmentos e CSV do CRM
  const seg = await call(admin, 'POST', '/api/crm/segmentos', { name: 'Todos de Cuiabá 197', filters: { city: 'Cuiabá' } });
  assert.equal(seg.status, 200, seg.text);
  for (const url of [`/api/crm/segmentos/${seg.body.id}/clientes`, `/api/crm/segmentos/${seg.body.id}/clientes.csv`]) {
    const a = await get(admin, url); const b = await get(bia, url);
    assert.ok(cita(a, c.caio), `${url}: administrador vê todos`);
    assert.equal(b.status, 200); assert.ok(!cita(b, c.caio), `${url}: a restrita não recebe o de outra carteira`); assert.ok(cita(b, c.bia) && cita(b, c.sem));
  }
  const previa = await call(bia, 'POST', '/api/crm/segmentos/previa', { filters: { city: 'Cuiabá' } });
  assert.equal(previa.body.total, 2, 'a prévia do segmento conta só os visíveis (o próprio e o sem responsável)');
  assert.equal((await get(admin, '/api/crm/segmentos')).body.list[0].last_count, 3, 'a contagem guardada do segmento continua sendo a da empresa');
  // duplicados e restrições internas
  const cp = crm.createCustomer(1, admin, { name: 'Zacarias Alheio Ficticio', owner_id: bia.user.id });
  assert.deepEqual((await get(bia, `/api/crm/customers/${cp.id}`)).body.duplicates, [], 'possível duplicado de outra carteira não aparece na ficha');
  assert.equal((await get(admin, `/api/crm/customers/${cp.id}`)).body.duplicates.length, 1);
  assert.ok(!(await get(bia, '/api/crm/relacionamento/duplicados')).text.includes(String(DOC.caio)));
  db.prepare('DELETE FROM customers WHERE id = ?').run(cp.id); // cadastro de apoio do teste (fictício)
});

// ============================================================================ 3
test('197/3: ligada — ficha e tudo debaixo dela respondem 404 (como cliente inexistente); o próprio e o sem responsável abrem', async () => {
  for (const [nome, url] of FICHAS(c.caio)) {
    const x = await get(bia, url);
    assert.equal(x.status, 404, `${nome}: 404 para a restrita (${x.status} ${x.text.slice(0, 160)})`);
    assert.ok(!cita(x, c.caio) && !x.text.includes('Caio'), `${nome}: a resposta não cita o cliente nem o dono da carteira`);
  }
  const inexistente = await get(bia, '/api/crm/customers/999999');
  const alheio = await get(bia, `/api/crm/customers/${c.caio.id}`);
  assert.deepEqual(alheio.body, inexistente.body, 'mesma resposta de cliente que não existe');
  for (const [nome, url] of FICHAS(c.bia)) assert.equal((await get(bia, url)).status, 200, `${nome}: o próprio cliente abre`);
  assert.equal((await get(bia, `/api/crm/customers/${c.sem.id}`)).status, 200, 'cliente sem responsável abre');
  assert.equal((await get(bia, `/api/crm/customers/${c.sem.id}/360`)).status, 200);
  // escrita por baixo da ficha também some (404), sem citar o dono
  const escritas = [
    ['PUT', `/api/crm/customers/${c.caio.id}`, { notes: 'x' }],
    ['POST', `/api/crm/customers/${c.caio.id}/notes`, { text: 'nota' }],
    ['POST', `/api/crm/customers/${c.caio.id}/drivers`, { name: 'Condutor Novo Ficticio' }],
    ['POST', `/api/crm/customers/${c.caio.id}/nps`, { score: 10 }],
    ['POST', `/api/crm/customers/${c.caio.id}/restricoes`, { category: 'outros', reason: 'motivo ficticio' }],
    ['POST', `/api/crm/customers/${c.bia.id}/merge`, { from_id: c.caio.id }],
    ['POST', `/api/crm/customers/${c.caio.id}/merge`, { from_id: c.bia.id }],
    ['PUT', `/api/crm/pessoas/clientes/${c.caio.id}/categorias`, { ids: [] }],
    ['POST', '/api/crm/pessoas/enderecos', { customer_id: c.caio.id, street: 'Rua Ficticia', city: 'Cuiabá', state: 'MT' }],
    ['PUT', `/api/crm/pessoas/enderecos/${c.caio.enderecoId}`, { street: 'Rua Outra' }],
    ['PUT', `/api/rent/rac/clientes/${c.caio.id}/taxa-administrativa`, { pct: '15' }],
    ['POST', '/api/rent/rac/acordos', { customer_id: c.caio.id, category_id: catId, identifier: 'ACORDO-197-NOVO', mode: 'percentual', discount_pct: 5, start_date: '2027-01-01' }],
    ['PUT', `/api/rent/rac/acordos/${c.caio.acordoId}`, { discount_pct: 6 }],
    ['POST', `/api/rent/rac/acordos/${c.caio.acordoId}/desativar`, { reason: 'motivo' }],
    ['POST', '/api/crm/opportunities', { customer_id: c.caio.id, title: 'Oportunidade nova' }],
    ['POST', '/api/crm/reminders', { customer_id: c.caio.id, text: 'lembrete', due_at: 1900000000 }],
    ['POST', `/api/locavia-186/clientes/${c.caio.id}/condutores/${c.caio.driver.id}/principal`, {}],
  ];
  for (const [m, url, body] of escritas) {
    const x = await call(bia, m, url, body);
    assert.equal(x.status, 404, `${m} ${url}: 404 (${x.status} ${x.text.slice(0, 160)})`);
    assert.ok(!x.text.includes('Caio'), `${m} ${url}: não diz de quem é a carteira`);
  }
  assert.equal(db.prepare('SELECT notes FROM customers WHERE id = ?').pluck().get(c.caio.id), null, 'nada foi gravado');
  // documento (LION DOCS) de cliente de outra carteira: arquivo, conferência e exclusão
  assert.equal((await get(bia, `/api/crm/documents/${c.caio.docId}/file`)).status, 404);
  assert.equal((await call(bia, 'POST', `/api/crm/documents/${c.caio.docId}/review`, { status: 'aprovado' })).status, 404);
  assert.equal((await call(bia, 'POST', `/api/crm/documents/${c.caio.docId}/delete-file`, { reason: 'motivo' })).status, 404);
  assert.notEqual((await get(bia, `/api/crm/documents/${c.bia.docId}/file`)).status, 404, 'o documento do próprio cliente não é escondido');
  // dados de origem: outros registros do cliente (endereço) e a busca geral
  assert.equal((await get(bia, `/api/migracao/origem?tabela=crm_addresses&id=${c.caio.enderecoId}`)).status, 404);
  const origem = await get(bia, `/api/migracao/origem?tabela=customers&id=${c.bia.id}`);
  assert.equal(origem.status, 200); assert.equal(origem.body.list.length, 1, 'dados de origem do próprio cliente');
  // quem tem migracao.ver e é restrito à carteira: não usa a ferramenta de migração e não abre a origem de outra carteira
  assert.equal(L.carteiraDe(1, mig), mig.user.id);
  assert.equal((await get(mig, '/api/migracao/lotes')).status, 403);
  assert.equal((await get(mig, '/api/migracao/origem/busca?q=RG-FICTICIO')).status, 403);
  assert.equal((await get(mig, `/api/migracao/origem?tabela=customers&id=${c.caio.id}`)).status, 404);
  // funil e lembretes
  const funil = (await get(bia, '/api/crm/pipeline')).body.list.map((o) => o.customer_id);
  assert.ok(funil.includes(c.bia.id) && !funil.includes(c.caio.id));
  const opp = db.prepare('SELECT id FROM opportunities WHERE customer_id = ?').pluck().get(c.caio.id);
  assert.equal((await call(bia, 'PUT', `/api/crm/opportunities/${opp}`, { title: 'x' })).status, 404);
  // 360º do próprio cliente não traz blocos de outros clientes
  assert.ok(!cita(await get(bia, `/api/crm/customers/${c.bia.id}/360`), c.caio));
});

// ============================================================================ 4
test('197/4: fronteira do balcão — o que já existe continua visível; pedido novo e ficha são recusados dizendo de quem é a carteira', async () => {
  // reserva que JÁ existe de cliente de outra carteira: lista e detalhe continuam (mostram o nome, como hoje)
  const lista = await get(bia, '/api/lion/reservations');
  assert.equal(lista.status, 200);
  assert.ok(lista.body.list.some((x) => x.id === r.caioA), 'a reserva existente aparece na lista');
  const det = await get(bia, `/api/lion/reservations/${r.caioA}`);
  assert.equal(det.status, 200); assert.ok(det.text.includes(c.caio.name), 'o detalhe da reserva mostra o nome do cliente');
  // fatura que já existe: a busca global de faturas continua achando pelo nome (financeiro.ver)
  const fat = await get(bia, '/api/busca?q=Zacarias');
  assert.ok(!(fat.body.grupos || []).some((g) => g.id === 'clientes'), 'grupo Clientes não traz o de outra carteira');
  // pedido NOVO para cliente de outra carteira: recusado com o nome do dono (por id, por CPF e pelo WhatsApp do cadastro)
  const antes = auditoria('crm.carteira_recusa');
  const novos = [
    ['POST', '/api/lion/reservations', { customer_name: 'Zacarias', customer_doc: DOC.caio, model_id: 1 }],
    ['POST', '/api/lion/reservations', { customer_name: 'Zacarias', customer_phone: '(65) 99999-0002', model_id: 1 }],
    ['POST', '/api/lion/reservations', { customer_name: 'Zacarias', customer_id: c.caio.id, model_id: 1 }],
    ['POST', '/api/rent/espera', { category_id: catId, start_at: '2027-03-01T10:00', end_at: '2027-03-05T10:00', customer_name: 'Zacarias', customer_doc: DOC.caio }],
    ['POST', '/api/rent/rac/balcao', { customer_id: c.caio.id }],
  ];
  for (const [m, url, body] of novos) {
    const x = await call(bia, m, url, body);
    assert.equal(x.status, 403, `${url} ${JSON.stringify(body)}: ${x.status} ${x.text.slice(0, 200)}`);
    assert.equal(x.body.code, 'CARTEIRA_DE_OUTRO');
    assert.match(x.body.error, /carteira de Caio Vendedor/);
    assert.match(x.body.error, /Peça a Caio Vendedor ou à gerência/);
  }
  assert.equal(auditoria('crm.carteira_recusa'), antes + novos.length, 'cada recusa vai para a auditoria');
  // o registro da lista de espera feito ANTES da regra (teste 1) não vira reserva nova pelas mãos da restrita
  const espera = db.prepare('SELECT id FROM rent_waitlist WHERE customer_doc = ? ORDER BY id LIMIT 1').pluck().get(DOC.caio);
  assert.equal((await call(bia, 'POST', `/api/rent/espera/${espera}/converter`, { model_id: 1 })).body.code, 'CARTEIRA_DE_OUTRO');
  // pedido novo para o próprio cliente, para o sem responsável e para quem ainda não é cliente: a carteira não recusa
  for (const body of [{ customer_name: 'Zuleica', customer_doc: DOC.bia }, { customer_name: 'Zenaide', customer_doc: DOC.sem }, { customer_name: 'Pessoa Nova Ficticia', customer_doc: '15350946056' }]) {
    const x = await call(bia, 'POST', '/api/rent/espera', { category_id: catId, start_at: '2027-03-01T10:00', end_at: '2027-03-05T10:00', ...body });
    assert.equal(x.status, 200, `lista de espera ${body.customer_name}: ${x.text.slice(0, 200)}`);
    const y = await call(bia, 'POST', '/api/lion/reservations', { ...body, model_id: 1 });
    assert.notEqual(y.body?.code, 'CARTEIRA_DE_OUTRO', `reserva nova ${body.customer_name}`);
  }
  // conversa do WhatsApp: a pessoa atende a conversa, mas "abrir no CRM" o cliente de outra carteira é recusado dizendo de quem é
  db.prepare("INSERT INTO chats (id, phone, name, status) VALUES ('5565999990002@s.whatsapp.net', '5565999990002', 'Zacarias', 'fila')").run();
  db.prepare("INSERT INTO chats (id, phone, name, status) VALUES ('5565999990001@s.whatsapp.net', '5565999990001', 'Zuleica', 'fila')").run();
  const conv = await call(bia, 'POST', '/api/crm/from-chat', { chat_id: '5565999990002@s.whatsapp.net' });
  assert.equal(conv.status, 403); assert.equal(conv.body.code, 'CARTEIRA_DE_OUTRO'); assert.match(conv.body.error, /Caio Vendedor/);
  assert.ok(!conv.text.includes(DOC.caio), 'a recusa não entrega dados do cadastro');
  const convPropria = await call(bia, 'POST', '/api/crm/from-chat', { chat_id: '5565999990001@s.whatsapp.net' });
  assert.equal(convPropria.status, 200); assert.equal(convPropria.body.id, c.bia.id);
  assert.equal((await call(caio, 'POST', '/api/crm/from-chat', { chat_id: '5565999990001@s.whatsapp.net' })).status, 200, 'quem não é restrito abre a ficha pela conversa');
  // cadastrar de novo o CPF de um cliente de outra carteira: avisa de quem é, sem o nome do cadastro
  const dup = await call(bia, 'POST', '/api/crm/customers', { name: 'Tentativa Ficticia', doc: DOC.caio });
  assert.equal(dup.status, 400); assert.equal(dup.body.code, 'DOC_DUPLICADO');
  assert.match(dup.body.error, /carteira de Caio Vendedor/); assert.ok(!dup.body.error.includes('Zacarias'), 'não entrega o nome do cadastro');
  const dupAdmin = await call(admin, 'POST', '/api/crm/customers', { name: 'Tentativa Ficticia', doc: DOC.caio });
  assert.match(dupAdmin.body.error, /Zacarias/, 'para quem vê tudo a mensagem continua como era');
  // criar cliente novo continua permitido
  const novo = await call(bia, 'POST', '/api/crm/customers', { name: 'Cliente Novo da Bia Ficticio' });
  assert.equal(novo.status, 200);
});

// ============================================================================ 5
test('197/5: administrador, gerência (crm.carteira) e não marcado seguem iguais; "vê, mas não altera" devolve a leitura; desligar devolve tudo', async () => {
  for (const quem of [admin, gerente, caio]) {
    assert.equal(L.carteiraDe(1, quem), null, quem.user.name);
    for (const [nome, url] of LISTAS()) {
      const x = await get(quem, url);
      if (x.status === 403) continue; // rota que a pessoa já não podia usar pela permissão do módulo
      assert.equal(x.status, 200, `${nome} (${quem.user.name})`);
      assert.ok(citaAlheio(x, url), `${nome}: ${quem.user.name} continua vendo todos`);
    }
    assert.equal((await get(quem, `/api/crm/customers/${c.bia.id}`)).status, 200, `${quem.user.name} abre cliente de outra carteira`);
    assert.equal((await get(quem, `/api/crm/customers/${c.caio.id}/360`)).status, 200);
  }
  // marcar o administrador ou a gerência não os restringe
  await call(admin, 'PUT', `/api/crm-196/carteira/restritos/${gerente.user.id}`, { restrito: true });
  assert.equal(L.carteiraDe(1, gerente), null);
  await call(admin, 'PUT', `/api/crm-196/carteira/restritos/${gerente.user.id}`, { restrito: false });
  // alcance "vê, mas não altera" (a regra da 196): a restrita volta a ver e continua sem alterar
  for (const quem of [gerente, bia]) assert.equal((await call(quem, 'PUT', '/api/crm-196/carteira/restricao', { esconder: false })).status, 403, 'só o administrador muda o alcance');
  const so = await call(admin, 'PUT', '/api/crm-196/carteira/restricao', { esconder: false });
  assert.equal(so.body.ligada, true); assert.equal(so.body.esconde, false);
  assert.equal(auditoria('crm.carteira_leitura_liberada'), 1);
  assert.equal(L.carteiraDe(1, bia), null); assert.equal(K.restrito(1, bia), true);
  assert.equal((await get(bia, `/api/crm/customers/${c.caio.id}`)).status, 200, 'volta a ver');
  assert.ok(cita(await get(bia, '/api/crm/customers'), c.caio));
  const w = await call(bia, 'PUT', `/api/crm/customers/${c.caio.id}`, { notes: 'x' });
  assert.equal(w.status, 403); assert.equal(w.body.code, 'CARTEIRA_DE_OUTRO');
  const selo = await get(bia, `/api/crm-196/carteira/clientes/${c.caio.id}/acesso`);
  assert.equal(selo.body.pode_alterar, false); assert.equal(selo.body.carteira_de, 'Caio Vendedor');
  assert.notEqual((await call(bia, 'POST', '/api/rent/espera', { category_id: catId, start_at: '2027-04-01T10:00', end_at: '2027-04-05T10:00', customer_name: 'Zacarias', customer_doc: DOC.caio })).body?.code, 'CARTEIRA_DE_OUTRO', 'neste alcance o balcão abre pedido novo para qualquer cliente');
  const volta = await call(admin, 'PUT', '/api/crm-196/carteira/restricao', { esconder: true });
  assert.equal(volta.body.esconde, true); assert.equal(auditoria('crm.carteira_leitura_escondida'), 1);
  assert.equal((await get(bia, `/api/crm/customers/${c.caio.id}`)).status, 404);
  // desmarcar devolve tudo; marcar de novo esconde de novo; desligar a regra devolve tudo
  await call(gerente, 'PUT', `/api/crm-196/carteira/restritos/${bia.user.id}`, { restrito: false });
  assert.equal((await get(bia, `/api/crm/customers/${c.caio.id}`)).status, 200);
  await call(gerente, 'PUT', `/api/crm-196/carteira/restritos/${bia.user.id}`, { restrito: true });
  assert.equal((await get(bia, `/api/crm/customers/${c.caio.id}`)).status, 404);
  await call(admin, 'PUT', '/api/crm-196/carteira/restricao', { ligada: false });
  for (const [nome, url] of LISTAS()) assert.ok(citaAlheio(await get(bia, url), url), `${nome}: regra desligada, tudo de volta`);
  for (const [nome, url] of FICHAS(c.caio)) assert.equal((await get(bia, url)).status, 200, `${nome}: regra desligada`);
  await call(admin, 'PUT', '/api/crm-196/carteira/restricao', { ligada: true });
});

// ============================================================================ 6
test('197/6: outra empresa isolada — ligar na empresa 1 não esconde nada na 2, e cliente de outra empresa é sempre 404', async () => {
  assert.equal(K.restricaoLigada(2), false);
  await call(adminB, 'PUT', `/api/crm-196/carteira/restritos/${vendB.user.id}`, { restrito: true });
  assert.equal(L.carteiraDe(2, vendB), null, 'marcado na B, mas a regra da B está desligada');
  assert.ok(cita(await get(vendB, '/api/crm/customers'), c.b), 'empresa B: vê o cliente de outra carteira');
  assert.equal((await get(vendB, `/api/crm/customers/${c.b.id}`)).status, 200);
  assert.ok(!cita(await get(vendB, '/api/crm/customers'), c.bia), 'nunca vê cliente da empresa 1');
  assert.equal((await get(vendB, `/api/crm/customers/${c.bia.id}`)).status, 404);
  assert.equal((await get(bia, `/api/crm/customers/${c.bVend.id}`)).status, 404, 'a restrita da empresa 1 não alcança a empresa 2');
  // ligar na B esconde só na B; a marca da Bia (empresa 1) não vale na B e vice-versa
  await call(adminB, 'PUT', '/api/crm-196/carteira/restricao', { ligada: true });
  assert.equal((await get(vendB, `/api/crm/customers/${c.b.id}`)).status, 404);
  assert.equal((await get(vendB, `/api/crm/customers/${c.bVend.id}`)).status, 200);
  assert.ok(!(await get(vendB, '/api/busca?q=Zoraide')).body.grupos.some((g) => g.id === 'clientes'));
  await call(adminB, 'PUT', '/api/crm-196/carteira/restricao', { esconder: false });
  assert.equal((await get(vendB, `/api/crm/customers/${c.b.id}`)).status, 200, 'o alcance também é por empresa');
  assert.equal((await get(bia, `/api/crm/customers/${c.caio.id}`)).status, 404, 'mudar o alcance na B não muda a empresa 1');
  await call(adminB, 'PUT', '/api/crm-196/carteira/restricao', { ligada: false, esconder: true });
});

// ============================================================================ 7
test('197/7: carteira + escopo de unidade — os dois valem juntos; nenhum amplia o outro', async () => {
  assert.equal(L.carteiraDe(1, uli), uli.user.id);
  // carteira: a Uli só vê os próprios clientes e os sem responsável
  const lista = (await get(uli, '/api/crm/customers')).body.list.map((x) => x.id);
  assert.ok(lista.includes(c.uli.id) && lista.includes(c.sem.id) && !lista.includes(c.caio.id) && !lista.includes(c.bia.id));
  // unidade: reserva de outra unidade continua 404 mesmo sendo de cliente DELA (a carteira não amplia a unidade)
  assert.equal((await get(uli, `/api/lion/reservations/${r.uliB}`)).status, 404);
  assert.equal((await get(uli, `/api/lion/reservations/${r.uliA}`)).status, 200);
  const resvs = (await get(uli, '/api/lion/reservations')).body.list.map((x) => x.id);
  assert.ok(resvs.includes(r.uliA) && !resvs.includes(r.uliB));
  // unidade: reserva da unidade dela de cliente de OUTRA carteira aparece (balcão), mas a ficha do cliente não abre
  assert.ok(resvs.includes(r.caioA));
  assert.equal((await get(uli, `/api/lion/reservations/${r.caioA}`)).status, 200);
  assert.equal((await get(uli, `/api/crm/customers/${c.caio.id}`)).status, 404, 'a unidade não amplia a carteira');
  assert.equal((await get(uli, `/api/crm/customers/${c.uli.id}`)).status, 200);
  // a Bia (sem escopo de unidade) continua vendo as reservas das duas unidades
  const daBia = (await get(bia, '/api/lion/reservations')).body.list.map((x) => x.id);
  assert.ok(daBia.includes(r.uliA) && daBia.includes(r.uliB) && daBia.includes(r.caioA));
  // tirar a marca da carteira não tira o escopo de unidade
  await call(admin, 'PUT', `/api/crm-196/carteira/restritos/${uli.user.id}`, { restrito: false });
  assert.equal((await get(uli, `/api/crm/customers/${c.caio.id}`)).status, 200);
  assert.equal((await get(uli, `/api/lion/reservations/${r.uliB}`)).status, 404);
});

// ============================================================================ 8
test('197/8: o Lion, o portal e as rotinas não são alcançados — a regra só vale para pessoa logada', async () => {
  assert.equal(L.carteiraDe(1, lion), null);
  assert.equal(L.carteiraDe(1, { type: 'system' }), null);
  assert.equal(L.veCliente(1, lion, c.caio.id), true);
  assert.doesNotThrow(() => L.conferirPedidoNovo(1, lion, { customer_doc: DOC.caio }));
  assert.doesNotThrow(() => L.recusarOutraCarteira(1, lion, c.caio.id));
  // o atendimento automático acha o cadastro do próprio cliente pelo WhatsApp, seja de que carteira for
  const achado = crm.customerForChat(1, lion, { id: '5565999990002@s.whatsapp.net', phone: '5565999990002', name: 'Zacarias' });
  assert.equal(achado.id, c.caio.id);
  assert.equal(crm.listCustomers(1, {}).some((x) => x.id === c.caio.id), true, 'funções sem a pessoa (rotinas) continuam vendo tudo');
  // a pessoa restrita, na conversa de um cliente de outra carteira: a ficha não abre e a mensagem diz de quem é
  assert.throws(() => L.recusarOutraCarteira(1, bia, c.caio.id, 'abrir a ficha'), (e) => e.status === 403 && /Caio Vendedor/.test(e.message));
});
