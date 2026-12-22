// Frente 183 — TARIFA POR CALENDÁRIO (decisão do dono de 22/12/2026): acréscimo percentual por diária em fim de semana,
// feriado e data comemorativa. Padrão do dono nasce LIGADO por empresa (15% / 25% / 50%), editável pelo administrador;
// cada diária recebe o MAIOR percentual do dia (nunca soma); desligada, o preço é idêntico ao de tabela; não vale para
// Tarifa Acordo, tarifa semanal/mensal, contrato master nem reservas/propostas já emitidas; só pessoa com a permissão
// altera (o Lion só lê o preço); cada mudança fica na auditoria. Dados fictícios.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-183-tarifa-'));

let db, T, P, cat, loc, perms, ten, server, base, M;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const atendente = U(2);
const comPerm = U(3, 'agent', 1, '["precos.calendario"]');
const outra = U(5, 'admin', 2);
const lion = { type: 'lion' };
const ts = (iso, h = '10:00') => Math.floor(Date.parse(`${iso}T${h}:00-04:00`) / 1000); // horário de Cuiabá
const quote = (ini, fim, extra = {}) => cat.quoteFromCatalog(1, { model_id: M.id, start_at: ts(ini), end_at: ts(fim), km_package: '100', ...extra });
const acoes = (cid = 1) => db.prepare("SELECT action FROM audit_log WHERE company_id = ? AND action LIKE 'tarifa_calendario.%' ORDER BY id").pluck().all(cid);

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  T = await import('../src/tarifa-calendario-183.js');
  P = await import('../src/lion/pricing.js');
  cat = await import('../src/lion/catalog.js');
  loc = await import('../src/rent/locacoes.js');
  perms = await import('../src/core/permissions.js');
  ten = await import('../src/core/tenancy.js');
  const c = db.prepare('SELECT id FROM vehicle_categories WHERE company_id = 1 ORDER BY id LIMIT 1').get().id;
  const mid = cat.saveModel(1, null, { category_id: c, brand: 'Marca', model: 'Ficticio 183', daily_cents: 14990, market_value_cents: 7000000, units: 3 });
  cat.saveKmPrices(1, c, mid, { 1: 0, 100: 2000, 300: 4000, 1000: 6000 });
  M = db.prepare('SELECT * FROM vehicle_models WHERE id = ?').get(mid);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: atendente.user, 3: comPerm.user, 5: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/tarifa-calendario', T.tarifaCalendarioRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/tarifa-calendario`;
});
after(() => server?.close());
const call = async (user, url, opts = {}) => {
  const res = await fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(typeof opts.body === 'string' ? { 'content-type': 'application/json' } : {}) } });
  let body = {}; try { body = await res.json(); } catch { body = {}; }
  return { status: res.status, body };
};
const json = (b) => JSON.stringify(b);

test('Páscoa pelo computus (2027 a 2030) e datas móveis: Carnaval do sábado à quarta de cinzas, Semana Santa da quinta ao domingo', () => {
  assert.deepEqual([2027, 2028, 2029, 2030].map(T.pascoa), ['2027-03-28', '2028-04-16', '2029-04-01', '2030-04-21']);
  const carnaval = { modo: 'movel', movel_de: -50, movel_ate: -46 }; const santa = { modo: 'movel', movel_de: -3, movel_ate: 0 };
  // Carnaval: 2027 = 06/02 (sáb) a 10/02 (quarta de cinzas); 2028 = 26/02 a 01/03; 2029 = 10/02 a 14/02; 2030 = 02/03 a 06/03
  for (const [de, ate] of [['2027-02-06', '2027-02-10'], ['2028-02-26', '2028-03-01'], ['2029-02-10', '2029-02-14'], ['2030-03-02', '2030-03-06']]) {
    assert.equal(T.diaDaSemana(de), 6, `${de} é sábado`); assert.equal(T.diaDaSemana(ate), 3, `${ate} é quarta-feira`);
    assert.ok(T.dataBate(carnaval, de) && T.dataBate(carnaval, ate));
    const antes = new Date(Date.parse(`${de}T12:00:00Z`) - 86400000).toISOString().slice(0, 10); const depois = new Date(Date.parse(`${ate}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);
    assert.ok(!T.dataBate(carnaval, antes) && !T.dataBate(carnaval, depois));
  }
  // Semana Santa: quinta-feira a domingo de Páscoa
  for (const [de, ate] of [['2027-03-25', '2027-03-28'], ['2028-04-13', '2028-04-16'], ['2029-03-29', '2029-04-01'], ['2030-04-18', '2030-04-21']]) {
    assert.equal(T.diaDaSemana(de), 4); assert.equal(T.diaDaSemana(ate), 0);
    assert.ok(T.dataBate(santa, de) && T.dataBate(santa, ate));
    assert.ok(!T.dataBate(santa, new Date(Date.parse(`${de}T12:00:00Z`) - 86400000).toISOString().slice(0, 10)));
  }
});

test('empresa nova nasce com a regra LIGADA e os valores do dono (15% fim de semana, 25% feriados, 50% comemorativas); não sobrescreve quem já tem cadastro', () => {
  const r1 = T.regraDe(1); // empresa que já existia: migração 183_b
  assert.equal(r1.ativo, true); assert.equal(r1.fds_pct_bp, 1500); assert.deepEqual(r1.dias_semana, [0, 6]); assert.equal(r1.origem, 'padrao_dono');
  assert.equal(r1.datas.filter((x) => x.tipo === 'feriado' && x.pct_bp === 2500 && x.repetir === 1).length, 9, '9 feriados nacionais de data fixa');
  assert.deepEqual(r1.datas.filter((x) => x.tipo === 'feriado').map((x) => x.data_inicio.slice(5)).sort(), ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25']);
  const com = r1.datas.filter((x) => x.tipo === 'comemorativa');
  assert.equal(com.length, 3); assert.ok(com.every((x) => x.pct_bp === 5000));
  assert.deepEqual(com.filter((x) => x.modo === 'movel').map((x) => [x.movel_de, x.movel_ate]).sort((a, b) => a[0] - b[0]), [[-50, -46], [-3, 0]]);
  const natal = com.find((x) => x.modo === 'fixa'); assert.equal(natal.data_inicio.slice(5), '12-20'); assert.equal(natal.data_fim.slice(5), '01-05'); assert.equal(natal.repetir, 1);
  // empresa criada DEPOIS da migração: recebe o padrão na primeira leitura
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Licenciada Ficticia', 'lic183', 0)").run();
  assert.equal(db.prepare('SELECT COUNT(*) FROM tarifa_calendario WHERE company_id = 2').pluck().get(), 0);
  const r2 = T.regraDe(2);
  assert.equal(r2.ativo, true); assert.equal(r2.fds_pct_bp, 1500); assert.equal(r2.datas.length, 12);
  assert.deepEqual(acoes(2), ['tarifa_calendario.padrao_dono']);
  // empresa que JÁ tem cadastro (mesmo desligado e sem datas) nunca é sobrescrita
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (3, 'Outra Ficticia', 'out183', 0)").run();
  db.prepare("INSERT INTO tarifa_calendario (company_id, ativo, fds_pct_bp, dias_semana, updated_at) VALUES (3, 0, 700, '5', 1)").run();
  assert.equal(T.garantirPadrao(3), false);
  const r3 = T.regraDe(3);
  assert.equal(r3.ativo, false); assert.equal(r3.fds_pct_bp, 700); assert.deepEqual(r3.dias_semana, [5]); assert.equal(r3.datas.length, 0);
  assert.equal(T.garantirPadrao(1), false, 'idempotente');
  assert.equal(db.prepare('SELECT COUNT(*) FROM tarifa_calendario_datas WHERE company_id = 1').pluck().get(), 12);
});

test('cada diária recebe o MAIOR acréscimo do dia, sem somar: prévia que atravessa sábado + feriado + Natal', async () => {
  // 13/11/2027 (sáb) 15% · 14/11 (dom) 15% · 15/11 (seg, Proclamação da República) 25% · 16/11 (ter) sem acréscimo
  let p = (await call(1, '/previa?retirada=2027-11-13&devolucao=2027-11-17&diaria=150,00')).body;
  assert.deepEqual(p.diarias.map((d) => d.pct), [15, 15, 25, 0]);
  assert.deepEqual(p.diarias.map((d) => d.motivo), ['Fim de semana', 'Fim de semana', 'Proclamação da República', null]);
  assert.deepEqual(p.diarias.map((d) => d.acrescimo_cents), [2250, 2250, 3750, 0]);
  assert.equal(p.acrescimo_cents, 8250); assert.equal(p.locacao_cents, 60000); assert.equal(p.ativo, true); assert.equal(p.aviso, null);
  // 17/12/2027 (sex) nada · 18 (sáb) e 19 (dom) 15% · 20 a 26/12 Natal e final de ano 50% — o dia 25 é sábado, feriado (25%) e Natal (50%): vale só o maior
  p = (await call(1, '/previa?retirada=2027-12-17&devolucao=2027-12-27&diaria=100')).body;
  assert.equal(p.dias, 10);
  assert.deepEqual(p.diarias.map((d) => d.pct), [0, 15, 15, 50, 50, 50, 50, 50, 50, 50]);
  const d25 = p.diarias.find((d) => d.data === '2027-12-25');
  assert.equal(d25.dia_semana, 'Sábado'); assert.equal(d25.pct, 50, 'não soma 15 + 25 + 50'); assert.equal(d25.motivo, 'Natal e final de ano'); assert.equal(d25.acrescimo_cents, 5000);
  assert.equal(p.acrescimo_cents, 2 * 1500 + 7 * 5000);
  // intervalo que vira o ano e data móvel
  assert.equal(T.acrescimoDoDia(T.regraDe(1), '2028-01-05').pctBp, 5000); assert.equal(T.acrescimoDoDia(T.regraDe(1), '2028-01-06').pctBp, 0);
  assert.equal(T.acrescimoDoDia(T.regraDe(1), '2028-02-28').nome, 'Carnaval (sábado à quarta-feira de cinzas)');
  assert.equal(T.acrescimoDoDia(T.regraDe(1), '2028-04-14').pctBp, 5000, 'Sexta-feira Santa dentro da Semana Santa');
  // sem valor de diária: só os percentuais
  p = (await call(1, '/previa?retirada=2027-11-13&devolucao=2027-11-15')).body;
  assert.equal(p.acrescimo_cents, null); assert.deepEqual(p.diarias.map((d) => d.pct), [15, 15]);
  assert.equal((await call(1, '/previa?retirada=2027-11-13&devolucao=2027-11-12')).status, 400);
  assert.equal((await call(1, '/previa?retirada=x&devolucao=2027-11-12')).status, 400);
});

test('cotação (função única do site, do Lion e do painel): acréscimo por diária em centavos, discriminado; fora das datas = preço de tabela', () => {
  // terça a quinta sem feriado: nenhuma chave nova, igual à cotação só por dias
  const semData = cat.quoteFromCatalog(1, { model_id: M.id, days: 2, km_package: '100' });
  const util = quote('2027-03-09', '2027-03-11');
  assert.equal(util.rental.calendar, undefined); assert.equal(util.rental.baseCents, undefined);
  assert.equal(util.totalCents, semData.totalCents); assert.deepEqual(util.rental, semData.rental);
  // sexta a segunda: sex 0, sáb 15%, dom 15% → 14990 × 15% = 2248,5 → 2249 por diária (meio para cima, por diária)
  const q = quote('2027-03-12', '2027-03-15');
  assert.equal(q.days, 3);
  assert.equal(q.rental.calendar.label, 'Acréscimo de calendário');
  assert.deepEqual(q.rental.calendar.dayPctBp, [0, 1500, 1500]);
  assert.deepEqual(q.rental.calendar.dias.map((d) => d.cents), [0, 2249, 2249]);
  assert.deepEqual(q.rental.calendar.dias.map((d) => d.data), ['2027-03-12', '2027-03-13', '2027-03-14']);
  assert.equal(q.rental.calendar.cents, 4498);
  assert.equal(q.rental.baseCents, 14990 * 3); assert.equal(q.rental.cents, 14990 * 3 + 4498);
  // o acréscimo faz parte da locação (entra na base do desconto progressivo, como a diária); o total fecha
  assert.equal(q.discount.baseCents, q.rental.cents + q.km.cents);
  assert.equal(q.totalCents, q.rental.cents + q.km.cents - q.discount.cents);
  const tabela = cat.quoteFromCatalog(1, { model_id: M.id, days: 3, km_package: '100' });
  assert.ok(q.totalCents > tabela.totalCents);
  // mesmo cálculo da prévia e da função pura
  assert.equal(P.calendarSurcharge({ dayPctBp: [0, 1500, 1500] }, 14990, 3).cents, 4498);
  assert.equal(P.calendarSurcharge({ dayPctBp: [0, 0, 0] }, 14990, 3), null);
  assert.equal(P.calendarSurcharge(undefined, 14990, 3), null);
  assert.equal(P.calendarLabel183(q.rental.calendar), 'Fim de semana +15% em 2 diária(s)');
  // cotação sem data de retirada (só dias) não tem como saber o calendário: preço de tabela
  assert.equal(tabela.rental.calendar, undefined);
});

test('desligada pelo administrador: preço idêntico ao de tabela (nem chave nova); religada volta a aplicar; auditoria de cada mudança', () => {
  const ligada = quote('2027-12-24', '2027-12-27');
  assert.ok(ligada.rental.calendar.cents > 0);
  T.salvarConfig(1, admin, { ativo: false });
  const desligada = quote('2027-12-24', '2027-12-27');
  const tabela = cat.quoteFromCatalog(1, { model_id: M.id, days: 3, km_package: '100' });
  assert.equal(desligada.rental.calendar, undefined); assert.equal(desligada.rental.baseCents, undefined);
  assert.equal(desligada.totalCents, tabela.totalCents); assert.deepEqual(desligada.rental, tabela.rental); assert.deepEqual(desligada.discount, tabela.discount);
  // a prévia continua mostrando o que valeria, com o aviso de desligada
  const p = T.previa(1, admin, { retirada: '2027-12-24', devolucao: '2027-12-27' });
  assert.equal(p.ativo, false); assert.match(p.aviso, /DESLIGADA/); assert.deepEqual(p.diarias.map((d) => d.pct), [50, 50, 50]);
  assert.equal(T.verRegra(1, admin).ativo, false);
  T.salvarConfig(1, admin, { ativo: true });
  assert.equal(quote('2027-12-24', '2027-12-27').totalCents, ligada.totalCents);
  assert.deepEqual(acoes(1).slice(-2), ['tarifa_calendario.desligada', 'tarifa_calendario.ligada']);
  const det = JSON.parse(db.prepare("SELECT detail FROM audit_log WHERE company_id = 1 AND action = 'tarifa_calendario.desligada' ORDER BY id DESC LIMIT 1").pluck().get());
  assert.equal(det.antes.ativo, true); assert.equal(det.depois.ativo, false);
  assert.equal(T.regraDe(1).origem, null, 'depois de mexer deixa de ser "padrão do dono"');
});

test('tudo editável: percentual e dias do fim de semana, incluir, alterar, desativar e excluir datas (fixa, intervalo, repetir, móvel), com validação', async () => {
  let r = await call(1, '/config', { method: 'PUT', body: json({ fds_pct: '20,5', dias_semana: [5, 6, 0] }) });
  assert.equal(r.status, 200); assert.equal(r.body.fds_pct, 20.5); assert.deepEqual(r.body.dias_semana, [0, 5, 6]);
  assert.equal(T.acrescimoDoDia(T.regraDe(1), '2027-03-12').pctBp, 2050, 'sexta-feira passou a contar');
  r = await call(1, '/config', { method: 'PUT', body: json({ fds_pct: 15, dias_semana: [0, 6] }) });
  assert.equal(r.body.fds_pct, 15);
  assert.equal((await call(1, '/config', { method: 'PUT', body: json({ fds_pct: -1 }) })).status, 400);
  assert.equal((await call(1, '/config', { method: 'PUT', body: json({ fds_pct: 900 }) })).status, 400);
  assert.equal((await call(1, '/config', { method: 'PUT', body: json({ dias_semana: [7] }) })).status, 400);
  // data única, sem repetir (aniversário da cidade fictícia)
  r = await call(1, '/datas', { method: 'POST', body: json({ nome: 'Aniversário da cidade fictícia', tipo: 'feriado', pct: '30', data_inicio: '2027-04-08' }) });
  assert.equal(r.status, 200);
  const aniv = r.body.datas.find((x) => x.nome === 'Aniversário da cidade fictícia');
  assert.equal(aniv.pct, 30); assert.equal(aniv.repetir, false); assert.equal(aniv.data_fim, '2027-04-08');
  assert.equal(T.acrescimoDoDia(T.regraDe(1), '2027-04-08').pctBp, 3000); assert.equal(T.acrescimoDoDia(T.regraDe(1), '2028-04-08').pctBp, 1500, 'não repete: em 2028 é só o sábado');
  // intervalo que repete todo ano
  r = await call(1, '/datas', { method: 'POST', body: json({ nome: 'Festa fictícia de julho', tipo: 'comemorativa', pct: 40, data_inicio: '2027-07-10', data_fim: '2027-07-12', repetir: true }) });
  assert.equal(T.acrescimoDoDia(T.regraDe(1), '2029-07-11').pctBp, 4000);
  // móvel: Corpus Christi (60 dias depois da Páscoa)
  r = await call(1, '/datas', { method: 'POST', body: json({ nome: 'Corpus Christi', tipo: 'feriado', pct: 25, modo: 'movel', movel_de: 60, movel_ate: 60 }) });
  assert.equal(r.status, 200);
  assert.equal(T.acrescimoDoDia(T.regraDe(1), '2027-05-27').nome, 'Corpus Christi');
  const corpus = r.body.datas.find((x) => x.nome === 'Corpus Christi');
  assert.equal(corpus.proximas.length, 2);
  // alterar percentual e desativar
  r = await call(1, `/datas/${aniv.id}`, { method: 'PUT', body: json({ pct: 35 }) });
  assert.equal(r.body.datas.find((x) => x.id === aniv.id).pct, 35);
  r = await call(1, `/datas/${aniv.id}`, { method: 'PUT', body: json({ ativo: false }) });
  assert.equal(r.body.datas.find((x) => x.id === aniv.id).ativo, false);
  assert.equal(T.acrescimoDoDia(T.regraDe(1), '2027-04-08').pctBp, 0, 'desativada não gera acréscimo (quinta-feira)');
  // excluir
  r = await call(1, `/datas/${corpus.id}`, { method: 'DELETE' });
  assert.equal(r.status, 200); assert.ok(!r.body.datas.some((x) => x.id === corpus.id));
  assert.equal(T.acrescimoDoDia(T.regraDe(1), '2027-05-27').pctBp, 0);
  assert.equal((await call(1, `/datas/${corpus.id}`, { method: 'DELETE' })).status, 404);
  // validações
  for (const b of [{ nome: '', tipo: 'feriado', pct: 10, data_inicio: '2027-01-01' }, { nome: 'Sem data', tipo: 'feriado', pct: 10 }, { nome: 'Tipo errado', tipo: 'x', pct: 10, data_inicio: '2027-01-01' },
    { nome: 'Fim antes', tipo: 'feriado', pct: 10, data_inicio: '2027-05-10', data_fim: '2027-05-01' }, { nome: 'Pct', tipo: 'feriado', pct: 'abc', data_inicio: '2027-01-01' },
    { nome: 'Data ruim', tipo: 'feriado', pct: 10, data_inicio: '2027-02-31' }, { nome: 'Móvel ruim', tipo: 'feriado', pct: 10, modo: 'movel', movel_de: 5, movel_ate: 1 }]) {
    assert.equal((await call(1, '/datas', { method: 'POST', body: json(b) })).status, 400, JSON.stringify(b));
  }
  const a = acoes(1);
  for (const x of ['tarifa_calendario.config', 'tarifa_calendario.data_criada', 'tarifa_calendario.data_alterada', 'tarifa_calendario.data_excluida']) assert.ok(a.includes(x), x);
  const exc = JSON.parse(db.prepare("SELECT detail FROM audit_log WHERE action = 'tarifa_calendario.data_excluida' ORDER BY id DESC LIMIT 1").pluck().get());
  assert.equal(exc.nome, 'Corpus Christi'); assert.equal(exc.pct, 25);
});

test('permissões: só pessoa com precos.calendario (HUMAN_ONLY); atendente 403; Lion nunca altera a regra, só lê o preço; empresas isoladas', async () => {
  assert.ok(perms.HUMAN_ONLY.has('precos.calendario')); assert.ok(perms.PERMISSIONS['precos.calendario']);
  assert.equal(perms.can(lion, 'precos.calendario'), false);
  for (const [m, u, b] of [['GET', '/', null], ['PUT', '/config', { ativo: false }], ['POST', '/datas', { nome: 'X fictício', tipo: 'feriado', pct: 10, data_inicio: '2027-01-02' }], ['GET', '/previa?retirada=2027-01-01&devolucao=2027-01-03', null]]) {
    assert.equal((await call(2, u, { method: m, ...(b ? { body: json(b) } : {}) })).status, 403, `${m} ${u}`);
  }
  assert.equal((await call(9, '/')).status, 401);
  assert.deepEqual((await call(2, '/posso')).body, { pode: false }); assert.deepEqual((await call(3, '/posso')).body, { pode: true });
  assert.equal((await call(3, '/config', { method: 'PUT', body: json({ fds_pct: 15 }) })).status, 200, 'quem recebeu a permissão altera');
  for (const fn of [() => T.salvarConfig(1, lion, { ativo: false }), () => T.criarData(1, lion, { nome: 'Lion', tipo: 'feriado', pct: 99, data_inicio: '2027-01-02' }), () => T.excluirData(1, lion, 1), () => T.verRegra(1, lion), () => T.previa(1, lion, {})]) {
    assert.throws(fn, (e) => e instanceof perms.PermissionError);
  }
  assert.equal(T.regraDe(1).ativo, true, 'nada mudou');
  // o Lion cota pelo mesmo cálculo (lê o preço com o acréscimo)
  const res = await import('../src/lion/reservations.js');
  const ql = res.quote(1, lion, { model_id: M.id, start_at: ts('2027-03-12'), end_at: ts('2027-03-15'), km_package: '100' });
  assert.equal(ql.totalCents, quote('2027-03-12', '2027-03-15').totalCents); assert.equal(ql.rental.calendar.cents, 4498);
  // empresa 2: regra própria; não enxerga nem mexe nas datas da empresa 1
  const id1 = db.prepare('SELECT id FROM tarifa_calendario_datas WHERE company_id = 1 LIMIT 1').pluck().get();
  assert.equal((await call(5, `/datas/${id1}`, { method: 'PUT', body: json({ pct: 1 }) })).status, 404);
  assert.equal((await call(5, `/datas/${id1}`, { method: 'DELETE' })).status, 404);
  const v2 = (await call(5, '/')).body;
  assert.ok(v2.datas.every((x) => db.prepare('SELECT company_id FROM tarifa_calendario_datas WHERE id = ?').pluck().get(x.id) === 2));
  await call(5, '/config', { method: 'PUT', body: json({ ativo: false }) });
  assert.equal(T.regraDe(2).ativo, false); assert.equal(T.regraDe(1).ativo, true, 'desligar na empresa 2 não desliga a 1');
});

test('não se aplica a Tarifa Acordo (preço negociado), nem à tarifa semanal/mensal, nem ao contrato master', () => {
  // Tarifa Acordo: o gancho de acordo devolve a diária combinada → sem acréscimo de calendário
  const gancho = () => ({ dailyCents: 12000, maxDiscountPct: 62, agreement: { identifier: 'ACORDO-FICTICIO', mode: 'fixo' } });
  cat.quoteRateHooks.push(gancho);
  try {
    const q = quote('2027-12-24', '2027-12-27');
    assert.equal(q.agreement.identifier, 'ACORDO-FICTICIO'); assert.equal(q.rental.calendar, undefined); assert.equal(q.rental.cents, 12000 * 3);
  } finally { cat.quoteRateHooks.splice(cat.quoteRateHooks.indexOf(gancho), 1); }
  // tarifa semanal ligada: 7+ diárias usam o preço do período, sem acréscimo; abaixo disso a diária recebe o acréscimo
  db.prepare('UPDATE vehicle_models SET weekly_cents = 90000 WHERE id = ?').run(M.id);
  ten.setCompanySetting(1, 'rent_tarifa_periodo', '1');
  try {
    const semana = quote('2027-12-20', '2027-12-27');
    assert.equal(semana.rental.tier, 'semanal'); assert.equal(semana.rental.calendar, undefined); assert.equal(semana.rental.cents, 90000);
    const curta = quote('2027-12-24', '2027-12-27');
    assert.equal(curta.rental.tier, 'diaria'); assert.ok(curta.rental.calendar.cents > 0);
  } finally { ten.setCompanySetting(1, 'rent_tarifa_periodo', '0'); db.prepare('UPDATE vehicle_models SET weekly_cents = NULL WHERE id = ?').run(M.id); }
  // contrato master (Fleet): cálculo próprio, sem nenhuma ligação com a regra de calendário
  for (const f of ['calc.js', 'store.js']) assert.ok(!/tarifa-calendario|calendarSurcharge|calendarioDaCotacao/.test(fs.readFileSync(path.resolve('src/fleet-master', f), 'utf8')), f);
});

test('reserva aprovada / proposta emitida não muda: o cálculo congelado usa os % da proposta; só as diárias A MAIS da prorrogação seguem a regra de agora', () => {
  const q = quote('2027-03-12', '2027-03-15'); // sex, sáb, dom → 4498 de acréscimo
  const ctx = { startAt: ts('2027-03-12'), categoryId: M.category_id };
  assert.equal(loc.frozenTotal(1, q, 3, ctx).totalCents, q.totalCents, 'o total congelado bate com a proposta');
  const semAcrescimo = quote('2027-03-09', '2027-03-11'); // proposta emitida sem acréscimo (ter, qua)
  const ctx2 = { startAt: ts('2027-03-09'), categoryId: M.category_id };
  // a regra muda depois (fim de semana 100% e todos os dias): as propostas já emitidas continuam com o valor delas
  T.salvarConfig(1, admin, { fds_pct: 100, dias_semana: [0, 1, 2, 3, 4, 5, 6] });
  assert.equal(loc.frozenTotal(1, q, 3, ctx).totalCents, q.totalCents);
  assert.equal(loc.frozenTotal(1, semAcrescimo, 2, ctx2).totalCents, semAcrescimo.totalCents);
  // regra desligada: idem
  T.salvarConfig(1, admin, { ativo: false, fds_pct: 15, dias_semana: [0, 6] });
  assert.equal(loc.frozenTotal(1, q, 3, ctx).totalCents, q.totalCents);
  assert.equal(loc.frozenTotal(1, q, 3, ctx).calendar.cents, 4498);
  // prorrogação com a regra desligada: diárias novas sem acréscimo; ligada: a diária nova de sábado recebe os 15%
  const semRegra = loc.frozenTotal(1, semAcrescimo, 5, ctx2); // ter, qua + qui, sex, sáb
  assert.equal(semRegra.calendar, undefined);
  T.salvarConfig(1, admin, { ativo: true });
  const comRegra = loc.frozenTotal(1, semAcrescimo, 5, ctx2);
  assert.deepEqual(comRegra.calendar.dayPctBp, [0, 0, 0, 0, 1500]);
  assert.equal(comRegra.calendar.cents, 2249);
  // devolução antecipada antes do fim de semana: o acréscimo das diárias não usadas sai da conta
  assert.equal(loc.frozenTotal(1, q, 1, ctx).calendar, undefined);
});

test('proposta e texto da cotação mostram a linha "Acréscimo de calendário"', async () => {
  const q = quote('2027-03-12', '2027-03-15');
  const src = fs.readFileSync(path.resolve('src/contracts/store.js'), 'utf8');
  assert.match(src, /Acréscimo de calendário \(\$\{calendarLabel183\(q\.rental\.calendar\)\}\)/);
  assert.match(src, /q\.rental\.season \|\| q\.rental\.calendar \? q\.rental\.baseCents : q\.rental\.cents/);
  for (const f of ['src/lion/agent.js', 'src/lion/routes.js']) assert.match(fs.readFileSync(path.resolve(f), 'utf8'), /Acréscimo de calendário \(/);
  assert.match(fs.readFileSync(path.resolve('public/app.js'), 'utf8'), /Acréscimo de calendário/);
  assert.equal(q.rental.cents - q.rental.calendar.cents, q.rental.baseCents, 'locação de tabela + acréscimo = locação');
});
