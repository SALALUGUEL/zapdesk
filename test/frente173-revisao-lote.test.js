// Frente 173 — Frota › Revisão em lote (P-65, P-69, P-72): fila única (custo fixo a revisar, documento de seguro com
// apólice, parcela do prêmio sugerida), ação em lote que reaproveita as funções dos botões individuais, auditoria por
// item, permissões, escopo de unidade, isolamento entre empresas e o Lion de fora. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f173-'));

let db, rl, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const gestor = U(2, 'agent', 1, '["frota.editar","financeiro.ver","financeiro.editar"]');
const frotista = U(3, 'agent', 1, '["frota.editar","financeiro.ver"]'); // revisa e liga documento, não liga parcela
const atendente = U(4); // só vê
const outra = U(5, 'admin', 2);
const restrito = U(6, 'agent', 1, '["frota.editar","financeiro.ver","financeiro.editar"]'); // só a unidade 1
const SEG = '33164021000100';
const V = {};
let P1, P2, dA, dB, eA, eB;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  rl = await import('../src/frota/revisao-lote.js');
  const catalog = await import('../src/lion/catalog.js');
  const { runMigrations } = await import('../src/core/migrate.js');
  runMigrations();
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run(); catalog.seedCompany(2);
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2], [6, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `f173u${id}`, c);
  const u1 = Number(db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Cuiabá', 1, 0, 0)").run().lastInsertRowid);
  const u2 = Number(db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Várzea Grande', 1, 0, 0)").run().lastInsertRowid);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (6, 1, 1, 0)').run();
  db.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (6, ?)').run(u1);
  const ins = db.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, status, unit_id, fixed_monthly_cents, created_at, updated_at) VALUES (?, ?, 'Fiat', 'Mobi', 'disponivel', ?, ?, 0, 0)");
  const car = (k, plate, company = 1, unit = u1, fixed = 50000) => { V[k] = Number(ins.run(company, plate, unit, fixed).lastInsertRowid); };
  car('A', 'QAA1A11'); car('B', 'QBB2B22', 1, u2); car('Z', 'QZZ9Z99', 2, null);
  const created = Math.floor(Date.parse('2025-12-20T15:00:00Z') / 1000);
  const pol = (cid, number, cars) => {
    const id = Number(db.prepare(`INSERT INTO fleet_insurance_policies (company_id, scope, policy_number, insurer_name, insurer_doc, start_date, end_date, premium_cents, status, created_by, created_at, updated_at)
      VALUES (?, 'frota', ?, 'Tokio Marine Seguradora', ?, '2026-01-01', '2026-12-31', 240000, 'ativa', 1, ?, ?)`).run(cid, number, SEG, created, created).lastInsertRowid);
    for (const c of cars) db.prepare('INSERT INTO fleet_insurance_policy_vehicles (policy_id, vehicle_id, added_by, added_at) VALUES (?, ?, 1, ?)').run(id, c, created);
    return id;
  };
  P1 = pol(1, 'TM-2026-001', [V.A, V.B]);
  P2 = pol(2, 'OUT-2026', [V.Z]);
  const doc = (cid, vid, number) => Number(db.prepare("INSERT INTO fleet_vehicle_docs (company_id, vehicle_id, kind, number, amount_cents, valid_from, valid_to, status, created_at, updated_at) VALUES (?, ?, 'seguro', ?, 120000, '2026-01-01', '2026-12-31', 'ativo', 0, 0)").run(cid, vid, number).lastInsertRowid);
  dA = doc(1, V.A, 'TM-2026-001'); dB = doc(1, V.B, 'XYZ'); doc(2, V.Z, 'OUT-2026');
  const t = Math.floor(Date.now() / 1000);
  const entry = (cid, plate, description) => Number(db.prepare(`INSERT INTO fin_entries (company_id, audience, doc, name, description, amount_cents, due_date, status, source, plate, visible, created_at, updated_at)
    VALUES (?, 'fornecedor', '11222333000181', 'Corretora', ?, 24000, '2026-03-10', 'aberto', 'manual', ?, 0, ?, ?)`).run(cid, description, plate, t, t).lastInsertRowid);
  eA = entry(1, 'QAA1A11', 'Parcela 2/10 seguro da frota'); eB = entry(1, 'QBB2B22', 'Parcela 2/10 seguro da frota'); entry(2, 'QZZ9Z99', 'Parcela seguro');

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
const audits = (action, cid = 1) => db.prepare('SELECT * FROM audit_log WHERE company_id = ? AND action = ?').all(cid, action);
const keys = (r) => r.items.map((i) => i.key).sort();

test('fila única: os três tipos, cada linha com "o que muda"; nada é alterado só por listar', async () => {
  const r = await call(2, '/revisao-lote');
  assert.equal(r.status, 200, await r.clone().text());
  const q = await r.json();
  assert.deepEqual(keys(q), [`custo_fixo:${V.A}`, `custo_fixo:${V.B}`, `documento_apolice:${dA}`, `documento_apolice:${dB}`, `parcela_apolice:${eA}`, `parcela_apolice:${eB}`].sort());
  assert.deepEqual(q.counts, { custo_fixo: 2, documento_apolice: 2, parcela_apolice: 2 });
  for (const i of q.items) assert.ok(i.change.length > 40, i.change);
  assert.match(q.items.find((i) => i.kind === 'custo_fixo').change, /nenhum valor muda/i);
  assert.equal(q.items.find((i) => i.key === `documento_apolice:${dA}`).policy_id, P1);
  assert.deepEqual(q.can, { custo_fixo: true, documento_apolice: true, parcela_apolice: true });
  assert.equal(db.prepare('SELECT fixed_cost_reviewed_at FROM fleet_vehicles WHERE id = ?').pluck().get(V.A), null);
  assert.equal(db.prepare('SELECT insurance_policy_id FROM fleet_vehicle_docs WHERE id = ?').pluck().get(dA), null);
});

test('escopo e isolamento: restrito só vê a sua unidade; outra empresa só vê o que é dela', async () => {
  const r6 = await (await call(6, '/revisao-lote')).json();
  assert.ok(r6.items.every((i) => i.vehicle_id === V.A), JSON.stringify(r6.items.map((i) => i.key)));
  assert.equal(r6.items.length, 3);
  const r5 = await (await call(5, '/revisao-lote')).json();
  assert.ok(r5.items.length >= 1 && r5.items.every((i) => i.plate === 'QZZ9Z99'));
});

test('sem "Financeiro: ver" a fila não mostra parcelas; quem só vê a frota não pode aplicar (403, nada muda)', async () => {
  const r4 = await (await call(4, '/revisao-lote')).json();
  assert.equal(r4.counts.parcela_apolice, 0); assert.equal(r4.fin_visible, false);
  assert.deepEqual(r4.can, { custo_fixo: false, documento_apolice: false, parcela_apolice: false });
  const a = await call(4, '/revisao-lote/aplicar', { items: [{ kind: 'custo_fixo', id: V.A }] });
  assert.equal(a.status, 403);
  // frotista: revisa custo, mas o lote com parcela inteira é recusado antes de mexer em qualquer coisa
  const b = await call(3, '/revisao-lote/aplicar', { items: [{ kind: 'custo_fixo', id: V.A }, { kind: 'parcela_apolice', id: eA, policy_id: P1 }] });
  assert.equal(b.status, 403);
  assert.equal(db.prepare('SELECT fixed_cost_reviewed_at FROM fleet_vehicles WHERE id = ?').pluck().get(V.A), null);
  assert.equal(audits('frota.custo_fixo_revisado').length, 0);
});

test('o Lion não executa a revisão em lote nem lê a fila', () => {
  assert.throws(() => rl.applyBatch(1, { type: 'lion' }, { items: [{ kind: 'custo_fixo', id: V.A }] }), /Só pessoas/);
  assert.throws(() => rl.revisionQueue(1, { type: 'lion' }), /Só pessoas/);
});

test('validação: sem itens, tipo desconhecido, repetido e ligação sem apólice', async () => {
  for (const [body, code] of [[{ items: [] }, 'SEM_ITENS'], [{ items: [{ kind: 'x', id: 1 }] }, 'TIPO_INVALIDO'],
    [{ items: [{ kind: 'custo_fixo', id: V.A }, { kind: 'custo_fixo', id: V.A }] }, 'ITEM_REPETIDO'], [{ items: [{ kind: 'documento_apolice', id: dA }] }, 'SEM_APOLICE']]) {
    const r = await call(2, '/revisao-lote/aplicar', body);
    assert.equal(r.status, 400); assert.equal((await r.json()).code, code);
  }
});

test('lote misto: cada item pela função do botão individual, auditoria por item + resumo; item fora do escopo falha sozinho', async () => {
  // restrito tenta os itens da unidade 1 e um carro da unidade 2: o da unidade 2 falha (404), os outros seguem
  const r = await call(6, '/revisao-lote/aplicar', { items: [
    { kind: 'custo_fixo', id: V.A }, { kind: 'documento_apolice', id: dA, policy_id: P1 }, { kind: 'parcela_apolice', id: eA, policy_id: P1 }, { kind: 'custo_fixo', id: V.B },
  ] });
  assert.equal(r.status, 200, await r.clone().text());
  const out = await r.json();
  assert.equal(out.ok, 3); assert.equal(out.failed, 1);
  assert.equal(out.results.find((x) => x.key === `custo_fixo:${V.B}`).ok, false);
  assert.ok(db.prepare('SELECT fixed_cost_reviewed_at FROM fleet_vehicles WHERE id = ?').pluck().get(V.A));
  assert.equal(db.prepare('SELECT fixed_cost_reviewed_at FROM fleet_vehicles WHERE id = ?').pluck().get(V.B), null);
  assert.equal(db.prepare('SELECT insurance_policy_id FROM fleet_vehicle_docs WHERE id = ?').pluck().get(dA), P1);
  assert.equal(db.prepare('SELECT insurance_policy_id FROM fin_entries WHERE id = ?').pluck().get(eA), P1);
  // auditoria de cada item, pelas ações já existentes, com a pessoa
  assert.equal(audits('frota.custo_fixo_revisado').length, 1);
  assert.equal(audits('frota.documento_apolice_ligado').length, 1);
  assert.equal(audits('frota.apolice_pagamento_ligado').length, 1);
  const sum = audits('frota.revisao_lote');
  assert.equal(sum.length, 1); assert.equal(Number(sum[0].actor_id), 6);
  const det = JSON.parse(sum[0].detail);
  assert.equal(det.feitos, 3); assert.equal(det.falhas, 1);
  // repetir o mesmo item não faz de novo (a função individual recusa) e a fila já não traz o que foi feito
  const again = await (await call(2, '/revisao-lote/aplicar', { items: [{ kind: 'custo_fixo', id: V.A }] })).json();
  assert.equal(again.ok, 0); assert.equal(again.results[0].code, 'JA_REVISADO');
  const q = await (await call(2, '/revisao-lote')).json();
  assert.deepEqual(keys(q), [`custo_fixo:${V.B}`, `documento_apolice:${dB}`, `parcela_apolice:${eB}`].sort());
});

test('empresa não alcança item de outra: ids de outra empresa falham como "não encontrado"', async () => {
  const r = await (await call(5, '/revisao-lote/aplicar', { items: [{ kind: 'custo_fixo', id: V.B }, { kind: 'documento_apolice', id: dB, policy_id: P2 }] })).json();
  assert.equal(r.ok, 0);
  assert.ok(r.results.every((x) => x.code === 'NAO_ENCONTRADO'), JSON.stringify(r.results));
  assert.equal(db.prepare('SELECT fixed_cost_reviewed_at FROM fleet_vehicles WHERE id = ?').pluck().get(V.B), null);
});

test('a tela existe na Frota e usa dsConfirm com o resumo de cada linha', () => {
  const html = fs.readFileSync(path.resolve('public/index.html'), 'utf8');
  assert.match(html, /data-fpane="frRevLote"/); assert.match(html, /id="frRevLote"/);
  assert.ok(html.indexOf('/frota-revisao-lote.js') < html.indexOf('/flow-editor.js'));
  const js = fs.readFileSync(path.resolve('public/frota-revisao-lote.js'), 'utf8');
  assert.match(js, /dsConfirm\(\{/); assert.match(js, /\/api\/frota\/revisao-lote\/aplicar/);
  assert.doesNotMatch(js, /\bconfirm\(|\balert\(|\bprompt\(/);
});
