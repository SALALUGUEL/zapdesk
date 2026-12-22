// Frente 191 (P-184d) — a MESMA avaria não é cobrada duas vezes: rascunho de cobrança da vistoria (184) × avaria lançada
// no encerramento do contratinho do Fleet (167) × linha de avaria do fechamento da locação do balcão (086).
// Quem chega depois recebe 409 dizendo onde está a cobrança que já existe. Dados FICTÍCIOS. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-191-avaria-'));
delete process.env.SMTP_HOST; delete process.env.SMTP_URL;

let db, S, f, VI, V, FC, T, entity;
const admin = { type: 'user', user: { id: 1, name: 'U1', role: 'admin', company_id: 1, permissions: '[]' } };
const CNPJ_SAL = '11222333000181';
const CNPJ_CLI = '11444777000161';
let numero = 9100;
const is409 = (re) => (err) => { assert.equal(err.status, 409, err.message); assert.equal(err.code, 'AVARIA_JA_COBRADA'); assert.match(err.message, re); return true; };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  FC = await import('../src/faturamento-completo.js');
  S = await import('../src/fleet-master/store.js');
  f = await import('../src/frota/store.js');
  VI = await import('../src/frota/vistoria.js');
  V = await import('../src/frota/vistoria-184.js');
  T = await import('../src/frota/avaria-trava-191.js');
  await S.loadFrota();
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (1, 'U1', 'u191a', 'x', 'admin', 1)").run();
  const t = Math.floor(Date.now() / 1000);
  db.prepare('UPDATE legal_entities SET is_default = 0 WHERE company_id = 1').run();
  entity = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'SAL Ficticia Ltda', 'SAL', ?, 1, 1, ?, ?)").run(CNPJ_SAL, t, t).lastInsertRowid);
});
after(() => { try { db.close(); } catch { /* já fechado */ } fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

/** Contratinho do Fleet com o carro na rua (locação aberta na Frota), vistoria de saída e de devolução com 2 itens que pioraram. */
function contratinhoComDevolucao(plate) {
  const v = f.createVehicle(1, admin, { plate, brand: 'Fiat', model: 'Strada', km: 5000 });
  const m = S.createMaster(1, admin, { number: ++numero, entity_id: entity, kind: 'fleet', customer_name: 'Empresa Cliente Ficticia', customer_doc: CNPJ_CLI, renewal_type: 'mes_cheio' });
  S.addChild(1, admin, 'itens', m.id, { model_name: 'Fiat Strada', qty: 1, period_cents: 300000, km_cents: 0, franchise_km: 0, pickup_location: 'Matriz' });
  const item = S.masterDetail(1, admin, m.id).itens[0];
  S.addChild(1, admin, 'veiculos', item.id, { plate });
  const veh = S.masterDetail(1, admin, m.id).itens[0].vehicles.map((x) => x.id);
  const cId = S.generateContracts(1, admin, m.id, { start_at: '2026-06-01T10:00', vehicles: veh, gerar_movimentacao: 1, movement_at: '2026-06-01T10:00' }).created[0];
  const c = db.prepare('SELECT * FROM fm_contracts WHERE id = ?').get(cId);
  assert.ok(c.fleet_use_id, 'o contratinho abriu a locação na Frota');
  VI.createInspection(1, admin, v.id, { kind: 'saida', use_id: c.fleet_use_id, km: 5000, fuel: 8, items: JSON.stringify({ lataria: 'ok', estepe: 'ok' }) });
  const dev = VI.createInspection(1, admin, v.id, { kind: 'devolucao', use_id: c.fleet_use_id, km: 5600, fuel: 8, items: JSON.stringify({ lataria: { s: 'avaria', n: 'porta amassada' }, estepe: 'falta' }) });
  return { m, c, v, dev };
}
const fechar = (c, extra = {}) => ({ returned_at: '2026-06-20T10:00', return_km: 5600, reason: 'Devolução ao fim do uso', ...extra });
const AVARIA = [{ description: 'Porta traseira amassada', cents: 80000 }];

test('191 trava: rascunho pendente da vistoria → o encerramento do Fleet COM avaria recusa (409) e diz onde está; sem avaria encerra', () => {
  const { c, dev } = contratinhoComDevolucao('TRV1A91');
  const d = V.createChargeDraft(1, admin, dev.id);
  const onde = new RegExp(`rascunho de cobrança de avaria nº ${d.id} da vistoria nº ${dev.id}.*Frota › Checklist`);
  assert.throws(() => S.simulateClose(1, admin, c.id, fechar(c, { damages: AVARIA })), is409(onde), 'a simulação já avisa');
  assert.throws(() => S.closeContract(1, admin, c.id, fechar(c, { damages: AVARIA })), is409(onde));
  assert.equal(db.prepare('SELECT status FROM fm_contracts WHERE id = ?').pluck().get(c.id), 'aberto', 'nada foi gravado');
  // repasse de custo (multa, guincho) não é avaria: não trava
  assert.ok(S.simulateClose(1, admin, c.id, fechar(c, { adds: [{ description: 'Guincho ficticio', cents: 20000 }] })).total_cents > 0);
  // sem avaria no encerramento: encerra normalmente, e o rascunho segue o seu caminho
  assert.equal(S.closeContract(1, admin, c.id, fechar(c)).status, 'fechado');
  const conf = V.confirmChargeDraft(1, admin, d.id, { lines: d.lines.map((l) => ({ id: l.id, amount: 100 })) });
  assert.equal(conf.status, 'confirmado');
});

test('191 trava: rascunho CONFIRMADO → o encerramento do Fleet recusa apontando as cobranças avulsas; canceladas ou descartado, libera', () => {
  const { c, dev } = contratinhoComDevolucao('TRV2A91');
  const d = V.createChargeDraft(1, admin, dev.id);
  const conf = V.confirmChargeDraft(1, admin, d.id, { lines: d.lines.map((l, n) => ({ id: l.id, amount: n === 0 ? 350 : 0 })) });
  const cobranca = conf.lines.find((l) => l.charge_id).charge_id;
  assert.throws(() => S.closeContract(1, admin, c.id, fechar(c, { damages: AVARIA })), is409(new RegExp(`já confirmado — cobrança avulsa nº ${cobranca} em Faturamento › A faturar`)));
  // a cobrança avulsa é cancelada no Faturamento: não há mais cobrança pela vistoria → o encerramento pode lançar a avaria
  FC.cancelCharge(1, admin, cobranca, 'cobrança será feita no encerramento do contrato');
  assert.equal(T.rascunhoAvariaDaLocacao(1, c.fleet_use_id), null);
  assert.equal(S.closeContract(1, admin, c.id, fechar(c, { damages: AVARIA })).status, 'fechado');

  // rascunho descartado também libera
  const b = contratinhoComDevolucao('TRV3A91');
  const d2 = V.createChargeDraft(1, admin, b.dev.id);
  assert.throws(() => S.closeContract(1, admin, b.c.id, fechar(b.c, { damages: AVARIA })), is409(/rascunho de cobrança/));
  V.discardChargeDraft(1, admin, d2.id, { reason: 'a avaria vai no encerramento do contrato' });
  assert.equal(S.closeContract(1, admin, b.c.id, fechar(b.c, { damages: AVARIA })).status, 'fechado');
});

test('191 trava: encerramento do Fleet já lançou a avaria → a vistoria não gera nem confirma rascunho (409 dizendo o contratinho); reaberto, libera', () => {
  const { m, c, dev } = contratinhoComDevolucao('TRV4A91');
  assert.equal(V.extras(1, admin, dev.id).cobranca.pode_gerar, true);
  S.closeContract(1, admin, c.id, fechar(c, { damages: AVARIA }));
  const onde = new RegExp(`encerramento do contratinho ${m.number}/${c.seq} \\(TRV4A91\\) do Fleet`);
  assert.throws(() => V.createChargeDraft(1, admin, dev.id), is409(onde));
  const e = V.extras(1, admin, dev.id).cobranca;
  assert.equal(e.pode_gerar, false, 'a tela não oferece o botão');
  assert.equal(e.base.caminho, 'fleet');
  assert.match(e.base.motivo, onde);
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_inspection_charge_drafts WHERE inspection_id = ?').pluck().get(dev.id), 0);
  // contratinho reaberto (o encerramento é desfeito): a vistoria volta a poder gerar
  S.reopenContract(1, admin, c.id);
  const d = V.createChargeDraft(1, admin, dev.id);
  assert.equal(d.status, 'rascunho');

  // corrida: rascunho gerado antes e o contratinho encerrado com avaria por fora da trava → a confirmação recusa
  db.prepare("UPDATE fm_contracts SET status = 'fechado', close_json = ? WHERE id = ?").run(JSON.stringify({ damages: AVARIA }), c.id);
  assert.throws(() => V.confirmChargeDraft(1, admin, d.id, { lines: d.lines.map((l) => ({ id: l.id, amount: 100 })) }), is409(/Descarte este rascunho/));
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_inspection_charge_lines WHERE draft_id = ? AND charge_id IS NOT NULL').pluck().get(d.id), 0, 'nenhuma cobrança criada');
});

test('191 trava: encerramento do Fleet SEM avaria não impede o rascunho da vistoria; outra empresa não enxerga a trava', () => {
  const { c, dev } = contratinhoComDevolucao('TRV5A91');
  S.closeContract(1, admin, c.id, fechar(c));
  assert.equal(T.avariaNoEncerramentoFleet(1, c.fleet_use_id), null);
  const d = V.createChargeDraft(1, admin, dev.id);
  assert.equal(d.lines.length, 2);
  assert.ok(T.rascunhoAvariaDaLocacao(1, c.fleet_use_id));
  assert.equal(T.rascunhoAvariaDaLocacao(2, c.fleet_use_id), null, 'isolamento por empresa');
  assert.equal(T.avariaNoEncerramentoFleet(2, c.fleet_use_id), null);
});

test('191 trava: fechamento da locação do balcão — linha de avaria com valor é recusada quando a vistoria daquela saída já tem rascunho', async () => {
  const res = await import('../src/lion/reservations.js');
  const cat = await import('../src/lion/catalog.js');
  const crm = await import('../src/crm/customers.js');
  const ck = await import('../src/frota/checkout.js');
  const F = await import('../src/rent/fechamento.js');
  const day = 86400; const s = Math.floor(Date.now() / 1000) + 10 * day;
  const popularId = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get().id;
  const modelId = cat.saveModel(1, null, { category_id: popularId, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 2 });
  cat.saveKmPrices(1, popularId, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
  const cust = crm.createCustomer(1, admin, { name: 'Cliente Ficticio 191', doc: '52998224725', phone: '65988887777', street: 'Rua A', number: '1', city: 'Cuiabá', state: 'MT', cnh_number: '01234567890', cnh_expires: '2035-01-01' });
  let r = res.createRequest(1, admin, { customer_name: cust.name, customer_doc: cust.doc, customer_phone: '65999990000', model_id: modelId, start_at: s, end_at: s + 3 * day, km_package: '300', protection: 'prata' });
  db.prepare('UPDATE reservation_requests SET customer_id = ? WHERE id = ?').run(cust.id, r.id);
  res.decide(1, admin, r.id, 'aprovar', 'ok, conferido');
  r = res.getRequest(1, r.id);
  const v = f.createVehicle(1, admin, { plate: 'TRV6A91', brand: 'Fiat', model: 'Mobi', km: 10000, category: 'Popular' });
  ck.startLinkedUse(1, admin, v.id, { kind: 'locacao', reservation_id: r.id, km_out: 10000 });
  const use = db.prepare('SELECT * FROM fleet_uses WHERE vehicle_id = ? AND returned_at IS NULL').get(v.id);
  VI.createInspection(1, admin, v.id, { kind: 'saida', use_id: use.id, km: 10000, fuel: 8, items: { lataria: { s: 'ok' } } });
  f.endUse(1, admin, use.id, { km_in: 10200 });
  const dev = VI.createInspection(1, admin, v.id, { kind: 'devolucao', use_id: use.id, km: 10200, fuel: 8, items: { lataria: { s: 'avaria', n: 'risco na porta' } } });
  // sentido vistoria → fechamento: a vistoria de locação do balcão já recusava (184) e aponta o fechamento
  assert.throws(() => V.createChargeDraft(1, admin, dev.id), (err) => err.status === 409 && err.code === 'USE_O_FECHAMENTO');
  // sentido fechamento → vistoria: um rascunho que já existia (ex.: gerado antes de a saída ser ligada ao pedido)
  const t = Math.floor(Date.now() / 1000);
  const draftId = Number(db.prepare("INSERT INTO fleet_inspection_charge_drafts (company_id, inspection_id, vehicle_id, plate, use_id, status, created_by, created_at) VALUES (1, ?, ?, 'TRV6A91', ?, 'rascunho', 1, ?)").run(dev.id, v.id, use.id, t).lastInsertRowid);
  const avKey = `avaria:${use.id}:lataria`;
  const body = { returned_at: r.end_at, amounts: { [avKey]: 30000 } };
  assert.throws(() => F.confirmClosing(1, admin, r.id, body), is409(new RegExp(`rascunho de cobrança de avaria nº ${draftId} da vistoria nº ${dev.id}`)));
  assert.equal(db.prepare('SELECT COUNT(*) FROM rent_closings WHERE reservation_id = ?').pluck().get(r.id), 0);
  // com valor 0 na avaria (não cobra aqui) o fechamento passa
  const c = F.confirmClosing(1, admin, r.id, { returned_at: r.end_at, amounts: { [avKey]: 0 } });
  assert.ok(c.id);
});
