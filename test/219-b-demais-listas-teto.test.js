// Frente 219 — fecha P-215a: as DEMAIS listas de tela com teto passam a dizer quantos registros o filtro tem
// ({ list, total, limite, cortada }, os mesmos nomes da frente 215), sem mudar o que já vinha em `list`:
//   recibos, lançamentos contábeis, abastecimentos, pedágios, Fleet (contratos master, contratos, rascunhos de fatura,
//   medições), governança (ações, reuniões, obrigações), qualidade (não conformidades, conclusões, treinamentos externos),
//   RH (colaboradores, férias e afastamentos, solicitações), jurídico (processos, custos, contratos com terceiros,
//   notificações), patrimônio (bens, movimentações) e compras (itens, movimentações, requisições).
// Defeitos que falhavam antes: abastecimentos e pedágios cortavam 1.000 da empresa antes do filtro de unidade (pessoa
// restrita via menos do que existe dela); a planilha dos contratos do Fleet parava nos 1.000 da tela.
// Servidor de verdade (127.0.0.1), HTTP com cookie; as linhas em volume entram direto no banco (fictícias). Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { subir, ok, nowS, isoDay, DAY } from './e2e-servidor.js';

let S, adm, restrito, semNada;
let ent, unA, unB, carroA, carroB;
const t = nowS();
const hoje = isoDay(t);
const banco = (f) => { const d = S.dbx(); try { return f(d); } finally { d.close(); } };
const corte = (r) => [r.list.length, r.total, r.limite, r.cortada];
const baixar = async (url, cookie) => { const r = await fetch(S.base + url, { headers: { cookie, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36' } }); return { status: r.status, texto: await r.text() }; };

/**
 * Insere `n` linhas fictícias em `tabela`: as colunas obrigatórias sem valor padrão recebem um valor neutro pelo tipo
 * (número 1, texto 'x', datas de hoje); `fixos(i)` informa as colunas que importam para a lista. Devolve os ids.
 */
function encher(d, tabela, n, fixos = () => ({})) {
  const cols = d.prepare(`PRAGMA table_info(${tabela})`).all();
  assert.ok(cols.length, `tabela ${tabela} não existe`);
  const nomes = new Set(cols.map((c) => c.name));
  const neutro = (c) => (/_at$/.test(c.name) ? t : /date|_due$/.test(c.name) ? hoje : /INT|REAL|NUM/i.test(c.type) ? 1 : 'x');
  const ids = [];
  d.transaction(() => {
    for (let i = 1; i <= n; i++) {
      const v = { ...(nomes.has('company_id') ? { company_id: 1 } : {}), ...fixos(i) };
      for (const c of cols) if (c.notnull && c.dflt_value == null && !c.pk && !(c.name in v)) v[c.name] = neutro(c);
      const k = Object.keys(v);
      for (const nome of k) assert.ok(nomes.has(nome), `${tabela} não tem a coluna ${nome}`);
      ids.push(Number(d.prepare(`INSERT INTO ${tabela} (${k.join(', ')}) VALUES (${k.map(() => '?').join(', ')})`).run(...k.map((x) => v[x])).lastInsertRowid));
    }
  })();
  return ids;
}
/** A lista em `url` devolve `teto` linhas e avisa que o filtro tem `total`. */
async function cortada(url, teto, total, msg) {
  const r = ok(await S.get(url, adm), 200, msg);
  assert.deepEqual(corte(r), [teto, total, teto, true], `${msg}: ${url}`);
  return r;
}
async function inteira(url, n, teto, msg) {
  const r = ok(await S.get(url, adm), 200, msg);
  assert.deepEqual(corte(r), [n, n, teto, false], `${msg}: ${url}`);
  return r;
}

before(async () => {
  S = await subir('219-b');
  const idR = S.user('restrito219b', { perms: ['frota.ver', 'combustivel.ver'] });
  S.user('semnada219b', { perms: ['crm.ver'] });
  S.empresa(2, 'Outra Locadora 219');
  banco((d) => {
    ent = d.prepare('SELECT id FROM legal_entities WHERE company_id = 1 ORDER BY id LIMIT 1').pluck().get()
      ?? d.prepare("INSERT INTO legal_entities (company_id, razao, cnpj, created_at, updated_at) VALUES (1, 'Locadora Exemplo Ltda', '11222333000181', ?, ?)").run(t, t).lastInsertRowid;
    const un = d.prepare('INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, ?, ?, 1, ?, ?)');
    unA = un.run('Unidade A', 'UA', t, t).lastInsertRowid; unB = un.run('Unidade B', 'UB', t, t).lastInsertRowid;
    d.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (?, ?)').run(idR, unA);
    d.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (?, 1, 1, ?)').run(idR, t);
    const car = d.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, status, unit_id, created_at, updated_at) VALUES (1, ?, 'Fiat', 'Mobi', 'disponivel', ?, ?, ?)");
    carroA = car.run('AAA1A11', unA, t, t).lastInsertRowid; carroB = car.run('BBB2B22', unB, t, t).lastInsertRowid;
  });
  adm = await S.login('admin', 'admin123');
  restrito = await S.login('restrito219b');
  semNada = await S.login('semnada219b');
});
after(async () => { await S?.stop(); });

test('219 (P-215a): comTeto, levarTeto e tetoDe — a contagem viaja com a lista sem aparecer no JSON', async () => {
  const { modulosNoMesmoBanco } = await import('./e2e-servidor.js');
  await modulosNoMesmoBanco(S.dataDir);
  const { comTeto, levarTeto, tetoDe, comLista } = await import('../src/core/lista-teto.js');
  banco((d) => encher(d, 'units', 12, (i) => ({ name: `Unidade de teste ${i}`, code: `T${i}`, active: 0 })));
  const sql = "SELECT id, name FROM units WHERE company_id = ? AND code LIKE 'T%' ORDER BY id";
  const cinco = comTeto(sql, [1], 5);
  assert.equal(cinco.length, 5);
  assert.deepEqual(tetoDe(cinco), { total: 12, limite: 5, cortada: true });
  assert.equal(JSON.stringify(cinco), JSON.stringify([...cinco]), 'a contagem não aparece no JSON da lista');
  assert.deepEqual(Object.keys(cinco), ['0', '1', '2', '3', '4']);
  assert.deepEqual(tetoDe(comTeto(sql, [1], 12)), { total: 12, limite: 12, cortada: false }, 'exatamente o teto: nada cortado');
  assert.deepEqual(tetoDe(comTeto(sql, [1], 50)), { total: 12, limite: 50, cortada: false });
  assert.deepEqual(tetoDe(comTeto(sql, [1], 0)), { total: 12, limite: null, cortada: false }, 'teto 0 = todas (exportação)');
  assert.deepEqual(tetoDe(cinco.map((x) => x.id)), {}, '.map cria outra lista: sem levarTeto, não leva a contagem');
  assert.deepEqual(tetoDe(levarTeto(cinco, cinco.map((x) => x.id))), { total: 12, limite: 5, cortada: true });
  assert.deepEqual(tetoDe(levarTeto(cinco, cinco.filter((x, i) => i < 2))), { total: null, limite: 5, cortada: true }, 'filtrada depois do banco e cortada: sem total');
  const todas = comTeto(sql, [1], 50);
  assert.deepEqual(tetoDe(levarTeto(todas, todas.filter((x, i) => i < 2))), { total: 2, limite: 50, cortada: false }, 'filtrada depois do banco, sem corte: o total é o que sobrou');
  assert.deepEqual(comLista([1, 2]), { list: [1, 2] }, 'lista comum: a resposta fica como era');
  assert.deepEqual(Object.keys(comLista(cinco, { extra: 1 })), ['list', 'total', 'limite', 'cortada', 'extra']);
});

test('219 (P-215a): Recibos e Lançamentos contábeis — total do filtro, procura em todos e procura sem acento nos recibos', async () => {
  banco((d) => {
    encher(d, 'receipts', 502, (i) => ({ entity_id: ent, number: 1000 + i, payer_name: `Pagador Fictício ${i}`, description: 'Locação fictícia', paid_at: '2026-06-10', amount_cents: 10000, status: 'emitido' }));
    encher(d, 'receipts', 1, () => ({ entity_id: ent, number: 1, payer_name: 'Zulmira Conceição Antiga', description: 'Locação antiga', paid_at: '2020-01-05', amount_cents: 10000, status: 'emitido' }));
    encher(d, 'receipts', 3, (i) => ({ company_id: 2, entity_id: ent, number: 5000 + i, payer_name: 'De outra empresa', paid_at: '2026-06-10', status: 'emitido' }));
    encher(d, 'acc_entries', 502, (i) => ({ entity_id: ent, number: 1000 + i, date: '2026-06-10', history: `Lançamento fictício ${i}`, status: 'lancado', origin: 'manual' }));
    encher(d, 'acc_entries', 1, () => ({ entity_id: ent, number: 1, date: '2020-01-05', history: 'Lançamento antigo da Zulmira', status: 'lancado', origin: 'manual' }));
    encher(d, 'acc_entries', 3, (i) => ({ company_id: 2, entity_id: ent, number: 9000 + i, date: '2026-06-10', history: 'De outra empresa', status: 'lancado', origin: 'manual' }));
  });
  const r = await cortada('/api/faturamento/recibos', 500, 503, 'recibos');
  assert.ok(!r.list.some((x) => x.payer_name.startsWith('Zulmira')), 'o mais antigo ficou além dos 500');
  await inteira('/api/faturamento/recibos?q=zulmira', 1, 500, 'a procura olha todos os recibos');
  await inteira('/api/faturamento/recibos?q=conceicao', 1, 500, 'recibos: procura sem acento');
  await inteira(`/api/faturamento/recibos?q=${encodeURIComponent('CONCEIÇÃO')}`, 1, 500, 'recibos: maiúsculas com acento');
  await inteira('/api/faturamento/recibos?from=2020-01-01&to=2020-12-31', 1, 500, 'recibos: período');
  assert.equal((await S.get('/api/faturamento/recibos', semNada)).status, 403);

  const l = await cortada('/api/contabil/lancamentos', 500, 503, 'lançamentos');
  assert.ok(!l.list.some((x) => x.history.includes('Zulmira')));
  await inteira('/api/contabil/lancamentos?q=zulmira', 1, 500, 'a procura olha todos os lançamentos');
  await inteira('/api/contabil/lancamentos?from=2020-01-01&to=2020-12-31', 1, 500, 'lançamentos: período');
  assert.equal((await S.get('/api/contabil/lancamentos', semNada)).status, 403);
});

test('219 (P-215a e P-215b): Abastecimentos e Pedágios — total do filtro; a pessoa restrita vê todos os da unidade dela (antes: cortava 1.000 da empresa primeiro)', async () => {
  const de = isoDay(t - 20 * DAY);
  banco((d) => {
    encher(d, 'fleet_fuelings', 1002, (i) => ({ vehicle_id: carroB, plate: 'BBB2B22', date: hoje, km: 1000 + i, liters_milli: 30000, amount_cents: 15000, station: 'Posto B', status: 'ativo' }));
    encher(d, 'fleet_fuelings', 30, (i) => ({ vehicle_id: carroA, plate: 'AAA1A11', date: isoDay(t - 10 * DAY), km: 1000 + i, liters_milli: 30000, amount_cents: 15000, station: i === 1 ? 'Posto São João' : 'Posto A', status: 'ativo' }));
    encher(d, 'fleet_tolls', 1002, () => ({ vehicle_id: carroB, plate: 'BBB2B22', date: hoje, plaza: 'Praça B', amount_cents: 900, charge: 'empresa', status: 'ativo' }));
    encher(d, 'fleet_tolls', 30, (i) => ({ vehicle_id: carroA, plate: 'AAA1A11', date: isoDay(t - 10 * DAY), plaza: i === 1 ? 'Praça Várzea Grande' : 'Praça A', amount_cents: 900, charge: 'empresa', status: 'ativo' }));
  });
  const f = `de=${de}&ate=${hoje}`;
  const a = await cortada(`/api/combustivel/abastecimentos?${f}`, 1000, 1032, 'abastecimentos');
  assert.ok(a.totals && a.from, 'o resto da resposta continua igual');
  await inteira(`/api/combustivel/abastecimentos?${f}&q=AAA1A11`, 30, 1000, 'abastecimentos: procura pela placa olha todos');
  await inteira(`/api/combustivel/abastecimentos?${f}&q=${encodeURIComponent('sao joao')}`, 1, 1000, 'abastecimentos: posto sem acento');
  const p = await cortada(`/api/combustivel/pedagios?${f}`, 1000, 1032, 'pedágios');
  assert.ok(p.totals && p.from);
  await inteira(`/api/combustivel/pedagios?${f}&q=AAA1A11`, 30, 1000, 'pedágios: procura pela placa olha todos');
  await inteira(`/api/combustivel/pedagios?${f}&q=${encodeURIComponent('varzea')}`, 1, 1000, 'pedágios: praça sem acento');
  // restrito à unidade A — ANTES: [0, undefined, undefined, undefined] (os 1.000 mais recentes eram todos da unidade B)
  for (const url of [`/api/combustivel/abastecimentos?${f}`, `/api/combustivel/pedagios?${f}`]) {
    const r = ok(await S.get(url, restrito), 200, url);
    assert.deepEqual(corte(r), [30, 30, 1000, false], `restrito: ${url}`);
    assert.ok(r.list.every((x) => x.plate === 'AAA1A11'), 'nada da outra unidade');
    assert.deepEqual(corte(ok(await S.get(`${url}&q=BBB2B22`, restrito))), [0, 0, 1000, false], 'a procura não acha nem conta a outra unidade');
  }
});

test('219 (P-215a): Fleet — contratos master, contratos, rascunhos de fatura e medições; a planilha dos contratos leva todos', async () => {
  let masters;
  banco((d) => {
    masters = encher(d, 'fm_masters', 502, (i) => ({ number: i, description: `Master fictício ${i}`, customer_name: `Cliente Fleet ${i}`, customer_doc: '11222333000181', entity_id: ent, kind: 'fleet', status: 'ativo', deleted_at: null }));
    encher(d, 'fm_contracts', 1003, (i) => ({ master_id: masters[0], seq: i, plate: 'AAA1A11', status: 'encerrado' }));
    encher(d, 'fm_billings', 503, (i) => ({ master_id: masters[0], number: i, status: 'rascunho', kind: 'mensal', customer_name: 'Cliente Fleet 1' }));
    encher(d, 'fm_measurements', 503, (i) => ({ master_id: masters[0], number: i, status: 'rascunho' }));
  });
  await cortada('/api/fleet-master/masters', 500, 502, 'contratos master');
  await inteira(`/api/fleet-master/masters?q=${encodeURIComponent('Master fictício 77')}`, 1, 500, 'a procura olha todos os contratos master');
  await cortada('/api/fleet-master/contratos', 1000, 1003, 'contratos do Fleet');
  await inteira('/api/fleet-master/contratos?status=aberto', 0, 1000, 'filtro de situação');
  await cortada('/api/fleet-master/faturas?status=rascunho', 500, 503, 'rascunhos de fatura do Fleet');
  await cortada('/api/fleet-master/medicoes', 500, 503, 'medições');
  const csv = await baixar('/api/fleet-master/contratos.csv', adm);
  assert.equal(csv.status, 200);
  assert.equal(csv.texto.trim().split('\n').length, 1004, 'cabeçalho + os 1.003 contratos (antes: 1.000, sem aviso)');
  assert.equal((await S.get('/api/fleet-master/contratos', semNada)).status, 403);
});

test('219 (P-215a): Governança, Qualidade, RH, Jurídico, Patrimônio e Compras — cada lista informa o total do filtro', async () => {
  banco((d) => {
    encher(d, 'gov_actions', 1003, (i) => ({ number: i, what: `Ação fictícia ${i}`, status: 'aberta', origin: 'avulsa', due_date: hoje, who_id: 1 }));
    encher(d, 'gov_meetings', 503, (i) => ({ number: i, title: `Reunião fictícia ${i}`, kind: 'diretoria', date: hoje, status: 'agendada' }));
    encher(d, 'gov_obligations', 1003, (i) => ({ title: `Obrigação fictícia ${i}`, due_date: hoje, status: 'pendente', category: 'outro' }));
    encher(d, 'qa_nonconformities', 1003, (i) => ({ title: `Não conformidade fictícia ${i}`, status: 'aberta', origin: 'interna', severity: 'baixa' }));
    const mat = encher(d, 'qa_materials', 1, () => ({ title: 'Material fictício', version: 1, status: 'publicado' }))[0];
    encher(d, 'qa_completions', 1003, () => ({ user_id: 1, material_id: mat, material_version: 1, passed: 1, acknowledged: 1, completed_at: t }));
    encher(d, 'qa_external', 1003, (i) => ({ person_name: `Pessoa ${i}`, title: 'Curso fictício', done_at: hoje, status: 'ativo', user_id: 1 }));
    const emp = encher(d, 'hr_employees', 2003, (i) => ({ name: `Colaborador Fictício ${i}`, status: 'ativo', bond: 'clt', admission_date: '2024-01-10', unit_id: null }));
    encher(d, 'hr_leaves', 1003, () => ({ employee_id: emp[0], kind: 'ferias', status: 'aprovada', start_date: hoje, end_date: hoje, days: 1 }));
    encher(d, 'hr_requests', 503, () => ({ employee_id: emp[0], kind: 'ferias', status: 'pendente' }));
    const caso = encher(d, 'legal_cases', 2003, (i) => ({ number: i, subject: `Processo fictício ${i}`, kind: 'civel', status: 'ativo', entity_id: ent }))[0];
    encher(d, 'legal_costs', 2003, () => ({ case_id: caso, kind: 'custas', direction: 'pagar', amount_cents: 1000, date: hoje, status: 'registrado' }));
    encher(d, 'legal_third_contracts', 2003, (i) => ({ number: i, counterparty: `Fornecedor ${i}`, object: 'Serviço fictício', kind: 'servico', status: 'vigente', start_date: '2025-01-01' }));
    encher(d, 'legal_notices', 1003, (i) => ({ number: i, doc: '52998224725', name: 'Devedor fictício', entries_json: '[]', total_cents: 1000, html: '<p>x</p>', sha256: 'x', status: 'rascunho' }));
    const bem = encher(d, 'pat_assets', 1003, (i) => ({ number: i, description: `Bem fictício ${i}`, status: 'em_uso', acquired_at: '2025-01-10', acquisition_cents: 100000 }))[0];
    encher(d, 'pat_movements', 503, () => ({ asset_id: bem, kind: 'transferencia', date: hoje }));
    const local = encher(d, 'stock_locations', 1, () => ({ name: 'Almoxarifado fictício' }))[0];
    const itens = encher(d, 'stock_items', 2003, (i) => ({ code: `IT${i}`, description: `Item fictício ${String(i).padStart(4, '0')}`, category: 'peca', unit: 'un', location_id: local, archived_at: null }));
    encher(d, 'stock_movements', 503, () => ({ item_id: itens[0], location_id: local, kind: 'entrada', date: hoje, qty_milli: 1000 }));
    encher(d, 'purchases', 503, (i) => ({ number: i, title: `Compra fictícia ${i}`, status: 'aberta', created_by: 1 }));
  });
  await cortada('/api/governanca/acoes?status=abertas', 1000, 1003, 'ações');
  await cortada('/api/governanca/reunioes', 500, 503, 'reuniões');
  const obr = ok(await S.get('/api/governanca/obrigacoes?status=pendentes', adm));
  assert.deepEqual(corte(obr), [1000, 1003, 1000, true], 'obrigações');
  assert.ok(Array.isArray(obr.cadastro), 'o resto da resposta continua igual');
  await cortada('/api/qualidade/ncs?status=abertas', 1000, 1003, 'não conformidades');
  await cortada('/api/qualidade/registros', 1000, 1003, 'conclusões');
  await cortada('/api/qualidade/externos', 1000, 1003, 'treinamentos externos');
  await inteira(`/api/qualidade/externos?q=${encodeURIComponent('Pessoa 777')}`, 1, 1000, 'externos: a procura olha todos');
  await cortada('/api/rh/colaboradores', 2000, 2003, 'colaboradores');
  await inteira(`/api/rh/colaboradores?q=${encodeURIComponent('Colaborador Fictício 1999')}`, 1, 2000, 'colaboradores: a procura olha todos');
  const fer = await cortada('/api/rh/ferias', 1000, 1003, 'férias e afastamentos');
  assert.ok(Array.isArray(fer.alerts));
  const sol = await cortada('/api/rh/solicitacoes?status=pendente', 500, 503, 'solicitações do RH');
  assert.ok(sol.kinds && sol.status);
  await cortada('/api/juridico/processos', 2000, 2003, 'processos');
  await inteira(`/api/juridico/processos?q=${encodeURIComponent('Processo fictício 1999')}`, 1, 2000, 'processos: a procura olha todos');
  const custos = await cortada('/api/juridico/custos', 2000, 2003, 'custos do jurídico');
  assert.ok(custos.totals);
  await cortada('/api/juridico/contratos-terceiros', 2000, 2003, 'contratos com terceiros');
  await inteira(`/api/juridico/contratos-terceiros?q=${encodeURIComponent('Fornecedor 1999')}`, 1, 2000, 'contratos com terceiros: a procura olha todos');
  await cortada('/api/juridico/notificacoes', 1000, 1003, 'notificações');
  await cortada('/api/patrimonio/bens', 1000, 1003, 'bens');
  await inteira(`/api/patrimonio/bens?q=${encodeURIComponent('Bem fictício 3')}&status=todos`, 111, 1000, 'bens: a procura olha todos (3, 30–39, 300–399)');
  await cortada('/api/patrimonio/movimentacoes', 500, 503, 'movimentações do patrimônio');
  await cortada('/api/compras/itens', 2000, 2003, 'itens do estoque');
  await inteira(`/api/compras/itens?q=${encodeURIComponent('Item fictício 2003')}`, 1, 2000, 'itens: a procura olha todos');
  await cortada('/api/compras/movimentos', 500, 503, 'movimentações do estoque');
  await cortada('/api/compras/pedidos?status=abertas', 500, 503, 'requisições de compra');
  await inteira(`/api/compras/pedidos?status=abertas&q=${encodeURIComponent('Compra fictícia 503')}`, 1, 500, 'compras: a procura olha todas');
  // quem não gerencia a governança só vê as ações em que é o responsável: nenhuma destas — nem na lista, nem na contagem
  assert.deepEqual(corte(ok(await S.get('/api/governanca/acoes?status=abertas', semNada))), [0, 0, 1000, false]);
  for (const url of ['/api/qualidade/ncs', '/api/rh/colaboradores', '/api/juridico/processos', '/api/patrimonio/bens', '/api/compras/pedidos'])
    assert.equal((await S.get(url, semNada)).status, 403, `sem permissão: ${url}`);
});

test('219 (P-215a): as telas mostram o aviso pelo mesmo ajudante da 215', { skip: !fs.existsSync(new URL('../public/app.js', import.meta.url)) }, () => {
  const ler = (f) => fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
  const esperado = {
    'faturamento.js': ["'recibos'"], 'contabilidade.js': ["'lançamentos'"], 'combustivel.js': ["'abastecimentos'", "'pedágios'"],
    'fleet-master.js': ["'contratos master'", "'contratos'", "'faturas do Fleet'", "'medições'"], 'governanca.js': ["'ações'", "'reuniões'", "'obrigações cadastradas'"],
    'qualidade.js': ["'treinamentos externos'", "'conclusões'", "'não conformidades'"], 'rh.js': ["'colaboradores'", "'férias e afastamentos'"], 'rh-pessoal.js': ["'solicitações'"],
    'juridico.js': ["'processos'", "'custos'"], 'juridico-gestao.js': ["'contratos'", "'notificações'"], 'patrimonio.js': ["'bens'", "'movimentações'"],
    'compras.js': ["'itens'", "'movimentações'", "'compras'"],
  };
  for (const [arq, nomes] of Object.entries(esperado)) {
    const txt = ler(arq);
    for (const nome of nomes) assert.match(txt, new RegExp(`avisoTeto(Html)?\\?\\.\\([^\\n]{1,160}, ${nome}, '`), `${arq}: aviso de ${nome}`);
  }
});
