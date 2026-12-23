// Frente 216 — P-212e: as consultas que o ensaio de carga achou lentas com dois anos de dados (reforma tributária,
// inadimplentes, indicadores, painel do Lion, custo total do carro, precificação, exportação da auditoria e o portal do
// proprietário) ficaram mais rápidas com índices novos (migração 216_indices, só acréscimo) e consultas reescritas.
// Este arquivo prova, numa base PEQUENA e FICTÍCIA, que a RESPOSTA não mudou:
//   1. cada relatório dá exatamente o mesmo resultado COM e SEM os índices novos (índice só muda o caminho, não a conta);
//   2. cada consulta reescrita dá o mesmo que a consulta de ANTES da 216, reescrita aqui como referência;
//   3. nada ficou guardado em memória: um registro novo aparece na leitura seguinte.
// Os tempos (antes/depois, base de 3.000 clientes) estão em docs/DESEMPENHO-216.md. Sem rede. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fixarRelogio, soltarRelogio } from './apoio-relogio.js';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-216a-'));
fixarRelogio('2026-12-28T09:30:00-04:00');
const HOJE = '2026-12-28';

let db, M = {}, admin, ent, carros = [], clientes = [], dono;
// sorteio determinístico (a base é sempre a mesma)
let semente = 216;
const rnd = (n) => { semente = (semente * 1103515245 + 12345) % 2147483648; return Math.floor(semente / 65536) % n; }; // bits altos (os baixos se repetem)
const dia = (base, n) => new Date(Date.parse(`${base}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const seg = (iso) => Math.floor(Date.parse(`${iso}T12:00:00-04:00`) / 1000);
const colsDe = new Map();
/** INSERT genérico: preenche as colunas obrigatórias que o teste não informou (0, '' ou '{}'). */
function ins(tabela, v) {
  if (!colsDe.has(tabela)) colsDe.set(tabela, db.prepare(`PRAGMA table_info(${tabela})`).all());
  const cols = colsDe.get(tabela); const reg = { ...v };
  for (const c of cols) if (c.notnull && c.dflt_value == null && !c.pk && !(c.name in reg)) reg[c.name] = /_json$/.test(c.name) ? '{}' : /INT|REAL|NUM/i.test(c.type) ? 0 : '';
  const ks = Object.keys(reg).filter((k) => cols.some((c) => c.name === k));
  assert.deepEqual(Object.keys(reg).filter((k) => !ks.includes(k)), [], `colunas que não existem em ${tabela}`);
  return Number(db.prepare(`INSERT INTO ${tabela} (${ks.join(', ')}) VALUES (${ks.map(() => '?').join(', ')})`).run(...ks.map((k) => reg[k])).lastInsertRowid);
}
const indices216 = () => db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx216_%' ORDER BY name").all();
/** Roda `fn` sem os índices da 216 e os recria depois, exatamente como eram. */
function semIndices(fn) {
  const idx = indices216();
  assert.ok(idx.length >= 10);
  for (const i of idx) db.exec(`DROP INDEX ${i.name}`);
  try { assert.equal(indices216().length, 0); return fn(); } finally { for (const i of idx) db.exec(i.sql); }
}
const limpo = (x) => JSON.parse(JSON.stringify(x));

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  M.idx = await import('../src/core/indices-216.js');
  M.fiscal = await import('../src/fiscal.js');
  M.fat = await import('../src/faturamento-completo.js');
  M.inad = await import('../src/core/inadimplencia.js');
  M.bi = await import('../src/bi.js');
  M.painel = await import('../src/lion/dashboard.js');
  M.desmob = await import('../src/frota/desmobilizacao.js');
  M.rent = await import('../src/frota/rentabilidade.js');
  M.preco = await import('../src/precificacao.js');
  M.seg = await import('../src/seguranca.js');
  M.portais = await import('../src/portal/portais.js');
  admin = { type: 'user', user: db.prepare("SELECT * FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get() };
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra-216a', 0)").run();
  ent = db.prepare('SELECT id FROM legal_entities WHERE company_id = 1 ORDER BY is_default DESC, id LIMIT 1').get()?.id
    ?? ins('legal_entities', { company_id: 1, razao: 'Locadora Fictícia 216 LTDA', fantasia: 'Fictícia', cnpj: '11222333000181', is_default: 1, active: 1 });
  const cat = db.prepare('SELECT * FROM vehicle_categories WHERE company_id = 1 AND active = 1 ORDER BY position, name').all();
  // tipos de receita do Fiscal (em produção entram pela "carga de referência", por clique de uma pessoa)
  if (!db.prepare('SELECT 1 FROM fiscal_revenue_types WHERE company_id = 1').get()) for (const t of M.fiscal.REF_REVENUE_TYPES) ins('fiscal_revenue_types', { company_id: 1, key: t.key, name: t.name, in_gross: t.in_gross, iss_applies: t.iss_applies, active: 1 });
  db.transaction(() => {
    for (let i = 0; i < 14; i++) clientes.push({ id: ins('customers', { company_id: 1, type: i % 3 ? 'pf' : 'pj', name: `Cliente Fictício ${i}`, doc: String(52998224700 + i * 7), phone: `55659990000${String(i).padStart(2, '0')}`, stage: 'cliente' }), doc: String(52998224700 + i * 7), name: `Cliente Fictício ${i}` });
    dono = clientes[0];
    for (let i = 0; i < 8; i++) {
      carros.push(ins('fleet_vehicles', { company_id: 1, plate: `FIC${i}A${String(10 + i)}`, brand: 'Marca', model: `Modelo ${i % 3}`, year: 2023, category: cat[i % Math.max(1, cat.length)]?.name || 'Econômico', status: 'disponivel',
        purchase_cents: 8000000 + i * 100000, purchase_date: '2024-06-01', fixed_monthly_cents: 30000 + i * 1000,
        owner_customer_id: i < 4 ? dono.id : null, owner_since: i < 4 ? ['2025-01-01', '2026-10-15', '2026-10-15', '2027-02-01'][i] : null }));
    }
    // dois anos de locações, contratos, faturas, cobranças, multas, oficina e vistorias
    let numero = 0;
    for (let k = 0; k < 150; k++) {
      const c = clientes[rnd(clientes.length)]; const v = carros[rnd(carros.length)];
      const ini = dia('2025-01-03', rnd(720)); const dur = 1 + rnd(40); const fim = dia(ini, dur);
      const total = 30000 + rnd(400000);
      const rid = ins('reservation_requests', { company_id: 1, code: `R216-${k}`, status: ['aprovada', 'aprovada', 'pendente', 'cancelada'][rnd(4)], customer_name: c.name, customer_doc: k % 5 ? c.doc : null, customer_id: k % 4 ? c.id : null,
        total_cents: total, approved_total_cents: total, approved_at: k % 3 ? seg(ini) : null, created_by_type: 'user', created_at: seg(dia(ini, -3)), updated_at: seg(ini), start_at: `${ini}T09:00`, end_at: `${fim}T09:00` });
      const st = ['rascunho', 'enviado', 'aceito', 'assinado', 'assinado', 'cancelado'][rnd(6)];
      const kid = ins('contracts', { company_id: 1, number: `C216-${k}`, reservation_id: rid, reservation_version: 1, customer_id: k % 4 ? c.id : null, template_version: 1, status: st, total_cents: total, created_by: admin.user.id,
        created_at: seg(dia(ini, -2)), updated_at: seg(ini), accepted_at: ['aceito', 'assinado'].includes(st) ? seg(dia(ini, -1)) : null, signed_at: st === 'assinado' ? seg(ini) : null, cancelled_at: st === 'cancelado' ? seg(ini) : null, entity_id: ent });
      const devolvido = fim <= HOJE && k % 9 ? fim : null;
      const uso = ins('fleet_uses', { company_id: 1, vehicle_id: v, kind: k % 11 ? 'locacao' : 'substituto', customer_id: c.id, customer_name: c.name, doc: c.doc, start_date: ini, end_date: fim, returned_at: devolvido,
        km_out: 1000 + k * 10, km_in: devolvido ? 1000 + k * 10 + rnd(3000) : null, amount_cents: k % 6 ? total : null, reservation_id: k % 2 ? rid : null, contract_id: kid, created_at: seg(ini), updated_at: seg(ini) });
      const emissao = dia(ini, rnd(5)); const venc = dia(emissao, 10 + rnd(20));
      const stf = ['emitida', 'paga', 'paga', 'paga', 'cancelada', 'emitida'][rnd(6)];
      const pago = stf === 'paga' ? dia(venc, rnd(40) - 5) : null;
      numero += 1;
      const fin = ins('fin_entries', { company_id: 1, audience: 'cliente', doc: k % 7 ? c.doc : '', customer_id: k % 3 ? c.id : null, name: c.name, description: `Fatura ${numero}`, amount_cents: total, received_cents: k % 8 ? null : Math.floor(total / 3),
        due_date: venc, status: stf === 'paga' ? 'pago' : stf === 'cancelada' ? 'cancelado' : 'aberto', paid_at: pago, source: 'faturamento', plate: null, created_at: seg(emissao), updated_at: seg(emissao) });
      const inv = ins('invoices', { company_id: 1, entity_id: ent, number: numero, customer_id: c.id, customer_name: c.name, customer_doc: c.doc, contract_id: kid, reservation_id: k % 2 ? rid : null,
        competence: k % 4 ? emissao.slice(0, 7) : null, issue_date: emissao, due_date: venc, status: stf, subtotal_cents: total, discount_cents: 0, total_cents: total, fin_entry_id: fin, paid_at: pago, created_at: seg(emissao), updated_at: seg(emissao) });
      ins('invoice_items', { invoice_id: inv, position: 1, description: 'Locação', qty_milli: 1000, unit_cents: total - 5000, total_cents: total - 5000, fiscal_revenue_type: k % 5 ? 'locacao' : null });
      ins('invoice_items', { invoice_id: inv, position: 2, description: 'Taxa', qty_milli: 1000, unit_cents: 5000, total_cents: 5000, fiscal_revenue_type: ['servicos', 'locacao', 'reembolso', 'outros'][k % 4] });
      if (k % 4 === 0) ins('fleet_fines', { company_id: 1, plate: `FIC${carros.indexOf(v)}A${String(10 + carros.indexOf(v))}`, vehicle_id: k % 8 ? v : null, infraction_date: dia(ini, rnd(dur)), amount_cents: 13016 + rnd(20000), charged_cents: k % 8 ? 0 : 13016, charge: k % 8 ? 'a_definir' : 'cobrada', status: 'recebida', use_id: uso, created_at: seg(ini), updated_at: seg(ini) });
      if (k % 5 === 0) {
        const feita = k % 10 === 0;
        ins('fleet_work_orders', { company_id: 1, number: k + 1, vehicle_id: v, plate: 'X', kind: 'corretiva', status: feita ? 'concluida' : 'aberta', problem: 'Revisão fictícia', opened_date: ini, finished_date: feita ? dia(ini, 2) : null, total_cents: 45000 + rnd(90000), final_cost_cents: feita ? 50000 + rnd(90000) : null, created_by: admin.user.id, created_at: seg(ini), updated_at: seg(ini) });
        ins('fleet_services', { company_id: 1, vehicle_id: v, kind: k % 2 ? 'revisao' : 'manutencao', status: 'feita', date: dia(ini, 2), cost_cents: 20000 + rnd(50000), created_at: seg(ini), updated_at: seg(ini) });
      }
      if (k % 6 === 0) ins('fleet_inspections', { company_id: 1, vehicle_id: v, use_id: uso, kind: 'devolucao', created_at: seg(fim), source: k % 12 ? 'portal' : 'equipe', review_status: k % 12 ? 'pendente' : null });
    }
    // cobranças avulsas (vencidas, a vencer, de fornecedor, de outra empresa, só com CPF, só com cadastro)
    for (let k = 0; k < 60; k++) {
      const c = clientes[rnd(clientes.length)];
      ins('fin_entries', { company_id: k % 13 ? 1 : 2, audience: k % 9 ? 'cliente' : 'fornecedor', doc: k % 4 ? c.doc : '', customer_id: k % 3 ? c.id : null, name: c.name, description: `Avulsa ${k}`, amount_cents: 10000 + rnd(90000),
        received_cents: k % 5 ? null : 10000 + rnd(90000), due_date: k % 17 ? dia('2026-10-01', rnd(120)) : null, status: ['aberto', 'aberto', 'aberto', 'pago', 'cancelado'][rnd(5)], source: 'manual', created_at: 1, updated_at: 1 });
    }
    // auditoria: mais de duas páginas de 500
    const acoes = ['login.ok', 'reserva.aprovada', 'fatura.emitida', 'contrato.assinado', 'frota.saida', 'backup.feito'];
    for (let k = 0; k < 1300; k++) ins('audit_log', { company_id: k % 97 ? 1 : 2, actor_type: ['user', 'lion', 'system'][k % 3], actor_id: k % 3 ? String(k % 5) : String(admin.user.id), action: acoes[k % acoes.length], entity: k % 4 ? 'reserva' : null, entity_id: k % 4 ? String(k) : null, detail: k % 2 ? JSON.stringify({ valor: k, obs: `fictício ${k}` }) : null, at: seg('2026-06-01') + k * 7919 });
  })();
  for (const kind of ['frota', 'proprietario']) ins('portal_profiles', { company_id: 1, kind, customer_id: dono.id, active: 1, created_at: 1, updated_at: 1 });
});
after(() => { soltarRelogio(); try { db.close(); } catch { /* já fechado */ } fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

const conta = () => ({ id: 9001, audience: 'cliente', doc: dono.doc, name: dono.name, company_id: 1 });
/** Todos os relatórios mexidos na 216, como a tela e as exportações os recebem. */
function relatorios() {
  return limpo({
    reforma: M.fiscal.simulateReform(1, admin, {}),
    inadimplentes: M.fat.listDelinquents(1, admin),
    indicadores: M.bi.indicators(1, admin, {}),
    indicadores_trimestre: M.bi.indicators(1, admin, { from: '2026-07-01', to: '2026-09-30' }),
    painel: { ...M.painel.dashboard(1, { user_id: admin.user.id }), gerado_em: null }, // gerado_em é a hora da consulta
    custo_total: carros.map((v) => M.desmob.tco(1, admin, v)),
    precificacao: M.preco.overview(1, admin, {}),
    rentabilidade: M.rent.profitability(1, { from: '2025-01-01', to: HOJE }),
    auditoria: M.seg.auditRows(1, admin, { acao: 'reserva' }),
    auditoria_periodo: M.seg.auditRows(1, admin, { de: '2026-07-01', ate: '2026-08-15', actor_type: 'lion' }),
    proprietario: M.portais.ownerView(conta(), { preset: '365' }),
    vencidos: clientes.map((c) => M.inad.vencidosAlemTolerancia(1, c.doc, { customerId: c.id })),
  });
}

test('216: a migração só ACRESCENTA índices — os 12 índices existem e nenhuma tabela ou coluna mudou', () => {
  const nomes = indices216().map((i) => i.name);
  assert.deepEqual(nomes, M.idx.INDICES_216.map((i) => i[0]).sort());
  assert.equal(nomes.length, 12);
  for (const i of indices216()) assert.match(i.sql, /^CREATE INDEX (IF NOT EXISTS )?idx216_/, 'índice comum (não é UNIQUE: não recusa dado nenhum)');
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '216_indices'").get(), 'a migração 216_indices ficou registrada');
});

test('216: cada relatório dá EXATAMENTE o mesmo resultado com e sem os índices novos', () => {
  // o relógio fica parado durante a comparação (a ocupação futura da Precificação é contada em segundos a partir de agora)
  const agora = Date.now; const instante = agora();
  let com; let sem;
  Date.now = () => instante;
  try {
    com = relatorios();
    sem = semIndices(relatorios);
    for (const k of Object.keys(com)) assert.deepEqual(sem[k], com[k], `${k}: igual com e sem os índices da 216`);
    assert.deepEqual(relatorios(), com, 'e igual de novo com os índices recriados');
  } finally { Date.now = agora; }
  // a base de teste exercita os relatórios de verdade (não é uma comparação de vazios)
  assert.ok(com.inadimplentes.length >= 5, 'há inadimplentes');
  assert.ok(com.inadimplentes.some((x) => JSON.stringify(x).length > 60));
  assert.ok(com.reforma.meses.length === 12 && com.reforma.meses.filter((m) => m.gross_cents > 0).length >= 10, 'a simulação da reforma traz receita nos meses');
  assert.ok(com.indicadores.items.some((x) => x.value), 'há indicadores com valor');
  assert.ok(com.rentabilidade.list.filter((x) => x.rented_days > 0 && x.revenue_cents > 0).length >= 6, `carros com locação e receita: ${JSON.stringify(com.rentabilidade.list.map((x) => [x.rented_days, x.revenue_cents]))}`);
  assert.ok(com.auditoria.length > 150 && com.auditoria_periodo.length > 20, `${com.auditoria.length} e ${com.auditoria_periodo.length} linhas de auditoria`);
  assert.ok(com.proprietario.list.length === 4 && com.proprietario.totals.revenue_cents > 0);
  assert.ok(com.vencidos.filter((x) => x.count > 0 && x.cents > 0).length >= 5, 'há clientes com cobrança vencida');
  assert.ok(com.custo_total.some((x) => JSON.stringify(x).length > 500));
});

test('216: cobranças vencidas do cliente — a consulta nova dá o mesmo que a de ANTES, em todas as combinações', () => {
  const rec = db.prepare('PRAGMA table_info(fin_entries)').all().some((c) => c.name === 'received_cents') ? ' - COALESCE(received_cents, 0)' : '';
  // a consulta como era antes da 216 (uma só, com OU entre CPF/CNPJ e cadastro)
  const antes = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(MAX(0, amount_cents${rec})), 0) AS s, MIN(due_date) AS oldest FROM fin_entries
    WHERE company_id = ? AND audience = 'cliente' AND status = 'aberto' AND due_date IS NOT NULL AND due_date < ? AND (amount_cents${rec}) > 0
      AND ((? <> '' AND doc = ?) OR (? IS NOT NULL AND customer_id = ?))`);
  let comparados = 0; let comVencido = 0;
  const docs = [...clientes.map((c) => c.doc), '', '00000000000'];
  const ids = [...clientes.map((c) => c.id), null, 999999];
  for (const tolerance of [0, 3, 45]) for (const cid of [1, 2]) for (const doc of docs) for (const customerId of ids) {
    const limite = dia(HOJE, -tolerance);
    const a = antes.get(cid, limite, doc, doc, customerId, customerId);
    const d = M.inad.vencidosAlemTolerancia(cid, doc, { customerId, tolerance });
    assert.deepEqual(d, { count: a.n, cents: a.s, oldest_due: a.oldest || null, tolerance_days: tolerance }, `doc ${doc || '(vazio)'} cadastro ${customerId} empresa ${cid} tolerância ${tolerance}`);
    if (a.n) comVencido += 1;
    comparados += 1;
  }
  assert.ok(comparados > 1000 && comVencido > 100, `${comparados} combinações, ${comVencido} com cobrança vencida`);
});

test('216: reforma tributária — "ORDER BY +i.number" traz as mesmas linhas, na mesma ordem, e lê só as faturas do mês', () => {
  const sql = (ordem, onde) => `SELECT i.id AS invoice_id, i.number, it.id AS item_id, it.position, it.total_cents FROM invoices i JOIN invoice_items it ON it.invoice_id = i.id
    WHERE i.company_id = @cid AND i.entity_id = @ent AND ${onde} ORDER BY ${ordem}, it.position`;
  const bases = ["i.status <> 'cancelada' AND COALESCE(i.competence, substr(i.issue_date, 1, 7)) = @p", "i.status = 'paga' AND substr(i.paid_at, 1, 7) = @p"];
  let linhas = 0;
  for (const onde of bases) for (let m = 0; m < 24; m++) {
    const p = `${2025 + Math.floor(m / 12)}-${String(1 + (m % 12)).padStart(2, '0')}`;
    const a = db.prepare(sql('i.number', onde)).all({ cid: 1, ent, p }); const d = db.prepare(sql('+i.number', onde)).all({ cid: 1, ent, p });
    assert.deepEqual(d, a, `${p}`);
    linhas += a.length;
  }
  assert.ok(linhas > 150, `${linhas} linhas comparadas`);
  const plano = db.prepare(`EXPLAIN QUERY PLAN ${sql('+i.number', bases[0])}`).all({ cid: 1, ent, p: '2026-11' }).map((x) => x.detail).join(' | ');
  assert.match(plano, /idx216_invoices_competencia/, plano);
  const planoPago = db.prepare(`EXPLAIN QUERY PLAN ${sql('+i.number', bases[1])}`).all({ cid: 1, ent, p: '2026-11' }).map((x) => x.detail).join(' | ');
  assert.match(planoPago, /idx216_invoices_pago_mes/, planoPago);
});

test('216: rentabilidade — pedir só alguns carros dá, para cada um, a mesma linha do cálculo da frota inteira', () => {
  for (const [from, to] of [['2025-01-01', HOJE], ['2026-11-01', '2026-11-30'], ['2026-10-15', HOJE], ['2025-06-10', '2025-06-10']]) {
    const tudo = new Map(M.rent.profitability(1, { from, to }).list.map((x) => [x.id, limpo(x)]));
    for (const grupo of [[carros[0]], [carros[3], carros[5]], carros.slice(0, 4), carros]) {
      const r = M.rent.profitability(1, { from, to, only: new Set(grupo) });
      assert.deepEqual(r.list.map((x) => x.id).sort(), [...grupo].sort());
      for (const x of r.list) assert.deepEqual(limpo(x), tudo.get(x.id), `carro ${x.id} de ${from} a ${to}`);
    }
  }
});

test('216: dias alugados — a contagem por número do dia dá o mesmo que a contagem de ANTES (data por data)', () => {
  const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  const maxD = (...l) => l.filter(Boolean).sort().at(-1); const minD = (...l) => l.filter(Boolean).sort()[0];
  let total = 0;
  for (const [from, to] of [['2025-01-01', HOJE], ['2026-02-01', '2026-03-31'], ['2025-12-20', '2026-01-10']]) {
    const end = minD(to, HOJE);
    const r = M.rent.profitability(1, { from, to });
    for (const v of r.list) {
      const usos = db.prepare("SELECT * FROM fleet_uses WHERE company_id = 1 AND vehicle_id = ? AND kind IN ('locacao','substituto') AND start_date <= ? AND COALESCE(returned_at, '9999-12-31') >= ?").all(v.id, end, from);
      const vistos = new Set(); // como era antes da 216: um texto de data por dia
      for (const u of usos) { const a = maxD(u.start_date, from), b = minD(u.returned_at || end, end); if (a > b) continue; for (let d = a; d <= b; d = addDays(d, 1)) vistos.add(d); }
      assert.equal(v.rented_days, vistos.size, `carro ${v.id} de ${from} a ${to}`);
      total += vistos.size;
    }
  }
  assert.ok(total > 500, `${total} dias alugados conferidos (inclui virada de ano e fevereiro)`);
});

test('216: exportação da auditoria — mesmas linhas, mesma ordem e mesmos textos da leitura por páginas de ANTES', () => {
  // referência: a lista paginada (500 por página), como a exportação fazia antes da 216
  const filtros = [{}, { acao: 'fatura' }, { de: '2026-07-01', ate: '2026-09-30' }, { actor_type: 'user' }, { entidade: 'reserva' }, { user_id: admin.user.id }];
  for (const q of filtros) {
    const p0 = M.seg.auditList(1, admin, { ...q, limit: 500, offset: 0 });
    const ref = [...p0.list];
    for (let off = 500; off < Math.min(p0.total, 10000); off += 500) ref.push(...M.seg.auditList(1, admin, { ...q, limit: 500, offset: off }).list);
    const linhas = M.seg.auditRows(1, admin, q);
    assert.equal(linhas.length, ref.length + 1, JSON.stringify(q));
    linhas.slice(1).forEach((l, i) => {
      const a = ref[i];
      // a data como era montada antes (toLocaleString a cada linha)
      const quando = new Date(a.at * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', '');
      assert.deepEqual([l[0], l[1], l[3], l[4], l[5], l[7], l[8], l[9]], [quando, a.actor_name || (a.actor_id ? `nº ${a.actor_id}` : ''), a.action_label, a.entity_label, a.entity_id || '', a.action, a.entity || '', a.detail || ''], `linha ${i} do filtro ${JSON.stringify(q)}`);
    });
  }
  assert.ok(M.seg.auditList(1, admin, {}).total > 1000, 'mais de duas páginas');
  // quem não pode ver a auditoria continua sem exportar
  assert.throws(() => M.seg.auditRows(1, { type: 'user', user: { id: 77, role: 'agent', company_id: 1, permissions: '[]' } }, {}));
});

test('216: portal do proprietário — o extrato calculado em grupo é igual ao de ANTES (um cálculo da frota por carro)', () => {
  const VEHICLE = (v) => v; // só para deixar claro que a referência usa a frota inteira
  for (const filtro of [{ preset: '30' }, { preset: '90' }, { preset: '365' }, { from: '2026-11-01', to: '2026-11-30' }, { from: '2025-02-01', to: '2025-02-28' }, { from: '2026-10-01', to: '2026-10-31' }]) {
    const v = limpo(M.portais.ownerView(conta(), filtro));
    // como era antes da 216: valida o período com a frota inteira e, para cada carro, calcula a frota inteira de novo
    const base = M.rent.profitability(1, { preset: String(filtro.preset ?? '90'), from: filtro.from, to: filtro.to });
    assert.deepEqual([v.from, v.to], [base.from, base.to], JSON.stringify(filtro));
    const meus = db.prepare('SELECT * FROM fleet_vehicles WHERE company_id = 1 AND owner_customer_id = ? ORDER BY plate').all(dono.id).map(VEHICLE);
    assert.equal(v.list.length, 4);
    meus.forEach((car, i) => {
      const pFrom = car.owner_since && car.owner_since > base.from ? car.owner_since : base.from;
      const row = pFrom <= base.to ? M.rent.profitability(1, { from: pFrom, to: base.to }).list.find((x) => x.id === car.id) : null;
      const x = v.list[i];
      assert.equal(x.plate, car.plate);
      assert.deepEqual([x.from, x.to], [pFrom, base.to]);
      assert.deepEqual({ a: x.active_days, r: x.rented_days, o: x.occupancy, n: x.rentals, km: x.km, rev: x.revenue_cents, c: x.costs_cents, res: x.result_cents, fx: x.costs.fixed_cents, mu: x.costs.fines_cents, ma: x.costs.maintenance_cents },
        limpo({ a: row?.active_days || 0, r: row?.rented_days || 0, o: row?.occupancy || 0, n: row?.rentals || 0, km: row?.km || 0, rev: row?.revenue_cents || 0, c: row?.costs_cents || 0, res: row?.result_cents || 0, fx: row?.fixed_cents || 0, mu: row?.fines_cents || 0, ma: row?.maintenance_cents || 0 }),
        `${car.plate} em ${JSON.stringify(filtro)}`);
    });
    // o carro cuja parceria começa no futuro aparece zerado, como antes
    assert.equal(v.list.find((x) => x.owner_since === '2027-02-01').revenue_cents, 0);
  }
  // período inválido continua recusado com a mesma mensagem da Rentabilidade; quem não é proprietário continua barrado
  assert.throws(() => M.portais.ownerView(conta(), { from: '2026-12-01', to: '2026-11-01' }), (e) => { assert.throws(() => M.rent.profitability(1, { from: '2026-12-01', to: '2026-11-01' }), { message: e.message }); return true; });
  assert.throws(() => M.portais.ownerView({ ...conta(), doc: clientes[5].doc }, {}), /portal do proprietário/);
});

test('216: nada fica guardado em memória — um registro novo aparece na leitura seguinte', () => {
  const c = clientes[9];
  const antesVenc = limpo(M.inad.vencidosAlemTolerancia(1, c.doc, { customerId: c.id }));
  const antesLista = M.fat.listDelinquents(1, admin);
  const antesInd = limpo(M.bi.indicators(1, admin, { from: '2026-11-01', to: '2026-12-31' }));
  const antesCli = limpo(M.bi.clientStats(1, { from: '2026-11-01', to: '2026-12-31' }));
  const antesReforma = JSON.stringify(M.fiscal.simulateReform(1, admin, {}));
  const antesAud = M.seg.auditRows(1, admin, { acao: 'teste216.novo' }).length;
  db.transaction(() => {
    ins('fin_entries', { company_id: 1, audience: 'cliente', doc: '98765432100', name: 'Devedor Novo Fictício', description: 'Cobrança nova', amount_cents: 123456, due_date: '2026-11-01', status: 'aberto', source: 'manual', created_at: 1, updated_at: 1 });
    ins('fin_entries', { company_id: 1, audience: 'cliente', doc: c.doc, customer_id: c.id, name: c.name, description: 'Cobrança nova', amount_cents: 654321, due_date: '2026-11-02', status: 'aberto', source: 'manual', created_at: 1, updated_at: 1 });
    const inv = ins('invoices', { company_id: 1, entity_id: ent, number: 90001, customer_name: 'Cliente Novo Fictício', customer_doc: '11144477735', competence: '2026-11', issue_date: '2026-11-25', due_date: '2026-12-20', status: 'emitida', subtotal_cents: 777700, total_cents: 777700, created_at: 1, updated_at: 1 });
    ins('invoice_items', { invoice_id: inv, position: 1, description: 'Locação', qty_milli: 1000, unit_cents: 777700, total_cents: 777700 });
    ins('audit_log', { company_id: 1, actor_type: 'system', action: 'teste216.novo', at: seg(HOJE) });
  })();
  const depoisVenc = limpo(M.inad.vencidosAlemTolerancia(1, c.doc, { customerId: c.id }));
  assert.notDeepEqual(depoisVenc, antesVenc, 'a cobrança nova do cliente já entra nas vencidas');
  assert.deepEqual([depoisVenc.count - antesVenc.count, depoisVenc.cents - antesVenc.cents], [1, 654321]);
  const lista = M.fat.listDelinquents(1, admin);
  assert.ok(!antesLista.some((x) => x.doc === '98765432100') && lista.some((x) => x.doc === '98765432100'), 'o devedor novo entra na lista');
  assert.ok(lista.length > antesLista.length);
  assert.notDeepEqual(limpo(M.bi.clientStats(1, { from: '2026-11-01', to: '2026-12-31' })), antesCli, 'o cliente novo entra na base de clientes');
  assert.notDeepEqual(limpo(M.bi.indicators(1, admin, { from: '2026-11-01', to: '2026-12-31' })), antesInd, 'os indicadores já contam a fatura nova');
  assert.notEqual(JSON.stringify(M.fiscal.simulateReform(1, admin, {})), antesReforma, 'a reforma já conta a fatura nova');
  assert.equal(M.seg.auditRows(1, admin, { acao: 'teste216.novo' }).length, antesAud + 1);
});

test('216: os caminhos das consultas mais pesadas usam os índices novos (sem depender de ANALYZE)', () => {
  const plano = (sql, ...p) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...p).map((x) => x.detail).join(' | ');
  assert.match(plano("SELECT MAX(at) FROM audit_log WHERE company_id = ? AND action = ?", 1, 'backup.feito'), /idx216_audit_action_at/);
  assert.match(plano("SELECT COUNT(*) FROM fin_entries WHERE company_id = ? AND customer_id = ?", 1, 5), /idx216_fin_customer/);
  assert.match(plano('SELECT COUNT(*) FROM fleet_fines WHERE company_id = ? AND infraction_date BETWEEN ? AND ?', 1, '2026-01-01', '2026-01-31'), /idx216_fines_data/);
  assert.match(plano("SELECT COUNT(*) FROM invoices WHERE company_id = ? AND due_date BETWEEN ? AND ?", 1, '2026-01-01', '2026-01-31'), /idx216_invoices_venc/);
});
