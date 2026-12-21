// 166 — Busca global da tela inicial: GET /api/busca?q=
// Cada grupo só vem para quem tem a permissão de ver o módulo; empresa ativa isolada; escopo de unidade do restrito;
// termo curto recusado; sem acento e sem diferenciar maiúsculas; Lion fora; limite de chamadas; blocos do ⚙️ Personalizar.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-166-busca-'));
let db, B, P, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]', extra = {}) => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions, ...extra } });
const admin = U(1, 'admin');
const atendente = U(7); // permissões padrão: crm.ver, contratos.ver, solicitacoes.ver, frota.ver (sem faturamento)
const semNada = U(5, 'agent', 1, '[]'); // só as permissões padrão de atendente
const fat = U(6, 'agent', 1, '["faturamento.ver"]');
const restrito = U(10, 'agent', 1, '["faturamento.ver"]');
const outra = U(8, 'admin', 2, '[]', { atendimento: false });
const comEmail = U(11, 'agent', 1, '["email.usar"]');
const ts = () => Math.floor(Date.now() / 1000);
let UN_A, UN_B;

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  B = await import('../src/busca-global.js');
  P = await import('../src/painel-exec.js');
  const frota = await import('../src/frota/store.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Licenciada Dois', 'dois', 0)").run();
  for (const [id, cid] of [[1, 1], [5, 1], [6, 1], [7, 1], [8, 2], [10, 1], [11, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  UN_A = Number(db.prepare("INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, 'Cuiabá Centro', 'CBA', 1, ?, ?)").run(ts(), ts()).lastInsertRowid);
  UN_B = Number(db.prepare("INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, 'Várzea Grande', 'VG', 1, ?, ?)").run(ts(), ts()).lastInsertRowid);
  db.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (10, ?)').run(UN_A);
  db.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (10, 1, 1, ?)').run(ts());

  // clientes (fictícios), um com acento; e um homônimo na empresa 2
  const cli = db.prepare('INSERT INTO customers (company_id, type, name, doc, phone, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  cli.run(1, 'pf', 'João Conceição Teste', '52998224725', '65999990001', 'joao@exemplo.com', ts(), ts());
  cli.run(1, 'pj', 'Transportes Pantanal Ficticia', '11222333000181', '6533330000', null, ts(), ts());
  cli.run(2, 'pf', 'João Conceição Outra Empresa', '52998224725', null, null, ts(), ts());
  // fornecedores
  db.prepare("INSERT INTO suppliers (company_id, cnpj, name, status, created_at, updated_at) VALUES (1, '11444777000161', 'Auto Peças São Benedito', 'aprovado', ?, ?)").run(ts(), ts());
  db.prepare("INSERT INTO suppliers (company_id, cnpj, name, status, created_at, updated_at) VALUES (2, '11444777000161', 'Auto Peças da Dois', 'aprovado', ?, ?)").run(ts(), ts());
  // veículos: A, B e sem unidade na empresa 1; um na empresa 2
  frota.createVehicle(1, admin, { plate: 'QWE1A23', brand: 'Fiat', model: 'Mobi', unit_id: UN_A });
  frota.createVehicle(1, admin, { plate: 'QWE9B87', brand: 'Fiat', model: 'Argo', unit_id: UN_B });
  frota.createVehicle(1, admin, { plate: 'QWE5C55', brand: 'Fiat', model: 'Cronos' });
  frota.createVehicle(2, outra, { plate: 'QWE7D77', brand: 'Fiat', model: 'Mobi' });
  // contratos (com pedido de reserva)
  const resv = (cid, code, nome, unit) => Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, customer_name, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at${unit ? ', unit_id' : ''})
    VALUES (?, ?, ?, '{}', '{}', 'h', 10000, 'user', ?, ?${unit ? ', ?' : ''})`).run(cid, code, nome, ts(), ts(), ...(unit ? [unit] : [])).lastInsertRowid);
  const ctr = (cid, num, rid) => db.prepare(`INSERT INTO contracts (company_id, number, reservation_id, reservation_version, reservation_hash, template_version, data_json, html, sha256, total_cents, created_by, created_at, updated_at)
    VALUES (?, ?, ?, 1, 'h', 1, '{}', '<p></p>', 's', 10000, 1, ?, ?)`).run(cid, num, rid, ts(), ts());
  ctr(1, 'CT-2026-0042', resv(1, 'R-42', 'Maria Ficticia', UN_A));
  ctr(1, 'CT-2026-0043', resv(1, 'R-43', 'Maria Ficticia', UN_B));
  ctr(2, 'CT-2026-0042', resv(2, 'R-42', 'Maria da Dois', null));
  // faturas (precisam de CNPJ emissor)
  const ent = (cid) => Number(db.prepare("INSERT INTO legal_entities (company_id, razao, cnpj, created_at, updated_at) VALUES (?, 'Locadora Ficticia', ?, ?, ?)").run(cid, `1122233300${cid}181`.slice(0, 14), ts(), ts()).lastInsertRowid);
  const e1 = ent(1); const e2 = ent(2);
  const fatura = (cid, eid, n, nome, plate, unit) => db.prepare(`INSERT INTO invoices (company_id, entity_id, number, customer_name, customer_doc, plate, issue_date, due_date, subtotal_cents, total_cents, data_json, html, sha256, created_at, updated_at, unit_id)
    VALUES (?, ?, ?, ?, '52998224725', ?, '2026-12-01', '2026-12-10', 5000, 5000, '{}', '', 's', ?, ?, ?)`).run(cid, eid, n, nome, plate, ts(), ts(), unit);
  fatura(1, e1, 9101, 'Cliente Faturado A', 'QWE1A23', UN_A);
  fatura(1, e1, 9102, 'Cliente Faturado B', 'QWE9B87', UN_B);
  fatura(2, e2, 9101, 'Cliente Faturado Dois', null, null);
  // conversas (empresa do atendimento = 1)
  db.prepare("INSERT INTO chats (id, phone, name, status, last_at) VALUES ('556599990001@s.whatsapp.net', '556599990001', 'José Ficticio', 'fila', ?)").run(ts());
  // muitos clientes para testar o limite de 5 por grupo
  for (let i = 0; i < 8; i++) cli.run(1, 'pf', `Limite Grupo ${i}`, null, null, null, ts(), ts());

  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = Object.fromEntries([admin, atendente, semNada, fat, restrito, outra, comEmail].map((a) => [a.user.id, a.user]));
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/busca', B.buscaRouter({ auth }));
  app.use('/api/painel', P.painelRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

const busca = async (actor, q) => {
  const r = await fetch(`${base}/api/busca?q=${encodeURIComponent(q)}`, { headers: actor ? { 'x-user': String(actor.user.id) } : {} });
  return { status: r.status, j: await r.json() };
};
const grupo = (j, id) => j.grupos?.find((g) => g.id === id);
const titulos = (j, id) => (grupo(j, id)?.itens || []).map((x) => x.titulo);

test('sem login: 401; termo curto: 400 TERMO_CURTO', async () => {
  assert.equal((await busca(null, 'joao')).status, 401);
  const r = await busca(admin, ' j ');
  assert.equal(r.status, 400);
  assert.equal(r.j.code, 'TERMO_CURTO');
  assert.equal((await busca(admin, '')).status, 400);
});

test('sem acento e sem diferenciar maiúsculas (nome, documento e placa com traço)', async () => {
  let r = await busca(admin, 'JOAO conceicao');
  assert.equal(r.status, 200);
  assert.deepEqual(titulos(r.j, 'clientes'), ['João Conceição Teste']);
  r = await busca(admin, '529.982.247-25');
  assert.ok(titulos(r.j, 'clientes').includes('João Conceição Teste'), 'acha pelo CPF formatado');
  r = await busca(admin, 'qwe-1a23');
  assert.deepEqual(titulos(r.j, 'veiculos'), ['QWE1A23']);
  r = await busca(admin, 'sao benedito');
  assert.deepEqual(titulos(r.j, 'fornecedores'), ['Auto Peças São Benedito']);
  r = await busca(admin, 'jose');
  assert.deepEqual(titulos(r.j, 'conversas'), ['José Ficticio']);
  assert.equal(grupo(r.j, 'conversas').itens[0].abrir.tipo, 'conversa');
});

test('isolamento entre empresas: nada da empresa 2 aparece para a 1 e vice-versa', async () => {
  const r1 = await busca(admin, 'joao');
  assert.ok(!JSON.stringify(r1.j).includes('Outra Empresa'));
  const r2 = await busca(outra, 'joao');
  assert.deepEqual(titulos(r2.j, 'clientes'), ['João Conceição Outra Empresa']);
  const c2 = await busca(outra, 'CT-2026-0042');
  assert.deepEqual(grupo(c2.j, 'contratos').itens.map((x) => x.sub.split(' · ')[0]), ['Maria da Dois']);
  const f2 = await busca(outra, '9101');
  assert.deepEqual(titulos(f2.j, 'faturas'), ['Fatura nº 9101']);
  assert.ok(grupo(f2.j, 'faturas').itens[0].sub.includes('Cliente Faturado Dois'));
  const v2 = await busca(outra, 'qwe');
  assert.deepEqual(titulos(v2.j, 'veiculos'), ['QWE7D77']);
  assert.equal(grupo(r2.j, 'conversas'), undefined, 'conversas só na empresa do atendimento');
  assert.ok(!JSON.stringify(await busca(outra, 'jose')).includes('José Ficticio'));
});

test('permissão por fonte: quem não tem a permissão não recebe o grupo', async () => {
  // atendente: sem faturamento.ver → sem faturas; com crm/frota/contratos/solicitações
  const a = await busca(atendente, '9101');
  assert.equal(grupo(a.j, 'faturas'), undefined);
  assert.ok(!JSON.stringify(a.j).includes('Cliente Faturado'));
  const a2 = await busca(atendente, 'qwe');
  assert.ok(grupo(a2.j, 'veiculos'));
  // financeiro só com faturamento.ver (mais as padrão): recebe faturas
  const f = await busca(fat, '9101');
  assert.ok(grupo(f.j, 'faturas'));
  // agente sem permissões extras na empresa 2 (sem atendimento): sem faturas
  const { can } = await import('../src/core/permissions.js');
  const pura = { type: 'user', user: { id: 99, role: 'agent', company_id: 2, permissions: '[]', atendimento: false } };
  const r = B.buscaGlobal(2, pura, 'joao');
  assert.equal(can(pura, 'faturamento.ver'), false);
  assert.equal(r.grupos.some((g) => g.id === 'faturas'), false);
});

test('escopo de unidade: restrito vê só veículos e faturas das suas unidades; contratos sem/da sua unidade', async () => {
  const v = await busca(restrito, 'qwe');
  assert.deepEqual(titulos(v.j, 'veiculos'), ['QWE1A23'], 'carro de outra unidade e sem unidade não aparecem');
  const f = await busca(restrito, 'cliente faturado');
  assert.deepEqual(titulos(f.j, 'faturas'), ['Fatura nº 9101']);
  const c = await busca(restrito, 'maria ficticia');
  assert.deepEqual(titulos(c.j, 'contratos'), ['Contrato CT-2026-0042']);
  const cAdm = await busca(admin, 'maria ficticia');
  assert.equal(titulos(cAdm.j, 'contratos').length, 2);
});

test('no máximo 5 por grupo, com "mais"', async () => {
  const r = await busca(admin, 'limite grupo');
  const g = grupo(r.j, 'clientes');
  assert.equal(g.itens.length, 5);
  assert.equal(g.mais, true);
});

test('ajuda: tópicos da Ajuda que combinam com o termo (sem acento)', async () => {
  const r = await busca(admin, 'multas');
  const g = grupo(r.j, 'ajuda');
  assert.ok(g && g.itens.some((x) => x.abrir.id === 'multas'), 'abre /ajuda.html#multas');
  const s = await busca(semNada, 'manutencao');
  assert.ok(grupo(s.j, 'ajuda'), 'ajuda vem para todos');
});

test('o Lion (IA) não usa a busca', () => {
  assert.throws(() => B.buscaGlobal(1, { type: 'lion' }, 'joao'), (e) => e.status === 403);
  assert.throws(() => B.buscaGlobal(1, { type: 'system' }, 'joao'), (e) => e.status === 403);
});

test('limite leve de chamadas por pessoa', () => {
  const t = 1_000_000;
  let ok = 0;
  for (let i = 0; i < 60; i++) if (B.limiteChamadas('teste-rl', t + i)) ok++;
  assert.equal(ok, 40);
  assert.equal(B.limiteChamadas('teste-rl', t + 30000), true, 'libera depois da janela');
});

test('painel: blocos busca/e-mail no topo, e-mail só com permissão, escondíveis no Personalizar', async () => {
  const get = async (a) => (await fetch(`${base}/api/painel/resumo`, { headers: { 'x-user': String(a.user.id) } })).json();
  const at = await get(atendente);
  assert.deepEqual(at.tela, ['busca'], 'sem email.usar: só a busca');
  const em = await get(comEmail);
  assert.deepEqual(em.tela, ['busca', 'email']);
  assert.deepEqual(em.personalizacao.blocos.map((x) => x.id), ['busca', 'email']);
  const put = await fetch(`${base}/api/painel/preferencias`, { method: 'PUT', headers: { 'x-user': '11', 'content-type': 'application/json' }, body: JSON.stringify({ blocos: { ordem: ['email', 'busca'], ocultos: ['busca'] } }) });
  assert.equal(put.status, 200);
  assert.deepEqual((await get(comEmail)).tela, ['email']);
  const ruim = await fetch(`${base}/api/painel/preferencias`, { method: 'PUT', headers: { 'x-user': '11', 'content-type': 'application/json' }, body: JSON.stringify({ blocos: { ocultos: ['outra'] } }) });
  assert.equal(ruim.status, 400);
  await fetch(`${base}/api/painel/preferencias`, { method: 'DELETE', headers: { 'x-user': '11' } });
  assert.deepEqual((await get(comEmail)).tela, ['busca', 'email'], 'restaurar padrão volta a mostrar');
});

test('front: arquivos ligados (script, cache-busting, atalho Ctrl+K, sem diálogo nativo)', () => {
  const html = fs.readFileSync('public/index.html', 'utf8');
  assert.ok(html.indexOf('src="/busca-global.js"') > html.indexOf('src="/painel-exec.js"') && html.indexOf('src="/busca-global.js"') < html.indexOf('src="/flow-editor.js"'));
  assert.ok(fs.readFileSync('src/server.js', 'utf8').includes(`.replace('src="/busca-global.js"'`));
  const js = fs.readFileSync('public/busca-global.js', 'utf8');
  assert.ok(/e\.ctrlKey \|\| e\.metaKey/.test(js) && js.includes('/api/busca?q='));
  assert.ok(!/\b(alert|confirm|prompt)\(/.test(js.replace(/window\.ds\w+/g, '')));
  assert.ok(!/onclick=|onerror=/.test(js));
  assert.ok(fs.readFileSync('public/menu-modulos.js', 'utf8').includes('tile.dataset.btn = sel'));
});
