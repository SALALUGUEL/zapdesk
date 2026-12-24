// Frente 221 (P-219a), segunda parte — as demais listas de tela com teto fixo passam a devolver { total, limite, cortada }
// sem mudar o formato: Faturamento (rascunhos, OS a preparar, contas a pagar de multa, multas sem conta, parâmetros por
// cliente), Despesas, Fiscal (notas com retenção, apurações, guias), Portal (solicitações, fornecedores, pedidos de acesso),
// Licitações e contratos públicos, acordos de cobrança, extrato a conciliar, notas de entrada, rascunhos financeiros,
// Assistência 24h, taxas e movimentações de veículo, LGPD, lotes de migração, restrições e mesclagens do CRM, cupons,
// envios, indicações, convites de pesquisa, mapas de cotação e exceções de licença.
// Defeitos que FALHAVAM antes (marcados com "ANTES:"):
//   - Assistência 24h, taxas e movimentações de veículo cortavam os N da EMPRESA e só depois tiravam os carros de outra
//     unidade: a pessoa restrita recebia menos do que existe dela (até zero);
//   - o arquivo de notas de entrada (Impressos) parava nas 1.000 notas da tela.
// Servidor de verdade (127.0.0.1), HTTP com cookie; as linhas em volume entram direto no banco (fictícias). Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { subir, ok, nowS, isoDay } from './e2e-servidor.js';

let S, adm, restrito, idRestrito, unA, unB, carroA, carroB;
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

before(async () => {
  S = await subir('221-b');
  idRestrito = S.user('restrito221b', { perms: ['frota.ver', 'assistencia.ver', 'reservas.ver'] });
  banco((d) => {
    const un = d.prepare('INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, ?, ?, 1, ?, ?)');
    unA = un.run('Unidade A', 'UA', t, t).lastInsertRowid; unB = un.run('Unidade B', 'UB', t, t).lastInsertRowid;
    d.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (?, ?)').run(idRestrito, unA);
    d.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (?, 1, 1, ?)').run(idRestrito, t);
    const car = d.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, status, unit_id, created_at, updated_at) VALUES (1, ?, 'Fiat', 'Mobi', 'disponivel', ?, ?, ?)");
    carroA = car.run('AAA1A11', unA, t, t).lastInsertRowid; carroB = car.run('BBB2B22', unB, t, t).lastInsertRowid;
  });
  adm = await S.login('admin', 'admin123');
  restrito = await S.login('restrito221b');
});
after(async () => { await S?.stop(); });

test('221-b: listas que só cortavam passam a dizer o total (formato igual: list + total/limite/cortada)', async () => {
  await cortaEAvisa('/api/portal/requests?status=', 'portal_requests', 300, (i) => ({ protocol: `P221-${i}`, audience: 'cliente', type: 'outros', status: 'nova', name: `Pessoa fictícia ${i}`, created_at: t - i, updated_at: t }));
  await cortaEAvisa('/api/licitacoes/licitacoes?status=', 'gov_bids', 500, (i) => ({ organ: `Órgão fictício ${i}`, status: 'analise' }));
  await cortaEAvisa('/api/crm/relacionamento/mesclagens', 'crm_merges', 200, (i) => ({ into_id: 1, from_id: 1000 + i, at: t - i }));
  const cupom = banco((d) => encher(d, 'mkt_coupons', 1, () => ({ code: 'FICT221' }))[0]);
  await cortaEAvisa('/api/marketing/usos', 'mkt_coupon_uses', 500, (i) => ({ coupon_id: cupom, created_at: t - i }));
  await cortaEAvisa('/api/frota-patrimonio/rascunhos?status=rascunho', 'p170_fin_drafts', 1000, (i) => ({ origin: 'os', origin_id: i, status: 'rascunho', amount_cents: 100, due_date: hoje }));
  await cortaEAvisa('/api/seguranca/lgpd/pedidos?status=', 'lgpd_requests', 500, (i) => ({ code: `LG221-${i}`, titular_nome: `Titular fictício ${i}`, status: 'recebido' }));
});

test('221-b: Assistência 24h — o escopo de unidade entra na consulta (ANTES: cortava 500 da empresa e a pessoa restrita ficava sem os dela)', async () => {
  // 503 chamados abertos de carro da unidade B (mais urgentes: prazo menor) e 4 da unidade A
  banco((d) => {
    encher(d, 'ass_calls', 503, (i) => ({ number: i, status: 'aberto', vehicle_id: carroB, plate: 'BBB2B22', due_at: t + i, created_at: t, updated_at: t }));
    encher(d, 'ass_calls', 4, (i) => ({ number: 600 + i, status: 'aberto', vehicle_id: carroA, plate: 'AAA1A11', due_at: t + 9000 + i, created_at: t, updated_at: t }));
  });
  const todos = ok(await S.get('/api/assistencia/chamados', adm), 200, 'adm');
  assert.deepEqual(corte(todos), [500, 507, 500, true], 'quem vê tudo: 500 de 507');
  const r = ok(await S.get('/api/assistencia/chamados', restrito), 200, 'restrito');
  assert.deepEqual(corte(r), [4, 4, 500, false], 'ANTES: 0 — os 4 da unidade A ficavam atrás dos 500 da unidade B');
  assert.ok(r.list.every((c) => c.plate === 'AAA1A11'), 'restrito só vê carro da sua unidade');
});

test('221-b: taxas e movimentações de veículo — escopo na consulta e total (ANTES: restrito recebia 0)', async () => {
  banco((d) => {
    const tipo = encher(d, 'fleet_tax_types', 1, () => ({ name: 'IPVA fictício', kind: 'ipva' }))[0];
    const taxaB = encher(d, 'fleet_taxes', 1, () => ({ vehicle_id: carroB, exercise_year: 2026, status: 'ativa' }))[0];
    const taxaA = encher(d, 'fleet_taxes', 1, () => ({ vehicle_id: carroA, exercise_year: 2026, status: 'ativa' }))[0];
    encher(d, 'fleet_tax_values', 1002, (i) => ({ tax_id: taxaB, type_id: tipo, due_date: '2026-01-01', status: 'aberto', amount_cents: 100 + i }));
    encher(d, 'fleet_tax_values', 3, (i) => ({ tax_id: taxaA, type_id: tipo, due_date: '2026-06-01', status: 'aberto', amount_cents: 100 + i }));
    encher(d, 'fleet_movements', 502, (i) => ({ vehicle_id: carroB, kind: 'saida', reason: 'locacao', at_date: hoje }));
    encher(d, 'fleet_movements', 2, (i) => ({ vehicle_id: carroA, kind: 'saida', reason: 'locacao', at_date: '2020-01-01' }));
  });
  assert.deepEqual(corte(ok(await S.get('/api/frota/taxas', adm), 200, 'taxas adm')), [1000, 1005, 1000, true], 'taxas: 1.000 de 1.005');
  const tx = ok(await S.get('/api/frota/taxas', restrito), 200, 'taxas restrito');
  assert.deepEqual(corte(tx), [3, 3, 1000, false], 'ANTES: 0 — as 3 da unidade A venciam depois das 1.000 da unidade B');
  assert.deepEqual(corte(ok(await S.get('/api/frota/movimentacoes', adm), 200, 'mov adm')), [500, 504, 500, true], 'movimentações: 500 de 504');
  const mv = ok(await S.get('/api/frota/movimentacoes', restrito), 200, 'mov restrito');
  assert.deepEqual(corte(mv), [2, 2, 500, false], 'ANTES: 0 — as 2 da unidade A eram mais antigas que as 500 da unidade B');
});

test('221-b: notas de entrada — a tela pede o total; a rota antiga continua devolvendo a lista pura; o arquivo leva todas (ANTES: 1.000)', async () => {
  banco((d) => encher(d, 'p170_nf_entries', 1004, (i) => ({ status: 'lancada', number: String(i), series: '1', supplier_name: `Fornecedor fictício ${i}`, supplier_doc: '11222333000181', entry_date: hoje, issue_date: hoje, doc_cents: 1000, taxes_cents: 0, access_key: `K${i}` })));
  const pura = ok(await S.get('/api/frota-patrimonio/nf-entrada', adm), 200, 'lista pura');
  assert.ok(Array.isArray(pura) && pura.length === 1000, 'sem o parâmetro, o formato antigo (lista) fica como era');
  const r = ok(await S.get('/api/frota-patrimonio/nf-entrada?com_total=1', adm), 200, 'com total');
  assert.deepEqual(corte(r), [1000, 1004, 1000, true], 'tela: 1.000 de 1.004');
  const arq = await baixar('/api/locavia-186/impressos/nf-entrada.csv', adm);
  assert.equal(arq.status, 200, 'arquivo');
  assert.equal(arq.texto.trim().split('\n').length - 1, 1004, 'ANTES: 1.000 — o arquivo parava no teto da tela');
});

test('221-b: as demais rotas convertidas devolvem total, limite e cortada junto com a lista (lista pequena: cortada = false)', async () => {
  const rotas = [
    ['/api/faturamento/rascunhos', 300], ['/api/faturamento/os-a-preparar', 300], ['/api/faturamento/contas-pagar-multas', 500],
    ['/api/faturamento/parametros/clientes', 1000], ['/api/faturamento/cobrancas-avulsas', 500],
    ['/api/financas/despesas?todas=1', 500], ['/api/fiscal/retencoes/notas', 500], ['/api/fiscal/apuracoes', 300], ['/api/fiscal/guias', 500], ['/api/fiscal/obrigacoes/cumpridas', 200],
    ['/api/portal/suppliers', 500], ['/api/portal/access?status=pendente', 200], ['/api/licitacoes/contratos?status=', 500], ['/api/cobranca/acordos', 500], ['/api/caixa/extrato', 500],
    ['/api/frota/autorizacoes-saida', 300], ['/api/governanca/etica/casos', 500], ['/api/migracao/lotes', 300], ['/api/precificacao/sugestoes', 200],
    ['/api/crm/relacionamento/restricoes', 300], ['/api/frota/vistoria-cobrancas', 300], ['/api/webhooks-saida/entregas', 200], ['/api/horas-uteis/feriados', 1000],
    ['/api/licenciamento/excecoes', 500], ['/api/locavia-187/mapas', 200], ['/api/locavia-187/fornecedor-solicitacoes', 200],
    ['/api/marketing/envios', 100], ['/api/marketing/indicacoes', 500], ['/api/marketing/nps-automatico', 300], ['/api/contabil/lotes', 200],
  ];
  const erros = [];
  for (const [url, limite] of rotas) {
    const res = await S.get(url, adm); const r = res.body || {};
    if (res.status !== 200) { erros.push(`${url}: HTTP ${res.status}`); continue; }
    if (!Array.isArray(r.list)) { erros.push(`${url}: a lista não está em "list"`); continue; }
    if (r.total !== r.list.length || r.limite !== limite || r.cortada !== false) erros.push(`${url}: total ${r.total}, limite ${r.limite}, cortada ${r.cortada} (vieram ${r.list.length}, teto ${limite})`);
  }
  assert.deepEqual(erros, [], 'toda rota convertida devolve total, limite e cortada');
});
