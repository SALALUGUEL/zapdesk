// 122 — Registro inexistente ou de outra empresa responde 404 (NotFoundError), não 400. As demais validações
// continuam 400 (ex.: referência inválida no corpo do pedido).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-122-404-'));
let db, server, base;
const notFound = (fn) => assert.throws(fn, (e) => e.status === 404 && /encontrad/i.test(e.message));

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  const { runMigrations } = await import('../src/core/migrate.js');
  runMigrations();
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (1, 'Adm', 'adm', 'x', 'admin', 1), (5, 'Adm2', 'adm2', 'x', 'admin', 2)").run();
  const emp = await import('../src/empresas.js');
  emp.defaultEntity(1);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: { id: 1, role: 'admin', company_id: 1, permissions: '[]' }, 5: { id: 5, role: 'admin', company_id: 2, permissions: '[]' } };
  const auth = (req, res, next) => { req.user = users[req.get('x-user')]; return req.user ? next() : res.status(401).end(); };
  app.use('/api/empresas', emp.empresasRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/empresas`;
});
after(() => server?.close());

test('NotFoundError continua sendo ValidationError, com status 404', async () => {
  const { NotFoundError, ValidationError } = await import('../src/core/validate.js');
  const e = new NotFoundError('NAO_ENCONTRADO', 'X não encontrado');
  assert.ok(e instanceof ValidationError);
  assert.equal(e.status, 404);
  assert.equal(new ValidationError('VALOR', 'x').status, 400, 'as outras validações não mudam');
});

test('cadastros de outra empresa ou inexistentes: 404', async () => {
  const emp = await import('../src/empresas.js');
  const crm = await import('../src/crm/customers.js');
  const cat = await import('../src/lion/catalog.js');
  const ent = emp.defaultEntity(1);
  notFound(() => emp.entityById(2, ent.id));
  notFound(() => crm.getCustomer(2, 999999));
  notFound(() => cat.saveCategory(2, 999999, {}));
  const adm2 = { type: 'user', user: { id: 5, role: 'admin', company_id: 2, permissions: '[]' } };
  notFound(() => emp.setUserRestricted(2, adm2, 1, true));
});

test('pela rota: empresa do grupo de outra empresa = 404', async () => {
  const ent = db.prepare('SELECT id FROM legal_entities WHERE company_id = 1 LIMIT 1').pluck().get();
  const r = await fetch(`${base}/${ent}`, { headers: { 'x-user': '5' } });
  assert.equal(r.status, 404);
  const own = await fetch(`${base}/${ent}`, { headers: { 'x-user': '1' } });
  assert.equal(own.status, 200);
});
