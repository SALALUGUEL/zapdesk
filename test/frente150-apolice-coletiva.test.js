// Frente 150 — Frota: apólice coletiva DIVIDIDA AUTOMATICAMENTE entre os carros (P-64).
// Divisão igual entre os carros, carro que entra/sai no meio da vigência, apólice de frota sem lista, apólice cancelada,
// soma das partes = prêmio (arredondamento determinístico), sem dupla contagem (conta a pagar do prêmio e documento
// ligado), o mesmo valor na Rentabilidade, TCO, BI e Precificação, isolamento entre empresas, escopo de unidade,
// permissões, auditoria e o Lion de fora. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f150-'));

let db, cd, dv, ac, cc, rent, des, orc, px, sin, perms, catalog, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const gestor = U(2, 'agent', 1, '["frota.editar","sinistros.ver","sinistros.editar","financeiro.ver","financeiro.editar","painel.ver","relatorios.ver","precos.ver"]');
const frotista = U(3, 'agent', 1, '["frota.editar"]'); // liga documento, mas não vê a apólice (sinistros.ver)
const atendente = U(4); // padrão: só vê a frota
const outra = U(5, 'admin', 2);
const restrito = U(6, 'agent', 1, '["frota.editar","sinistros.ver"]');
const lion = { type: 'lion' };
const CNPJ = '11222333000181';
let u1, u2, catId;
const V = {};
const nowS = () => Math.floor(Date.now() / 1000);
const ts = (iso) => Math.floor(Date.parse(`${iso}T15:00:00Z`) / 1000); // 11h em Cuiabá do mesmo dia
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  cd = await import('../src/frota/custos-documentos.js');
  dv = await import('../src/frota/apolice-divisao.js');
  ac = await import('../src/frota/apolice-coletiva.js');
  cc = await import('../src/frota/custo-carro.js');
  rent = await import('../src/frota/rentabilidade.js');
  des = await import('../src/frota/desmobilizacao.js');
  orc = await import('../src/orcamento.js');
  px = await import('../src/precificacao.js');
  sin = await import('../src/frota/sinistros.js');
  perms = await import('../src/core/permissions.js');
  catalog = await import('../src/lion/catalog.js');
  await import('../src/bi-gerencial.js');
  const { runMigrations } = await import('../src/core/migrate.js');
  runMigrations();
  for (const [id, name] of [[2, 'Outra'], [3, 'Terceira']]) { db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (?, ?, ?, 0)").run(id, name, name.toLowerCase()); catalog.seedCompany(id); }
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2], [6, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `f150u${id}`, c);
  u1 = Number(db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Cuiabá', 1, 0, 0)").run().lastInsertRowid);
  u2 = Number(db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Várzea Grande', 1, 0, 0)").run().lastInsertRowid);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (6, 1, 1, 0)').run();
  db.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (6, ?)').run(u1);
  const ins = db.prepare(`INSERT INTO fleet_vehicles (company_id, plate, brand, model, category, status, unit_id, purchase_cents, purchase_date, market_cents, market_date, market_source, sale_date, created_at, updated_at)
    VALUES (?, ?, 'Fiat', 'Mobi', ?, ?, ?, 6000000, '2025-06-01', 5000000, '2026-12-01', 'FIPE', ?, 0, 0)`);
  const car = (key, plate, { company = 1, unit = u1, category = 'Outros', status = 'disponivel', sale = null } = {}) => { V[key] = Number(ins.run(company, plate, category, status, unit, sale).lastInsertRowid); };
  car('A', 'PAA1A11'); car('B', 'PBB2B22', { unit: u2 }); car('C', 'PCC3C33'); // divisão igual
  car('E', 'PEE5E55'); car('F', 'PFF6F66', { unit: u2 }); car('G', 'PGG7G77'); // entra/sai
  car('H', 'PHH8H88'); car('I', 'PII9I99'); // cancelada
  car('J', 'PJJ1J11'); car('K', 'PKK2K22'); // documento ligado / conta a pagar
  car('P', 'PPP1P11', { category: 'Popular' }); car('Q', 'PQQ2Q22', { category: 'Popular', unit: u2 }); // quatro lugares
  car('S', 'PSS1S11'); // apólice de um carro só
  car('X', 'TXX1X11', { company: 3, unit: null }); car('Y', 'TYY2Y22', { company: 3, unit: null, status: 'vendido', sale: '2026-07-01' }); // frota sem lista (empresa 3)
  car('Z', 'ZZZ9Z99', { company: 2, unit: null }); // outra empresa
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
/** Apólice gravada direto (datas controladas): carros cadastrados junto com ela contam desde o início da vigência. */
function policy(cid, { number, scope = 'frota', start = '2026-01-01', end = '2026-12-31', premium = 360000, cars = [], insurer = 'Porto Seguro Cia', canceledAt = null }) {
  const created = ts('2025-12-20');
  const id = Number(db.prepare(`INSERT INTO fleet_insurance_policies (company_id, scope, policy_number, insurer_name, insurer_doc, start_date, end_date, premium_cents, status, canceled_at, cancel_reason, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`).run(cid, scope, number, insurer, CNPJ, start, end, premium, canceledAt ? 'cancelada' : 'ativa', canceledAt, canceledAt ? 'teste' : null, created, created).lastInsertRowid);
  for (const c of cars) db.prepare('INSERT INTO fleet_insurance_policy_vehicles (policy_id, vehicle_id, added_by, added_at, removed_at) VALUES (?, ?, 1, ?, ?)').run(id, c.id ?? c, c.added ? ts(c.added) : created, c.removed ? ts(c.removed) : null);
  return id;
}
const row = (cid, id) => db.prepare('SELECT * FROM fleet_insurance_policies WHERE id = ? AND company_id = ?').get(id, cid);
const share = (cid, vid, from, to) => cd.docCostsByVehicle(cid, from, to).get(vid) || { seguro_cents: 0, apolice_cents: 0 };
const prof = (from, to, vid) => rent.profitability(1, { from, to }).list.find((x) => x.id === vid);

// ------------------------------------------------------------------ cálculo
test('divisão igual: R$ 3.600/ano entre 3 carros = R$ 100 por carro por mês; entra no seguro do carro na Rentabilidade', () => {
  policy(1, { number: 'COL-100', cars: [V.A, V.B, V.C] });
  for (const k of ['A', 'B', 'C']) {
    const s = share(1, V[k], '2026-03-01', '2026-03-31');
    assert.equal(s.apolice_cents, 10000, `carro ${k} em março`);
    assert.equal(s.seguro_cents, 10000);
  }
  const r = prof('2026-03-01', '2026-03-31', V.A);
  assert.equal(r.insurance_cents, 10000);
  assert.equal(r.insurance_policy_cents, 10000);
  assert.ok(r.costs_cents >= 10000);
});

test('soma das partes = prêmio: a diferença de centavos vai para um carro de forma determinística (menor id no empate)', () => {
  const id = policy(1, { number: 'COL-CENT', premium: 1000, cars: [V.A, V.B, V.C], start: '2025-01-01', end: '2025-12-31' });
  const s = dv.policySplit(row(1, id), '2025-01-01', '2025-12-31');
  const parts = [V.A, V.B, V.C].map((v) => s.shares.get(v).cents);
  assert.equal(parts.reduce((a, b) => a + b, 0), 1000, 'o total fecha');
  assert.deepEqual(parts, [334, 333, 333], 'o centavo a mais vai para o carro de menor id');
  assert.deepEqual(dv.policySplit(row(1, id), '2025-01-01', '2025-12-31').shares.get(V.A).cents, 334, 'mesmo resultado sempre');
  // prêmio "quebrado" em vários períodos: em cada período o total fecha
  const id2 = policy(1, { number: 'COL-CENT2', premium: 123457, cars: [V.A, V.B, V.C], start: '2025-03-15', end: '2026-03-14' });
  for (const [a, b] of [['2025-03-15', '2026-03-14'], ['2025-04-01', '2025-04-30'], ['2025-03-15', '2025-08-20']]) {
    const x = dv.policySplit(row(1, id2), a, b);
    const tot = [...x.shares.values()].reduce((t, y) => t + y.cents, 0);
    assert.equal(tot, x.total_cents);
    const exact = 123457 * cd.monthUnits(a, b) / cd.monthUnits('2025-03-15', '2026-03-14');
    assert.equal(tot, Math.round(exact), `${a}–${b}`);
  }
  assert.equal(dv.policySplit(row(1, id2), '2025-03-15', '2026-03-14').total_cents, 123457, 'vigência inteira = prêmio');
});

test('carro que entra e sai no meio da vigência: só leva os dias dele; quem fica divide com quem está naquele dia', () => {
  // E desde o início; F sai em 01/07 (último dia 30/06); G entra em 01/07
  const id = policy(1, { number: 'COL-ES', premium: 120000, cars: [V.E, { id: V.F, removed: '2026-07-01' }, { id: V.G, added: '2026-07-01' }] });
  assert.equal(share(1, V.E, '2026-06-01', '2026-06-30').apolice_cents, 5000, 'junho: E e F dividem R$ 100');
  assert.equal(share(1, V.F, '2026-06-01', '2026-06-30').apolice_cents, 5000);
  assert.equal(share(1, V.G, '2026-06-01', '2026-06-30').apolice_cents, 0, 'G ainda não estava');
  assert.equal(share(1, V.F, '2026-07-01', '2026-07-31').apolice_cents, 0, 'F já saiu');
  assert.equal(share(1, V.G, '2026-07-01', '2026-07-31').apolice_cents, 5000);
  const s = dv.policySplit(row(1, id), '2026-01-01', '2026-12-31');
  assert.equal(s.shares.get(V.F).days, 181);
  assert.equal(s.shares.get(V.G).days, 184);
  assert.equal(s.shares.get(V.E).cents, 60000 + 0, 'E: metade o ano todo');
  assert.equal(s.total_cents, 120000);
  // pelo caminho real (createPolicy + updatePolicy): carros cadastrados junto contam desde o início da vigência
  // 189: esta apólice é a que está EM VIGOR HOJE (a retirada do carro e o quadro da ficha olham o dia de hoje), então a
  // vigência acompanha o calendário: de 1º de janeiro deste ano a 31 de dezembro do ano que vem (24 meses, R$ 4.800 =
  // os mesmos R$ 200 por mês). Com a vigência fixa em 2026 o teste passava a falhar em 01/01/2027, para sempre.
  const ANO = Number(today().slice(0, 4));
  const p = sin.createPolicy(1, admin, { scope: 'frota', policy_number: 'COL-REAL', insurer_name: 'Seguradora Real', start_date: `${ANO}-01-01`, end_date: `${ANO + 1}-12-31`, premium: '4.800,00', vehicle_ids: [V.E, V.G] });
  const s2 = dv.policySplit(row(1, p.id), `${ANO}-01-01`, `${ANO}-01-31`);
  assert.equal(s2.shares.get(V.E).cents, 10000, 'cadastrada hoje com vigência desde janeiro: janeiro já divide');
  sin.updatePolicy(1, admin, p.id, { vehicle_ids: [V.E] }); // G sai hoje
  const dia = today(); // lido DEPOIS da retirada: se o dia virar no meio, G continua fora
  const s3 = dv.policySplit(row(1, p.id), dia, dia);
  assert.equal(s3.shares.get(V.G), undefined, 'G sai no dia da retirada');
  assert.ok(s3.shares.get(V.E).cents > 0);
});

test('apólice de frota sem lista: carros ativos da frota em cada dia (vendido sai na véspera da venda); sinalizada', () => {
  const id = policy(3, { number: 'FROTA-SL', premium: 240000, cars: [] });
  const jun = cd.docCostsByVehicle(3, '2026-06-01', '2026-06-30');
  assert.equal(jun.get(V.X).apolice_cents, 10000, 'junho: X e Y dividem R$ 200');
  assert.equal(jun.get(V.Y).apolice_cents, 10000);
  assert.equal(jun.get(V.X).sinalizados, 1, 'sinalizada (dedução do sistema)');
  const jul = cd.docCostsByVehicle(3, '2026-07-01', '2026-07-31');
  assert.equal(jul.get(V.X).apolice_cents, 20000, 'julho: só X (Y vendido em 01/07)');
  assert.equal(jul.get(V.Y), undefined);
  const s = dv.policySplit(row(3, id), '2026-01-01', '2026-12-31');
  assert.equal(s.mode, 'frota_ativa');
  assert.match(s.flag, /sem carros na lista/);
  assert.equal(s.total_cents, 240000, 'a soma fecha');
});

test('apólice cancelada: conta até a data do cancelamento (inclusive), com o valor por dia da vigência original', () => {
  const id = policy(1, { number: 'COL-CANC', premium: 120000, cars: [V.H, V.I], canceledAt: ts('2026-06-30') });
  assert.equal(share(1, V.H, '2026-06-01', '2026-06-30').apolice_cents, 5000);
  assert.equal(share(1, V.H, '2026-07-01', '2026-07-31').apolice_cents, 0, 'depois do cancelamento não conta');
  const s = dv.policySplit(row(1, id), '2026-01-01', '2026-12-31');
  assert.equal(s.total_cents, 60000, 'metade do prêmio (6 de 12 meses)');
  assert.equal(dv.effectiveEnd(row(1, id)), '2026-06-30');
});

test('apólice de um carro só: o prêmio todo é dele pela vigência (mesmo cadastrado depois)', () => {
  const id = policy(1, { number: 'IND-1', scope: 'veiculo', premium: 240000, cars: [{ id: V.S, added: '2026-09-01' }] });
  assert.equal(share(1, V.S, '2026-02-01', '2026-02-28').apolice_cents, 20000);
  assert.equal(dv.policySplit(row(1, id), '2026-01-01', '2026-12-31').shares.get(V.S).cents, 240000);
  assert.equal(dv.policySplit(row(1, id), '2026-01-01', '2026-12-31').mode, 'unico');
});

// ------------------------------------------------------------------ sem dupla contagem
test('conta a pagar do prêmio: pagamento da apólice — fora de "fornecedores com a placa" e não se liga a documento', () => {
  const id = policy(1, { number: 'COL-PAG', premium: 240000, cars: [V.J, V.K] });
  const antes = prof('2026-03-01', '2026-03-31', V.J);
  const p = sin.premiumPayable(1, gestor, id, { due_date: '2026-03-10' });
  assert.ok(p.fin_entry);
  // mesmo que alguém ponha a placa na conta do prêmio, ela não vira custo do carro
  db.prepare("UPDATE fin_entries SET plate = 'PJJ1J11', source = 'manual' WHERE id = ?").run(p.fin_entry.id);
  const depois = prof('2026-03-01', '2026-03-31', V.J);
  assert.equal(depois.supplier_cents, antes.supplier_cents, 'não entra em fornecedores');
  assert.equal(depois.costs_cents, antes.costs_cents);
  assert.equal(depois.insurance_policy_cents, 10000, 'o custo é a parte da apólice');
  // não aparece como "possível pagamento do documento" e não se liga
  const doc = Number(db.prepare("INSERT INTO fleet_vehicle_docs (company_id, vehicle_id, kind, number, amount_cents, valid_from, valid_to, status, created_at, updated_at) VALUES (1, ?, 'seguro', 'OUTRA-99', 1200, '2024-01-01', '2024-12-31', 'ativo', 0, 0)").run(V.J).lastInsertRowid);
  const vc = cc.vehicleCost(1, gestor, V.J);
  assert.ok(!vc.suspects.some((e) => e.id === p.fin_entry.id));
  assert.throws(() => cc.linkEntry(1, gestor, doc, { entry_id: p.fin_entry.id }), { code: 'ORIGEM' });
});

test('documento de seguro que é a parte do carro na apólice: aviso, os dois contam até ligar; ligado não soma (sem alterar valores)', async () => {
  const pid = db.prepare("SELECT id FROM fleet_insurance_policies WHERE policy_number = 'COL-PAG'").pluck().get();
  // a equipe tinha repartido à mão: documento de seguro do J com o número da apólice (R$ 1.200 no ano = R$ 100/mês)
  const doc = Number(db.prepare("INSERT INTO fleet_vehicle_docs (company_id, vehicle_id, kind, number, amount_cents, valid_from, valid_to, status, created_at, updated_at) VALUES (1, ?, 'seguro', 'col-pag', 120000, '2026-01-01', '2026-12-31', 'ativo', 0, 0)").run(V.J).lastInsertRowid);
  // documento sobreposto do K, sem número igual (só o período)
  const docK = Number(db.prepare("INSERT INTO fleet_vehicle_docs (company_id, vehicle_id, kind, number, notes, amount_cents, valid_from, valid_to, status, created_at, updated_at) VALUES (1, ?, 'seguro', 'X1', 'Porto parte do carro', 120000, '2026-01-01', '2026-12-31', 'ativo', 0, 0)").run(V.K).lastInsertRowid);
  const vc = cc.vehicleCost(1, gestor, V.J);
  const dup = vc.policy_duplicates.find((x) => x.doc_id === doc);
  assert.ok(dup, 'detecta o provável duplicado');
  assert.equal(dup.reason, 'numero');
  assert.equal(dup.text, 'Este documento parece ser a parte deste carro na apólice coletiva COL-PAG — ligue para não contar em dobro');
  assert.equal(cc.vehicleCost(1, gestor, V.K).policy_duplicates.find((x) => x.doc_id === docK).reason, 'seguradora');
  assert.ok(!vc.policy_duplicates.some((x) => x.doc_id !== doc && x.vehicle_id === V.J && x.policy_id === pid && x.reason === 'numero'));
  // regra: enquanto não ligado, conta os dois (o sistema não supõe)
  assert.equal(share(1, V.J, '2026-03-01', '2026-03-31').seguro_cents, 20000, 'documento (R$ 100) + parte da apólice (R$ 100)');
  const part = vc.policies.find((x) => x.policy_id === pid);
  assert.equal(part.collective, true);
  assert.equal(part.cents, 120000, 'metade do prêmio de R$ 2.400');
  assert.equal(part.monthly_cents, 10000);
  // ligar: frota.editar, só pessoa; 403 para quem não pode
  assert.equal((await call(4, `/documentos/${doc}/apolice`, { policy_id: pid })).status, 403, 'atendente (só frota.ver)');
  assert.throws(() => ac.linkDocToPolicy(1, lion, doc, { policy_id: pid }), { status: 403 });
  assert.throws(() => ac.linkDocToPolicy(1, frotista, doc, { policy_id: db.prepare("SELECT id FROM fleet_insurance_policies WHERE policy_number = 'COL-100'").pluck().get() }), { code: 'NAO_COBRE' });
  const r = await call(3, `/documentos/${doc}/apolice`, { policy_id: pid });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.docs.find((d) => d.id === doc).insurance_policy_id, pid);
  assert.ok(!body.policy_duplicates.some((x) => x.doc_id === doc), 'o aviso some');
  assert.equal(db.prepare('SELECT amount_cents FROM fleet_vehicle_docs WHERE id = ?').pluck().get(doc), 120000, 'valor do documento intacto');
  assert.equal(share(1, V.J, '2026-03-01', '2026-03-31').seguro_cents, 10000, 'ligado: só a parte da apólice');
  assert.equal(prof('2026-03-01', '2026-03-31', V.J).insurance_cents, 10000);
  const a = audits('frota.documento_apolice_ligado').at(-1);
  assert.equal(JSON.parse(a.detail).numero_apolice, 'COL-PAG');
  assert.deepEqual([a.actor_type, String(a.actor_id), a.entity, Number(a.entity_id)], ['user', '3', 'fleet_vehicle_doc', doc]);
  assert.equal((await call(3, `/documentos/${doc}/apolice`, { policy_id: pid })).status, 409, 'já ligado');
  // desligar pede motivo e é auditado
  assert.equal((await call(3, `/documentos/${doc}/apolice/desligar`, { reason: 'x' })).status, 400);
  assert.equal((await call(3, `/documentos/${doc}/apolice/desligar`, { reason: 'ligado por engano' })).status, 200);
  assert.ok(audits('frota.documento_apolice_desligado').length);
  assert.equal(share(1, V.J, '2026-03-01', '2026-03-31').seguro_cents, 20000);
  ac.linkDocToPolicy(1, frotista, doc, { policy_id: pid });
  ac.linkDocToPolicy(1, frotista, docK, { policy_id: pid });
});

// ------------------------------------------------------------------ os quatro lugares
test('mesmo valor: Rentabilidade = TCO da ficha = TCO do BI = função única; Precificação usa a mesma parte', () => {
  policy(1, { number: 'COL-4', premium: 720000, cars: [V.P, V.Q] });
  const t = des.tco(1, gestor, V.P, { series: false });
  const unico = cd.docCostsByVehicle(1, t.from, t.to).get(V.P);
  assert.ok(unico.apolice_cents > 0);
  assert.equal(t.breakdown.seguro, unico.seguro_cents, 'TCO da ficha');
  assert.equal(prof(t.from, t.to, V.P).insurance_cents, unico.seguro_cents, 'Rentabilidade');
  const r = orc.runReport(1, gestor, 'tco_frota', { from: '2026-01-01', to: '2026-03-31' });
  const col = (label) => r.columns.findIndex((c) => (c.label || c[0] || c) === label);
  const bi = r.rows.find((x) => x[0] === 'PPP1P11');
  assert.equal(bi[col('Seguro (documentos do carro)')], unico.seguro_cents, 'TCO do BI (mesma vida do carro do TCO da ficha)');
  assert.equal(cd.docCostsByVehicle(1, '2026-01-01', '2026-03-31').get(V.P).seguro_cents, 90000, 'jan–mar: R$ 7.200/ano ÷ 2 carros = R$ 300/mês × 3');
  const a = px.categoryDetail(1, gestor, catId);
  const w = a.cost.window_days;
  const list = rent.profitability(1, { from: addDays(today(), -(w - 1)), to: today() }).list.filter((v) => [V.P, V.Q].includes(v.id) && v.active_days > 0);
  const act = list.reduce((s, v) => s + v.active_days, 0);
  assert.equal(a.cost.parts.find((p) => p.key === 'insurance_cents').cents, Math.round(list.reduce((s, v) => s + v.insurance_cents, 0) / act * 30), 'Precificação');
  assert.match(a.cost.parts.find((p) => p.key === 'insurance_cents').label, /apólices/);
});

// ------------------------------------------------------------------ telas / API
test('quadro "Divisão do prêmio por carro" e CSV; permissões (sinistros.ver), Lion de fora', async () => {
  const pid = db.prepare("SELECT id FROM fleet_insurance_policies WHERE policy_number = 'COL-ES'").pluck().get();
  const r = await call(2, `/apolices/${pid}/divisao`);
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.total_cents, 120000);
  assert.equal(d.rows.reduce((s, x) => s + x.cents, 0), 120000);
  const f = d.rows.find((x) => x.plate === 'PFF6F66');
  assert.deepEqual([f.days, f.covered_from, f.covered_to, f.cents, f.monthly_cents], [181, '2026-01-01', '2026-06-30', 30000, 5000]);
  const csv = await call(2, `/apolices/${pid}/divisao.csv`);
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  const txt = await csv.text();
  assert.match(txt, /Placa;Modelo;Coberto de;Coberto até;Dias cobertos;Valor no período \(R\$\);Valor mensal \(R\$\)/);
  assert.match(txt, /PFF6F66;Fiat Mobi;01\/01\/2026;30\/06\/2026;181;300,00;50,00/);
  assert.match(txt, /Total;.*1200,00/);
  const rec = await call(2, `/apolices/${pid}/divisao?de=2026-07-01&ate=2026-07-31`);
  assert.equal((await rec.json()).total_cents, 10000, 'recorte de período');
  assert.equal((await call(3, `/apolices/${pid}/divisao`)).status, 403, 'sem sinistros.ver');
  assert.equal((await call(4, `/apolices/${pid}/divisao`)).status, 403);
  assert.throws(() => ac.policyDivision(1, lion, pid), { status: 403 });
  // quadro da ficha: linha "Parte da apólice coletiva Nº X"
  const vc = await (await call(2, `/veiculos/${V.E}/custo-documentos`)).json();
  assert.ok(vc.policies.some((x) => x.policy_number === 'COL-ES' && x.collective));
  assert.ok(vc.monthly_cents.seguro > 0);
});

test('isolamento entre empresas e escopo de unidade', async () => {
  const pid = db.prepare("SELECT id FROM fleet_insurance_policies WHERE policy_number = 'COL-100'").pluck().get(); // A (u1), B (u2), C (u1)
  assert.equal((await call(5, `/apolices/${pid}/divisao`)).status, 404, 'outra empresa');
  const docB = Number(db.prepare("INSERT INTO fleet_vehicle_docs (company_id, vehicle_id, kind, number, amount_cents, valid_from, valid_to, status, created_at, updated_at) VALUES (1, ?, 'seguro', 'COL-100', 36000, '2026-01-01', '2026-12-31', 'ativo', 0, 0)").run(V.B).lastInsertRowid);
  assert.equal((await call(5, `/documentos/${docB}/apolice`, { policy_id: pid })).status, 404, 'outra empresa não liga');
  assert.equal(cd.docCostsByVehicle(2, '2026-01-01', '2026-12-31').size, 0, 'empresa 2 não recebe parte das apólices da empresa 1');
  const z = policy(2, { number: 'COL-100', premium: 100000, cars: [V.Z] });
  assert.throws(() => ac.linkDocToPolicy(1, admin, docB, { policy_id: z }), { status: 404 });
  // restrito (Cuiabá): vê só A e C; a divisão continua entre os três
  const r = await (await call(6, `/apolices/${pid}/divisao`)).json();
  assert.deepEqual(r.rows.map((x) => x.plate).sort(), ['PAA1A11', 'PCC3C33']);
  assert.equal(r.hidden_vehicles, 1);
  assert.equal(r.rows.find((x) => x.plate === 'PAA1A11').cents, 120000, 'R$ 3.600 ÷ 3');
  assert.equal((await call(6, `/documentos/${docB}/apolice`, { policy_id: pid })).status, 404, 'documento de carro de outra unidade');
  const onlyB = policy(1, { number: 'IND-B', scope: 'veiculo', premium: 50000, cars: [V.B] });
  assert.equal((await call(6, `/apolices/${onlyB}/divisao`)).status, 404, 'apólice só de carro de outra unidade');
  const only = new Set([V.A]);
  assert.equal(cd.docCostsByVehicle(1, '2026-03-01', '2026-03-31', only).get(V.B), undefined, 'escopo esconde as linhas');
  assert.equal(cd.docCostsByVehicle(1, '2026-03-01', '2026-03-31', only).get(V.A).apolice_cents, cd.docCostsByVehicle(1, '2026-03-01', '2026-03-31').get(V.A).apolice_cents, 'sem mudar a divisão');
});

test('permissões e Lion: ligar documento exige frota.editar; não é operação financeira; o Lion não executa', () => {
  assert.equal(perms.can(lion, 'frota.editar'), false);
  assert.equal(perms.can(lion, 'sinistros.ver'), false);
  const doc = db.prepare("SELECT id FROM fleet_vehicle_docs WHERE vehicle_id = ? AND number = 'COL-100'").pluck().get(V.B);
  const pid = db.prepare("SELECT id FROM fleet_insurance_policies WHERE policy_number = 'COL-100' AND company_id = 1").pluck().get();
  assert.throws(() => ac.linkDocToPolicy(1, atendente, doc, { policy_id: pid }), { status: 403 });
  assert.throws(() => ac.unlinkDocFromPolicy(1, lion, doc, { reason: 'qualquer motivo' }), { status: 403 });
  const fin = db.prepare('SELECT COUNT(*) FROM fin_entries').pluck().get();
  ac.linkDocToPolicy(1, frotista, doc, { policy_id: pid }); // frotista não tem financeiro
  assert.equal(db.prepare('SELECT COUNT(*) FROM fin_entries').pluck().get(), fin, 'não mexe no Financeiro');
  assert.equal(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '150_a_frota_apolice_coletiva'").get() != null, true);
});
