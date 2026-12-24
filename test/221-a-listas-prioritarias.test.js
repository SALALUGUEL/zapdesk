// Frente 221 — avança a P-219a: as listas de tela com teto fixo que mais crescem com o uso passam a dizer quantos
// registros o filtro tem ({ total, limite, cortada }, sem mudar o formato do que a tela já recebia):
//   Conversas, fila de decisões (Governança e Alçadas), A faturar, Fechamentos de locação (e A fechar, prorrogações,
//   trocas, espera, bloqueios), Mapa/quadro/lista de reservas, Carteira, Tarefas, Documentos (GED), Sinistros, Apólices,
//   Pneus, Garantias e os inventários do Patrimônio e do Estoque (e divergências de compra).
// Defeitos que FALHAVAM antes (cada um marcado com "ANTES:" no teste):
//   - Fechamentos, A fechar, Sinistros, Apólices, Garantias e a lista de reservas cortavam os N da EMPRESA e só depois
//     tiravam o que era de outra unidade: a pessoa restrita recebia menos do que existe dela (até zero);
//   - A faturar olhava as N origens mais recentes e só depois tirava as que já estavam em rascunho ou fatura: a que
//     ainda faltava faturar sumia atrás delas;
//   - Documentos: o filtro de validade era aplicado depois do corte de 1.000 ("Sem validade" não achava nada);
//   - Reservas: os filtros por carro, empresa e unidade eram aplicados depois do corte de 3.000, e a planilha parava nos 3.000.
// Servidor de verdade (127.0.0.1), HTTP com cookie; as linhas em volume entram direto no banco (fictícias). Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { subir, ok, nowS, isoDay, DAY } from './e2e-servidor.js';

let S, adm, restrito, semNada, idRestrito;
let unA, unB, carroA, carroB, cat;
const t = nowS();
const hoje = isoDay(t);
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
async function cortada(url, teto, total, msg, quem = adm) {
  const r = ok(await S.get(url, quem), 200, msg);
  assert.deepEqual(corte(r), [teto, total, teto, true], `${msg}: ${url}`);
  return r;
}
async function inteira(url, n, teto, msg, quem = adm) {
  const r = ok(await S.get(url, quem), 200, msg);
  assert.deepEqual(corte(r), [n, n, teto, false], `${msg}: ${url}`);
  return r;
}
/** Pedido de reserva fictício: `un` = unidade; devolve os ids. */
const pedidos = (d, n, un, extra = () => ({})) => encher(d, 'reservation_requests', n, (i) => ({ code: `R${un}-${t}-${i}-${Math.random().toString(36).slice(2, 8)}`, status: 'confirmada', customer_name: `Cliente fictício ${i}`,
  category_id: cat, total_cents: 10000, created_by_type: 'user', created_by_id: 1, unit_id: un, start_at: t - 20 * DAY, end_at: t - 10 * DAY, ...extra(i) }));

before(async () => {
  S = await subir('221-a');
  idRestrito = S.user('restrito221', { perms: ['frota.ver', 'reservas.ver', 'sinistros.ver', 'manutencao.ver', 'faturamento.ver'] });
  S.user('semnada221', { perms: ['crm.ver'] });
  S.empresa(2, 'Outra Locadora 221');
  banco((d) => {
    const un = d.prepare('INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, ?, ?, 1, ?, ?)');
    unA = un.run('Unidade A', 'UA', t, t).lastInsertRowid; unB = un.run('Unidade B', 'UB', t, t).lastInsertRowid;
    d.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (?, ?)').run(idRestrito, unA);
    d.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (?, 1, 1, ?)').run(idRestrito, t);
    const car = d.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, status, unit_id, created_at, updated_at) VALUES (1, ?, 'Fiat', 'Mobi', 'disponivel', ?, ?, ?)");
    carroA = car.run('AAA1A11', unA, t, t).lastInsertRowid; carroB = car.run('BBB2B22', unB, t, t).lastInsertRowid;
    cat = d.prepare('SELECT id FROM vehicle_categories WHERE company_id = 1 ORDER BY id LIMIT 1').pluck().get();
  });
  adm = await S.login('admin', 'admin123');
  restrito = await S.login('restrito221');
  semNada = await S.login('semnada221');
});
after(async () => { await S?.stop(); });

test('221 (P-219a): Conversas — a caixa de entrada diz quantas conversas o filtro tem; a procura olha todas', async () => {
  banco((d) => {
    encher(d, 'chats', 302, (i) => ({ id: `55659${String(90000000 + i)}@c.us`, phone: `55659${String(90000000 + i)}`, name: `Contato Fictício ${i}`, status: 'fila', last_message: 'olá', last_at: t - i, unread: 0 }));
    encher(d, 'chats', 1, () => ({ id: '5565911112222@c.us', phone: '5565911112222', name: 'Zulmira Antiga', status: 'fila', last_message: 'bom dia', last_at: t - 90 * DAY, unread: 0 }));
  });
  const r = ok(await S.get('/api/chats?filter=fila', adm));
  assert.deepEqual([r.chats.length, r.total, r.limite, r.cortada], [300, 303, 300, true], 'ANTES: [300, undefined, undefined, undefined]');
  assert.ok(r.counts && 'fila' in r.counts, 'o formato que a tela consome continua igual');
  assert.ok(!r.chats.some((c) => c.name === 'Zulmira Antiga'), 'a de movimento mais antigo ficou além das 300');
  const q = ok(await S.get('/api/chats?filter=fila&q=zulmira', adm));
  assert.deepEqual([q.chats.length, q.total, q.cortada], [1, 1, false], 'a procura olha todas as conversas');
  const m = ok(await S.get('/api/chats?filter=minhas', adm));
  assert.deepEqual([m.chats.length, m.total, m.cortada], [0, 0, false]);
  assert.equal((await S.get('/api/chats?filter=fila')).status, 401, 'sem sessão não lista');
});

test('221 (P-219a): fila de decisões (Governança e Alçadas) — avisa quando um tipo tem mais pendências do que a fila olha', async () => {
  banco((d) => encher(d, 'suppliers', 502, (i) => ({ name: `Fornecedor em análise ${i}`, cnpj: String(10000000000000 + i), status: 'em_analise' })));
  const g = ok(await S.get('/api/governanca/decisoes', adm));
  assert.deepEqual([g.list.length, g.total, g.limite, g.cortada], [500, null, 500, true], 'ANTES: [500, undefined, undefined, undefined]');
  assert.deepEqual(g.origens, ['Fornecedor em análise']);
  const outro = ok(await S.get('/api/governanca/decisoes?tipo=reserva', adm));
  assert.deepEqual([outro.total, outro.cortada], [outro.list.length, false], 'outro tipo: fila inteira');
  // alçadas: sem regra de alçada a fila fica vazia, mas a origem cheia é avisada (500 OS em orçamento)
  banco((d) => {
    encher(d, 'fleet_work_orders', 501, (i) => ({ number: 7000 + i, vehicle_id: carroA, plate: 'AAA1A11', kind: 'corretiva', status: 'orcamento', problem: 'Orçamento fictício', opened_date: hoje, total_cents: 50000, created_by: 1 }));
    encher(d, 'alc_decisions', 503, (i) => ({ tipo: 'os', ref_id: i, decision: 'aprovado', user_id: 1, valor_cents: 1000, at: t - i }));
  });
  const a = ok(await S.get('/api/alcadas/fila', adm));
  assert.deepEqual([a.total, a.limite, a.cortada, a.origens?.length], [null, 500, true, 1], 'ANTES: sem aviso');
  const h = ok(await S.get('/api/alcadas/historico', adm));
  assert.deepEqual(corte(h), [500, 503, 500, true], 'histórico das alçadas');
  assert.deepEqual(corte(ok(await S.get('/api/alcadas/historico?tipo=os&ref_id=7', adm))), [1, 1, 500, false]);
});

test('221 (P-219a): A faturar — o que já está em rascunho ou fatura sai antes do corte (ANTES: a multa ainda por faturar sumia atrás de 500 já em rascunho)', async () => {
  let ids, livre;
  banco((d) => {
    ids = encher(d, 'fleet_fines', 500, (i) => ({ plate: 'AAA1A11', vehicle_id: carroA, ait: `AIT${i}`, infraction_date: '2026-05-10', payment_due: '2026-06-01', amount_cents: 13016, charge: 'cobrar', doc: '52998224725', customer_name: 'Cliente Fictício', status: 'identificada' }));
    encher(d, 'billing_origin_locks', 500, (i) => ({ origin_type: 'multa', origin_id: ids[i - 1], draft_id: 1, status: 'ativa' }));
    livre = encher(d, 'fleet_fines', 1, () => ({ plate: 'BBB2B22', vehicle_id: carroB, ait: 'AITLIVRE', infraction_date: '2026-07-10', payment_due: '2026-08-01', amount_cents: 13016, charge: 'cobrar', doc: '52998224725', customer_name: 'Cliente Fictício', status: 'identificada' }))[0];
  });
  const r = ok(await S.get('/api/faturamento/a-faturar?origem=multa', adm));
  assert.deepEqual(r.list.map((x) => x.id), [livre], 'ANTES: lista vazia (as 500 de vencimento mais próximo estavam todas em rascunho)');
  assert.deepEqual([r.total, r.limite, r.cortada, r.origem], [1, 500, false, 'multa']);
  // lista cheia de verdade: 501 multas livres a mais → cortada, com o total
  banco((d) => encher(d, 'fleet_fines', 501, (i) => ({ plate: 'AAA1A11', vehicle_id: carroA, ait: `AITB${i}`, infraction_date: '2026-05-10', payment_due: '2026-06-15', amount_cents: 13016, charge: 'cobrar', doc: '52998224725', customer_name: 'Cliente Fictício', status: 'identificada' })));
  assert.deepEqual(corte(ok(await S.get('/api/faturamento/a-faturar?origem=multa', adm))), [500, 502, 500, true]);
  // restrito à unidade A: não vê a multa do carro da unidade B; lista cortada e filtrada depois do banco → sem total
  const rr = ok(await S.get('/api/faturamento/a-faturar?origem=multa', restrito));
  assert.ok(rr.list.every((x) => x.placa === 'AAA1A11'), 'nada da outra unidade');
  assert.equal(rr.cortada, true);
  assert.deepEqual(corte(ok(await S.get('/api/faturamento/a-faturar?origem=cobranca', adm))), [0, 0, 500, false]);
  assert.equal((await S.get('/api/faturamento/a-faturar', semNada)).status, 403);
});

test('221 (P-219a): Fechamentos e A fechar — total; a pessoa restrita vê os da unidade dela (ANTES: cortava 300 da empresa primeiro)', async () => {
  banco((d) => {
    const deB = pedidos(d, 302, unB);
    encher(d, 'rent_closings', 302, (i) => ({ reservation_id: deB[i - 1], status: 'fechado', returned_at: hoje, lines_json: '[]', sha256: 'x', closed_by: 1, closed_at: t - i }));
    const deA = pedidos(d, 5, unA);
    encher(d, 'rent_closings', 5, (i) => ({ reservation_id: deA[i - 1], status: 'fechado', returned_at: hoje, lines_json: '[]', sha256: 'x', closed_by: 1, closed_at: t - 30 * DAY - i }));
    // a fechar: carro devolvido, sem fechamento — 301 da unidade B (devolução prevista mais antiga) e 4 da unidade A
    const aFecharB = pedidos(d, 301, unB, () => ({ end_at: t - 40 * DAY }));
    const aFecharA = pedidos(d, 4, unA, () => ({ end_at: t - 5 * DAY }));
    const uso = (rid, car) => ({ vehicle_id: car, kind: 'locacao', reservation_id: rid, returned_at: hoje });
    encher(d, 'fleet_uses', 301, (i) => uso(aFecharB[i - 1], carroB));
    encher(d, 'fleet_uses', 4, (i) => uso(aFecharA[i - 1], carroA));
  });
  const r = ok(await S.get('/api/rent/fechamentos', adm));
  assert.deepEqual(corte(r), [300, 307, 300, true], 'fechamentos');
  assert.deepEqual([r.a_fechar.length, r.a_fechar_teto?.total, r.a_fechar_teto?.cortada], [300, 305, true], 'a fechar');
  const x = ok(await S.get('/api/rent/fechamentos', restrito));
  assert.deepEqual(corte(x), [5, 5, 300, false], 'ANTES: [0, undefined, undefined, undefined] — os 300 mais recentes eram todos da unidade B');
  assert.deepEqual([x.a_fechar.length, x.a_fechar_teto?.total, x.a_fechar_teto?.cortada], [4, 4, false], 'ANTES: 0 a fechar');
  assert.deepEqual(corte(ok(await S.get('/api/rent/fechamentos?status=cancelado', adm))), [0, 0, 300, false], 'filtro de situação');
  for (const url of ['/api/rent/prorrogacoes?status=pendente', '/api/rent/trocas?status=pendente', '/api/rent/espera', '/api/rent/bloqueios']) {
    const v = ok(await S.get(url, adm), 200, url);
    assert.deepEqual([v.total, v.cortada], [v.list.length, false], `${url}: lista inteira informa o total`);
  }
});

test('221 (P-219a): prorrogações, trocas, lista de espera e bloqueios — total do filtro', async () => {
  banco((d) => {
    const deB = pedidos(d, 1, unB)[0]; const deA = pedidos(d, 1, unA)[0];
    encher(d, 'rent_extensions', 2, () => ({ reservation_id: deA, old_end_at: t, new_end_at: t + DAY, old_days: 3, new_days: 4, amount_cents: 1000, calc_json: '{}', status: 'pendente', requested_at: t - DAY })); // as mais antigas
    encher(d, 'rent_extensions', 302, () => ({ reservation_id: deB, old_end_at: t, new_end_at: t + DAY, old_days: 3, new_days: 4, amount_cents: 1000, calc_json: '{}', status: 'pendente', requested_at: t }));
    encher(d, 'rent_category_changes', 302, () => ({ reservation_id: deB, from_category_id: cat, from_model_id: 1, to_category_id: cat, to_model_id: 1, kind: 'upgrade', effective_at: t, end_at_ref: t + DAY, total_days: 3, remaining_days: 2, old_total_cents: 1, new_total_cents: 2, diff_cents: 1, calc_json: '{}', status: 'pendente', requested_at: t }));
    encher(d, 'rent_waitlist', 502, (i) => ({ category_id: cat, start_at: t + i * 3600, end_at: t + i * 3600 + DAY, customer_name: `Espera ${i}`, status: 'aguardando' }));
    encher(d, 'rent_blocks', 502, (i) => ({ category_id: cat, start_at: t + i * 3600, end_at: t + 30 * DAY, qty: 1, reason: 'Bloqueio fictício', status: 'ativo' }));
  });
  await cortada('/api/rent/prorrogacoes?status=pendente', 300, 304, 'prorrogações');
  await inteira('/api/rent/prorrogacoes?status=pendente', 2, 300, 'prorrogações — restrito (ANTES: 0, as 300 mais recentes eram da unidade B)', restrito);
  await cortada('/api/rent/trocas?status=pendente', 300, 302, 'trocas');
  await inteira('/api/rent/trocas?status=pendente', 0, 300, 'trocas — restrito', restrito);
  await cortada('/api/rent/espera', 500, 502, 'lista de espera');
  await cortada('/api/rent/bloqueios', 500, 502, 'bloqueios');
});

test('221 (P-219a): Reservas (lista, mapa e quadro) — total; filtros e unidade antes do corte; a planilha leva todas', async () => {
  const de = isoDay(t + 100 * DAY); const ate = isoDay(t + 110 * DAY);
  banco((d) => {
    pedidos(d, 3002, unB, (i) => ({ start_at: t + 101 * DAY + i, end_at: t + 103 * DAY, customer_name: `Cliente do mapa ${i}` }));
    pedidos(d, 6, unA, (i) => ({ start_at: t + 105 * DAY + i, end_at: t + 106 * DAY, customer_name: i === 1 ? 'Zulmira do Mapa' : `Cliente A ${i}`, vehicle_id: carroA }));
  });
  const f = `from=${de}&to=${ate}`;
  const r = ok(await S.get(`/api/reservas-174/lista?${f}`, adm));
  assert.deepEqual(corte(r), [3000, 3008, 3000, true], 'ANTES: [3000, undefined, undefined, undefined]');
  assert.ok(r.from && r.to && r.campo, 'o resto da resposta continua igual');
  assert.deepEqual(corte(ok(await S.get(`/api/reservas-174/lista?${f}&q=zulmira`, adm))), [1, 1, 3000, false], 'a procura olha todas');
  assert.deepEqual(corte(ok(await S.get(`/api/reservas-174/lista?${f}&unit_id=${unA}`, adm))), [6, 6, 3000, false], 'ANTES: 0 — o filtro de unidade era aplicado depois do corte');
  assert.deepEqual(corte(ok(await S.get(`/api/reservas-174/lista?${f}&vehicle_id=${carroA}`, adm))), [6, 6, 3000, false], 'ANTES: 0 — o filtro de carro era aplicado depois do corte');
  const x = ok(await S.get(`/api/reservas-174/lista?${f}`, restrito));
  assert.deepEqual(corte(x), [6, 6, 3000, false], 'ANTES: 0 — restrito à unidade A');
  assert.deepEqual(corte(ok(await S.get(`/api/reservas-174/lista?${f}&q=${encodeURIComponent('Cliente do mapa')}`, restrito))), [0, 0, 3000, false], 'a procura não acha nem conta a outra unidade');
  const m = ok(await S.get(`/api/reservas-174/mapa?from=${de}&days=11`, adm));
  assert.deepEqual([m.lista_cortada, m.lista_total, m.lista_limite, m.total], [true, 3008, 3000, 3000], 'mapa: `total` continua sendo o que foi desenhado');
  const mr = ok(await S.get(`/api/reservas-174/mapa?from=${de}&days=11`, restrito));
  assert.deepEqual([mr.lista_cortada, mr.total], [undefined, 6], 'mapa do restrito: inteiro');
  const k = ok(await S.get(`/api/reservas-174/kanban?from=${de}&to=${ate}&filtro=entregas`, adm));
  assert.deepEqual([k.lista_cortada, k.lista_total], [true, 3008]);
  const csv = await baixar(`/api/reservas-174/lista.csv?${f}`, adm);
  assert.equal(csv.status, 200);
  assert.equal(csv.texto.trim().split('\r\n').length, 3009, 'cabeçalho + as 3.008 reservas (ANTES: 3.000, sem aviso)');
  assert.equal((await S.get(`/api/reservas-174/lista?${f}`)).status, 401, 'sem sessão não lista');
});

test('221 (P-219a): Carteira, Tarefas e Documentos — total do filtro; o filtro de validade olha todos os documentos', async () => {
  banco((d) => {
    encher(d, 'customers', 2003, (i) => ({ name: `Cliente da carteira ${String(i).padStart(4, '0')}`, owner_id: 1, stage: 'cliente' }));
    encher(d, 'tasks', 503, (i) => ({ title: `Tarefa fictícia ${i}`, assignee_id: 1, created_by: 1, status: 'aberta', priority: 'normal', due_date: hoje }));
    encher(d, 'tasks', 1, () => ({ title: 'Tarefa antiga da Zulmira', assignee_id: 1, created_by: 1, status: 'aberta', priority: 'baixa', due_date: '2031-01-01' }));
    encher(d, 'tasks', 3, () => ({ company_id: 2, title: 'De outra empresa', assignee_id: 1, created_by: 1, status: 'aberta' }));
    encher(d, 'ged_documents', 1002, (i) => ({ number: i, title: `Documento fictício ${i}`, category: 'contrato', expires_at: '2020-01-01', status: 'ativo', confidentiality: 'interno', created_by: 1 }));
    encher(d, 'ged_documents', 3, (i) => ({ number: 5000 + i, title: `Política sem validade ${i}`, category: 'politica', expires_at: null, status: 'ativo', confidentiality: 'interno', created_by: 1 }));
    encher(d, 'ged_documents', 2, (i) => ({ number: 6000 + i, title: `Licença em dia ${i}`, category: 'licenca', expires_at: '2040-01-01', status: 'ativo', confidentiality: 'interno', created_by: 1 }));
  });
  const c = ok(await S.get('/api/crm-174/carteira?owner=1', adm));
  assert.deepEqual([c.clientes.length, c.clientes_teto], [2000, { total: 2003, limite: 2000, cortada: true }], 'ANTES: sem clientes_teto');
  assert.equal(typeof c.total, 'number', '`total` continua sendo o total de clientes da empresa');
  assert.equal(ok(await S.get('/api/crm-174/carteira', adm)).clientes_teto, undefined, 'sem responsável escolhido não há lista');

  await cortada('/api/tarefas?scope=minhas&status=abertas', 500, 504, 'tarefas');
  await inteira('/api/tarefas?scope=minhas&status=abertas&q=zulmira', 1, 500, 'a procura olha todas as tarefas');
  await inteira('/api/tarefas?scope=minhas&status=concluida', 0, 500, 'filtro de situação');
  assert.deepEqual(corte(ok(await S.get('/api/tarefas?scope=minhas', semNada))), [0, 0, 500, false], 'cada pessoa só conta as suas');

  await cortada('/api/ged/documentos', 1000, 1007, 'documentos');
  await inteira('/api/ged/documentos?vencimento=sem_validade', 3, 1000, 'ANTES: 0 — "Sem validade" ficava além do corte de 1.000');
  await inteira('/api/ged/documentos?vencimento=ok', 2, 1000, 'ANTES: 0 — "Em dia" ficava além do corte');
  await cortada('/api/ged/documentos?vencimento=vencido', 1000, 1002, 'vencidos');
  await cortada('/api/ged/documentos?vencimento=alerta', 1000, 1002, 'vencidos e vencendo');
  await inteira('/api/ged/documentos?vencimento=vencendo', 0, 1000, 'vencendo');
  await inteira(`/api/ged/documentos?q=${encodeURIComponent('Política sem validade 2')}`, 1, 1000, 'a procura olha todos os documentos');
  assert.equal((await S.get('/api/ged/documentos', semNada)).status, 403);
});

test('221 (P-219a): Sinistros, Apólices, Pneus e Garantias — total; a pessoa restrita vê os da unidade dela (ANTES: cortava da empresa primeiro)', async () => {
  banco((d) => {
    encher(d, 'fleet_claims', 502, (i) => ({ number: i, vehicle_id: carroB, plate: 'BBB2B22', kind: 'colisao', status: 'aberto', occurred_date: hoje, description: `Sinistro fictício ${i}`, created_by: 1 }));
    encher(d, 'fleet_claims', 4, (i) => ({ number: 9000 + i - 9999, vehicle_id: carroA, plate: 'AAA1A11', kind: 'colisao', status: 'aberto', occurred_date: hoje, description: i === 1 ? 'Batida na Avenida Zulmira' : 'Sinistro da unidade A', created_by: 1 }));
    const pb = encher(d, 'fleet_insurance_policies', 502, (i) => ({ policy_number: `APB${i}`, insurer_name: 'Seguradora Fictícia', start_date: '2026-01-01', end_date: '2030-01-01', status: 'ativa', created_by: 1 }));
    encher(d, 'fleet_insurance_policy_vehicles', 502, (i) => ({ policy_id: pb[i - 1], vehicle_id: carroB }));
    const pa = encher(d, 'fleet_insurance_policies', 3, (i) => ({ policy_number: `APA${i}`, insurer_name: 'Seguradora Fictícia', start_date: '2026-01-01', end_date: '2035-01-01', status: 'ativa', created_by: 1 }));
    encher(d, 'fleet_insurance_policy_vehicles', 3, (i) => ({ policy_id: pa[i - 1], vehicle_id: carroA }));
    encher(d, 'fleet_tires', 1002, (i) => ({ code: `PB${String(i).padStart(4, '0')}`, brand: 'Marca', status: 'montado', vehicle_id: carroB, position: 'DE' }));
    encher(d, 'fleet_tires', 5, (i) => ({ code: `PZ${i}`, brand: 'Zulmira Pneus', status: 'montado', vehicle_id: carroA, position: 'DD' }));
    encher(d, 'fleet_warranties', 1002, (i) => ({ vehicle_id: carroB, description: `Garantia fictícia ${i}`, start_date: '2026-12-01', end_date: '2035-01-01', status: 'ativa' }));
    encher(d, 'fleet_warranties', 3, (i) => ({ vehicle_id: carroA, description: `Garantia da unidade A ${i}`, start_date: '2026-01-01', end_date: '2035-01-01', status: 'ativa' }));
  });
  await cortada('/api/sinistros/sinistros', 500, 506, 'sinistros');
  await inteira('/api/sinistros/sinistros?q=zulmira', 1, 500, 'a procura olha todos os sinistros');
  await inteira('/api/sinistros/sinistros', 4, 500, 'sinistros — restrito (ANTES: 0)', restrito);
  await inteira('/api/sinistros/sinistros?q=BBB2B22', 0, 500, 'restrito: a procura não acha a outra unidade', restrito);
  await cortada('/api/sinistros/apolices', 500, 505, 'apólices');
  await inteira('/api/sinistros/apolices?q=APA2', 1, 500, 'a procura olha todas as apólices');
  await inteira('/api/sinistros/apolices', 3, 500, 'apólices — restrito (ANTES: 0)', restrito);
  const p = await cortada('/api/frota/pneus', 1000, 1007, 'pneus');
  assert.ok(p.summary, 'o resto da resposta continua igual');
  await inteira('/api/frota/pneus?q=zulmira', 5, 1000, 'a procura olha todos os pneus');
  await inteira('/api/frota/pneus', 5, 1000, 'pneus — restrito', restrito);
  const g = await cortada('/api/frota/garantias?status=vigentes', 1000, 1005, 'garantias');
  assert.ok(g.summary && Array.isArray(g.alerts));
  await inteira('/api/frota/garantias?status=vigentes', 3, 1000, 'garantias — restrito (ANTES: 0)', restrito);
  await inteira('/api/frota/garantias?status=canceladas', 0, 1000, 'filtro de situação');
  for (const url of ['/api/sinistros/sinistros', '/api/frota/garantias']) assert.equal((await S.get(url, semNada)).status, 403, url);
});

test('221 (P-219a): inventários do Patrimônio e do Estoque e divergências de compra — total do filtro', async () => {
  banco((d) => {
    encher(d, 'pat_inventories', 203, (i) => ({ title: `Inventário fictício ${i}`, started_at: hoje, status: 'encerrado' }));
    const local = encher(d, 'stock_locations', 1, () => ({ name: 'Almoxarifado fictício' }))[0];
    encher(d, 'stock_counts', 303, (i) => ({ number: i, location_id: local, status: 'aprovado', created_by: 1 }));
    const compra = encher(d, 'purchases', 1, () => ({ number: 1, title: 'Compra fictícia', status: 'recebida', created_by: 1 }))[0];
    encher(d, 'purchase_divergences', 503, () => ({ purchase_id: compra, kind: 'quantidade', description: 'Veio a menos', status: 'aberta', created_by: 1 }));
  });
  await cortada('/api/patrimonio/inventarios', 200, 203, 'inventários do patrimônio');
  await cortada('/api/compras/inventarios', 300, 303, 'inventários do estoque');
  await inteira('/api/compras/inventarios?status=abertos', 0, 300, 'filtro de situação');
  const dv = await cortada('/api/compras/divergencias?status=aberta', 500, 503, 'divergências');
  assert.ok(Array.isArray(dv.por_fornecedor) && dv.kinds, 'o resto da resposta continua igual');
  await inteira('/api/compras/divergencias?status=resolvida', 0, 500, 'filtro de situação');
  for (const url of ['/api/patrimonio/inventarios', '/api/compras/inventarios', '/api/compras/divergencias']) assert.equal((await S.get(url, semNada)).status, 403, url);
});

test('221 (P-219a): as telas mostram o aviso pelo mesmo ajudante da 215', { skip: !fs.existsSync(new URL('../public/app.js', import.meta.url)) }, () => {
  const ler = (f) => fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
  const esperado = {
    'governanca.js': ["'itens'"], 'alcadas.js': ["'itens'", "'decisões'"], 'faturamento-completo.js': ["'itens a faturar'"],
    'rent.js': ["'locações a fechar'", "'fechamentos'", "'prorrogações aguardando decisão'", "'trocas aguardando decisão'", "'pessoas na lista de espera'", "'bloqueios ativos'"],
    'frente174.js': ["'reservas do período'", "'reservas'", "'clientes desta carteira'"], 'tarefas.js': ["'tarefas'"], 'ged.js': ["'documentos'"],
    'sinistros.js': ["'sinistros'", "'apólices'"], 'frota-cuidados.js': ["'pneus'", "'garantias'"], 'patrimonio.js': ["'inventários'"], 'suprimentos.js': ["'inventários'", "'divergências'"],
  };
  for (const [arq, nomes] of Object.entries(esperado)) {
    const txt = ler(arq);
    for (const nome of nomes) assert.match(txt, new RegExp(`avisoTeto(Html)?\\?\\.\\([^\\n]{1,200}, ${nome}, `), `${arq}: aviso de ${nome}`);
  }
  const app = ler('app.js');
  assert.match(app, /state\.chatsTeto = cortada \? \{ total, vieram: chats\.length \} : null;/, 'Conversas: guarda o corte que veio do servidor');
  assert.match(app, /if \(state\.chatsTeto\) \$\('#chatList'\)\.insertAdjacentHTML\('beforeend', `<li class="muted none aviso-teto"/, 'Conversas: aviso no fim da lista, sem data-id (não é clicável)');
});
