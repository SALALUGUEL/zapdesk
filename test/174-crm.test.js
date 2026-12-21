// Frente 174 — CRM: carteira de vendedores (totais por responsável, transferir com motivo e registro cliente a cliente,
// oportunidades junto, isolamento) e anexos do condutor (cifrados, ver auditado, retirar com motivo, apagar só admin,
// LGPD apaga os arquivos), permissões (403/404) e Lion bloqueado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-174c-'));
let db, C, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const gestor = U(2, 'agent', 1, '["crm.carteira"]');
const atendente = U(3); // crm.ver, crm.editar, docs.ver por padrão
const semDocs = U(4, 'agent', 1, '["-docs.ver","-crm.editar"]');
const outra = U(5, 'admin', 2);
const lion = { type: 'lion' };
const now = () => Math.floor(Date.now() / 1000);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);
const ids = {};

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  C = await import('../src/crm/carteira-174.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2], [7, 1], [8, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, c);
  db.prepare('UPDATE users SET active = 0 WHERE id = 7').run();
  const t = now();
  const cust = (name, owner, company = 1) => Number(db.prepare("INSERT INTO customers (company_id, name, owner_id, stage, created_at, updated_at) VALUES (?, ?, ?, 'cliente', ?, ?)").run(company, name, owner, t, t).lastInsertRowid);
  ids.a1 = cust('Ana', 2); ids.a2 = cust('Bruno', 2); ids.a3 = cust('Carla', 2); ids.s1 = cust('Sem Dono', null); ids.o1 = cust('Da Outra', 8, 2);
  db.prepare("INSERT INTO opportunities (company_id, customer_id, title, stage, value_cents, owner_id, created_at, updated_at) VALUES (1, ?, 'Locação mensal', 'novo', 100000, 2, ?, ?)").run(ids.a1, t, t);
  db.prepare("INSERT INTO opportunities (company_id, customer_id, title, stage, value_cents, owner_id, created_at, updated_at) VALUES (1, ?, 'Ganha', 'ganho', 50000, 2, ?, ?)").run(ids.a1, t, t);
  ids.drv = Number(db.prepare("INSERT INTO customer_drivers (company_id, customer_id, name, created_at) VALUES (1, ?, 'Condutor Ana', ?)").run(ids.a1, t).lastInsertRowid);
  ids.cond = Number(db.prepare("INSERT INTO crm_condutores (company_id, name, created_at, updated_at) VALUES (1, 'Condutor Avulso', ?, ?)").run(t, t).lastInsertRowid);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: gestor.user, 3: atendente.user, 4: semDocs.user, 5: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/crm-174', C.crm174Router({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/crm-174`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body && typeof opts.body === 'string' ? { 'content-type': 'application/json' } : {}) } });

test('carteira: totais por responsável e lista do vendedor; outra empresa não aparece', async () => {
  const p = C.portfolio(1, atendente, { owner: '2' });
  const u2 = p.resumo.find((r) => r.owner_id === 2);
  assert.equal(u2.clientes, 3);
  assert.equal(u2.oportunidades, 1, 'só as em aberto');
  assert.equal(p.resumo.find((r) => r.owner_id === null).clientes, 1);
  assert.deepEqual(p.clientes.map((c) => c.name), ['Ana', 'Bruno', 'Carla']);
  assert.ok(!p.resumo.some((r) => r.owner_id === 8));
  const sem = await (await call(3, '/carteira?owner=sem')).json();
  assert.deepEqual(sem.clientes.map((c) => c.name), ['Sem Dono']);
});

test('transferir carteira: com motivo, registro cliente a cliente e oportunidades em aberto; 403 sem crm.carteira; Lion não', async () => {
  assert.throws(() => C.transferPortfolio(1, gestor, { from_owner_id: 2, to_owner_id: 3, motivo: 'x' }), /motivo/);
  assert.throws(() => C.transferPortfolio(1, gestor, { from_owner_id: 2, to_owner_id: 7, motivo: 'vendedor inativo' }), (e) => e.code === 'DESTINO_INATIVO');
  assert.throws(() => C.transferPortfolio(1, gestor, { from_owner_id: 2, to_owner_id: 8, motivo: 'usuário de outra empresa' }), (e) => e.status === 404);
  assert.throws(() => C.transferPortfolio(1, gestor, { from_owner_id: 2, to_owner_id: 3, customer_ids: [ids.o1], motivo: 'cliente de outra empresa' }), (e) => e.status === 409);
  assert.equal((await call(3, '/carteira/transferir', { method: 'POST', body: JSON.stringify({ from_owner_id: 2, to_owner_id: 3, motivo: 'sem permissão' }) })).status, 403);
  assert.throws(() => C.transferPortfolio(1, lion, { from_owner_id: 2, to_owner_id: 3, motivo: 'Lion tentando' }), (e) => e.status === 403);
  // só um cliente escolhido
  const one = C.transferPortfolio(1, gestor, { from_owner_id: 2, to_owner_id: 3, customer_ids: [ids.a2], motivo: 'Cliente pediu outro vendedor' });
  assert.equal(one.clientes, 1);
  assert.equal(db.prepare('SELECT owner_id FROM customers WHERE id = ?').pluck().get(ids.a2), 3);
  // o resto, com as oportunidades
  const res = await call(2, '/carteira/transferir', { method: 'POST', body: JSON.stringify({ from_owner_id: 2, to_owner_id: 3, motivo: 'Vendedor saiu da empresa', levar_oportunidades: true }) });
  assert.equal(res.status, 200);
  const all = await res.json();
  assert.equal(all.clientes, 2);
  assert.equal(all.oportunidades, 1);
  assert.equal(db.prepare("SELECT owner_id FROM opportunities WHERE customer_id = ? AND stage = 'novo'").pluck().get(ids.a1), 3);
  assert.equal(db.prepare("SELECT owner_id FROM opportunities WHERE customer_id = ? AND stage = 'ganho'").pluck().get(ids.a1), 2, 'ganha fica com quem vendeu');
  assert.equal(db.prepare('SELECT COUNT(*) FROM crm_owner_transfers WHERE company_id = 1').pluck().get(), 3);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'crm.carteira_transferida'").get());
  assert.equal(db.prepare('SELECT owner_id FROM customers WHERE id = ?').pluck().get(ids.o1), 8, 'outra empresa intocada');
  const h = C.transferHistory(1, atendente, {});
  assert.equal(h.length, 2);
  assert.throws(() => C.transferPortfolio(1, gestor, { from_owner_id: 2, to_owner_id: 3, motivo: 'carteira já vazia' }), (e) => e.code === 'VAZIA');
});

test('anexos do condutor: cifrados no disco, ver auditado, retirar com motivo; apagar arquivo só admin', async () => {
  const fd = new FormData();
  fd.append('type', 'cnh'); fd.append('expires_at', '2030-01-01');
  fd.append('file', new Blob([PNG], { type: 'image/png' }), 'cnh.png');
  const up = await call(3, `/condutores/driver/${ids.drv}/anexos`, { method: 'POST', body: fd });
  assert.equal(up.status, 200);
  const doc = await up.json();
  assert.equal(doc.type, 'cnh');
  assert.equal(doc.has_file, true);
  assert.equal(doc.file, undefined, 'nome do arquivo não sai na API');
  const row = db.prepare('SELECT * FROM crm_driver_documents WHERE id = ?').get(doc.id);
  const onDisk = fs.readFileSync(path.join(process.env.DATA_DIR, 'docs', row.file));
  assert.ok(!onDisk.includes(PNG.subarray(0, 8)), 'arquivo cifrado no disco');
  assert.equal(row.customer_id, ids.a1);
  const f = await call(3, `/anexos/${doc.id}/arquivo`);
  assert.equal(f.status, 200);
  assert.deepEqual(Buffer.from(await f.arrayBuffer()), PNG);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'crm.condutor_anexo_visualizado' AND entity_id = ?").get(String(doc.id)));
  assert.equal((await call(4, `/anexos/${doc.id}/arquivo`)).status, 403);
  assert.equal((await call(5, `/anexos/${doc.id}/arquivo`)).status, 404);
  assert.equal((await call(5, `/condutores/driver/${ids.drv}/anexos`)).status, 404);
  // condutor avulso, PDF; formato inválido recusado
  const pdf = C.saveDriverDoc(1, atendente, 'condutor', ids.cond, { type: 'cpf_rg', buffer: Buffer.from('%PDF-1.4 teste de anexo'), originalName: 'rg.pdf' });
  assert.equal(pdf.mime, 'application/pdf');
  assert.throws(() => C.saveDriverDoc(1, atendente, 'condutor', ids.cond, { type: 'cnh', buffer: Buffer.from('texto qualquer sem formato') }), (e) => e.code === 'FORMATO_INVALIDO');
  assert.throws(() => C.saveDriverDoc(1, atendente, 'xyz', ids.cond, { type: 'cnh', buffer: PNG }), (e) => e.code === 'TIPO');
  assert.throws(() => C.saveDriverDoc(1, lion, 'condutor', ids.cond, { type: 'cnh', buffer: PNG }), (e) => e.status === 403);
  // retirar: fica o registro e o arquivo; apagar o arquivo só o administrador
  const ret = C.removeDriverDoc(1, atendente, pdf.id, { motivo: 'Documento antigo' });
  assert.equal(ret.status, 'retirado');
  assert.equal(ret.has_file, true);
  assert.throws(() => C.removeDriverDoc(1, atendente, pdf.id, { motivo: 'apagar', apagar_arquivo: true }), (e) => e.status === 403);
  const del = C.removeDriverDoc(1, admin, pdf.id, { motivo: 'Pedido do titular', apagar_arquivo: true });
  assert.equal(del.has_file, false);
  const list = C.listDriverDocs(1, atendente, 'condutor', ids.cond);
  assert.equal(list.list.length, 1, 'registro continua');
});

test('LGPD: anonimizar o cliente apaga os arquivos dos condutores dele', async () => {
  const d = C.saveDriverDoc(1, atendente, 'driver', ids.drv, { type: 'comprovante_endereco', buffer: Buffer.from('%PDF-1.4 comprovante'), originalName: 'comp.pdf' });
  const { anonymizeHooks } = await import('../src/crm/customers.js');
  for (const h of anonymizeHooks) h(1, ids.a1);
  const row = db.prepare('SELECT file, file_deleted_at FROM crm_driver_documents WHERE id = ?').get(d.id);
  assert.equal(row.file, null);
  assert.ok(row.file_deleted_at);
});
