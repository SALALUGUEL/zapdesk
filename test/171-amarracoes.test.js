// Frente 171 — amarrações entre as frentes 167–170: um conceito só de inadimplente (tolerância única, configurável),
// desconto acima da base pelas alçadas (tipo comum "desconto_comercial"), status patrimonial do carro
// (à venda / roubado / perda total) disparado pela desmobilização/sinistro, OS reembolsável da 170 no "a faturar" do
// Faturamento (168) e rascunho do Fleet master enviado ao Faturamento (createDraft da 168) — emitir lá fecha o ciclo
// do master, descartar devolve. Dados FICTÍCIOS. Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-171-amarra-'));
delete process.env.SMTP_HOST; delete process.env.SMTP_URL;

let db, I, D, FC, S, PL, alc, f, pes;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const vendedor = U(2, 'agent', 1, '["fleet.ver","fleet.editar","precos.acordos"]');
const gestor = U(3, 'agent', 1, '["fleet.ver","fleet.aprovar","alcadas.aprovar"]');
const lion = { type: 'lion' };
const CNPJ_SAL = '11222333000181';
const CNPJ_CLI = '11444777000161';
const CPF_DEV = '52998224725';
const segunda = (diasMin) => { const d = new Date(Date.now() + diasMin * 86400000); while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
const isoDias = (n) => new Date(Date.now() - 4 * 3600 * 1000 + n * 86400000).toISOString().slice(0, 10);
let entity;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  I = await import('../src/core/inadimplencia.js');
  D = await import('../src/desconto-alcada.js');
  FC = await import('../src/faturamento-completo.js');
  S = await import('../src/fleet-master/store.js');
  PL = await import('../src/frota/situacao-patrimonial.js');
  alc = await import('../src/alcadas.js');
  f = await import('../src/frota/store.js');
  pes = await import('../src/crm/pessoas-locavia.js');
  await S.loadFrota();
  for (const a of [admin, vendedor, gestor]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `u171a${a.user.id}`, a.user.role, a.user.company_id);
    db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(a.user.permissions, a.user.id);
  }
  const t = Math.floor(Date.now() / 1000);
  db.prepare('UPDATE legal_entities SET is_default = 0 WHERE company_id = 1').run();
  entity = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'SAL Ficticia Ltda', 'SAL', ?, 1, 1, ?, ?)").run(CNPJ_SAL, t, t).lastInsertRowid);
});

test('171: tolerância de inadimplência é uma só (padrão 3 dias), configurável no Faturamento ou no CRM', () => {
  assert.equal(I.toleranciaDias(1), 3);
  assert.equal(FC.companyParams(1).delinquency_days, 3);
  assert.equal(pes.blockConfig(1).debito_dias, 3);
  FC.saveCompanyParams(1, admin, { delinquency_days: 5 });
  assert.equal(I.toleranciaDias(1), 5);
  assert.equal(pes.blockConfig(1).debito_dias, 5, 'o CRM lê o mesmo número');
  pes.setBlockConfig(1, admin, { debito_dias: 3 });
  assert.equal(FC.companyParams(1).delinquency_days, 3, 'e grava no mesmo lugar');
  assert.throws(() => I.setToleranciaDias(1, 400));
});

test('171: inadimplente igual no Faturamento (168), no Fleet master (167) e pelo CRM (169); desbloqueio só do administrador vale nos dois', () => {
  const t = Math.floor(Date.now() / 1000);
  const ins = (doc, due, cents) => db.prepare("INSERT INTO fin_entries (company_id, audience, doc, name, description, amount_cents, due_date, status, created_at, updated_at) VALUES (1, 'cliente', ?, 'Cliente Ficticio', 'teste', ?, ?, 'aberto', ?, ?)").run(doc, cents, due, t, t);
  ins(CPF_DEV, isoDias(-2), 10000); // dentro da tolerância de 3 dias
  assert.equal(FC.customerBlock(1, CPF_DEV).blocked, false);
  assert.equal(S.blockStatus(1, CPF_DEV).blocked, false);
  ins(CPF_DEV, isoDias(-10), 25000);
  assert.equal(FC.customerBlock(1, CPF_DEV).blocked, true);
  assert.equal(S.blockStatus(1, CPF_DEV).blocked, true, 'o Fleet master usa o mesmo conceito');
  assert.throws(() => FC.assertCustomerCanRent(1, CPF_DEV), { code: 'CLIENTE_INADIMPLENTE' });
  // CRM: cliente "em débito" sem título vencido também bloqueia (modo bloqueio, decidido pelo dono)
  db.prepare("INSERT INTO customers (company_id, name, doc, type, situation, created_at, updated_at) VALUES (1, 'Empresa Cliente Ficticia', ?, 'pj', 'em_debito', ?, ?)").run(CNPJ_CLI, t, t);
  const s = I.situacaoInadimplencia(1, CNPJ_CLI);
  assert.equal(s.blocked, true); assert.ok(s.motivos_ativos.includes('crm_em_debito'));
  assert.equal(S.blockStatus(1, CNPJ_CLI).blocked, true);
  assert.throws(() => FC.releaseCustomer(1, vendedor, { doc: CNPJ_CLI, reason: 'cliente prometeu pagar amanhã' }), /administrador/);
  FC.releaseCustomer(1, admin, { doc: CNPJ_CLI, reason: 'acordo fechado com a diretoria' });
  assert.equal(FC.customerBlock(1, CNPJ_CLI).blocked, false);
  assert.equal(S.blockStatus(1, CNPJ_CLI).blocked, false, 'desbloqueio do Faturamento vale no Fleet');
  db.prepare("UPDATE customers SET situation = 'aprovado' WHERE doc = ?").run(CNPJ_CLI);
});

test('171: desconto acima da base (10%) pede a alçada — tipo comum "desconto_comercial" nas alçadas', () => {
  assert.ok(alc.TIPOS[D.DESCONTO_TIPO], 'tipo registrado nas alçadas');
  assert.equal(D.baseDescontoBp(1), 1000);
  const refuse = () => { throw Object.assign(new Error('recusado'), { code: 'RECUSADO', status: 403 }); };
  assert.equal(D.assertDesconto(1, vendedor, { pct: 10, origem: 'teste', onRefuse: refuse }).via, 'limite');
  assert.throws(() => D.assertDesconto(1, vendedor, { pct: 15, origem: 'teste', onRefuse: refuse }), { code: 'RECUSADO' });
  assert.equal(D.assertDesconto(1, vendedor, { pct: 15, origem: 'teste', onRefuse: refuse, superior: () => true }).via, 'superior');
  assert.equal(D.assertDesconto(1, admin, { pct: 30, origem: 'teste', onRefuse: refuse }).via, 'administrador');
  assert.throws(() => D.assertDesconto(1, lion, { pct: 1, origem: 'teste', onRefuse: refuse }), /Lion/);
  // com regra de alçada cadastrada, acima da base vai para aprovação (409) em vez de recusar
  const lvl = alc.createLevel(1, admin, { name: 'Gestor comercial', user_ids: [3] });
  alc.createRule(1, admin, { tipo: D.DESCONTO_TIPO, min: '0', level1_id: lvl.id });
  assert.throws(() => D.assertDesconto(1, vendedor, { pct: 15, valorCents: 5000, origem: 'teste', refId: 77, onRefuse: refuse }), { code: 'FORA_DA_ALCADA' }, 'quem não é do nível não concede');
  assert.equal(D.assertDesconto(1, gestor, { pct: 15, valorCents: 5000, origem: 'teste', refId: 77, onRefuse: refuse }).via, 'regra', 'quem é do nível aprova (registrado nas alçadas)');
  assert.ok(db.prepare("SELECT 1 FROM alc_decisions WHERE tipo = ? AND ref_id = 77 AND user_id = 3").get(D.DESCONTO_TIPO));
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'descontos.acima_alcada'").get());
  db.prepare("UPDATE alc_rules SET active = 0 WHERE tipo = ?").run(D.DESCONTO_TIPO);
});

test('171: desmobilização e sinistro marcam o carro "Perda total", "Roubado" ou "À venda" (e desfazem)', async () => {
  const dz = await import('../src/frota/desmobilizacao.js');
  const v = f.createVehicle(1, admin, { plate: 'PTL1A71', brand: 'Fiat', model: 'Mobi', km: 1000 }).id;
  assert.ok(f.STATUS.perda_total && f.STATUS.roubado && f.STATUS.a_venda);
  const d = dz.createDisposal(1, admin, { vehicle_id: v, reason: 'perda_total', motive: 'Laudo da seguradora ficticio' });
  assert.equal(db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').pluck().get(v), 'perda_total');
  dz.cancelDisposal(1, admin, d.id, { reason: 'laudo revisto pela seguradora' });
  assert.equal(db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').pluck().get(v), 'disponivel', 'cancelar volta ao status anterior');
  PL.marcarSituacao(1, v, 'roubado', { origem: 'teste', actor: admin });
  assert.equal(db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').pluck().get(v), 'roubado');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'frota.situacao_patrimonial'").get());
  PL.desfazerSituacao(1, v, 'roubado', { origem: 'teste', actor: admin });
  assert.equal(db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').pluck().get(v), 'disponivel');
  assert.equal(PL.situacaoDoMotivo('furto_roubo'), 'roubado');
});

test('171: OS da 170 liberada na própria OS, com item reembolsável, aparece no "a faturar" do Faturamento (168)', () => {
  const t = Math.floor(Date.now() / 1000);
  const v = db.prepare("SELECT id FROM fleet_vehicles WHERE plate = 'PTL1A71'").pluck().get();
  const os = Number(db.prepare("INSERT INTO fleet_work_orders (company_id, number, vehicle_id, plate, kind, status, problem, opened_date, total_cents, billing_released_at, created_by, created_at, updated_at) VALUES (1, 4242, ?, 'PTL1A71', 'corretiva', 'concluida', 'Para-choque', ?, 50000, ?, 1, ?, ?)").run(v, isoDias(-1), t, t, t).lastInsertRowid);
  db.prepare("INSERT INTO fleet_work_order_items (work_order_id, kind, description, qty_milli, unit_cents, total_cents, position, reimbursable, reimburse_cents, created_at) VALUES (?, 'peca', 'Para-choque ficticio', 1000, 50000, 50000, 1, 1, 45000, ?)").run(os, t);
  db.prepare("INSERT INTO fleet_work_order_items (work_order_id, kind, description, qty_milli, unit_cents, total_cents, position, reimbursable, created_at) VALUES (?, 'servico', 'Mão de obra interna', 1000, 10000, 10000, 2, 0, ?)").run(os, t);
  const list = FC.pendingToBill(1, admin, { origem: 'os' }).list;
  const row = list.find((x) => x.id === os);
  assert.ok(row, 'OS liberada pela 170 está no a faturar');
  assert.ok(row.total_cents >= 45000, 'usa o valor do reembolso informado na OS');
  assert.ok(row.bloqueios.some((b) => /cliente/.test(b)), 'sem contrato/cliente: pede o cliente antes de faturar');
});

test('171: rascunho do Fleet master vai ao Faturamento (createDraft 168); emitir lá fecha o ciclo e renova; descartar devolve', () => {
  const vid = f.createVehicle(1, admin, { plate: 'FLT1A71', brand: 'Fiat', model: 'Strada', km: 5000 }).id;
  assert.ok(vid);
  const m = S.createMaster(1, admin, { number: 8800, entity_id: entity, kind: 'fleet', customer_name: 'Empresa Cliente Ficticia', customer_doc: CNPJ_CLI, renewal_type: 'mes_cheio' });
  S.addChild(1, admin, 'itens', m.id, { model_name: 'Fiat Strada', qty: 1, period_cents: 300000, km_cents: 0, franchise_km: 0, pickup_location: 'Matriz' });
  const item = S.masterDetail(1, admin, m.id).itens[0];
  S.addChild(1, admin, 'veiculos', item.id, { plate: 'FLT1A71' });
  const veh = S.masterDetail(1, admin, m.id).itens[0].vehicles.map((x) => x.id);
  const g = S.generateContracts(1, admin, m.id, { start_at: '2026-06-01T10:00', vehicles: veh });
  const c1 = g.created[0];
  S.calculate(1, admin, { contracts: [c1] });
  S.closeCycle(1, admin, { contracts: [c1] });
  const dr = S.createDrafts(1, admin, { contracts: [c1], issue_date: segunda(20) }).drafts[0];
  assert.throws(() => S.sendToBilling168(1, vendedor, dr.id), (e) => e.status === 403 || /permiss/i.test(e.message));
  const sent = S.sendToBilling168(1, admin, dr.id);
  assert.ok(sent.draft168.id);
  const d168 = FC.draftDetail(1, sent.draft168.id);
  assert.equal(d168.origin, 'contrato_master'); assert.equal(d168.source_ref, `fm_billing:${dr.id}`);
  assert.equal(d168.total_cents, dr.total_cents, 'mesmo valor do rascunho do master');
  assert.equal(db.prepare('SELECT COUNT(*) FROM invoices WHERE company_id = 1').pluck().get(), 0, 'nada emitido ao enviar');
  // enquanto está no Faturamento, o master não aprova nem descarta por fora
  return S.approveDraft(1, admin, dr.id).then(() => assert.fail('aprovou'), (e) => {
    assert.equal(e.code, 'NO_FATURAMENTO');
    assert.throws(() => S.discardDraft(1, admin, dr.id, { reason: 'teste de descarte' }), { code: 'NO_FATURAMENTO' });
    // descartar no Faturamento devolve ao master
    FC.discardDraft(1, admin, sent.draft168.id, 'reenviar com outra data');
    assert.equal(db.prepare('SELECT draft168_id FROM fm_billings WHERE id = ?').pluck().get(dr.id), null);
    const again = S.sendToBilling168(1, admin, dr.id);
    const inv = FC.emitDraft(1, admin, again.draft168.id);
    assert.ok(inv.id || inv.invoice_id || inv.number, 'fatura emitida pelo Faturamento');
    const x = db.prepare('SELECT * FROM fm_billings WHERE id = ?').get(dr.id);
    assert.equal(x.status, 'emitida', 'o rascunho do master fecha junto (mesma transação)');
    const cs = db.prepare('SELECT status FROM fm_contracts WHERE master_id = ? ORDER BY seq').pluck().all(m.id);
    assert.deepEqual(cs, ['faturado', 'aberto'], 'contratinho faturado e novo ciclo aberto');
    assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'fleet.rascunho_enviado_faturamento'").get());
  });
});
