// SAL OWNER (119, src/portal/proprietario-repasse.js): regra da parceria por carro cadastrada pela equipe (sem padrão:
// sem regra = "a definir P-19"), "o que seria devido" no mês sem gerar conta a pagar, documentos do carro que a equipe
// libera para o proprietário. Permissões (frota.editar só pessoa; relatório com financeiro.ver), isolamento entre
// proprietários e entre empresas, Lion recusado. Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-cfp-owner-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, rp, portais, crm, frota, gestao;
const ADMIN = { type: 'user', user: { id: 1, name: 'Admin', role: 'admin', company_id: 1 } };
const AGENTE = { type: 'user', user: { id: 2, name: 'Agente', role: 'agent', company_id: 1, permissions: '[]' } }; // frota.ver, sem frota.editar/financeiro.ver
const OUTRA = { type: 'user', user: { id: 3, name: 'Admin 2', role: 'admin', company_id: 2 } };
const LION = { type: 'lion' };
const CPF_O = '39053344705';
const CPF_P = '52998224725';
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(200, 32)]);
const day = (n) => new Date(Date.now() - 4 * 3600 * 1000 + n * 86400000).toISOString().slice(0, 10);
const mesAtual = () => day(0).slice(0, 7);
const ids = {};
const contaO = { id: 901, audience: 'cliente', doc: CPF_O };
const contaP = { id: 902, audience: 'cliente', doc: CPF_P };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  rp = await import('../src/portal/proprietario-repasse.js');
  portais = await import('../src/portal/portais.js');
  crm = await import('../src/crm/customers.js');
  frota = await import('../src/frota/store.js');
  gestao = await import('../src/frota/gestao.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [ADMIN, AGENTE, OUTRA]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `o${a.user.id}`, a.user.role, a.user.company_id);
  ids.O = crm.createCustomer(1, ADMIN, { name: 'Olga Investidora', type: 'pf', doc: CPF_O, phone: '65933330000' }).id;
  ids.P = crm.createCustomer(1, ADMIN, { name: 'Paulo Investidor', type: 'pf', doc: CPF_P, phone: '65944440000' }).id;
  ids.V1 = frota.createVehicle(1, ADMIN, { plate: 'OWN1A11', brand: 'Fiat', model: 'Strada', purchase_date: day(-300) }).id;
  ids.V2 = frota.createVehicle(1, ADMIN, { plate: 'OWN2B22', brand: 'VW', model: 'Gol', purchase_date: day(-300) }).id;
  ids.V3 = frota.createVehicle(1, ADMIN, { plate: 'OWN3C33', brand: 'Renault', model: 'Kwid', purchase_date: day(-300) }).id;
  frota.startUse(1, ADMIN, ids.V1, { customer_name: 'Cliente X', doc: '11222333000181', start_date: day(-20), km_out: 1000, amount: '3.000,00', contract_ref: 'X-1' });
  portais.staffSetVehicleOwner(1, ADMIN, ids.V1, { doc: CPF_O, since: day(-200) });
  portais.staffSetVehicleOwner(1, ADMIN, ids.V2, { doc: CPF_O, since: day(-200) });
  portais.staffSetVehicleOwner(1, ADMIN, ids.V3, { doc: CPF_P, since: day(-200) });
  portais.staffSetProfile(1, ADMIN, ids.O, 'proprietario', true);
  portais.staffSetProfile(1, ADMIN, ids.P, 'proprietario', true);
});

test('sem regra: tudo "a definir (P-19)", nenhum valor inventado e nenhuma conta a pagar', () => {
  const finAntes = db.prepare('SELECT COUNT(*) FROM fin_entries').pluck().get();
  const r = rp.ownerRepasse(contaO, mesAtual());
  assert.deepEqual(r.list.map((x) => x.plate).sort(), ['OWN1A11', 'OWN2B22'], 'só os carros dela');
  assert.ok(r.list.every((x) => x.regra === null && x.devido_cents === null && /a definir/i.test(x.observacao) && !/P-19/.test(x.observacao)));
  assert.equal(r.total_devido_cents, null);
  assert.equal(r.sem_regra, 2);
  assert.match(r.aviso, /Não é pagamento/);
  assert.equal(db.prepare('SELECT COUNT(*) FROM fin_entries').pluck().get(), finAntes);
  assert.deepEqual(rp.staffRule(1, ADMIN, ids.V1).regra, null);
});

test('regra cadastrada pela equipe (pessoa com frota.editar): o que seria devido = base × percentual, sem gerar nada', () => {
  assert.throws(() => rp.staffSaveRule(1, AGENTE, ids.V1, { base: 'receita_bruta', owner_percent: 50 }), { status: 403 });
  assert.throws(() => rp.staffSaveRule(1, LION, ids.V1, { base: 'receita_bruta', owner_percent: 50 }), { status: 403 });
  assert.throws(() => rp.staffSaveRule(1, ADMIN, ids.V1, { base: 'faturamento', owner_percent: 50 }), { code: 'BASE_INVALIDA' });
  assert.throws(() => rp.staffSaveRule(1, ADMIN, ids.V1, { base: 'receita_bruta', owner_percent: 0 }), { code: 'PERCENTUAL_INVALIDO' });
  assert.throws(() => rp.staffSaveRule(1, ADMIN, ids.V1, { base: 'receita_bruta', owner_percent: 120 }), { code: 'PERCENTUAL_INVALIDO' });
  assert.throws(() => rp.staffSaveRule(2, OUTRA, ids.V1, { base: 'receita_bruta', owner_percent: 50 }), { status: 404 }, 'outra empresa não acha o carro');
  const s = rp.staffSaveRule(1, ADMIN, ids.V1, { base: 'receita_bruta', owner_percent: '37,5', notes: 'Contrato de parceria nº 12' });
  assert.equal(s.regra.owner_percent, 37.5);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'frota.repasse_regra' AND entity_id = ?").get(String(ids.V1)));
  const finAntes = db.prepare('SELECT COUNT(*) FROM fin_entries').pluck().get();
  const r = rp.ownerRepasse(contaO, mesAtual());
  const v1 = r.list.find((x) => x.plate === 'OWN1A11');
  assert.ok(v1.revenue_cents > 0, 'tem receita no mês'); assert.equal(v1.base_cents, v1.revenue_cents);
  assert.equal(v1.devido_cents, Math.round(v1.base_cents * 0.375));
  assert.equal(r.total_devido_cents, v1.devido_cents, 'só os carros com regra somam');
  assert.equal(r.sem_regra, 1);
  assert.equal(db.prepare('SELECT COUNT(*) FROM fin_entries').pluck().get(), finAntes, 'nenhuma conta a pagar');
  // base resultado negativo → zero
  rp.staffSaveRule(1, ADMIN, ids.V2, { base: 'resultado', owner_percent: 50 });
  const v2 = rp.ownerRepasse(contaO, mesAtual()).list.find((x) => x.plate === 'OWN2B22');
  assert.ok(v2.devido_cents >= 0);
  if (v2.result_cents < 0) assert.match(v2.observacao, /negativo/);
  // tirar a regra volta para "a definir"
  rp.staffSaveRule(1, ADMIN, ids.V2, { base: '' });
  assert.equal(rp.staffRule(1, ADMIN, ids.V2).regra, null);
});

test('isolamento: o outro proprietário não vê os carros nem a regra; perfil desligado = 403; mês inválido', () => {
  const p = rp.ownerRepasse(contaP, mesAtual());
  assert.deepEqual(p.list.map((x) => x.plate), ['OWN3C33']);
  assert.equal(p.list[0].regra, null);
  assert.throws(() => rp.ownerRepasse({ id: 903, audience: 'cliente', doc: '11144477735' }, mesAtual()), { status: 403 });
  assert.throws(() => rp.ownerRepasse(contaO, '2026-13'), { code: 'MES_INVALIDO' });
  portais.staffSetProfile(1, ADMIN, ids.P, 'proprietario', false);
  assert.throws(() => rp.ownerRepasse(contaP, mesAtual()), { status: 403 });
  assert.throws(() => rp.ownerDocs(contaP), { status: 403 });
  portais.staffSetProfile(1, ADMIN, ids.P, 'proprietario', true);
});

test('relatório da equipe (financeiro.ver): por proprietário, sem gerar nada; agente 403; outra empresa vazia', () => {
  assert.throws(() => rp.staffRepasseReport(1, AGENTE, mesAtual()), { status: 403 });
  const r = rp.staffRepasseReport(1, ADMIN, mesAtual());
  const o = r.owners.find((x) => x.customer_id === ids.O);
  assert.equal(o.list.length, 2);
  assert.equal(o.total_devido_cents, o.list.find((x) => x.plate === 'OWN1A11').devido_cents);
  assert.ok(r.owners.find((x) => x.customer_id === ids.P).total_devido_cents === null);
  assert.match(r.aviso, /nenhuma conta a pagar/);
  assert.deepEqual(rp.staffRepasseReport(2, OUTRA, mesAtual()).owners, []);
});

test('documentos: o proprietário só vê os que a equipe liberou, só dos carros dele; baixar é auditado', () => {
  const docs = gestao.addDoc(1, ADMIN, ids.V1, { kind: 'crlv', due_date: day(200), number: 'CRLV-1' }, { buffer: PDF, originalname: 'crlv.pdf' });
  const crlv = docs.list.find((d) => d.kind === 'crlv');
  const p3 = gestao.addDoc(1, ADMIN, ids.V3, { kind: 'seguro', due_date: day(200), amount: '3600', valid_from: day(-165), valid_to: day(200) } /* 149: valor e vigência */, { buffer: PDF, originalname: 'apolice.pdf' }).list[0];
  assert.deepEqual(rp.ownerDocs(contaO).list, [], 'padrão: nenhum documento liberado');
  assert.throws(() => rp.ownerDocFile(contaO, crlv.id), { status: 404 });
  assert.throws(() => rp.staffSetDocVisible(1, AGENTE, crlv.id, true), { status: 403 });
  assert.throws(() => rp.staffSetDocVisible(1, LION, crlv.id, true), { status: 403 });
  assert.throws(() => rp.staffSetDocVisible(2, OUTRA, crlv.id, true), { status: 404 });
  const s = rp.staffSetDocVisible(1, ADMIN, crlv.id, true);
  assert.equal(s.list.find((d) => d.id === crlv.id).owner_visible, true);
  rp.staffSetDocVisible(1, ADMIN, p3.id, true);
  const l = rp.ownerDocs(contaO).list;
  assert.deepEqual(l.map((d) => d.id), [crlv.id], 'o documento do carro do outro não aparece');
  const f = rp.ownerDocFile(contaO, crlv.id);
  assert.ok(f.buffer.equals(PDF));
  assert.throws(() => rp.ownerDocFile(contaO, p3.id), { status: 404 });
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'portal.proprietario_documento' AND entity_id = ?").get(String(crlv.id)));
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'frota.documento_proprietario'").get());
  // desmarcar corta
  rp.staffSetDocVisible(1, ADMIN, crlv.id, false);
  assert.deepEqual(rp.ownerDocs(contaO).list, []);
});
