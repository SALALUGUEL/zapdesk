// Frente 149 — Frota/Finanças: seguro e IPVA como custo do carro, a partir dos documentos do veículo (P-57).
// Rateio pela vigência, exercício do IPVA, documento sem vigência (sinalizado), o MESMO cálculo na Rentabilidade, no TCO
// da ficha, no TCO do BI e na Precificação, sem contar em dobro (conta a pagar ligada ao documento; custo fixo antigo só
// gera aviso), isolamento entre empresas, escopo de unidade, permissões, auditoria e o Lion de fora. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f149-'));

let db, g, cd, cc, rent, des, orc, px, perms, catalog, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const gestor = U(2, 'agent', 1, '["frota.editar","financeiro.ver","financeiro.editar","painel.ver","relatorios.ver","precos.ver"]');
const frotista = U(3, 'agent', 1, '["frota.editar"]');
const atendente = U(4); // padrão: só vê a frota
const outra = U(5, 'admin', 2);
const restrito = U(6, 'agent', 1, '["frota.editar","financeiro.ver","financeiro.editar"]');
const lion = { type: 'lion' };
const CNPJ = '11222333000181';
let vA, vB, vC, u1, u2, catId;
const nowS = () => Math.floor(Date.now() / 1000);
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  g = await import('../src/frota/gestao.js');
  cd = await import('../src/frota/custos-documentos.js');
  cc = await import('../src/frota/custo-carro.js');
  rent = await import('../src/frota/rentabilidade.js');
  des = await import('../src/frota/desmobilizacao.js');
  orc = await import('../src/orcamento.js');
  px = await import('../src/precificacao.js');
  perms = await import('../src/core/permissions.js');
  catalog = await import('../src/lion/catalog.js');
  await import('../src/bi-gerencial.js');
  const { runMigrations } = await import('../src/core/migrate.js');
  runMigrations();
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  catalog.seedCompany(2);
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2], [6, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `f149u${id}`, c);
  u1 = Number(db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Cuiabá', 1, 0, 0)").run().lastInsertRowid);
  u2 = Number(db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Várzea Grande', 1, 0, 0)").run().lastInsertRowid);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (6, 1, 1, 0)').run();
  db.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (6, ?)').run(u1);
  const ins = db.prepare(`INSERT INTO fleet_vehicles (company_id, plate, brand, model, category, status, unit_id, purchase_cents, purchase_date, market_cents, market_date, market_source, fixed_monthly_cents, created_at, updated_at)
    VALUES (?, ?, 'Fiat', 'Mobi', 'Popular', 'disponivel', ?, 6000000, '2025-01-01', 5000000, '2026-12-01', 'FIPE', ?, 0, 0)`);
  vA = Number(ins.run(1, 'QAA1A11', u1, 50000).lastInsertRowid); // custo fixo antigo R$ 500 (pode conter seguro/IPVA)
  vB = Number(ins.run(1, 'QBB2B22', u2, 30000).lastInsertRowid);
  vC = Number(ins.run(2, 'ZZZ9Z99', null, 0).lastInsertRowid); // outra empresa
  catId = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get().id;

  const express = (await import('express')).default;
  const { frotaRouter } = await import('../src/frota/routes.js');
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: gestor.user, 3: frotista.user, 4: atendente.user, 5: outra.user, 6: restrito.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/frota', frotaRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/frota`;
});
after(() => server?.close());
const call = (user, url, body) => fetch(base + url, { method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined, headers: { 'x-user': String(user), ...(body ? { 'content-type': 'application/json' } : {}) } });
const audits = (action) => db.prepare('SELECT * FROM audit_log WHERE company_id = 1 AND action = ?').all(action);
const supplier = (plate, cents, description = 'Serviço') => Number(db.prepare(`INSERT INTO fin_entries (company_id, audience, doc, name, description, amount_cents, due_date, status, plate, source, created_at, updated_at)
  VALUES (1, 'fornecedor', ?, 'Fornecedor', ?, ?, '2026-03-10', 'aberto', ?, 'manual', ?, ?)`).run(CNPJ, description, cents, plate, nowS(), nowS()).lastInsertRowid);
const prof = (from, to, vid) => rent.profitability(1, { from, to }).list.find((x) => x.id === vid);

// ------------------------------------------------------------------ cálculo puro
test('rateio pela vigência: apólice anual de R$ 3.600 = R$ 300 por mês; mês parcial pelos dias; soma exata na vigência', () => {
  const ano = { kind: 'seguro', amount_cents: 360000, valid_from: '2026-01-01', valid_to: '2026-12-31' };
  assert.equal(cd.docShare(ano, '2026-01-01', '2026-01-31'), 30000);
  assert.equal(cd.docShare(ano, '2026-02-01', '2026-02-28'), 30000, 'fevereiro (28 dias) também é 1/12');
  assert.equal(cd.docShare(ano, '2026-01-01', '2026-01-15'), Math.round(30000 * 15 / 31));
  assert.equal(cd.docShare(ano, '2025-01-01', '2025-12-31'), 0, 'fora da vigência não entra');
  assert.equal(cd.docShare(ano, '2020-01-01', '2030-12-31'), 360000);
  assert.equal(cd.docMonthly(ano), 30000);
  const quebrada = { kind: 'seguro', amount_cents: 360000, valid_from: '2026-03-15', valid_to: '2027-03-14' };
  assert.equal(cd.docShare(quebrada, '2026-04-01', '2026-04-30'), 30000);
  let soma = 0;
  for (let m = 0; m < 13; m += 1) { const d = new Date(Date.UTC(2026, 2 + m, 1)); const a = d.toISOString().slice(0, 10); const e = new Date(Date.UTC(2026, 3 + m, 0)).toISOString().slice(0, 10); soma += cd.docShare(quebrada, a, e); }
  assert.ok(Math.abs(soma - 360000) <= 13, `soma dos meses ≈ valor (arredondamento por mês): ${soma}`);
  assert.equal(cd.docPeriod(quebrada).basis, 'vigencia');
  assert.equal(cd.monthUnits('2026-01-01', '2026-12-31'), 12);
});

test('exercício do IPVA: rateado nos 12 meses do ano; cadastro exige valor e exercício (ou vigência)', () => {
  assert.throws(() => g.addDoc(1, frotista, vA, { kind: 'ipva', due_date: '2026-03-31', exercise_year: 2026 }), { code: 'VALOR_OBRIGATORIO' });
  assert.throws(() => g.addDoc(1, frotista, vA, { kind: 'ipva', due_date: '2026-03-31', amount: '1200' }), { code: 'VIGENCIA_OBRIGATORIA' });
  assert.throws(() => g.addDoc(1, frotista, vA, { kind: 'ipva', amount: '1200', exercise_year: 'xx', due_date: '2026-03-31' }), { code: 'EXERCICIO_INVALIDO' });
  const r = g.addDoc(1, frotista, vA, { kind: 'ipva', number: 'IPVA-26', due_date: '2026-03-31', amount: '1.200,00', exercise_year: '2026' });
  const d = r.list.find((x) => x.id === r.created_id);
  assert.deepEqual([d.valid_from, d.valid_to, d.exercise_year, d.monthly_cents, d.cost_basis], ['2026-01-01', '2026-12-31', 2026, 10000, 'exercicio']);
  assert.equal(prof('2026-02-01', '2026-02-28', vA).vehicle_taxes_cents, 10000);
  assert.equal(prof('2026-01-01', '2026-06-30', vA).vehicle_taxes_cents, 60000);
  assert.ok(audits('frota.documento').some((a) => JSON.parse(a.detail).exercicio === 2026));
});

test('seguro: valor e vigência (início e fim) obrigatórios; vigência inválida recusada', () => {
  assert.throws(() => g.addDoc(1, frotista, vA, { kind: 'seguro', due_date: '2026-12-31', valid_from: '2026-01-01', valid_to: '2026-12-31' }), { code: 'VALOR_OBRIGATORIO' });
  assert.throws(() => g.addDoc(1, frotista, vA, { kind: 'seguro', due_date: '2026-12-31', amount: '3600' }), { code: 'VIGENCIA_OBRIGATORIA' });
  assert.throws(() => g.addDoc(1, frotista, vA, { kind: 'seguro', due_date: '2026-12-31', amount: '3600', valid_from: '2026-01-01' }), { code: 'VIGENCIA_INCOMPLETA' });
  assert.throws(() => g.addDoc(1, frotista, vA, { kind: 'seguro', due_date: '2026-12-31', amount: '3600', valid_from: '2026-12-31', valid_to: '2026-01-01' }), { code: 'VIGENCIA_INVALIDA' });
  const r = g.addDoc(1, frotista, vA, { kind: 'seguro', number: 'AP-1', due_date: '2026-12-31', amount: '3.600,00', valid_from: '2026-01-01', valid_to: '2026-12-31' });
  assert.equal(r.list.find((x) => x.id === r.created_id).monthly_cents, 30000);
  assert.equal(prof('2026-03-01', '2026-03-31', vA).insurance_cents, 30000);
  // outros tipos (tacógrafo, GNV…) continuam como antes e não viram custo
  const t = g.addDoc(1, frotista, vA, { kind: 'tacografo', due_date: '2027-01-01', amount: '100' });
  assert.equal(t.list.find((x) => x.id === t.created_id).cost_kind, undefined);
});

test('documento sem vigência: o valor inteiro entra no mês da data do documento, sinalizado', () => {
  db.prepare("INSERT INTO fleet_vehicle_docs (company_id, vehicle_id, kind, issued_date, amount_cents, status, created_at, updated_at) VALUES (1, ?, 'crlv', '2026-05-10', 15000, 'ativo', 0, 0)").run(vB);
  assert.equal(prof('2026-05-01', '2026-05-31', vB).vehicle_taxes_cents, 15000);
  assert.equal(prof('2026-06-01', '2026-06-30', vB).vehicle_taxes_cents, 0);
  const p = cd.docPeriod({ kind: 'crlv', issued_date: '2026-05-10' });
  assert.equal(p.basis, 'sem_vigencia');
  assert.match(p.flag, /mês de 05\/2026/);
  const c = cc.vehicleCost(1, gestor, vB);
  assert.equal(c.docs[0].basis, 'sem_vigencia');
  assert.ok(c.docs[0].flag);
  // documento cancelado não entra
  const id = Number(db.prepare("INSERT INTO fleet_vehicle_docs (company_id, vehicle_id, kind, issued_date, amount_cents, status, created_at, updated_at) VALUES (1, ?, 'ipva', '2026-05-10', 99900, 'cancelado', 0, 0)").run(vB).lastInsertRowid);
  assert.equal(prof('2026-05-01', '2026-05-31', vB).vehicle_taxes_cents, 15000);
  assert.ok(!cc.vehicleCost(1, gestor, vB).docs.some((d) => d.id === id));
});

// ------------------------------------------------------------------ os três lugares
test('mesmo cálculo: Rentabilidade = TCO da ficha = TCO do BI = função única; Precificação usa a mesma parte', () => {
  const t = des.tco(1, gestor, vA, { series: false });
  const unico = cd.docCostsByVehicle(1, t.from, t.to).get(vA);
  const pr = prof(t.from, t.to, vA);
  assert.equal(t.breakdown.seguro, unico.seguro_cents);
  assert.equal(t.breakdown.impostos, unico.impostos_cents);
  assert.equal(pr.insurance_cents, unico.seguro_cents);
  assert.equal(pr.vehicle_taxes_cents, unico.impostos_cents);
  assert.ok(unico.seguro_cents > 0 && unico.impostos_cents > 0);
  const r = orc.runReport(1, gestor, 'tco_frota', { from: '2026-01-01', to: '2026-03-31' });
  const col = (label) => r.columns.findIndex((c) => (c.label || c[0] || c) === label);
  const row = r.rows.find((x) => x[0] === 'QAA1A11');
  assert.equal(row[col('Seguro (documentos do carro)')], unico.seguro_cents);
  assert.equal(row[col('IPVA e licenciamento (documentos do carro)')], unico.impostos_cents);
  assert.ok(r.columns.every((c) => !/informativo/i.test(c.label || c[0] || c)), 'sem "(informativo)" nas colunas');
  assert.equal(row[col('Custos de operação')], t.operating_cents);
  assert.match(r.note, /documentos do carro/);
  // Precificação: parte "Seguro" = soma do seguro na janela ÷ dias-carro × 30 (mesma rentabilidade)
  const a = px.categoryDetail(1, gestor, catId);
  const w = a.cost.window_days;
  const list = rent.profitability(1, { from: addDays(today(), -(w - 1)), to: today() }).list.filter((v) => [vA, vB].includes(v.id) && v.active_days > 0);
  const act = list.reduce((s, v) => s + v.active_days, 0);
  const exp = Math.round(list.reduce((s, v) => s + v.insurance_cents, 0) / act * 30);
  assert.equal(a.cost.parts.find((p) => p.key === 'insurance_cents').cents, exp);
  assert.ok(a.cost.parts.find((p) => p.key === 'vehicle_taxes_cents'));
  assert.match(a.cost.parts.find((p) => p.key === 'fixed_cents').label, /parcela, rastreador e outros/);
  // P-63 (decisão do dono): pneus também entram no custo da precificação, com o mesmo valor da Rentabilidade
  const pneus = a.cost.parts.find((p) => p.key === 'tires_cents');
  assert.ok(pneus, 'parte Pneus na precificação');
  assert.equal(pneus.cents, Math.round(list.reduce((s, v) => s + v.tires_cents, 0) / act * 30));
});

// ------------------------------------------------------------------ sem dupla contagem
test('sem dupla contagem: conta a pagar ligada ao documento é o pagamento dele (não soma de novo)', () => {
  const seguro = db.prepare("SELECT id FROM fleet_vehicle_docs WHERE vehicle_id = ? AND kind = 'seguro' AND status = 'ativo'").pluck().get(vA);
  const e = supplier('QAA1A11', 360000, 'Seguro anual QAA1A11 (apólice AP-1)');
  const antes = prof('2026-03-01', '2026-03-31', vA);
  assert.equal(antes.supplier_cents, 360000, 'sem ligação, conta como pagamento a fornecedor com a placa');
  assert.ok(cc.vehicleCost(1, gestor, vA).suspects.some((x) => x.id === e), 'aparece como possível pagamento do documento');
  cc.linkEntry(1, gestor, seguro, { entry_id: e });
  const depois = prof('2026-03-01', '2026-03-31', vA);
  assert.equal(depois.supplier_cents, 0);
  assert.equal(depois.insurance_cents, 30000, 'o custo é o do documento, rateado');
  assert.equal(depois.costs_cents, antes.costs_cents - 360000);
  const c = cc.vehicleCost(1, gestor, vA);
  assert.ok(!c.suspects.some((x) => x.id === e));
  assert.equal(c.docs.find((d) => d.id === seguro).paid_linked_cents, 360000);
  assert.throws(() => cc.linkEntry(1, gestor, seguro, { entry_id: e }), { code: 'JA_LIGADO' });
  // outra placa, a receber, origem própria: recusados
  assert.throws(() => cc.linkEntry(1, gestor, seguro, { entry_id: supplier('QBB2B22', 100) }), { code: 'OUTRA_PLACA' });
  const rec = Number(db.prepare("INSERT INTO fin_entries (company_id, audience, doc, description, amount_cents, status, plate, source, created_at, updated_at) VALUES (1, 'cliente', '52998224725', 'Locação', 100, 'aberto', 'QAA1A11', 'manual', 0, 0)").run().lastInsertRowid);
  assert.throws(() => cc.linkEntry(1, gestor, seguro, { entry_id: rec }), { code: 'SO_A_PAGAR' });
  // desligar exige motivo e volta a contar
  assert.throws(() => cc.unlinkEntry(1, gestor, seguro, e, {}), { code: 'MOTIVO' });
  cc.unlinkEntry(1, gestor, seguro, e, { reason: 'Ligado por engano' });
  assert.equal(prof('2026-03-01', '2026-03-31', vA).supplier_cents, 360000);
  cc.linkEntry(1, gestor, seguro, { entry_id: e });
  assert.equal(audits('frota.documento_pagamento_ligado').length, 2);
  assert.equal(audits('frota.documento_pagamento_desligado').length, 1);
});

test('conta a pagar gerada pelo documento: em aberto, com a placa, ligada, fora da Rentabilidade; só humano com financeiro.editar', () => {
  const ipva = db.prepare("SELECT id FROM fleet_vehicle_docs WHERE vehicle_id = ? AND kind = 'ipva' AND status = 'ativo'").pluck().get(vA);
  assert.throws(() => cc.createDocPayable(1, frotista, ipva, { doc: CNPJ }), { status: 403 }); // sem financeiro.editar
  assert.throws(() => cc.createDocPayable(1, lion, ipva, { doc: CNPJ }), { status: 403 });
  assert.throws(() => cc.createDocPayable(1, gestor, ipva, {}), { code: 'DOC_INVALIDO' });
  const before = prof('2026-01-01', '2026-12-20', vA);
  const r = cc.createDocPayable(1, gestor, ipva, { doc: CNPJ, name: 'Sefaz-MT', due_date: '2026-03-31' });
  const e = db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(r.fin_entry_id);
  assert.deepEqual([e.audience, e.status, e.plate, e.source, e.vehicle_doc_id, e.amount_cents], ['fornecedor', 'aberto', 'QAA1A11', 'frota_doc', ipva, 120000]);
  const after2 = prof('2026-01-01', '2026-12-20', vA);
  assert.equal(after2.supplier_cents, before.supplier_cents, 'a conta do documento não soma de novo');
  assert.equal(after2.costs_cents, before.costs_cents);
  assert.throws(() => cc.unlinkEntry(1, gestor, ipva, e.id, { reason: 'teste de desligar' }), { code: 'GERADO_PELO_DOCUMENTO' });
  const r2 = cc.createDocPayable(1, gestor, ipva, { doc: CNPJ, amount: '100,00' }); // segunda parcela
  assert.match(db.prepare('SELECT description FROM fin_entries WHERE id = ?').pluck().get(r2.fin_entry_id), /parcela 2/);
  assert.match(r2.warning, /mais que o valor do documento/);
  assert.equal(audits('frota.documento_conta_pagar').length, 2);
  assert.ok(audits('financeiro.lancamento').length >= 2, 'lançamento auditado no Financeiro');
});

test('custo fixo antigo só gera aviso: valores não mudam; "Já revisei" auditado some o aviso', () => {
  const p0 = prof('2026-03-01', '2026-03-31', vA);
  assert.equal(p0.fixed_cents, Math.round(50000 * 31 / 30), 'o custo fixo gravado continua contando (nenhum dado alterado)');
  let l = cc.reviewList(1, gestor);
  assert.match(l.text, /Revise o custo fixo mensal: seguro e IPVA agora vêm dos documentos do carro/);
  assert.ok(l.list.some((x) => x.vehicle_id === vA));
  assert.ok(l.list.some((x) => x.vehicle_id === vB), 'B tem custo fixo e CRLV com valor');
  assert.equal(cc.vehicleCost(1, gestor, vA).review.needed, true);
  assert.throws(() => cc.confirmReview(1, atendente, vA), { status: 403 });
  assert.throws(() => cc.confirmReview(1, lion, vA), { status: 403 });
  const c = cc.confirmReview(1, frotista, vA, { note: 'Tirei seguro e IPVA do custo fixo' });
  assert.equal(c.review.needed, false);
  assert.equal(c.review.reviewed_by_name, 'U3');
  assert.equal(db.prepare('SELECT fixed_monthly_cents FROM fleet_vehicles WHERE id = ?').pluck().get(vA), 50000, 'o valor não muda sozinho');
  assert.throws(() => cc.confirmReview(1, frotista, vA), { code: 'JA_REVISADO' });
  l = cc.reviewList(1, gestor);
  assert.ok(!l.list.some((x) => x.vehicle_id === vA));
  const a = audits('frota.custo_fixo_revisado');
  assert.equal(a.length, 1);
  assert.equal(JSON.parse(a[0].detail).custo_fixo_cents, 50000);
});

// ------------------------------------------------------------------ isolamento, escopo, permissões, Lion
test('isolamento entre empresas: documento, carro e lançamento de outra empresa = 404; cálculo separado', () => {
  db.prepare("INSERT INTO fleet_vehicle_docs (company_id, vehicle_id, kind, amount_cents, valid_from, valid_to, status, created_at, updated_at) VALUES (2, ?, 'seguro', 999900, '2026-01-01', '2026-12-31', 'ativo', 0, 0)").run(vC);
  const docC = db.prepare('SELECT id FROM fleet_vehicle_docs WHERE vehicle_id = ?').pluck().get(vC);
  assert.throws(() => cc.vehicleCost(1, gestor, vC), { status: 404 });
  assert.throws(() => cc.vehicleCost(2, outra, vA), { status: 404 });
  assert.throws(() => cc.createDocPayable(1, gestor, docC, { doc: CNPJ }), { status: 404 });
  const seguroA = db.prepare("SELECT id FROM fleet_vehicle_docs WHERE vehicle_id = ? AND kind = 'seguro'").pluck().get(vA);
  assert.throws(() => cc.linkEntry(2, outra, seguroA, { entry_id: 1 }), { status: 404 });
  const e2 = Number(db.prepare("INSERT INTO fin_entries (company_id, audience, doc, description, amount_cents, status, plate, source, created_at, updated_at) VALUES (2, 'fornecedor', ?, 'Seguro', 100, 'aberto', 'QAA1A11', 'manual', 0, 0)").run(CNPJ).lastInsertRowid);
  assert.throws(() => cc.linkEntry(1, gestor, seguroA, { entry_id: e2 }), { status: 404 });
  assert.ok(!cd.docCostsByVehicle(1, '2026-01-01', '2026-12-31').has(vC));
  assert.ok(!cd.docCostsByVehicle(2, '2026-01-01', '2026-12-31').has(vA));
  assert.ok(!cc.reviewList(2, outra).list.some((x) => x.vehicle_id === vA));
});

test('escopo de unidade: restrito à unidade 1 não vê nem mexe no carro da unidade 2', () => {
  const crlvB = db.prepare("SELECT id FROM fleet_vehicle_docs WHERE vehicle_id = ? AND kind = 'crlv'").pluck().get(vB);
  assert.throws(() => cc.vehicleCost(1, restrito, vB), { status: 404 });
  assert.throws(() => cc.confirmReview(1, restrito, vB), { status: 404 });
  assert.throws(() => cc.createDocPayable(1, restrito, crlvB, { doc: CNPJ }), { status: 404 });
  assert.ok(!cc.reviewList(1, restrito).list.some((x) => x.vehicle_id === vB));
  assert.ok(cc.vehicleCost(1, restrito, vA));
});

test('permissões e Lion: ver = frota.ver; revisar = frota.editar; ligar/gerar conta = financeiro.editar (HUMAN_ONLY); Lion nunca', () => {
  const seguroA = db.prepare("SELECT id FROM fleet_vehicle_docs WHERE vehicle_id = ? AND kind = 'seguro'").pluck().get(vA);
  const c = cc.vehicleCost(1, atendente, vA);
  assert.equal(c.can_see_fin, false);
  assert.deepEqual(c.suspects, [], 'sem financeiro.ver não vê lançamentos');
  assert.ok(c.docs.every((d) => d.payments.length === 0));
  assert.throws(() => cc.linkEntry(1, atendente, seguroA, { entry_id: 1 }), { status: 403 });
  assert.throws(() => cc.linkEntry(1, frotista, seguroA, { entry_id: 1 }), { status: 403 });
  for (const fn of [() => cc.vehicleCost(1, lion, vA), () => cc.reviewList(1, lion), () => cc.linkEntry(1, lion, seguroA, { entry_id: 1 }), () => cc.unlinkEntry(1, lion, seguroA, 1, { reason: 'qualquer' })]) assert.throws(fn, { status: 403 });
  assert.ok(perms.HUMAN_ONLY.has('financeiro.editar'));
  assert.equal(perms.can(lion, 'financeiro.editar'), false);
  assert.equal(perms.can(lion, 'frota.editar'), false);
});

test('rotas HTTP: revisar lista, ficha, conta a pagar (403 sem financeiro.editar, 404 de outra empresa)', async () => {
  let r = await call(4, '/custo-fixo/revisar');
  assert.equal(r.status, 200);
  assert.ok((await r.json()).list.some((x) => x.vehicle_id === vB));
  r = await call(4, `/veiculos/${vA}/custo-documentos`);
  assert.equal(r.status, 200);
  r = await call(5, `/veiculos/${vA}/custo-documentos`);
  assert.equal(r.status, 404);
  r = await call(6, `/veiculos/${vB}/custo-documentos`);
  assert.equal(r.status, 404);
  const crlvB = db.prepare("SELECT id FROM fleet_vehicle_docs WHERE vehicle_id = ? AND kind = 'crlv'").pluck().get(vB);
  r = await call(3, `/documentos/${crlvB}/conta-pagar`, { doc: CNPJ });
  assert.equal(r.status, 403);
  r = await call(5, `/documentos/${crlvB}/conta-pagar`, { doc: CNPJ });
  assert.equal(r.status, 404);
  r = await call(2, `/documentos/${crlvB}/conta-pagar`, { doc: CNPJ, due_date: '2026-05-31' });
  assert.equal(r.status, 200);
  r = await call(4, `/veiculos/${vB}/custo-fixo/revisado`, {});
  assert.equal(r.status, 403);
  r = await call(3, `/veiculos/${vB}/custo-fixo/revisado`, {});
  assert.equal(r.status, 200);
  assert.equal((await r.json()).review.needed, false);
});
