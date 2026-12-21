// FRENTE 170 — patrimônio da frota, OS e compras com os campos do LOCAVIA: alienação (Price/SAC, balões, residual,
// parcelas em RASCUNHO), aprovação humana dos rascunhos (Lion nunca), implementos, OS (catálogo, reembolsável, compra),
// plano de manutenção, desmobilização/venda, sinistros, NF de entrada (chave, impostos por item, XML) e rotas HTTP
// (401/403/404) com isolamento entre empresas. Sem rede. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-170-'));
let db, B, AL, IM, O, PL, DS, SN, CP, F, ORD, SIN, DES, perms, R, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const frotista = U(2, 'agent', 1, '["frota.ver","frota.editar","manutencao.ver","manutencao.editar","compras.solicitar"]');
const financeiro = U(3, 'agent', 1, '["financeiro.ver","financeiro.editar","financeiro.aprovar_rascunhos"]');
const atendente = U(4);
const outra = U(5, 'admin', 2);
const lion = { type: 'lion' };
const CNPJ = '11222333000181';
const CNPJ2 = '11444777000161';
const CPF = '52998224725';
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  B = await import('../src/frota/p170-base.js');
  AL = await import('../src/frota/alienacao.js');
  IM = await import('../src/frota/implementos.js');
  O = await import('../src/frota/os-170.js');
  PL = await import('../src/frota/plano-170.js');
  DS = await import('../src/frota/desmob-170.js');
  SN = await import('../src/frota/sinistros-170.js');
  CP = await import('../src/compras-170.js');
  F = await import('../src/frota/store.js');
  ORD = await import('../src/frota/ordens.js');
  SIN = await import('../src/frota/sinistros.js');
  DES = await import('../src/frota/desmobilizacao.js');
  perms = await import('../src/core/permissions.js');
  R = await import('../src/frota/p170-routes.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, c);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: frotista.user, 3: financeiro.user, 4: atendente.user, 5: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/frota-patrimonio', R.frotaPatrimonioRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body && !(opts.body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) } });
let seq = 0;
const carro = (cid = 1, extra = {}) => { seq += 1; return F.createVehicle(cid, cid === 1 ? admin : outra, { plate: `PTA${seq % 10}${String.fromCharCode(65 + (seq % 26))}${String(seq).padStart(2, '0')}`, brand: 'Fiat', model: 'Argo', km: 10000, ...extra }); };

test('permissões novas: existem, são só de pessoas e o Lion não tem', () => {
  for (const p of ['frota.alienacao', 'financeiro.aprovar_rascunhos', 'compras.nf_entrada']) {
    assert.ok(perms.PERMISSIONS[p], p);
    assert.ok(perms.HUMAN_ONLY.has(p), `${p} é HUMAN_ONLY`);
    assert.equal(perms.can(lion, p), false);
    assert.equal(perms.can(atendente, p), false);
  }
});

test('Price e SAC: parcela, juros e saldo fecham; balão e residual entram no cálculo', () => {
  const p = B.schedule({ principal: 10000000, rate: 0.01, n: 12, system: 'price' });
  assert.equal(p.length, 12);
  assert.ok(Math.abs(p[0].parcela - 888488) <= 1, `parcela Price ${p[0].parcela}`); // 100.000 a 1% a.m. em 12x = 8.884,88
  assert.equal(p.at(-1).saldo, 0);
  assert.equal(p.reduce((a, r) => a + r.amortizacao, 0), 10000000);
  const s = B.schedule({ principal: 1200000, rate: 0.02, n: 12, system: 'sac' });
  assert.equal(s[0].amortizacao, 100000);
  assert.equal(s[0].juros, 24000);
  assert.ok(s[0].parcela > s[11].parcela, 'SAC decresce');
  const bl = B.schedule({ principal: 10000000, rate: 0.01, n: 12, system: 'price', balloons: [{ n: 6, cents: 2000000 }], residual: 1000000 });
  assert.ok(bl[0].parcela < p[0].parcela, 'balão e residual reduzem a parcela');
  assert.equal(bl.at(-1).saldo, 0);
  const r = B.impliedRate({ principal: 10000000, n: 12, pmt: 888488 });
  assert.ok(Math.abs(r - 0.01) < 1e-5, `taxa implícita ${r}`);
  assert.equal(B.weekend('2026-12-26', 'antecipar'), '2026-12-25'); // sábado → sexta
  assert.equal(B.weekend('2026-12-27', 'postergar'), '2026-12-28'); // domingo → segunda
  assert.equal(B.addMonths('2026-01-31', 1), '2026-02-28');
});

test('alienação: contrato, simulação, rascunhos, aprovação humana (Lion/sem permissão não), reabrir bloqueado após aprovar, quitação', () => {
  assert.throws(() => AL.listTypes(1, frotista), /alienação/);
  const tp = AL.saveType(1, admin, null, { name: 'CDC', nature_principal: 'Financiamento de veículos', nature_interest: 'Juros de financiamento', weekend_friday: 1 });
  const v1 = carro(); const v2 = carro();
  const c = AL.createContract(1, admin, { type_id: tp.id, number: 'CT-001', amortization: 'price', supplier_doc: CNPJ, supplier_name: 'Banco Teste', n_installments: 12, first_due: '2027-01-10',
    start_date: '2026-12-10', payment_method: 'boleto', rate: '1', has_down: 1, down_value: '10.000,00', down_due: '2026-12-15', iof_value: '500', vehicles: [{ vehicle_id: v1.id, value: '60000' }, { vehicle_id: v2.id, value: '50000' }] });
  const t = c.simulation.totals;
  assert.equal(t.financiado_liquido_cents, 10000000);
  assert.equal(t.financiado_bruto_cents, 10050000);
  assert.equal(t.total_veiculos, 2);
  assert.equal(c.simulation.rows.length, 12);
  // o carro não entra em dois contratos ativos
  const c2 = AL.createContract(1, admin, { type_id: tp.id, number: 'CT-002', amortization: 'sac' });
  assert.throws(() => AL.addVehicles(1, admin, c2.id, { vehicle_id: v1.id }), /outro contrato/);
  const g = AL.generatePayments(1, admin, c.id);
  assert.equal(g.status, 'pagamento_gerado');
  assert.equal(g.drafts.length, 13); // entrada + 12
  assert.ok(g.drafts.every((d) => d.status === 'rascunho'));
  assert.equal(db.prepare("SELECT COUNT(*) FROM fin_entries WHERE source = 'p170_alienacao'").pluck().get(), 0, 'nada no Financeiro antes da aprovação');
  // aprovação: Lion e quem não tem a permissão não aprovam
  assert.throws(() => B.approveDrafts(1, lion, [g.drafts[0].id]), /aprova/);
  assert.throws(() => B.approveDrafts(1, frotista, [g.drafts[0].id]), /aprova/);
  assert.throws(() => B.approveDrafts(2, outra, [g.drafts[0].id]), /não encontrado/); // outra empresa
  const ap = B.approveDrafts(1, financeiro, [g.drafts[1].id]);
  assert.equal(ap.approved.length, 1);
  const e = db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(ap.approved[0].fin_entry_id);
  assert.equal(e.status, 'aberto');
  assert.equal(e.audience, 'fornecedor');
  assert.throws(() => B.approveDrafts(1, financeiro, [g.drafts[1].id]), /já está/);
  assert.throws(() => AL.reopen(1, admin, c.id, { reason: 'erro' }), /Cancele-as no Financeiro/);
  const q = AL.payoff(1, admin, c.id, { date: '2027-03-01', value: '80000' });
  assert.equal(q.status, 'quitado');
  assert.deepEqual(q.parcelas_em_aberto_no_financeiro, [e.id]);
  assert.ok(q.drafts.some((d) => d.label === 'Quitação' && d.status === 'rascunho'));
  assert.equal(q.drafts.filter((d) => d.status === 'rascunho').length, 1);
  assert.equal(AL.vehicleAlienation(1, admin, v1.id).length >= 1, true);
});

test('implementos: classificação, engate só de implemento, movimentação conjunta e placas para a fatura', () => {
  const cls = IM.saveClass(1, frotista, null, { name: 'Carreta', implement: 1 });
  const trator = carro(); const carreta = carro(); const outroCarro = carro();
  assert.throws(() => IM.couple(1, frotista, trator.id, { implement_id: carreta.id }), /implemento/);
  IM.setVehicleClass(1, frotista, carreta.id, cls.id);
  const r = IM.couple(1, frotista, trator.id, { implement_id: carreta.id });
  assert.equal(r.implements?.length ?? r.coupled?.length ?? 1, 1);
  assert.throws(() => IM.couple(1, frotista, outroCarro.id, { implement_id: carreta.id }), /já está engatado/);
  assert.deepEqual(IM.coupledPlates(1, trator.id).map((x) => x.plate ?? x), [carreta.plate]);
  assert.throws(() => IM.saveClass(1, atendente, null, { name: 'X' }), /permiss/i);
  assert.throws(() => IM.setVehicleClass(2, outra, carreta.id, null), /não encontrado/i);
});

test('OS: catálogo, itens com grupo de despesa/desconto/reembolsável, pagamentos em rascunho, compra e liberação para faturamento', () => {
  const g = B.saveAux(1, frotista, 'grupos', null, { name: 'Manutenção de frota' });
  const sv = O.saveService(1, frotista, null, { name: 'Troca de óleo', expense_group_id: g.id, classification: 'manutencao' });
  const v = carro();
  const w = ORD.createOrder(1, frotista, { vehicle_id: v.id, kind: 'corretiva', km: '10100', problem: 'Revisão', supplier_name: 'Oficina X', supplier_doc: CNPJ });
  O.updateOsExtra(1, frotista, w.id, { maint_type: 'externa', customer_approval: 'em_analise', doc_number: 'ORC-9' });
  const x = O.setItemsFull(1, frotista, w.id, [
    { product_type: 'servico', catalog_id: sv.id, qty: 1, unit: '200', expense_group_id: g.id, service_kind: 'preventiva' },
    { product_type: 'material', description: 'Para-choque', qty: 1, unit: '500', discount: '50', reimbursable: 1, reimburse: '450', expense_group_id: g.id },
  ]);
  assert.equal(x.items.length, 2);
  assert.equal(x.items[0].description, 'Troca de óleo');
  assert.equal(x.items[1].reimbursable, 1);
  assert.equal(x.doc_number, 'ORC-9');
  // compra a partir da OS, com o grupo de despesa no item
  const pc = O.generatePurchase(1, frotista, w.id, {});
  assert.ok(pc.purchase_id);
  assert.equal(db.prepare('SELECT work_order_id FROM purchases WHERE id = ?').pluck().get(pc.purchase_id), w.id);
  assert.equal(db.prepare('SELECT COUNT(*) FROM purchase_items WHERE purchase_id = ? AND expense_group_id = ?').pluck().get(pc.purchase_id, g.id), 2);
  // pagamentos: só depois de aprovada
  O.setPayments(1, frotista, w.id, { payments: [{ method: 'boleto', value: '650', installments: 2 }], fin_first_due: '2027-01-05' });
  assert.throws(() => O.generatePayables(1, frotista, w.id), /aprovar/);
  ORD.submitQuote(1, frotista, w.id);
  ORD.approve(1, admin, w.id, { rev: ORD.orderDetail(1, admin, w.id).rev, confirm_cents: ORD.orderDetail(1, admin, w.id).total_cents });
  const gp = O.generatePayables(1, frotista, w.id);
  assert.equal(gp.drafts.length, 2);
  assert.equal(gp.drafts.reduce((a, d) => a + d.amount_cents, 0), 65000);
  // reembolsáveis só depois de liberar (concluída + manutencao.aprovar)
  assert.equal(O.reimbursables(1, frotista).length, 0);
  assert.throws(() => O.releaseBilling(1, frotista, w.id), /aprova/);
  assert.equal(O.reimbursables(1, frotista, { released: '0' }).length, 1);
  assert.throws(() => O.osExtra(2, outra, w.id), /não encontrad/i);
});

test('plano de manutenção: km/periodicidade/tolerâncias do plano, itens com quantidade e tipo, modelos, desprezar e gerar OS', () => {
  const v = carro(1, { brand: 'VW', model: 'Gol', km: 20000 });
  const p = PL.savePlanFull(1, frotista, null, { name: 'Gol 1.0', km_every: '10000', months_every: 12, tol_km_min: 500, tol_km_max: 1000, tol_months_min: 1, tol_months_max: 2,
    items: [{ name: 'Óleo', qty: '4,5', item_type: 'troca', avg_value: '45' }, { name: 'Freios', item_type: 'inspecao', every_km: 5000 }], models: [{ brand: 'VW', model: 'Gol' }] });
  assert.equal(p.km_every, 10000);
  assert.equal(p.tol_km_max, 1000);
  assert.equal(p.items.length, 2);
  const oleo = p.items.find((i) => i.name === 'Óleo');
  assert.equal(oleo.qty, 4.5);
  assert.equal(oleo.every_km, 10000, 'herda o km do plano');
  assert.equal(oleo.warn_km, 500, 'tolerância mínima vira antecedência do aviso');
  assert.equal(p.items.find((i) => i.name === 'Freios').every_km, 5000);
  assert.equal(p.models.length, 1);
  assert.equal(db.prepare('SELECT pm_plan_id FROM fleet_vehicles WHERE id = ?').pluck().get(v.id), p.id, 'carro do modelo recebe o plano');
  const d = PL.dismiss(1, frotista, v.id, { item_id: oleo.id, reason: 'Feito fora, sem nota' });
  assert.equal(d.dismissals.length, 1);
  assert.ok(d.items.find((i) => i.item_id === oleo.id).last, 'a próxima previsão recomeça');
  const w = PL.generateOrder(1, frotista, v.id, { item_ids: [oleo.id], supplier_name: 'Oficina' });
  assert.equal(w.items[0].description, 'Óleo');
  assert.equal(w.items[0].service_kind, 'preventiva');
  assert.equal(w.items[0].qty, 4.5);
  assert.match(PL.agendaCsv(1, frotista), /Placa;Marca/);
  assert.throws(() => PL.savePlanFull(1, atendente, null, { name: 'x', items: [{ name: 'a', every_km: 1 }] }), /permiss/i);
});

test('desmobilização e venda: pré-venda com checklist e desconto técnico, venda aprovada só por quem vende, recebíveis em rascunho, devolução', () => {
  const v = carro(1, { km: 80000 });
  const d = DES.createDisposal(1, frotista, { vehicle_id: v.id, reason: 'venda', motive: 'Idade' });
  const st = DS.saveSaleType(1, frotista, null, { name: 'Varejo' });
  DS.updateDisposal(1, frotista, d.id, { sale_type_id: st.id, expected_done_date: '2027-02-01' });
  DS.setDiscounts(1, frotista, d.id, [{ description: 'Para-choque riscado', value: '800' }, { description: 'Pneus', value: '1200' }]);
  DS.setChecklist(1, frotista, d.id, { equipment: [{ name: 'Rastreador', verified: 1, removed: 1 }], check_items: [{ item: 'Multas', verified: 0 }] });
  assert.throws(() => DS.releaseForSale(1, frotista, d.id, {}), /pendência/);
  const det = DS.detail(1, frotista, d.id);
  assert.equal(det.tech_discount_cents, 200000);
  assert.equal(det.sale_type_name, 'Varejo');
  // venda não aceita carro sem pré-venda concluída
  assert.throws(() => DS.createSale(1, frotista, { customer_doc: CPF, customer_name: 'Comprador', items: [{ vehicle_id: v.id, value: '40000' }] }), /pré-venda/);
  const ok = DS.updateDisposal(1, frotista, d.id, { conf_equip: 1, conf_check: 1, pend_multas: 1, remocao_equip: 1, restricao_vendas: 1 });
  assert.ok(ok.checks.conf_equip.done && ok.checks.conf_equip.date);
  const rel = DS.releaseForSale(1, frotista, d.id, { justification: 'Checagem de multas feita por telefone' });
  assert.match(rel.situacao_locavia, /À venda/);
  assert.equal(DS.forSale(1, frotista).length, 1);
  const s = DS.createSale(1, frotista, { customer_doc: CPF, customer_name: 'Comprador', sale_date: today(), interest_value: '100', items: [{ vehicle_id: v.id, value: '40000' }],
    payments: [{ method: 'pix', value: '20100', first_due: today() }, { method: 'boleto', value: '20000', installments: 2, first_due: today() }] });
  assert.equal(s.total_cents, 4010000);
  assert.throws(() => DS.approveSale(1, frotista, s.id, { confirm_cents: 4010000 }), /vender/); // precisa de frota.vender
  assert.throws(() => DS.approveSale(1, admin, s.id, { confirm_cents: 1 }), /Confirme/);
  const a = DS.approveSale(1, admin, s.id, { confirm_cents: 4010000 });
  assert.equal(a.status, 'aprovada');
  assert.equal(a.drafts.length, 3);
  assert.ok(a.drafts.every((x) => x.audience === 'cliente' && x.status === 'rascunho'));
  const vv = db.prepare('SELECT status, sale_cents FROM fleet_vehicles WHERE id = ?').get(v.id);
  assert.equal(vv.status, 'vendido');
  assert.equal(vv.sale_cents, 4000000);
  assert.match(DS.saleHtml(1, admin, s.id), /Não substitui a nota fiscal/);
  // aprovado um recebível, a desmobilização fica com o lançamento (não duplica pela conta a receber antiga)
  B.approveDrafts(1, financeiro, [a.drafts[0].id]);
  assert.ok(db.prepare('SELECT fin_entry_id FROM fleet_disposals WHERE id = ?').pluck().get(d.id));
  assert.throws(() => DS.returnSale(1, admin, s.id, { reason: 'Desistência' }), /Cancele-as no Financeiro/);
  assert.throws(() => DS.saleDetail(2, outra, s.id), /não encontrada/);
});

test('sinistros: tipo roubo imobiliza, terceiros e testemunhas completos, faturamento em rascunho só com decisão, reabrir e recuperar', () => {
  const v = carro();
  const c = SIN.createClaim(1, admin, { vehicle_id: v.id, kind: 'roubo_furto', occurred_date: today(), description: 'Roubado no estacionamento', police_report: 'BO-1' });
  const tp = SN.saveType(1, admin, null, { name: 'Roubo', is_theft: 1 });
  const x = SN.updateExtra(1, admin, c.id, { claim_type_id: tp.id, place_street: 'Rua A', place_number: '10', place_district: 'Centro', place_city: 'Curitiba', place_uf: 'pr', victim: 0, fatal_victim: 1, driver_cnh: '123', driver_cnh_validity: '2030-01-01', driver_cep: '80000-000' });
  assert.equal(x.extra.place_uf, 'PR');
  assert.equal(x.extra.victim, 1, 'vítima fatal implica vítima');
  assert.equal(db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').pluck().get(v.id), 'roubado', '171: tipo roubo põe o carro em "Roubado"');
  assert.throws(() => SN.setPeople(1, admin, c.id, 'terceiro', [{ name: 'Fulano', has_insurance: 1 }]), /seguradora/);
  const t = SN.setPeople(1, admin, c.id, 'terceiro', [{ name: 'Fulano', doc: CPF, has_insurance: 1, insurer: 'Seg X', policy: 'AP1', plate: 'abc-1d23', model: 'Uno', sex: 'masculino', addresses: [{ city: 'Curitiba', uf: 'PR' }], contacts: [{ kind: 'celular', value: '41999990000' }] }]);
  assert.equal(t.third_parties_full[0].plate, 'ABC1D23');
  assert.equal(t.third_parties_full[0].addresses[0].city, 'Curitiba');
  assert.equal(t.third_parties.length, 1, 'lista resumida da SAL acompanha');
  SN.setPeople(1, admin, c.id, 'testemunha', [{ name: 'Beltrana', phone: '4133334444' }]);
  assert.throws(() => SN.addBilling(1, frotista, c.id, { target: 'terceiro', name: 'Fulano', doc: CPF, value: '1000', due_date: today(), confirm_cents: 100000 }), /permiss|sinistros/i);
  const b = SN.addBilling(1, admin, c.id, { target: 'terceiro', name: 'Fulano', doc: CPF, value: '1000', due_date: today(), confirm_cents: 100000 });
  assert.equal(b.billings[0].draft_status, 'rascunho');
  const r = SN.recoverVehicle(1, admin, c.id, { supplier: 'Oficina Central' });
  assert.equal(r.extra.recovered_supplier, 'Oficina Central');
  assert.equal(db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').pluck().get(v.id), 'manutencao');
  SIN.moveClaim(1, admin, c.id, { status: 'encerrado' });
  assert.equal(SN.reopen(1, admin, c.id, { reason: 'Nova cobrança' }).status, 'aberto');
  assert.match(SN.claimHtml(1, admin, c.id), /Beltrana/);
  assert.throws(() => SN.detail(2, outra, c.id), /não encontrado/);
});

const KEY43 = (cnpj, n) => `41${'2612'}${cnpj}55001${String(n).padStart(9, '0')}1${'12345678'}`;
const keyOf = (cnpj, n) => { const k = KEY43(cnpj, n); return k + B.nfeKeyDv(k); };

test('NF de entrada: chave com DV conferido, impostos por item somados, retenção abate do valor a pagar, rascunhos, cancelamento', () => {
  assert.throws(() => B.parseNfeKey('123'), /44/);
  const k = keyOf(CNPJ, 123);
  assert.equal(B.parseNfeKey(k).numero, '123');
  const bad = k.slice(0, 43) + ((Number(k[43]) + 1) % 10);
  assert.throws(() => B.parseNfeKey(bad), /verificador/);
  assert.throws(() => B.cfop('12'), /4 dígitos/);
  assert.throws(() => CP.createNf(1, frotista, {}), /nota fiscal/);
  const nat = CP.saveNature(1, admin, null, { name: 'Compra para uso', cfop: '1556' });
  const n = CP.createNf(1, admin, { number: '123', series: '1', supplier_doc: CNPJ, supplier_name: 'Autopeças', issue_date: '2026-12-01', entry_date: '2026-12-02', doc_value: '1000', access_key: k, model: '55', freight_mode: 'cif',
    items: [{ description: 'Pastilha', qty: 2, unit: '400', cfop: '1556', nature_id: nat.id, taxes: [{ tax: 'icms', base: '800', rate: '18', value: '144' }, { tax: 'ipi', base: '800', rate: '5', value: '40' }] },
      { kind: 'servico', description: 'Instalação', qty: 1, unit: '200', taxes: [{ tax: 'iss', mode: 'retencao', base: '200', rate: '5', value: '10' }] }],
    payments: [{ method: 'boleto', value: '990', installments: 1, first_due: '2026-12-30' }] });
  assert.equal(n.items.length, 2);
  assert.equal(n.icms_value_cents, 14400);
  assert.equal(n.taxes_cents, 18400);
  assert.equal(n.iss_withheld_cents, 1000);
  assert.deepEqual(n.warnings, []);
  assert.throws(() => CP.createNf(1, admin, { number: '123', series: '1', supplier_doc: CNPJ, supplier_name: 'X', issue_date: '2026-12-01', doc_value: '1', access_key: k, items: [{ description: 'a', unit: '1' }] }), /chave/);
  const g = CP.generateNfPayables(1, admin, n.id);
  assert.equal(g.drafts.length, 1);
  assert.equal(g.drafts[0].amount_cents, 99000, 'valor do documento menos ISS retido');
  assert.throws(() => CP.updateNf(1, admin, n.id, { notes: 'x' }), /estorne/);
  const c = CP.cancelNf(1, admin, n.id, { reason: 'Lançada em duplicidade' });
  assert.equal(c.status, 'cancelada');
  assert.ok(c.drafts.every((d) => d.status === 'descartado'));
  assert.throws(() => CP.nfDetail(2, outra, n.id), /não encontrada/);
});

test('importação do XML da NF-e: lê chave, itens, impostos e duplicatas; recusa DTD/entidades; nota fica em conferência', () => {
  const k = keyOf(CNPJ2, 777);
  const xml = `<?xml version="1.0" encoding="UTF-8"?><nfeProc><NFe><infNFe Id="NFe${k}" versao="4.00"><ide><natOp>Venda de mercadoria</natOp><mod>55</mod><serie>1</serie><nNF>777</nNF><dhEmi>2026-12-10T10:00:00-03:00</dhEmi></ide>
<emit><CNPJ>${CNPJ2}</CNPJ><xNome>Distribuidora &amp; Cia</xNome></emit><dest><CNPJ>99888777000100</CNPJ></dest>
<det nItem="1"><prod><cProd>P1</cProd><xProd>Filtro de óleo</xProd><NCM>84212300</NCM><CFOP>5102</CFOP><uCom>UN</uCom><qCom>10.0000</qCom><vUnCom>25.00</vUnCom><vProd>250.00</vProd></prod>
<imposto><ICMS><ICMS00><orig>0</orig><CST>00</CST><vBC>250.00</vBC><pICMS>18.00</pICMS><vICMS>45.00</vICMS></ICMS00></ICMS><PIS><PISAliq><CST>01</CST><vBC>250.00</vBC><pPIS>1.65</pPIS><vPIS>4.13</vPIS></PISAliq></PIS><COFINS><COFINSAliq><CST>01</CST><vBC>250.00</vBC><pCOFINS>7.60</pCOFINS><vCOFINS>19.00</vCOFINS></COFINSAliq></COFINS></imposto></det>
<total><ICMSTot><vNF>250.00</vNF><vDesc>0.00</vDesc><vFrete>0.00</vFrete><vOutro>0.00</vOutro><vSeg>0.00</vSeg></ICMSTot></total><transp><modFrete>1</modFrete></transp>
<cobr><dup><nDup>001</nDup><dVenc>2027-01-10</dVenc><vDup>125.00</vDup></dup><dup><nDup>002</nDup><dVenc>2027-02-10</dVenc><vDup>125.00</vDup></dup></cobr></infNFe></NFe></nfeProc>`;
  const x = CP.parseNfeFull(Buffer.from(xml));
  assert.equal(x.chave, k);
  assert.equal(x.emitente_nome, 'Distribuidora & Cia');
  assert.equal(x.itens[0].taxes.length, 3);
  assert.equal(x.duplicatas.length, 2);
  assert.equal(x.modalidade_frete, 'fob');
  assert.throws(() => CP.parseNfeFull('<!DOCTYPE x [<!ENTITY a "b">]><infNFe></infNFe>'), /DTD/);
  assert.throws(() => CP.importXml(1, frotista, { buffer: Buffer.from(xml) }), /nota fiscal/);
  const n = CP.importXml(1, admin, { buffer: Buffer.from(xml), originalname: 'nota.xml' });
  assert.equal(n.status, 'conferencia');
  assert.equal(n.access_key, k);
  assert.equal(n.items[0].cfop, '5102');
  assert.equal(n.items[0].taxes.length, 3);
  assert.equal(n.payments.length, 2);
  assert.equal(n.files.length, 1);
  assert.ok(n.warnings.some((w) => /destinatário/.test(w)));
  assert.throws(() => CP.generateNfPayables(1, admin, n.id), /confirme/i);
  const ok = CP.updateNf(1, admin, n.id, { confirm: true });
  assert.equal(ok.status, 'lancada');
  assert.equal(CP.generateNfPayables(1, admin, n.id).drafts.length, 2);
  assert.throws(() => CP.importXml(1, admin, { buffer: Buffer.from(xml) }), /já foi lançada/);
});

test('rotas HTTP: 401 sem login, 403 sem permissão, 404 de outra empresa, rascunhos aprovados só por quem pode', async () => {
  assert.equal((await call(99, '/api/frota-patrimonio/meta')).status, 401);
  const meta = await (await call(1, '/api/frota-patrimonio/meta')).json();
  assert.equal(meta.can['financeiro.aprovar_rascunhos'], true);
  assert.equal((await call(4, '/api/frota-patrimonio/alienacao')).status, 403);
  assert.equal((await call(4, '/api/frota-patrimonio/nf-entrada')).status, 403);
  assert.equal((await call(2, '/api/frota-patrimonio/rascunhos')).status, 403);
  const list = await (await call(3, '/api/frota-patrimonio/rascunhos')).json();
  assert.ok(Array.isArray(list.list ?? list));
  const nf = db.prepare('SELECT id FROM p170_nf_entries WHERE company_id = 1 LIMIT 1').pluck().get();
  assert.equal((await call(5, `/api/frota-patrimonio/nf-entrada/${nf}`)).status, 404);
  const draft = db.prepare("SELECT id FROM p170_fin_drafts WHERE company_id = 1 AND status = 'rascunho' LIMIT 1").pluck().get();
  assert.equal((await call(2, '/api/frota-patrimonio/rascunhos/aprovar', { method: 'POST', body: JSON.stringify({ ids: [draft] }) })).status, 403);
  const r = await call(3, '/api/frota-patrimonio/rascunhos/aprovar', { method: 'POST', body: JSON.stringify({ ids: [draft] }) });
  assert.equal(r.status, 200);
  const html = await call(1, `/api/frota-patrimonio/sinistros/${db.prepare('SELECT id FROM fleet_claims WHERE company_id = 1 LIMIT 1').pluck().get()}/imprimir`);
  assert.match(html.headers.get('content-type'), /text\/html/);
  assert.match(html.headers.get('content-security-policy'), /default-src 'none'/);
  const fd = new FormData(); fd.append('file', new Blob([Buffer.from('%PDF-1.4\n%%EOF')]), 'a.pdf');
  assert.equal((await call(4, `/api/frota-patrimonio/anexos/nf_entrada/${nf}`, { method: 'POST', body: fd })).status, 403);
});

test('compras: campos LOCAVIA da requisição/cotação, OC com pagamentos em rascunho, estorno, replicar e imprimir', async () => {
  const C = await import('../src/compras.js');
  const g = B.saveAux(1, admin, 'grupos', null, { name: 'Peças' });
  const p = C.createPurchase(1, frotista, { title: 'Pneus para a frota', items: [{ description: 'Pneu 175/70', qty: 4, unit: '300' }] });
  const ex = CP.updatePurchaseExtra(1, admin, p.id, { purchase_type: 'manutencao', items: [{ expense_group_id: g.id, charge_category: 'Avaria' }] });
  assert.equal(ex.purchase_type, 'manutencao');
  assert.equal(ex.items[0].expense_group_name, 'Peças');
  const pq = C.addQuote(1, admin, p.id, { supplier_name: 'Pneus SA', supplier_doc: CNPJ, prices: { [ex.items[0].id]: '280' } });
  const q = pq.quotes[0];
  const qx = CP.updateQuoteExtra(1, admin, p.id, q.id, { contact: 'João', phone: '4130000000', payment_methods: 'Boleto 30/60', cash_value: '1100', term_value: '1120', freight_value: '50', freight_mode: 'fob' });
  assert.equal(qx.quotes[0].freight_mode, 'fob');
  assert.equal(qx.quotes[0].cash_cents, 110000);
  C.chooseQuote(1, admin, p.id, q.id, {});
  C.submit(1, admin, p.id);
  const d0 = C.purchaseDetail(1, admin, p.id);
  C.approve(1, admin, p.id, { rev: d0.rev, total_cents: d0.total_cents });
  assert.throws(() => CP.generatePoPayables(1, admin, p.id), /emitir o pedido/);
  C.issueOrder(1, admin, p.id, {});
  CP.setPoPayments(1, admin, p.id, { payments: [{ method: 'boleto', value: '1000', installments: 2, first_due: '2027-01-15' }] });
  assert.throws(() => CP.generatePoPayables(1, admin, p.id), /somam/);
  CP.setPoPayments(1, admin, p.id, { payments: [{ method: 'boleto', value: '1120', installments: 1, first_due: '2027-01-15' }] }).payments;
  // total do pedido = 4 × 280 = 1.120
  const gen = CP.generatePoPayables(1, admin, p.id);
  assert.equal(gen.drafts.length, 1);
  assert.equal(gen.drafts[0].audience, 'fornecedor');
  assert.throws(() => CP.generatePoPayables(1, admin, p.id), /já gerados/);
  assert.equal(CP.reversePoPayables(1, admin, p.id, { reason: 'Condição renegociada' }).drafts[0].status, 'descartado');
  const rp = CP.replicatePurchase(1, admin, p.id);
  assert.equal(rp.replicated_from, p.id);
  assert.equal(rp.items[0].expense_group_id, g.id);
  assert.match(CP.purchaseHtml(1, admin, p.id), /Ordem de compra PC-/);
  assert.throws(() => CP.purchaseExtra(2, outra, p.id), /não encontrada/);
});
