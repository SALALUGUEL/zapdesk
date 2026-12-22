// Frente 180 — revisão de defeitos do Faturamento completo (frentes 168/171). Dados FICTÍCIOS.
//  1. Rascunho criado pela tela/API não aceita "source_ref": só o código de outra frente liga o rascunho a um
//     rascunho do Contrato Master (senão uma fatura qualquer fechava o ciclo do master).
//  2. OS reembolsável cujo cliente vem do contrato ligado à OS usa a taxa administrativa DESSE cliente.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-180-fat-'));

let db, FC, S, f, server, base, entity;
const admin = { type: 'user', user: { id: 1, name: 'U1', role: 'admin', company_id: 1, permissions: '[]' } };
const faturista = { type: 'user', user: { id: 2, name: 'U2', role: 'agent', company_id: 1, permissions: '["faturamento.ver","faturamento.emitir"]' } };
const CNPJ_SAL = '11222333000181';
const CNPJ_CLI = '11444777000161';
const CPF_CLI = '52998224725';
const segunda = (diasMin) => { const d = new Date(Date.now() + diasMin * 86400000); while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  FC = await import('../src/faturamento-completo.js');
  S = await import('../src/fleet-master/store.js');
  f = await import('../src/frota/store.js');
  await S.loadFrota();
  for (const a of [admin, faturista]) db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, 1, ?)").run(a.user.id, a.user.name, `u180t${a.user.id}`, a.user.role, a.user.permissions);
  const t = Math.floor(Date.now() / 1000);
  db.prepare('UPDATE legal_entities SET is_default = 0 WHERE company_id = 1').run();
  entity = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'SAL Ficticia Ltda', 'SAL', ?, 1, 1, ?, ?)").run(CNPJ_SAL, t, t).lastInsertRowid);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: faturista.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/faturamento', FC.faturamentoCompletoRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/faturamento`;
});
after(() => server?.close());
const post = async (user, url, body) => { const res = await fetch(base + url, { method: 'POST', headers: { 'x-user': String(user), 'content-type': 'application/json' }, body: JSON.stringify(body || {}) }); return { status: res.status, body: await res.json().catch(() => ({})) }; };

test('180: rascunho criado pela API não se liga ao rascunho do Contrato Master (source_ref é só de código)', async () => {
  f.createVehicle(1, admin, { plate: 'FAT1A80', brand: 'Fiat', model: 'Strada', km: 5000 });
  const m = S.createMaster(1, admin, { number: 9100, entity_id: entity, kind: 'fleet', customer_name: 'Empresa Cliente Ficticia', customer_doc: CNPJ_CLI, renewal_type: 'mes_cheio' });
  S.addChild(1, admin, 'itens', m.id, { model_name: 'Fiat Strada', qty: 1, period_cents: 300000, pickup_location: 'Matriz' });
  const item = S.masterDetail(1, admin, m.id).itens[0];
  S.addChild(1, admin, 'veiculos', item.id, { plate: 'FAT1A80' });
  const c = S.generateContracts(1, admin, m.id, { start_at: '2026-06-01T10:00', vehicles: S.masterDetail(1, admin, m.id).itens[0].vehicles.map((x) => x.id) }).created[0];
  S.calculate(1, admin, { contracts: [c] });
  S.closeCycle(1, admin, { contracts: [c] });
  const dr = S.createDrafts(1, admin, { contracts: [c], issue_date: segunda(20) }).drafts[0];

  // quem só emite faturas (sem nenhuma permissão do Fleet) tenta fechar o ciclo de R$ 3.000,00 com uma fatura de R$ 1,00
  const r = await post(2, '/rascunhos', { customer_doc: CNPJ_CLI, customer_name: 'Empresa Cliente Ficticia', items: [{ description: 'Qualquer coisa', unit: '1,00' }], origin: 'contrato_master', source_ref: `fm_billing:${dr.id}` });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.source_ref, null, 'a API ignora o source_ref');

  const e = await post(2, `/rascunhos/${r.body.id}/emitir`, {});
  assert.equal(e.status, 200, JSON.stringify(e.body));
  assert.equal(db.prepare('SELECT status FROM fm_billings WHERE id = ?').pluck().get(dr.id), 'rascunho', 'o rascunho do master continua em aberto');
  assert.deepEqual(db.prepare('SELECT status FROM fm_contracts WHERE master_id = ?').pluck().all(m.id), ['aberto'], 'o ciclo não foi dado como faturado nem renovou');
  // o caminho certo continua valendo: enviar pelo master e emitir no Faturamento
  const sent = S.sendToBilling168(1, admin, dr.id);
  FC.emitDraft(1, admin, sent.draft168.id);
  assert.equal(db.prepare('SELECT status FROM fm_billings WHERE id = ?').pluck().get(dr.id), 'emitida');
});

test('180: OS reembolsável com cliente vindo do contrato usa a taxa administrativa desse cliente', () => {
  const t = Math.floor(Date.now() / 1000);
  // empresa cobra 20% de taxa nos repasses (padrão); este cliente tem "sem taxa" combinado
  assert.equal(FC.adminFee(1, null, 10000, 'repasse').fee, 2000, 'padrão da empresa: 20%');
  FC.saveCustomerParams(1, admin, { doc: CPF_CLI, name: 'Cliente Sem Taxa Ficticio', admin_fee_mode: 'nenhuma' });
  const cust = Number(db.prepare("INSERT INTO customers (company_id, name, doc, type, created_at, updated_at) VALUES (1, 'Cliente Sem Taxa Ficticio', ?, 'pf', ?, ?)").run(CPF_CLI, t, t).lastInsertRowid);
  db.pragma('foreign_keys = OFF');
  const k = Number(db.prepare("INSERT INTO contracts (company_id, number, reservation_id, reservation_version, reservation_hash, customer_id, template_version, status, data_json, html, sha256, total_cents, created_by, created_at, updated_at) VALUES (1, 'CT-180', 0, 1, 'x', ?, 1, 'emitido', '{}', '', 'x', 0, 1, ?, ?)").run(cust, t, t).lastInsertRowid);
  db.pragma('foreign_keys = ON');
  const v = f.createVehicle(1, admin, { plate: 'FAT2A80', brand: 'Fiat', model: 'Mobi', km: 100 }).id;
  const wo = Number(db.prepare("INSERT INTO fleet_work_orders (company_id, number, vehicle_id, plate, kind, status, problem, opened_date, total_cents, billing_released_at, contract_id, created_by, created_at, updated_at) VALUES (1, 4343, ?, 'FAT2A80', 'corretiva', 'concluida', 'Para-brisa', '2026-06-01', 50000, ?, ?, 1, ?, ?)").run(v, t, k, t, t).lastInsertRowid);
  db.prepare("INSERT INTO fleet_work_order_items (work_order_id, kind, description, qty_milli, unit_cents, total_cents, position, reimbursable, reimburse_cents, created_at) VALUES (?, 'peca', 'Para-brisa ficticio', 1000, 50000, 50000, 1, 1, 50000, ?)").run(wo, t);
  const row = FC.pendingToBill(1, admin, { origem: 'os' }).list.find((x) => x.id === wo);
  assert.ok(row, 'OS no a faturar');
  assert.equal(row.doc, CPF_CLI, 'cliente do contrato');
  assert.equal(row.total_cents, 50000, 'sem taxa administrativa: o combinado com o cliente vale (não os 20% da empresa)');
});
