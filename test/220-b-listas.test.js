// Frente 220 — fecha P-219b, P-219c e P-219d:
//   P-219b  Fleet › Medições e Rascunhos e faturas e Governança › Reuniões ganham procura e período no servidor (a lista
//           para nas 500 mais recentes e a tela não tinha como chegar às demais). O formato da resposta não muda.
//   P-219c  Abastecimentos, Pedágios e Custos do jurídico: com a lista cortada, os totais do alto vêm do banco (mesma
//           consulta, mesmo filtro, mesmo escopo de unidade) — antes somavam só as linhas da tela.
//   P-219d  procura sem acento nas listas de RH, jurídico, patrimônio, compras, Fleet, lançamentos contábeis e
//           treinamentos externos; número, placa e CPF/CNPJ continuam achando.
// Servidor de verdade (127.0.0.1), HTTP com cookie; as linhas em volume entram direto no banco (fictícias). Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { subir, ok, nowS, isoDay, DAY } from './e2e-servidor.js';

let S, adm, restrito, semNada;
let ent, unA, unB, carroA, carroB;
const t = nowS();
const hoje = isoDay(t);
const banco = (f) => { const d = S.dbx(); try { return f(d); } finally { d.close(); } };
const corte = (r) => [r.list.length, r.total, r.limite, r.cortada];
const u = encodeURIComponent;

/** Insere `n` linhas fictícias em `tabela` (mesmo ajudante do teste 219-b): colunas obrigatórias sem padrão recebem valor neutro. */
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
/** A procura/filtro em `url` devolve exatamente `n` linhas, sem corte (olhou todos os registros, não só os da tela). */
async function acha(url, n, teto, msg, cookie = adm) {
  const r = ok(await S.get(url, cookie), 200, `${msg}: ${url}`);
  if (teto == null) assert.equal((Array.isArray(r) ? r : r.list).length, n, `${msg}: ${url}`); // lista sem teto informado (resposta como sempre foi)
  else assert.deepEqual(corte(r), [n, n, teto, false], `${msg}: ${url}`);
  return r;
}

before(async () => {
  S = await subir('220-b');
  const idR = S.user('restrito220b', { perms: ['frota.ver', 'combustivel.ver'] });
  S.user('semnada220b', { perms: ['crm.ver'] });
  S.empresa(2, 'Outra Locadora 220');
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
  restrito = await S.login('restrito220b');
  semNada = await S.login('semnada220b');
});
after(async () => { await S?.stop(); });

// ------------------------------------------------------------------------------------------------ P-219b
test('220 (P-219b): Fleet › Rascunhos e faturas e Medições — procura e período no servidor chegam ao que ficou além das 500', async () => {
  banco((d) => {
    const m1 = encher(d, 'fm_masters', 1, () => ({ number: 7001, description: 'Master de volume', customer_name: 'Cliente Fleet Volume', customer_doc: '11222333000181', entity_id: ent, kind: 'fleet', status: 'ativo', deleted_at: null, unit_id: null }))[0];
    const m2 = encher(d, 'fm_masters', 1, () => ({ number: 7002, description: 'Master antigo', customer_name: 'Construtora Paraíso Conceição', customer_doc: '04252011000110', entity_id: ent, kind: 'fleet', status: 'ativo', deleted_at: null, unit_id: null }))[0];
    const m3 = encher(d, 'fm_masters', 1, () => ({ company_id: 2, number: 7002, description: 'De outra empresa', customer_name: 'Construtora Paraíso Conceição', customer_doc: '04252011000110', entity_id: ent, kind: 'fleet', status: 'ativo', deleted_at: null, unit_id: null }))[0];
    // os antigos entram PRIMEIRO (id menor): ficam além das 500 mais recentes
    encher(d, 'fm_billings', 1, () => ({ master_id: m2, number: 31, status: 'rascunho', kind: 'renovacao', doc_type: 'fatura', customer_name: 'Construtora Paraíso Conceição', customer_doc: '04252011000110', plate: 'QWE4R56', issue_date: '2020-03-01', due_date: '2020-03-10' }));
    encher(d, 'fm_measurements', 1, () => ({ master_id: m2, number: 41, status: 'gerada', period_from: '2020-03-01', period_to: '2020-03-31', lines_json: '[]', total_cents: 1000 }));
    encher(d, 'fm_billings', 1, () => ({ company_id: 2, master_id: m3, number: 31, status: 'rascunho', kind: 'renovacao', doc_type: 'fatura', customer_name: 'Construtora Paraíso Conceição', customer_doc: '04252011000110', plate: 'QWE4R56', issue_date: '2020-03-01', due_date: '2020-03-10' }));
    encher(d, 'fm_measurements', 1, () => ({ company_id: 2, master_id: m3, number: 41, status: 'gerada', period_from: '2020-03-01', period_to: '2020-03-31', lines_json: '[]', total_cents: 1000 }));
    encher(d, 'fm_billings', 503, (i) => ({ master_id: m1, number: 1000 + i, status: 'rascunho', kind: 'renovacao', doc_type: 'fatura', customer_name: 'Cliente Fleet Volume', customer_doc: '11222333000181', plate: 'AAA1A11', issue_date: '2026-06-01', due_date: '2026-06-10' }));
    encher(d, 'fm_measurements', 503, (i) => ({ master_id: m1, number: 1000 + i, status: 'gerada', period_from: '2026-06-01', period_to: '2026-06-30', lines_json: '[]', total_cents: 1000 }));
  });
  const F = '/api/fleet-master/faturas?status=rascunho';
  const todas = ok(await S.get(F, adm));
  assert.deepEqual(corte(todas), [500, 504, 500, true], 'sem filtro: cortada, como antes');
  assert.ok(!todas.list.some((x) => x.number === 31), 'o rascunho antigo ficou além das 500');
  const r = await acha(`${F}&q=conceicao`, 1, 500, 'rascunhos: nome do cliente sem acento');
  assert.equal(r.list[0].number, 31);
  assert.deepEqual(Object.keys(r.list[0]).sort(), Object.keys(todas.list[0]).sort(), 'a linha tem os mesmos campos de antes');
  assert.deepEqual(Object.keys(r), Object.keys(todas), 'a resposta tem as mesmas chaves');
  await acha(`${F}&q=${u('PARAÍSO')}`, 1, 500, 'rascunhos: maiúsculas com acento');
  await acha(`${F}&q=31`, 1, 500, 'rascunhos: pelo número do rascunho');
  await acha(`${F}&q=7002`, 1, 500, 'rascunhos: pelo número do master');
  await acha(`${F}&q=${u('qwe-4r56')}`, 1, 500, 'rascunhos: pela placa');
  await acha(`${F}&q=${u('04.252.011/0001-10')}`, 1, 500, 'rascunhos: pelo CNPJ');
  await acha(`${F}&de=2020-01-01&ate=2020-12-31`, 1, 500, 'rascunhos: vencimento de/até');
  await acha(`${F}&de=2020-04-01&ate=2020-12-31`, 0, 500, 'rascunhos: fora do período');
  await acha(`${F}&q=${u('ninguém com este nome')}`, 0, 500, 'rascunhos: procura sem resultado');
  assert.deepEqual(corte(ok(await S.get(`${F}&de=${u("x' OR 1=1 --")}`, adm))), [500, 504, 500, true], 'data inválida é ignorada');

  const M = '/api/fleet-master/medicoes';
  const med = ok(await S.get(M, adm));
  assert.deepEqual(corte(med), [500, 504, 500, true]);
  const m = await acha(`${M}?q=paraiso`, 1, 500, 'medições: nome do cliente sem acento');
  assert.equal(m.list[0].number, 41);
  assert.deepEqual(Object.keys(m.list[0]).sort(), Object.keys(med.list[0]).sort());
  await acha(`${M}?q=41`, 1, 500, 'medições: pelo número');
  await acha(`${M}?q=7002`, 1, 500, 'medições: pelo número do master');
  await acha(`${M}?q=${u('04252011000110')}`, 1, 500, 'medições: pelo CNPJ do cliente');
  await acha(`${M}?de=2020-03-15&ate=2020-03-20`, 1, 500, 'medições: período que toca o da medição');
  await acha(`${M}?de=2020-04-01&ate=2020-04-30`, 0, 500, 'medições: fora do período');
  await acha(`${M}?status=gerada&q=paraiso`, 1, 500, 'medições: situação + procura');
  for (const url of [F, M, `${M}?q=paraiso`]) assert.equal((await S.get(url, semNada)).status, 403, `sem permissão: ${url}`);
});

test('220 (P-219b): Governança › Reuniões — procura (título sem acento, número) e período pela data', async () => {
  banco((d) => {
    encher(d, 'gov_meetings', 503, (i) => ({ number: i, title: `Reunião fictícia ${i}`, kind: 'diretoria', date: hoje, status: 'agendada' }));
    encher(d, 'gov_meetings', 1, () => ({ number: 9001, title: 'Assembléia de Sócios — eleição', kind: 'socios', date: '2020-02-05', status: 'realizada', location: 'Salão do Pátio' }));
    encher(d, 'gov_meetings', 1, () => ({ company_id: 2, number: 9001, title: 'Assembléia de Sócios — eleição', kind: 'socios', date: '2020-02-05', status: 'realizada' }));
  });
  const R = '/api/governanca/reunioes';
  const todas = ok(await S.get(R, adm));
  assert.deepEqual(corte(todas), [500, 504, 500, true]);
  assert.ok(!todas.list.some((x) => x.number === 9001), 'a reunião antiga ficou além das 500');
  const r = await acha(`${R}?q=${u('assembleia de socios')}`, 1, 500, 'reuniões: título sem acento');
  assert.equal(r.list[0].code, 'RE-9001');
  assert.deepEqual(Object.keys(r.list[0]).sort(), Object.keys(todas.list[0]).sort(), 'a linha tem os mesmos campos');
  await acha(`${R}?q=${u('ELEIÇÃO')}`, 1, 500, 'reuniões: maiúsculas com acento');
  await acha(`${R}?q=${u('salao do patio')}`, 1, 500, 'reuniões: pelo local');
  await acha(`${R}?q=RE-9001`, 1, 500, 'reuniões: pelo código');
  await acha(`${R}?q=9001`, 1, 500, 'reuniões: pelo número');
  await acha(`${R}?de=2020-01-01&ate=2020-12-31`, 1, 500, 'reuniões: período');
  await acha(`${R}?de=2020-03-01&ate=2020-12-31`, 0, 500, 'reuniões: fora do período');
  await acha(`${R}?ano=2020&q=assembleia`, 1, 500, 'reuniões: ano + procura');
  // quem não gerencia a governança só vê as reuniões de que participa: a procura não revela as outras
  const s = ok(await S.get(`${R}?q=assembleia`, semNada));
  assert.equal(s.list.length, 0);
});

// ------------------------------------------------------------------------------------------------ P-219c
test('220 (P-219c): Abastecimentos e Pedágios — com a lista cortada, os totais do alto somam TODOS os do filtro (no banco), no escopo de unidade', async () => {
  const meio = isoDay(t - 10 * DAY);
  const de = isoDay(t - 20 * DAY);
  banco((d) => {
    // 1.002 na unidade B hoje (800 pagos pela empresa, 202 pelo cliente) + 30 na unidade A há 10 dias + 5 cancelados
    encher(d, 'fleet_fuelings', 1002, (i) => ({ vehicle_id: carroB, plate: 'BBB2B22', date: hoje, km: 1000 + i, liters_milli: 30000, amount_cents: 15000, station: 'Posto B', status: 'ativo', paid_by: i <= 800 ? 'empresa' : 'cliente' }));
    encher(d, 'fleet_fuelings', 30, (i) => ({ vehicle_id: carroA, plate: 'AAA1A11', date: meio, km: 1000 + i, liters_milli: 20000, amount_cents: 10000, station: 'Posto A', status: 'ativo', paid_by: 'empresa' }));
    encher(d, 'fleet_fuelings', 5, (i) => ({ vehicle_id: carroA, plate: 'AAA1A11', date: meio, km: 5000 + i, liters_milli: 99000, amount_cents: 99000, station: 'Posto A', status: 'cancelado', paid_by: 'empresa' }));
    encher(d, 'fleet_tolls', 1002, (i) => ({ vehicle_id: carroB, plate: 'BBB2B22', date: hoje, plaza: 'Praça B', amount_cents: 900, charge: i <= 100 ? 'repassar' : 'empresa', status: 'ativo' }));
    encher(d, 'fleet_tolls', 30, () => ({ vehicle_id: carroA, plate: 'AAA1A11', date: meio, plaza: 'Praça A', amount_cents: 700, charge: 'empresa', status: 'ativo' }));
    encher(d, 'fleet_tolls', 5, () => ({ vehicle_id: carroA, plate: 'AAA1A11', date: meio, plaza: 'Praça A', amount_cents: 99000, charge: 'repassar', status: 'cancelado' }));
  });
  const f = `de=${de}&ate=${hoje}`;
  const A = '/api/combustivel/abastecimentos';
  const a = ok(await S.get(`${A}?${f}`, adm));
  assert.deepEqual(corte(a), [1000, 1037, 1000, true]);
  // ANTES: fills 1000 (só as linhas da tela), litros 30.000.000, custo 12.000.000
  assert.equal(a.totals.fills, 1032, 'todos os abastecimentos ativos do filtro, não só os 1.000 da tela');
  assert.equal(a.totals.liters_milli, 1002 * 30000 + 30 * 20000);
  assert.equal(a.totals.cost_cents, 800 * 15000 + 30 * 10000, 'custo da empresa: só os pagos pela empresa, de todos');
  assert.deepEqual(Object.keys(a.totals), ['fills', 'liters_milli', 'cost_cents', 'alerts'], 'os mesmos campos de antes');
  // a soma das duas metades do período (nenhuma cortada: soma como sempre somou) bate com o total do período inteiro
  const m1 = ok(await S.get(`${A}?de=${de}&ate=${meio}`, adm)); const m2 = ok(await S.get(`${A}?de=${isoDay(t - 9 * DAY)}&ate=${hoje}&q=BBB2B22`, adm));
  assert.equal(m1.cortada, false);
  assert.equal(m1.totals.fills, 30);
  assert.equal(m2.totals.fills, 1002, 'cortada com procura: o total respeita a procura');
  assert.equal(m2.totals.liters_milli, 1002 * 30000);
  assert.equal(a.totals.alerts, m1.totals.alerts + m2.totals.alerts, 'alertas: contados em todos os do filtro');
  const comAlerta = ok(await S.get(`${A}?${f}&alert=sim`, adm));
  assert.equal(comAlerta.totals.alerts, a.totals.alerts, '"só com alerta": o mesmo número de alertas');
  assert.ok(comAlerta.totals.fills <= 1032);
  // pessoa restrita à unidade A: lista inteira (30), total dela — e nada da unidade B entra na soma
  const ra = ok(await S.get(`${A}?${f}`, restrito));
  assert.deepEqual([ra.list.length, ra.totals.fills, ra.totals.liters_milli, ra.totals.cost_cents], [35, 30, 30 * 20000, 30 * 10000]);

  const P = '/api/combustivel/pedagios';
  const p = ok(await S.get(`${P}?${f}`, adm));
  assert.deepEqual(corte(p), [1000, 1037, 1000, true]);
  // ANTES: tolls 1000, custo 900.000, a repassar 100 só se os 100 estivessem entre as 1.000 linhas da tela
  assert.deepEqual(p.totals, { tolls: 1032, cost_cents: 1002 * 900 + 30 * 700, to_charge: 100, to_charge_cents: 100 * 900 });
  const pe = ok(await S.get(`${P}?${f}&charge=empresa`, adm));
  assert.deepEqual(pe.totals, { tolls: 932, cost_cents: 902 * 900 + 30 * 700, to_charge: 0, to_charge_cents: 0 }, 'o total respeita o filtro de destino');
  const rp = ok(await S.get(`${P}?${f}`, restrito));
  assert.deepEqual(rp.totals, { tolls: 30, cost_cents: 30 * 700, to_charge: 0, to_charge_cents: 0 }, 'restrito: só a unidade dele');
});

test('220 (P-219c): Jurídico › Custos — com a lista cortada, "a pagar" e "a receber" somam todos os custos do filtro', async () => {
  banco((d) => {
    const caso = encher(d, 'legal_cases', 1, () => ({ number: 1, subject: 'Processo fictício', kind: 'civel', status: 'ativo', entity_id: ent }))[0];
    encher(d, 'legal_costs', 2003, (i) => ({ case_id: caso, kind: 'custas', direction: i <= 1500 ? 'pagar' : 'receber', amount_cents: 1000, date: hoje, status: 'registrado' }));
    encher(d, 'legal_costs', 4, () => ({ case_id: caso, kind: 'custas', direction: 'pagar', amount_cents: 77000, date: hoje, status: 'cancelado' }));
    const outro = encher(d, 'legal_cases', 1, () => ({ company_id: 2, number: 1, subject: 'De outra empresa', kind: 'civel', status: 'ativo', entity_id: ent }))[0];
    encher(d, 'legal_costs', 3, () => ({ company_id: 2, case_id: outro, kind: 'custas', direction: 'pagar', amount_cents: 55000, date: hoje, status: 'registrado' }));
  });
  const r = ok(await S.get('/api/juridico/custos', adm));
  assert.deepEqual(corte(r), [2000, 2003, 2000, true]);
  // ANTES: a soma parava nas 2.000 linhas da tela (pagar + receber = 2.000.000)
  assert.deepEqual(r.totals, { pagar_cents: 1500 * 1000, receber_cents: 503 * 1000 });
  const todos = ok(await S.get('/api/juridico/custos?status=todos', adm));
  assert.deepEqual(corte(todos), [2000, 2007, 2000, true]);
  assert.deepEqual(todos.totals, { pagar_cents: 1500 * 1000, receber_cents: 503 * 1000 }, 'cancelado não entra na soma, como antes');
});

// ------------------------------------------------------------------------------------------------ P-219d
test('220 (P-219d): RH › Colaboradores — procura sem acento no nome e no cargo; matrícula e CPF continuam', async () => {
  banco((d) => {
    encher(d, 'hr_employees', 3, (i) => ({ name: `Colaborador Fictício ${i}`, status: 'ativo', bond: 'clt', admission_date: '2024-01-10', unit_id: null, registration: `M${i}`, role_title: 'Auxiliar' }));
    encher(d, 'hr_employees', 1, () => ({ name: 'João Conceição Araújo', status: 'ativo', bond: 'clt', admission_date: '2024-01-10', unit_id: null, registration: 'MAT-778', role_title: 'Mecânico de manutenção', cpf: '52998224725' }));
  });
  const R = '/api/rh/colaboradores';
  await acha(`${R}?q=${u('joao conceicao')}`, 1, 2000, 'nome sem acento');
  await acha(`${R}?q=${u('ARAÚJO')}`, 1, 2000, 'maiúsculas com acento');
  await acha(`${R}?q=${u('João')}`, 1, 2000, 'com acento, como sempre');
  await acha(`${R}?q=${u('mecanico')}`, 1, 2000, 'cargo sem acento');
  await acha(`${R}?q=MAT-778`, 1, 2000, 'matrícula');
  await acha(`${R}?q=${u('529.982.247-25')}`, 1, 2000, 'CPF (quem gerencia o RH)');
  await acha(`${R}?q=${u('não existe ninguém')}`, 0, 2000, 'sem resultado');
});

test('220 (P-219d): Jurídico — processos (objeto, vara, comarca e parte) e contratos com terceiros sem acento; código e documento continuam', async () => {
  banco((d) => {
    const caso = encher(d, 'legal_cases', 1, () => ({ number: 4321, subject: 'Ação de cobrança de locação', kind: 'civel', status: 'ativo', entity_id: ent, court: '3ª Vara Cível', district: 'Cuiabá', cnj_number: '00012345620268110041' }))[0];
    encher(d, 'legal_parties', 1, () => ({ case_id: caso, role: 'reu', name: 'Sebastião Gonçalves', doc: '52998224725', removed_at: null }));
    encher(d, 'legal_cases', 2, (i) => ({ number: 5000 + i, subject: `Outro processo ${i}`, kind: 'civel', status: 'ativo', entity_id: ent }));
    encher(d, 'legal_third_contracts', 1, () => ({ number: 88, counterparty: 'Serralheria São José', object: 'Manutenção do portão', kind: 'servico', status: 'vigente', start_date: '2025-01-01', doc: '04252011000110' }));
    encher(d, 'legal_third_contracts', 2, (i) => ({ number: 100 + i, counterparty: `Fornecedor ${i}`, object: 'Serviço fictício', kind: 'servico', status: 'vigente', start_date: '2025-01-01' }));
  });
  const P = '/api/juridico/processos';
  await acha(`${P}?q=${u('acao de cobranca')}`, 1, 2000, 'objeto sem acento');
  await acha(`${P}?q=${u('vara civel')}`, 1, 2000, 'vara sem acento');
  await acha(`${P}?q=${u('cuiaba')}`, 1, 2000, 'comarca sem acento');
  await acha(`${P}?q=${u('sebastiao goncalves')}`, 1, 2000, 'nome da parte sem acento');
  await acha(`${P}?q=${u('AÇÃO DE COBRANÇA')}`, 1, 2000, 'maiúsculas com acento');
  await acha(`${P}?q=JUR-4321`, 1, 2000, 'código do processo');
  await acha(`${P}?q=${u('0001234-56.2026.8.11.0041')}`, 1, 2000, 'número CNJ');
  await acha(`${P}?q=${u('529.982.247-25')}`, 1, 2000, 'CPF da parte');
  const C = '/api/juridico/contratos-terceiros';
  await acha(`${C}?q=${u('sao jose')}`, 1, 2000, 'contraparte sem acento');
  await acha(`${C}?q=${u('manutencao do portao')}`, 1, 2000, 'objeto sem acento');
  await acha(`${C}?q=CT-88`, 1, 2000, 'código do contrato');
  await acha(`${C}?q=${u('04.252.011/0001-10')}`, 1, 2000, 'CNPJ');
});

test('220 (P-219d): Patrimônio — bens e movimentações sem acento; número do bem continua', async () => {
  banco((d) => {
    const bem = encher(d, 'pat_assets', 1, () => ({ number: 612, description: 'Cadeira giratória da recepção', status: 'em_uso', acquired_at: '2025-01-10', acquisition_cents: 100000, location: 'Pátio dos fundos', supplier: 'Móveis Avenida', serial_number: 'SN-99Z' }))[0];
    encher(d, 'pat_assets', 2, (i) => ({ number: 700 + i, description: `Bem fictício ${i}`, status: 'em_uso', acquired_at: '2025-01-10', acquisition_cents: 100000 }));
    encher(d, 'pat_movements', 1, () => ({ asset_id: bem, kind: 'transferencia', date: hoje, note: 'Mudança para o galpão', to_responsible: 'Antônio' }));
    encher(d, 'pat_movements', 2, () => ({ asset_id: bem, kind: 'transferencia', date: hoje, note: 'rotina' }));
  });
  const B = '/api/patrimonio/bens?status=todos';
  await acha(`${B}&q=${u('giratoria')}`, 1, 1000, 'descrição sem acento');
  await acha(`${B}&q=${u('patio dos fundos')}`, 1, 1000, 'local sem acento');
  await acha(`${B}&q=${u('moveis')}`, 1, 1000, 'fornecedor sem acento');
  await acha(`${B}&q=${u('GIRATÓRIA')}`, 1, 1000, 'maiúsculas com acento');
  await acha(`${B}&q=612`, 1, 1000, 'número do bem');
  await acha(`${B}&q=SN-99Z`, 1, 1000, 'número de série');
  const M = '/api/patrimonio/movimentacoes';
  await acha(`${M}?q=${u('mudanca para o galpao')}`, 1, 500, 'observação sem acento');
  await acha(`${M}?q=${u('antonio')}`, 1, 500, 'responsável sem acento');
  await acha(`${M}?q=${u('giratoria')}`, 3, 500, 'pela descrição do bem');
});

test('220 (P-219d): Compras — itens, requisições e notas de entrada sem acento; código e número continuam', async () => {
  banco((d) => {
    const local = encher(d, 'stock_locations', 1, () => ({ name: 'Almoxarifado fictício' }))[0];
    encher(d, 'stock_items', 1, () => ({ code: 'OLE-01', description: 'Óleo de câmbio sintético', category: 'peca', unit: 'un', location_id: local, archived_at: null }));
    encher(d, 'stock_items', 2, (i) => ({ code: `IT${i}`, description: `Item fictício ${i}`, category: 'peca', unit: 'un', location_id: local, archived_at: null }));
    encher(d, 'purchases', 1, () => ({ number: 345, title: 'Peças de reposição do câmbio', status: 'aberta', created_by: 1, supplier_name: 'Auto Peças Avenida' }));
    encher(d, 'purchases', 2, (i) => ({ number: 400 + i, title: `Compra fictícia ${i}`, status: 'aberta', created_by: 1 }));
    encher(d, 'p170_nf_entries', 1, () => ({ number: '556677', supplier_name: 'Distribuidora São Benedito', supplier_doc: '04252011000110', status: 'rascunho', entry_date: hoje }));
    encher(d, 'p170_nf_entries', 2, (i) => ({ number: `90${i}`, supplier_name: `Fornecedor ${i}`, supplier_doc: '11222333000181', status: 'rascunho', entry_date: hoje }));
  });
  const I = '/api/compras/itens';
  await acha(`${I}?q=${u('oleo de cambio')}`, 1, 2000, 'item sem acento');
  await acha(`${I}?q=${u('ÓLEO')}`, 1, 2000, 'maiúsculas com acento');
  await acha(`${I}?q=OLE-01`, 1, 2000, 'código do item');
  const P = '/api/compras/pedidos?status=abertas';
  await acha(`${P}&q=${u('pecas de reposicao')}`, 1, 500, 'título sem acento');
  await acha(`${P}&q=${u('auto pecas')}`, 1, 500, 'fornecedor sem acento');
  await acha(`${P}&q=345`, 1, 500, 'número da requisição');
  const N = '/api/frota-patrimonio/nf-entrada';
  await acha(`${N}?q=${u('sao benedito')}`, 1, null, 'fornecedor da nota sem acento');
  await acha(`${N}?q=556677`, 1, null, 'número da nota');
  await acha(`${N}?q=04252011000110`, 1, null, 'CNPJ do fornecedor');
});

test('220 (P-219d): Fleet — contratos master, contratos e tarifas sem acento; número e CPF/CNPJ continuam', async () => {
  banco((d) => {
    const m = encher(d, 'fm_masters', 1, () => ({ number: 8123, description: 'Locação de caminhões — operação', customer_name: 'Mineração Três Irmãos', customer_doc: '60746948000112', entity_id: ent, kind: 'fleet', status: 'ativo', deleted_at: null, unit_id: null }))[0];
    encher(d, 'fm_contracts', 2, (i) => ({ master_id: m, seq: i, plate: 'AAA1A11', status: 'encerrado' }));
    encher(d, 'fm_tariffs', 1, () => ({ model_name: 'Caminhão Pipa', term_months: 12, description: 'Tarifa de operação', period_description: 'Mensal', caas_description: 'x', deleted_at: null, active: 1 }));
    encher(d, 'fm_tariffs', 2, (i) => ({ model_name: `Modelo ${i}`, term_months: 12, description: 'Outra tarifa', period_description: 'Mensal', caas_description: 'x', deleted_at: null, active: 1 }));
  });
  const M = '/api/fleet-master/masters';
  const r = await acha(`${M}?q=${u('mineracao tres irmaos')}`, 1, 500, 'cliente sem acento');
  assert.equal(r.list[0].number, 8123);
  await acha(`${M}?q=${u('locacao de caminhoes')}`, 1, 500, 'descrição sem acento');
  await acha(`${M}?q=${u('MINERAÇÃO')}`, 1, 500, 'maiúsculas com acento');
  await acha(`${M}?q=8123`, 1, 500, 'número do master');
  await acha(`${M}?q=${u('60.746.948/0001-12')}`, 1, 500, 'CNPJ do cliente');
  const C = '/api/fleet-master/contratos';
  await acha(`${C}?customer=${u('tres irmaos')}`, 2, 1000, 'contratos: cliente sem acento');
  await acha(`${C}?customer=60746948000112`, 2, 1000, 'contratos: CNPJ do cliente');
  await acha(`${C}?customer=${u('tres irmaos')}&plate=AAA1A11`, 2, 1000, 'contratos: cliente + placa');
  const T = '/api/fleet-master/tarifas';
  await acha(`${T}?q=${u('caminhao pipa')}`, 1, null, 'tarifas: modelo sem acento');
  await acha(`${T}?q=${u('operacao')}`, 1, null, 'tarifas: descrição sem acento');
});

test('220 (P-219d): Lançamentos contábeis e Qualidade (treinamentos externos e materiais) — sem acento; número do lançamento continua', async () => {
  banco((d) => {
    encher(d, 'acc_entries', 1, () => ({ entity_id: ent, number: 777, date: '2026-06-10', history: 'Depreciação de veículos — junho', doc_ref: 'Rateio nº 5', status: 'lancado', origin: 'manual' }));
    encher(d, 'acc_entries', 2, (i) => ({ entity_id: ent, number: 800 + i, date: '2026-06-10', history: `Lançamento fictício ${i}`, status: 'lancado', origin: 'manual' }));
    encher(d, 'qa_external', 1, () => ({ person_name: 'Lúcia Simões', title: 'Direção defensiva', provider: 'Escola Técnica', done_at: hoje, status: 'ativo', user_id: 1 }));
    encher(d, 'qa_external', 2, (i) => ({ person_name: `Pessoa ${i}`, title: 'Curso fictício', done_at: hoje, status: 'ativo', user_id: 1 }));
    encher(d, 'qa_materials', 1, () => ({ title: 'Procedimento de devolução', body: 'Conferir o veículo', version: 1, status: 'ativo' }));
    encher(d, 'qa_materials', 2, (i) => ({ title: `Material ${i}`, body: 'x', version: 1, status: 'ativo' }));
  });
  const L = '/api/contabil/lancamentos';
  await acha(`${L}?q=${u('depreciacao de veiculos')}`, 1, 500, 'histórico sem acento');
  await acha(`${L}?q=${u('DEPRECIAÇÃO')}`, 1, 500, 'maiúsculas com acento');
  await acha(`${L}?q=${u('rateio no 5')}`, 0, 500, '"nº" não vira "no": só os acentos saem');
  await acha(`${L}?q=777`, 1, 500, 'número do lançamento');
  const E = '/api/qualidade/externos';
  await acha(`${E}?q=${u('lucia simoes')}`, 1, 1000, 'pessoa sem acento');
  await acha(`${E}?q=${u('direcao defensiva')}`, 1, 1000, 'curso sem acento');
  await acha(`${E}?q=${u('escola tecnica')}`, 1, 1000, 'instituição sem acento');
  await acha(`${E}?q=${u('LÚCIA')}`, 1, 1000, 'maiúsculas com acento');
  await acha(`/api/qualidade/materiais?q=${u('devolucao')}`, 1, null, 'materiais: título sem acento');
  await acha(`/api/qualidade/materiais?q=${u('veiculo')}`, 1, null, 'materiais: texto sem acento');
});
