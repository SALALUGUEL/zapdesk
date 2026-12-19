// Sobras rodada 3 (frente 115) — Estoque: a tela de recebimento do pedido de compra pede lote/validade/nº de série do
// item rastreado. A API (110) já aceitava; aqui o detalhe do pedido passa a dizer quais itens controlam cada coisa e
// o histórico de recebimentos mostra o lote/validade que entrou. Opcional no recebimento; séries = uma por unidade.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-sobras3-est-'));
let db, c, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const almox = U(2, 'agent', 1, '["estoque.ver","estoque.movimentar"]');
const comprador = U(5, 'agent', 1, '["compras.solicitar","compras.gerenciar","estoque.ver"]');
const atendente = U(7);
const outra = U(8, 'admin', 2);
const lion = { type: 'lion' };
let SUP, LOC, OLEO, PNEU, COMUM;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  c = await import('../src/compras.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[1, 1], [2, 1], [5, 1], [7, 1], [8, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  const t = Math.floor(Date.now() / 1000);
  SUP = Number(db.prepare("INSERT INTO suppliers (company_id, cnpj, name, status, created_at, updated_at) VALUES (1, '11222333000181', 'Auto Peças Teste', 'aprovado', ?, ?)").run(t, t).lastInsertRowid);
  LOC = c.createLocation(1, almox, { name: 'Almox' });
  OLEO = c.createItem(1, almox, { code: 'OLEO115', description: 'Óleo 5W30', location_id: LOC.id, track_lot: '1', track_expiry: '1' });
  PNEU = c.createItem(1, almox, { code: 'PNEU115', description: 'Pneu 175/70', location_id: LOC.id, track_serial: '1' });
  COMUM = c.createItem(1, almox, { code: 'FLAN115', description: 'Flanela', location_id: LOC.id });
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: almox.user, 5: comprador.user, 7: atendente.user, 8: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/compras', c.comprasRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/compras`;
});
after(() => server?.close());
const call = async (user, url, body) => {
  const r = await fetch(base + url, { method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined, headers: { 'x-user': String(user), ...(body ? { 'content-type': 'application/json' } : {}) } });
  return { status: r.status, body: await r.json().catch(() => null) };
};

function pedido() {
  let p = c.createPurchase(1, comprador, { title: 'Reposição', location_id: LOC.id, items: [{ item_id: OLEO.id, qty: 4 }, { item_id: PNEU.id, qty: 2 }, { item_id: COMUM.id, qty: 1 }] });
  const prices = Object.fromEntries(p.items.map((i) => [i.id, '10,00']));
  p = c.addQuote(1, comprador, p.id, { supplier_id: SUP, prices });
  p = c.chooseQuote(1, comprador, p.id, p.quotes[0].id);
  p = c.submit(1, comprador, p.id);
  p = c.approve(1, admin, p.id, { rev: p.rev, total_cents: p.total_cents });
  return c.issueOrder(1, comprador, p.id, {});
}

test('detalhe do pedido diz quais itens controlam lote/validade/série', async () => {
  const p = pedido();
  const d = (await call(2, `/pedidos/${p.id}`)).body;
  const by = Object.fromEntries(d.items.map((i) => [i.item_id, i]));
  assert.deepEqual([by[OLEO.id].track_lot, by[OLEO.id].track_expiry, by[OLEO.id].track_serial], [true, true, false]);
  assert.deepEqual([by[PNEU.id].track_lot, by[PNEU.id].track_serial], [false, true]);
  assert.deepEqual([by[COMUM.id].track_lot, by[COMUM.id].track_expiry, by[COMUM.id].track_serial], [false, false, false]);
  assert.equal((await call(8, `/pedidos/${p.id}`)).status, 404, 'outra empresa não vê');
});

test('recebimento pela tela grava lote/validade e séries; histórico mostra o lote; série a menos = erro', async () => {
  const p = pedido();
  const l = Object.fromEntries(p.items.map((i) => [i.item_id, i.id]));
  const errado = await call(2, `/pedidos/${p.id}/receber`, { location_id: LOC.id, lines: [{ purchase_item_id: l[PNEU.id], qty: '2', serials: 'S-1' }] });
  assert.equal(errado.status, 400);
  assert.equal(errado.body.code, 'SERIE_QTD');
  assert.equal((await call(7, `/pedidos/${p.id}/receber`, { location_id: LOC.id, lines: [{ purchase_item_id: l[OLEO.id], qty: '4' }] })).status, 403, 'sem permissão');
  assert.throws(() => c.receive(1, lion, p.id, {}), (e) => e.name === 'PermissionError' || e.code === 'SEM_PERMISSAO', 'Lion não recebe');
  const ok = await call(2, `/pedidos/${p.id}/receber`, { location_id: LOC.id, lines: [
    { purchase_item_id: l[OLEO.id], qty: '4', lot: 'L2027A', expiry: '2027-06-30' },
    { purchase_item_id: l[PNEU.id], qty: '2', serials: 'S-1\nS-2' },
    { purchase_item_id: l[COMUM.id], qty: '1' },
  ] });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const mv = db.prepare("SELECT lot, expiry FROM stock_movements WHERE item_id = ? AND purchase_id = ?").get(OLEO.id, p.id);
  assert.deepEqual([mv.lot, mv.expiry], ['L2027A', '2027-06-30']);
  assert.deepEqual(db.prepare("SELECT serial FROM stock_serials WHERE item_id = ? AND status = 'em_estoque' ORDER BY serial").pluck().all(PNEU.id), ['S-1', 'S-2']);
  const d = (await call(2, `/pedidos/${p.id}`)).body;
  const line = d.receipts[0].lines.find((x) => x.purchase_item_id === l[OLEO.id]);
  assert.deepEqual([line.lot, line.expiry], ['L2027A', '2027-06-30']);
  assert.equal(d.receipts[0].lines.find((x) => x.purchase_item_id === l[COMUM.id]).lot, null);
});

test('sem lote/série no recebimento continua permitido (fica no saldo "sem lote")', async () => {
  const p = pedido();
  const r = await call(2, `/pedidos/${p.id}/receber`, { location_id: LOC.id });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(db.prepare('SELECT lot FROM stock_movements WHERE item_id = ? AND purchase_id = ?').get(OLEO.id, p.id).lot, null);
});
