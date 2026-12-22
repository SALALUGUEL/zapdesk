// Patrimônio (073): lançamento contábil da baixa/venda (rascunho pelo createEntry, só por ação humana com
// patrimonio.gerenciar + contabil.lancar, contas da categoria vazias por padrão, ganho e perda, idempotente por bem,
// descartar libera de novo) e escopo por unidade (funcionário restrito só vê/edita os bens das suas unidades;
// nada muda para quem não é restrito nem para o Lion).
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-pat-baixa-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, pat, ct, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const gestor = U(3, 'agent', 1, '["patrimonio.gerenciar"]');
const contador = U(6, 'agent', 1, '["patrimonio.gerenciar","contabil.lancar"]');
const restrito = U(7, 'agent', 1, '["patrimonio.gerenciar","contabil.lancar"]');
const leitor = U(8, 'agent', 1, '["patrimonio.ver"]');
const lion = { type: 'lion' };
let ent, unitA, unitB, accBem, accAcum, accDesp, accGanho, accPerda, accCaixa, cat;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  pat = await import('../src/patrimonio.js');
  ct = await import('../src/contabilidade.js');
  for (const [id, role] of [[1, 'admin'], [3, 'agent'], [6, 'agent'], [7, 'agent'], [8, 'agent']]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, 1)").run(id, `U${id}`, `u${id}`, role);
    db.prepare('UPDATE users SET name = ?, role = ?, company_id = 1 WHERE id = ?').run(`U${id}`, role, id);
  }
  ent = db.prepare('SELECT id FROM legal_entities WHERE company_id = 1 AND is_default = 1').pluck().get()
    || Number(db.prepare("INSERT INTO legal_entities (company_id, razao, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'SAL Matriz Ltda', '11222333000181', 1, 1, 0, 0)").run().lastInsertRowid);
  const unit = (name) => Number(db.prepare('INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, ?, 1, 0, 0)').run(name).lastInsertRowid);
  unitA = unit('Cuiabá'); unitB = unit('Rondonópolis');
  db.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (7, ?)').run(unitA);
  db.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (7, 1, 1, 0)').run();
  const acc = (code, name, type) => Number(db.prepare('INSERT INTO acc_accounts (company_id, code, name, type, nature, analytic, active, created_at, updated_at) VALUES (1, ?, ?, ?, ?, 1, 1, 0, 0)')
    .run(code, name, type, ['despesa', 'ativo'].includes(type) ? 'devedora' : 'credora').lastInsertRowid);
  accBem = acc('1.2.3.91', 'Máquinas e equipamentos (teste)', 'ativo');
  accAcum = acc('1.2.3.99', '(-) Depreciação acumulada (teste)', 'ativo');
  accDesp = acc('4.9.91', 'Despesa de depreciação (teste)', 'despesa');
  accGanho = acc('3.9.91', 'Ganho na alienação de imobilizado (teste)', 'receita');
  accPerda = acc('4.9.92', 'Perda na alienação de imobilizado (teste)', 'despesa');
  accCaixa = acc('1.1.1.91', 'Caixa (teste)', 'ativo');
  cat = pat.createCategory(1, admin, { name: 'Equipamentos (teste)', useful_life_months: 10, expense_account_id: accDesp, accum_account_id: accAcum }).id;
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 3: gestor.user, 6: contador.user, 7: restrito.user, 8: leitor.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/patrimonio', pat.patrimonioRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

const call = async (method, url, user, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-user': String(user) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
};
// bem de R$ 1.000,00, 10 meses, depreciação de R$ 100,00/mês a partir de 2025-02
const novo = (extra = {}) => pat.createAsset(1, admin, { description: 'Compressor de ar', category_id: cat, acquired_at: '2025-01-10', acquisition_value: '1.000,00', unit_id: unitA, entity_id: ent, ...extra });

test('073: migração cria pat_disposal_postings e as contas da baixa na categoria (vazias por padrão)', () => {
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '073_assistencia_baixa_patrimonio'").get());
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pat_disposal_postings'").get());
  const cols = db.prepare('PRAGMA table_info(pat_categories)').all().map((c) => c.name);
  for (const c of ['asset_account_id', 'gain_account_id', 'loss_account_id']) assert.ok(cols.includes(c), c);
  const c = pat.listCategories(1, admin).find((x) => x.id === cat);
  assert.equal(c.asset_account_id, null); assert.equal(c.gain_account_id, null); assert.equal(c.loss_account_id, null);
});

test('Baixa: venda com ganho gera RASCUNHO balanceado (custo, depreciação acumulada, recebido e ganho)', async () => {
  const a = novo();
  // vendido em 2025-06-15: depreciou fev a mai (4 × R$ 100) → valor contábil R$ 600; venda R$ 750 → ganho R$ 150
  const d = pat.disposeAsset(1, admin, a.id, { reason: 'venda', date: '2025-06-15', sale_value: '750,00', buyer: 'Fulano' });
  assert.equal(d.book_value_cents, 60000); assert.equal(d.gain_cents, 15000);
  assert.equal(d.disposal_entry, null);
  // sem permissão contábil / só leitura / Lion: não gera
  assert.throws(() => pat.disposalEntry(1, gestor, a.id, {}), (e) => e.status === 403 && /Contabilidade: lan/.test(e.message));
  assert.throws(() => pat.disposalEntry(1, leitor, a.id, {}), (e) => e.status === 403);
  assert.throws(() => pat.disposalEntry(1, lion, a.id, {}), (e) => e.status === 403 && /Lion|pessoas/i.test(e.message));
  // prévia: faltam contas (vazias por padrão) e a conta do valor recebido
  const p = pat.disposalEntry(1, contador, a.id, { dry: '1' });
  assert.equal(p.cost_cents, 100000); assert.equal(p.accumulated_cents, 40000); assert.equal(p.gain_cents, 15000);
  assert.ok(p.pending.some((x) => /conta do bem/.test(x)));
  assert.ok(p.pending.some((x) => /ganho/.test(x)));
  assert.ok(p.pending.some((x) => /valor recebido/.test(x)));
  assert.match(p.p18, /conferir com o contador/);
  assert.throws(() => pat.disposalEntry(1, contador, a.id, {}), (e) => e.code === 'PENDENTE');
  // a pessoa escolhe as contas na categoria e a conta do valor recebido
  pat.updateCategory(1, admin, cat, { asset_account_id: accBem, gain_account_id: accGanho, loss_account_id: accPerda });
  const r = pat.disposalEntry(1, contador, a.id, { received_account_id: accCaixa });
  assert.ok(r.created_entry.id);
  const e = ct.entryDetail ? ct.entryDetail(1, contador, r.created_entry.id) : null;
  const lines = db.prepare('SELECT account_id, debit_cents, credit_cents FROM acc_lines WHERE entry_id = ? AND removed_at IS NULL').all(r.created_entry.id);
  const by = (acc) => lines.find((l) => l.account_id === acc);
  assert.deepEqual([by(accAcum).debit_cents, by(accCaixa).debit_cents, by(accBem).credit_cents, by(accGanho).credit_cents], [40000, 75000, 100000, 15000]);
  assert.equal(lines.reduce((s, l) => s + l.debit_cents, 0), lines.reduce((s, l) => s + l.credit_cents, 0));
  const entry = db.prepare('SELECT * FROM acc_entries WHERE id = ?').get(r.created_entry.id);
  assert.equal(entry.status, 'rascunho');
  assert.equal(entry.date, '2025-06-15');
  assert.equal(entry.entity_id, ent);
  if (e) assert.equal(e.status, 'rascunho');
  // idempotente por bem
  assert.throws(() => pat.disposalEntry(1, contador, a.id, { received_account_id: accCaixa }), (x) => x.code === 'JA_GERADO' && x.status === 409);
  const det = pat.assetDetail(1, contador, a.id);
  assert.equal(det.disposal_entry.entry_id, r.created_entry.id);
  assert.equal(det.disposal_entry.entry_status, 'rascunho');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'patrimonio.baixa_lancamento' AND entity_id = ?").get(String(a.id)));
  // rascunho descartado na Contabilidade libera gerar de novo
  db.prepare("UPDATE acc_entries SET status = 'descartado' WHERE id = ?").run(r.created_entry.id);
  assert.equal(pat.assetDetail(1, contador, a.id).disposal_entry, null);
  const r2 = pat.disposalEntry(1, contador, a.id, { received_account_id: accCaixa });
  assert.notEqual(r2.created_entry.id, r.created_entry.id);
});

test('Baixa: perda (furto) sem valor recebido debita a perda; bem ativo não gera; rota HTTP com prévia', async () => {
  const a = novo({ description: 'Furadeira' });
  assert.throws(() => pat.disposalEntry(1, contador, a.id, {}), (e) => e.code === 'NAO_BAIXADO');
  pat.disposeAsset(1, admin, a.id, { reason: 'furto', date: '2025-04-20', note: 'B.O. 123/2025' }); // 2 meses depreciados → contábil R$ 800, perda R$ 800
  const prev = await call('POST', `/api/patrimonio/bens/${a.id}/baixa/lancamento`, 6, { dry: '1' });
  assert.equal(prev.status, 200);
  assert.equal(prev.data.gain_cents, -80000);
  assert.deepEqual(prev.data.pending, []);
  const created = await call('POST', `/api/patrimonio/bens/${a.id}/baixa/lancamento`, 6, {});
  assert.equal(created.status, 200);
  const lines = db.prepare('SELECT account_id, debit_cents, credit_cents FROM acc_lines WHERE entry_id = ? AND removed_at IS NULL').all(created.data.created_entry.id);
  assert.deepEqual(lines.map((l) => [l.account_id, l.debit_cents, l.credit_cents]).sort((x, y) => x[0] - y[0]),
    [[accBem, 0, 100000], [accAcum, 20000, 0], [accPerda, 80000, 0]].sort((x, y) => x[0] - y[0]));
  const again = await call('POST', `/api/patrimonio/bens/${a.id}/baixa/lancamento`, 6, {});
  assert.equal(again.status, 409);
  const semPerm = await call('POST', `/api/patrimonio/bens/${a.id}/baixa/lancamento`, 3, { dry: '1' });
  assert.equal(semPerm.status, 403);
});

test('Escopo por unidade: restrito só vê e altera bens das suas unidades; não restrito e Lion veem tudo', async () => {
  const meu = novo({ description: 'Mesa da recepção Cuiabá', unit_id: unitA });
  const outro = novo({ description: 'Mesa da recepção Rondonópolis', unit_id: unitB });
  const semUnidade = novo({ description: 'Cadeira sem unidade', unit_id: '' });
  const ids = (list) => list.map((x) => x.id);
  // restrito
  const lr = ids(pat.listAssets(1, restrito, { status: 'todos' }));
  assert.ok(lr.includes(meu.id)); assert.ok(!lr.includes(outro.id)); assert.ok(!lr.includes(semUnidade.id));
  assert.throws(() => pat.assetDetail(1, restrito, outro.id), (e) => e.status === 404);
  assert.throws(() => pat.updateAsset(1, restrito, outro.id, { notes: 'x' }), (e) => e.status === 404);
  assert.throws(() => pat.transferAsset(1, restrito, outro.id, { location: 'Sala 2' }), (e) => e.status === 404);
  assert.throws(() => pat.disposeAsset(1, restrito, outro.id, { reason: 'sucata', date: '2025-06-01' }), (e) => e.status === 404);
  assert.throws(() => pat.disposalEntry(1, restrito, outro.id, { dry: '1' }), (e) => e.status === 404);
  assert.equal(pat.assetDetail(1, restrito, meu.id).id, meu.id);
  // transferir só para uma das suas unidades
  assert.throws(() => pat.transferAsset(1, restrito, meu.id, { unit_id: unitB }), (e) => e.status === 403 && e.code === 'FORA_DA_UNIDADE');
  assert.throws(() => pat.transferAsset(1, restrito, meu.id, { unit_id: '' }), (e) => e.code === 'UNIDADE_OBRIGATORIA');
  pat.transferAsset(1, restrito, meu.id, { location: 'Sala 3' });
  // cadastro: com uma unidade só, ela é usada; outra unidade é recusada
  const criado = pat.createAsset(1, restrito, { description: 'Impressora', category_id: cat, acquired_at: '2025-01-10', acquisition_value: '500,00', entity_id: ent });
  assert.equal(criado.unit_id, unitA);
  assert.throws(() => pat.createAsset(1, restrito, { description: 'Impressora 2', category_id: cat, acquired_at: '2025-01-10', acquisition_value: '500,00', unit_id: unitB }), (e) => e.status === 403);
  // movimentações, baixas (CSV), inventários, etiquetas e resumo também respeitam o escopo
  const unitOf = (id) => db.prepare('SELECT unit_id FROM pat_assets WHERE id = ?').pluck().get(id);
  const movs = pat.listMovements(1, restrito);
  assert.ok(movs.length && movs.every((m) => unitOf(m.asset_id) === unitA));
  assert.ok(!movs.some((m) => m.asset_id === outro.id));
  assert.ok(!pat.reportCsv(1, restrito, 'bens', { status: 'todos' }).body.includes('Rondonópolis'));
  assert.throws(() => pat.createInventory(1, restrito, {}), (e) => e.code === 'UNIDADE_OBRIGATORIA');
  assert.throws(() => pat.createInventory(1, restrito, { unit_id: unitB }), (e) => e.status === 403);
  const geral = pat.createInventory(1, admin, {});
  const invB = pat.createInventory(1, admin, { unit_id: unitB });
  const invA = pat.createInventory(1, restrito, { unit_id: unitA });
  const li = ids(pat.listInventories(1, restrito));
  assert.ok(li.includes(invA.id)); assert.ok(!li.includes(invB.id)); assert.ok(!li.includes(geral.id));
  assert.throws(() => pat.inventoryDetail(1, restrito, invB.id), (e) => e.status === 404);
  await assert.rejects(() => pat.labels(1, restrito, { unit_id: String(unitB) }), (e) => e.status === 403);
  const lab = await pat.labels(1, restrito, {});
  assert.ok(lab.body.includes('Mesa da recep') && !lab.body.includes('Rondonópolis'));
  const sr = pat.summary(1, restrito); const sa = pat.summary(1, admin);
  assert.ok(sr.bens_ativos < sa.bens_ativos);
  assert.deepEqual(pat.meta(1, restrito).units.map((u) => u.id), [unitA]);
  assert.equal(pat.meta(1, restrito).restricted, true);
  // não restrito, administrador e Lion: nada muda
  for (const who of [admin, contador]) {
    const l = ids(pat.listAssets(1, who, { status: 'todos' }));
    assert.ok(l.includes(outro.id) && l.includes(semUnidade.id) && l.includes(meu.id));
  }
  const ll = ids(pat.listAssets(1, lion, { status: 'todos' }));
  assert.ok(ll.includes(outro.id) && ll.includes(semUnidade.id));
  assert.equal(pat.meta(1, admin).restricted, false);
  // HTTP: 404 para o bem de outra unidade
  assert.equal((await call('GET', `/api/patrimonio/bens/${outro.id}`, 7)).status, 404);
  assert.equal((await call('GET', `/api/patrimonio/bens/${outro.id}`, 6)).status, 200);
  const lst = await call('GET', '/api/patrimonio/bens?status=todos', 7);
  assert.ok(lst.data.list.every((a) => a.unit_id === unitA));
});
