// Frente 183 — P-54 (decisão do dono de 22/12/2026): a reserva paga online entra na Rentabilidade como receita do carro
// UTILIZADO na reserva (o da saída ligada ao pedido). Antes da retirada o valor é "adiantamento de cliente" (total à
// parte, fora da receita de qualquer carro). Não conta em dobro com o valor da locação lançado na saída nem com a fatura
// da mesma reserva; o estorno do pagamento desfaz. Só leitura: nenhum lançamento financeiro ou contábil é criado.
// Dados fictícios.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-183-p54-'));

let db, rent, fro, ten, carA, carB, carOutra, unA, unB, modelo;
const now = () => Math.floor(Date.now() / 1000);
const hoje = () => new Date((now() - 4 * 3600) * 1000).toISOString().slice(0, 10);
const prof = (opts = {}) => rent.profitability(1, { preset: '30', ...opts });
const linha = (p, id) => p.list.find((x) => x.id === id);
let seq = 183000;

/** Pedido de reserva + pagamento online confirmado pelo gateway (lançamento 'reserva_online' recebido). */
function reservaPaga(code, cents, { unit = null, cid = 1 } = {}) {
  const t = now();
  const rid = Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, origin, customer_name, customer_doc, model_id, category_id, input_json, quote_json, quote_hash, total_cents,
    created_by_type, created_at, updated_at, start_at, end_at, unit_id) VALUES (?, ?, 'confirmada', 'site', 'Cliente Ficticio', '52998224725', ?, ?, '{}', '{}', 'h', ?, 'customer', ?, ?, ?, ?, ?)`)
    .run(cid, code, modelo?.id ?? null, modelo?.category_id ?? null, cents, t, t, t - 86400, t + 2 * 86400, unit).lastInsertRowid);
  const pid = ++seq;
  db.prepare("INSERT INTO payments (id, company_id, request_id, version, provider, provider_ref, amount_cents, status, created_at, paid_at) VALUES (?, ?, ?, 1, 'demo', ?, ?, 'pago', ?, ?)").run(pid, cid, rid, `ref-${pid}`, cents, t, t);
  const r = db.prepare('SELECT * FROM reservation_requests WHERE id = ?').get(rid);
  const info = { providerName: 'demo', payment: { id: pid, company_id: cid, amount_cents: cents }, request: r, result: 'confirmado', ev: { amountCents: cents, pagoEm: hoje() } };
  fro.aoEventoDoGateway(info);
  return { rid, pid, info };
}
const saida = (vehicleId, rid, amount = null, cid = 1) => Number(db.prepare(`INSERT INTO fleet_uses (company_id, vehicle_id, kind, customer_name, start_date, created_at, updated_at, amount_cents, reservation_id)
  VALUES (?, ?, 'locacao', 'Cliente Ficticio', ?, ?, ?, ?, ?)`).run(cid, vehicleId, hoje(), now(), now(), amount, rid).lastInsertRowid);
const contagem = () => Object.fromEntries(['fin_entries', 'acc_entries', 'fin_movements', 'invoices', 'receipts'].filter((t) => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t))
  .map((t) => [t, db.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get()]));

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  rent = await import('../src/frota/rentabilidade.js');
  fro = await import('../src/fin-reserva-online.js');
  ten = await import('../src/core/tenancy.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Licenciada Ficticia', 'lic183p', 0)").run();
  const t = now();
  const un = (nome) => Number(db.prepare("INSERT INTO units (company_id, name, code, cidade, uf, active, created_at, updated_at) VALUES (1, ?, ?, 'Cidade', 'MT', 1, ?, ?)").run(nome, nome.slice(0, 6), t, t).lastInsertRowid);
  unA = un('Norte 183'); unB = un('Sul 183');
  const car = (plate, unit, cid = 1) => Number(db.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, status, unit_id, created_at, updated_at) VALUES (?, ?, 'Marca', 'Ficticio', 'disponivel', ?, ?, ?)").run(cid, plate, unit, t - 40 * 86400, t).lastInsertRowid);
  carA = car('PAA1A11', unA); carB = car('PBB2B22', unB); carOutra = car('POO9O99', null, 2);
  modelo = db.prepare('SELECT id, category_id FROM vehicle_models WHERE company_id = 1 LIMIT 1').get() || null;
});

test('reserva paga online SEM carro retirado: adiantamento de cliente em total separado, fora da receita de qualquer carro', () => {
  const antes = prof();
  assert.equal(antes.totals.adiantamento_clientes_cents, 0); assert.equal(antes.totals.revenue_cents, 0);
  reservaPaga('RS-183-A', 45000, { unit: unA });
  const p = prof();
  assert.equal(p.totals.adiantamento_clientes_cents, 45000); assert.equal(p.totals.adiantamento_clientes_n, 1);
  assert.equal(p.totals.revenue_cents, 0, 'não é receita de nenhum carro');
  assert.equal(p.totals.revenue_reserva_online_cents, 0);
  assert.ok(p.list.every((x) => x.revenue_cents === 0 && x.revenue_reserva_online_cents === 0));
  assert.equal(p.adiantamentos.length, 1); assert.equal(p.adiantamentos[0].reserva, 'RS-183-A'); assert.equal(p.adiantamentos[0].amount_cents, 45000); assert.equal(p.adiantamentos[0].unit_id, unA);
});

test('com a saída do carro: o valor vira receita do carro UTILIZADO e sai do adiantamento (mesmo com a placa já copiada no lançamento, conta uma vez)', () => {
  const { rid, pid } = reservaPaga('RS-183-B', 30000, { unit: unB });
  assert.equal(prof().totals.adiantamento_clientes_cents, 75000);
  ten.setCompanySetting(1, 'fin_reserva_online_placa', '1'); // decisão anterior (172): o gatilho copia a placa da saída para o lançamento
  saida(carB, rid);
  const p = prof();
  assert.equal(linha(p, carB).revenue_reserva_online_cents, 30000);
  assert.equal(linha(p, carB).revenue_cents, 30000, 'uma vez só (a placa no lançamento não soma de novo)');
  assert.equal(linha(p, carB).revenue_fin_cents, 0);
  assert.equal(linha(p, carA).revenue_cents, 0, 'o outro carro não recebe nada');
  assert.equal(p.totals.adiantamento_clientes_cents, 45000, 'só a reserva ainda sem carro continua adiantamento');
  assert.equal(p.totals.revenue_reserva_online_cents, 30000); assert.equal(p.totals.revenue_cents, 30000);
  const placa = db.prepare("SELECT plate FROM fin_entries WHERE source = 'reserva_online' AND source_ref = ?").pluck().get(`pagamento:${pid}`);
  assert.equal(placa, 'PBB2B22');
});

test('sem contar em dobro: valor da locação lançado na saída e fatura da mesma reserva já são a receita; o pagamento online só soma o que passar disso', () => {
  // 1) saída com o valor da locação lançado (igual ao pago online): a receita é a da saída, o pagamento não soma de novo
  const a = reservaPaga('RS-183-C', 20000, { unit: unA });
  saida(carA, a.rid, 20000);
  let p = prof();
  assert.equal(linha(p, carA).revenue_reserva_online_cents, 0);
  assert.equal(linha(p, carA).revenue_uses_cents, 20000);
  assert.equal(linha(p, carA).revenue_cents, 20000);
  assert.equal(p.totals.reserva_online_ja_contada_cents, 20000);
  // 2) pago online maior que o valor lançado na saída: só a diferença entra pelo pagamento
  db.prepare('UPDATE fleet_uses SET amount_cents = 15000 WHERE reservation_id = ?').run(a.rid);
  p = prof();
  assert.equal(linha(p, carA).revenue_uses_cents, 15000); assert.equal(linha(p, carA).revenue_reserva_online_cents, 5000); assert.equal(linha(p, carA).revenue_cents, 20000);
  db.prepare('UPDATE fleet_uses SET amount_cents = NULL WHERE reservation_id = ?').run(a.rid);
  assert.equal(linha(prof(), carA).revenue_cents, 20000, 'sem valor na saída: a receita é o pagamento online');
  // 3) fatura da mesma reserva com cobrança (placa) no Financeiro: a cobrança da fatura já é a receita do carro
  const t = now();
  const ent = db.prepare('SELECT id FROM legal_entities WHERE company_id = 1 LIMIT 1').pluck().get()
    || Number(db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'Locadora Ficticia Ltda', 'Ficticia', '11222333000181', 1, 1, ?, ?)").run(t, t).lastInsertRowid);
  const fe = Number(db.prepare(`INSERT INTO fin_entries (company_id, audience, doc, name, description, amount_cents, due_date, status, visible, source, source_ref, plate, created_at, updated_at)
    VALUES (1, 'cliente', '52998224725', 'Cliente Ficticio', 'Fatura fictícia da reserva', 20000, ?, 'aberto', 0, 'fatura', 'fatura:183', 'PAA1A11', ?, ?)`).run(hoje(), t, t).lastInsertRowid);
  db.prepare(`INSERT INTO invoices (company_id, entity_id, number, customer_name, customer_doc, reservation_id, plate, issue_date, due_date, status, subtotal_cents, total_cents, fin_entry_id, data_json, html, sha256, created_at, updated_at)
    VALUES (1, ?, 183001, 'Cliente Ficticio', '52998224725', ?, 'PAA1A11', ?, ?, 'emitida', 20000, 20000, ?, '{}', '<p></p>', 'x', ?, ?)`).run(ent, a.rid, hoje(), hoje(), fe, t, t);
  p = prof();
  assert.equal(linha(p, carA).revenue_fin_cents, 20000, 'a cobrança da fatura conta (como sempre)');
  assert.equal(linha(p, carA).revenue_reserva_online_cents, 0, 'o pagamento online da mesma reserva não soma de novo');
  assert.equal(linha(p, carA).revenue_cents, 20000);
  // fatura cancelada deixa de valer como "já contado"
  db.prepare("UPDATE invoices SET status = 'cancelada' WHERE number = 183001").run(); db.prepare("UPDATE fin_entries SET status = 'cancelado' WHERE id = ?").run(fe);
  assert.equal(linha(prof(), carA).revenue_cents, 20000); assert.equal(linha(prof(), carA).revenue_reserva_online_cents, 20000);
});

test('estorno do pagamento desfaz: sai da receita do carro e do adiantamento', () => {
  const c = reservaPaga('RS-183-D', 11000, { unit: unA });
  const d = reservaPaga('RS-183-E', 12000, { unit: unB });
  saida(carB, d.rid);
  let p = prof();
  assert.equal(p.totals.adiantamento_clientes_cents, 45000 + 11000); assert.equal(linha(p, carB).revenue_reserva_online_cents, 30000 + 12000);
  fro.aoEventoDoGateway({ ...c.info, result: 'reembolsado' });
  fro.aoEventoDoGateway({ ...d.info, result: 'reembolsado' });
  p = prof();
  assert.equal(p.totals.adiantamento_clientes_cents, 45000, 'adiantamento estornado saiu');
  assert.equal(linha(p, carB).revenue_reserva_online_cents, 30000, 'receita estornada saiu do carro');
});

test('só leitura: o relatório não cria nem altera lançamento financeiro ou contábil; escopo de unidade e empresas isoladas', () => {
  const antes = contagem(); const fin = db.prepare('SELECT id, status, plate, amount_cents, updated_at FROM fin_entries ORDER BY id').all();
  const audit = db.prepare('SELECT COUNT(*) FROM audit_log').pluck().get();
  prof(); prof({ preset: '90' });
  assert.deepEqual(contagem(), antes);
  assert.deepEqual(db.prepare('SELECT id, status, plate, amount_cents, updated_at FROM fin_entries ORDER BY id').all(), fin);
  assert.equal(db.prepare('SELECT COUNT(*) FROM audit_log').pluck().get(), audit);
  // restrito à unidade Sul (ou filtro de regional): só os carros e os adiantamentos das unidades dele
  const sul = prof({ only: new Set([carB]), units: [unB] });
  assert.deepEqual(sul.list.map((x) => x.id), [carB]); assert.equal(sul.totals.adiantamento_clientes_cents, 0, 'o adiantamento é da unidade Norte');
  const norte = prof({ only: new Set([carA]), units: [unA] });
  assert.equal(norte.totals.adiantamento_clientes_cents, 45000); assert.equal(linha(norte, carB), undefined);
  // quem passa só os carros visíveis (BI, Diretoria) não recebe o adiantamento de outras unidades
  assert.equal(prof({ only: new Set([carB]) }).totals.adiantamento_clientes_cents, 0);
  // outra empresa: nada da empresa 1
  const p2 = rent.profitability(2, { preset: '30' });
  assert.equal(p2.totals.adiantamento_clientes_cents, 0); assert.equal(p2.totals.revenue_cents, 0);
  const x = reservaPaga('RS-183-F2', 7000, { cid: 2 });
  assert.equal(rent.profitability(2, { preset: '30' }).totals.adiantamento_clientes_cents, 7000);
  saida(carOutra, x.rid, null, 2);
  assert.equal(rent.profitability(2, { preset: '30' }).list.find((v) => v.id === carOutra).revenue_reserva_online_cents, 7000);
  assert.equal(prof().totals.adiantamento_clientes_cents, 45000, 'a empresa 1 não muda');
});
