// Frente 180 — revisão de defeitos do Contrato Master Fleet/CaaS (frentes 167/171/175). Dados FICTÍCIOS.
//  1. Enviar o rascunho do master ao Faturamento (168) NÃO pode abater o desconto duas vezes.
//  2. Fatura de despesa separada: descartar/emitir só uma das faturas do ciclo e gerar de novo não cobra em dobro.
//  3. Aprovar o mesmo rascunho duas vezes ao mesmo tempo emite UM documento só.
//  4. Planilhas (CSV) do master não levam fórmula para o Excel.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-180-fleet-'));
delete process.env.SMTP_HOST; delete process.env.SMTP_URL;

let db, S, FC, f, entity;
const admin = { type: 'user', user: { id: 1, name: 'U1', role: 'admin', company_id: 1, permissions: '[]' } };
const CNPJ_SAL = '11222333000181';
const CNPJ_CLI = '11444777000161';
const segunda = (diasMin) => { const d = new Date(Date.now() + diasMin * 86400000); while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
let numero = 9000;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  FC = await import('../src/faturamento-completo.js');
  S = await import('../src/fleet-master/store.js');
  f = await import('../src/frota/store.js');
  await S.loadFrota();
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (1, 'U1', 'u180f1', 'x', 'admin', 1)").run();
  const t = Math.floor(Date.now() / 1000);
  db.prepare('UPDATE legal_entities SET is_default = 0 WHERE company_id = 1').run();
  entity = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'SAL Ficticia Ltda', 'SAL', ?, 1, 1, ?, ?)").run(CNPJ_SAL, t, t).lastInsertRowid);
});

/** Master com um carro e um ciclo calculado e fechado. extra: campos do master; servico: serviço adicional (despesa). */
function ciclo(plate, extra = {}, servico = null) {
  f.createVehicle(1, admin, { plate, brand: 'Fiat', model: 'Strada', km: 5000 });
  const m = S.createMaster(1, admin, { number: ++numero, entity_id: entity, kind: 'fleet', customer_name: 'Empresa Cliente Ficticia', customer_doc: CNPJ_CLI, renewal_type: 'mes_cheio', ...extra });
  S.addChild(1, admin, 'itens', m.id, { model_name: 'Fiat Strada', qty: 1, period_cents: 300000, km_cents: 0, franchise_km: 0, pickup_location: 'Matriz' });
  const item = S.masterDetail(1, admin, m.id).itens[0];
  if (servico) S.addChild(1, admin, 'servicos', item.id, servico);
  S.addChild(1, admin, 'veiculos', item.id, { plate });
  const veh = S.masterDetail(1, admin, m.id).itens[0].vehicles.map((x) => x.id);
  const c = S.generateContracts(1, admin, m.id, { start_at: '2026-06-01T10:00', vehicles: veh }).created[0];
  S.calculate(1, admin, { contracts: [c] });
  S.closeCycle(1, admin, { contracts: [c] });
  return { m, c };
}

test('180: rascunho do master com desconto vai ao Faturamento com o MESMO total (desconto abatido uma vez só)', () => {
  const { c } = ciclo('FLT1A80', { discount_pct_e2: 1000 }); // 10% de desconto no contrato
  const dr = S.createDrafts(1, admin, { contracts: [c], issue_date: segunda(20) }).drafts[0];
  assert.equal(dr.subtotal_cents, 300000); assert.equal(dr.discount_cents, 30000); assert.equal(dr.total_cents, 270000);
  const sent = S.sendToBilling168(1, admin, dr.id);
  const d168 = FC.draftDetail(1, sent.draft168.id);
  assert.equal(d168.total_cents, 270000, 'o rascunho do Faturamento tem o total do rascunho do master');
  const inv = FC.emitDraft(1, admin, sent.draft168.id);
  const emitida = db.prepare('SELECT total_cents FROM invoices WHERE id = ?').get(inv.id || inv.invoice_id);
  assert.equal(emitida.total_cents, 270000, 'a fatura emitida cobra R$ 2.700,00 (e não R$ 2.400,00)');
});

test('180: fatura de despesa separada — gerar de novo depois de emitir/descartar uma delas não duplica a outra', async () => {
  const { m, c } = ciclo('FLT2A80', { expense_invoice: 'separado' }, { description: 'Rastreador ficticio', unit_cents: 5000, qty: 1 });
  const drafts = S.createDrafts(1, admin, { contracts: [c], issue_date: segunda(20) }).drafts;
  assert.equal(drafts.length, 2, 'locação e despesa em rascunhos separados');
  const loc = drafts.find((d) => d.group_kind === 'locacao'); const desp = drafts.find((d) => d.group_kind === 'despesa');
  assert.equal(loc.total_cents, 300000); assert.equal(desp.total_cents, 5000);

  // descarta só a locação: o contratinho continua preso ao rascunho da despesa (não recalcula nem regera por cima)
  S.discardDraft(1, admin, loc.id, { reason: 'data de emissão errada' });
  assert.equal(db.prepare('SELECT billing_id FROM fm_contracts WHERE id = ?').pluck().get(c), desp.id, 'o contratinho aponta para o rascunho que ficou');
  assert.throws(() => S.closeCycle(1, admin, { contracts: [c] }, true), { code: 'RASCUNHO' });

  // a despesa é emitida; a locação é gerada de novo: só a locação (a despesa já foi cobrada)
  await S.approveDraft(1, admin, desp.id);
  assert.equal(db.prepare('SELECT status FROM fm_contracts WHERE id = ?').pluck().get(c), 'aberto', 'ainda falta a locação');
  assert.throws(() => S.reopenContract(1, admin, c), (e) => e.status === 409, 'com fatura emitida do ciclo não reabre');
  const again = S.createDrafts(1, admin, { contracts: [c], issue_date: segunda(20) }).drafts;
  assert.deepEqual(again.map((d) => d.group_kind), ['locacao'], 'não gera a despesa de novo');
  assert.throws(() => S.createDrafts(1, admin, { contracts: [c], issue_date: segunda(20) }), (e) => e.status === 409);
  await S.approveDraft(1, admin, again[0].id);
  const emitidas = db.prepare("SELECT group_kind, total_cents FROM fm_billings WHERE master_id = ? AND status = 'emitida' ORDER BY group_kind").all(m.id);
  assert.deepEqual(emitidas, [{ group_kind: 'despesa', total_cents: 5000 }, { group_kind: 'locacao', total_cents: 300000 }], 'cada grupo cobrado uma vez');
  assert.deepEqual(db.prepare('SELECT status FROM fm_contracts WHERE master_id = ? ORDER BY seq').pluck().all(m.id), ['faturado', 'aberto'], 'ciclo faturado e próximo aberto');
});

test('180: aprovar o mesmo rascunho duas vezes ao mesmo tempo emite uma fatura só', async () => {
  const { m, c } = ciclo('FLT3A80');
  const dr = S.createDrafts(1, admin, { contracts: [c], issue_date: segunda(20) }).drafts[0];
  const antes = db.prepare('SELECT COUNT(*) FROM invoices WHERE company_id = 1').pluck().get();
  const r = await Promise.allSettled([S.approveDraft(1, admin, dr.id), S.approveDraft(1, admin, dr.id)]);
  assert.deepEqual(r.map((x) => x.status).sort(), ['fulfilled', 'rejected'], 'a segunda aprovação é recusada');
  assert.equal(r.find((x) => x.status === 'rejected').reason.status, 409);
  assert.equal(db.prepare('SELECT COUNT(*) FROM invoices WHERE company_id = 1').pluck().get(), antes + 1, 'uma fatura');
  assert.deepEqual(db.prepare('SELECT status FROM fm_contracts WHERE master_id = ? ORDER BY seq').pluck().all(m.id), ['faturado', 'aberto'], 'um ciclo novo só');
});

test('180: planilhas do master não levam fórmula (CSV injection)', () => {
  const m = S.createMaster(1, admin, { number: ++numero, entity_id: entity, kind: 'fleet', customer_name: '=HYPERLINK("http://x.example";"clique")', customer_doc: CNPJ_CLI, renewal_type: 'mes_cheio' });
  S.addChild(1, admin, 'itens', m.id, { model_name: '+cmd|calc', qty: 1, period_cents: 100000, pickup_location: 'Matriz' });
  const item = S.masterDetail(1, admin, m.id).itens[0];
  f.createVehicle(1, admin, { plate: 'FLT4A80', brand: 'Fiat', model: 'Mobi', km: 10 });
  S.addChild(1, admin, 'veiculos', item.id, { plate: 'FLT4A80' });
  S.generateContracts(1, admin, m.id, { start_at: '2026-06-01T10:00', vehicles: S.masterDetail(1, admin, m.id).itens[0].vehicles.map((x) => x.id) });
  const csv = S.exportContractsCsv(1, admin, {});
  for (const linha of csv.split('\n').slice(1)) for (const cel of linha.split(';')) assert.doesNotMatch(cel.replace(/^"/, ''), /^[=+@]/, `célula começa com fórmula: ${cel}`);
  assert.match(csv, /'=HYPERLINK/);
  S.saveTariff(1, admin, null, { model_name: '=1+1', term_months: 12, period_description: 'Mensal', description: 'Tarifa ficticia', caas_description: 'Assinatura ficticia', period_cents: 100000 });
  const tar = S.exportTariffsCsv(1, admin, {});
  assert.match(tar, /'=1\+1/);
  assert.doesNotMatch(tar, /(^|;|\n)=1\+1/);
});
