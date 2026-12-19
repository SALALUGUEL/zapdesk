// SAL CORE rodada 2 (108): (a) presença online/ausente separada por empresa — mesmo evento "presence", mesmo formato,
// só a lista da empresa de cada um; (b) unidade opcional nos lançamentos contábeis gerados de origens com unidade e
// filtro por unidade no balancete/DRE/razão — sem filtro, nada muda. Sem rede. Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-core-pres-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, pres, ct, fat, emp;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const leitor = U(2, 'agent', 1, '["contabil.ver"]');
const outra = U(6, 'admin', 2);
const lion = { type: 'lion' };
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const acc = (code) => db.prepare('SELECT id FROM acc_accounts WHERE company_id = 1 AND code = ?').pluck().get(code);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  pres = await import('../src/core/presenca.js');
  ct = await import('../src/contabilidade.js');
  fat = await import('../src/faturamento.js');
  emp = await import('../src/empresas.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid, presence] of [[1, 1, 'online'], [2, 1, 'ausente'], [3, 0, 'online'], [6, 2, 'online'], [7, 2, 'ausente']]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
    db.prepare('UPDATE users SET company_id = ?, presence = ?, active = 1 WHERE id = ?').run(cid, presence, id);
  }
  db.prepare("UPDATE users SET role = 'admin' WHERE id IN (1, 6)").run();
});

test('presença: cada empresa vê só a sua equipe; sem empresa informada (uso interno) a lista é a de sempre', () => {
  const connected = new Set([1, 2, 6]);
  const all = pres.presenceFor(connected);
  assert.ok([1, 2, 3, 6, 7].every((id) => all.some((u) => u.id === id)), 'null = todas, como antes');
  const c1 = pres.presenceFor(connected, 1);
  assert.deepEqual(c1.map((u) => u.id).filter((id) => [1, 2, 3, 6, 7].includes(id)).sort(), [1, 2, 3], 'company_id 0 conta como empresa 1 (como em companyOf)');
  assert.deepEqual(c1.find((u) => u.id === 2), { id: 2, name: 'U2', status: 'ausente', chosen: 'ausente' }, 'mesmo formato');
  assert.equal(c1.find((u) => u.id === 3).status, 'offline', 'fechado = offline');
  const c2 = pres.presenceFor(connected, 2);
  assert.deepEqual(c2.map((u) => u.id).sort(), [6, 7]);
});

test('presença em tempo real: mesmo evento "presence", cada socket recebe a lista da sua empresa', () => {
  const sent = [];
  const sock = (user) => ({ data: { user }, emit: (ev, payload) => sent.push({ user: user.id, ev, ids: payload.map((p) => p.id) }) });
  pres.emitPresenceByCompany([sock({ id: 1, company_id: 1 }), sock({ id: 6, company_id: 2 }), sock({ id: 2, company_id: 1 })]);
  assert.equal(sent.length, 3);
  assert.ok(sent.every((s) => s.ev === 'presence'));
  assert.equal(sent.find((s) => s.user === 6).ids.some((id) => [1, 2, 3].includes(id)), false, 'empresa 2 não vê a equipe da 1');
  assert.equal(sent.find((s) => s.user === 1).ids.some((id) => [6, 7].includes(id)), false, 'empresa 1 não vê a equipe da 2');
  const s6 = sent.find((s) => s.user === 6);
  assert.deepEqual(s6.ids.sort(), [6, 7]);
});

test('contabilidade: rascunho gerado de fatura com unidade leva a unidade; manual fica sem; filtro por unidade nos relatórios', () => {
  ct.seedSuggested(1, admin);
  const ent = emp.createEntity(1, admin, { razao: 'SAL Contábil Unidade Ltda', cnpj: '11222333000181' }).id;
  const u1 = Number(db.prepare("INSERT INTO units (company_id, entity_id, name, active, created_at, updated_at) VALUES (1, ?, 'Cuiabá', 1, 0, 0)").run(ent).lastInsertRowid);
  const uOutra = Number(db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (2, 'Filial outra', 1, 0, 0)").run().lastInsertRowid);
  const day = today();
  const inv = fat.issueInvoice(1, admin, { entity_id: ent, customer_doc: '529.982.247-25', customer_name: 'Cliente Unidade', issue_date: day, due_date: '2099-12-31', create_fin: 0, items: [{ description: 'Diárias', qty: 1, unit: '600,00' }] });
  db.prepare('UPDATE invoices SET unit_id = ? WHERE id = ?').run(u1, inv.id);
  const g = ct.generate(1, admin, { from: day, to: day, entity_id: ent });
  const fe = db.prepare("SELECT * FROM acc_entries WHERE source_type = 'fatura' AND source_id = ?").get(inv.id);
  assert.ok(g.ids.includes(fe.id));
  assert.equal(fe.unit_id, u1, 'unidade da fatura vai para o lançamento');
  assert.equal(ct.entryDetail(1, leitor, fe.id).unit_name, 'Cuiabá');
  ct.postEntry(1, admin, fe.id);
  const man = ct.createEntry(1, admin, { entity_id: ent, date: day, history: 'Despesa manual sem unidade', lines: [{ account_id: acc('4.1.01'), debit: '100,00' }, { account_id: acc('1.1.1.01'), credit: '100,00' }], lancar: 1 });
  assert.equal(db.prepare('SELECT unit_id FROM acc_entries WHERE id = ?').pluck().get(man.id), null);
  const q = { from: day, to: day, entity_id: ent };
  // sem filtro: tudo, exatamente como antes (unit_id vazio = sem filtro)
  const b0 = ct.balancete(1, leitor, q);
  assert.equal(b0.totals.debitos_cents, 70000);
  assert.equal(b0.unit, undefined, 'sem filtro: resposta sem campos novos');
  assert.deepEqual(ct.balancete(1, leitor, { ...q, unit_id: '' }), b0);
  const d0 = ct.dre(1, leitor, q);
  assert.equal(d0.resultado_cents, 50000);
  // com filtro: só o lançamento com a unidade
  const b1 = ct.balancete(1, leitor, { ...q, unit_id: u1 });
  assert.equal(b1.totals.debitos_cents, 60000);
  assert.equal(b1.totals.ok, true, 'um subconjunto de lançamentos balanceados continua fechando');
  assert.match(b1.unit_note, /manuais/);
  assert.equal(ct.dre(1, leitor, { ...q, unit_id: u1 }).resultado_cents, 60000);
  const rz = ct.razao(1, leitor, { ...q, unit_id: u1, account_id: acc('3.1.01') });
  assert.equal(rz.lines.length, 1);
  assert.throws(() => ct.balancete(1, leitor, { ...q, unit_id: uOutra }), { code: 'UNIDADE_INVALIDA' });
  // estorno herda a unidade (o filtro por unidade zera junto)
  const rv = ct.reverseEntry(1, admin, fe.id, { reason: 'teste de unidade' });
  assert.equal(db.prepare('SELECT unit_id FROM acc_entries WHERE id = ?').pluck().get(rv.id), u1);
  assert.equal(ct.dre(1, leitor, { ...q, unit_id: u1 }).resultado_cents, 0);
  // permissões de sempre
  assert.throws(() => ct.balancete(1, lion, { ...q, unit_id: u1 }));
  assert.throws(() => ct.balancete(2, outra, { ...q, entity_id: '', unit_id: u1 }), { code: 'UNIDADE_INVALIDA' });
  const fileHtml = ct.reportFile(1, leitor, 'dre', 'html', { ...q, unit_id: u1 });
  assert.match(fileHtml.body, /unidade Cuiabá/);
});
