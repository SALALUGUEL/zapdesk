// Frente 156 — Frota: parcela do prêmio lançada à mão no Financeiro, com a placa, reconhecida como PAGAMENTO DA APÓLICE
// (sugestão + confirmação humana, sem contar em dobro) e LISTA GERAL de documentos de seguro duplicados com apólice
// (Documentos e chaves). Permissões, isolamento entre empresas, escopo de unidade, auditoria e o Lion de fora.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f156-'));

let db, ap, ac, cc, rent, perms, catalog, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const gestor = U(2, 'agent', 1, '["frota.editar","sinistros.ver","sinistros.editar","financeiro.ver","financeiro.editar"]');
const frotista = U(3, 'agent', 1, '["frota.editar","financeiro.ver"]'); // vê, mas não liga (sem financeiro.editar)
const atendente = U(4); // padrão: só vê a frota
const outra = U(5, 'admin', 2);
const restrito = U(6, 'agent', 1, '["frota.editar","sinistros.ver","financeiro.ver","financeiro.editar"]'); // só a unidade 1
const lion = { type: 'lion' };
const SEG = '33164021000100'; // CNPJ da seguradora (fictício, só formato)
const OFI = '11222333000181';
let u1, u2;
const V = {};
const ts = (iso) => Math.floor(Date.parse(`${iso}T15:00:00Z`) / 1000);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  ap = await import('../src/frota/apolice-pagamentos.js');
  ac = await import('../src/frota/apolice-coletiva.js');
  cc = await import('../src/frota/custo-carro.js');
  rent = await import('../src/frota/rentabilidade.js');
  perms = await import('../src/core/permissions.js');
  catalog = await import('../src/lion/catalog.js');
  const { runMigrations } = await import('../src/core/migrate.js');
  runMigrations();
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run(); catalog.seedCompany(2);
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2], [6, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `f156u${id}`, c);
  u1 = Number(db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Cuiabá', 1, 0, 0)").run().lastInsertRowid);
  u2 = Number(db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Várzea Grande', 1, 0, 0)").run().lastInsertRowid);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (6, 1, 1, 0)').run();
  db.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (6, ?)').run(u1);
  const ins = db.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, status, unit_id, created_at, updated_at) VALUES (?, ?, 'Fiat', 'Mobi', 'disponivel', ?, 0, 0)");
  const car = (k, plate, company = 1, unit = u1) => { V[k] = Number(ins.run(company, plate, unit).lastInsertRowid); };
  car('A', 'QAA1A11'); car('B', 'QBB2B22', 1, u2); car('C', 'QCC3C33'); car('N', 'QNN4N44'); // N: sem apólice
  car('Z', 'QZZ9Z99', 2, null);

  const express = (await import('express')).default;
  const { frotaRouter } = await import('../src/frota/routes.js');
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: gestor.user, 3: frotista.user, 4: atendente.user, 5: outra.user, 6: restrito.user };
  app.use((req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); });
  app.use('/api/frota', frotaRouter({ auth: (req, res, next) => next() }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/frota`;
});
after(() => server?.close());
const call = (user, url, body) => fetch(base + url, { method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined, headers: { 'x-user': String(user), ...(body ? { 'content-type': 'application/json' } : {}) } });
const audits = (action) => db.prepare('SELECT * FROM audit_log WHERE company_id = 1 AND action = ?').all(action);
function policy(cid, { number, start = '2026-01-01', end = '2026-12-31', premium = 240000, cars = [], insurer = 'Tokio Marine Seguradora', doc = SEG }) {
  const created = ts('2025-12-20');
  const id = Number(db.prepare(`INSERT INTO fleet_insurance_policies (company_id, scope, policy_number, insurer_name, insurer_doc, start_date, end_date, premium_cents, status, created_by, created_at, updated_at)
    VALUES (?, 'frota', ?, ?, ?, ?, ?, ?, 'ativa', 1, ?, ?)`).run(cid, number, insurer, doc, start, end, premium, created, created).lastInsertRowid);
  for (const c of cars) db.prepare('INSERT INTO fleet_insurance_policy_vehicles (policy_id, vehicle_id, added_by, added_at) VALUES (?, ?, 1, ?)').run(id, c, created);
  return id;
}
function entry(cid, { plate, description, amount = 24000, due = '2026-03-10', doc = OFI, name = 'Fornecedor', source = 'manual', sourceRef = null, audience = 'fornecedor', status = 'aberto' }) {
  const t = Math.floor(Date.now() / 1000);
  return Number(db.prepare(`INSERT INTO fin_entries (company_id, audience, doc, name, description, amount_cents, due_date, status, source, source_ref, plate, visible, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`).run(cid, audience, doc, name, description, amount, due, status, source, sourceRef, plate, t, t).lastInsertRowid);
}
const supplier = (vid, from = '2026-03-01', to = '2026-03-31') => rent.profitability(1, { from, to }).list.find((x) => x.id === vid).supplier_cents;
const sugIds = (opts = {}) => ap.paymentSuggestions(1, opts).map((x) => x.entry.id);
let P1, P2, E1, Egen;

// ------------------------------------------------------------------ reconhecimento e sem dupla contagem
test('parcela lançada à mão com a placa e "seguro" na descrição aparece como possível parcela da apólice vigente', () => {
  P1 = policy(1, { number: 'TM-2026-001', cars: [V.A, V.B] });
  Egen = entry(1, { plate: 'QAA1A11', description: 'Prêmio apólice TM-2026-001 parcela 1', source: 'seguro', sourceRef: `apolice:${P1}`, doc: SEG });
  db.prepare('UPDATE fleet_insurance_policies SET fin_entry_id = ? WHERE id = ?').run(Egen, P1);
  E1 = entry(1, { plate: 'QAA1A11', description: 'Parcela 2/10 seguro da frota', name: 'Corretora Boa' });
  const s = ap.paymentSuggestions(1).find((x) => x.entry.id === E1);
  assert.ok(s, 'sugerida');
  assert.equal(s.policy_id, P1);
  assert.equal(s.reason, 'vigencia');
  assert.equal(s.in_force, true);
  assert.ok(!sugIds().includes(Egen), 'a conta gerada pela apólice nunca é sugerida');
  // antes de ligar, conta como fornecedor com a placa (o sistema não supõe)
  assert.equal(supplier(V.A), 24000);
  // aparece na ficha do carro e na apólice
  const vc = cc.vehicleCost(1, gestor, V.A);
  assert.deepEqual(vc.policy_payments.suggestions.map((x) => x.entry.id), [E1]);
  const dv = ac.policyDivision(1, gestor, P1);
  assert.deepEqual(dv.payment_suggestions.map((x) => x.entry.id), [E1]);
  assert.equal(dv.payments.generated.id, Egen);
});

test('motivos: CNPJ da seguradora, número da apólice citado; fora da vigência sem número e sem texto de seguro não sugere', () => {
  const eCnpj = entry(1, { plate: 'QAA1A11', description: 'Boleto 3/10', doc: SEG, name: 'Tokio Marine' });
  const eNum = entry(1, { plate: 'QAA1A11', description: 'Pagamento ref TM-2026-001', due: '2027-02-10' }); // fora da vigência, mas cita o número
  const eFora = entry(1, { plate: 'QAA1A11', description: 'Seguro parcela', due: '2027-02-10' }); // fora da vigência e sem número
  const eOleo = entry(1, { plate: 'QAA1A11', description: 'Troca de óleo' });
  const eSem = entry(1, { plate: 'QNN4N44', description: 'Seguro do carro' }); // carro sem apólice
  const eMan = entry(1, { plate: 'QAA1A11', description: 'Seguro peça', source: 'manutencao' });
  const eCli = entry(1, { plate: 'QAA1A11', description: 'Seguro', audience: 'cliente', doc: '52998224725' });
  const eCan = entry(1, { plate: 'QAA1A11', description: 'Seguro', status: 'cancelado' });
  const all = ap.paymentSuggestions(1);
  const by = new Map(all.map((x) => [x.entry.id, x]));
  assert.equal(by.get(eCnpj)?.reason, 'cnpj');
  assert.equal(by.get(eNum)?.reason, 'numero');
  for (const e of [eFora, eOleo, eSem, eMan, eCli, eCan]) assert.ok(!by.has(e), `não sugere #${e}`);
  for (const e of [eCnpj, eNum, eFora, eOleo, eSem, eMan]) db.prepare("UPDATE fin_entries SET status = 'cancelado' WHERE id = ?").run(e); // limpa para os próximos
});

test('ligar (pessoa com Financeiro: editar + Frota: editar) tira da Rentabilidade, some da sugestão, fica auditado e não liga duas vezes', async () => {
  const r = await call(2, `/lancamentos/${E1}/apolice`, { policy_id: P1 });
  assert.equal(r.status, 200, await r.clone().text());
  const j = await r.json();
  assert.equal(j.payments.total_cents, 48000, 'conta gerada + parcela ligada');
  assert.equal(supplier(V.A), 0, 'parcela ligada não soma como fornecedor (o custo é a parte do carro na apólice)');
  const pr = rent.profitability(1, { from: '2026-03-01', to: '2026-03-31' }).list.find((x) => x.id === V.A);
  assert.ok(pr.insurance_policy_cents > 0, 'a parte da apólice continua no seguro do carro');
  assert.ok(!sugIds().includes(E1));
  const a = audits('frota.apolice_pagamento_ligado').at(-1);
  assert.equal(Number(a.entity_id), E1);
  assert.match(a.meta || a.data || JSON.stringify(a), /TM-2026-001/);
  // de novo = 409; ligar ao documento (149) também é recusado
  assert.equal((await call(2, `/lancamentos/${E1}/apolice`, { policy_id: P1 })).status, 409);
  const doc = Number(db.prepare("INSERT INTO fleet_vehicle_docs (company_id, vehicle_id, kind, number, amount_cents, valid_from, valid_to, status, created_at, updated_at) VALUES (1, ?, 'seguro', 'Z-1', 1000, '2020-01-01', '2020-12-31', 'ativo', 0, 0)").run(V.A).lastInsertRowid);
  assert.throws(() => cc.linkEntry(1, gestor, doc, { entry_id: E1 }), (e) => e.code === 'JA_LIGADO_APOLICE');
  assert.ok(!cc.vehicleCost(1, gestor, V.A).suspects.some((x) => x.id === E1), 'parcela ligada não é "possível pagamento do documento"');
  // ficha mostra a parcela ligada; Financeiro recebe o campo para o selo
  const vc = cc.vehicleCost(1, gestor, V.A);
  assert.deepEqual(vc.policy_payments.linked.map((x) => x.id), [E1]);
  assert.equal(db.prepare('SELECT insurance_policy_id FROM fin_entries WHERE id = ?').pluck().get(E1), P1);
});

test('soma dos pagamentos maior que o prêmio só sinaliza', () => {
  const pol = db.prepare('SELECT * FROM fleet_insurance_policies WHERE id = ?').get(P1);
  const big = entry(1, { plate: 'QAA1A11', description: 'Seguro parcela extra', amount: 300000 });
  ap.linkPaymentToPolicy(1, gestor, big, { policy_id: P1 });
  const pp = ap.policyPayments(1, pol);
  assert.ok(pp.over_cents > 0);
  assert.match(pp.flag, /passam do prêmio/);
  ap.unlinkPaymentFromPolicy(1, gestor, big, { reason: 'lançado errado' });
  db.prepare("UPDATE fin_entries SET status = 'cancelado' WHERE id = ?").run(big);
});

test('recusas: conta gerada pela apólice, origem própria, sem placa, apólice que não cobre o carro', () => {
  assert.throws(() => ap.linkPaymentToPolicy(1, gestor, Egen, { policy_id: P1 }), (e) => e.code === 'ORIGEM');
  const man = entry(1, { plate: 'QAA1A11', description: 'Seguro', source: 'manutencao' });
  assert.throws(() => ap.linkPaymentToPolicy(1, gestor, man, { policy_id: P1 }), (e) => e.code === 'ORIGEM');
  const semPlaca = entry(1, { plate: null, description: 'Seguro frota' });
  assert.throws(() => ap.linkPaymentToPolicy(1, gestor, semPlaca, { policy_id: P1 }), (e) => e.code === 'SEM_PLACA');
  const eC = entry(1, { plate: 'QCC3C33', description: 'Seguro' });
  assert.throws(() => ap.linkPaymentToPolicy(1, gestor, eC, { policy_id: P1 }), (e) => e.code === 'NAO_COBRE');
  db.prepare("UPDATE fin_entries SET status = 'cancelado' WHERE id IN (?, ?, ?)").run(man, semPlaca, eC);
});

test('desligar exige motivo, fica auditado e o lançamento volta a contar', async () => {
  assert.equal((await call(2, `/lancamentos/${E1}/apolice/desligar`, { reason: 'x' })).status, 400);
  const r = await call(2, `/lancamentos/${E1}/apolice/desligar`, { reason: 'era outra coisa' });
  assert.equal(r.status, 200);
  assert.equal(supplier(V.A), 24000);
  assert.ok(audits('frota.apolice_pagamento_desligado').some((a) => Number(a.entity_id) === E1));
  assert.ok(sugIds().includes(E1), 'volta a ser sugerida');
});

// ------------------------------------------------------------------ permissões, Lion, empresas, escopo
test('permissões: sem Financeiro: ver = 403 na lista; sem Financeiro: editar não liga; Lion nunca', async () => {
  assert.equal((await call(4, '/apolices/pagamentos-sugeridos')).status, 403);
  assert.equal((await call(3, '/apolices/pagamentos-sugeridos')).status, 200);
  assert.equal((await call(3, `/lancamentos/${E1}/apolice`, { policy_id: P1 })).status, 403);
  assert.equal((await call(4, `/lancamentos/${E1}/apolice`, { policy_id: P1 })).status, 403);
  assert.throws(() => ap.linkPaymentToPolicy(1, lion, E1, { policy_id: P1 }), perms.PermissionError);
  assert.throws(() => ap.generalPaymentSuggestions(1, lion), perms.PermissionError);
  assert.throws(() => ap.generalDuplicates(1, lion), perms.PermissionError);
  assert.ok(perms.HUMAN_ONLY.has('financeiro.editar'));
  assert.equal(db.prepare('SELECT insurance_policy_id FROM fin_entries WHERE id = ?').pluck().get(E1), null, 'nada ligado');
  // quem não vê o Financeiro não recebe as parcelas na ficha
  assert.equal(cc.vehicleCost(1, U(9, 'agent', 1, '["frota.editar"]'), V.A).policy_payments, null);
});

test('isolamento entre empresas: outra empresa não vê nem liga; apólice de outra empresa = 404', async () => {
  const P2x = policy(2, { number: 'OUT-1', cars: [V.Z] });
  P2 = P2x;
  const ez = entry(2, { plate: 'QZZ9Z99', description: 'Seguro parcela' });
  const r = await (await call(5, '/apolices/pagamentos-sugeridos')).json();
  assert.deepEqual(r.list.map((x) => x.entry.id), [ez]);
  assert.equal((await call(5, `/lancamentos/${E1}/apolice`, { policy_id: P1 })).status, 404);
  assert.equal((await call(5, `/lancamentos/${E1}/apolice/desligar`, { reason: 'tentativa' })).status, 404);
  assert.equal((await call(2, `/lancamentos/${E1}/apolice`, { policy_id: P2x })).status, 404);
  assert.equal((await call(2, `/lancamentos/${ez}/apolice`, { policy_id: P1 })).status, 404);
  const mine = await (await call(2, '/apolices/pagamentos-sugeridos')).json();
  assert.ok(!mine.list.some((x) => x.entry.id === ez));
});

test('escopo de unidade: o restrito não vê nem liga parcela de carro de outra unidade', async () => {
  const eB = entry(1, { plate: 'QBB2B22', description: 'Seguro parcela 4' });
  const all = await (await call(2, '/apolices/pagamentos-sugeridos')).json();
  assert.ok(all.list.some((x) => x.entry.id === eB));
  const mine = await (await call(6, '/apolices/pagamentos-sugeridos')).json();
  assert.ok(!mine.list.some((x) => x.entry.id === eB), 'carro da outra unidade fica de fora');
  assert.ok(mine.list.some((x) => x.entry.id === E1));
  assert.equal((await call(6, `/lancamentos/${eB}/apolice`, { policy_id: P1 })).status, 404);
  assert.equal((await call(6, `/lancamentos/${E1}/apolice`, { policy_id: P1 })).status, 200);
  ap.unlinkPaymentFromPolicy(1, gestor, E1, { reason: 'volta para o teste' });
});

// ------------------------------------------------------------------ lista geral de duplicados (Documentos e chaves)
test('lista geral de documentos duplicados com apólice: todos os carros, escopo de unidade, empresas isoladas, some ao ligar', async () => {
  const dA = Number(db.prepare("INSERT INTO fleet_vehicle_docs (company_id, vehicle_id, kind, number, amount_cents, valid_from, valid_to, status, created_at, updated_at) VALUES (1, ?, 'seguro', 'TM-2026-001', 120000, '2026-01-01', '2026-12-31', 'ativo', 0, 0)").run(V.A).lastInsertRowid);
  const dB = Number(db.prepare("INSERT INTO fleet_vehicle_docs (company_id, vehicle_id, kind, number, amount_cents, valid_from, valid_to, status, created_at, updated_at) VALUES (1, ?, 'seguro', 'XYZ', 120000, '2026-02-01', '2026-12-31', 'ativo', 0, 0)").run(V.B).lastInsertRowid);
  const dN = Number(db.prepare("INSERT INTO fleet_vehicle_docs (company_id, vehicle_id, kind, number, amount_cents, valid_from, valid_to, status, created_at, updated_at) VALUES (1, ?, 'seguro', 'N-1', 50000, '2026-01-01', '2026-12-31', 'ativo', 0, 0)").run(V.N).lastInsertRowid);
  db.prepare("INSERT INTO fleet_vehicle_docs (company_id, vehicle_id, kind, number, amount_cents, valid_from, valid_to, status, created_at, updated_at) VALUES (2, ?, 'seguro', 'OUT-1', 9000, '2026-01-01', '2026-12-31', 'ativo', 0, 0)").run(V.Z);
  const all = await (await call(4, '/apolices/duplicados')).json(); // Frota: ver basta para ver a lista
  assert.deepEqual(all.list.map((x) => x.doc_id).sort((a, b) => a - b), [dA, dB]);
  assert.equal(all.can_link, false);
  const a = all.list.find((x) => x.doc_id === dA);
  assert.equal(a.reason, 'numero');
  assert.equal(a.plate, 'QAA1A11');
  assert.equal(a.policy_number, 'TM-2026-001');
  assert.ok(!all.list.some((x) => x.doc_id === dN), 'carro sem apólice não é duplicado');
  // a mesma detecção da ficha
  assert.deepEqual(cc.vehicleCost(1, gestor, V.A).policy_duplicates.map((x) => x.doc_id), all.list.filter((x) => x.vehicle_id === V.A).map((x) => x.doc_id));
  const r6 = await (await call(6, '/apolices/duplicados')).json();
  assert.deepEqual(r6.list.map((x) => x.doc_id), [dA], 'restrito: só a unidade dele');
  const r5 = await (await call(5, '/apolices/duplicados')).json();
  assert.equal(r5.list.length, 1);
  assert.ok(![dA, dB].includes(r5.list[0].doc_id), 'outra empresa vê só os dela');
  // liga pela rota da 150 → sai da lista
  assert.equal((await call(2, `/documentos/${dA}/apolice`, { policy_id: P1 })).status, 200);
  const after2 = await (await call(2, '/apolices/duplicados')).json();
  assert.deepEqual(after2.list.map((x) => x.doc_id), [dB]);
  assert.equal(after2.can_link, true);
  assert.equal((await call(1, '/apolices/duplicados')).status, 200);
});
