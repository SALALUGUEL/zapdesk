// Frente 222 (P-221a) — as 28 consultas de tela com teto que ainda cortavam sem dizer passam a devolver
// { total, limite, cortada } sem mudar o formato (rota de lista pura: só com ?com_total=1).
// Defeitos de resultado que FALHAVAM no código anterior (marcados com "ANTES:"):
//   - Contratos a vencer, fechamentos com forma de pagamento, OS encerradas e em andamento, contratos de alienação e
//     pedidos de assistência sem chamado cortavam os N da EMPRESA e só depois tiravam o que era de outra unidade:
//     a pessoa restrita recebia menos do que existe dela (até zero);
//   - Reajustes: as propostas esperando aprovação dividiam o teto de 300 com o histórico e sumiam atrás dele;
//   - Relatório de medições: período, situação e cliente eram aplicados depois do corte de 2.000;
//   - Avaliação de fornecedores: a procura olhava só os 3.000 primeiros nomes;
//   - Arquivo de ocorrências negativas parava em 5.000; o resumo da Assistência contava só os 100 pedidos da tela.
// Servidor de verdade (127.0.0.1), HTTP com cookie; as linhas em volume entram direto no banco (fictícias). Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { subir, ok, nowS, isoDay } from './e2e-servidor.js';

let S, adm, restrito, idRestrito, unA, unB, carroA, carroB;
const t = nowS();
const hoje = isoDay(t);
const DIA = 86400;
const banco = (f) => { const d = S.dbx(); try { return f(d); } finally { d.close(); } };
const corte = (r) => [r.list.length, r.total, r.limite, r.cortada];
const baixar = async (url, cookie) => { const r = await fetch(S.base + url, { headers: { cookie, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36' } }); return { status: r.status, texto: await r.text() }; };

/** Insere `n` linhas fictícias em `tabela` (colunas obrigatórias sem padrão recebem um valor neutro). Devolve os ids. */
function encher(d, tabela, n, fixos = () => ({})) {
  const cols = d.prepare(`PRAGMA table_info(${tabela})`).all();
  assert.ok(cols.length, `tabela ${tabela} não existe`);
  const nomes = new Set(cols.map((c) => c.name));
  const neutro = (c) => (/_at$/.test(c.name) ? t : /date|_due$/.test(c.name) ? hoje : /_json$/.test(c.name) ? '{}' : /INT|REAL|NUM/i.test(c.type) ? 1 : 'x');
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
/** Enche a tabela até passar do teto e confere: vieram `teto`, o total é o do banco, cortada = true. */
async function cortaEAvisa(url, tabela, teto, fixos, { sobra = 3, quem = () => adm } = {}) {
  const antes = ok(await S.get(url, quem()), 200, `${url} antes`);
  assert.equal(antes.cortada, false, `${url}: lista pequena não vem cortada`);
  assert.equal(antes.total, antes.list.length, `${url}: total = o que veio`);
  assert.equal(antes.limite, teto, `${url}: limite`);
  const ja = antes.list.length;
  banco((d) => encher(d, tabela, teto + sobra - ja, fixos));
  const r = ok(await S.get(url, quem()), 200, url);
  assert.deepEqual(corte(r), [teto, teto + sobra, teto, true], `${url}: vieram ${teto} de ${teto + sobra}`);
  return r;
}
/** Rota de lista pura: sem o parâmetro continua devolvendo o array; com ?com_total=1 devolve o objeto. */
async function puraContinuaPura(url) {
  const pura = ok(await S.get(url, adm), 200, url);
  assert.ok(Array.isArray(pura), `${url}: sem com_total continua sendo a lista pura`);
  return pura;
}

before(async () => {
  S = await subir('222-a');
  idRestrito = S.user('restrito222a', { perms: ['frota.ver', 'frota.alienacao', 'manutencao.ver', 'assistencia.ver', 'reservas.ver', 'contratos.ver', 'financeiro.ver'] });
  banco((d) => {
    const un = d.prepare('INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, ?, ?, 1, ?, ?)');
    unA = un.run('Unidade A', 'UA', t, t).lastInsertRowid; unB = un.run('Unidade B', 'UB', t, t).lastInsertRowid;
    d.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (?, ?)').run(idRestrito, unA);
    d.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (?, 1, 1, ?)').run(idRestrito, t);
    const car = d.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, status, unit_id, created_at, updated_at) VALUES (1, ?, 'Fiat', 'Mobi', 'disponivel', ?, ?, ?)");
    carroA = car.run('AAA1A11', unA, t, t).lastInsertRowid; carroB = car.run('BBB2B22', unB, t, t).lastInsertRowid;
  });
  adm = await S.login('admin', 'admin123');
  restrito = await S.login('restrito222a');
});
after(async () => { await S?.stop(); });

test('222-a: listas que só cortavam passam a dizer o total (formato igual)', async () => {
  await cortaEAvisa('/api/juridico/feriados', 'legal_holidays', 1000, (i) => ({ date: `2031-01-${String((i % 28) + 1).padStart(2, '0')}`, kind: 'feriado', description: `Feriado fictício ${i}`, archived_at: null, end_date: null }));
  await cortaEAvisa('/api/rh/ferias-coletivas', 'hr_collective_vacations', 100, (i) => ({ start_date: '2031-01-02', end_date: '2031-01-12', status: 'rascunho' }));
  await cortaEAvisa('/api/rh/avaliacoes/ciclos', 'hr_review_cycles', 100, (i) => ({ name: `Ciclo fictício ${i}`, status: 'aberto' }));
  await cortaEAvisa('/api/rh/fechamentos', 'hr_month_closings', 200, (i) => ({ ref_month: `20${String(30 + Math.floor(i / 12)).padStart(2, '0')}-${String((i % 12) + 1).padStart(2, '0')}`, status: 'reaberto' }));
  // rotas de lista pura: o formato antigo continua; o total só vem com ?com_total=1
  await puraContinuaPura('/api/locavia-186/infracoes');
  await cortaEAvisa('/api/locavia-186/infracoes?com_total=1', 'lv186_infractions', 2000, (i) => ({ code: `F${i}`, description: `Infração fictícia ${i}`, active: 1 }));
  assert.equal((await puraContinuaPura('/api/locavia-186/infracoes')).length, 2000);
  await cortaEAvisa('/api/locavia-186/contratos-fornecedor?com_total=1', 'legal_third_contracts', 500, (i) => ({ number: `CT-${i}`, counterparty: `Fornecedor fictício ${i}`, status: 'vigente' }));
  await puraContinuaPura('/api/locavia-186/contratos-fornecedor');
  await cortaEAvisa('/api/marketing/beneficios/lancamentos?com_total=1', 'mkt_benefit_launches', 300, (i) => ({ invoice_id: 900000 + i, ref_id: 900000 + i }));
  await puraContinuaPura('/api/marketing/beneficios/lancamentos');
});

test('222-a: disparos e destinatários de um disparo', async () => {
  const antes = ok(await S.get('/api/broadcasts', adm), 200);
  assert.deepEqual([antes.total, antes.limite, antes.cortada], [antes.list.length, 100, false]);
  const ids = banco((d) => encher(d, 'broadcasts', 103, (i) => ({ name: `Disparo fictício ${i}`, bodies: '["oi"]', audience: '{"type":"all"}', status: 'concluido', send_at: t - i })));
  const r = ok(await S.get('/api/broadcasts', adm), 200);
  assert.deepEqual(corte(r), [100, 103 + antes.list.length, 100, true]);
  banco((d) => encher(d, 'broadcast_recipients', 2003, (i) => ({ broadcast_id: ids[0], chat_id: `55659${String(i).padStart(8, '0')}@c.us`, status: 'enviada', sent_at: t - i })));
  const pura = ok(await S.get(`/api/broadcasts/${ids[0]}/recipients?status=`, adm), 200);
  assert.ok(Array.isArray(pura) && pura.length === 2000, 'sem com_total: a lista pura de sempre (2.000)');
  assert.deepEqual(corte(ok(await S.get(`/api/broadcasts/${ids[0]}/recipients?status=&com_total=1`, adm), 200)), [2000, 2003, 2000, true]);
  assert.deepEqual(corte(ok(await S.get(`/api/broadcasts/${ids[0]}/recipients?status=falhou&com_total=1`, adm), 200)), [0, 0, 2000, false], 'a contagem respeita o filtro de situação');
});

test('222-a: condutores — duas consultas (de clientes e avulsos), um total só', async () => {
  const cli = banco((d) => encher(d, 'customers', 1, () => ({ name: 'Cliente fictício dos condutores', type: 'pf' }))[0]);
  banco((d) => {
    encher(d, 'customer_drivers', 303, (i) => ({ customer_id: cli, name: `Condutor fictício ${String(i).padStart(4, '0')}`, cpf: null }));
    encher(d, 'crm_condutores', 2, (i) => ({ name: `Avulso fictício ${i}`, cpf: null, customer_id: null }));
  });
  const r = ok(await S.get('/api/crm/pessoas/condutores', adm), 200);
  assert.deepEqual(corte(r), [302, 305, 600, true], '300 de clientes (de 303) + 2 avulsos');
  const um = ok(await S.get('/api/crm/pessoas/condutores?q=' + encodeURIComponent('fictício 0303'), adm), 200);
  assert.deepEqual(corte(um), [1, 1, 600, false], 'a procura olha todos (acha o 303º)');
});

test('222-a: origens de marketing, candidatos a notificação e grade da escala', async () => {
  const r = await cortaEAvisa(`/api/marketing/origens?from=${isoDay(t - 5 * DIA)}&to=${hoje}`, 'mkt_origins', 1000, (i) => ({ subject_type: 'conversa', subject_id: `fict-${i}`, channel: 'whatsapp', method: 'auto', first_at: t - 100 - i }));
  assert.deepEqual([r.pending_corte.cortada, r.pending_corte.limite], [false, 300], 'pedidos sem origem: informa se olhou todos os pedidos do período');
  banco((d) => encher(d, 'fin_entries', 1003, (i) => ({ audience: 'cliente', status: 'aberto', doc: String(10000000000 + i), name: `Devedor fictício ${i}`, due_date: '2020-01-01', amount_cents: 1000 })));
  const c = ok(await S.get('/api/juridico/notificacoes/candidatos?dias=30', adm), 200);
  assert.deepEqual(corte(c), [1000, 1003, 1000, true], 'candidatos: 1.000 de 1.003 clientes');
  banco((d) => encher(d, 'hr_employees', 503, (i) => ({ name: `Colaborador fictício ${String(i).padStart(4, '0')}`, status: 'ativo', admission_date: '2020-01-01', unit_id: unA, termination_date: null })));
  const e = ok(await S.get(`/api/rh/escalas?from=${hoje}&to=${hoje}`, adm), 200);
  assert.deepEqual([e.rows.length, e.total, e.limite, e.cortada], [500, 503, 500, true], 'escala: 500 de 503 colaboradores');
});

test('222-a: contratos a vencer — o escopo de unidade entra na consulta (ANTES: o restrito recebia 0)', async () => {
  banco((d) => {
    const pedido = (un, i) => encher(d, 'reservation_requests', 1, () => ({ code: `RES-F${un}-${i}`, unit_id: un, customer_name: `Locatário fictício ${i}`, status: 'convertida' }))[0];
    const contrato = (un, i, fim) => encher(d, 'contracts', 1, () => ({ number: `SAL-F-${un}-${i}`, base_number: `SAL-F-${un}-${i}`, renewal_seq: 0, status: 'assinado', reservation_id: pedido(un, i), data_json: JSON.stringify({ quote: { period: { start_at: t - 30 * DIA, end_at: fim }, vehicle: { brand: 'Fiat', model: 'Mobi' } } }) }));
    for (let i = 1; i <= 503; i++) contrato(unB, i, t + DIA + i);        // unidade B: terminam antes
    for (let i = 1; i <= 3; i++) contrato(unA, i, t + 10 * DIA + i);      // unidade A: terminam depois
  });
  const todos = ok(await S.get('/api/contracts/vencendo?dias=15', adm), 200);
  assert.deepEqual(corte(todos), [500, 506, 500, true], 'quem vê tudo: 500 de 506');
  const r = ok(await S.get('/api/contracts/vencendo?dias=15', restrito), 200);
  assert.equal(r.list.length, 3, 'ANTES: 0 — os 3 da unidade A ficavam atrás dos 500 da unidade B');
  assert.deepEqual(corte(r), [3, 3, 500, false]);
});

test('222-a: fechamentos com forma de pagamento — escopo na consulta (ANTES: o restrito recebia 0)', async () => {
  banco((d) => {
    const pedido = (un, i) => encher(d, 'reservation_requests', 1, () => ({ code: `RES-C${un}-${i}`, unit_id: un, customer_name: `Locatário fictício ${i}`, status: 'convertida' }))[0];
    for (let i = 1; i <= 203; i++) encher(d, 'rent_closings', 1, () => ({ reservation_id: pedido(unB, i), status: 'fechado', closed_at: t - i, net_cents: 1000 }));
    for (let i = 1; i <= 2; i++) encher(d, 'rent_closings', 1, () => ({ reservation_id: pedido(unA, i), status: 'fechado', closed_at: t - 9000 - i, net_cents: 1000 }));
  });
  assert.deepEqual(corte(ok(await S.get('/api/locavia-187/fechamentos?com_total=1', adm), 200)), [200, 205, 200, true]);
  const pura = ok(await S.get('/api/locavia-187/fechamentos', restrito), 200);
  assert.ok(Array.isArray(pura), 'sem com_total: lista pura');
  assert.equal(pura.length, 2, 'ANTES: 0 — os 2 da unidade A eram mais antigos que os 200 da unidade B');
  assert.deepEqual(corte(ok(await S.get('/api/locavia-187/fechamentos?com_total=1', restrito), 200)), [2, 2, 200, false]);
});

test('222-a: OS encerradas e em andamento, alienação e autorizações de saída — escopo na consulta (ANTES: o restrito recebia 0)', async () => {
  banco((d) => {
    encher(d, 'fleet_work_orders', 303, (i) => ({ number: 1000 + i, vehicle_id: carroB, plate: 'BBB2B22', status: 'concluida', updated_at: t - i }));
    encher(d, 'fleet_work_orders', 2, (i) => ({ number: 100 + i, vehicle_id: carroA, plate: 'AAA1A11', status: 'concluida', updated_at: t - 9000 - i }));
    encher(d, 'fleet_work_orders', 303, (i) => ({ number: 5000 + i, vehicle_id: carroB, plate: 'BBB2B22', status: 'aberta' }));
    encher(d, 'fleet_work_orders', 2, (i) => ({ number: 200 + i, vehicle_id: carroA, plate: 'AAA1A11', status: 'aberta' }));
    const tipo = encher(d, 'p170_alien_types', 1, () => ({ name: 'CDC fictício' }))[0];
    const alien = (carro, i) => { const id = encher(d, 'p170_alien_contracts', 1, () => ({ type_id: tipo, number: `AL-${carro}-${i}`, status: 'rascunho' }))[0]; encher(d, 'p170_alien_vehicles', 1, () => ({ contract_id: id, vehicle_id: carro, plate: carro === carroA ? 'AAA1A11' : 'BBB2B22', removed_at: null })); };
    for (let i = 1; i <= 2; i++) alien(carroA, i);     // mais antigos (ids menores)
    for (let i = 1; i <= 503; i++) alien(carroB, i);
    encher(d, 'p170_exit_authorizations', 2, () => ({ vehicle_id: carroA, plate: 'AAA1A11' }));
    encher(d, 'p170_exit_authorizations', 503, () => ({ vehicle_id: carroB, plate: 'BBB2B22' }));
  });
  const enc = ok(await S.get('/api/locavia-187/os/encerradas', adm), 200);
  assert.deepEqual(corte(enc), [300, 305, 300, true], 'encerradas: 300 de 305');
  assert.deepEqual(enc.history_corte, { total: 0, limite: 100, cortada: false });
  const encR = ok(await S.get('/api/locavia-187/os/encerradas', restrito), 200);
  assert.equal(encR.list.length, 2, 'ANTES: 0 — as 2 da unidade A eram mais antigas que as 300 da unidade B');
  assert.deepEqual(corte(encR), [2, 2, 300, false]);
  assert.deepEqual(corte(ok(await S.get('/api/locavia-187/os/etapas?com_total=1', adm), 200)), [300, 305, 300, true]);
  const etR = ok(await S.get('/api/locavia-187/os/etapas', restrito), 200);
  assert.ok(Array.isArray(etR)); assert.equal(etR.length, 2, 'ANTES: 0 — as 2 da unidade A tinham número menor que as 300 da unidade B');
  assert.deepEqual(corte(ok(await S.get('/api/frota-patrimonio/alienacao?com_total=1', adm), 200)), [500, 505, 500, true]);
  const alR = ok(await S.get('/api/frota-patrimonio/alienacao', restrito), 200);
  assert.ok(Array.isArray(alR)); assert.equal(alR.length, 2, 'ANTES: 0 — os 2 contratos da unidade A ficavam atrás dos 500 da unidade B');
  assert.deepEqual(corte(ok(await S.get('/api/frota-patrimonio/alienacao?com_total=1', restrito), 200)), [2, 2, 500, false]);
  assert.deepEqual(corte(ok(await S.get('/api/frota-patrimonio/autorizacoes-saida?com_total=1', adm), 200)), [500, 505, 500, true]);
  const saR = ok(await S.get('/api/frota-patrimonio/autorizacoes-saida', restrito), 200);
  assert.ok(Array.isArray(saR)); assert.equal(saR.length, 2, 'ANTES: 0 — as 2 da unidade A ficavam atrás das 500 da unidade B');
});

test('222-a: pedidos de assistência sem chamado — unidade antes do corte e total (ANTES: o restrito recebia 0 e o resumo parava em 100)', async () => {
  banco((d) => {
    encher(d, 'portal_requests', 103, (i) => ({ protocol: `A222-B${i}`, audience: 'cliente', type: 'assistencia', status: 'nova', name: `Pessoa fictícia ${i}`, plate: 'BBB2B22', data: '{}', created_at: t - 5000 - i, updated_at: t }));
    encher(d, 'portal_requests', 2, (i) => ({ protocol: `A222-A${i}`, audience: 'cliente', type: 'assistencia', status: 'nova', name: `Pessoa fictícia A${i}`, plate: 'AAA-1A11', data: '{}', created_at: t - i, updated_at: t }));
  });
  const p = ok(await S.get('/api/assistencia/pendentes', adm), 200);
  assert.deepEqual([p.site.length, p.whatsapp.length, p.total, p.cortada], [100, 0, 105, true], 'quem vê tudo: 100 de 105');
  assert.equal(ok(await S.get('/api/assistencia/resumo', adm), 200).solicitacoes_sem_chamado, 105, 'ANTES: 100 — o resumo contava só os da tela');
  const r = ok(await S.get('/api/assistencia/pendentes', restrito), 200);
  assert.equal(r.site.length, 2, 'ANTES: 0 — os 2 da unidade A eram mais novos que os 100 da unidade B');
  assert.deepEqual([r.total, r.cortada], [2, false]);
});

test('222-a: reajustes — as propostas não somem atrás do histórico (ANTES: a proposta antiga não aparecia)', async () => {
  ok(await S.put('/api/financeiro/reajustes/opcao', { on: true }, adm), 200, 'liga a opção');
  banco((d) => {
    const rec = encher(d, 'fin_recurring', 1, () => ({ description: 'Recorrente fictício', active: 1, unit_id: unA }))[0];
    encher(d, 'fin_recurring_adjustments', 1, () => ({ recurring_id: rec, status: 'proposto', ref_year: 2001 }));
    encher(d, 'fin_recurring_adjustments', 303, (i) => ({ recurring_id: rec, status: 'aplicado', ref_year: 2001 + i }));
  });
  const r = ok(await S.get('/api/financeiro/reajustes', adm), 200);
  assert.equal(r.propostas.length, 1, 'ANTES: 0 — a proposta ficava atrás dos 300 ajustes mais novos');
  assert.deepEqual(r.propostas_corte, { total: 1, limite: 300, cortada: false });
  assert.deepEqual([r.historico.length, r.historico_corte.total, r.historico_corte.cortada], [300, 303, true]);
});

test('222-a: avaliação de fornecedores — a procura olha todos e ignora acento (ANTES: só os 3.000 primeiros nomes)', async () => {
  banco((d) => {
    encher(d, 'suppliers', 3002, (i) => ({ name: `Fornecedor fictício ${String(i).padStart(5, '0')}`, cnpj: String(70000000000000 + i), status: 'aprovado' }));
    encher(d, 'suppliers', 1, () => ({ name: 'Zênite Peças Ilusórias', cnpj: '79999999000199', status: 'aprovado' }));
  });
  const r = ok(await S.get('/api/compras/fornecedores', adm), 200);
  assert.equal(r.cortada, true, 'a lista diz que cortou');
  assert.equal(r.list.length, 3000);
  assert.ok(r.criteria, 'o resto da resposta continua igual');
  const acha = ok(await S.get('/api/compras/fornecedores?q=zenite', adm), 200);
  assert.deepEqual(acha.list.map((x) => x.name), ['Zênite Peças Ilusórias'], 'ANTES: nada — o nome estava atrás dos 3.000 primeiros (e a procura exigia o acento)');
  assert.equal(acha.cortada, false);
});

test('222-a: ocorrências negativas — total, contagem por motivo de todas e arquivo completo (ANTES: o arquivo parava em 5.000)', async () => {
  const motivo = banco((d) => encher(d, 'lv186_lookups', 1, () => ({ kind: 'ocorrencia_negativa', name: 'Motivo fictício', active: 1 }))[0]);
  banco((d) => encher(d, 'lv186_occurrences', 5003, (i) => ({ kind: 'preco', reason_id: motivo, occurred_on: hoje, request_id: null, customer_name: `Cliente fictício ${i}` })));
  const r = ok(await S.get(`/api/locavia-186/ocorrencias?from=${hoje}&to=${hoje}`, adm), 200);
  assert.deepEqual(corte(r), [5000, 5003, 5000, true]);
  assert.deepEqual(r.by_reason, [{ name: 'Motivo fictício', total: 5003 }], 'ANTES: 5.000 — "por motivo" contava só as linhas da tela');
  const arq = await baixar(`/api/locavia-186/ocorrencias.csv?from=${hoje}&to=${hoje}`, adm);
  assert.equal(arq.status, 200);
  assert.equal(arq.texto.trim().split('\n').length - 1, 5003, 'ANTES: 5.000 linhas no arquivo');
});

test('222-a: relatório de medições — cliente, situação e período antes do corte (ANTES: a medição antiga do cliente não aparecia)', async () => {
  banco((d) => {
    encher(d, 'invoice_drafts', 1, () => ({ customer_doc: '11144477735', customer_name: 'Cliente da medição antiga', status: 'rascunho', plate: null, measurement_number: 1, measurement_status: 'aprovada', measurement_at: t - 3600 }));
    encher(d, 'invoice_drafts', 2002, (i) => ({ customer_doc: '52998224725', customer_name: `Cliente fictício ${i}`, status: 'rascunho', plate: null, measurement_number: 1 + i, measurement_status: 'gerada', measurement_at: t - 3600 }));
  });
  const de = isoDay(t - 2 * DIA);
  const todas = ok(await S.get(`/api/locavia-187/relatorios/medicoes?from=${de}&to=${hoje}`, adm), 200);
  assert.deepEqual([todas.rows.length, todas.total, todas.limite, todas.cortada], [2000, 2003, 2000, true]);
  const uma = ok(await S.get(`/api/locavia-187/relatorios/medicoes?from=${de}&to=${hoje}&doc=11144477735`, adm), 200);
  assert.deepEqual(uma.rows.map((x) => x.number), [1], 'ANTES: nenhuma — a medição nº 1 ficava atrás das 2.000 de número mais alto');
  const aprov = ok(await S.get(`/api/locavia-187/relatorios/medicoes?from=${de}&to=${hoje}&status=aprovada`, adm), 200);
  assert.deepEqual([aprov.rows.length, aprov.cortada], [1, false]);
});
