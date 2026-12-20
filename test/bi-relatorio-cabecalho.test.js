// Frente 131 — cabeçalho padrão de critérios na exportação dos relatórios (?cabecalho=1): hub de relatórios,
// orçado × realizado, indicadores do BI e painel da diretoria. Sem o parâmetro, o arquivo fica idêntico ao de antes.
// Permissões continuam as mesmas (quem não pode recebe 403/404) e cada empresa só vê a própria (isolamento).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-bi131-'));

let db, orc, bi, dir, caixa, perms, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const relFin = U(2, 'agent', 1, '["relatorios.ver","financeiro.ver"]');
const semRel = U(3, 'agent', 1, '["financeiro.ver"]');
const outra = U(4, 'admin', 2);
const lion = { type: 'lion' };
let acc; let ent; let unit;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  orc = await import('../src/orcamento.js');
  bi = await import('../src/bi.js');
  dir = await import('../src/diretoria.js');
  caixa = await import('../src/caixa.js');
  perms = await import('../src/core/permissions.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[1, 1], [2, 1], [3, 1], [4, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  ent = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, active, is_default, created_at, updated_at) VALUES (1, 'SAL Locadora LTDA', 'SAL Cuiabá', '11222333000181', 1, 0, 0, 0)").run().lastInsertRowid);
  unit = Number(db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Unidade Centro', 1, 0, 0)").run().lastInsertRowid);
  const cats = caixa.listCategories(1, admin);
  acc = caixa.createAccount(1, admin, { name: 'Banco', type: 'conta_corrente', opening_balance: '0', opening_date: '2026-01-01' }).id;
  caixa.createMovement(1, admin, { account_id: acc, date: '2026-03-10', amount: '1000', direction: 'entrada', description: 'Locação', category_id: cats.find((c) => c.name === 'Locação').id });
  caixa.createMovement(1, admin, { account_id: acc, date: '2026-03-12', amount: '250', direction: 'saida', description: 'Peças', category_id: cats.find((c) => c.name === 'Peças').id });
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: relFin.user, 3: semRel.user, 4: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/orcamento', orc.orcamentoRouter({ auth }));
  app.use('/api/bi', bi.biRouter({ auth, timers: false }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); });
const get = (user, url) => fetch(base + url, { headers: { 'x-user': String(user) } });
const Q = 'from=2026-01-01&to=2026-12-31';

test('hub: sem ?cabecalho o CSV é o de antes (1ª linha = colunas)', async () => {
  const r = await get(2, `/api/orcamento/relatorios/fluxo_caixa/exportar.csv?${Q}`);
  assert.equal(r.status, 200);
  const t = (await r.text()).replace(/^\ufeff/, '');
  assert.ok(t.startsWith('Mês;Entradas;Saídas;Resultado do mês;Movimentações\r\n'), t.slice(0, 80));
});

test('hub: com ?cabecalho=1 o CSV traz relatório, período, empresa, unidade, quando e quem', async () => {
  const r = await get(2, `/api/orcamento/relatorios/fluxo_caixa/exportar.csv?${Q}&entity_id=${ent}&unit_id=${unit}&cabecalho=1`);
  assert.equal(r.status, 200);
  const linhas = (await r.text()).replace(/^\ufeff/, '').split('\r\n');
  assert.match(linhas[0], /^Relatório;Fluxo de caixa realizado/);
  assert.equal(linhas[1], 'Período;01/01/2026 a 31/12/2026');
  assert.match(linhas[2], /^Empresa;SAL Cuiabá · 11\.222\.333\/0001-81$/);
  assert.equal(linhas[3], 'Unidade;Unidade Centro');
  assert.match(linhas[4], /^Gerado em;.+\(Cuiabá\)$/);
  assert.equal(linhas[5], 'Gerado por;U2');
  assert.equal(linhas[6], '');
  assert.equal(linhas[7], 'Mês;Entradas;Saídas;Resultado do mês;Movimentações');
  // XLSX também aceita (zip válido)
  const x = await get(2, `/api/orcamento/relatorios/fluxo_caixa/exportar.xlsx?${Q}&cabecalho=1`);
  assert.equal(x.status, 200);
  assert.equal(Buffer.from(await x.arrayBuffer()).subarray(0, 2).toString(), 'PK');
});

test('hub: permissões e isolamento continuam (403 sem relatorios.ver; empresa/unidade de outra empresa recusadas)', async () => {
  assert.equal((await get(3, `/api/orcamento/relatorios/fluxo_caixa/exportar.csv?${Q}&cabecalho=1`)).status, 403);
  const r = await get(4, `/api/orcamento/relatorios/fluxo_caixa/exportar.csv?${Q}&entity_id=${ent}&cabecalho=1`);
  assert.ok([400, 404].includes(r.status), `status ${r.status}`);
  // unidade de outra empresa não vaza o nome
  const u = await get(4, `/api/orcamento/relatorios/fluxo_caixa/exportar.csv?${Q}&unit_id=${unit}&cabecalho=1`);
  if (u.status === 200) assert.ok(!(await u.text()).includes('Unidade Centro'));
  assert.equal(perms.can(lion, 'relatorios.ver'), false);
  assert.throws(() => orc.reportFile(1, lion, 'fluxo_caixa', 'csv', { from: '2026-01-01', to: '2026-12-31', cabecalho: '1' }));
});

test('orçado × realizado: cabeçalho com versão, base, tipo e centro de custo', async () => {
  const b = orc.createBudget(1, admin, { year: 2026, name: 'Plano 2026' });
  const r = await get(1, `/api/orcamento/versoes/${b.id}/comparativo.csv?basis=caixa&month=3&kind=despesa&cabecalho=1`);
  assert.equal(r.status, 200);
  const t = (await r.text()).replace(/^\ufeff/, '');
  assert.match(t, /^Relatório;Orçado × realizado\r\nPeríodo;mar\/2026 e acumulado do ano\r\nEmpresa;Grupo todo\r\nUnidade;Todas\r\nVersão;2026 · v1 · Plano 2026/i);
  assert.match(t, /Base;[^\r]+\r\nTipo;Só despesas\r\nCentro de custo;Todos\r\n/);
  const sem = (await (await get(1, `/api/orcamento/versoes/${b.id}/comparativo.csv?basis=caixa&month=3`)).text()).replace(/^\ufeff/, '');
  assert.ok(sem.startsWith('Tipo;Categoria;'));
  assert.equal((await get(4, `/api/orcamento/versoes/${b.id}/comparativo.csv?cabecalho=1`)).status, 404);
});

test('indicadores do BI e painel da diretoria aceitam o mesmo cabeçalho', async () => {
  const sem = bi.indicatorsFile(1, admin, 'csv', { from: '2026-03-01', to: '2026-03-31' }).body.replace(/^\ufeff/, '');
  assert.ok(sem.startsWith('Bloco;Indicador;'));
  const com = bi.indicatorsFile(1, admin, 'csv', { from: '2026-03-01', to: '2026-03-31', entity_id: String(ent), cabecalho: '1' }).body.replace(/^\ufeff/, '');
  assert.match(com, /^Relatório;Indicadores da locadora \(comparativo\)\r\nPeríodo;01\/03\/2026 a 31\/03\/2026\r\nEmpresa;SAL Cuiabá/);
  assert.match(com, /\r\nComparado com;/);
  assert.equal((await get(3, '/api/bi/indicadores.csv?cabecalho=1')).status, 403);
  const d = dir.exportFile(1, admin, 'csv', { periodo: 'mes', mes: '2026-03', cabecalho: '1' }).body.replace(/^\ufeff/, '');
  assert.match(d, /^Relatório;Painel da diretoria\r\nPeríodo;[^\r]+\r\nEmpresa;[^\r]+\r\nUnidade;[^\r]+\r\n/);
  const d0 = dir.exportFile(1, admin, 'csv', { periodo: 'mes', mes: '2026-03' }).body.replace(/^\ufeff/, '');
  assert.ok(!d0.startsWith('Relatório;'));
  assert.throws(() => dir.exportFile(1, semRel, 'csv', { periodo: 'mes', mes: '2026-03', cabecalho: '1' }));
});
