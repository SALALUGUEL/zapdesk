// SAL BI (migração 091): indicadores de locadora (ocupação por categoria/unidade, diária média, RevPAC, custo por km,
// tempo parado, funil comercial, clientes novos × recorrentes, inadimplência), comparativo período × período, metas
// (realizado, % e escopo vendedor/unidade/CNPJ), relatórios salvos (colunas, filtros, ordenação, exportação), envio
// agendado (só destinatários autorizados, permissões do destinatário na hora do envio, sem envio duplicado, nunca
// "enviado" sem canal), permissões (Lion bloqueado, HUMAN_ONLY), isolamento entre empresas e rotas HTTP.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-bi-'));

let db, bi, orc, perms, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = []) => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions: JSON.stringify(permissions) } });
const admin = U(1, 'admin');
const leitor = U(2, 'agent', 1, ['relatorios.ver', 'painel.ver', 'faturamento.ver']);
const vendedor = U(3, 'agent', 1, []);
const atendente = U(5);
const outra = U(6, 'admin', 2);
const relFin = U(7, 'agent', 1, ['relatorios.ver', 'financeiro.ver']);
const agenda = U(8, 'agent', 1, ['relatorios.ver', 'relatorios.agendar', 'painel.ver']);
const gestor = U(9, 'agent', 1, ['metas.gerenciar', 'painel.ver', 'frota.ver']);
const lion = { type: 'lion' };
const M = { from: '2025-03-01', to: '2025-03-31' };
const ts = (iso, h = 12) => Math.floor(Date.parse(`${iso}T${String(h).padStart(2, '0')}:00:00-04:00`) / 1000);
let u1, u2, ent, v1, v2, v3;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  bi = await import('../src/bi.js');
  orc = await import('../src/orcamento.js');
  perms = await import('../src/core/permissions.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [admin, leitor, vendedor, atendente, outra, relFin, agenda, gestor]) {
    db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(a.user.id, a.user.name, `u${a.user.id}`, a.user.role, a.user.company_id, a.user.permissions);
  }
  const ins = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
  u1 = ins("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Cuiabá', 1, 0, 0)");
  u2 = ins("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Várzea Grande', 1, 0, 0)");
  ins("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (2, 'Filial da outra', 1, 0, 0)");
  ent = ins("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'SAL Locadora LTDA', 'SAL', '11222333000181', 0, 1, 0, 0)");
  const veh = (plate, cat, unit) => ins("INSERT INTO fleet_vehicles (company_id, plate, category, unit_id, status, purchase_date, created_at, updated_at) VALUES (1, ?, ?, ?, 'disponivel', '2025-01-01', 0, 0)", plate, cat, unit);
  v1 = veh('AAA1A11', 'Econômico', u1); v2 = veh('BBB2B22', 'SUV', u2); v3 = veh('CCC3C33', 'Econômico', u1);
  ins("INSERT INTO fleet_vehicles (company_id, plate, category, status, purchase_date, created_at, updated_at) VALUES (2, 'ZZZ9Z99', 'SUV', 'disponivel', '2025-01-01', 0, 0)");
  const use = (v, a, b, cents, kmo, kmi) => ins("INSERT INTO fleet_uses (company_id, vehicle_id, kind, start_date, end_date, returned_at, km_out, km_in, amount_cents, created_at, updated_at) VALUES (1, ?, 'locacao', ?, ?, ?, ?, ?, ?, 0, 0)", v, a, b, b, kmo, kmi, cents);
  use(v1, '2025-03-01', '2025-03-10', 100000, 1000, 2000);
  use(v2, '2025-03-05', '2025-03-24', 200000, 0, 500);
  ins("INSERT INTO fleet_services (company_id, vehicle_id, kind, status, date, cost_cents, created_at, updated_at) VALUES (1, ?, 'corretiva', 'feita', '2025-03-15', 10000, 0, 0)", v1);
  ins("INSERT INTO fleet_work_orders (company_id, number, vehicle_id, plate, kind, status, problem, opened_date, finished_date, created_by, created_at, updated_at) VALUES (1, 1, ?, 'CCC3C33', 'corretiva', 'concluida', 'Freio', '2025-03-10', '2025-03-14', 1, 0, 0)", v3);
  // pedidos (funil), pagamento e contrato
  const req = (code, origin, type, by, status, approved, cents) => ins(`INSERT INTO reservation_requests (company_id, code, status, origin, customer_name, input_json, quote_json, quote_hash, total_cents, approved_at, created_by_type, created_by_id, created_at, updated_at)
    VALUES (1, ?, ?, ?, 'Cliente', '{}', '{}', 'h', ?, ?, ?, ?, ?, ?)`, code, status, origin, cents, approved, type, by, ts('2025-03-03'), ts('2025-03-03'));
  const r1 = req('R1', 'atendente', 'user', '3', 'confirmada', ts('2025-03-04'), 100000);
  req('R2', 'atendente', 'user', '3', 'rejeitada', null, 50000);
  req('R3', 'site', 'site', null, 'solicitada', null, 80000);
  req('R4', 'lion', 'lion', null, 'aprovada', ts('2025-03-05'), 90000);
  ins("INSERT INTO payments (company_id, request_id, version, provider, provider_ref, amount_cents, status, created_at, paid_at) VALUES (1, ?, 1, 'teste', 'p1', 100000, 'pago', ?, ?)", r1, ts('2025-03-06'), ts('2025-03-06'));
  ins(`INSERT INTO contracts (company_id, number, reservation_id, reservation_version, reservation_hash, template_version, status, data_json, html, sha256, total_cents, accepted_at, created_by, created_at, updated_at, entity_id)
    VALUES (1, 'C-1', ?, 1, 'h', 1, 'aceito', '{}', '<p>', 's', 100000, ?, 3, ?, ?, ?)`, r1, ts('2025-03-07'), ts('2025-03-07'), ts('2025-03-07'), ent);
  // faturas: cliente A já tinha fatura em janeiro (recorrente); B é novo; C cancelada não conta
  const inv = (n, name, doc, issue, due, status, cents) => ins(`INSERT INTO invoices (company_id, entity_id, number, customer_name, customer_doc, issue_date, due_date, status, subtotal_cents, total_cents, paid_at, data_json, html, sha256, created_at, updated_at)
    VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', '<p>', 's', 0, 0)`, ent, n, name, doc, issue, due, status, cents, cents, status === 'paga' ? due : null);
  inv(1, 'Cliente A', '11111111111', '2025-01-10', '2025-01-20', 'paga', 50000);
  inv(2, 'Cliente A', '11111111111', '2025-03-05', '2025-03-15', 'emitida', 30000);
  inv(3, 'Cliente B', '22222222222', '2025-03-10', '2025-03-20', 'paga', 70000);
  inv(4, 'Cliente C', '33333333333', '2025-03-11', '2025-03-21', 'cancelada', 99000);

  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = Object.fromEntries([admin, leitor, vendedor, atendente, outra, relFin, agenda, gestor].map((a) => [a.user.id, a.user]));
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/bi', bi.biRouter({ auth, timers: false }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/bi`;
});
after(() => { server?.close(); bi?._setChannels(); });
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });

test('permissões novas são só de pessoas; o Lion e o atendente comum não usam o BI', () => {
  for (const p of ['metas.gerenciar', 'relatorios.agendar']) {
    assert.ok(perms.PERMISSIONS[p], p);
    assert.ok(perms.HUMAN_ONLY.has(p), `${p} é HUMAN_ONLY`);
    assert.equal(perms.can(lion, p), false);
    assert.equal(perms.can(atendente, p), false);
  }
  assert.throws(() => bi.indicators(1, lion, M), { code: 'SEM_PERMISSAO' });
  assert.throws(() => bi.indicators(1, atendente, M), { code: 'SEM_PERMISSAO' });
  assert.throws(() => bi.listSaved(1, lion), { code: 'SEM_PERMISSAO' });
  assert.throws(() => bi.createGoal(1, lion, { month: '2025-03', indicator: 'contratos', target: 1 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => bi.createGoal(1, leitor, { month: '2025-03', indicator: 'contratos', target: 1 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => bi.listSchedules(1, leitor), { code: 'SEM_PERMISSAO' });
  assert.throws(() => bi.listGoals(1, lion), { code: 'SEM_PERMISSAO' });
});

test('ocupação, diária média, RevPAC e custo por km por categoria e por unidade (dados reais da frota)', () => {
  const cat = orc.runReport(1, admin, 'kpi_ocupacao_categoria', M);
  const eco = cat.rows.find((r) => r[0] === 'Econômico');
  const suv = cat.rows.find((r) => r[0] === 'SUV');
  // [cat, carros, carro-dias, locados, oficina, ocup, ocup s/ oficina, receita, diária, RevPAC, km, custo op, custo/km, resultado]
  assert.deepEqual(eco.slice(1, 5), [2, 62, 10, 5]);
  assert.ok(Math.abs(eco[5] - 10 / 62) < 1e-9);
  assert.ok(Math.abs(eco[6] - 10 / 57) < 1e-9, 'sem os 5 dias de oficina do CCC3C33');
  assert.equal(eco[7], 100000); assert.equal(eco[8], 10000); assert.equal(eco[9], Math.round(100000 / 62));
  assert.equal(eco[10], 1000); assert.equal(eco[11], 10000); assert.equal(eco[12], 10, 'R$ 100 ÷ 1.000 km = R$ 0,10/km');
  assert.deepEqual(suv.slice(1, 4), [1, 31, 20]); assert.equal(suv[8], 10000);
  const tot = cat.rows.find((r) => r[0] === 'Total');
  assert.equal(tot[7], 300000); assert.equal(tot[1], 3);
  const un = orc.runReport(1, admin, 'kpi_ocupacao_unidade', M);
  assert.deepEqual(un.rows.filter((r) => r[0] !== 'Total').map((r) => [r[0], r[1], r[3]]), [['Cuiabá', 2, 10], ['Várzea Grande', 1, 20]]);
  // quem não vê valores (só frota) não abre o relatório com dinheiro
  assert.throws(() => orc.runReport(1, U(10, 'agent', 1, ['relatorios.ver']), 'kpi_ocupacao_categoria', M), { code: 'SEM_PERMISSAO' });
});

test('tempo parado: carro sem locação desde a compra fica no topo; oficina e ociosidade no período', () => {
  const r = orc.runReport(1, admin, 'kpi_tempo_parado', M);
  assert.deepEqual(r.rows.map((x) => x[0]), ['CCC3C33', 'AAA1A11', 'BBB2B22']);
  assert.ok(r.rows[0][6] > r.rows[1][6] && r.rows[1][6] > r.rows[2][6] && r.rows[2][6] > 0);
  const c = r.rows[0];
  assert.equal(c[5], '', 'nunca foi devolvido'); assert.equal(c[9], 5, 'dias em oficina'); assert.equal(c[10], 26, '31 − 0 locados − 5 oficina');
  assert.equal(r.rows[1][5], '2025-03-10');
});

test('funil comercial por canal e vendedor: pedido → aprovado → pago → contrato', () => {
  const r = orc.runReport(1, admin, 'kpi_funil', M);
  const sel = r.rows.find((x) => x[0] === 'U3');
  // [label, pedidos, aprovados, confirmados, perdidos, contratos, aceitos, conv conf, conv contrato, cotado, confirmado]
  assert.deepEqual(sel.slice(1, 7), [2, 1, 1, 1, 1, 1]);
  assert.equal(sel[7], 0.5); assert.equal(sel[9], 150000); assert.equal(sel[10], 100000);
  assert.ok(r.rows.find((x) => x[0] === 'Site')); assert.ok(r.rows.find((x) => x[0] === 'Lion (IA)'));
  assert.equal(r.rows.find((x) => x[0] === 'Total')[1], 4);
  assert.throws(() => orc.runReport(1, relFin, 'kpi_funil', M), { code: 'SEM_PERMISSAO' });
});

test('clientes novos × recorrentes, LTV realizado e inadimplência por vencimento (canceladas fora)', () => {
  const cm = orc.runReport(1, admin, 'kpi_clientes_mensal', { from: '2025-03-01', to: '2025-03-31' });
  assert.deepEqual(cm.rows[0], ['2025-03', 2, 1, 1, 0.5, 100000, 50000]);
  const cl = orc.runReport(1, admin, 'kpi_clientes', M);
  const a = cl.rows.find((x) => x[0] === 'Cliente A');
  assert.equal(a[2], '2025-01-10'); assert.equal(a[5], 30000); assert.equal(a[6], 2); assert.equal(a[7], 2); assert.equal(a[8], 80000, 'LTV = jan + mar');
  assert.equal(cl.rows.some((x) => x[0] === 'Cliente C'), false);
  const ina = orc.runReport(1, admin, 'kpi_inadimplencia', M);
  assert.deepEqual(ina.rows[0].slice(0, 7), ['2025-03', 2, 100000, 70000, 30000, 1, 0.3]);
  assert.deepEqual(ina.rows[0].slice(7), [0, 0, 0], '214 (P-209i): colunas dos títulos migrados no fim; sem migração, zero');
});

test('comparativo período × período: mês × mês anterior até o mesmo dia × ano anterior; blocos pelas permissões', () => {
  assert.deepEqual(bi.compareRanges({ from: '2025-03-01', to: '2025-03-31' }).anterior, { from: '2025-02-01', to: '2025-02-28' });
  assert.deepEqual(bi.compareRanges({ from: '2025-03-01', to: '2025-03-18' }).anterior, { from: '2025-02-01', to: '2025-02-18' });
  assert.deepEqual(bi.compareRanges({ from: '2025-03-10', to: '2025-03-19' }).anterior, { from: '2025-02-28', to: '2025-03-09' });
  assert.deepEqual(bi.compareRanges({ from: '2024-02-01', to: '2024-02-29' }).ano_anterior, { from: '2023-02-01', to: '2023-02-28' });
  const r = bi.indicators(1, admin, M);
  const k = (key) => r.items.find((x) => x.key === key);
  assert.equal(k('faturado').atual, 100000); assert.equal(k('faturado').anterior, 0); assert.equal(k('faturado').sinal_anterior, 'melhor');
  assert.equal(k('receita_frota').atual, 300000);
  assert.equal(k('inadimplencia').atual, 0.3); assert.equal(k('inadimplencia').better, 'down');
  assert.equal(k('confirmados').atual, 1);
  // relFin (relatórios + financeiro): vê a frota com valores, mas não o comercial nem o faturamento
  const f = bi.indicators(1, relFin, M);
  assert.equal(f.items.some((x) => x.bloco === 'Comercial' || x.bloco === 'Faturamento e clientes'), false);
  assert.ok(f.items.find((x) => x.key === 'receita_frota'), 'financeiro.ver libera os valores da frota');
  // filtro de unidade: só a frota de Várzea Grande
  const vg = bi.indicators(1, admin, { ...M, unit_id: u2 });
  assert.equal(vg.items.find((x) => x.key === 'receita_frota').atual, 200000);
  assert.throws(() => bi.indicators(1, admin, { ...M, unit_id: 9999 }), { code: 'NAO_ENCONTRADO' });
  const file = bi.indicatorsFile(1, admin, 'xlsx', M);
  assert.equal(file.body.subarray(0, 2).toString(), 'PK');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'bi.indicadores_exportados'").get());
});

test('funcionário restrito às suas unidades: só a frota das unidades dele; faturamento só das unidades dele (113); comercial só das unidades dele (108)', () => {
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (2, 1, 1, 0)').run();
  db.prepare('INSERT OR IGNORE INTO user_units (user_id, unit_id) VALUES (2, ?)').run(u1);
  try {
    const r = bi.indicators(1, leitor, M);
    // 113: o bloco Faturamento aparece, mas só com as faturas das unidades dele (aqui as faturas não têm unidade nem placa)
    assert.equal(r.items.find((x) => x.key === 'faturado').atual, 0, 'faturas sem unidade não aparecem para o restrito (113)');
    assert.equal(r.items.find((x) => x.key === 'pedidos').atual, 0, 'pedidos sem unidade não aparecem para o restrito (108)');
    assert.equal(r.items.find((x) => x.key === 'receita_frota').atual, 100000, 'só Cuiabá');
    assert.throws(() => bi.indicators(1, leitor, { ...M, unit_id: u2 }), { code: 'NAO_ENCONTRADO' });
    assert.equal(orc.runReport(1, leitor, 'kpi_funil', M).rows.length, 0);
    assert.deepEqual(orc.runReport(1, leitor, 'kpi_ocupacao_unidade', M).rows.map((x) => x[0]), ['Cuiabá']);
  } finally { db.prepare('DELETE FROM user_unit_scope WHERE user_id = 2').run(); }
});

test('metas: realizado do mês, % atingido, escopos (vendedor, unidade, CNPJ), repetida recusada, desativar e copiar', () => {
  const g1 = bi.createGoal(1, admin, { month: '2025-03', indicator: 'receita_reservas', scope: 'vendedor', scope_id: 3, target: '2.000,00' });
  assert.equal(g1.target, 200000); assert.equal(g1.actual, 100000); assert.equal(g1.pct, 50); assert.equal(g1.status, 'nao_atingida');
  const g2 = bi.createGoal(1, admin, { month: '2025-03', indicator: 'contratos', scope: 'empresa', target: '1' });
  assert.equal(g2.actual, 1); assert.equal(g2.status, 'atingida');
  const g3 = bi.createGoal(1, gestor, { month: '2025-03', indicator: 'ocupacao', scope: 'unidade', scope_id: u1, target: '20' });
  assert.equal(g3.actual, Math.round((10 / 62) * 1000) / 10);
  const g4 = bi.createGoal(1, admin, { month: '2025-03', indicator: 'faturamento', scope: 'cnpj', scope_id: ent, target: '1000' });
  assert.equal(g4.actual, 100000); assert.equal(g4.pct, 100);
  assert.throws(() => bi.createGoal(1, admin, { month: '2025-03', indicator: 'contratos', scope: 'empresa', target: 3 }), { code: 'META_REPETIDA' });
  assert.throws(() => bi.createGoal(1, admin, { month: '2025-03', indicator: 'ocupacao', scope: 'vendedor', scope_id: 3, target: 3 }), { code: 'ESCOPO_INVALIDO' });
  assert.throws(() => bi.createGoal(1, admin, { month: '2025-03', indicator: 'ocupacao', scope: 'unidade', scope_id: u2, target: 120 }), { code: 'META_INVALIDA' });
  assert.throws(() => bi.createGoal(1, gestor, { month: '2025-03', indicator: 'faturamento', scope: 'empresa', target: 10 }), { code: 'SEM_PERMISSAO' }, 'sem ver o faturamento não cadastra a meta');
  assert.throws(() => bi.createGoal(1, admin, { month: '2025-13', indicator: 'contratos', target: 1 }), { code: 'MES_INVALIDO' });
  // o vendedor (sem permissões de BI) vê só a própria meta
  const mine = bi.listGoals(1, vendedor, { month: '2025-03' });
  assert.deepEqual(mine.list.map((g) => g.id), [g1.id]); assert.equal(mine.list[0].mine, true);
  assert.equal(bi.listGoals(1, leitor, { month: '2025-03' }).list.length, 4, 'quem vê relatórios e os módulos vê todas');
  assert.deepEqual(bi.listGoals(1, relFin, { month: '2025-03' }).list.map((g) => g.indicator).sort(), ['contratos', 'ocupacao'], 'relFin: contratos (contratos.ver) e ocupação (frota.ver); sem painel/faturamento');
  // desativar (nunca apagar)
  bi.updateGoal(1, admin, g2.id, { active: 0 });
  assert.equal(bi.listGoals(1, admin, { month: '2025-03' }).list.some((g) => g.id === g2.id), false);
  assert.ok(bi.listGoals(1, admin, { month: '2025-03', all: '1' }).list.find((g) => g.id === g2.id && !g.active));
  assert.ok(db.prepare('SELECT 1 FROM bi_goals WHERE id = ?').get(g2.id));
  const cp = bi.copyGoals(1, admin, { from_month: '2025-03', to_month: '2025-04' });
  assert.equal(cp.copied, 3);
  assert.equal(bi.copyGoals(1, admin, { from_month: '2025-03', to_month: '2025-04' }).skipped, 3);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'bi.meta_criada'").get());
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'bi.meta_desativada'").get());
  // isolamento: outra empresa não vê nem altera
  assert.equal(bi.listGoals(2, outra, { month: '2025-03' }).list.length, 0);
  assert.throws(() => bi.updateGoal(2, outra, g1.id, { target: 1 }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => bi.createGoal(2, outra, { month: '2025-03', indicator: 'ocupacao', scope: 'unidade', scope_id: u1, target: 10 }), { code: 'NAO_ENCONTRADO' });
});

let saved;
test('relatórios salvos: colunas, filtros, ordenação, limite, exportação e permissões conferidas de novo', () => {
  saved = bi.createSaved(1, admin, {
    name: 'Ocupação econômicos', report_key: 'kpi_ocupacao_categoria', period: 'fixo', from: M.from, to: M.to,
    columns: ['Categoria', 'Ocupação', 'Diária média', 'Coluna inexistente'], filters: [{ column: 'Categoria', op: 'contem', value: 'econ' }, { column: 'Diária média', op: 'maior', value: '50' }], shared: 1,
  });
  const r = bi.runSaved(1, admin, saved.id);
  assert.deepEqual(r.columns.map((c) => c.label), ['Categoria', 'Ocupação', 'Diária média']);
  assert.equal(r.rows.length, 1); assert.equal(r.rows[0][0], 'Econômico'); assert.equal(r.rows[0][2], 10000);
  const sorted = bi.previewConfig(1, admin, { report_key: 'kpi_tempo_parado', period: 'fixo', from: M.from, to: M.to, sort: { column: 'Dias locados', dir: 'desc' }, limit: 1, columns: ['Placa', 'Dias locados'] });
  assert.deepEqual(sorted.rows, [['BBB2B22', 20]]); assert.equal(sorted.total_rows, 3);
  assert.throws(() => bi.previewConfig(1, admin, { report_key: 'kpi_tempo_parado', filters: [{ column: 'Placa', op: 'maior', value: '1' }] }), { code: 'FILTRO_INVALIDO' });
  assert.throws(() => bi.previewConfig(1, admin, { report_key: 'nao_existe' }), { code: 'NAO_ENCONTRADO' });
  const f = bi.savedFile(1, admin, saved.id, 'xlsx');
  assert.equal(f.body.subarray(0, 2).toString(), 'PK');
  assert.match(bi.savedFile(1, admin, saved.id, 'csv').body.toString(), /Econômico/);
  // período relativo
  assert.deepEqual(bi.resolvePeriod({ period: 'mes_anterior' }, '2026-03-15'), { from: '2026-02-01', to: '2026-02-28' });
  assert.deepEqual(bi.resolvePeriod({ period: 'ultimos_7' }, '2026-03-15'), { from: '2026-03-09', to: '2026-03-15' });
  // compartilhado: quem pode ver o relatório vê; quem não pode, não
  assert.ok(bi.listSaved(1, relFin).find((s) => s.id === saved.id));
  assert.equal(bi.listSaved(1, U(10, 'agent', 1, ['relatorios.ver'])).some((s) => s.id === saved.id), false);
  assert.throws(() => bi.runSaved(1, U(10, 'agent', 1, ['relatorios.ver']), saved.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => bi.updateSaved(1, relFin, saved.id, { name: 'x' }), { code: 'SEM_PERMISSAO' }, 'só o dono altera');
  assert.throws(() => bi.runSaved(2, outra, saved.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => bi.runSaved(1, lion, saved.id), { code: 'SEM_PERMISSAO' });
});

test('envio agendado: só pessoas autorizadas, permissões do destinatário na hora, sem duplicar, sem canal = sem_canal', async () => {
  assert.throws(() => bi.createSchedule(1, admin, { saved_report_id: saved.id, frequency: 'diario', hour: 8, channels: { email: 1 }, recipients: [5] }), { code: 'SEM_PERMISSAO' }, 'atendente sem Relatórios: ver não recebe');
  assert.throws(() => bi.createSchedule(1, admin, { saved_report_id: saved.id, frequency: 'diario', hour: 8, channels: { email: 1 }, recipients: [6] }), { code: 'NAO_ENCONTRADO' }, 'pessoa de outra empresa');
  assert.throws(() => bi.createSchedule(1, admin, { saved_report_id: saved.id, frequency: 'diario', hour: 3, channels: { email: 1 }, recipients: [7] }), { code: 'HORA_INVALIDA' });
  assert.throws(() => bi.createSchedule(1, admin, { saved_report_id: saved.id, frequency: 'diario', hour: 8, channels: {}, recipients: [7] }), { code: 'SEM_CANAL' });
  assert.throws(() => bi.createSchedule(1, relFin, { saved_report_id: saved.id, frequency: 'diario', hour: 8, channels: { email: 1 }, recipients: [7] }), { code: 'SEM_PERMISSAO' });
  const s = bi.createSchedule(1, agenda, { saved_report_id: saved.id, frequency: 'diario', hour: 8, channels: { email: 1, whatsapp: 1 }, recipients: [7, 8] });
  const mails = []; const was = [];
  bi._setChannels({
    mailReady: () => true, mail: async (m) => { mails.push(m); },
    whatsapp: () => ({ connected: () => true, check: async (p) => `${p}@s.whatsapp.net`, send: async (jid, text) => { was.push({ jid, text }); } }),
    contact: (cid, uid) => ({ email: `u${uid}@sal.test`, phone: `55659990000${uid}` }),
  }, { delayMs: 0 });
  const t7h = Date.parse('2026-12-21T11:00:00Z'); // 7h em Cuiabá: antes da hora
  assert.equal((await bi.runSchedules({ ms: t7h })).enviados, 0);
  const t9h = Date.parse('2026-12-21T13:00:00Z');
  const r = await bi.runSchedules({ ms: t9h });
  assert.equal(r.enviados, 4); assert.equal(mails.length, 2); assert.equal(was.length, 2);
  assert.match(mails[0].text, /Ocupação econômicos/); assert.match(mails[0].text, /01\/03\/2025 a 31\/03\/2025/);
  assert.equal((await bi.runSchedules({ ms: t9h + 600000 })).enviados, 0, 'mesma rodada não envia de novo');
  // destinatário perdeu a permissão: não recebe no dia seguinte
  db.prepare("UPDATE users SET permissions = '[\"relatorios.ver\"]' WHERE id = 7").run();
  const r2 = await bi.runSchedules({ ms: t9h + 86400000 });
  assert.equal(r2.sem_permissao, 2); assert.equal(r2.enviados, 2);
  // sem canal: nunca "enviado"
  bi._setChannels({ mailReady: () => false, whatsapp: () => ({ connected: () => false }), contact: () => ({ email: 'x@sal.test', phone: '5565999990000' }) });
  const r3 = await bi.runSchedules({ ms: t9h + 2 * 86400000 });
  assert.equal(r3.enviados, 0); assert.equal(r3.sem_canal, 2);
  assert.equal(db.prepare("SELECT COUNT(*) FROM bi_schedule_runs WHERE run_key = '2026-12-23' AND status = 'enviado'").pluck().get(), 0);
  db.prepare("UPDATE users SET permissions = ? WHERE id = 7").run(relFin.user.permissions);
  // semanal/mensal
  assert.equal(bi.dueKey({ frequency: 'semanal', weekday: 1, hour: 8 }, t9h), '2026-12-21'); // segunda
  assert.equal(bi.dueKey({ frequency: 'semanal', weekday: 2, hour: 8 }, t9h), null);
  assert.equal(bi.dueKey({ frequency: 'mensal', monthday: 21, hour: 8 }, t9h), '2026-12-21');
  // desligar e auditoria
  bi.updateSchedule(1, agenda, s.id, { active: 0 });
  assert.equal((await bi.runSchedules({ ms: t9h + 3 * 86400000 })).agendamentos, 0);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'bi.envio_agendado'").get());
  assert.equal(bi.listSchedules(2, outra).list.some((x) => x.id === s.id), false, 'outra empresa não vê');
  assert.throws(() => bi.updateSchedule(2, outra, s.id, { active: 1 }), { code: 'NAO_ENCONTRADO' });
  bi._setChannels();
});

test('mensagem do envio: relatório com CPF/CNPJ leva só totais (sem dados pessoais)', () => {
  const s = bi.createSaved(1, admin, { name: 'Clientes', report_key: 'kpi_clientes', period: 'fixo', from: M.from, to: M.to });
  const r = bi.runSaved(1, admin, s.id);
  const text = bi.messageFor({ name: 'Clientes' }, r, 'U1');
  assert.doesNotMatch(text, /111\.111\.111-11|Cliente A/);
  assert.match(text, /Totais/);
  const agg = bi.messageFor({ name: 'Ocupação' }, bi.runSaved(1, admin, saved.id), 'U1');
  assert.match(agg, /Destaques/);
});

test('rotas HTTP: indicadores, metas, salvos e exportação; 403/404 para quem não pode', async () => {
  assert.equal((await call(1, `/indicadores?from=${M.from}&to=${M.to}`)).status, 200);
  assert.equal((await call(5, `/indicadores?from=${M.from}&to=${M.to}`)).status, 403);
  const x = await call(1, `/indicadores.xlsx?from=${M.from}&to=${M.to}`);
  assert.equal(x.status, 200); assert.match(x.headers.get('content-disposition'), /indicadores_2025-03-01_2025-03-31\.xlsx/);
  assert.equal((await call(1, '/metas?month=2025-03')).status, 200);
  assert.equal((await call(2, '/metas', { method: 'POST', body: { month: '2025-05', indicator: 'contratos', target: 1 } })).status, 403);
  assert.equal((await call(1, '/salvos')).status, 200);
  assert.equal((await call(6, `/salvos/${saved.id}`)).status, 404);
  assert.equal((await call(1, `/salvos/${saved.id}/exportar.xlsx`)).status, 200);
  assert.equal((await call(2, '/agendamentos')).status, 403);
  const m = await (await call(1, '/meta')).json();
  assert.ok(m.goal_indicators.faturamento); assert.equal(m.is_admin, true);
  const mv = await (await call(3, '/meta')).json();
  assert.equal(mv.users[0].permissions, undefined, 'só o administrador recebe as permissões dos usuários');
});
