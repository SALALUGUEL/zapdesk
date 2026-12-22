// Frente 187 (bloco C, src/locavia-187-compras.js): mapa de cotação com itens de várias requisições (aplicar só cria
// cotações; nunca escolhe, aprova nem emite) e geração/estorno de pagamentos de várias ordens de compra de uma vez,
// SEMPRE em rascunho. Permissão, outra empresa, unidade e Lion.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-187c-'));

let db, K, C, B, unA, unB, sup1;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const solicitante = U(2, 'agent', 1, '["compras.solicitar"]');
const outra = U(5, 'admin', 2);
const restrito = U(6, 'agent', 1, '["compras.solicitar","compras.gerenciar","compras.aprovar"]');
const lion = { type: 'lion' };
const CNPJ = '11222333000181';
const now = () => Math.floor(Date.now() / 1000);
const code = (fn) => { try { fn(); return 'OK'; } catch (e) { return e.code || e.name; } };
const stat = (fn) => { try { fn(); return 200; } catch (e) { return e.status || (e.name === 'PermissionError' ? 403 : e.code === 'NAO_ENCONTRADO' ? 404 : 400); } };
const count = (sql, ...a) => db.prepare(sql).pluck().get(...a);
const rq = (title, items, unit = unA, actor = admin, company = 1) => C.createPurchase(company, actor, { title, unit_id: unit, items });
/** Requisição que já virou ordem de compra (cotação escolhida, aprovada e emitida por pessoa). */
function ordem(title, valor, unit = unA) {
  const p = rq(title, [{ description: 'Item', qty: 1, unit: valor }], unit);
  const q = C.addQuote(1, admin, p.id, { supplier_name: 'Fornecedor X', supplier_doc: CNPJ, prices: { [p.items[0].id]: valor } });
  C.chooseQuote(1, admin, p.id, q.quotes[0].id, {}); const s = C.submit(1, admin, p.id); C.approve(1, admin, p.id, { rev: s.rev });
  return C.issueOrder(1, admin, p.id, { expected_date: '2030-01-10' });
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  K = await import('../src/locavia-187-compras.js'); C = await import('../src/compras.js'); B = await import('../src/frota/p170-base.js');
  const t = now();
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, co, role] of [[1, 1, 'admin'], [2, 1, 'agent'], [5, 2, 'admin'], [6, 1, 'agent']]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u187c_${id}`, role, co);
  const un = (nome, cod) => Number(db.prepare('INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, ?, ?, 1, ?, ?)').run(nome, cod, t, t).lastInsertRowid);
  unA = un('Matriz 187c', 'A87C'); unB = un('Filial 187c', 'B87C');
  db.prepare('INSERT OR IGNORE INTO user_units (user_id, unit_id) VALUES (6, ?)').run(unA);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (6, 1, 1, 0)').run();
  sup1 = Number(db.prepare("INSERT INTO suppliers (company_id, name, cnpj, status, created_at, updated_at) VALUES (1, 'Auto Peças Exemplo', ?, 'aprovado', ?, ?)").run(CNPJ, t, t).lastInsertRowid);
});

test('187.9 mapa de cotação: junta itens de várias requisições, compara e aplica só como cotação', () => {
  const p1 = rq('Pneus', [{ description: 'Pneu 175/65', qty: 4, unit: '300,00' }]);
  const p2 = rq('Óleo e filtro', [{ description: 'Óleo 5W30', qty: 10, unit: '40,00' }, { description: 'Filtro', qty: 2, unit: '30,00' }]);
  assert.equal(stat(() => K.createMap(1, solicitante, { title: 'Mapa', purchase_ids: [p1.id] })), 403, 'só o comprador monta o mapa');
  assert.equal(stat(() => K.createMap(1, lion, { title: 'Mapa', purchase_ids: [p1.id] })), 403);
  assert.equal(stat(() => K.createMap(2, outra, { title: 'Mapa', purchase_ids: [p1.id] })), 404, 'requisição de outra empresa');
  assert.equal(code(() => K.createMap(1, admin, { title: 'Mapa', purchase_ids: [] })), 'SEM_REQUISICOES');
  let m = K.createMap(1, admin, { title: 'Reposição de dezembro', purchase_ids: [p1.id, p2.id] });
  assert.equal(m.code, 'MC-00001'); assert.equal(m.items.length, 3);
  assert.deepEqual([...new Set(m.items.map((i) => i.requisition))], [p1.code, p2.code]);
  assert.equal(code(() => K.createMap(1, admin, { title: 'Outro', purchase_ids: [p1.id] })), 'JA_EM_MAPA');
  m = K.addMapSupplier(1, admin, m.id, { supplier_id: sup1 });
  assert.equal(code(() => K.addMapSupplier(1, admin, m.id, { supplier_id: sup1 })), 'JA_EXISTE');
  assert.equal(code(() => K.addMapSupplier(1, admin, m.id, { supplier_id: 99999 })), 'FORNECEDOR_INVALIDO');
  m = K.addMapSupplier(1, admin, m.id, { supplier_name: 'Distribuidora B' });
  const [sA, sB] = m.suppliers; const [iPneu, iOleo, iFiltro] = m.items;
  assert.equal(code(() => K.setMapPrices(1, admin, m.id, sA.id, { prices: { 99999: '1,00' } })), 'ITEM_INVALIDO');
  m = K.setMapPrices(1, admin, m.id, sA.id, { prices: { [iPneu.id]: '280,00', [iOleo.id]: '38,00', [iFiltro.id]: '35,00' }, delivery_days: 3 });
  m = K.setMapPrices(1, admin, m.id, sB.id, { prices: { [iPneu.id]: '290,00', [iOleo.id]: '36,00' } }); // sem o filtro
  assert.equal(m.suppliers[0].complete, true); assert.equal(m.suppliers[0].total_cents, 4 * 28000 + 10 * 3800 + 2 * 3500);
  assert.equal(m.suppliers[1].complete, false);
  assert.deepEqual(m.items.find((i) => i.id === iOleo.id).best_supplier_rows, [sB.id], 'menor preço do óleo é da Distribuidora B');
  assert.equal(m.best_total_cents, 4 * 28000 + 10 * 3600 + 2 * 3500);
  assert.match(K.mapCsv(1, admin, m.id).content, /Distribuidora B/);
  assert.equal(stat(() => K.mapDetail(2, outra, m.id)), 404);
  assert.equal(stat(() => K.mapDetail(1, solicitante, m.id)), 403);
  assert.equal(stat(() => K.applyMap(1, solicitante, m.id)), 403);
  assert.equal(stat(() => K.applyMap(1, lion, m.id)), 403);
  m = K.applyMap(1, admin, m.id);
  assert.equal(m.status, 'aplicado');
  assert.deepEqual(m.result.applied, [{ requisition: p1.code, supplier: 'Auto Peças Exemplo' }, { requisition: p1.code, supplier: 'Distribuidora B' }, { requisition: p2.code, supplier: 'Auto Peças Exemplo' }]);
  assert.equal(m.result.skipped.length, 1, 'Distribuidora B não cotou o filtro: fica fora da requisição 2');
  const d1 = C.purchaseDetail(1, admin, p1.id); const d2 = C.purchaseDetail(1, admin, p2.id);
  assert.equal(d1.quotes.length, 2); assert.equal(d2.quotes.length, 1);
  assert.equal(d1.status, 'aberta'); assert.equal(d1.quote_id, null, 'o mapa não escolhe a cotação');
  assert.equal(d1.po_number, null, 'nem emite pedido');
  assert.equal(count('SELECT COUNT(*) FROM fin_entries'), 0); assert.equal(count('SELECT COUNT(*) FROM p170_fin_drafts'), 0);
  assert.equal(code(() => K.applyMap(1, admin, m.id)), 'SITUACAO_INVALIDA', 'não aplica duas vezes');
  assert.equal(code(() => K.setMapPrices(1, admin, m.id, sA.id, { prices: {} })), 'SITUACAO_INVALIDA');
});

test('187.9 mapa: unidade do comprador restrito, requisição que mudou e cancelamento', () => {
  const pA = rq('Da matriz', [{ description: 'Lâmpada', qty: 2, unit: '15,00' }], unA);
  const pB = rq('Da filial', [{ description: 'Palheta', qty: 2, unit: '25,00' }], unB);
  assert.equal(stat(() => K.createMap(1, restrito, { title: 'Misto', purchase_ids: [pA.id, pB.id] })), 404, 'restrito não importa requisição de outra unidade');
  assert.equal(K.importable(1, restrito).some((p) => p.id === pB.id), false);
  const misto = K.createMap(1, admin, { title: 'Misto', purchase_ids: [pA.id, pB.id] });
  assert.equal(stat(() => K.mapDetail(1, restrito, misto.id)), 404, 'mapa com requisição de outra unidade não aparece');
  assert.equal(K.listMaps(1, restrito).some((x) => x.id === misto.id), false);
  let m = K.addMapSupplier(1, admin, misto.id, { supplier_id: sup1 });
  m = K.setMapPrices(1, admin, m.id, m.suppliers[0].id, { prices: Object.fromEntries(m.items.map((i) => [i.id, '10,00'])) });
  C.cancel(1, admin, pB.id, { reason: 'não precisa mais' });
  m = K.removeMapItem(1, admin, m.id, m.items.find((i) => i.purchase_id === pA.id).id);
  assert.equal(code(() => K.applyMap(1, admin, m.id)), 'NADA_APLICADO', 'requisição cancelada não recebe cotação');
  assert.equal(code(() => K.cancelMap(1, admin, m.id, {})), 'SEM_MOTIVO');
  assert.equal(K.cancelMap(1, admin, m.id, { reason: 'refazer' }).status, 'cancelado');
  assert.equal(K.createMap(1, restrito, { title: 'Só matriz', purchase_ids: [pA.id] }).items.length, 1, 'a requisição saiu do mapa cancelado e pode entrar em outro');
});

test('187.10 várias ordens de compra: pagamentos em RASCUNHO, resultado ordem a ordem, estorno com motivo', () => {
  const o1 = ordem('OC 1', '500,00'); const o2 = ordem('OC 2', '800,00'); const oB = ordem('OC filial', '100,00', unB);
  const aberta = rq('Ainda requisição', [{ description: 'Item', qty: 1, unit: '10,00' }]);
  assert.equal(stat(() => K.poBatch(1, solicitante, { ids: [o1.id], action: 'gerar' })), 403);
  assert.equal(stat(() => K.poBatch(1, lion, { ids: [o1.id], action: 'gerar' })), 403);
  assert.equal(code(() => K.poBatch(1, admin, { ids: [], action: 'gerar' })), 'SEM_SELECAO');
  assert.equal(code(() => K.poBatch(1, admin, { ids: [o1.id], action: 'pagar' })), 'ACAO_INVALIDA');
  const r = K.poBatch(1, admin, { ids: [o1.id, o2.id, aberta.id, 99999], action: 'gerar' });
  assert.deepEqual(r.done.map((x) => x.id), [o1.id, o2.id]);
  assert.equal(r.failed.length, 2, 'a requisição sem pedido e a inexistente falham sem derrubar as outras');
  const drafts = db.prepare("SELECT status, amount_cents, fin_entry_id FROM p170_fin_drafts WHERE origin = 'ordem_compra' ORDER BY origin_id").all();
  assert.deepEqual(drafts, [{ status: 'rascunho', amount_cents: 50000, fin_entry_id: null }, { status: 'rascunho', amount_cents: 80000, fin_entry_id: null }]);
  assert.equal(count('SELECT COUNT(*) FROM fin_entries'), 0, 'nada foi para o Financeiro: só rascunho');
  const again = K.poBatch(1, admin, { ids: [o1.id], action: 'gerar' });
  assert.equal(again.done.length, 0); assert.match(again.failed[0].error, /já gerados/i, 'sem pagamento em dobro');
  assert.equal(K.poBatch(1, restrito, { ids: [oB.id], action: 'gerar' }).failed.length, 1, 'ordem de outra unidade: não encontrada para o restrito');
  assert.equal(K.poBatch(2, outra, { ids: [o1.id], action: 'gerar' }).failed.length, 1, 'outra empresa');
  assert.equal(K.poBatchList(1, admin).find((x) => x.id === o1.id).payments, 'em rascunho');
  assert.equal(K.poBatchList(1, restrito).some((x) => x.id === oB.id), false);
  assert.equal(code(() => K.poBatch(1, admin, { ids: [o1.id], action: 'estornar' })), 'SEM_MOTIVO');
  const e = K.poBatch(1, admin, { ids: [o1.id, o2.id, oB.id], action: 'estornar', reason: 'fornecedor trocou a condição' });
  assert.deepEqual(e.done.map((x) => x.id), [o1.id, o2.id]); assert.match(e.failed[0].error, /Não há pagamentos/);
  assert.equal(count("SELECT COUNT(*) FROM p170_fin_drafts WHERE origin = 'ordem_compra' AND status = 'descartado'"), 2);
  // pagamento já aprovado (lançado no Financeiro) não é estornado em lote
  K.poBatch(1, admin, { ids: [o1.id], action: 'gerar' });
  B.approveDrafts(1, admin, B.liveDrafts(1, 'ordem_compra', o1.id).map((d) => d.id));
  const lancado = K.poBatch(1, admin, { ids: [o1.id], action: 'estornar', reason: 'tentativa' });
  assert.equal(lancado.done.length, 0); assert.match(lancado.failed[0].error, /Financeiro/);
  assert.equal(count("SELECT COUNT(*) FROM fin_entries WHERE status = 'aberto'"), 1, 'a conta aprovada continua lá');
});
