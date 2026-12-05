// Testes do CRM: validação de CPF/CNPJ, cadastro sem duplicidade, união e isolamento por empresa. Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-crm-'));

let db, crm, v;
const admin = { type: 'user', user: { id: 1, name: 'Admin', role: 'admin', company_id: 1 } };
const agent = { type: 'user', user: { id: 1, name: 'Atendente', role: 'agent', company_id: 1, permissions: '[]' } };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  crm = await import('../src/crm/customers.js');
  v = await import('../src/core/validate.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra locadora', 'outra', 0)").run();
});

test('CPF e CNPJ: dígitos verificadores', () => {
  assert.equal(v.isCpf('529.982.247-25'), true);
  assert.equal(v.isCpf('529.982.247-24'), false);
  assert.equal(v.isCpf('111.111.111-11'), false);
  assert.equal(v.isCnpj('11.222.333/0001-81'), true);
  assert.equal(v.isCnpj('11.222.333/0001-80'), false);
  assert.equal(v.normPhone('(65) 99999-0000'), '5565999990000');
  assert.equal(v.isoDate('31/02/2027'), null);
  assert.equal(v.isoDate('28/02/2027'), '2027-02-28');
});

test('cadastro recusa CPF inválido e CPF repetido', () => {
  assert.throws(() => crm.createCustomer(1, agent, { name: 'X', doc: '12345678900' }), { code: 'CPF_INVALIDO' });
  const c = crm.createCustomer(1, agent, { name: 'João Silva', doc: '52998224725', phone: '65988887777' });
  assert.equal(c.doc, '52998224725');
  assert.equal(c.phone, '5565988887777');
  assert.throws(() => crm.createCustomer(1, agent, { name: 'Outro', doc: '529.982.247-25' }), { code: 'DOC_DUPLICADO' });
  // mesmo telefone em outro cadastro também é bloqueado
  assert.throws(() => crm.createCustomer(1, agent, { name: 'Outro', phone: '65 98888-7777' }), { code: 'CONTATO_DE_OUTRO_CLIENTE' });
});

test('conversa do WhatsApp vira cliente sem duplicar', () => {
  const chat = { id: '5565977776666@s.whatsapp.net', phone: '5565977776666', name: 'Maria' };
  const a = crm.customerForChat(1, agent, chat);
  const b = crm.customerForChat(1, agent, chat);
  assert.equal(a.id, b.id);
  // conversa @lid com o mesmo CPF da ficha acha o mesmo cliente
  crm.updateCustomer(1, agent, a.id, { doc: '11144477735' });
  const c = crm.customerForChat(1, agent, { id: '9999@lid', name: 'Maria (outro aparelho)', doc: '111.444.777-35' });
  assert.equal(c.id, a.id);
  assert.throws(() => crm.customerForChat(1, agent, { id: '123@g.us' }), { code: 'CONVERSA_INVALIDA' });
});

test('unir cadastros move contatos e notas', () => {
  const a = crm.createCustomer(1, agent, { name: 'Pedro Souza', phone: '65911112222' });
  const b = crm.createCustomer(1, agent, { name: 'Pedro Souza', email: 'pedro@exemplo.com', city: 'Cuiabá' });
  crm.addNote(1, agent, b.id, 'Prefere SUV');
  assert.ok(crm.possibleDuplicates(1, a.id).some((d) => d.id === b.id));
  const m = crm.mergeCustomers(1, agent, a.id, b.id);
  assert.equal(m.email, 'pedro@exemplo.com');
  assert.equal(m.city, 'Cuiabá');
  const d = crm.customerDetail(1, a.id);
  assert.ok(d.identities.some((i) => i.channel === 'email'));
  assert.ok(d.history.some((n) => n.text === 'Prefere SUV'));
  assert.throws(() => crm.getCustomer(1, b.id), { code: 'NAO_ENCONTRADO' });
});

test('funil: perda exige motivo; ganho vira cliente', () => {
  const c = crm.createCustomer(1, agent, { name: 'Ana Lead' });
  const o = crm.saveOpportunity(1, agent, null, { customer_id: c.id, title: 'SUV 7 dias', value_cents: 150000 });
  assert.throws(() => crm.saveOpportunity(1, agent, o, { stage: 'perdido' }), { code: 'MOTIVO_OBRIGATORIO' });
  crm.saveOpportunity(1, agent, o, { stage: 'ganho' });
  assert.equal(crm.getCustomer(1, c.id).stage, 'cliente');
});

test('isolamento: empresa 2 não enxerga clientes da empresa 1', () => {
  const c = crm.createCustomer(1, agent, { name: 'Cliente da 1', doc: '39053344705' });
  assert.throws(() => crm.getCustomer(2, c.id), { code: 'NAO_ENCONTRADO' });
  assert.equal(crm.listCustomers(2).length, 0);
  // o mesmo CPF pode existir em outra empresa
  const other = crm.createCustomer(2, { type: 'user', user: { id: 9, role: 'admin', company_id: 2 } }, { name: 'Cliente da 2', doc: '39053344705' });
  assert.notEqual(other.id, c.id);
  assert.throws(() => crm.mergeCustomers(2, admin, other.id, c.id), { code: 'NAO_ENCONTRADO' });
});

test('LGPD: anonimizar apaga dados pessoais e só admin pode', () => {
  const c = crm.createCustomer(1, agent, { name: 'Titular', doc: '15350946056', phone: '65933334444', email: 't@exemplo.com' });
  assert.throws(() => crm.anonymizeCustomer(1, agent, c.id, 'pedido'), { code: 'SEM_PERMISSAO' });
  crm.anonymizeCustomer(1, admin, c.id, 'pedido do titular');
  const a = crm.getCustomer(1, c.id);
  assert.equal(a.doc, null);
  assert.equal(a.phone, null);
  assert.match(a.name, /anonimizado/);
  assert.equal(crm.findByIdentity(1, 'whatsapp', '5565933334444'), null);
  assert.throws(() => crm.updateCustomer(1, agent, c.id, { name: 'Volta' }), { code: 'ANONIMIZADO' });
});
