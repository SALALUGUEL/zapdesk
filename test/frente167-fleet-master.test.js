// Frente 167 — Contrato Master Fleet/CaaS (src/fleet-master/*), pelas rotas HTTP e pelo store:
// master com numeração do LOCAVIA, abas filhas (itens, serviços, placas, pessoas, pagamentos), gerar contratos com
// movimentação na Frota, Calcular → Fechar → Faturar (RASCUNHO) → aprovação humana (fatura no Faturamento) → novo
// ciclo; fatura antecipada abatida; encerramento com pró-rata, avaria e taxa; medição (gerar, PDF, aprovar/reprovar,
// enviar sem SMTP); nota de débito com numeração própria e lançamento no Financeiro; tarifas CaaS (CSV);
// decisões do dono de 21/12/2026 (taxa administrativa padrão 20%, desconto acima de 10% só com alçada superior,
// inadimplente bloqueado e só o administrador desbloqueia); permissões (403), isolamento entre empresas (404),
// escopo de unidade e Lion bloqueado.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-167-fleet-'));
delete process.env.SMTP_HOST; delete process.env.SMTP_URL;

let db, S, perms, f, server, base;
const U = (id, role, company_id, permissions = '[]') => ({ id, name: `U${id}`, role, company_id, permissions });
const users = {
  1: U(1, 'admin', 1),
  2: U(2, 'agent', 1, '["fleet.ver","fleet.editar"]'),
  3: U(3, 'agent', 1, '["fleet.ver","fleet.faturar"]'),
  4: U(4, 'agent', 1, '["fleet.ver","fleet.aprovar","fleet.encerrar","faturamento.emitir","faturamento.ver"]'),
  5: U(5, 'admin', 2),
  6: U(6, 'agent', 1, '["fleet.ver","fleet.editar"]'),
  7: U(7, 'agent', 1, '[]'),
  8: U(8, 'agent', 1, '["fleet.ver","fleet.aprovar"]'),
};
const actor = (id) => ({ type: 'user', user: users[id] });
const lion = { type: 'lion' };
const CPF = '52998224725';
const CNPJ_SAL = '11222333000181';
const CNPJ_CLI = '11444777000161';
// datas de emissão sempre no futuro e numa segunda-feira (as cobranças criadas não podem já nascer vencidas)
const segunda = (diasMin) => { const d = new Date(Date.now() + diasMin * 86400000); while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
const EMISSAO1 = segunda(20); const EMISSAO2 = segunda(30); const EMISSAO3 = segunda(40);
let unitA, unitB, entity, vehicle1;

const call = async (method, url, user, body) => {
  const r = await fetch(`${base}${url}`, { method, headers: { 'x-user': String(user), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json() : ct.includes('pdf') ? Buffer.from(await r.arrayBuffer()) : await r.text();
  return { status: r.status, data };
};

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  S = await import('../src/fleet-master/store.js');
  perms = await import('../src/core/permissions.js');
  f = await import('../src/frota/store.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const u of Object.values(users)) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(u.id, u.name, `u167_${u.id}`, u.role, u.company_id);
  const t = Math.floor(Date.now() / 1000);
  db.prepare('UPDATE legal_entities SET is_default = 0 WHERE company_id = 1').run();
  entity = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'SAL Locadora Teste Ltda', 'SAL', ?, 1, 1, ?, ?)").run(CNPJ_SAL, t, t).lastInsertRowid);
  unitA = Number(db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Unidade A 167', 1, ?, ?)").run(t, t).lastInsertRowid);
  unitB = Number(db.prepare("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Unidade B 167', 1, ?, ?)").run(t, t).lastInsertRowid);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (6, 1, 1, 0)').run();
  db.prepare('INSERT OR IGNORE INTO user_units (user_id, unit_id) VALUES (6, ?)').run(unitA);
  vehicle1 = f.createVehicle(1, actor(1), { plate: 'ABC1D23', brand: 'Fiat', model: 'Strada', km: 10000 }).id;
  const express = (await import('express')).default;
  const { fleetMasterRouter } = await import('../src/fleet-master/routes.js');
  await S.loadFrota();
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/fleet-master', fleetMasterRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

const st = {};

test('167: permissões novas são só de pessoas e o Lion não faz nada no módulo', async () => {
  for (const p of ['fleet.ver', 'fleet.editar', 'fleet.encerrar', 'fleet.faturar', 'fleet.aprovar']) {
    assert.ok(perms.PERMISSIONS[p], p);
    assert.ok(perms.HUMAN_ONLY.has(p), `${p} no HUMAN_ONLY`);
    assert.equal(perms.can(lion, p), false);
  }
  assert.throws(() => S.meta(1, lion), /Lion|pessoas/);
  assert.throws(() => S.createMaster(1, lion, { customer_name: 'X', customer_doc: CPF, entity_id: entity }), /Lion|pessoas/);
  assert.throws(() => S.calculate(1, lion, { contracts: [1] }), /Lion|pessoas/);
  assert.throws(() => S.unblockCustomer(1, lion, { doc: CPF, reason: 'qualquer' }), /Lion|pessoas/);
  await assert.rejects(() => S.approveDraft(1, lion, 1), /Lion|pessoas/);
  assert.equal((await call('GET', '/api/fleet-master/meta', 7)).status, 403);
  const meta = await call('GET', '/api/fleet-master/meta', 2);
  assert.equal(meta.status, 200);
  assert.deepEqual(meta.data.config, { admin_fee_kind: 'pct', admin_fee_value: 2000, max_discount_pct_e2: 1000, late_hours_rule: 'hora_extra', km_franchise_partial: 'inteira' }, 'padrões decididos pelo dono em 21/12/2026 (178: franquia inteira enquanto a empresa não tem a opção gravada)');
});

test('167: criar master (numeração do LOCAVIA, validações) e só com fleet.editar', async () => {
  const body = { number: 5000, entity_id: entity, kind: 'fleet', charge_km_excess: 1, customer_name: 'Cliente Frota 167', customer_doc: CNPJ_CLI, customer_email: 'frota167@example.com', renewal_type: 'mes_cheio', unit_id: unitA };
  assert.equal((await call('POST', '/api/fleet-master/masters', 3, body)).status, 403);
  assert.equal((await call('POST', '/api/fleet-master/masters', 2, { ...body, customer_doc: '123' })).status, 400);
  assert.equal((await call('POST', '/api/fleet-master/masters', 2, { ...body, number: 5001, renewal_type: 'especifico' })).data.code, 'PERIODO_DIAS');
  const r = await call('POST', '/api/fleet-master/masters', 2, body);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.number, 5000);
  assert.equal(r.data.description, 'Cliente Frota 167', 'descrição sugerida pelo cliente');
  assert.equal(r.data.status, 'aberto');
  assert.equal(r.data.damage_fee_kind, 'padrao');
  assert.deepEqual(r.data.admin_fee, { kind: 'pct', value: 2000, padrao: true });
  st.master = r.data.id;
  assert.equal((await call('POST', '/api/fleet-master/masters', 2, body)).status, 409);
  const prox = await call('POST', '/api/fleet-master/masters', 1, { ...body, number: undefined, unit_id: unitB, customer_name: 'Outro cliente' });
  assert.equal(prox.data.number, 5001, 'sem número = o próximo');
  st.masterB = prox.data.id;
});

test('167: abas filhas — item, serviço flexível, placas (limite pela quantidade), pessoas e pagamento', async () => {
  const m = st.master;
  let r = await call('POST', `/api/fleet-master/filhos/itens/${m}`, 2, { model_name: 'Fiat Strada', qty: 2, period_cents: 300000, km_cents: 150, franchise_km: 1000, extra_hour_cents: 2000, pickup_location: 'Matriz', equipment: ['Rastreador', 'Película'] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const item = r.data.itens[0];
  assert.deepEqual(item.equipment, ['Rastreador', 'Película']);
  assert.equal(item.nominal_total_cents, 600000);
  r = await call('POST', `/api/fleet-master/filhos/servicos/${item.id}`, 2, { description: 'Seguro APP', unit_cents: 5000, qty: 1, flexible: 1, times_total: 2 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  for (const plate of ['ABC1D23', 'DEF4G56']) {
    r = await call('POST', `/api/fleet-master/filhos/veiculos/${item.id}`, 2, { plate, driver_name: 'Motorista' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }
  r = await call('POST', `/api/fleet-master/filhos/veiculos/${item.id}`, 2, { plate: 'GHI7J89' });
  assert.equal(r.status, 409); assert.equal(r.data.code, 'QUANTIDADE');
  assert.equal((await call('POST', `/api/fleet-master/filhos/pessoas/${m}`, 2, { name: 'Avalista 167', doc: CPF, role: 'avalista' })).status, 200);
  r = await call('POST', `/api/fleet-master/filhos/pagamentos/${m}`, 2, { method: 'cartao_credito', card_last4: '4111111111111111', installments: 1 });
  assert.equal(r.data.code, 'CARTAO', 'nunca guarda o número inteiro do cartão');
  r = await call('POST', `/api/fleet-master/filhos/pagamentos/${m}`, 2, { method: 'boleto', installments: 1, weekend_rule: 'postergar', principal: 1 });
  assert.equal(r.status, 200);
  assert.equal(r.data.pagamentos[0].principal, 1);
  assert.equal(r.data.itens[0].vehicles.length, 2);
});

test('167: gerar contratos — um por placa, movimentação na Frota, master em vigência', async () => {
  const m = (await call('GET', `/api/fleet-master/masters/${st.master}`, 2)).data;
  const vs = m.itens[0].vehicles.map((v) => v.id);
  const r = await call('POST', `/api/fleet-master/masters/${st.master}/gerar-contratos`, 2, { start_at: '2026-06-01T10:00', vehicles: vs, gerar_movimentacao: 1, movement_at: '2026-06-01T10:00' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.created.length, 2);
  assert.equal(r.data.master.status, 'em_vigencia');
  [st.c1, st.c2] = r.data.created;
  const c1 = (await call('GET', `/api/fleet-master/contratos/${st.c1}`, 2)).data;
  assert.equal(c1.end_at, '2026-07-01T10:00');
  assert.equal(c1.start_km, 10000);
  assert.ok(c1.fleet_use_id, 'saída registrada na Frota');
  const use = db.prepare('SELECT * FROM fleet_uses WHERE id = ?').get(c1.fleet_use_id);
  assert.equal(use.vehicle_id, vehicle1); assert.equal(use.returned_at, null);
  assert.equal((await call('POST', `/api/fleet-master/masters/${st.master}/gerar-contratos`, 2, { start_at: '2026-06-01T10:00', vehicles: vs })).status, 409);
});

test('167: desconto acima de 10% só com a alçada superior (fleet.aprovar/administrador), auditado', async () => {
  let r = await call('PUT', `/api/fleet-master/contratos/${st.c2}`, 2, { discount_pct_e2: 1500 });
  assert.equal(r.status, 403); assert.equal(r.data.code, 'DESCONTO_ALCADA');
  assert.equal((await call('PUT', `/api/fleet-master/contratos/${st.c2}`, 2, { discount_pct_e2: 1000 })).status, 200, '10% passa');
  assert.equal((await call('PUT', `/api/fleet-master/masters/${st.master}`, 2, { discount_pct_e2: 1100 })).data.code, 'DESCONTO_ALCADA');
  r = await call('PUT', `/api/fleet-master/contratos/${st.c2}`, 1, { discount_pct_e2: 1500 });
  assert.equal(r.status, 200);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'fleet.desconto_acima_alcada'").get());
  assert.equal((await call('PUT', `/api/fleet-master/contratos/${st.c2}`, 2, { discount_pct_e2: 0 })).status, 200);
});

test('167: Calcular → Fechar → Faturar gera RASCUNHO; aprovar (fleet.aprovar + faturamento.emitir) emite e renova', async () => {
  const ids = [st.c1, st.c2];
  assert.equal((await call('POST', '/api/fleet-master/calcular', 2, { contracts: ids })).status, 403);
  let r = await call('POST', '/api/fleet-master/calcular', 3, { contracts: ids, km: { [st.c1]: 11500 } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const t1 = r.data.calculated.find((x) => x.id === st.c1);
  assert.equal(t1.total_cents, 300000 + 75000 + 5000, 'locação + 500 km excedentes × R$1,50 + serviço parcela 1');
  assert.ok(t1.lines.some((l) => /parcela 1 de 2/.test(l.description)));
  assert.equal((await call('POST', '/api/fleet-master/faturar', 3, { contracts: ids })).data.code, 'NAO_FECHADO');
  assert.equal((await call('POST', '/api/fleet-master/fechar', 3, { contracts: ids })).status, 200);
  assert.equal((await call('POST', '/api/fleet-master/calcular', 3, { contracts: ids })).data.code, 'FECHADO');
  r = await call('POST', '/api/fleet-master/faturar', 3, { contracts: ids, issue_date: EMISSAO1 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.drafts.length, 1, 'um rascunho por master (fatura por veículo desligada)');
  const d = r.data.drafts[0];
  assert.equal(d.status, 'rascunho');
  assert.equal(d.total_cents, 380000 + 305000);
  assert.equal(db.prepare('SELECT COUNT(*) FROM invoices WHERE company_id = 1').pluck().get(), 0, 'nada emitido antes da aprovação');
  assert.equal((await call('POST', `/api/fleet-master/faturas/${d.id}/aprovar`, 3)).status, 403);
  assert.equal((await call('POST', `/api/fleet-master/faturas/${d.id}/aprovar`, 8)).status, 403, 'fatura exige também faturamento.emitir');
  assert.equal(db.prepare('SELECT status FROM fm_billings WHERE id = ?').pluck().get(d.id), 'rascunho', 'tudo desfeito');
  r = await call('POST', `/api/fleet-master/faturas/${d.id}/aprovar`, 4);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.status, 'emitida');
  const inv = db.prepare('SELECT * FROM invoices WHERE id = ?').get(r.data.invoice_id);
  assert.equal(inv.total_cents, 685000);
  assert.equal(inv.customer_doc, CNPJ_CLI);
  assert.equal(inv.due_date, EMISSAO1, 'sem dia fixo/nº de dias: vence na emissão (segunda-feira)');
  const cs = db.prepare('SELECT * FROM fm_contracts WHERE master_id = ? ORDER BY seq').all(st.master);
  assert.deepEqual(cs.map((c) => c.status), ['faturado', 'faturado', 'aberto', 'aberto']);
  const c3 = cs.find((c) => c.renewed_from_id === st.c1);
  assert.equal(c3.start_at, '2026-07-01T10:00'); assert.equal(c3.end_at, '2026-08-01T10:00');
  assert.equal(c3.start_km, 11500, 'km de partida do novo ciclo = km final do anterior');
  st.c3 = c3.id; st.c4 = cs.find((c) => c.renewed_from_id === st.c2).id;
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'fleet.rascunho_aprovado'").get());
});

test('167: fatura antecipada (contratinho segue aberto) é abatida no cálculo do ciclo', async () => {
  let r = await call('POST', '/api/fleet-master/faturar-antecipado', 3, { contracts: [st.c3], issue_date: EMISSAO1 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const d = r.data.drafts[0];
  assert.equal(d.kind, 'antecipada'); assert.equal(d.total_cents, 300000);
  r = await call('POST', `/api/fleet-master/faturas/${d.id}/aprovar`, 4);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const c3 = (await call('GET', `/api/fleet-master/contratos/${st.c3}`, 2)).data;
  assert.equal(c3.status, 'aberto'); assert.equal(c3.advance_cents, 300000); assert.equal(c3.billing_id, null);
  r = await call('POST', '/api/fleet-master/calcular', 3, { contracts: [st.c3], km: { [st.c3]: 12000 } });
  const t = r.data.calculated[0];
  assert.ok(t.lines.some((l) => l.kind === 'adiantamento' && l.cents === -300000));
  assert.ok(t.lines.some((l) => /parcela 2 de 2/.test(l.description)));
  assert.equal(t.total_cents, 5000, 'sobra só o serviço (km dentro da franquia)');
});

test('167: encerrar — simular, pró-rata da devolução antecipada, avaria + repasse + taxa administrativa; reabrir só com fleet.encerrar', async () => {
  const body = { returned_at: '2026-07-16T10:00', return_km: 5000, reason: 'Fim do projeto', damages: [{ description: 'Para-choque', cents: 100000 }], adds: [{ description: 'Multa de trânsito', cents: 20000 }] };
  assert.equal((await call('POST', `/api/fleet-master/contratos/${st.c4}/encerrar`, 2, body)).status, 403);
  assert.equal((await call('POST', `/api/fleet-master/contratos/${st.c4}/encerrar/simular`, 4, { ...body, reason: '' })).data.code, 'MOTIVO');
  let sim = await call('POST', `/api/fleet-master/contratos/${st.c4}/encerrar/simular`, 4, body);
  assert.equal(sim.status, 200, JSON.stringify(sim.data));
  assert.equal(sim.data.period.rule, 'pro_rata_devolucao');
  assert.equal(sim.data.total_cents, 150000 + 5000 + 100000 + 20000 + 24000, 'padrão 20% sobre avaria + multa (R$ 1.200)');
  assert.ok(sim.data.lines.some((l) => /Taxa administrativa 20,00%.*padrão da empresa/.test(l.description)));
  assert.equal((await call('PUT', `/api/fleet-master/masters/${st.master}`, 2, { damage_fee_kind: 'pct', damage_fee_value: 1000 })).status, 200, 'editável por cliente');
  sim = await call('POST', `/api/fleet-master/contratos/${st.c4}/encerrar/simular`, 4, body);
  assert.equal(sim.data.total_cents, 150000 + 5000 + 100000 + 20000 + 12000);
  const desc = await call('POST', `/api/fleet-master/contratos/${st.c4}/encerrar`, 4, { ...body, discounts: [{ description: 'Cortesia', cents: 100000 }] });
  assert.equal(desc.status, 200, 'quem tem fleet.aprovar é a alçada superior');
  assert.equal((await call('POST', `/api/fleet-master/contratos/${st.c4}/reabrir`, 4)).status, 200);
  assert.equal(db.prepare('SELECT status FROM fm_contracts WHERE id = ?').pluck().get(st.c4), 'aberto');
  const r = await call('POST', `/api/fleet-master/contratos/${st.c4}/encerrar`, 4, body);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.status, 'fechado');
  assert.equal(r.data.calc_total_cents, 287000);
  assert.ok(r.data.cycle_closed_at, 'encerrado já fica pronto para faturar');
  assert.equal((await call('POST', `/api/fleet-master/contratos/${st.c4}/reabrir`, 2)).status, 403);
  const enc = await call('POST', `/api/fleet-master/masters/${st.master}/situacao`, 4, { status: 'encerrado' });
  assert.equal(enc.status, 409); assert.equal(enc.data.code, 'PENDENCIAS');
});

test('167: medição obrigatória — gerar, reprovar exige motivo, aprovar, PDF, enviar sem SMTP não registra', async () => {
  assert.equal((await call('PUT', `/api/fleet-master/masters/${st.master}`, 2, { gen_measurement: 1, invoice_type: 'nota_debito' })).status, 200);
  assert.equal((await call('POST', '/api/fleet-master/fechar', 3, { contracts: [st.c3] })).status, 200);
  assert.equal((await call('POST', '/api/fleet-master/faturar', 3, { contracts: [st.c3, st.c4] })).data.code, 'MEDICAO');
  let r = await call('POST', '/api/fleet-master/medicoes', 3, { contracts: [st.c3, st.c4] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const med = r.data;
  assert.equal(med.total_cents, 5000 + 287000);
  assert.equal((await call('POST', `/api/fleet-master/medicoes/${med.id}/decidir`, 3, { decision: 'aprovar' })).status, 403);
  assert.equal((await call('POST', `/api/fleet-master/medicoes/${med.id}/decidir`, 4, { decision: 'reprovar' })).data.code, 'MOTIVO');
  assert.equal((await call('POST', `/api/fleet-master/medicoes/${med.id}/enviar`, 3, { to: 'x@example.com' })).data.code, 'SITUACAO');
  r = await call('POST', `/api/fleet-master/medicoes/${med.id}/decidir`, 4, { decision: 'aprovar' });
  assert.equal(r.data.status, 'aprovada');
  const pdf = await call('GET', `/api/fleet-master/medicoes/${med.id}/pdf`, 2);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.data.subarray(0, 4).toString(), '%PDF');
  const env = await call('POST', `/api/fleet-master/medicoes/${med.id}/enviar`, 3, { to: 'cliente@example.com' });
  assert.equal(env.status, 409); assert.equal(env.data.code, 'SMTP');
  assert.equal(db.prepare('SELECT sent_at FROM fm_measurements WHERE id = ?').pluck().get(med.id), null);
  const fake = { calls: [], mailConfigured: () => true, sendMail: async (m) => { fake.calls.push(m); } };
  const ok = await S.sendMeasurement(1, actor(3), med.id, { to: 'cliente@example.com' }, { mailer: fake });
  assert.ok(ok.sent_at); assert.equal(fake.calls[0].attachments[0].contentType, 'application/pdf');
});

test('167: nota de débito — numeração própria, lançamento no Financeiro, documento com marca; renovação e pós-devolução separados', async () => {
  const r = await call('POST', '/api/fleet-master/faturar', 3, { contracts: [st.c3, st.c4], issue_date: EMISSAO2 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.drafts.length, 2);
  for (const d of r.data.drafts) {
    assert.equal(d.doc_type, 'nota_debito');
    const a = await call('POST', `/api/fleet-master/faturas/${d.id}/aprovar`, 4);
    assert.equal(a.status, 200, JSON.stringify(a.data));
  }
  const docs = db.prepare("SELECT * FROM fm_billings WHERE master_id = ? AND doc_type = 'nota_debito' ORDER BY id").all(st.master);
  assert.deepEqual(docs.map((x) => x.doc_number), [1, 2]);
  const fin = db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(docs[1].fin_entry_id);
  assert.equal(fin.amount_cents, 287000);
  const page = await call('GET', `/api/fleet-master/faturas/${docs[1].id}/documento`, 2);
  assert.equal(page.status, 200);
  assert.match(page.data, /Nota de débito nº 2/);
  assert.match(page.data, /sal-marca/, 'marca SAL no documento da empresa 1');
  assert.match(page.data, /data-imprimir/);
  const cs = db.prepare('SELECT seq, status FROM fm_contracts WHERE master_id = ? ORDER BY seq').all(st.master);
  assert.equal(cs.find((c) => c.seq === 4).status, 'faturado', 'encerrado faturado não renova');
  assert.equal(cs.filter((c) => c.status === 'aberto').length, 1, 'só o ciclo renovado do carro 1 continua aberto');
});

test('167: inadimplente fica bloqueado para novo contrato e novo ciclo; só o administrador desbloqueia (motivo, auditado)', async () => {
  const m = await call('POST', '/api/fleet-master/masters', 2, { entity_id: entity, customer_name: 'Devedor 167', customer_doc: CPF, unit_id: unitA });
  const mid = m.data.id;
  let r = await call('POST', `/api/fleet-master/filhos/itens/${mid}`, 2, { model_name: 'Mobi', qty: 1, period_cents: 100000, pickup_location: 'Matriz' });
  r = await call('POST', `/api/fleet-master/filhos/veiculos/${r.data.itens[0].id}`, 2, { plate: 'MNO2P34' });
  const vid = r.data.itens[0].vehicles[0].id;
  const t = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO fin_entries (company_id, audience, doc, name, description, amount_cents, due_date, status, created_at, updated_at) VALUES (1, 'cliente', ?, 'Devedor 167', 'Locação atrasada', 50000, '2026-01-10', 'aberto', ?, ?)").run(CPF, t, t);
  const det = (await call('GET', `/api/fleet-master/masters/${mid}`, 2)).data;
  assert.equal(det.bloqueio.blocked, true); assert.equal(det.bloqueio.overdue_cents, 50000);
  r = await call('POST', `/api/fleet-master/masters/${mid}/gerar-contratos`, 2, { start_at: '2026-06-01T10:00', vehicles: [vid] });
  assert.equal(r.status, 409); assert.equal(r.data.code, 'CLIENTE_BLOQUEADO');
  assert.equal((await call('POST', '/api/fleet-master/desbloqueios', 4, { doc: CPF, reason: 'Acordo de pagamento' })).status, 403, 'só administrador');
  assert.equal((await call('POST', '/api/fleet-master/desbloqueios', 1, { doc: CPF, reason: 'x' })).data.code, 'MOTIVO');
  const un = await call('POST', '/api/fleet-master/desbloqueios', 1, { doc: CPF, reason: 'Acordo de pagamento assinado' });
  assert.equal(un.status, 200, JSON.stringify(un.data)); assert.equal(un.data.blocked, false);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'fleet.cliente_desbloqueado'").get());
  r = await call('POST', `/api/fleet-master/masters/${mid}/gerar-contratos`, 2, { start_at: '2026-06-01T10:00', vehicles: [vid] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const cid = r.data.created[0];
  assert.equal((await call('POST', `/api/fleet-master/desbloqueios/${un.data.id}/encerrar`, 1, {})).data.blocked, true);
  await call('POST', '/api/fleet-master/calcular', 3, { contracts: [cid] });
  await call('POST', '/api/fleet-master/fechar', 3, { contracts: [cid] });
  const d = (await call('POST', '/api/fleet-master/faturar', 3, { contracts: [cid], issue_date: EMISSAO3 })).data.drafts[0];
  assert.equal((await call('POST', `/api/fleet-master/faturas/${d.id}/aprovar`, 4)).status, 200);
  const c = db.prepare('SELECT * FROM fm_contracts WHERE id = ?').get(cid);
  assert.equal(c.status, 'faturado'); assert.equal(c.renewed_to_id, null);
  assert.match(c.no_renew_reason, /inadimplente/);
  assert.equal((await call('POST', `/api/fleet-master/contratos/${cid}/renovar`, 2)).data.code, 'CLIENTE_BLOQUEADO');
  db.prepare("UPDATE fin_entries SET status = 'pago' WHERE doc = ? AND due_date = '2026-01-10'").run(CPF);
  r = await call('POST', `/api/fleet-master/contratos/${cid}/renovar`, 2);
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.status, 'aberto');
});

test('167: isolamento entre empresas (404) e escopo de unidade do funcionário restrito', async () => {
  assert.equal((await call('GET', `/api/fleet-master/masters/${st.master}`, 5)).status, 404);
  assert.deepEqual((await call('GET', '/api/fleet-master/masters', 5)).data.list, []);
  assert.equal((await call('GET', `/api/fleet-master/contratos/${st.c1}`, 5)).status, 404);
  assert.equal((await call('POST', '/api/fleet-master/calcular', 5, { contracts: [st.c3] })).status, 404);
  assert.equal((await call('GET', '/api/fleet-master/faturas/1', 5)).status, 404);
  const list6 = (await call('GET', '/api/fleet-master/masters', 6)).data.list.map((m) => m.id);
  assert.ok(list6.includes(st.master)); assert.ok(!list6.includes(st.masterB));
  assert.equal((await call('GET', `/api/fleet-master/masters/${st.masterB}`, 6)).status, 404);
  assert.equal((await call('POST', '/api/fleet-master/masters', 6, { entity_id: entity, customer_name: 'Fora', customer_doc: CPF, unit_id: unitB })).status, 403);
});

test('167: tarifas CaaS — criar, item preenchido pela tarifa, exportar e importar planilha', async () => {
  let r = await call('POST', '/api/fleet-master/tarifas', 2, { model_name: 'Onix', term_months: 24, description: 'Onix 24m', period_description: 'Mensal', caas_description: 'Assinatura Onix 24 meses', period_cents: 199000, franchise_km: 1500, km_cents: 90 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const tar = r.data;
  assert.equal((await call('POST', '/api/fleet-master/tarifas', 3, { model_name: 'X', term_months: 12 })).status, 403);
  const caas = await call('POST', '/api/fleet-master/masters', 2, { entity_id: entity, kind: 'caas', customer_name: 'Assinante 167', customer_doc: CPF, unit_id: unitA });
  r = await call('POST', `/api/fleet-master/filhos/itens/${caas.data.id}`, 2, { tariff_id: tar.id, qty: 1, pickup_location: 'Loja', model_name: '' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.itens[0].period_cents, 199000); assert.equal(r.data.itens[0].franchise_km, 1500); assert.equal(r.data.itens[0].model_name, 'Onix');
  const csv = await call('GET', '/api/fleet-master/tarifas.csv', 2);
  assert.equal(csv.status, 200);
  assert.match(csv.data, /Onix 24m/);
  assert.deepEqual(S.importTariffsCsv(1, actor(2), csv.data.replace('199000', '209000')), { created: 0, updated: 1 });
  assert.equal(db.prepare('SELECT period_cents FROM fm_tariffs WHERE id = ?').pluck().get(tar.id), 209000);
  assert.throws(() => S.importTariffsCsv(1, actor(2), 'a;b\n1;2'), /Cabeçalho/);
  assert.equal((await call('DELETE', `/api/fleet-master/tarifas/${tar.id}`, 2)).status, 200);
  assert.ok(db.prepare('SELECT deleted_at FROM fm_tariffs WHERE id = ?').pluck().get(tar.id), 'exclusão lógica');
  assert.deepEqual((await call('GET', '/api/fleet-master/tarifas', 5)).data.list, [], 'outra empresa não vê');
});

test('167: substituição de veículo, cancelamento com motivo, impressão, exportação e liquidação com opção de compra', async () => {
  const open = db.prepare("SELECT id FROM fm_contracts WHERE master_id = ? AND status = 'aberto'").pluck().get(st.master);
  assert.equal((await call('POST', `/api/fleet-master/contratos/${open}/substituir`, 2, { plate: 'JKL1M23', reason: 'x' })).data.code, 'MOTIVO');
  let r = await call('POST', `/api/fleet-master/contratos/${open}/substituir`, 2, { plate: 'JKL1M23', reason: 'Carro em manutenção', at: '2026-08-05T09:00', old_km: 12500, new_km: 30000 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.plate, 'JKL1M23');
  assert.equal(r.data.substitutions.length, 1);
  assert.equal(r.data.start_km, 30000 - (12500 - 12000), 'km rodado no carro antigo é preservado');
  assert.equal(db.prepare('SELECT returned_at FROM fleet_uses WHERE vehicle_id = ? ORDER BY id DESC').pluck().get(vehicle1), '2026-08-05', 'carro antigo devolvido na Frota');
  assert.equal((await call('POST', `/api/fleet-master/contratos/${open}/cancelar`, 2, { reason: 'Desistência do cliente' })).status, 403);
  r = await call('POST', `/api/fleet-master/contratos/${open}/cancelar`, 4, { reason: 'Desistência do cliente' });
  assert.equal(r.data.status, 'cancelado');
  const pm = await call('GET', `/api/fleet-master/masters/${st.master}/imprimir`, 2);
  assert.equal(pm.status, 200); assert.match(pm.data, /Contrato master nº 5000/); assert.match(pm.data, /data-imprimir/); assert.ok(!/<script>/.test(pm.data));
  assert.match((await call('GET', `/api/fleet-master/contratos/${st.c1}/imprimir`, 2)).data, /Resumo da locação/);
  assert.match((await call('GET', '/api/fleet-master/contratos.csv', 2)).data, /Nº contrato master;Nº contrato/);
  r = await call('POST', `/api/fleet-master/masters/${st.master}/situacao`, 4, { status: 'liquidado_com_compra', purchase_option_cents: 2500000, note: 'Cliente comprou a frota' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.purchase_option_cents, 2500000);
  assert.equal((await call('PUT', `/api/fleet-master/masters/${st.master}`, 2, { notes: 'x' })).status, 409, 'finalizado não se altera');
  assert.equal((await call('DELETE', `/api/fleet-master/masters/${st.master}`, 2)).status, 409);
});
