// 124 — Frota: desfazer a reclassificação de um lançamento como compra do carro. Só pessoa com financeiro.editar,
// motivo obrigatório, restaura a origem anterior guardada na auditoria e audita frota.conta_compra_reclassificacao_desfeita.
// Lion, sem permissão e outra empresa recusados; a conta lançada pela própria Frota não se "desfaz".
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-124-frota-'));
let db, store, D, fin, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const gestor = U(2, 'agent', 1, '["frota.ver","frota.editar","financeiro.ver","financeiro.editar"]');
const frotista = U(3, 'agent', 1, '["frota.ver","frota.editar","financeiro.ver"]');
const outra = U(5, 'admin', 2);
const lion = { type: 'lion' };
const diasAtras = (n) => new Date(Date.now() - 4 * 3600 * 1000 - n * 86400000).toISOString().slice(0, 10);
const row = (id) => db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(id);
let v, old;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  const { runMigrations } = await import('../src/core/migrate.js');
  runMigrations();
  store = await import('../src/frota/store.js');
  D = await import('../src/frota/desmobilizacao.js');
  fin = await import('../src/financeiro.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [gestor, frotista, outra]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(a.user.id, a.user.name, `u${a.user.id}`, a.user.role, a.user.company_id, a.user.permissions);
  v = store.createVehicle(1, gestor, { plate: 'QBD1E24', brand: 'VW', model: 'Polo', year: 2025, km: 10, purchase: '90.000,00', purchase_date: diasAtras(20) });
  old = fin.createEntry(1, gestor, { audience: 'fornecedor', doc: '11.222.333/0001-81', description: 'NF compra Polo', amount: '90000', due_date: diasAtras(10), plate: 'QBD1E24' });
  db.prepare("UPDATE fin_entries SET source = 'planilha', source_ref = 'linha:7' WHERE id = ?").run(old.id);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 2: gestor.user, 3: frotista.user, 5: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/frota', D.vendaRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const post = (user, url, body) => fetch(base + url, { method: 'POST', headers: { 'x-user': String(user), 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });

test('desfazer restaura a origem anterior guardada, volta a contar como operação e audita', async () => {
  const op0 = D.tco(1, gestor, v.id).operating_cents;
  D.reclassifyPurchase(1, gestor, v.id, old.id, { reason: 'É a nota da compra do carro' });
  assert.equal(D.tco(1, gestor, v.id).operating_cents, op0 - 9000000);
  const c = D.purchasePayable(1, gestor, v.id);
  assert.equal(c.entries.find((e) => e.id === old.id).reclassificado, true, 'a tela sabe que pode desfazer');
  const url = `/api/frota/veiculos/${v.id}/conta-compra/desfazer-reclassificacao/${old.id}`;
  assert.equal((await post(3, url, { reason: 'Foi engano meu' })).status, 403, 'sem financeiro.editar');
  assert.throws(() => D.undoReclassifyPurchase(1, lion, v.id, old.id, { reason: 'Lion tentando' }), { code: 'SEM_PERMISSAO' });
  assert.equal((await post(5, url, { reason: 'Outra empresa' })).status, 404, 'outra empresa não enxerga');
  const semMotivo = await post(2, url, { reason: 'x' });
  assert.equal(semMotivo.status, 400);
  assert.equal((await semMotivo.json()).code, 'MOTIVO');
  const r = await post(2, url, { reason: 'Não era a compra, era um acessório' });
  assert.equal(r.status, 200);
  const e = row(old.id);
  assert.deepEqual([e.source, e.source_ref, e.amount_cents, e.status], ['planilha', 'linha:7', 9000000, 'aberto']);
  assert.match(e.notes, /desfeita/);
  assert.equal(D.tco(1, gestor, v.id).operating_cents, op0, 'volta a ser custo de operação');
  const a = db.prepare("SELECT actor_id, detail FROM audit_log WHERE action = 'frota.conta_compra_reclassificacao_desfeita' AND entity_id = ?").get(String(old.id));
  assert.equal(a.actor_id, '2');
  assert.deepEqual([JSON.parse(a.detail).origem_restaurada, JSON.parse(a.detail).ref_restaurada], ['planilha', 'linha:7']);
  assert.ok(D.purchasePayable(1, gestor, v.id).candidatos.some((x) => x.id === old.id), 'volta à lista de candidatos');
  // de novo: já não está reclassificado
  assert.throws(() => D.undoReclassifyPurchase(1, gestor, v.id, old.id, { reason: 'Segunda vez' }), { code: 'NAO_RECLASSIFICADO' });
  // e pode ser reclassificado outra vez, e desfeito outra vez (usa a reclassificação mais recente)
  D.reclassifyPurchase(1, gestor, v.id, old.id, { reason: 'Afinal era a compra' });
  D.undoReclassifyPurchase(1, gestor, v.id, old.id, { reason: 'Afinal não era' });
  assert.equal(row(old.id).source, 'planilha');
});

test('a conta a pagar lançada pela própria Frota não se desfaz por aqui', () => {
  const r = D.createPurchasePayable(1, gestor, v.id, { doc: '11.222.333/0001-81', confirm_cents: 9000000 });
  assert.equal(D.purchasePayable(1, gestor, v.id).entries.find((e) => e.id === r.fin_entry_id).reclassificado, false);
  assert.throws(() => D.undoReclassifyPurchase(1, gestor, v.id, r.fin_entry_id, { reason: 'Tentando desfazer' }), { code: 'NAO_RECLASSIFICADO' });
});

test('sem a origem anterior na auditoria, recusa (não inventa origem)', () => {
  const e = fin.createEntry(1, gestor, { audience: 'fornecedor', doc: '11.222.333/0001-81', description: 'Lançamento marcado à mão', amount: '10', due_date: diasAtras(3), plate: 'QBD1E24' });
  db.prepare("UPDATE fin_entries SET source = 'frota_compra', source_ref = ? WHERE id = ?").run(`reclass:${e.id}`, e.id);
  assert.throws(() => D.undoReclassifyPurchase(1, gestor, v.id, e.id, { reason: 'Sem histórico' }), { code: 'SEM_ORIGEM' });
  assert.equal(row(e.id).source, 'frota_compra');
});
