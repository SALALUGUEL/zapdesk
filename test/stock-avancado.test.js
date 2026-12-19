// SAL STOCK rodada 2 (migração 110): curva ABC e agenda de inventário cíclico (cria o inventário da 094 sem ajustar
// nada), lote/validade/série opcionais por item (entrada, saída com lote e série até o carro/OS, devolução, transferência,
// alerta de validade, lote vencido só com "Ajusta estoque"), etiquetas Code128/QR, custo médio por local (opção
// desligada = custo de sempre), permissões, Lion bloqueado, escopo de unidade e isolamento entre empresas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-stock110-'));
let db, c, s, x, emp, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const almox = U(2, 'agent', 1, '["estoque.ver","estoque.movimentar"]');
const ajusta = U(3, 'agent', 1, '["estoque.ver","estoque.movimentar","estoque.ajustar"]');
const so_ver = U(4, 'agent', 1, '["estoque.ver"]');
const atendente = U(7);
const outra = U(8, 'admin', 2);
const restrito = U(9, 'agent', 1, '["estoque.ver","estoque.movimentar"]');
const lion = { type: 'lion' };
let LOC, LOC2, A, B, C3, D, OLEO, PNEU, CAR, UA, UB;
const iso = (n) => new Date(Date.now() - 4 * 3600 * 1000 + n * 86400000).toISOString().slice(0, 10);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  c = await import('../src/compras.js');
  s = await import('../src/suprimentos.js');
  x = await import('../src/estoque-avancado.js');
  emp = await import('../src/empresas.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid, perms, role] of [[1, 1, '[]', 'admin'], [2, 1, almox.user.permissions], [3, 1, ajusta.user.permissions], [4, 1, so_ver.user.permissions], [7, 1, '[]'], [8, 2, '[]', 'admin'], [9, 1, restrito.user.permissions]]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(id, `U${id}`, `u${id}`, role || 'agent', cid, perms);
  }
  UA = emp.createUnit(1, admin, { name: 'Cuiabá', code: 'CBA', user_ids: [9] });
  UB = emp.createUnit(1, admin, { name: 'Várzea Grande', code: 'VG' });
  emp.setUserRestricted(1, admin, 9, true);
  LOC = c.createLocation(1, almox, { name: 'Almox matriz', unit_id: UA.id });
  LOC2 = c.createLocation(1, almox, { name: 'Loja VG', unit_id: UB.id });
  A = c.createItem(1, almox, { code: 'PASTILHA', description: 'Pastilha de freio', location_id: LOC.id });
  B = c.createItem(1, almox, { code: 'FILTRO', description: 'Filtro de óleo', location_id: LOC.id });
  C3 = c.createItem(1, almox, { code: 'PALHETA', description: 'Palheta', location_id: LOC.id });
  D = c.createItem(1, almox, { code: 'FLANELA', description: 'Flanela', location_id: LOC.id });
  for (const [it, q, cost] of [[A, 10, '100,00'], [B, 10, '20,00'], [C3, 10, '5,00'], [D, 10, '1,00']]) c.entry(1, almox, { item_id: it.id, location_id: LOC.id, qty: q, unit_cost: cost });
  // consumo: A 8 × 100 = 800; B 5 × 20 = 100; C 4 × 5 = 20; D nada
  c.exit(1, almox, { item_id: A.id, location_id: LOC.id, qty: 8, reason: 'consumo' });
  c.exit(1, almox, { item_id: B.id, location_id: LOC.id, qty: 5, reason: 'consumo' });
  c.exit(1, almox, { item_id: C3.id, location_id: LOC.id, qty: 4, reason: 'consumo' });
  CAR = Number(db.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, status, unit_id, created_at, updated_at) VALUES (1, 'QBA1A23', 'Fiat', 'Mobi', 'disponivel', ?, 0, 0)").run(UA.id).lastInsertRowid);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: almox.user, 3: ajusta.user, 4: so_ver.user, 7: atendente.user, 8: outra.user, 9: restrito.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/compras', c.comprasRouter({ auth }));
  app.use('/api/compras', s.suprimentosRouter({ auth }));
  app.use('/api/compras', x.estoqueAvancadoRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/compras`;
});
after(() => server?.close());
const call = async (user, url, opts = {}) => {
  const r = await fetch(base + url, { ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });
  const txt = await r.text();
  let body; try { body = JSON.parse(txt); } catch { body = txt; }
  return { status: r.status, body, type: r.headers.get('content-type') };
};
const bal = (item, loc) => db.prepare('SELECT qty_milli FROM stock_balances WHERE item_id = ? AND location_id = ?').pluck().get(item, loc) ?? 0;

test('migração 110 só adiciona colunas e tabelas', () => {
  for (const t of ['stock_serials', 'stock_serial_events', 'stock_loc_costs', 'stock_abc_settings']) assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(t), t);
  const cols = db.prepare('PRAGMA table_info(stock_items)').all().map((r) => r.name);
  for (const k of ['track_lot', 'track_expiry', 'track_serial', 'barcode']) assert.ok(cols.includes(k), k);
  assert.ok(db.prepare('PRAGMA table_info(stock_movements)').all().some((r) => r.name === 'lot'));
});

test('curva ABC pura: acumulado antes do item decide a classe; zero = C', () => {
  const m = x.classifyAbc([{ id: 1, value_cents: 800 }, { id: 2, value_cents: 100 }, { id: 3, value_cents: 20 }, { id: 4, value_cents: 0 }], { pct_a: 80, pct_b: 95 });
  assert.deepEqual([1, 2, 3, 4].map((i) => m.get(i).class), ['A', 'B', 'C', 'C']);
  assert.equal(x.classifyAbc([{ id: 1, value_cents: 0 }]).get(1).class, 'C');
  const curve = x.abcCurve(1, so_ver);
  assert.equal(curve.list.find((i) => i.code === 'PASTILHA').class, 'A');
  assert.equal(curve.list.find((i) => i.code === 'FILTRO').class, 'B');
  assert.equal(curve.list.find((i) => i.code === 'FLANELA').class, 'C');
  assert.equal(curve.resumo.A.valor_cents, 80000);
});

test('configuração ABC só com "Ajusta estoque"; sem frequência a classe não entra na agenda', () => {
  assert.throws(() => x.saveAbcSettings(1, almox, { freq_a_days: 30 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => x.saveAbcSettings(1, lion, { freq_a_days: 30 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => x.saveAbcSettings(1, ajusta, { pct_a: 90, pct_b: 80 }), { code: 'VALOR_INVALIDO' });
  const ag0 = x.abcAgenda(1, so_ver);
  assert.equal(ag0.total, 0, 'sem frequência configurada: nada agendado');
  assert.match(ag0.aviso, /Sem frequência/);
  x.saveAbcSettings(1, ajusta, { freq_a_days: 30, freq_b_days: 90 });
  const ag = x.abcAgenda(1, so_ver);
  const loc = ag.locations.find((l) => l.location_id === LOC.id);
  assert.deepEqual(loc.items.map((i) => i.code).sort(), ['FILTRO', 'PASTILHA'], 'A e B nunca contados; C sem frequência fica fora');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'estoque.abc_config'").get());
});

test('agenda abre o inventário da 094 só com os itens devidos, sem ajustar nada; aprovado sai da agenda', () => {
  assert.throws(() => x.openCycleCount(1, so_ver, { location_id: LOC.id }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => x.openCycleCount(1, lion, { location_id: LOC.id }), { code: 'SEM_PERMISSAO' });
  const before = [A, B, C3, D].map((i) => bal(i.id, LOC.id));
  const movs = db.prepare('SELECT COUNT(*) FROM stock_movements').pluck().get();
  const inv = x.openCycleCount(1, almox, { location_id: LOC.id, abc_class: 'A' });
  assert.deepEqual(inv.lines.map((l) => l.code), ['PASTILHA']);
  assert.equal(inv.status, 'contando');
  assert.equal(db.prepare('SELECT cycle_class FROM stock_counts WHERE id = ?').pluck().get(inv.id), 'A');
  assert.deepEqual([A, B, C3, D].map((i) => bal(i.id, LOC.id)), before, 'abrir não mexe no saldo');
  assert.equal(db.prepare('SELECT COUNT(*) FROM stock_movements').pluck().get(), movs, 'nenhum movimento');
  assert.equal(x.abcAgenda(1, so_ver).locations.find((l) => l.location_id === LOC.id).open_count, inv.code);
  s.saveCounts(1, almox, inv.id, { lines: [{ item_id: A.id, counted: 2 }] });
  const sub = s.submitCount(1, almox, inv.id);
  s.approveCount(1, ajusta, inv.id, { rev: sub.rev });
  const loc = x.abcAgenda(1, so_ver).locations.find((l) => l.location_id === LOC.id);
  assert.deepEqual(loc.items.map((i) => i.code), ['FILTRO'], 'PASTILHA contada hoje sai da agenda (próxima em 30 dias)');
  assert.throws(() => x.openCycleCount(1, almox, { location_id: LOC.id, abc_class: 'A' }), { code: 'NADA_A_CONTAR' });
});

test('lote e validade: entrada exige, saída escolhe o lote, vencido só com "Ajusta estoque", alerta de validade', () => {
  OLEO = c.createItem(1, almox, { code: 'OLEO5W30', description: 'Óleo 5W30', unit: 'L', location_id: LOC.id, track_lot: 1, track_expiry: 1 });
  assert.equal(OLEO.track_lot, 1);
  assert.throws(() => c.entry(1, almox, { item_id: OLEO.id, location_id: LOC.id, qty: 10, unit_cost: '30,00' }), { code: 'SEM_LOTE' });
  assert.throws(() => c.entry(1, almox, { item_id: OLEO.id, location_id: LOC.id, qty: 10, unit_cost: '30,00', lot: 'L1' }), { code: 'SEM_VALIDADE' });
  c.entry(1, almox, { item_id: OLEO.id, location_id: LOC.id, qty: 10, unit_cost: '30,00', lot: 'l1', expiry: iso(10) });
  c.entry(1, almox, { item_id: OLEO.id, location_id: LOC.id, qty: 5, unit_cost: '30,00', lot: 'L0', expiry: iso(-2) });
  const lots = x.itemLots(1, so_ver, OLEO.id);
  assert.deepEqual(lots.lots.map((l) => l.lot), ['L0', 'L1'], 'o que vence antes primeiro');
  assert.equal(lots.lots[0].expired, true);
  assert.throws(() => c.exit(1, almox, { item_id: OLEO.id, location_id: LOC.id, qty: 1, reason: 'uso' }), { code: 'ESCOLHA_LOTE' });
  assert.throws(() => c.exit(1, almox, { item_id: OLEO.id, location_id: LOC.id, qty: 11, reason: 'uso', lot: 'L1' }), { code: 'SALDO_LOTE' });
  assert.throws(() => c.exit(1, almox, { item_id: OLEO.id, location_id: LOC.id, qty: 1, reason: 'uso', lot: 'L0' }), { code: 'LOTE_VENCIDO' });
  assert.throws(() => c.exit(1, almox, { item_id: OLEO.id, location_id: LOC.id, qty: 1, reason: 'uso', lot: 'L0', allow_expired: 1 }), { code: 'SEM_PERMISSAO' });
  const m = c.exit(1, ajusta, { item_id: OLEO.id, location_id: LOC.id, qty: 1, reason: 'descarte', lot: 'L0', allow_expired: 1 });
  assert.equal(m.lot, 'L0');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'estoque.saida' AND detail LIKE '%lote_vencido_autorizado%'").get());
  c.exit(1, almox, { item_id: OLEO.id, location_id: LOC.id, qty: 3, reason: 'troca', lot: 'L1', vehicle_id: CAR });
  assert.equal(x.itemLots(1, so_ver, OLEO.id).lots.find((l) => l.lot === 'L1').qty, 7);
  const al = x.expiryAlerts(1, so_ver, {});
  assert.equal(al.dias, 30);
  assert.equal(al.vencidos, 1);
  assert.equal(al.a_vencer, 1);
  assert.equal(x.expiryAlerts(1, so_ver, { dias: 5 }).a_vencer, 0);
  // transferência leva o lote
  c.transfer(1, almox, { item_id: OLEO.id, from_location_id: LOC.id, to_location_id: LOC2.id, qty: 2, lot: 'L1' });
  assert.equal(x.itemLots(1, so_ver, OLEO.id).lots.find((l) => l.lot === 'L1' && l.location_id === LOC2.id).qty, 2);
  // restrito (só Cuiabá) não vê o lote da loja VG
  assert.ok(!x.itemLots(1, restrito, OLEO.id).lots.some((l) => l.location_id === LOC2.id));
  assert.ok(!x.expiryAlerts(1, restrito, { dias: 365 }).list.some((l) => l.location_id === LOC2.id));
});

test('série: uma por unidade, saída liga a série ao carro/OS, devolução traz de volta, rastreio', () => {
  assert.throws(() => c.createItem(1, almox, { code: 'BAT', description: 'Bateria', unit: 'L', track_serial: 1 }), { code: 'SERIE_UNIDADE' });
  PNEU = c.createItem(1, almox, { code: 'PNEU175', description: 'Pneu 175/70', location_id: LOC.id, track_serial: 1 });
  assert.throws(() => c.entry(1, almox, { item_id: PNEU.id, location_id: LOC.id, qty: 2, unit_cost: '300,00' }), { code: 'SEM_SERIE' });
  assert.throws(() => c.entry(1, almox, { item_id: PNEU.id, location_id: LOC.id, qty: 2, unit_cost: '300,00', serials: 'S1' }), { code: 'SERIE_QTD' });
  assert.throws(() => c.entry(1, almox, { item_id: PNEU.id, location_id: LOC.id, qty: 2, unit_cost: '300,00', serials: 'S1,S1' }), { code: 'SERIE_REPETIDA' });
  c.entry(1, almox, { item_id: PNEU.id, location_id: LOC.id, qty: 3, unit_cost: '300,00', serials: 's1\ns2\ns3' });
  assert.throws(() => c.entry(1, almox, { item_id: PNEU.id, location_id: LOC.id, qty: 1, unit_cost: '300,00', serials: 'S2' }), { code: 'SERIE_EM_ESTOQUE' });
  assert.throws(() => c.exit(1, almox, { item_id: PNEU.id, location_id: LOC.id, qty: 1, vehicle_id: CAR }), { code: 'ESCOLHA_SERIE' });
  assert.throws(() => c.exit(1, almox, { item_id: PNEU.id, location_id: LOC.id, qty: 1, vehicle_id: CAR, serials: 'S9' }), { code: 'SERIE_INVALIDA' });
  const out = c.exit(1, almox, { item_id: PNEU.id, location_id: LOC.id, qty: 2, vehicle_id: CAR, serials: 'S1,S2' });
  const tr = x.serialTrace(1, so_ver, { q: 'S1' }).list[0];
  assert.equal(tr.status, 'usado');
  assert.equal(tr.plate, 'QBA1A23');
  assert.equal(tr.history.length, 2, 'entrada e saída');
  assert.throws(() => c.giveBack(1, almox, { movement_id: out.id, qty: 1, reason: 'não serviu' }), { code: 'SEM_SERIE' });
  assert.throws(() => c.giveBack(1, almox, { movement_id: out.id, qty: 1, reason: 'não serviu', serials: 'S3' }), { code: 'SERIE_INVALIDA' });
  c.giveBack(1, almox, { movement_id: out.id, qty: 1, reason: 'não serviu', serials: 'S2' });
  assert.equal(x.serialTrace(1, so_ver, { q: 'S2' }).list[0].status, 'em_estoque');
  assert.deepEqual(x.itemLots(1, so_ver, PNEU.id).serials.map((r) => r.serial), ['S2', 'S3']);
  assert.throws(() => x.serialTrace(1, lion, { q: 'S1' }), { code: 'SEM_PERMISSAO' });
  assert.equal(x.serialTrace(1, restrito, { q: 'S' }).list.length, 3, 'restrito vê as séries dos locais dele');
});

test('item sem rastreio se movimenta como sempre (sem lote, sem série)', () => {
  const m = c.exit(1, almox, { item_id: D.id, location_id: LOC.id, qty: 1, reason: 'limpeza' });
  assert.equal(m.lot ?? null, null);
  assert.equal(db.prepare('SELECT COUNT(*) FROM stock_serials WHERE item_id = ?').pluck().get(D.id), 0);
});

test('código de barras Code128 no servidor (sem biblioteca) e QR; etiquetas por HTTP', async () => {
  for (const p of x.CODE128_TABLE.slice(0, 106)) assert.equal([...p].reduce((a, b) => a + Number(b), 0), 11);
  assert.equal(new Set(x.CODE128_TABLE).size, 107);
  const v = x.code128Values('AB1');
  assert.equal(v[0], 104); assert.equal(v.at(-1), 106);
  assert.equal(v.at(-2), (104 + 33 * 1 + 34 * 2 + 17 * 3) % 103, 'verificador do Code128 B');
  assert.throws(() => x.code128Values('Ç'), { code: 'CODIGO_BARRAS_INVALIDO' });
  assert.match(x.code128Svg('PASTILHA'), /^<svg[\s\S]*<rect[\s\S]*PASTILHA/);
  assert.match(await x.qrSvg('PASTILHA'), /<svg/);
  const r = await call(2, `/etiquetas?ids=${A.id},${B.id}&copias=2`);
  assert.equal(r.status, 200);
  assert.match(r.type, /text\/html/);
  assert.equal((r.body.match(/class="lb"/g) || []).length, 4);
  const q = await call(2, `/etiquetas?ids=${A.id}&tipo=qr&lote=L1`);
  assert.match(q.body, /Lote L1/);
  assert.equal((await call(7, `/etiquetas?ids=${A.id}`)).status, 403);
  assert.equal((await call(8, `/etiquetas?ids=${A.id}`)).status, 404, 'outra empresa não imprime item da empresa 1');
  assert.throws(() => c.updateItem(1, almox, B.id, { barcode: 'PASTILHA' }), { code: 'CODIGO_BARRAS_REPETIDO' });
  assert.equal(c.updateItem(1, almox, B.id, { barcode: '7891234567895' }).barcode, '7891234567895');
});

test('custo médio por local: desligado = custo de sempre; ligado = cada local com o seu; só "Ajusta estoque" liga', async () => {
  const it = c.createItem(1, almox, { code: 'LAMP', description: 'Lâmpada H4', location_id: LOC.id });
  c.entry(1, almox, { item_id: it.id, location_id: LOC.id, qty: 10, unit_cost: '10,00' });
  c.entry(1, almox, { item_id: it.id, location_id: LOC2.id, qty: 10, unit_cost: '30,00' });
  assert.equal(c.itemDetail(1, so_ver, it.id).avg_cost_cents, 2000);
  const off = c.exit(1, almox, { item_id: it.id, location_id: LOC.id, qty: 1, reason: 'uso' });
  assert.equal(off.unit_cost_cents, 2000, 'desligado: saída pelo custo médio do item, como sempre');
  assert.equal(x.stockOptions(1, so_ver).custo_por_local, false);
  assert.throws(() => x.setLocCostOption(1, almox, { on: true }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => x.setLocCostOption(1, lion, { on: true }), { code: 'SEM_PERMISSAO' });
  assert.equal((await call(2, '/opcoes-estoque/custo-por-local', { method: 'PUT', body: { on: true } })).status, 403);
  x.setLocCostOption(1, ajusta, { on: true });
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'estoque.custo_por_local'").get());
  // ao ligar, cada local começa no custo atual (20,00); entradas recalculam só o local
  c.entry(1, almox, { item_id: it.id, location_id: LOC2.id, qty: 10, unit_cost: '40,00' });
  const costs = x.itemLocCosts(1, so_ver, it.id);
  assert.equal(costs.list.find((l) => l.location_id === LOC.id).avg_cost_cents, 2000);
  assert.equal(costs.list.find((l) => l.location_id === LOC2.id).avg_cost_cents, 3000);
  assert.equal(c.exit(1, almox, { item_id: it.id, location_id: LOC2.id, qty: 1, reason: 'uso' }).unit_cost_cents, 3000);
  // transferência leva o custo da origem para o destino (média ponderada no destino)
  c.transfer(1, almox, { item_id: it.id, from_location_id: LOC2.id, to_location_id: LOC.id, qty: 9 });
  const after2 = x.itemLocCosts(1, so_ver, it.id).list.find((l) => l.location_id === LOC.id);
  assert.equal(after2.avg_cost_cents, Math.round((9000 * 2000 + 9000 * 3000) / 18000));
  x.setLocCostOption(1, ajusta, { on: false });
  assert.equal(x.itemLocCosts(1, so_ver, it.id).on, false);
  const back = c.exit(1, almox, { item_id: it.id, location_id: LOC.id, qty: 1, reason: 'uso' });
  assert.equal(back.unit_cost_cents, c.itemDetail(1, so_ver, it.id).avg_cost_cents, 'desligado de novo: volta ao custo médio do item');
});

test('rotas HTTP: permissões, Lion fora, isolamento entre empresas', async () => {
  assert.equal((await call(4, '/abc')).status, 200);
  assert.equal((await call(7, '/abc')).status, 403);
  assert.equal((await call(4, '/abc/config', { method: 'PUT', body: { freq_c_days: 10 } })).status, 403);
  assert.equal((await call(4, '/abc/agenda/inventario', { method: 'POST', body: { location_id: LOC.id } })).status, 403);
  assert.equal((await call(8, `/itens/${OLEO.id}/lotes`)).status, 404);
  assert.equal((await call(8, '/abc')).body.list.length, 0, 'empresa 2 não vê os itens da 1');
  assert.equal((await call(8, '/series?q=S')).body.list.length, 0);
  assert.equal((await call(8, '/validade?dias=365')).body.list.length, 0);
  assert.equal((await call(8, '/abc/agenda/inventario', { method: 'POST', body: { location_id: LOC.id } })).status, 404);
  const m = await call(4, '/estoque-avancado/meta');
  assert.equal(m.status, 200);
  assert.equal(m.body.options.custo_por_local, false);
  assert.throws(() => x.advMeta(1, lion), { code: 'SEM_PERMISSAO' });
  assert.throws(() => x.abcCurve(1, lion), { code: 'SEM_PERMISSAO' });
});
