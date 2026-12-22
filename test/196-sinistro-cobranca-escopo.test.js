// Frente 196 — P-181f: a cobrança do cliente no fluxo antigo do sinistro (POST /api/sinistros/sinistros/:id/cobrar,
// src/frota/sinistros.js) confere o escopo de unidade? Conferido: a rota passa pelo scopeGuard de /sinistros/:id
// (carro do sinistro tem de ser de uma unidade de quem pede) e é o único caminho até chargeCustomer. Este teste prova
// por HTTP, com o roteador de verdade. Dados FICTÍCIOS, sem rede.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-196-sin-'));

let db, SIN, F, FIN, server, base, unA, unB, daUnidade, deFora;
const U = (id, role = 'agent', permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id: 1, permissions } });
const admin = U(1, 'admin');
const PERMS = '["sinistros.ver","sinistros.editar","sinistros.decidir","financeiro.ver","financeiro.editar","frota.ver"]';
const restrito = U(6, 'agent', PERMS); // só a unidade A
const livre = U(7, 'agent', PERMS); // sem restrição de unidade
const users = { 1: admin.user, 6: restrito.user, 7: livre.user };
const CPF = '52998224725';
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const contas = (c) => db.prepare("SELECT * FROM fin_entries WHERE company_id = 1 AND source_ref = ? AND status <> 'cancelado'").all(`sin:${c.id}`);

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  SIN = await import('../src/frota/sinistros.js');
  F = await import('../src/frota/store.js');
  FIN = await import('../src/financeiro.js');
  for (const u of Object.values(users)) db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, 1, ?)").run(u.id, u.name, `u196s${u.id}`, u.role, u.permissions);
  const t = Math.floor(Date.now() / 1000);
  unA = Number(db.prepare("INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, 'Unidade A 196', 'A196', 1, ?, ?)").run(t, t).lastInsertRowid);
  unB = Number(db.prepare("INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, 'Unidade B 196', 'B196', 1, ?, ?)").run(t, t).lastInsertRowid);
  db.prepare('INSERT OR IGNORE INTO user_units (user_id, unit_id) VALUES (6, ?)').run(unA);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (6, 1, 1, 0)').run();
  const carro = (plate, unit) => { const v = F.createVehicle(1, admin, { plate, brand: 'Fiat', model: 'Argo', km: 10000 }); db.prepare('UPDATE fleet_vehicles SET unit_id = ? WHERE id = ?').run(unit, v.id); return v; };
  const sin = (v) => SIN.createClaim(1, admin, { vehicle_id: v.id, kind: 'colisao', occurred_date: today(), description: 'Batida leve (fictícia)', customer_name: 'Cliente Fictício', driver_doc: CPF });
  daUnidade = sin(carro('SIN1A96', unA));
  deFora = sin(carro('SIN2B96', unB));
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/sinistros', SIN.sinistrosRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });
const call = async (actor, method, url, body) => {
  const res = await fetch(base + url, { method, headers: { 'x-user': String(actor.user.id), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const cobrar = (actor, c, extra = {}) => call(actor, 'POST', `/api/sinistros/sinistros/${c.id}/cobrar`, { amount: '1.000,00', lancamento: true, due_date: today(), ...extra });

test('196 (P-181f): restrito não cobra o cliente de sinistro de carro de outra unidade (404, nada lançado, nada gravado)', async () => {
  for (const extra of [{}, { lancamento: false }]) {
    const r = await cobrar(restrito, deFora, extra);
    assert.equal(r.status, 404, 'fora das unidades = não encontrado, como nas demais rotas do sinistro');
    assert.equal(r.body.code, 'NAO_ENCONTRADO');
  }
  assert.equal(contas(deFora).length, 0, 'nenhuma conta a receber');
  const c = db.prepare('SELECT charged_cents, charged_by, charge_fin_entry_id FROM fleet_claims WHERE id = ?').get(deFora.id);
  assert.deepEqual([c.charged_cents, c.charged_by, c.charge_fin_entry_id], [null, null, null], 'o sinistro não foi tocado');
  assert.equal(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'sinistros.cobranca_cliente' AND entity_id = ?").pluck().get(String(deFora.id)), 0);
  // nem lê, nem aparece na lista dele
  assert.equal((await call(restrito, 'GET', `/api/sinistros/sinistros/${deFora.id}`)).status, 404);
  const lista = await call(restrito, 'GET', '/api/sinistros/sinistros?status=');
  assert.deepEqual(lista.body.list.map((x) => x.id), [daUnidade.id]);
});

test('196 (P-181f): restrito cobra o sinistro da própria unidade; a conta a receber nasce na unidade do carro', async () => {
  const r = await cobrar(restrito, daUnidade);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const [e, ...resto] = contas(daUnidade);
  assert.equal(resto.length, 0);
  assert.equal(e.amount_cents, 100000); assert.equal(e.audience, 'cliente'); assert.equal(e.plate, 'SIN1A96');
  assert.equal(FIN.entryUnitId(1, e), unA, 'a unidade do lançamento é a do carro do sinistro');
  assert.equal(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'sinistros.cobranca_cliente' AND entity_id = ?").pluck().get(String(daUnidade.id)), 1);
});

test('196 (P-181f): quem não é restrito e o administrador seguem cobrando sinistro de qualquer unidade', async () => {
  const r = await cobrar(livre, deFora);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const [e] = contas(deFora);
  assert.equal(FIN.entryUnitId(1, e), unB);
  assert.equal((await call(admin, 'GET', `/api/sinistros/sinistros/${deFora.id}`)).status, 200);
});
