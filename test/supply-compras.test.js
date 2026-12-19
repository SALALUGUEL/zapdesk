// SAL SUPPLY (094) — divergências no recebimento (registrar e resolver; por fornecedor), sugestão de reposição pelo
// consumo (cálculo puro + gerar requisição), mapa comparativo das cotações (menor preço, alertas, justificativa da
// escolha) e pedido de compra imprimível; permissões (só pessoas), escopo e isolamento entre empresas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-supply-compras-'));
let db, c, s, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const almox = U(2, 'agent', 1, '["estoque.ver","estoque.movimentar"]');
const gestor = U(3, 'agent', 1, '["compras.aprovar","estoque.ver"]');
const solicitante = U(4, 'agent', 1, '["compras.solicitar"]');
const comprador = U(5, 'agent', 1, '["compras.solicitar","compras.gerenciar","estoque.ver"]');
const atendente = U(7);
const outra = U(8, 'admin', 2);
const lion = { type: 'lion' };
let SUP, LOC, OLEO, FILTRO;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  c = await import('../src/compras.js');
  s = await import('../src/suprimentos.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 1], [7, 1], [8, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  const t = Math.floor(Date.now() / 1000);
  SUP = Number(db.prepare("INSERT INTO suppliers (company_id, cnpj, name, status, address, created_at, updated_at) VALUES (1, '11222333000181', 'Auto Peças Teste', 'aprovado', 'Av. CPA, 100', ?, ?)").run(t, t).lastInsertRowid);
  LOC = c.createLocation(1, almox, { name: 'Almoxarifado' });
  OLEO = c.createItem(1, almox, { code: 'OLEO', description: 'Óleo 5W30', unit: 'L', category: 'oleo', min: 10, lead_days: 7, location_id: LOC.id });
  FILTRO = c.createItem(1, almox, { code: 'FILTRO', description: 'Filtro de óleo', category: 'peca', min: 0, location_id: LOC.id });
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: almox.user, 3: gestor.user, 4: solicitante.user, 5: comprador.user, 7: atendente.user, 8: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/compras', c.comprasRouter({ auth }));
  app.use('/api/compras', s.suprimentosRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/compras`;
});
after(() => server?.close());
const call = async (user, url, opts = {}) => {
  const r = await fetch(base + url, { ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });
  const txt = await r.text();
  let body; try { body = JSON.parse(txt); } catch { body = txt; }
  return { status: r.status, body, headers: r.headers };
};

/** Requisição com 3 cotações (A cara, B barata, C incompleta). */
function comCotacoes() {
  let p = c.createPurchase(1, comprador, { title: 'Óleo e filtros', location_id: LOC.id, items: [{ item_id: OLEO.id, qty: 10 }, { item_id: FILTRO.id, qty: 4 }] });
  const [l1, l2] = p.items;
  p = c.addQuote(1, comprador, p.id, { supplier_id: SUP, prices: { [l1.id]: '32', [l2.id]: '20' }, delivery_days: 2, payment_terms: '28 dias boleto' });
  p = c.addQuote(1, comprador, p.id, { supplier_name: 'Loja B', prices: { [l1.id]: '30', [l2.id]: '22' }, delivery_days: 10 });
  return { p, l1, l2 };
}

test('mapa comparativo: menor preço por item e total, alertas e justificativa da escolha', async () => {
  let { p, l1, l2 } = comCotacoes();
  let m = s.comparativeMap(1, comprador, p.id);
  assert.equal(m.items.find((i) => i.id === l1.id).best_cents, 3000);
  assert.equal(m.items.find((i) => i.id === l2.id).best_cents, 2000);
  assert.ok(m.alerts.some((a) => /Só 2 cotação/.test(a)), 'menos de 3');
  const qa = m.quotes.find((q) => q.supplier_id === SUP);
  const qb = m.quotes.find((q) => q.supplier_name === 'Loja B');
  assert.equal(qa.total_cents, 32000 + 8000);
  assert.equal(qb.total_cents, 30000 + 8800);
  assert.equal(m.cheapest_id, qb.id);
  // escolhe a mais cara sem justificativa: alerta
  c.chooseQuote(1, comprador, p.id, qa.id);
  m = s.comparativeMap(1, comprador, p.id);
  assert.ok(m.alerts.some((a) => /não é a de menor total/.test(a)));
  assert.ok(m.alerts.some((a) => /Sem justificativa/.test(a)));
  // com justificativa
  p = c.chooseQuote(1, comprador, p.id, qa.id, { reason: 'Entrega em 2 dias; a Loja B leva 10' });
  m = s.comparativeMap(1, comprador, p.id);
  assert.equal(m.purchase.choice_reason, 'Entrega em 2 dias; a Loja B leva 10');
  assert.ok(!m.alerts.some((a) => /Sem justificativa/.test(a)));
  assert.ok(p.history.some((h) => /justificativa: Entrega em 2 dias/.test(h.body)));
  // HTML do mapa e permissões
  const html = await call(4, `/pedidos/${p.id}/mapa.html`);
  assert.equal(html.status, 200, 'quem pediu vê o mapa');
  assert.match(html.body, /Mapa comparativo de cotações — RQ-/);
  assert.match(html.body, /class="n best"/);
  assert.match(html.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal((await call(7, `/pedidos/${p.id}/mapa`)).status, 403);
  assert.equal((await call(8, `/pedidos/${p.id}/mapa`)).status, 404, 'outra empresa');
  assert.throws(() => s.comparativeMap(1, lion, p.id), { code: 'SEM_PERMISSAO' });
  // pedido imprimível só depois de emitido
  assert.equal((await call(5, `/pedidos/${p.id}/impressao`)).status, 409);
  p = c.submit(1, comprador, p.id);
  p = c.approve(1, gestor, p.id, { rev: p.rev, total_cents: p.total_cents });
  p = c.issueOrder(1, comprador, p.id, { expected_date: '2027-01-10' });
  const pc = await call(5, `/pedidos/${p.id}/impressao`);
  assert.equal(pc.status, 200);
  assert.match(pc.body, /Pedido de compra PC-00001/);
  const ent = db.prepare('SELECT razao FROM legal_entities WHERE company_id = 1 AND is_default = 1').get();
  assert.ok(pc.body.includes(`<b>Comprador</b><br>${ent.razao}`), 'CNPJ padrão como comprador (sem unidade)');
  assert.match(pc.body, /CNPJ \d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/);
  assert.match(pc.body, /Av\. CPA, 100/);
  assert.match(pc.body, /28 dias boleto/);
  assert.ok(!/<script>alert/.test(pc.body));
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'compras.pedido_impresso'").get());
});

test('divergência no recebimento: registrar (quem recebe), resolver (comprador), histórico e por fornecedor', async () => {
  let { p, l1 } = comCotacoes();
  p = c.chooseQuote(1, comprador, p.id, p.quotes.find((q) => q.supplier_id === SUP).id);
  assert.throws(() => s.addDivergence(1, almox, p.id, { kind: 'falta', description: 'x' }), { code: 'SITUACAO_INVALIDA' }, 'antes do pedido emitido');
  p = c.submit(1, comprador, p.id);
  p = c.approve(1, gestor, p.id, { rev: p.rev, total_cents: p.total_cents });
  p = c.issueOrder(1, comprador, p.id, {});
  p = c.receive(1, almox, p.id, { lines: [{ purchase_item_id: l1.id, qty: 8 }] });
  const rid = p.receipts[0].id;
  assert.throws(() => s.addDivergence(1, solicitante, p.id, { kind: 'falta', description: 'x' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => s.addDivergence(1, lion, p.id, { kind: 'falta', description: 'x' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => s.addDivergence(1, almox, p.id, { kind: 'xx', description: 'x' }), { code: 'TIPO_INVALIDO' });
  assert.throws(() => s.addDivergence(1, almox, p.id, { kind: 'falta' }), { code: 'SEM_DESCRICAO' });
  let d = s.addDivergence(1, almox, p.id, { kind: 'falta', purchase_item_id: l1.id, receipt_id: rid, qty: 2, description: 'Vieram 8 L, a nota diz 10' });
  d = s.addDivergence(1, almox, p.id, { kind: 'avaria', qty: 1, amount: '32,00', description: 'Galão amassado' });
  assert.equal(d.list.length, 2);
  assert.equal(d.list[0].qty, 2);
  assert.equal(d.list[0].item_description, 'OLEO — Óleo 5W30');
  assert.equal(d.list[1].amount_cents, 3200);
  assert.ok(c.purchaseDetail(1, comprador, p.id).history.some((h) => /Divergência no recebimento: Falta/.test(h.body)));
  // não mexe no estoque nem no financeiro sozinha
  assert.equal(db.prepare('SELECT qty_milli FROM stock_balances WHERE item_id = ? AND location_id = ?').pluck().get(OLEO.id, LOC.id), 8000);
  // resolver: só comprador
  assert.throws(() => s.resolveDivergence(1, almox, d.list[0].id, { resolution: 'reposto' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => s.resolveDivergence(1, comprador, d.list[0].id, { resolution: 'zz' }), { code: 'RESOLUCAO_INVALIDA' });
  assert.throws(() => s.resolveDivergence(1, comprador, d.list[0].id, { resolution: 'outro' }), { code: 'SEM_DESCRICAO' });
  d = s.resolveDivergence(1, comprador, d.list[0].id, { resolution: 'reposto', note: 'Entregam os 2 L amanhã' });
  assert.equal(d.list[0].status, 'resolvida');
  assert.equal(d.list[0].resolved_by, 5);
  assert.throws(() => s.resolveDivergence(1, comprador, d.list[0].id, { resolution: 'aceito' }), { code: 'SITUACAO_INVALIDA' });
  const geral = s.listDivergences(1, comprador, { status: 'aberta' });
  assert.equal(geral.list.length, 1);
  assert.equal(geral.list[0].kind, 'avaria');
  const forn = geral.por_fornecedor.find((x) => x.supplier_id === SUP);
  assert.equal(forn.total, 2);
  assert.equal(forn.abertas, 1);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'compras.divergencia_resolvida'").get());
  // HTTP: isolamento e permissão
  assert.equal((await call(8, `/pedidos/${p.id}/divergencias`)).status, 404);
  assert.equal((await call(8, `/divergencias/${d.list[1].id}/resolver`, { method: 'POST', body: { resolution: 'aceito' } })).status, 404);
  assert.equal((await call(7, '/divergencias')).status, 403);
  assert.equal((await call(8, '/divergencias')).body.list.length, 0);
});

test('sugestão de reposição: cálculo puro (consumo, prazo, mínimo, em compra, arredondamento)', () => {
  // 90 L em 90 dias = 1 L/dia; prazo 7 → ponto de pedido = 10 + 7 = 17; alvo = 17 + 30 = 47
  let r = s.suggestFor({ qty_milli: 12000, min_milli: 10000, consumed_milli: 90000, in_purchase_milli: 0, lead_days: 7, unit: 'L' }, { dias: 90, cobertura: 30 });
  assert.equal(r.reorder_milli, 17000);
  assert.equal(r.target_milli, 47000);
  assert.equal(r.suggested_milli, 35000);
  // já em compra cobre o ponto de pedido → nada
  r = s.suggestFor({ qty_milli: 12000, min_milli: 10000, consumed_milli: 90000, in_purchase_milli: 6000, lead_days: 7, unit: 'L' }, { dias: 90, cobertura: 30 });
  assert.equal(r.suggested_milli, 0);
  // sem mínimo e sem consumo → nada
  assert.equal(s.suggestFor({ qty_milli: 0, min_milli: 0, consumed_milli: 0, in_purchase_milli: 0, lead_days: null, unit: 'un' }).suggested_milli, 0);
  // só mínimo, sem consumo: completa até o mínimo; unidade contável arredonda para cima
  assert.equal(s.suggestFor({ qty_milli: 1500, min_milli: 4000, consumed_milli: 0, in_purchase_milli: 0, lead_days: 0, unit: 'un' }).suggested_milli, 3000);
  assert.equal(s.roundUpQty(2010, 'un'), 3000);
  assert.equal(s.roundUpQty(2010, 'L'), 2100);
});

test('sugestão de reposição com dados reais e geração da requisição (fluxo normal)', async () => {
  const FILTRO = c.createItem(1, almox, { code: 'FILTROAR', description: 'Filtro de ar', category: 'peca', location_id: LOC.id });
  c.entry(1, almox, { item_id: FILTRO.id, location_id: LOC.id, qty: 30, unit_cost: '20' });
  c.exit(1, almox, { item_id: FILTRO.id, location_id: LOC.id, qty: 27, reason: 'trocas' });
  const mv = c.exit(1, almox, { item_id: FILTRO.id, location_id: LOC.id, qty: 2, reason: 'trocas' });
  c.giveBack(1, almox, { movement_id: mv.id, qty: 1, reason: 'sobrou' });
  // filtro: consumo 28 em 90 dias; saldo 2; sem mínimo e sem prazo → ponto de pedido ≈ 0 → não sugere ainda
  let rep = s.replenishment(1, almox, { dias: 90, cobertura: 30 });
  assert.ok(!rep.list.some((x) => x.id === FILTRO.id), 'saldo acima do ponto de pedido (0)');
  c.updateItem(1, almox, FILTRO.id, { lead_days: 10 });
  rep = s.replenishment(1, almox, { dias: 90, cobertura: 30 });
  const f = rep.list.find((x) => x.id === FILTRO.id);
  assert.ok(f, 'com prazo de 10 dias, o ponto de pedido passa do saldo');
  assert.equal(f.consumed, 28);
  assert.equal(f.lead_days, 10);
  assert.equal(f.suggested_milli, s.roundUpQty(Math.round(28000 / 90 * 40) - 2000, 'un'));
  assert.equal(f.last_supplier, null);
  assert.throws(() => s.replenishment(1, solicitante, {}), { code: 'SEM_PERMISSAO' });
  assert.throws(() => s.replenishment(1, lion, {}), { code: 'SEM_PERMISSAO' });
  // gerar requisição: precisa de compras.solicitar (almox não tem)
  assert.throws(() => s.requestFromSuggestion(1, almox, { items: [{ item_id: FILTRO.id, qty: f.suggested }] }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => s.requestFromSuggestion(1, comprador, { items: [] }), { code: 'SEM_ITENS' });
  const p = s.requestFromSuggestion(1, comprador, { items: [{ item_id: FILTRO.id, qty: f.suggested }], location_id: LOC.id });
  assert.equal(p.status, 'aberta', 'vira requisição comum: cotação e aprovação humana');
  assert.equal(p.items[0].item_id, FILTRO.id);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'compras.requisicao_reposicao'").get());
  // agora há compra em andamento: a sugestão desconta
  rep = s.replenishment(1, almox, { dias: 90, cobertura: 30 });
  const f2 = rep.list.find((x) => x.id === FILTRO.id);
  assert.ok(!f2 || f2.in_purchase > 0);
  // HTTP e isolamento
  assert.equal((await call(8, '/reposicao')).body.list.length, 0, 'outra empresa não vê os itens');
  assert.equal((await call(7, '/reposicao')).status, 403);
  assert.equal((await call(2, '/reposicao?dias=90')).status, 200);
  // prazo de reposição validado no cadastro do item
  assert.throws(() => c.updateItem(1, almox, FILTRO.id, { lead_days: 999 }), { code: 'PRAZO_INVALIDO' });
});
