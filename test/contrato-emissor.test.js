// Multiempresa: escolha do CNPJ emissor no contrato (migração 070, contracts.entity_id).
// Prova que: quem não escolhe continua igual; a empresa escolhida vai para o texto; dados
// incompletos avisam e usam Ajustes do contrato; renovação e aditivo herdam o CNPJ; a
// numeração continua UMA sequência só; contratos já emitidos não mudam.

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-ctemissor-'));

let db, cat, res, crm, ct, ad, emp;
const admin = { type: 'user', user: { id: 1, name: 'Admin', role: 'admin', company_id: 1 } };
const agent = { type: 'user', user: { id: 2, name: 'Atendente', role: 'agent', company_id: 1, permissions: '[]' } };
const manager = { type: 'user', user: { id: 3, name: 'Gerente', role: 'agent', company_id: 1, permissions: '["reservas.aprovar","pagamentos.liberar","docs.validar","contratos.emitir"]' } };
const outraAdmin = { type: 'user', user: { id: 4, name: 'Outra', role: 'admin', company_id: 2 } };
const day = 86400;
const T0 = Math.floor(Date.UTC(2027, 0, 10, 13) / 1000);
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
let modelId; let cust; let salId; let filialId; let incompletaId; let inativaId; let outraId;

function approvedReservation() {
  const r = res.createRequest(1, agent, { customer_name: cust.name, customer_doc: cust.doc, customer_phone: '65999990000', model_id: modelId, start_at: T0, end_at: T0 + 3 * day, km_package: '300', protection: 'prata' });
  db.prepare('UPDATE reservation_requests SET customer_id = ? WHERE id = ?').run(cust.id, r.id);
  res.decide(1, manager, r.id, 'aprovar', 'ok, conferido');
  return r;
}
const issue = (r, extra = {}) => ct.issueContract(1, manager, r.id, { override_reason: 'teste do emissor', ...extra });
const accept = (k) => db.prepare("UPDATE contracts SET status = 'aceito' WHERE id = ?").run(k.id);
const row = (id) => db.prepare('SELECT * FROM contracts WHERE id = ?').get(id);
const empresaOf = (id) => JSON.parse(row(id).data_json).empresa;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  cat = await import('../src/lion/catalog.js');
  res = await import('../src/lion/reservations.js');
  crm = await import('../src/crm/customers.js');
  ct = await import('../src/contracts/store.js');
  ad = await import('../src/contracts/aditivos.js');
  emp = await import('../src/empresas.js');
  for (const [id, name] of [[1, 'Admin'], [2, 'Atendente'], [3, 'Gerente'], [4, 'Outra']]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role) VALUES (?, ?, ?, 'x', 'agent')").run(id, name, `u${id}`);
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  const popular = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get().id;
  modelId = cat.saveModel(1, null, { category_id: popular, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 50 });
  cat.saveKmPrices(1, popular, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
  cust = crm.createCustomer(1, agent, { name: 'Cliente Emissor', doc: '52998224725', street: 'Rua A', number: '1', city: 'Cuiabá', state: 'MT', cnh_number: '01234567890', cnh_expires: '2030-01-01' });
  // a empresa padrão nasce dos dados de Ajustes do contrato (migrações 010 + 042)
  salId = emp.defaultEntity(1).id;
  filialId = emp.createEntity(1, admin, { razao: 'SAL Filial Rondonópolis Ltda', cnpj: '11222333000181', endereco: 'Av. Lions <b>Internacional</b>, 500', cidade: 'Rondonópolis', uf: 'MT', cep: '78700000', telefone: '(66) 3421-0000' }).id;
  incompletaId = emp.createEntity(1, admin, { razao: 'SAL Sem Endereço Ltda', cnpj: '11444777000161' }).id;
  inativaId = emp.createEntity(1, admin, { razao: 'SAL Inativa Ltda', cnpj: '45723174000110', endereco: 'Rua X, 1' }).id;
  db.prepare('UPDATE legal_entities SET active = 0 WHERE id = ?').run(inativaId);
  outraId = emp.createEntity(2, outraAdmin, { razao: 'Outra Locadora Ltda', cnpj: '06990590000123', endereco: 'Rua Y, 2' }).id;
});

test('sem escolha: texto igual ao de sempre (Ajustes do contrato) e grava a empresa do mesmo CNPJ', () => {
  const k = issue(approvedReservation());
  assert.match(k.number, /^CT-\d{4}-00001$/);
  assert.deepEqual(empresaOf(k.id), ct.contractCompany(1), 'dados da locadora = Ajustes do contrato, sem nenhuma mudança');
  assert.equal(row(k.id).entity_id, salId);
  assert.equal(k.issuer_warning, null);
  assert.equal(k.emissor_cnpj, '19226325000115');
  // escolher a própria empresa padrão (mesmo CNPJ de Ajustes) dá o mesmo texto
  const k2 = issue(approvedReservation(), { entity_id: salId });
  assert.deepEqual(empresaOf(k2.id), ct.contractCompany(1));
  assert.equal(row(k2.id).entity_id, salId);
});

test('empresa escolhida vai para o texto (razão, CNPJ, endereço escapado); numeração continua a mesma sequência', () => {
  const before = db.prepare("SELECT COUNT(*) FROM contracts WHERE number LIKE 'CT-%'").pluck().get();
  const k = issue(approvedReservation(), { entity_id: filialId });
  assert.equal(row(k.id).entity_id, filialId);
  const html = row(k.id).html;
  assert.match(html, /SAL Filial Rondonópolis Ltda/);
  assert.match(html, /11\.222\.333\/0001-81/);
  assert.match(html, /Rondonópolis\/MT, CEP 78700-000/);
  assert.ok(!html.includes('<b>Internacional</b>'), 'endereço do cadastro é escapado');
  assert.ok(!html.includes('19.226.325/0001-15'), 'o CNPJ de Ajustes não aparece');
  assert.equal(empresaOf(k.id).foro, ct.contractCompany(1).foro, 'foro e site continuam de Ajustes do contrato');
  assert.equal(k.number, `CT-${new Date().getFullYear()}-${String(before + 1).padStart(5, '0')}`, 'sem sequência por CNPJ');
  assert.equal(k.emissor_razao, 'SAL Filial Rondonópolis Ltda');
  const list = ct.listContracts(1, { reservation_id: k.reservation_id });
  assert.equal(list[0].emissor_cnpj, '11222333000181');
  assert.match(ct.contractDetail(1, k.id).events[0].detail, /Emissor: SAL Filial Rondonópolis Ltda/);
});

test('empresa sem dados completos: avisa e usa Ajustes do contrato; inativa e de outra empresa são recusadas', () => {
  const r = approvedReservation();
  assert.match(ct.precheck(1, r.id, { entity_id: incompletaId }).issuer_warning, /sem endereço/);
  const k = issue(r, { entity_id: incompletaId });
  assert.match(k.issuer_warning, /dados de Ajustes do contrato/);
  assert.deepEqual(empresaOf(k.id), ct.contractCompany(1));
  assert.equal(row(k.id).entity_id, salId, 'grava o CNPJ que de fato está no texto');
  const r2 = approvedReservation();
  assert.throws(() => issue(r2, { entity_id: inativaId }), { code: 'EMPRESA_INATIVA' });
  assert.throws(() => issue(r2, { entity_id: outraId }), { code: 'NAO_ENCONTRADO' });
  const opts = ct.contractEntities(1);
  assert.equal(opts.ajustes.entity_id, salId);
  assert.deepEqual(opts.list.map((e) => [e.id, e.complete]).sort((a, b) => a[0] - b[0]), [[salId, true], [filialId, true], [incompletaId, false]].sort((a, b) => a[0] - b[0]));
  assert.ok(!opts.list.some((e) => e.id === inativaId || e.id === outraId));
});

test('renovação herda o CNPJ do contrato renovado; aditivo usa os dados congelados do contrato', () => {
  const k1 = issue(approvedReservation(), { entity_id: filialId });
  accept(k1);
  const r2 = approvedReservation();
  assert.throws(() => issue(r2, { renews_contract_id: k1.id, entity_id: salId }), { code: 'EMISSOR_RENOVACAO' });
  const k2 = issue(r2, { renews_contract_id: k1.id });
  assert.equal(k2.number, `${k1.number}/2`);
  assert.equal(row(k2.id).entity_id, filialId);
  assert.equal(empresaOf(k2.id).cnpj, '11222333000181');
  accept(k2);
  const a = ad.issueAmendment(1, manager, k2.id, { type: 'outro', description: 'Inclui cláusula de teste no contrato.', effective_date: '2027-01-12' });
  const html = db.prepare('SELECT html FROM contract_amendments WHERE id = ?').pluck().get(a.id);
  assert.match(html, /SAL Filial Rondonópolis Ltda/);
  assert.match(html, /11\.222\.333\/0001-81/);
  // contrato antigo (sem entity_id, de antes da 070): a renovação sai como sempre, com Ajustes do contrato
  const old = issue(approvedReservation());
  db.prepare('UPDATE contracts SET entity_id = NULL WHERE id = ?').run(old.id); // simula registro anterior à migração
  accept(old);
  const r3 = approvedReservation();
  assert.throws(() => issue(r3, { renews_contract_id: old.id, entity_id: filialId }), { code: 'EMISSOR_RENOVACAO' });
  const k3 = issue(r3, { renews_contract_id: old.id });
  assert.deepEqual(empresaOf(k3.id), ct.contractCompany(1));
  assert.equal(k3.number, `${old.number}/2`);
});

test('modo base: uma sequência só, qualquer que seja o CNPJ (3218/1, 3219/1, 3218/2)', () => {
  ct.saveNumbering(1, admin, { mode: 'base', next_base: 3218 });
  const a = issue(approvedReservation(), { entity_id: filialId });
  const b = issue(approvedReservation());
  assert.equal(a.number, '3218/1');
  assert.equal(b.number, '3219/1');
  accept(a);
  assert.equal(issue(approvedReservation(), { renews_contract_id: a.id }).number, '3218/2');
});

test('contratos já emitidos não mudam: texto, hash, número e dados congelados intactos depois de tudo', () => {
  const k = row(1);
  const snap = { number: k.number, html: k.html, sha256: k.sha256, data_json: k.data_json, entity_id: k.entity_id };
  // muda o cadastro das empresas e os Ajustes do contrato depois da emissão
  emp.updateEntity(1, admin, filialId, { endereco: 'Endereço novo, 999' });
  db.prepare("UPDATE company_settings SET value = 'Endereço de Ajustes alterado' WHERE company_id = 1 AND key = 'contract_endereco'").run();
  issue(approvedReservation(), { entity_id: filialId });
  const after = row(1);
  assert.deepEqual({ number: after.number, html: after.html, sha256: after.sha256, data_json: after.data_json, entity_id: after.entity_id }, snap);
  assert.equal(sha(after.html), after.sha256);
  assert.equal(ct.contractDetail(1, 1).intact, true);
  // a migração 070 só acrescentou a coluna: rodar de novo não aplica nada
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '070_contrato_emissor_checkout'").get());
});
