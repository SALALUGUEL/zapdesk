// SAL BI + CORE rodada 2 (108): BI por unidade — funil, comercial e contratos pela unidade efetiva do pedido
// (RESV_UNIT_SQL) e do contrato (CONTRACT_UNIT_SQL); sem filtro e sem restrito nada muda; restrito vê só as suas
// unidades; unidade de outra empresa = 404; metas por unidade; Lion sem acesso. Sem rede. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-core-bi-'));

let db, bi, orc, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = []) => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions: JSON.stringify(permissions) } });
const admin = U(1, 'admin');
const leitor = U(2, 'agent', 1, ['relatorios.ver', 'painel.ver', 'contratos.ver']);
const semPerm = U(3, 'agent', 1, ['relatorios.ver']);
const outra = U(6, 'admin', 2);
const lion = { type: 'lion' };
const M = { from: '2025-03-01', to: '2025-03-31' };
const ts = (iso, h = 12) => Math.floor(Date.parse(`${iso}T${String(h).padStart(2, '0')}:00:00-04:00`) / 1000);
let u1, u2, uOutra;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  bi = await import('../src/bi.js');
  orc = await import('../src/orcamento.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [admin, leitor, semPerm, outra]) {
    db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(a.user.id, a.user.name, `u${a.user.id}`, a.user.role, a.user.company_id, a.user.permissions);
  }
  const ins = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
  u1 = ins("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Cuiabá', 1, 0, 0)");
  u2 = ins("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Várzea Grande', 1, 0, 0)");
  uOutra = ins("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (2, 'Filial da outra', 1, 0, 0)");
  const req = (code, status, cents, unit, pickup, cid = 1) => ins(`INSERT INTO reservation_requests (company_id, code, status, origin, customer_name, input_json, quote_json, quote_hash, total_cents, approved_at, created_by_type, created_by_id, created_at, updated_at, unit_id, pickup_unit_id)
    VALUES (?, ?, ?, 'atendente', 'Cliente', '{}', '{}', 'h', ?, ?, 'user', '1', ?, ?, ?, ?)`, cid, code, status, cents, status === 'confirmada' ? ts('2025-03-04') : null, ts('2025-03-03'), ts('2025-03-03'), unit, pickup);
  const r1 = req('R1', 'confirmada', 100000, u1, null);      // unidade informada: Cuiabá
  const r2 = req('R2', 'confirmada', 50000, null, u2);        // sem unidade: retirada em Várzea Grande
  req('R3', 'solicitada', 80000, null, null);                  // sem unidade nenhuma
  const r4 = req('R4', 'confirmada', 70000, u2, u1);          // informada (VG) vence a retirada (Cuiabá)
  req('RX', 'confirmada', 999999, uOutra, null, 2);            // outra empresa
  const ctr = (n, r, unit, status = 'aceito', cid = 1) => ins(`INSERT INTO contracts (company_id, number, reservation_id, reservation_version, reservation_hash, template_version, status, data_json, html, sha256, total_cents, accepted_at, created_by, created_at, updated_at, unit_id)
    VALUES (?, ?, ?, 1, 'h', 1, ?, '{}', '<p>', 's', 100000, ?, 1, ?, ?, ?)`, cid, n, r, status, status === 'aceito' ? ts('2025-03-07') : null, ts('2025-03-07'), ts('2025-03-07'), unit);
  ctr('C-1', r1, null);      // unidade do pedido (Cuiabá)
  ctr('C-2', r2, null);      // retirada do pedido (VG)
  ctr('C-4', r4, u1);        // contrato informado em Cuiabá, pedido em VG
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = Object.fromEntries([admin, leitor, semPerm, outra].map((a) => [a.user.id, a.user]));
  const auth = (req2, res, next) => { const u = users[req2.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req2.user = u; return next(); };
  app.use('/api/bi', bi.biRouter({ auth, timers: false }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/bi`;
});
after(() => { server?.close(); bi?._setChannels?.(); });

test('sem unidade e sem restrito: funil exatamente como antes (null = sem filtro)', () => {
  const a = bi.funnel(1, M); const b = bi.funnel(1, M, null);
  assert.deepEqual(a, b);
  assert.equal(a.total.pedidos, 4, 'só da empresa 1');
  assert.equal(a.total.contratos, 3);
  const rows = orc.runReport(1, leitor, 'kpi_funil', M).rows;
  assert.equal(rows[0][1], 4);
  assert.doesNotMatch(orc.runReport(1, leitor, 'kpi_funil', M).note, /Unidade do pedido/);
});

test('filtro por unidade: unidade efetiva do pedido (informada; senão a retirada) e do contrato', () => {
  const c = bi.funnel(1, M, [u1]);
  assert.equal(c.total.pedidos, 1, 'Cuiabá: só R1 (R4 informou VG, que vence a retirada em Cuiabá)');
  assert.equal(c.total.contratos, 1);
  const v = bi.funnel(1, M, [u2]);
  assert.equal(v.total.pedidos, 2, 'VG: R2 (pela retirada) e R4 (informada)');
  assert.equal(v.total.contratos, 1, 'o contrato de R4 foi informado em Cuiabá: não conta em VG');
  const rep = orc.runReport(1, leitor, 'kpi_funil', { ...M, unit_id: u2 });
  assert.equal(rep.rows[0][1], 2);
  assert.match(rep.note, /Unidade do pedido/);
  const byUnit = orc.runReport(1, leitor, 'kpi_funil_unidade', M).rows;
  assert.deepEqual(byUnit.map((r) => [r[0], r[1]]).sort(), [['Cuiabá', 1], ['Sem unidade', 1], ['Total', 4], ['Várzea Grande', 2]]);
});

test('contratos por unidade (CONTRACT_UNIT_SQL)', () => {
  const rows = orc.runReport(1, leitor, 'kpi_contratos_unidade', M).rows;
  const m = Object.fromEntries(rows.map((r) => [r[0], r]));
  assert.equal(m['Cuiabá'][1], 2, 'C-1 (do pedido) e C-4 (informado)');
  assert.equal(m['Várzea Grande'][1], 1, 'C-2 pela retirada');
  assert.equal(m.Total[1], 3);
  assert.equal(m['Cuiabá'][2], 2, 'aceitos');
  const only = orc.runReport(1, leitor, 'kpi_contratos_unidade', { ...M, unit_id: u2 }).rows;
  assert.deepEqual(only.map((r) => r[0]), ['Várzea Grande']);
});

test('indicadores (comparativo): unidade escolhida filtra o comercial; outra empresa = 404', () => {
  const all = bi.indicators(1, leitor, M);
  assert.equal(all.items.find((x) => x.key === 'pedidos').atual, 4);
  const vg = bi.indicators(1, leitor, { ...M, unit_id: u2 });
  assert.equal(vg.items.find((x) => x.key === 'pedidos').atual, 2);
  assert.throws(() => bi.indicators(1, leitor, { ...M, unit_id: uOutra }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => orc.runReport(1, leitor, 'kpi_funil', { ...M, unit_id: uOutra }), { code: 'NAO_ENCONTRADO' });
});

test('funcionário restrito: só as suas unidades; pedido sem unidade não aparece; outra unidade = 404', () => {
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (2, 1, 1, 0)').run();
  db.prepare('INSERT OR IGNORE INTO user_units (user_id, unit_id) VALUES (2, ?)').run(u1);
  try {
    const r = bi.indicators(1, leitor, M);
    assert.equal(r.items.find((x) => x.key === 'pedidos').atual, 1);
    assert.equal(r.items.some((x) => x.bloco === 'Faturamento e clientes'), false, 'faturamento continua fora para o restrito');
    assert.equal(orc.runReport(1, leitor, 'kpi_funil', M).rows[0][1], 1);
    assert.deepEqual(orc.runReport(1, leitor, 'kpi_funil_unidade', M).rows.map((x) => x[0]), ['Cuiabá']);
    assert.deepEqual(orc.runReport(1, leitor, 'kpi_contratos_unidade', M).rows.map((x) => x[0]), ['Cuiabá']);
    assert.throws(() => orc.runReport(1, leitor, 'kpi_funil', { ...M, unit_id: u2 }), { code: 'NAO_ENCONTRADO' });
    assert.deepEqual(orc.meta(1, leitor).report_units.map((u) => u.id), [u1], 'o filtro do hub só mostra as unidades dele');
  } finally { db.prepare('DELETE FROM user_unit_scope WHERE user_id = 2').run(); }
});

test('metas por unidade: contratos e reservas confirmadas', () => {
  const g = bi.createGoal(1, admin, { month: '2025-03', indicator: 'contratos', scope: 'unidade', scope_id: u1, target: '2' });
  assert.equal(g.actual, 2);
  const r = bi.createGoal(1, admin, { month: '2025-03', indicator: 'reservas_confirmadas', scope: 'unidade', scope_id: u2, target: '1' });
  assert.equal(r.actual, 0, 'sem pagamento registrado: nada confirmado (mesma fonte de sempre)');
  assert.throws(() => bi.createGoal(1, admin, { month: '2025-03', indicator: 'contratos', scope: 'unidade', scope_id: uOutra, target: '1' }), { code: 'NAO_ENCONTRADO' });
});

test('Lion não vê BI; isolamento entre empresas pela rota', async () => {
  assert.throws(() => bi.indicators(1, lion, M));
  assert.throws(() => orc.runReport(1, lion, 'kpi_contratos_unidade', M));
  const res = await fetch(`${base}/indicadores?from=${M.from}&to=${M.to}&unit_id=${u1}`, { headers: { 'x-user': '6' } });
  assert.equal(res.status, 404, 'empresa 2 não enxerga a unidade da empresa 1');
  const ok = await fetch(`${base}/indicadores?from=${M.from}&to=${M.to}&unit_id=${u1}`, { headers: { 'x-user': '2' } });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).items.find((x) => x.key === 'pedidos').atual, 1);
});
