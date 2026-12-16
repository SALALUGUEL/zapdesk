// Compras e estoque (Missão M11): permissões (só pessoas; Lion nunca aprova nem movimenta), custo médio ponderado,
// saldo nunca negativo sem autorização humana, ajuste com motivo, transferência, alerta de estoque mínimo,
// fluxo requisição → cotações → aprovação (quem/quando/valor; recusa se mudou) → pedido PC → recebimento parcial/total,
// conta a pagar em aberto (nunca paga sozinha), peça usada em OS (custo no carro uma vez só), anexos cifrados,
// isolamento entre empresas e rotas HTTP.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-compras-'));
let db, c, f, ordens, rent, perms, dash, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const almox = U(2, 'agent', 1, '["estoque.ver","estoque.movimentar"]');
const gestor = U(3, 'agent', 1, '["estoque.ver","estoque.ajustar","compras.aprovar"]');
const solicitante = U(4, 'agent', 1, '["compras.solicitar"]');
const comprador = U(5, 'agent', 1, '["compras.solicitar","compras.gerenciar","estoque.ver"]');
const financeiro = U(6, 'agent', 1, '["compras.gerenciar","estoque.ver","financeiro.ver","financeiro.editar"]');
const atendente = U(7); // permissões padrão: nada de estoque/compras
const outra = U(8, 'admin', 2);
const mecanico = U(9, 'agent', 1, '["estoque.ver","estoque.movimentar","manutencao.ver","manutencao.editar"]');
const lion = { type: 'lion' };
const CNPJ = '11222333000181';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  c = await import('../src/compras.js');
  f = await import('../src/frota/store.js');
  ordens = await import('../src/frota/ordens.js');
  rent = await import('../src/frota/rentabilidade.js');
  perms = await import('../src/core/permissions.js');
  dash = await import('../src/lion/dashboard.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 1], [6, 1], [7, 1], [8, 2], [9, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: almox.user, 3: gestor.user, 4: solicitante.user, 5: comprador.user, 7: atendente.user, 8: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/compras', c.comprasRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body && !(opts.body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) } });
let seq = 0;
const code = (p = 'IT') => { seq += 1; return `${p}-${seq}`; };
const fornecedor = (cid = 1, cnpj = CNPJ, name = 'Auto Peças Teste') => {
  const t = Math.floor(Date.now() / 1000);
  const ex = db.prepare('SELECT id FROM suppliers WHERE company_id = ? AND cnpj = ?').pluck().get(cid, cnpj);
  return ex || Number(db.prepare("INSERT INTO suppliers (company_id, cnpj, name, status, created_at, updated_at) VALUES (?, ?, ?, 'aprovado', ?, ?)").run(cid, cnpj, name, t, t).lastInsertRowid);
};
let LOC; let LOC2;
const bal = (itemId, locId) => db.prepare('SELECT qty_milli FROM stock_balances WHERE item_id = ? AND location_id = ?').pluck().get(itemId, locId) ?? 0;

test('permissões novas existem e são só de pessoas; Lion não vê, não movimenta, não aprova', () => {
  for (const p of ['estoque.ver', 'estoque.movimentar', 'estoque.ajustar', 'compras.solicitar', 'compras.gerenciar', 'compras.aprovar']) {
    assert.ok(perms.PERMISSIONS[p], p);
    assert.ok(perms.HUMAN_ONLY.has(p), `${p} é HUMAN_ONLY`);
    assert.equal(perms.can(lion, p), false);
    assert.equal(perms.can(atendente, p), false, `${p} não vem no padrão do atendente`);
    assert.equal(perms.can(admin, p), true);
  }
  assert.throws(() => c.listItems(1, lion), { code: 'SEM_PERMISSAO' });
  assert.throws(() => c.createLocation(1, lion, { name: 'X' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => c.listItems(1, atendente), { code: 'SEM_PERMISSAO' });
  assert.throws(() => c.createItem(1, comprador, { code: 'X', description: 'X' }), { code: 'SEM_PERMISSAO' }); // comprador vê, não cadastra
  assert.throws(() => c.createPurchase(1, almox, { title: 'x', items: [{ description: 'x', qty: 1 }] }), { code: 'SEM_PERMISSAO' });
});

test('locais e itens: cadastro, código único, unidade da empresa', () => {
  LOC = c.createLocation(1, almox, { name: 'Almoxarifado matriz' });
  LOC2 = c.createLocation(1, almox, { name: 'Loja aeroporto' });
  assert.throws(() => c.createLocation(1, almox, { name: 'Almoxarifado matriz' }), { code: 'LOCAL_REPETIDO' });
  assert.throws(() => c.createLocation(1, almox, { name: 'X', unit_id: 99999 }), { code: 'UNIDADE_INVALIDA' });
  const i = c.createItem(1, almox, { code: 'oleo-5w30', description: 'Óleo 5W30', unit: 'L', category: 'oleo', min: '10', location_id: LOC.id });
  assert.equal(i.code, 'OLEO-5W30');
  assert.equal(i.min_milli, 10000);
  assert.equal(i.qty, 0);
  assert.equal(i.below_min, true);
  assert.throws(() => c.createItem(1, almox, { code: 'OLEO-5W30', description: 'Outro' }), { code: 'CODIGO_REPETIDO' });
  assert.throws(() => c.createItem(1, almox, { code: 'Y', description: 'Y', category: 'xyz' }), { code: 'CATEGORIA_INVALIDA' });
  assert.throws(() => c.createItem(1, almox, { description: 'Sem código' }), { code: 'SEM_CODIGO' });
});

test('custo médio ponderado e saldo que nunca fica negativo sem autorização humana com motivo', () => {
  const i = c.createItem(1, almox, { code: code(), description: 'Filtro de óleo', location_id: LOC.id, min: 2 });
  c.entry(1, almox, { item_id: i.id, qty: 10, unit_cost: '10,00' });
  let x = c.itemDetail(1, almox, i.id);
  assert.equal(x.avg_cost_cents, 1000);
  c.entry(1, almox, { item_id: i.id, qty: '10', unit_cost: '20' });
  x = c.itemDetail(1, almox, i.id);
  assert.equal(x.avg_cost_cents, 1500); // (10×10 + 10×20) / 20
  assert.equal(x.qty, 20);
  // saída usa o custo médio e não muda o custo
  const s = c.exit(1, almox, { item_id: i.id, qty: 5, reason: 'uso na loja' });
  assert.equal(s.unit_cost_cents, 1500);
  assert.equal(s.total_cents, -7500);
  assert.equal(c.itemDetail(1, almox, i.id).avg_cost_cents, 1500);
  // entrada depois da saída: (15×15 + 5×30) / 20 = 18,75
  c.entry(1, almox, { item_id: i.id, qty: 5, unit_cost: 30 });
  assert.equal(c.itemDetail(1, almox, i.id).avg_cost_cents, 1875);
  // saída maior que o saldo: recusa
  assert.throws(() => c.exit(1, almox, { item_id: i.id, qty: 21, reason: 'x' }), { code: 'SALDO_INSUFICIENTE' });
  assert.equal(bal(i.id, LOC.id), 20000);
  // quem só movimenta não autoriza negativo; Lion nunca
  assert.throws(() => c.exit(1, almox, { item_id: i.id, qty: 21, reason: 'x', allow_negative: '1', negative_reason: 'nota atrasada' }), { code: 'SEM_PERMISSAO' });
  // admin autoriza, mas precisa de motivo
  assert.throws(() => c.exit(1, admin, { item_id: i.id, qty: 21, reason: 'x', allow_negative: '1' }), { code: 'SEM_MOTIVO' });
  const neg = c.exit(1, admin, { item_id: i.id, qty: 21, reason: 'x', allow_negative: '1', negative_reason: 'nota ainda não lançada' });
  assert.equal(neg.balance_after_milli, -1000);
  assert.equal(neg.negative_ok_by, 1);
  assert.equal(neg.negative_reason, 'nota ainda não lançada');
  // entrada com saldo negativo: custo médio passa a ser o da entrada
  c.entry(1, almox, { item_id: i.id, qty: 3, unit_cost: 12 });
  assert.equal(c.itemDetail(1, almox, i.id).avg_cost_cents, 1200);
  assert.equal(bal(i.id, LOC.id), 2000);
  // saída sem destino: recusa
  assert.throws(() => c.exit(1, almox, { item_id: i.id, qty: 1 }), { code: 'SEM_MOTIVO' });
});

test('ajuste de inventário (só estoque.ajustar, com motivo) e transferência entre locais', () => {
  const i = c.createItem(1, almox, { code: code(), description: 'Pano de limpeza', category: 'limpeza', unit: 'pct', location_id: LOC.id });
  c.entry(1, almox, { item_id: i.id, qty: 10, unit_cost: 5 });
  assert.throws(() => c.adjust(1, almox, { item_id: i.id, counted: 8, reason: 'contagem' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => c.adjust(1, lion, { item_id: i.id, counted: 8, reason: 'contagem' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => c.adjust(1, gestor, { item_id: i.id, counted: 8 }), { code: 'SEM_MOTIVO' });
  assert.throws(() => c.adjust(1, gestor, { item_id: i.id, counted: 10, reason: 'x' }), { code: 'SEM_DIFERENCA' });
  assert.throws(() => c.adjust(1, gestor, { item_id: i.id, delta: -11, reason: 'x' }), { code: 'SALDO_INSUFICIENTE' });
  const a = c.adjust(1, gestor, { item_id: i.id, counted: '8', reason: 'Inventário de dezembro' });
  assert.equal(a.qty_milli, -2000);
  assert.equal(a.total_cents, -1000);
  assert.equal(a.user_id, 3);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'estoque.ajuste' AND actor_id = '3' AND entity_id = ?").get(String(a.id)));
  // transferência: sai de um, entra no outro, custo médio igual
  assert.throws(() => c.transfer(1, almox, { item_id: i.id, from_location_id: LOC.id, to_location_id: LOC.id, qty: 1 }), { code: 'LOCAL_INVALIDO' });
  assert.throws(() => c.transfer(1, almox, { item_id: i.id, from_location_id: LOC.id, to_location_id: LOC2.id, qty: 9 }), { code: 'SALDO_INSUFICIENTE' });
  const t = c.transfer(1, almox, { item_id: i.id, from_location_id: LOC.id, to_location_id: LOC2.id, qty: 3 });
  assert.equal(t.out.transfer_group, t.in.transfer_group);
  assert.equal(bal(i.id, LOC.id), 5000);
  assert.equal(bal(i.id, LOC2.id), 3000);
  const d = c.itemDetail(1, almox, i.id);
  assert.equal(d.qty, 8);
  assert.equal(d.avg_cost_cents, 500);
  // local com saldo não se desativa; item com saldo não se arquiva (nada é apagado)
  assert.throws(() => c.archiveLocation(1, almox, LOC2.id), { code: 'LOCAL_COM_SALDO' });
  assert.throws(() => c.archiveItem(1, almox, i.id), { code: 'ITEM_COM_SALDO' });
  // histórico completo: entrada, ajuste, 2 de transferência
  assert.equal(d.movements.length, 4);
});

test('alerta de estoque mínimo (lista + painel)', () => {
  const i = c.createItem(1, almox, { code: code('PN'), description: 'Pneu 175/65 R14', category: 'pneu', min: 4, location_id: LOC.id });
  c.entry(1, almox, { item_id: i.id, qty: 2, unit_cost: '300' });
  const list = c.alerts(1, almox);
  const a = list.find((x) => x.id === i.id);
  assert.ok(a, 'aparece no alerta');
  assert.equal(a.open_purchase, false);
  c.entry(1, almox, { item_id: i.id, qty: 2, unit_cost: '300' });
  assert.ok(!c.alerts(1, almox).some((x) => x.id === i.id), 'com 4 de 4 sai do alerta');
  const s = c.companySummary(1);
  assert.ok(s.abaixo_minimo >= 1); // o óleo continua abaixo
  const o = dash.dashboard(1, { period: '30d' }).operacao;
  assert.ok(o.compras_estoque);
  assert.equal(o.compras_estoque.abaixo_minimo, s.abaixo_minimo);
  assert.equal(dash.dashboard(2, { period: '30d' }).operacao.compras_estoque, null); // outra empresa sem dados
});

test('compra: requisição → cotações → aprovação humana (quem/quando/valor, recusa se mudou) → PC → recebimento parcial e total', () => {
  const oleo = db.prepare("SELECT * FROM stock_items WHERE company_id = 1 AND code = 'OLEO-5W30'").get();
  const sup = fornecedor();
  assert.throws(() => c.createPurchase(1, solicitante, { title: 'Óleo', items: [] }), { code: 'SEM_ITENS' });
  let p = c.createPurchase(1, solicitante, { title: 'Óleo para revisões', location_id: LOC.id, items: [{ item_id: oleo.id, qty: 20 }, { description: 'Funil', qty: 1 }] });
  assert.equal(p.code, 'RQ-00001');
  assert.equal(p.status, 'aberta');
  assert.equal(p.po_code, null);
  assert.equal(p.items.length, 2);
  assert.ok(c.alerts(1, almox).find((x) => x.id === oleo.id).open_purchase, 'alerta mostra que já tem compra');
  // quem pediu não cota nem envia sem preço
  assert.throws(() => c.addQuote(1, solicitante, p.id, {}), { code: 'SEM_PERMISSAO' });
  assert.throws(() => c.submit(1, solicitante, p.id), { code: 'SEM_FORNECEDOR' });
  const [l1, l2] = p.items;
  p = c.addQuote(1, comprador, p.id, { supplier_id: sup, prices: { [l1.id]: '30,00', [l2.id]: '15' }, delivery_days: 3 });
  p = c.addQuote(1, comprador, p.id, { supplier_name: 'Loja B', supplier_doc: '', prices: { [l1.id]: '28', [l2.id]: '20' } });
  p = c.addQuote(1, comprador, p.id, { supplier_name: 'Loja C', prices: { [l1.id]: '35', [l2.id]: '10' } });
  assert.equal(p.quotes.length, 3);
  assert.throws(() => c.addQuote(1, comprador, p.id, { supplier_name: 'D', prices: { [l1.id]: '1' } }), { code: 'SEM_PRECO' });
  const qa = p.quotes.find((q) => q.supplier_id === sup);
  assert.equal(qa.total_cents, 20 * 3000 + 1500);
  p = c.chooseQuote(1, comprador, p.id, qa.id);
  assert.equal(p.supplier_name, 'Auto Peças Teste');
  assert.equal(p.supplier_doc, CNPJ);
  assert.equal(p.total_cents, 61500);
  p = c.submit(1, comprador, p.id);
  assert.equal(p.status, 'aguardando_aprovacao');
  // aprovação: só compras.aprovar; Lion nunca; precisa da versão vista
  assert.throws(() => c.approve(1, comprador, p.id, { rev: p.rev }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => c.approve(1, lion, p.id, { rev: p.rev }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => c.approve(1, gestor, p.id, {}), { code: 'CONFIRMACAO' });
  const seen = { rev: p.rev, total_cents: p.total_cents };
  // alguém escolhe outra cotação depois que o aprovador abriu: recusa
  const qb = p.quotes.find((q) => q.supplier_name === 'Loja B');
  c.chooseQuote(1, comprador, p.id, qb.id);
  assert.throws(() => c.approve(1, gestor, p.id, seen), { code: 'REQUISICAO_MUDOU' });
  p = c.chooseQuote(1, comprador, p.id, qa.id); // volta, mas a versão é outra
  assert.throws(() => c.approve(1, gestor, p.id, seen), { code: 'REQUISICAO_MUDOU' });
  assert.throws(() => c.approve(1, gestor, p.id, { rev: p.rev, total_cents: 1 }), { code: 'REQUISICAO_MUDOU' });
  p = c.approve(1, gestor, p.id, { rev: p.rev, total_cents: p.total_cents });
  assert.equal(p.status, 'aprovada');
  assert.equal(p.approved_by, 3);
  assert.ok(p.approved_at > 0);
  assert.equal(p.approved_total_cents, 61500);
  assert.equal(p.approved_by_name, 'U3');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'compras.aprovada' AND actor_id = '3' AND entity_id = ?").get(String(p.id)));
  // aprovada não muda mais
  assert.throws(() => c.setLines(1, comprador, p.id, [{ description: 'x', qty: 1 }]), { code: 'SITUACAO_INVALIDA' });
  assert.throws(() => c.chooseQuote(1, comprador, p.id, qb.id), { code: 'SITUACAO_INVALIDA' });
  assert.throws(() => c.receive(1, almox, p.id, {}), { code: 'SITUACAO_INVALIDA' }); // sem pedido emitido
  assert.throws(() => c.issueOrder(1, solicitante, p.id), { code: 'SEM_PERMISSAO' });
  p = c.issueOrder(1, comprador, p.id, { expected_date: today() });
  assert.equal(p.status, 'pedido');
  assert.equal(p.po_code, 'PC-00001');
  // recebimento parcial: 8 L de óleo
  const avgBefore = c.itemDetail(1, almox, oleo.id).avg_cost_cents;
  assert.throws(() => c.receive(1, solicitante, p.id, {}), { code: 'SEM_PERMISSAO' });
  assert.throws(() => c.receive(1, almox, p.id, { lines: [{ purchase_item_id: l1.id, qty: 21 }] }), { code: 'QTD_INVALIDA' });
  p = c.receive(1, almox, p.id, { lines: [{ purchase_item_id: l1.id, qty: 8 }, { purchase_item_id: l2.id, qty: 0 }], invoice_number: '123' });
  assert.equal(p.status, 'parcial');
  assert.equal(p.receipts.length, 1);
  assert.equal(p.receipts[0].total_cents, 24000);
  assert.equal(p.receipts[0].fin_entry_id, null);
  assert.equal(p.items.find((i) => i.id === l1.id).received, 8);
  assert.equal(bal(oleo.id, LOC.id), 8000);
  const it = c.itemDetail(1, almox, oleo.id);
  assert.equal(avgBefore, 0);
  assert.equal(it.avg_cost_cents, 3000);
  const mv = it.movements[0];
  assert.equal(mv.kind, 'entrada');
  assert.equal(mv.po_code, 'PC-00001');
  assert.equal(mv.doc_ref, '123');
  // recebimento do resto (sem lines = tudo o que falta); o funil não é de estoque e não gera movimento
  p = c.receive(1, almox, p.id, { invoice_number: '124' });
  assert.equal(p.status, 'recebida');
  assert.equal(bal(oleo.id, LOC.id), 20000);
  assert.equal(db.prepare('SELECT COUNT(*) FROM stock_movements WHERE purchase_id = ?').pluck().get(p.id), 2);
  assert.throws(() => c.receive(1, almox, p.id, {}), { code: 'SITUACAO_INVALIDA' });
  assert.ok(!c.alerts(1, almox).some((x) => x.id === oleo.id), 'óleo saiu do alerta (20 de 10)');
});

test('reprovação volta para cotação; cancelamento e encerramento com saldo (nada apagado)', () => {
  const i = c.createItem(1, almox, { code: code(), description: 'Lâmpada H4', location_id: LOC.id });
  let p = c.createPurchase(1, solicitante, { title: 'Lâmpadas', items: [{ item_id: i.id, qty: 10, unit: '12,00' }] });
  assert.equal(p.total_cents, 12000);
  // quem pediu edita a própria enquanto aberta; outro solicitante não
  assert.throws(() => c.setLines(1, U(10, 'agent', 1, '["compras.solicitar"]'), p.id, [{ item_id: i.id, qty: 5 }]), { code: 'SEM_PERMISSAO' });
  p = c.setLines(1, solicitante, p.id, [{ item_id: i.id, qty: 5, unit: '12' }]);
  assert.equal(p.total_cents, 6000);
  assert.equal(db.prepare('SELECT COUNT(*) FROM purchase_items WHERE purchase_id = ? AND removed_at IS NOT NULL').pluck().get(p.id), 1);
  p = c.updatePurchase(1, comprador, p.id, { supplier_name: 'Loja X', supplier_doc: CNPJ });
  p = c.submit(1, solicitante, p.id); // sem cotação, com preço e fornecedor: pode
  assert.throws(() => c.reject(1, gestor, p.id, {}), { code: 'SEM_MOTIVO' });
  p = c.reject(1, gestor, p.id, { reason: 'Faça 3 cotações' });
  assert.equal(p.status, 'aberta');
  assert.equal(p.reject_reason, 'Faça 3 cotações');
  p = c.cancel(1, solicitante, p.id, { reason: 'Desisti' });
  assert.equal(p.status, 'cancelada');
  assert.throws(() => c.cancel(1, comprador, p.id, { reason: 'x' }), { code: 'SITUACAO_INVALIDA' });
  assert.ok(db.prepare('SELECT 1 FROM purchases WHERE id = ?').get(p.id), 'continua no banco');
  // encerrar com saldo depois de receber em parte
  let q = c.createPurchase(1, comprador, { title: 'Mais lâmpadas', location_id: LOC.id, items: [{ item_id: i.id, qty: 10, unit: '10' }] });
  q = c.updatePurchase(1, comprador, q.id, { supplier_id: fornecedor() });
  q = c.submit(1, comprador, q.id);
  q = c.approve(1, admin, q.id, { rev: q.rev });
  q = c.issueOrder(1, comprador, q.id);
  assert.equal(q.po_code, 'PC-00002');
  q = c.receive(1, comprador, q.id, { lines: [{ purchase_item_id: q.items[0].id, qty: 4 }] });
  q = c.cancel(1, comprador, q.id, { reason: 'Fornecedor sem estoque do resto' });
  assert.equal(q.status, 'encerrada');
  assert.equal(bal(i.id, LOC.id), 4000);
});

test('conta a pagar opcional: exige financeiro.editar e CNPJ, fica em aberto (nunca paga) e não entra na rentabilidade', () => {
  const i = c.createItem(1, almox, { code: code(), description: 'Palheta', location_id: LOC.id });
  const mk = (supplier) => {
    let p = c.createPurchase(1, comprador, { title: 'Palhetas', location_id: LOC.id, items: [{ item_id: i.id, qty: 4, unit: '25' }] });
    p = c.updatePurchase(1, comprador, p.id, supplier);
    p = c.submit(1, comprador, p.id);
    p = c.approve(1, gestor, p.id, { rev: p.rev, total_cents: p.total_cents });
    return c.issueOrder(1, comprador, p.id);
  };
  const p = mk({ supplier_id: fornecedor() });
  assert.throws(() => c.receive(1, almox, p.id, { conta_pagar: '1' }), { code: 'SEM_PERMISSAO' });
  const x = c.receive(1, financeiro, p.id, { conta_pagar: '1', due_date: today(), invoice_number: '999' });
  const r = x.receipts[0];
  assert.ok(r.fin_entry_id);
  const e = db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(r.fin_entry_id);
  assert.equal(e.status, 'aberto');
  assert.equal(e.paid_at, null);
  assert.equal(e.source, 'compras');
  assert.equal(e.audience, 'fornecedor');
  assert.equal(e.amount_cents, 10000);
  assert.equal(e.doc, CNPJ);
  assert.equal(e.plate, null);
  assert.equal(r.fin_status, 'aberto');
  // fornecedor sem CNPJ: não gera
  const p2 = mk({ supplier_name: 'Sem CNPJ' });
  assert.throws(() => c.receive(1, financeiro, p2.id, { conta_pagar: '1' }), { code: 'SEM_CNPJ' });
  // mesmo que alguém ponha a placa, a rentabilidade ignora source='compras'
  const v = f.createVehicle(1, admin, { plate: 'CPR1A11', brand: 'Fiat', model: 'Mobi', km: 1000 });
  db.prepare('UPDATE fin_entries SET plate = ? WHERE id = ?').run(v.plate, r.fin_entry_id);
  const row = rent.profitability(1, { preset: '30' }).list.find((z) => z.plate === v.plate);
  assert.equal(row?.supplier_cents || 0, 0);
});

test('peça do estoque usada numa OS: custo no carro uma vez só (rentabilidade), devolução desconta, OS concluída não recebe', () => {
  const v = f.createVehicle(1, admin, { plate: 'CPR2B22', brand: 'Fiat', model: 'Argo', km: 1000 });
  const oleo = db.prepare("SELECT * FROM stock_items WHERE company_id = 1 AND code = 'OLEO-5W30'").get();
  const w = ordens.createOrder(1, admin, { vehicle_id: v.id, kind: 'preventiva', problem: 'Troca de óleo', supplier_name: 'Oficina', supplier_doc: CNPJ });
  // precisa de manutencao.editar para lançar na OS
  assert.throws(() => c.exit(1, almox, { item_id: oleo.id, qty: 4, work_order_id: w.id }), { code: 'SEM_PERMISSAO' });
  const s = c.exit(1, mecanico, { item_id: oleo.id, qty: 4, work_order_id: w.id, location_id: LOC.id });
  assert.equal(s.vehicle_id, v.id);
  assert.equal(s.plate, 'CPR2B22');
  assert.equal(s.wo_code, w.code);
  assert.equal(s.total_cents, -12000); // 4 × R$ 30 (custo médio)
  let parts = c.workOrderParts(1, mecanico, w.id);
  assert.equal(parts.total_cents, 12000);
  assert.equal(parts.can_use, true);
  assert.ok(ordens.orderDetail(1, admin, w.id).history.some((h) => /Peça do estoque/.test(h.body)));
  // devolução de 1 L
  assert.throws(() => c.giveBack(1, mecanico, { movement_id: s.id, qty: 5, reason: 'x' }), { code: 'QTD_INVALIDA' });
  assert.throws(() => c.giveBack(1, mecanico, { movement_id: s.id, qty: 1 }), { code: 'SEM_MOTIVO' });
  c.giveBack(1, mecanico, { movement_id: s.id, qty: 1, reason: 'Sobrou' });
  parts = c.workOrderParts(1, mecanico, w.id);
  assert.equal(parts.total_cents, 9000);
  // rentabilidade: manutenção = peças do estoque (9000) + OS concluída (oficina, 20000), sem contar a compra
  ordens.setItems(1, admin, w.id, [{ kind: 'servico', description: 'Mão de obra', qty: 1, unit: '200' }]);
  ordens.submitQuote(1, admin, w.id);
  ordens.approve(1, admin, w.id, { total_cents: 20000 });
  ordens.start(1, admin, w.id, {});
  ordens.finish(1, admin, w.id, { conta_pagar: '1', due_date: today() });
  const row = rent.profitability(1, { preset: '30' }).list.find((z) => z.plate === 'CPR2B22');
  assert.equal(row.stock_parts_cents, 9000);
  assert.equal(row.maintenance_cents, 9000 + 20000);
  assert.equal(row.supplier_cents, 0);
  // OS concluída não recebe mais peças
  assert.throws(() => c.exit(1, mecanico, { item_id: oleo.id, qty: 1, work_order_id: w.id }), { code: 'SITUACAO_INVALIDA' });
  assert.equal(c.workOrderParts(1, mecanico, w.id).can_use, false);
  // saída direta para um carro (sem OS) também conta
  c.exit(1, almox, { item_id: oleo.id, qty: 1, vehicle_id: v.id });
  assert.equal(rent.profitability(1, { preset: '30' }).list.find((z) => z.plate === 'CPR2B22').stock_parts_cents, 12000);
});

test('isolamento entre empresas: itens, locais, compras, fornecedores e OS de outra empresa', () => {
  const i = db.prepare("SELECT * FROM stock_items WHERE company_id = 1 AND code = 'OLEO-5W30'").get();
  assert.throws(() => c.itemDetail(2, outra, i.id), { code: 'ITEM_INVALIDO' });
  assert.throws(() => c.entry(2, outra, { item_id: i.id, qty: 1, unit_cost: 1, location_id: LOC.id }), { code: 'ITEM_INVALIDO' });
  assert.equal(c.listItems(2, outra).length, 0);
  assert.equal(c.listLocations(2, outra).length, 0);
  assert.equal(c.listPurchases(2, outra, { status: '' }).length, 0);
  const p1 = db.prepare('SELECT id FROM purchases WHERE company_id = 1 LIMIT 1').pluck().get();
  assert.throws(() => c.purchaseDetail(2, outra, p1), { code: 'NAO_ENCONTRADO' });
  const l2 = c.createLocation(2, outra, { name: 'Almoxarifado matriz' }); // mesmo nome em outra empresa: pode
  const i2 = c.createItem(2, outra, { code: 'OLEO-5W30', description: 'Óleo (outra)', location_id: l2.id }); // mesmo código: pode
  assert.throws(() => c.entry(2, outra, { item_id: i2.id, qty: 1, unit_cost: 1, location_id: LOC.id }), { code: 'LOCAL_INVALIDO' });
  const sup1 = fornecedor();
  assert.throws(() => c.entry(2, outra, { item_id: i2.id, qty: 1, unit_cost: 1, supplier_id: sup1 }), { code: 'FORNECEDOR_INVALIDO' });
  const w1 = db.prepare('SELECT id FROM fleet_work_orders WHERE company_id = 1 LIMIT 1').pluck().get();
  assert.throws(() => c.exit(2, outra, { item_id: i2.id, qty: 1, work_order_id: w1, allow_negative: '1', negative_reason: 'x' }), { code: 'OS_INVALIDA' });
  assert.throws(() => c.createPurchase(2, outra, { title: 'x', items: [{ item_id: i.id, qty: 1 }] }), { code: 'ITEM_INVALIDO' });
  const p2 = c.createPurchase(2, outra, { title: 'Primeira da outra', items: [{ item_id: i2.id, qty: 1 }] });
  assert.equal(p2.code, 'RQ-00001'); // numeração por empresa
});

test('anexos cifrados em DATA_DIR/compras (cotação, nota, XML) e na lista do backup; leitura do XML da NF-e', async () => {
  const p = db.prepare("SELECT * FROM purchases WHERE company_id = 1 AND title = 'Óleo para revisões'").get();
  const q = db.prepare('SELECT id FROM purchase_quotes WHERE purchase_id = ? LIMIT 1').pluck().get(p.id);
  assert.throws(() => c.addFile(1, comprador, p.id, { buffer: Buffer.from('texto qualquer aqui'), originalname: 'a.txt' }), { code: 'ARQUIVO_INVALIDO' });
  assert.throws(() => c.addFile(1, atendente, p.id, { buffer: PDF }), { code: 'SEM_PERMISSAO' });
  let x = c.addFile(1, comprador, p.id, { buffer: PDF, originalname: 'proposta.pdf' }, { quote_id: q });
  const f1 = x.files.at(-1);
  assert.equal(f1.kind, 'cotacao');
  assert.equal(f1.quote_id, q);
  const xml = Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><nfeProc><NFe><infNFe Id="NFe123" versao="4.00"><ide><serie>1</serie><nNF>4567</nNF><dhEmi>2026-12-10T10:00:00-04:00</dhEmi></ide>
    <emit><CNPJ>${CNPJ}</CNPJ><xNome>Auto Peças Teste</xNome></emit><det nItem="1"><prod><cProd>A1</cProd><xProd>OLEO 5W30</xProd><uCom>L</uCom><qCom>20.0000</qCom><vUnCom>30.00</vUnCom><vProd>600.00</vProd></prod></det>
    <total><ICMSTot><vNF>615.00</vNF></ICMSTot></total></infNFe></NFe></nfeProc>`);
  x = c.addFile(1, almox, p.id, { buffer: xml, originalname: 'nfe.xml' }, { kind: 'nota' });
  const f2 = x.files.at(-1);
  assert.equal(f2.kind, 'xml');
  for (const row of db.prepare('SELECT file FROM purchase_files WHERE purchase_id = ?').all(p.id)) {
    const raw = fs.readFileSync(path.join(process.env.DATA_DIR, 'compras', row.file));
    assert.ok(!raw.includes(Buffer.from('%PDF')) && !raw.includes(Buffer.from('<?xml')), 'gravado cifrado');
  }
  assert.deepEqual(c.readFile(1, gestor, p.id, f1.id).buffer, PDF);
  assert.throws(() => c.readFile(2, outra, p.id, f1.id), { code: 'NAO_ENCONTRADO' });
  const n = c.parseNfeXml(xml);
  assert.equal(n.numero, '4567');
  assert.equal(n.serie, '1');
  assert.equal(n.data, '2026-12-10');
  assert.equal(n.emitente_cnpj, CNPJ);
  assert.equal(n.total_cents, 61500);
  assert.equal(n.itens.length, 1);
  assert.equal(n.itens[0].unit_cents, 3000);
  assert.equal(n.itens[0].qty, 20);
  assert.throws(() => c.parseNfeXml(Buffer.from('<?xml version="1.0"?><x/>')), { code: 'XML_INVALIDO' });
  const { FOLDERS } = await import('../src/backup-arquivos.js');
  assert.ok(FOLDERS.some((d) => d.dir === 'compras' && d.cifrado));
});

test('rotas HTTP: permissão, fluxo completo e isolamento', async () => {
  assert.equal((await call(7, '/api/compras/itens')).status, 403); // atendente
  assert.equal((await call(7, '/api/compras/meta')).status, 403);
  assert.equal((await call(99, '/api/compras/itens')).status, 401);
  // solicitante vê meta/resumo e compras, mas não o estoque
  let r = await call(4, '/api/compras/meta');
  assert.equal(r.status, 200);
  const m4 = await r.json();
  assert.equal(m4.can_view_stock, false);
  assert.equal(m4.can_request, true);
  assert.equal((await call(4, '/api/compras/itens')).status, 403);
  r = await call(2, '/api/compras/itens', { method: 'POST', body: JSON.stringify({ code: 'HTTP-1', description: 'Item HTTP', location_id: LOC.id, min: 1 }) });
  assert.equal(r.status, 200);
  const it = await r.json();
  r = await call(2, '/api/compras/movimentos/entrada', { method: 'POST', body: JSON.stringify({ item_id: it.id, qty: '2', unit_cost: '7,50' }) });
  assert.equal(r.status, 200);
  r = await call(2, '/api/compras/movimentos/saida', { method: 'POST', body: JSON.stringify({ item_id: it.id, qty: '3', reason: 'x' }) });
  assert.equal(r.status, 409);
  assert.equal((await r.json()).code, 'SALDO_INSUFICIENTE');
  r = await call(2, '/api/compras/movimentos/ajuste', { method: 'POST', body: JSON.stringify({ item_id: it.id, counted: 1, reason: 'x' }) });
  assert.equal(r.status, 403);
  r = await call(4, '/api/compras/pedidos', { method: 'POST', body: JSON.stringify({ title: 'Pelo HTTP', location_id: LOC.id, items: [{ item_id: it.id, qty: 5 }] }) });
  assert.equal(r.status, 200);
  let p = await r.json();
  r = await call(5, `/api/compras/pedidos/${p.id}/cotacoes`, { method: 'POST', body: JSON.stringify({ supplier_id: fornecedor(), prices: { [p.items[0].id]: '8' } }) });
  p = await r.json();
  r = await call(5, `/api/compras/pedidos/${p.id}/cotacoes/${p.quotes[0].id}/escolher`, { method: 'POST' });
  assert.equal(r.status, 200);
  assert.equal((await call(5, `/api/compras/pedidos/${p.id}/enviar`, { method: 'POST' })).status, 200);
  p = await (await call(3, `/api/compras/pedidos/${p.id}`)).json();
  r = await call(5, `/api/compras/pedidos/${p.id}/aprovar`, { method: 'POST', body: JSON.stringify({ rev: p.rev }) });
  assert.equal(r.status, 403);
  r = await call(3, `/api/compras/pedidos/${p.id}/aprovar`, { method: 'POST', body: JSON.stringify({ rev: p.rev - 1, total_cents: p.total_cents }) });
  assert.equal(r.status, 409);
  r = await call(3, `/api/compras/pedidos/${p.id}/aprovar`, { method: 'POST', body: JSON.stringify({ rev: p.rev, total_cents: p.total_cents }) });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).approved_total_cents, 4000);
  r = await call(5, `/api/compras/pedidos/${p.id}/emitir`, { method: 'POST', body: '{}' });
  assert.match((await r.json()).po_code, /^PC-\d{5}$/);
  r = await call(2, `/api/compras/pedidos/${p.id}/receber`, { method: 'POST', body: JSON.stringify({ lines: [{ purchase_item_id: p.items[0].id, qty: 5 }] }) });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).status, 'recebida');
  r = await call(2, `/api/compras/itens/${it.id}`);
  const d = await r.json();
  assert.equal(d.qty, 7);
  assert.equal(d.avg_cost_cents, Math.round((2000 * 750 + 5000 * 800) / 7000));
  assert.equal((await call(8, `/api/compras/pedidos/${p.id}`)).status, 404); // outra empresa
  assert.equal((await call(8, `/api/compras/itens/${it.id}`)).status, 404);
  const fd = new FormData();
  fd.append('file', new Blob([PDF], { type: 'application/pdf' }), 'nota.pdf');
  fd.append('kind', 'nota');
  r = await call(5, `/api/compras/pedidos/${p.id}/anexos`, { method: 'POST', body: fd });
  assert.equal(r.status, 200);
  const fid = (await r.json()).files.at(-1).id;
  r = await call(3, `/api/compras/pedidos/${p.id}/anexos/${fid}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.equal((await call(8, `/api/compras/pedidos/${p.id}/anexos/${fid}`)).status, 404);
  r = await call(1, '/api/compras/alertas');
  assert.equal(r.status, 200);
  r = await call(1, '/api/compras/resumo');
  const s = await r.json();
  assert.ok('abaixo_minimo' in s && 'aguardando_aprovacao' in s);
});
