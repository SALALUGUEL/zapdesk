// Frente 175 (P-174a) — fatura emitida pelo Contrato Master (aprovada no master ou enviada ao Faturamento pela 171)
// substituída no 🧾 Faturamento: a nova herda o vínculo (rascunho/ciclo, contratinhos, medição), o histórico guarda a
// original como substituída (nada apagado), auditoria e histórico do master; substituição em cadeia; o Lion e quem não
// tem faturamento.substituir não substituem (o vínculo fica intacto); isolamento entre empresas. Dados FICTÍCIOS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-175f-'));
delete process.env.SMTP_HOST; delete process.env.SMTP_URL;

let db, FC, S, F, L, f, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const subst = U(2, 'agent', 1, '["faturamento.ver","faturamento.emitir","faturamento.substituir","financeiro.ver"]');
const emissor = U(3, 'agent', 1, '["faturamento.ver","faturamento.emitir"]');
const outra = U(5, 'admin', 2);
const lion = { type: 'lion' };
const CNPJ_SAL = '11222333000181';
const CNPJ_CLI = '11444777000161';
const segunda = (diasMin) => { const d = new Date(Date.now() + diasMin * 86400000); while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
let entity;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  FC = await import('../src/faturamento-completo.js');
  S = await import('../src/fleet-master/store.js');
  F = await import('../src/faturamento-174.js');
  L = await import('../src/fleet-master/substituicao-175.js');
  f = await import('../src/frota/store.js');
  await S.loadFrota();
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [admin, subst, emissor, outra]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `u175f${a.user.id}`, a.user.role, a.user.company_id);
    db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(a.user.permissions, a.user.id);
  }
  const t = Math.floor(Date.now() / 1000);
  db.prepare('UPDATE legal_entities SET is_default = 0 WHERE company_id = 1').run();
  entity = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'SAL Ficticia Ltda', 'SAL', ?, 1, 1, ?, ?)").run(CNPJ_SAL, t, t).lastInsertRowid);
  const express = (await import('express')).default;
  const { fleetMasterRouter } = await import('../src/fleet-master/routes.js');
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: subst.user, 3: emissor.user, 5: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/faturamento', F.faturamento174Router({ auth }));
  app.use('/api/fleet-master', fleetMasterRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });

/** Master fictício com um carro, um ciclo calculado e fechado e o rascunho de fatura. */
function masterComRascunho(number, plate, { medicao = false } = {}) {
  f.createVehicle(1, admin, { plate, brand: 'Fiat', model: 'Strada', km: 5000 });
  const m = S.createMaster(1, admin, { number, entity_id: entity, kind: 'fleet', customer_name: 'Empresa Cliente Ficticia', customer_doc: CNPJ_CLI, renewal_type: 'mes_cheio', ...(medicao ? { gen_measurement: 1 } : {}) });
  S.addChild(1, admin, 'itens', m.id, { model_name: 'Fiat Strada', qty: 1, period_cents: 300000, km_cents: 0, franchise_km: 0, pickup_location: 'Matriz' });
  const item = S.masterDetail(1, admin, m.id).itens[0];
  S.addChild(1, admin, 'veiculos', item.id, { plate });
  const veh = S.masterDetail(1, admin, m.id).itens[0].vehicles.map((x) => x.id);
  const c1 = S.generateContracts(1, admin, m.id, { start_at: '2026-06-01T10:00', vehicles: veh }).created[0];
  S.calculate(1, admin, { contracts: [c1] });
  S.closeCycle(1, admin, { contracts: [c1] });
  if (medicao) {
    const me = S.generateMeasurement(1, admin, { contracts: [c1] });
    S.decideMeasurement(1, admin, me.id, { decision: 'aprovar', note: 'aprovada pelo cliente (teste)' });
  }
  const dr = S.createDrafts(1, admin, { contracts: [c1], issue_date: segunda(20) }).drafts[0];
  return { m, c1, dr };
}

test('master aprovado direto: substituir a fatura no Faturamento passa o vínculo para a nova (nada apagado, auditoria, histórico do master)', async () => {
  const { m, c1, dr } = masterComRascunho(9751, 'FMA1A75');
  await S.approveDraft(1, admin, dr.id);
  const orig = db.prepare('SELECT invoice_id FROM fm_billings WHERE id = ?').pluck().get(dr.id);
  assert.ok(orig, 'fatura emitida pelo master');
  const nextCycle = db.prepare('SELECT COUNT(*) FROM fm_contracts WHERE master_id = ?').pluck().get(m.id);

  const r = F.replaceInvoice(1, subst, orig, { motivo: 'Vencimento combinado errado', due_date: '2099-03-10' });
  assert.equal(r.original.status, 'cancelada');
  const x = db.prepare('SELECT * FROM fm_billings WHERE id = ?').get(dr.id);
  assert.equal(x.invoice_id, r.nova.id, 'o rascunho do master aponta para a fatura vigente');
  assert.equal(x.status, 'emitida');
  assert.equal(db.prepare('SELECT status FROM fm_contracts WHERE id = ?').pluck().get(c1), 'faturado', 'contratinho continua faturado');
  assert.equal(db.prepare('SELECT COUNT(*) FROM fm_contracts WHERE master_id = ?').pluck().get(m.id), nextCycle, 'o ciclo não é renovado de novo');
  assert.equal(db.prepare('SELECT billing_id FROM fm_billing_contracts WHERE contract_id = ?').pluck().get(c1), dr.id, 'contratinho segue no mesmo rascunho');
  // histórico preservado
  const links = db.prepare('SELECT * FROM fm_billing_invoices WHERE billing_id = ? ORDER BY id').all(dr.id);
  assert.deepEqual(links.map((l) => [l.invoice_id, l.status]), [[orig, 'substituida'], [r.nova.id, 'vigente']]);
  assert.equal(links[0].replaced_by_invoice_id, r.nova.id);
  assert.equal(links[1].replaces_invoice_id, orig);
  assert.equal(links[1].reason, 'Vencimento combinado errado');
  assert.equal(db.prepare('SELECT status FROM invoices WHERE id = ?').pluck().get(orig), 'cancelada', 'a original continua existindo (cancelada)');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'fleet.fatura_substituida' AND entity_id = ?").get(String(dr.id)));
  assert.ok(db.prepare("SELECT 1 FROM fm_history WHERE master_id = ? AND action = 'fatura_substituida'").get(m.id));
  // o master mostra a vigente e a substituída
  const md = S.masterDetail(1, admin, m.id).billings.find((b) => b.id === dr.id);
  assert.equal(md.fatura_vigente.id, r.nova.id);
  assert.equal(md.faturas_substituidas.length, 1);
  assert.equal(md.faturas_substituidas[0].invoice_id, orig);
  assert.equal(md.faturas_substituidas[0].replaced_by_number, r.nova.number);
  assert.equal(md.faturas_substituidas[0].reason, 'Vencimento combinado errado');
  const bd = S.billingDetail(1, admin, dr.id);
  assert.equal(bd.fatura_vigente.id, r.nova.id);
  // do lado do Faturamento: as duas faturas apontam para o mesmo master; só a nova é a vigente
  const vNova = await (await call(2, `/fleet-master/fatura-faturamento/${r.nova.id}/vinculo`)).json();
  assert.equal(vNova.vinculada, true); assert.equal(vNova.vigente, true); assert.equal(vNova.master.number, 9751);
  assert.equal(vNova.contracts[0].id, c1);
  const vOrig = await (await call(2, `/fleet-master/fatura-faturamento/${orig}/vinculo`)).json();
  assert.equal(vOrig.vinculada, true); assert.equal(vOrig.vigente, false); assert.equal(vOrig.vigente_invoice_id, r.nova.id);
  assert.equal(vOrig.faturas.length, 2);
  // outra empresa não vê
  assert.equal((await call(5, `/fleet-master/fatura-faturamento/${r.nova.id}/vinculo`)).status, 404);
});

test('master enviado ao Faturamento (171) com medição: substituir em cadeia mantém o vínculo, a medição e o histórico', () => {
  const { m, c1, dr } = masterComRascunho(9752, 'FMB2B75', { medicao: true });
  const sent = S.sendToBilling168(1, admin, dr.id);
  const inv1 = FC.emitDraft(1, admin, sent.draft168.id);
  assert.equal(db.prepare('SELECT invoice_id FROM fm_billings WHERE id = ?').pluck().get(dr.id), inv1.id);
  const r1 = F.replaceInvoice(1, subst, inv1.id, { motivo: 'Observação errada na fatura', notes: 'Nova observação' });
  assert.equal(db.prepare('SELECT invoice_id FROM fm_billings WHERE id = ?').pluck().get(dr.id), r1.nova.id);
  assert.equal(db.prepare("SELECT status FROM fm_billings WHERE id = ?").pluck().get(dr.id), 'emitida', 'o gancho de emissão da 171 não refaz o ciclo');
  const r2 = F.replaceInvoice(1, subst, r1.nova.id, { motivo: 'Segunda correção do vencimento', due_date: '2099-04-10' });
  const x = db.prepare('SELECT * FROM fm_billings WHERE id = ?').get(dr.id);
  assert.equal(x.invoice_id, r2.nova.id, 'segue a cadeia até a vigente');
  const links = db.prepare('SELECT invoice_id, status FROM fm_billing_invoices WHERE billing_id = ? ORDER BY id').all(dr.id);
  assert.deepEqual(links, [{ invoice_id: inv1.id, status: 'substituida' }, { invoice_id: r1.nova.id, status: 'substituida' }, { invoice_id: r2.nova.id, status: 'vigente' }]);
  const v = L.masterLinkOfInvoice(1, subst, r2.nova.id);
  assert.equal(v.master.id, m.id);
  assert.equal(v.measurements.length, 1, 'a medição aprovada dos contratinhos continua ligada');
  assert.equal(v.measurements[0].status, 'aprovada');
  assert.equal(v.contracts[0].id, c1);
  assert.equal(S.masterDetail(1, admin, m.id).billings.find((b) => b.id === dr.id).faturas_substituidas.length, 2);
});

test('só PESSOA com faturamento.substituir: o Lion e quem só emite não substituem, e o vínculo do master fica intacto', async () => {
  const { dr } = masterComRascunho(9753, 'FMC3C75');
  await S.approveDraft(1, admin, dr.id);
  const orig = db.prepare('SELECT invoice_id FROM fm_billings WHERE id = ?').pluck().get(dr.id);
  assert.throws(() => F.replaceInvoice(1, lion, orig, { motivo: 'Lion tentando substituir' }), (e) => e.status === 403);
  assert.throws(() => L.inheritMasterLink(1, lion, { original: { id: orig, number: 1 }, nova: { id: 999999, number: 2 }, reason: 'x' }), (e) => e.status === 403);
  assert.equal((await call(3, `/faturamento/faturas/${orig}/substituir`, { method: 'POST', body: JSON.stringify({ motivo: 'sem permissão de substituir' }) })).status, 403);
  assert.equal((await call(5, `/faturamento/faturas/${orig}/substituir`, { method: 'POST', body: JSON.stringify({ motivo: 'outra empresa tentando' }) })).status, 404);
  assert.equal(db.prepare('SELECT invoice_id FROM fm_billings WHERE id = ?').pluck().get(dr.id), orig);
  assert.equal(db.prepare("SELECT status FROM invoices WHERE id = ?").pluck().get(orig), 'emitida');
  assert.equal(db.prepare("SELECT COUNT(*) FROM fm_billing_invoices WHERE billing_id = ? AND status = 'substituida'").pluck().get(dr.id), 0);
  // pela API, a pessoa com a permissão substitui e o master acompanha
  const res = await call(2, `/faturamento/faturas/${orig}/substituir`, { method: 'POST', body: JSON.stringify({ motivo: 'Correção pedida pelo cliente' }) });
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(db.prepare('SELECT invoice_id FROM fm_billings WHERE id = ?').pluck().get(dr.id), out.nova.id);
});

test('fatura avulsa (sem master) substitui como antes e não cria vínculo', async () => {
  const fat = await import('../src/faturamento.js');
  const x = fat.issueInvoice(1, admin, { customer_doc: '52998224725', customer_name: 'Cliente Avulso', due_date: '2099-01-10', items: [{ description: 'Diárias', qty: 1, unit: '100,00' }] });
  const r = F.replaceInvoice(1, subst, x.id, { motivo: 'Teste sem master' });
  assert.equal(r.nova.status, 'emitida');
  assert.equal(db.prepare('SELECT COUNT(*) FROM fm_billing_invoices WHERE invoice_id IN (?, ?)').pluck().get(x.id, r.nova.id), 0);
  assert.deepEqual(L.masterLinkOfInvoice(1, subst, r.nova.id), { vinculada: false });
});

test('migração 175_a: substituição feita ANTES desta frente tem o vínculo do master corrigido (cadeia), sem apagar nada', async () => {
  const { m, dr } = masterComRascunho(9754, 'FMD4D75');
  await S.approveDraft(1, admin, dr.id);
  const orig = db.prepare('SELECT invoice_id FROM fm_billings WHERE id = ?').pluck().get(dr.id);
  // simula o estado antigo: substituição sem o gancho (o rascunho do master ficou na original cancelada)
  const hooks = F.invoiceReplaceHooks.splice(0);
  let r;
  try { r = F.replaceInvoice(1, subst, orig, { motivo: 'Substituição antiga sem gancho' }); } finally { F.invoiceReplaceHooks.push(...hooks); }
  db.prepare('DELETE FROM fm_billing_invoices WHERE billing_id = ?').run(dr.id); // (só no teste: estado de antes da 175)
  assert.equal(db.prepare('SELECT invoice_id FROM fm_billings WHERE id = ?').pluck().get(dr.id), orig, 'estado antigo: aponta para a cancelada');
  const { runMigrations } = await import('../src/core/migrate.js');
  db.prepare("DELETE FROM schema_migrations WHERE id = '175_a_fleet_fatura_substituida'").run();
  runMigrations();
  assert.equal(db.prepare('SELECT invoice_id FROM fm_billings WHERE id = ?').pluck().get(dr.id), r.nova.id);
  assert.deepEqual(db.prepare('SELECT invoice_id, status FROM fm_billing_invoices WHERE billing_id = ? ORDER BY id').all(dr.id), [{ invoice_id: orig, status: 'substituida' }, { invoice_id: r.nova.id, status: 'vigente' }]);
  assert.ok(db.prepare("SELECT 1 FROM fm_history WHERE master_id = ? AND action = 'fatura_substituida' AND detail LIKE '%migração 175%'").get(m.id));
});
