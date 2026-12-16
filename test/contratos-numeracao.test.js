// Numeração de contratos no padrão SAL (base/renovação: 3218/1, 3218/2) — migração 038.

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-ctnum-'));

let db, cat, res, crm, docs, ct;
const admin = { type: 'user', user: { id: 1, name: 'Admin', role: 'admin', company_id: 1 } };
const agent = { type: 'user', user: { id: 2, name: 'Atendente', role: 'agent', company_id: 1, permissions: '[]' } };
const manager = { type: 'user', user: { id: 3, name: 'Gerente', role: 'agent', company_id: 1, permissions: '["reservas.aprovar","pagamentos.liberar","docs.validar","contratos.emitir"]' } };
const lion = { type: 'lion' };
const day = 86400;
const T0 = Math.floor(Date.UTC(2027, 0, 10, 13) / 1000);
const png = (tag) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`conteudo-${tag}-`.repeat(20))]);
let modelId; let cust;

function approvedReservation(extra = {}) {
  const r = res.createRequest(1, agent, { customer_name: cust.name, customer_doc: cust.doc, customer_phone: '65999990000', model_id: modelId, start_at: T0, end_at: T0 + 3 * day, km_package: '300', protection: 'prata', ...extra });
  db.prepare('UPDATE reservation_requests SET customer_id = ? WHERE id = ?').run(cust.id, r.id);
  res.decide(1, manager, r.id, 'aprovar', 'ok, conferido');
  return r;
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  cat = await import('../src/lion/catalog.js');
  res = await import('../src/lion/reservations.js');
  crm = await import('../src/crm/customers.js');
  docs = await import('../src/crm/documents.js');
  ct = await import('../src/contracts/store.js');
  for (const [id, name] of [[1, 'Admin'], [2, 'Atendente'], [3, 'Gerente']]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role) VALUES (?, ?, ?, 'x', 'agent')").run(id, name, `u${id}`);
  const popular = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get().id;
  // 50 carros: estes testes tratam de contratos; as vagas da categoria têm testes próprios (lion-correcoes)
  modelId = cat.saveModel(1, null, { category_id: popular, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 50 });
  cat.saveKmPrices(1, popular, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
  cust = crm.createCustomer(1, agent, { name: 'Maria <b>Contrato</b>', doc: '52998224725', street: 'Rua A', number: '1', city: 'Cuiabá', state: 'MT', cnh_number: '01234567890', cnh_expires: '2030-01-01' });
});

const issue = (r, extra = {}) => ct.issueContract(1, manager, r.id, { override_reason: 'teste de numeração', ...extra });
const accept = (k) => db.prepare("UPDATE contracts SET status = 'aceito' WHERE id = ?").run(k.id);

test('modo padrão continua CT-AAAA-00001; renovação herda a base com sufixo', () => {
  assert.equal(ct.numberingConfig(1).mode, 'ct');
  const k1 = issue(approvedReservation());
  assert.match(k1.number, /^CT-\d{4}-00001$/);
  const r2 = approvedReservation();
  assert.throws(() => issue(r2, { renews_contract_id: k1.id }), { code: 'NAO_RENOVAVEL' }, 'só renova contrato aceito/assinado');
  accept(k1);
  assert.deepEqual(ct.renewalCandidates(1, r2.id).map((x) => x.id), [k1.id]);
  const k2 = issue(r2, { renews_contract_id: k1.id });
  assert.equal(k2.number, `${k1.number}/2`);
  // o próximo contrato novo não conta a renovação
  const k3 = issue(approvedReservation());
  assert.match(k3.number, /^CT-\d{4}-00002$/);
  assert.deepEqual(ct.contractSeries(1, k1.id).map((x) => x.number), [k1.number, k2.number]);
});

test('modo base: continua a sequência informada (ex.: LOCAVIA) e renova 3218/1 → 3218/2 → 3218/3', () => {
  assert.throws(() => ct.saveNumbering(1, manager, { mode: 'base', next_base: 3218 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => ct.saveNumbering(1, admin, { mode: 'base', next_base: '' }), { code: 'NUMERO_INVALIDO' });
  assert.equal(ct.saveNumbering(1, admin, { mode: 'base', next_base: '3.218' }).next_base, 3218);
  const a = issue(approvedReservation());
  assert.equal(a.number, '3218/1');
  const b = issue(approvedReservation());
  assert.equal(b.number, '3219/1');
  accept(a);
  const a2 = issue(approvedReservation(), { renews_contract_id: a.id });
  assert.equal(a2.number, '3218/2');
  // só o último da série pode ser renovado
  accept(a2);
  const r = approvedReservation();
  assert.ok(!ct.renewalCandidates(1, r.id).some((x) => x.id === a.id));
  const a3 = issue(r, { renews_contract_id: a2.id });
  assert.equal(a3.number, '3218/3');
  const row = db.prepare('SELECT data_json, html FROM contracts WHERE id = ?').get(a3.id);
  assert.equal(JSON.parse(row.data_json).contrato.renova, '3218/2');
  assert.ok(row.html.includes('3218/3'));
  // não volta para número já usado
  assert.throws(() => ct.saveNumbering(1, admin, { mode: 'base', next_base: 3000 }), { code: 'NUMERO_JA_USADO' });
  assert.equal(issue(approvedReservation()).number, '3220/1');
});
