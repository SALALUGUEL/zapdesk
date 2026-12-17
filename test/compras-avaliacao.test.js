// Compras — avaliação de fornecedores: nota de 1 a 5 em prazo, qualidade, preço e atendimento ao receber o
// pedido de compra ou ao concluir a OS (oficina); média por fornecedor e histórico; anular com motivo (nunca apaga);
// permissões (só pessoas) e isolamento entre empresas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-compras-aval-'));
let db, c, f, ordens, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const almox = U(2, 'agent', 1, '["estoque.ver","estoque.movimentar"]');
const solicitante = U(4, 'agent', 1, '["compras.solicitar"]');
const comprador = U(5, 'agent', 1, '["compras.solicitar","compras.gerenciar","estoque.ver"]');
const mecanico = U(9, 'agent', 1, '["manutencao.ver","manutencao.editar"]');
const atendente = U(7);
const outra = U(8, 'admin', 2);
const lion = { type: 'lion' };
const nota = (p, q, pr, a, extra = {}) => ({ prazo: p, qualidade: q, preco: pr, atendimento: a, ...extra });
let SUP, SUP2;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  c = await import('../src/compras.js');
  f = await import('../src/frota/store.js');
  ordens = await import('../src/frota/ordens.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[1, 1], [2, 1], [4, 1], [5, 1], [7, 1], [8, 2], [9, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  const t = Math.floor(Date.now() / 1000);
  SUP = Number(db.prepare("INSERT INTO suppliers (company_id, cnpj, name, status, created_at, updated_at) VALUES (1, '11222333000181', 'Auto Peças Teste', 'aprovado', ?, ?)").run(t, t).lastInsertRowid);
  SUP2 = Number(db.prepare("INSERT INTO suppliers (company_id, cnpj, name, status, created_at, updated_at) VALUES (1, '11444777000161', 'Oficina Teste', 'aprovado', ?, ?)").run(t, t).lastInsertRowid);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: almox.user, 4: solicitante.user, 5: comprador.user, 7: atendente.user, 8: outra.user, 9: mecanico.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/compras', c.comprasRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/compras`;
});
after(() => server?.close());

/** Requisição → cotação → aprovação → pedido; recebe se `receber`. */
function compra({ supplier = SUP, receber = true, parcial = false } = {}) {
  let p = c.createPurchase(1, comprador, { title: 'Compra de teste', items: [{ description: 'Palheta', qty: 2 }] });
  const line = p.items[0];
  p = c.addQuote(1, comprador, p.id, { supplier_id: supplier, prices: { [line.id]: '50,00' } });
  p = c.chooseQuote(1, comprador, p.id, p.quotes[0].id);
  p = c.submit(1, comprador, p.id);
  p = c.approve(1, admin, p.id, { rev: p.rev, total_cents: p.total_cents });
  p = c.issueOrder(1, comprador, p.id, {});
  if (receber) p = c.receive(1, almox, p.id, parcial ? { lines: [{ purchase_item_id: line.id, qty: 1 }] } : {});
  return p;
}

test('avaliação no recebimento do pedido de compra: notas 1–5, uma válida por pedido, média', () => {
  const naoRecebido = compra({ receber: false });
  assert.throws(() => c.ratePurchase(1, almox, naoRecebido.id, nota(5, 5, 5, 5)), { code: 'SITUACAO_INVALIDA' }, 'só depois de receber');
  const p = compra({ parcial: true });
  assert.equal(p.status, 'parcial');
  assert.equal(p.can_rate, true, 'quem recebe pode avaliar');
  assert.equal(c.purchaseDetail(1, solicitante, p.id).can_rate, false, 'quem só pediu vê, mas não avalia');
  assert.throws(() => c.ratePurchase(1, solicitante, p.id, nota(5, 5, 5, 5)), { code: 'SEM_PERMISSAO' });
  assert.throws(() => c.ratePurchase(1, lion, p.id, nota(5, 5, 5, 5)), { code: 'SEM_PERMISSAO' });
  assert.throws(() => c.ratePurchase(1, almox, p.id, nota(6, 5, 5, 5)), { code: 'NOTA_INVALIDA' });
  assert.throws(() => c.ratePurchase(1, almox, p.id, nota(0, 5, 5, 5)), { code: 'NOTA_INVALIDA' });
  assert.throws(() => c.ratePurchase(1, almox, p.id, { prazo: 5, qualidade: 4, preco: 3 }), { code: 'NOTA_INVALIDA' }, 'os quatro critérios');
  const d = c.ratePurchase(1, almox, p.id, nota(5, 4, 3, 4, { comment: 'Entregou rápido' }));
  assert.equal(d.rating.media, 4);
  assert.equal(d.rating.comment, 'Entregou rápido');
  assert.equal(d.rating.source_code, p.po_code);
  assert.ok(d.history.some((h) => /Fornecedor avaliado/.test(h.body)), 'entra no histórico do pedido');
  assert.throws(() => c.ratePurchase(1, comprador, p.id, nota(1, 1, 1, 1)), { code: 'JA_AVALIADO' });
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'compras.fornecedor_avaliado'").get());
  // segunda compra do mesmo fornecedor
  const p2 = compra();
  c.ratePurchase(1, comprador, p2.id, nota(3, 3, 4, 2));
  const s = c.supplierSummary(1, SUP);
  assert.equal(s.avaliacoes, 2);
  assert.equal(s.media, 3.5);
  assert.equal(s.prazo, 4);
  assert.equal(s.atendimento, 3);
  assert.equal(c.purchaseDetail(1, comprador, p2.id).supplier_rating.media, 3.5);
});

test('anular: não apaga, deixa de contar na média; só o autor ou o comprador', () => {
  const p = compra();
  const d = c.ratePurchase(1, almox, p.id, nota(1, 1, 1, 1));
  const before = c.supplierSummary(1, SUP);
  assert.throws(() => c.voidRating(1, mecanico, d.rating.id, { reason: 'Não fui eu' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => c.voidRating(1, almox, d.rating.id, {}), { code: 'SEM_MOTIVO' });
  const v = c.voidRating(1, almox, d.rating.id, { reason: 'Nota no pedido errado' });
  assert.equal(v.voided, true);
  assert.throws(() => c.voidRating(1, comprador, d.rating.id, { reason: 'De novo' }), { code: 'JA_ANULADA' });
  assert.ok(db.prepare('SELECT 1 FROM supplier_ratings WHERE id = ?').get(d.rating.id), 'continua no banco');
  const after = c.supplierSummary(1, SUP);
  assert.equal(after.avaliacoes, before.avaliacoes - 1);
  // avalia de novo
  const again = c.ratePurchase(1, almox, p.id, nota(4, 4, 4, 4));
  assert.equal(again.rating.media, 4);
  assert.equal(again.ratings.length, 2, 'histórico do pedido com a anulada e a válida');
});

test('avaliação da oficina ao concluir a OS', () => {
  const v = f.createVehicle(1, admin, { plate: 'AVA1A11', brand: 'Fiat', model: 'Mobi', km: 1000 });
  const w = ordens.createOrder(1, admin, { vehicle_id: v.id, kind: 'preventiva', problem: 'Revisão de teste', supplier_id: SUP2 });
  assert.throws(() => c.rateWorkOrder(1, mecanico, w.id, nota(5, 5, 5, 5)), { code: 'SITUACAO_INVALIDA' });
  ordens.setItems(1, admin, w.id, [{ kind: 'servico', description: 'Mão de obra', qty: 1, unit: '200' }]);
  ordens.submitQuote(1, admin, w.id);
  ordens.approve(1, admin, w.id, { total_cents: 20000 });
  ordens.start(1, admin, w.id, {});
  ordens.finish(1, admin, w.id, {});
  assert.throws(() => c.rateWorkOrder(1, almox, w.id, nota(5, 5, 5, 5)), { code: 'SEM_PERMISSAO' }, 'estoque sozinho não avalia a oficina');
  assert.throws(() => c.rateWorkOrder(1, lion, w.id, nota(5, 5, 5, 5)), { code: 'SEM_PERMISSAO' });
  const r = c.rateWorkOrder(1, mecanico, w.id, nota(4, 5, 3, 4));
  assert.equal(r.rating.media, 4);
  assert.match(r.rating.source_code, /^OS-/);
  assert.equal(r.summary.avaliacoes, 1);
  assert.ok(db.prepare("SELECT 1 FROM fleet_work_order_events WHERE work_order_id = ? AND body LIKE '%Oficina avaliada%'").get(w.id));
  assert.throws(() => c.rateWorkOrder(1, mecanico, w.id, nota(4, 5, 3, 4)), { code: 'JA_AVALIADO' });
});

test('lista de fornecedores com média, ficha com histórico, fornecedor sem cadastro, isolamento', () => {
  // fornecedor sem cadastro (só nome) também pode ser avaliado
  let p = c.createPurchase(1, comprador, { title: 'Compra avulsa', items: [{ description: 'Cabo', qty: 1 }] });
  p = c.addQuote(1, comprador, p.id, { supplier_name: 'Loja Avulsa Teste', prices: { [p.items[0].id]: '10' } });
  p = c.chooseQuote(1, comprador, p.id, p.quotes[0].id);
  p = c.submit(1, comprador, p.id);
  p = c.approve(1, admin, p.id, { rev: p.rev, total_cents: p.total_cents });
  p = c.issueOrder(1, comprador, p.id, {});
  p = c.receive(1, almox, p.id, {});
  c.ratePurchase(1, almox, p.id, nota(2, 2, 2, 2));
  const list = c.listSupplierRatings(1, comprador);
  const a = list.find((x) => x.supplier_id === SUP);
  const o = list.find((x) => x.supplier_id === SUP2);
  const avulsa = list.find((x) => x.name === 'Loja Avulsa Teste');
  assert.ok(a.avaliacoes >= 3 && a.media > 0);
  assert.equal(o.media, 4);
  assert.equal(avulsa.registered, false);
  assert.equal(avulsa.media, 2);
  assert.ok(list.indexOf(o) < list.indexOf(avulsa), 'ordenado pela média');
  assert.equal(c.listSupplierRatings(1, comprador, { q: 'oficina' }).length, 1);
  const ficha = c.supplierRatings(1, mecanico, `s:${SUP}`);
  assert.equal(ficha.name, 'Auto Peças Teste');
  assert.ok(ficha.history.some((h) => h.voided), 'a anulada aparece no histórico, marcada');
  assert.equal(ficha.summary.avaliacoes, ficha.history.filter((h) => !h.voided).length);
  assert.equal(c.supplierRatings(1, comprador, avulsa.key).summary.media, 2);
  assert.throws(() => c.listSupplierRatings(1, atendente), { code: 'SEM_PERMISSAO' });
  assert.throws(() => c.listSupplierRatings(1, lion), { code: 'SEM_PERMISSAO' });
  // outra empresa não vê nada daqui
  assert.equal(c.listSupplierRatings(2, outra).filter((x) => x.avaliacoes).length, 0);
  assert.throws(() => c.supplierRatings(2, outra, `s:${SUP}`), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => c.ratePurchase(2, outra, p.id, nota(5, 5, 5, 5)), { code: 'NAO_ENCONTRADO' });
});

test('rotas HTTP de avaliação', async () => {
  const p = compra();
  const post = (u, url, body) => fetch(base + url, { method: 'POST', headers: { 'x-user': String(u), 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const get = (u, url) => fetch(base + url, { headers: { 'x-user': String(u) } });
  assert.equal((await post(4, `/pedidos/${p.id}/avaliacao`, nota(5, 5, 5, 5))).status, 403);
  const r = await post(2, `/pedidos/${p.id}/avaliacao`, nota('5', '4', '4', '5'));
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.rating.media, 4.5);
  const l = await (await get(5, '/fornecedores')).json();
  assert.ok(l.list.length >= 2);
  assert.deepEqual(Object.keys(l.criteria), ['prazo', 'qualidade', 'preco', 'atendimento']);
  const ficha = await (await get(5, `/fornecedores/avaliacoes?key=s:${SUP}`)).json();
  assert.ok(ficha.history.length >= 1);
  assert.equal((await post(2, `/avaliacoes/${d.rating.id}/anular`, { reason: 'Teste da rota' })).status, 200);
});
