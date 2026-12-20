// 134 — UX da Frota / Manutenção / Compras / Estoque / Patrimônio (docs/UX-PADRAO.md).
// Confere: frota.css carregado com cache-busting; os módulos não usam mais alert/confirm/prompt do navegador
// (usam dsToast/dsConfirm/dsPrompt de public/ds.js); sintaxe dos arquivos tocados; e os dados do quadro de
// 📊 Disponibilidade (montado com GET /api/frota/veiculos): permissão, isolamento entre empresas, escopo de unidade
// e coerência com o resumo. O quadro é só leitura; o Lion não tem acesso à frota.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-134-'));
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const MODULOS = ['frota-cuidados', 'frota-gestao', 'manutencao', 'combustivel', 'sinistros', 'assistencia', 'compras', 'suprimentos', 'estoque-avancado', 'patrimonio'];

let db, f, perms, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const frotista = U(2, 'agent', 1, '["frota.ver"]');
const semFrota = U(3, 'agent', 1, '[]');
const outra = U(4, 'admin', 2);
const restrito = U(5, 'agent', 1, '["frota.ver"]');

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  f = await import('../src/frota/store.js');
  perms = await import('../src/core/permissions.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [admin, frotista, semFrota, outra, restrito]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(a.user.id, a.user.name, `u${a.user.id}`, a.user.role, a.user.company_id, a.user.permissions);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (5, 1, 1, 0)').run(); // restrito sem unidade
  const a = f.createVehicle(1, admin, { plate: 'QUX1A34', brand: 'Fiat', model: 'Mobi', km: 1000 });
  const b = f.createVehicle(1, admin, { plate: 'QUX2B34', brand: 'Renault', model: 'Kwid', km: 2000 });
  f.createVehicle(1, admin, { plate: 'QUX3C34', brand: 'VW', model: 'Polo', km: 3000 });
  f.startUse(1, admin, b.id, { kind: 'locacao', customer_name: 'Cliente 134', start_date: f.today() });
  f.updateVehicle(1, admin, a.id, { status: 'manutencao' });
  f.createVehicle(2, outra, { plate: 'QUX9Z99', brand: 'Outra', model: 'Empresa', km: 1 });
  const express = (await import('express')).default;
  const { frotaRouter } = await import('../src/frota/routes.js');
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: frotista.user, 3: semFrota.user, 4: outra.user, 5: restrito.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/frota', frotaRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const get = async (url, user) => { const r = await fetch(base + url, { headers: { 'x-user': String(user) } }); return { status: r.status, body: await r.json().catch(() => ({})) }; };

test('frota.css carregado depois do ds.css e com cache-busting no servidor', () => {
  const html = read('public/index.html');
  const iDs = html.indexOf('href="/css/ds.css"'), iFr = html.indexOf('href="/css/frota.css"');
  assert.ok(iDs > 0 && iFr > iDs, 'frota.css depois do ds.css'); // outras frentes também carregam a sua folha logo depois do ds.css
  assert.match(read('src/server.js'), /\.replace\('href="\/css\/frota\.css"', `href="\/css\/frota\.css\?v=\$\{BUILD\}"`\)/);
  const css = read('public/css/frota.css');
  assert.ok(css.includes('[data-theme="dark"]'), 'tem ajustes do modo escuro');
  assert.ok(css.includes('min-height: 40px'), 'toque mínimo de 40px no celular');
});

test('módulos da frente não usam alert/confirm/prompt do navegador (usam o padrão de public/ds.js)', () => {
  for (const m of MODULOS) {
    const src = read(`public/${m}.js`).replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(src, /(?<![\w.$])(alert|confirm|prompt)\(/, `${m}.js ainda usa diálogo nativo`);
  }
  // bloco da frota em app.js: ficha do veículo e lista
  const app = read('public/app.js');
  const frota = app.slice(app.indexOf('// ============================================================== 🚗 Frota'), app.indexOf('// ---------------------------------------------------------------- cadastrar / editar veículo'));
  assert.doesNotMatch(frota, /(?<![\w.$])(alert|confirm|prompt)\(/);
  assert.ok(frota.includes('dsEmpty(') && frota.includes('dsError(') && frota.includes('dsConfirm('));
  assert.ok(frota.includes('data-fr-vtab'), 'ficha em abas');
  assert.ok(read('public/frota-gestao.js').includes('data-fpane="frDisp"'), 'aba 📊 Disponibilidade');
});

test('arquivos tocados passam no node --check', () => {
  for (const m of [...MODULOS, 'app']) execFileSync(process.execPath, ['--check', path.join(ROOT, 'public', `${m}.js`)]);
});

test('quadro de disponibilidade: dados batem com o resumo; permissão, isolamento e escopo de unidade', async () => {
  const lista = await get('/api/frota/veiculos', 2);
  assert.equal(lista.status, 200);
  const plates = lista.body.list.map((v) => v.plate).sort();
  assert.deepEqual(plates, ['QUX1A34', 'QUX2B34', 'QUX3C34'], 'só os carros da empresa 1');
  const by = (s) => lista.body.list.filter((v) => v.status === s).length;
  const resumo = await get('/api/frota/resumo', 2);
  assert.deepEqual([by('disponivel'), by('locado'), by('manutencao')], [resumo.body.disponivel, resumo.body.locado, resumo.body.manutencao]);
  assert.deepEqual([by('disponivel'), by('locado'), by('manutencao')], [1, 1, 1]);
  assert.equal(lista.body.list.find((v) => v.plate === 'QUX2B34').with.customer_name, 'Cliente 134', 'com quem está (chip do quadro)');
  assert.equal((await get('/api/frota/veiculos', 99)).status, 401, 'sem login não vê o quadro');
  assert.deepEqual((await get('/api/frota/veiculos', 4)).body.list.map((v) => v.plate), ['QUX9Z99'], 'outra empresa só vê os dela');
  assert.deepEqual((await get('/api/frota/veiculos', 5)).body.list, [], 'restrito sem unidade não vê carro nenhum');
});

test('o Lion não acessa nem altera a frota', () => {
  const lion = { type: 'lion' };
  for (const p of ['frota.ver', 'frota.editar', 'manutencao.editar', 'compras.aprovar']) assert.equal(perms.can(lion, p), false, p);
});
