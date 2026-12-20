// Frente 135 — UX dos módulos Comercial (RENT), Clientes (CRM), Licitações (TENDER), Marketing, Solicitações, Disparos
// e Licenciados. Confere: o CSS/JS da frente está ligado à página com cache-busting; as telas reformadas não usam
// mais alert/confirm/prompt do navegador; a busca de cliente do Cotar respeita permissão e empresa; e o pedido feito
// com os dados de um cliente já cadastrado reaproveita o CADASTRO CENTRAL (não cria cliente repetido).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { subir, ok, negado, DAY, nowS } from './e2e-servidor.js';
import { LION_ALLOWED } from '../src/core/permissions.js';

const ler = (f) => fs.readFileSync(f, 'utf8');
const REFORMADOS = ['rent', 'precificacao', 'contratos-extra', 'crm360', 'crm-relacionamento', 'marketing', 'marketing-crescimento', 'licitacoes-tender', 'licenciamento', 'portais', 'comercial-ux'];
const NATIVO = /(^|[^\w.$])(alert|confirm|prompt)\(/;

test('página: comercial.css logo depois do ds.css e comercial-ux.js antes do flow-editor.js, com cache-busting', () => {
  const html = ler('public/index.html');
  const iDs = html.indexOf('href="/css/ds.css"');
  const iCx = html.indexOf('href="/css/comercial.css"');
  assert.ok(iDs > 0 && iCx > iDs, 'comercial.css carregado depois do ds.css');
  assert.ok(!/<link[^>]+>\s*$/.test(html.slice(iDs, iCx).split('\n').slice(1, -1).join('\n')), 'nenhuma outra folha entre as duas');
  const iUx = html.indexOf('src="/comercial-ux.js"');
  assert.ok(iUx > 0 && iUx < html.indexOf('src="/flow-editor.js"'), 'comercial-ux.js antes do flow-editor.js');
  const srv = ler('src/server.js');
  assert.match(srv, /\.replace\('href="\/css\/comercial\.css"', `href="\/css\/comercial\.css\?v=\$\{BUILD\}"`\)/);
  assert.match(srv, /\.replace\('src="\/comercial-ux\.js"', `src="\/comercial-ux\.js\?v=\$\{BUILD\}"`\)/);
});

test('padrão visual: comercial.css não redefine componentes .ds-* nem usa diálogo nativo nas telas reformadas', () => {
  const css = ler('public/css/comercial.css');
  for (const linha of css.split('\n')) assert.ok(!/^\s*\.ds-[\w-]+\s*[{,]/.test(linha), `comercial.css não pode criar variação global de componente: ${linha}`);
  for (const f of REFORMADOS) {
    const src = ler(`public/${f}.js`);
    src.split('\n').forEach((l, i) => { if (!/^\s*\/\//.test(l)) assert.ok(!NATIVO.test(l), `public/${f}.js:${i + 1} ainda usa diálogo nativo: ${l.trim().slice(0, 120)}`); });
    const r = spawnSync(process.execPath, ['--check', `public/${f}.js`], { encoding: 'utf8' });
    assert.equal(r.status, 0, `node --check public/${f}.js: ${r.stderr}`);
  }
  // região do CRM no app.js (lista, ficha, funil e lembretes)
  const app = ler('public/app.js');
  const crm = app.slice(app.indexOf('// ===================== CRM: clientes, funil e lembretes'), app.indexOf('// ===================== LION DOCS'));
  assert.ok(crm.length > 1000);
  crm.split('\n').forEach((l) => assert.ok(!NATIVO.test(l), `CRM (app.js) ainda usa diálogo nativo: ${l.trim().slice(0, 120)}`));
  assert.match(crm, /window\.cxFichaAbas\?\.\(d\)/, 'a ficha do cliente chama a organização em abas');
});

let S, adm, vendedor, atendente, outra;
before(async () => {
  S = await subir('f135');
  S.empresa(2, 'Outra Locadora 135');
  S.user('vend135', { perms: ['reservas.ver', 'reservas.criar', 'crm.ver', 'crm.editar'] });
  S.user('atend135', { perms: ['reservas.ver', 'reservas.criar'] });
  S.user('outra135', { role: 'admin', company: 2 });
  adm = await S.login('admin', 'admin123');
  vendedor = await S.login('vend135');
  atendente = await S.login('atend135');
  outra = await S.login('outra135');
});
after(() => S?.stop());

test('servidor entrega comercial.css e comercial-ux.js e a página aponta para eles com ?v=', async () => {
  const home = await fetch(S.base + '/');
  const html = await home.text();
  assert.match(html, /href="\/css\/comercial\.css\?v=[^"]+"/);
  assert.match(html, /src="\/comercial-ux\.js\?v=[^"]+"/);
  const css = await fetch(S.base + '/css/comercial.css');
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type') || '', /css/);
  const js = await fetch(S.base + '/comercial-ux.js');
  assert.equal(js.status, 200);
  assert.match(await js.text(), /cxFichaAbas/);
});

test('Cotar › busca no cadastro central: exige login e não enxerga outra empresa', async () => {
  const c = ok(await S.post('/api/crm/customers', { name: 'Cliente Busca 135', doc: '52998224725', phone: '65988881350', email: 'busca135@exemplo.com.br' }, vendedor));
  const achou = ok(await S.get('/api/crm/customers?q=Busca%20135&limit=8', vendedor));
  assert.ok(achou.list.some((x) => x.id === c.id), 'quem tem crm.ver encontra');
  // todo atendente tem "Ver clientes" (AGENT_DEFAULT); sem sessão, nada
  assert.equal((await S.get('/api/crm/customers?q=Busca%20135&limit=8')).status, 401, 'sem login');
  assert.ok(ok(await S.get('/api/crm/customers?q=Busca%20135&limit=8', atendente)).list.some((x) => x.id === c.id), 'atendente padrão também busca');
  const daOutra = await S.get('/api/crm/customers?q=Busca%20135&limit=8', outra);
  if (daOutra.status === 200) assert.ok(!daOutra.body.list.some((x) => x.id === c.id), 'outra empresa não vê o cliente');
  else negado(daOutra, 'outra empresa');
  negado(await S.get(`/api/crm/customers/${c.id}`, outra), 'ficha de cliente de outra empresa');
});

test('cadastro único: pedido com os dados preenchidos pela busca liga ao cliente existente (sem cliente repetido)', async () => {
  const cat = ok(await S.get('/api/lion/catalog', adm));
  const popular = cat.categories.find((x) => x.code === 'popular');
  const model = ok(await S.post('/api/lion/models', { category_id: popular.id, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 2 }, adm)).id;
  ok(await S.put('/api/lion/km-prices', { category_id: popular.id, model_id: 0, prices: { 1: 0, 100: 2000, 300: 4000, 1000: 7000 } }, adm));
  const c = ok(await S.post('/api/crm/customers', { name: 'Cliente Único 135', doc: '11144477735', phone: '65988881351' }, vendedor));
  const antes = ok(await S.get('/api/crm/customers?limit=1000', adm)).list.length;
  const T0 = Math.floor((nowS() + 7 * DAY) / 3600) * 3600;
  // exatamente o que a busca escreve nos campos do Cotar: telefone e CPF formatados
  const r = ok(await S.post('/api/lion/reservations', { model_id: model, start_at: T0, end_at: T0 + 2 * DAY, km_package: '300', protection: 'prata', customer_name: 'Cliente Único 135', customer_phone: '(65) 98888-1351', customer_doc: '111.444.777-35' }, vendedor));
  const ficha = ok(await S.get(`/api/crm/customers/${c.id}`, vendedor));
  assert.ok(ficha.reservations.some((x) => x.id === r.id), 'o pedido aparece na ficha do cliente já cadastrado');
  assert.equal(ok(await S.get('/api/crm/customers?limit=1000', adm)).list.length, antes, 'nenhum cliente novo foi criado');
});

test('Lion continua sem operações humanas (a frente só mexeu na apresentação)', () => {
  for (const p of ['reservas.aprovar', 'contratos.emitir', 'crm.editar', 'locacoes.fechar', 'precos.aprovar']) assert.ok(!LION_ALLOWED.includes(p), `Lion não pode ter ${p}`);
});
