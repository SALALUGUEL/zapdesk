// Frente 180 — LGPD nas frentes 169 e 171. Dados FICTÍCIOS.
//  1. Anonimizar o cliente limpa a cópia de origem do LOCAVIA (migr_raw) e apaga os anexos importados ligados a ele.
//  2. Anonimizar o cliente limpa o cadastro do condutor avulso que virou esse cliente ("Gerar cliente").
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-180-lgpd-'));
let db, CU, ML;
const admin = { type: 'user', user: { id: 1, name: 'Admin', role: 'admin', company_id: 1, permissions: '[]' } };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  CU = await import('../src/crm/customers.js');
  ML = await import('../src/migracao-locavia.js');
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (1, 'Admin', 'u180l1', 'x', 'admin', 1)").run();
});

test('180: anonimizar o cliente limpa os dados de origem da migração e apaga os anexos importados dele', () => {
  const c = CU.createCustomer(1, admin, { type: 'pf', name: 'Fulano Ficticio da Silva', doc: '52998224725', phone: '65999990000', source: 'manual' });
  const outro = CU.createCustomer(1, admin, { type: 'pf', name: 'Beltrano Ficticio', doc: '11144477735', phone: '65999990001', source: 'manual' });
  const t = Math.floor(Date.now() / 1000);
  const lote = Number(db.prepare("INSERT INTO migr_batches (company_id, entity, headers_json, status, created_at, updated_at) VALUES (1, 'clientes', '[]', 'importado', ?, ?)").run(t, t).lastInsertRowid);
  const raw = (id, nome) => Number(db.prepare("INSERT INTO migr_raw (company_id, batch_id, entity, source_key, line, target_table, target_id, data_json, unmapped_json, created_at) VALUES (1, ?, 'clientes', ?, 1, 'customers', ?, ?, ?, ?)")
    .run(lote, `K${id}`, id, JSON.stringify({ Nome: nome, CPF: '529.982.247-25', RG: '1234567', Mae: 'Maria Ficticia' }), JSON.stringify([{ coluna: 'Mae', valor: 'Maria Ficticia' }]), t).lastInsertRowid);
  const r1 = raw(c.id, 'Fulano Ficticio da Silva'); const r2 = raw(outro.id, 'Beltrano Ficticio');
  const dir = path.join(process.env.DATA_DIR, 'migracao-anexos'); fs.mkdirSync(dir, { recursive: true });
  const anexo = (id, file) => { fs.writeFileSync(path.join(dir, file), 'cifrado');
    return Number(db.prepare("INSERT INTO migr_attachments (company_id, entity, source_key, target_table, target_id, file, file_name, mime, size, sha256, created_at) VALUES (1, 'clientes', ?, 'customers', ?, ?, 'cnh.pdf', 'application/pdf', 7, ?, ?)").run(`K${id}`, id, file, file, t).lastInsertRowid); };
  const a1 = anexo(c.id, 'aaaa.bin'); const a2 = anexo(outro.id, 'bbbb.bin');

  CU.anonymizeCustomer(1, admin, c.id, 'pedido do titular');

  const row = db.prepare('SELECT * FROM migr_raw WHERE id = ?').get(r1);
  assert.ok(row, 'a linha de origem fica (rastro do lote)');
  assert.doesNotMatch(row.data_json + row.unmapped_json, /Fulano|529|1234567|Maria/, 'sem dado pessoal na cópia de origem');
  assert.equal(db.prepare('SELECT COUNT(*) FROM migr_attachments WHERE id = ?').pluck().get(a1), 0, 'anexo importado apagado');
  assert.equal(fs.existsSync(path.join(dir, 'aaaa.bin')), false, 'arquivo apagado do disco');
  assert.deepEqual(ML.originOf(1, admin, 'customers', c.id).anexos, []);
  // o outro cliente não é tocado
  assert.match(db.prepare('SELECT data_json FROM migr_raw WHERE id = ?').pluck().get(r2), /Beltrano/);
  assert.equal(db.prepare('SELECT COUNT(*) FROM migr_attachments WHERE id = ?').pluck().get(a2), 1);
  assert.equal(fs.existsSync(path.join(dir, 'bbbb.bin')), true);
});

test('180: anonimizar o cliente limpa o condutor avulso que virou esse cliente', async () => {
  const P = await import('../src/crm/pessoas-locavia.js');
  const t = Math.floor(Date.now() / 1000);
  const ins = (name, cpf) => Number(db.prepare("INSERT INTO crm_condutores (company_id, name, cpf, cnh_number, phone, rg, mother_name, email, created_at, updated_at) VALUES (1, ?, ?, '01234567890', '65988887777', '7654321', 'Joana Ficticia', 'cond@example.com', ?, ?)").run(name, cpf, t, t).lastInsertRowid);
  const d = ins('Ciclano Ficticio Condutor', '39053344705'); const outro = ins('Outro Condutor Ficticio', '86288366757');
  const g = P.generateCustomerFromDriver(1, admin, 'avulso', d);
  CU.anonymizeCustomer(1, admin, g.customer_id, 'pedido do titular');
  const row = db.prepare('SELECT * FROM crm_condutores WHERE id = ?').get(d);
  assert.equal(row.name, `Titular anonimizado #${g.customer_id}`);
  for (const k of ['cpf', 'cnh_number', 'phone', 'rg', 'mother_name', 'email']) assert.equal(row[k], null, k);
  assert.equal(db.prepare('SELECT name FROM crm_condutores WHERE id = ?').pluck().get(outro), 'Outro Condutor Ficticio');
});
