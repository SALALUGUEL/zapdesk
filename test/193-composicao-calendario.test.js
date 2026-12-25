// Frente 193 (P-183h) — TRANSPARÊNCIA da tarifa por calendário: a composição do preço (diária base, acréscimo de
// calendário por faixa, total) aparece onde o preço é mostrado — resposta da cotação, pedido de reserva, PDF/e-mail da
// reserva, texto do Lion e "Minhas reservas" do site. Nada do valor calculado muda: a mesma cotação tem o mesmo total
// de antes e a composição soma EXATAMENTE o total, em centavos. Dados fictícios.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-193-composicao-'));

let db, P, cat, res, pay, R175, routes, M, server, base;
const admin = { type: 'user', user: { id: 1, name: 'Admin', role: 'admin', company_id: 1 } };
const DOC = '52998224725';
const ts = (iso, h = '10:00') => Math.floor(Date.parse(`${iso}T${h}:00-04:00`) / 1000); // horário de Cuiabá
const quote = (ini, fim, extra = {}) => cat.quoteFromCatalog(1, { model_id: M.id, start_at: ts(ini), end_at: ts(fim), km_package: '100', ...extra });
const soma = (c) => c.linhas.reduce((s, l) => s + l.cents, 0);

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  P = await import('../src/lion/pricing.js');
  cat = await import('../src/lion/catalog.js');
  res = await import('../src/lion/reservations.js');
  pay = await import('../src/lion/payments.js');
  R175 = await import('../src/reservas-175.js');
  routes = await import('../src/lion/routes.js');
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (1, 'Admin', 'admin193', 'x', 'admin', 1)").run();
  const c = db.prepare('SELECT id FROM vehicle_categories WHERE company_id = 1 ORDER BY id LIMIT 1').get().id;
  const mid = cat.saveModel(1, null, { category_id: c, brand: 'Marca', model: 'Ficticio 193', daily_cents: 14990, market_value_cents: 7000000, units: 9 });
  cat.saveKmPrices(1, c, mid, { 1: 0, 100: 2000, 300: 4000, 1000: 6000 });
  M = db.prepare('SELECT * FROM vehicle_models WHERE id = ?').get(mid);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const auth = (req, _res, next) => { req.user = admin.user; next(); };
  app.use('/api/lion', routes.lionRouter ? routes.lionRouter({ auth }) : routes.default({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

test('o valor calculado não mudou: mesma cotação, mesmo total de antes (valores fixos conferidos à mão)', () => {
  // sexta a segunda (12 a 15/03/2027): 3 diárias de R$ 149,90; sábado e domingo +15% = 2249 centavos cada (meio para cima)
  const q = quote('2027-03-12', '2027-03-15');
  assert.equal(q.rental.baseCents, 44970);
  assert.equal(q.rental.calendar.cents, 4498);
  assert.equal(q.rental.cents, 49468);
  assert.equal(q.km.cents, 6000);
  assert.equal(q.discount.pct, 4); assert.equal(q.discount.cents, Math.floor((49468 + 6000) * 4 / 100 + 0.5));
  assert.equal(q.totalCents, 49468 + 6000 - 2219);
  assert.equal(q.composicao, undefined, 'a composição não entra na proposta gravada (o hash da proposta continua o mesmo)');
  // dias úteis sem feriado: exatamente a tabela
  const util = quote('2027-03-09', '2027-03-11');
  assert.equal(util.totalCents, cat.quoteFromCatalog(1, { model_id: M.id, days: 2, km_package: '100' }).totalCents);
});

test('composição soma exatamente o total (centavos) em vários períodos, com proteção e adicional', () => {
  const prot = db.prepare('SELECT code FROM protection_plans WHERE company_id = 1 AND active = 1 ORDER BY id LIMIT 1').get()?.code;
  const fee = db.prepare('SELECT code FROM fee_types WHERE company_id = 1 AND active = 1 ORDER BY id LIMIT 1').get()?.code;
  const casos = [
    ['2027-03-09', '2027-03-11', {}],                                   // sem acréscimo
    ['2027-03-12', '2027-03-15', {}],                                   // fim de semana
    ['2026-12-23', '2027-01-07', {}],                                   // Natal e final de ano (50%) + dias comuns depois de 05/01
    ['2027-02-04', '2027-02-12', { km_package: '300' }],                // Carnaval de 2027 (06 a 10/02)
    ['2027-03-24', '2027-03-30', prot ? { protection: prot } : {}],     // Semana Santa de 2027 (25 a 28/03)
    ['2027-04-19', '2027-04-23', fee ? { fees: [{ code: fee, qty: 2 }] } : {}], // Tiradentes (25%) numa quarta-feira
    ['2027-04-30', '2027-05-03', { ...(prot ? { protection: prot } : {}), ...(fee ? { fees: [{ code: fee, qty: 1 }] } : {}) }], // feriado no sábado: vale o maior (25%), sem somar
  ];
  for (const [ini, fim, extra] of casos) {
    const q = quote(ini, fim, extra);
    const c = P.composicaoDaCotacao(q);
    assert.equal(c.confere, true, `${ini}..${fim}`);
    assert.equal(soma(c), q.totalCents, `${ini}..${fim}: as linhas somam o total`);
    assert.equal(c.total_cents, q.totalCents);
    assert.equal(c.diaria_base_cents, 14990);
    assert.equal(c.linhas[0].chave, 'locacao_base'); assert.equal(c.linhas[0].cents, 14990 * q.days);
    assert.match(c.linhas[0].rotulo, /^Diária base R\$\s149,90 × \d+ diárias?$/);
    if (q.rental.calendar) {
      assert.equal(c.calendario.cents, q.rental.calendar.cents);
      assert.equal(c.calendario.faixas.reduce((s, f) => s + f.cents, 0), q.rental.calendar.cents, 'as faixas somam o acréscimo');
      assert.equal(c.calendario.diarias.reduce((s, d) => s + d.acrescimo_cents, 0), q.rental.calendar.cents, 'as diárias somam o acréscimo');
      assert.equal(c.calendario.diarias.reduce((s, d) => s + d.diaria_cents, 0), q.rental.cents, 'diária a diária = locação');
      assert.equal(c.calendario.diarias.length, q.days);
      assert.ok(!/promo/i.test(JSON.stringify(c)), 'texto neutro: nada de "promoção"');
    } else {
      assert.equal(c.calendario, null);
      assert.ok(!c.linhas.some((l) => l.chave === 'acrescimo_calendario'));
    }
  }
  // feriado que cai no sábado (01/05/2027): uma faixa de 25% (Dia do Trabalho) e outra de 15% (domingo) — nunca 40%
  const c = P.composicaoDaCotacao(quote('2027-04-30', '2027-05-03'));
  assert.deepEqual(c.calendario.faixas.map((f) => [f.nome, f.pct, f.diarias]), [['Dia do Trabalho', 25, 1], ['Fim de semana', 15, 1]]);
  assert.deepEqual(c.calendario.faixas.map((f) => f.datas), [['2027-05-01'], ['2027-05-02']]);
  assert.match(c.calendario.aviso, /^O período inclui acréscimo de calendário sobre a diária base: Dia do Trabalho \+25% em 1 diária \(01\/05\); Fim de semana \+15% em 1 diária \(02\/05\)\./);
});

test('API da cotação (painel) devolve a composição junto, sem mudar a cotação', async () => {
  const body = { model_id: M.id, start_at: ts('2027-03-12'), end_at: ts('2027-03-15'), km_package: '100' };
  const r = await fetch(`${base}/api/lion/quote`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal(r.status, 200);
  const j = await r.json();
  const direto = cat.quoteFromCatalog(1, body);
  assert.equal(j.totalCents, direto.totalCents);
  const { composicao, ...semComposicao } = j;
  assert.deepEqual(semComposicao, JSON.parse(JSON.stringify(direto)), 'o resto da resposta é a cotação de sempre');
  assert.equal(soma(composicao), j.totalCents);
  assert.equal(composicao.calendario.faixas[0].nome, 'Fim de semana');
  // sem acréscimo: composição sem a parte de calendário
  const u = await (await fetch(`${base}/api/lion/quote`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, start_at: ts('2027-03-09'), end_at: ts('2027-03-11') }) })).json();
  assert.equal(u.composicao.calendario, null); assert.equal(soma(u.composicao), u.totalCents);
});

test('pedido de reserva, PDF/e-mail da reserva, proposta do WhatsApp e "Minhas reservas" do site mostram a composição', () => {
  const r = res.createRequest(1, admin, { customer_name: 'Cliente Ficticio', customer_doc: DOC, customer_phone: '65999990000', model_id: M.id, start_at: ts('2027-03-12'), end_at: ts('2027-03-15'), km_package: '100' });
  const d = res.requestDetail(1, r.id);
  assert.equal(d.quote.composicao, undefined, 'proposta gravada sem chave nova');
  assert.equal(soma(d.composicao), d.total_cents);
  assert.equal(d.composicao.calendario.cents, 4498);
  // hash da proposta: recalcular com a mesma entrada não cria versão nova
  assert.equal(res.quoteHash(d.input, cat.quoteFromCatalog(1, d.input)), d.quote_hash);

  // PDF e e-mail da reserva (mesmas linhas): locação aberta em diária base + acréscimo, e a soma fecha com o total
  const s = R175.reservationSummary(1, admin, r.id);
  const rot = s.lines.map(([k]) => k);
  assert.ok(rot.includes('Locação (diária base R$ 149,90 × 3)'), rot.join(' | '));
  assert.ok(rot.includes('Acréscimo de calendário — Fim de semana +15% em 2 diária(s)'), rot.join(' | '));
  const cents = (v) => Math.round(Number(String(v).replace(/[^\d,-]/g, '').replace(',', '.')) * 100) * (/^−/.test(v) ? -1 : 1);
  assert.equal(s.lines.filter(([, v]) => /\d/.test(v)).reduce((t, [, v]) => t + cents(v), 0), d.total_cents, 'linhas do PDF somam o total');

  // proposta enviada pelo WhatsApp: diária base, linha do acréscimo e a frase fixa
  const txt = routes.proposalText(d);
  assert.match(txt, /Locação \(diária base R\$\s149,90 × 3\): R\$\s449,70/);
  assert.match(txt, /Acréscimo de calendário \(Fim de semana \+15% em 2 diária\(s\)\): R\$\s44,98/);
  assert.match(txt, /_O período inclui acréscimo de calendário sobre a diária base: Fim de semana \+15% em 2 diárias \(13\/03, 14\/03\)\. Total do acréscimo: R\$\s44,98, já somado no valor acima\._/);
  assert.ok(!/promo/i.test(txt));

  // site (Minha conta › Minhas reservas): o cliente vê por que o valor é esse
  const m = pay.minhasReservas(1, { audience: 'cliente', doc: DOC }).list.find((x) => x.code === r.code);
  assert.equal(m.total_cents, d.total_cents);
  assert.deepEqual(m.calendario, { diaria_base_cents: 14990, dias: 3, cents: 4498, faixas: [{ nome: 'Fim de semana', pct: 15, diarias: 2, datas: ['2027-03-13', '2027-03-14'], cents: 4498 }] });
  assert.deepEqual(Object.keys(m.calendario).sort(), ['cents', 'diaria_base_cents', 'dias', 'faixas'], 'só o que é do próprio pedido');
  // pedido sem acréscimo: nada novo na resposta do site
  const r2 = res.createRequest(1, admin, { customer_name: 'Cliente Ficticio', customer_doc: DOC, customer_phone: '65999990000', model_id: M.id, start_at: ts('2027-03-09'), end_at: ts('2027-03-11'), km_package: '100' });
  const m2 = pay.minhasReservas(1, { audience: 'cliente', doc: DOC }).list.find((x) => x.code === r2.code);
  assert.equal(m2.calendario, undefined);
  assert.ok(!/calendário/.test(routes.proposalText(res.requestDetail(1, r2.id))));
});

test('Lion: texto fixo avisa do acréscimo de período (sem IA); painel e site mostram a linha', () => {
  const agent = fs.readFileSync(path.resolve('src/lion/agent.js'), 'utf8');
  assert.match(agent, /calendarAviso193\(q\)/);
  assert.match(agent, /Os valores já incluem o acréscimo de calendário das diárias em fim de semana, feriado ou data comemorativa/);
  assert.match(agent, /q\.rental\.calendar \? \{ calendar: true \} : \{\}/);
  assert.equal(P.calendarAviso193(quote('2027-03-09', '2027-03-11')), null, 'sem acréscimo, sem frase');
  assert.match(fs.readFileSync(path.resolve('public/app.js'), 'utf8'), /calendarioLinhas193\(q\.rental\.calendar\)/);
  assert.match(fs.readFileSync(path.resolve('public/frente183.js'), 'utf8'), /window\.calendarioLinhas193 = /);
});

// O site é publicado à parte e NÃO entra na imagem do servidor (o Dockerfile copia só src/, public/ e test/):
// dentro da imagem este teste é pulado — sem isso o build falharia e a versão nova não entraria no ar.
const SITE_193 = path.resolve('site-aluguenasal/html');
test('site: Minhas reservas explica o acréscimo de calendário e a versão dos arquivos sobe junto', { skip: fs.existsSync(SITE_193) ? false : 'site fora da imagem' }, () => {
  const portal = fs.readFileSync(path.resolve('site-aluguenasal/html/assets/js/portal.js'), 'utf8');
  assert.match(portal, /O período inclui acréscimo de calendário/);
  assert.ok(!/promo[cç]/i.test(portal.split('fin-comp')[1].slice(0, 600)));
  // o site é publicado à parte: a versão do arquivo sobe junto nas páginas que o carregam
  for (const f of ['minha-conta.html', 'cliente.html', 'acompanhar.html', 'fornecedores.html']) {
    const html = fs.readFileSync(path.resolve('site-aluguenasal/html', f), 'utf8');
    assert.match(html, /assets\/js\/portal\.js\?v=20261225a/); /* 224: portal.js mudou (unidade no plural) */ assert.match(html, /assets\/css\/site\.css\?v=20261222b/);
  }
});
