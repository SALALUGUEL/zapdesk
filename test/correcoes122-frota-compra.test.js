// 122 — Conta a pagar da COMPRA do carro com origem própria (fin_entries.source = 'frota_compra'): fora dos custos de
// operação da Rentabilidade e do TCO (a depreciação já é esse custo); lançamento antigo com a placa fica como está e
// pode ser reclassificado por uma pessoa (financeiro.editar), com motivo e auditoria. Lion e outra empresa recusados.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afastarDaViradaDoDia } from './apoio-relogio.js';

// 189: este arquivo calcula o mês/dia de "hoje" no começo e confere contra o que os módulos calculam depois; se o dia (e o
// mês) virasse no meio, os dois lados ficavam em meses diferentes. Na última meia hora do dia o relógio é atrasado 30 min.
afastarDaViradaDoDia();

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-122-frota-'));
let db, store, D, fin, rent;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const gestor = U(2, 'agent', 1, '["frota.ver","frota.editar","financeiro.ver","financeiro.editar"]');
const frotista = U(3, 'agent', 1, '["frota.ver","frota.editar","financeiro.ver"]');
const outra = U(5, 'admin', 2);
const lion = { type: 'lion' };
const hoje = new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const diasAtras = (n) => new Date(Date.now() - 4 * 3600 * 1000 - n * 86400000).toISOString().slice(0, 10);
let v;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  const { runMigrations } = await import('../src/core/migrate.js');
  runMigrations();
  store = await import('../src/frota/store.js');
  D = await import('../src/frota/desmobilizacao.js');
  fin = await import('../src/financeiro.js');
  rent = await import('../src/frota/rentabilidade.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [gestor, frotista, outra]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(a.user.id, a.user.name, `u${a.user.id}`, a.user.role, a.user.company_id, a.user.permissions);
  v = store.createVehicle(1, gestor, { plate: 'QBC1D23', brand: 'Fiat', model: 'Argo', year: 2025, km: 1000, purchase: '80.000,00', purchase_date: diasAtras(30) });
});
const ops = () => D.tco(1, gestor, v.id).operating_cents;

test('a conta a pagar da compra lançada pela Frota não entra na operação do TCO nem na rentabilidade', () => {
  const op0 = ops();
  assert.throws(() => D.createPurchasePayable(1, frotista, v.id, { doc: '11.222.333/0001-81', confirm_cents: 8000000 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => D.createPurchasePayable(1, lion, v.id, { doc: '11.222.333/0001-81', confirm_cents: 8000000 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => D.createPurchasePayable(1, gestor, v.id, { doc: '11.222.333/0001-81', confirm_cents: 1 }), { code: 'CONFIRMAR_VALOR' });
  const r = D.createPurchasePayable(1, gestor, v.id, { doc: '11.222.333/0001-81', name: 'Concessionária X', due_date: hoje, confirm_cents: 8000000 });
  const e = db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(r.fin_entry_id);
  assert.deepEqual([e.source, e.audience, e.status, e.amount_cents, e.plate], ['frota_compra', 'fornecedor', 'aberto', 8000000, 'QBC1D23']);
  assert.equal(ops(), op0, 'a compra não é custo de operação');
  const linha = rent.profitability(1, { from: diasAtras(60), to: hoje }).list.find((x) => x.id === v.id);
  assert.equal(linha.supplier_cents || 0, 0);
  assert.throws(() => D.createPurchasePayable(1, gestor, v.id, { doc: '11.222.333/0001-81', confirm_cents: 8000000 }), { code: 'JA_LANCADA' });
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'frota.conta_compra_lancada' AND entity_id = ?").get(String(v.id)));
  assert.equal(D.purchasePayable(1, gestor, v.id).entries.length, 1);
});

test('lançamento antigo com a placa: conta como operação até uma pessoa reclassificar (com motivo e auditoria)', () => {
  const v2 = store.createVehicle(1, gestor, { plate: 'QBC2E34', brand: 'VW', model: 'Polo', year: 2025, km: 10, purchase: '90.000,00', purchase_date: diasAtras(20) });
  const old = fin.createEntry(1, gestor, { audience: 'fornecedor', doc: '11.222.333/0001-81', description: 'NF compra Polo', amount: '90000', due_date: diasAtras(10), plate: 'QBC2E34' });
  const op0 = D.tco(1, gestor, v2.id).operating_cents;
  assert.ok(op0 >= 9000000, 'antes: contado como custo de operação (como sempre foi)');
  const c = D.purchasePayable(1, gestor, v2.id);
  assert.ok(c.candidatos.some((x) => x.id === old.id));
  assert.deepEqual(D.purchasePayable(1, frotista, v2.id).candidatos, [], 'sem financeiro.editar, não vê a lista');
  assert.throws(() => D.reclassifyPurchase(1, frotista, v2.id, old.id, { reason: 'É a compra' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => D.reclassifyPurchase(1, lion, v2.id, old.id, { reason: 'É a compra' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => D.reclassifyPurchase(1, gestor, v2.id, old.id, { reason: 'x' }), { code: 'MOTIVO' });
  assert.throws(() => D.reclassifyPurchase(1, gestor, v.id, old.id, { reason: 'Placa errada' }), { code: 'NAO_ENCONTRADO' }, 'só lançamento com a placa do carro');
  assert.throws(() => D.reclassifyPurchase(2, outra, v2.id, old.id, { reason: 'Outra empresa' }), { code: 'NAO_ENCONTRADO' });
  D.reclassifyPurchase(1, gestor, v2.id, old.id, { reason: 'É a nota da compra do carro' });
  const e = db.prepare('SELECT source, source_ref, notes, amount_cents, status FROM fin_entries WHERE id = ?').get(old.id);
  assert.equal(e.source, 'frota_compra');
  assert.equal(e.amount_cents, 9000000, 'valor e situação não mudam');
  assert.match(e.notes, /Reclassificado como compra do carro QBC2E34/);
  assert.equal(D.tco(1, gestor, v2.id).operating_cents, op0 - 9000000);
  const a = db.prepare("SELECT detail FROM audit_log WHERE action = 'frota.conta_compra_reclassificada' AND entity_id = ?").get(String(old.id));
  assert.equal(JSON.parse(a.detail).origem_antes, 'manual');
  assert.throws(() => D.reclassifyPurchase(1, gestor, v2.id, old.id, { reason: 'De novo, por engano' }), { code: 'ORIGEM' });
});

test('contabilidade: a compra do carro vai para o imobilizado pelo de-para sugerido, nunca para a despesa padrão', async () => {
  const C = await import('../src/contabilidade.js');
  assert.equal(C.FIN_SOURCES.frota_compra, 'Compra de carro (Frota)');
  (await import('../src/empresas.js')).defaultEntity(1);
  const contador = U(9, 'admin');
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (9, 'U9', 'u9', 'x', 'admin', 1)").run();
  C.seedSuggested(1, contador);
  const g = C.generate(1, contador, { from: `${hoje.slice(0, 7)}-01`, to: hoje, dry: true });
  const compras = g.proposals.filter((p) => p.source_type === 'fin_lancamento' && /Compra do carro|NF compra Polo/.test(p.history));
  assert.ok(compras.length >= 1, JSON.stringify(g.pending.slice(0, 3)));
  for (const p of compras) assert.equal(p.lines[0].account_code, '1.2.2.01', 'débito no imobilizado (veículos)');
});
