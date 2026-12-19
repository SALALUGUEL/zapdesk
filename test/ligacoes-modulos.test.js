// Frente de integrações internas, rodada 2 (migração 107, src/ligacoes.js): carros do contrato público na Frota
// (alocação, substituição, histórico e linha do tempo), nota do contrato público → fatura/cobrança sem duplicar,
// requisição de compra aberta da OS, pneus que entram pelo Compras (saída do estoque na montagem, custo uma vez só
// na Rentabilidade), conta a receber da venda do carro e defesa/recurso da multa com o modelo do Jurídico.
// Permissões (os dois módulos), isolamento entre empresas, escopo, Lion barrado e rotas HTTP. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-ligacoes-'));
let db, lig, f, lic, tender, fat, fin, c, ordens, pn, rent, desm, multas, jur, emp, gestao, contab, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const licita = U(2, 'agent', 1, '["licitacoes.ver","licitacoes.editar"]');
const faturista = U(3, 'agent', 1, '["licitacoes.ver","licitacoes.editar","faturamento.ver","faturamento.emitir","financeiro.ver","financeiro.editar"]');
const oficina = U(4, 'agent', 1, '["manutencao.ver","manutencao.editar","compras.solicitar","frota.editar"]');
const atendente = U(5); // só o padrão (vê a frota)
const juridico = U(6, 'agent', 1, '["juridico.ver","juridico.gerenciar"]');
const outra = U(7, 'admin', 2);
const lion = { type: 'lion' };
const day = (n = 0) => new Date(Date.now() - 4 * 3600 * 1000 + n * 86400000).toISOString().slice(0, 10);
const CNPJ_ORGAO = '03387016000197';
const CPF = '12345678909';
let seq = 0;
const carro = (cid = 1, extra = {}) => { seq += 1; return f.createVehicle(cid, cid === 1 ? admin : outra, { plate: `LIG${seq % 10}C${String(seq).padStart(2, '0')}`, brand: 'Fiat', model: 'Cronos', year: 2023, km: 10000, ...extra }); };
const contrato = (cid = 1, extra = {}) => lic.createContract(cid, cid === 1 ? admin : outra, { organ: 'Secretaria de Saúde de Cuiabá', number: `CT-${++seq}`, start_date: day(-30), end_date: day(300), monthly: '10.000,00', vehicles: 2, payment_days: 30, ...extra });

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  lig = await import('../src/ligacoes.js');
  f = await import('../src/frota/store.js');
  lic = await import('../src/licitacoes/store.js');
  tender = await import('../src/licitacoes/tender.js');
  fat = await import('../src/faturamento.js');
  fin = await import('../src/financeiro.js');
  c = await import('../src/compras.js');
  ordens = await import('../src/frota/ordens.js');
  pn = await import('../src/frota/pneus.js');
  rent = await import('../src/frota/rentabilidade.js');
  desm = await import('../src/frota/desmobilizacao.js');
  multas = await import('../src/frota/multas.js');
  jur = await import('../src/juridico.js');
  emp = await import('../src/empresas.js');
  gestao = await import('../src/frota/gestao.js');
  contab = await import('../src/contabilidade.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cc] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 1], [6, 1], [7, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `lig${id}`, cc);
  if (!emp.defaultEntity(1)) emp.createEntity(1, admin, { razao: 'SAL Locadora Teste Ltda', cnpj: '11222333000181', cidade: 'Cuiabá', uf: 'MT' });
  if (!emp.defaultEntity(2)) emp.createEntity(2, outra, { razao: 'Outra Locadora Ltda', cnpj: '11444777000161' });
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: licita.user, 3: faturista.user, 4: oficina.user, 5: atendente.user, 6: juridico.user, 7: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/ligacoes', lig.ligacoesRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });

// ------------------------------------------------------------------ 1) licitações → frota
test('carros do contrato público: alocar, não repetir carro, substituir, retirar e aparecer na linha do tempo', () => {
  const k = contrato();
  const a = carro(); const b = carro(); const r = carro();
  assert.throws(() => lig.addContractVehicle(1, atendente, k.id, { vehicle_id: a.id }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => lig.addContractVehicle(1, lion, k.id, { vehicle_id: a.id }), { code: 'SEM_PERMISSAO' });
  let x = lig.addContractVehicle(1, licita, k.id, { vehicle_id: a.id, start_date: day(-10) });
  x = lig.addContractVehicle(1, licita, k.id, { vehicle_id: r.id, role: 'reserva' });
  assert.equal(x.titular, 1); assert.equal(x.reserva, 1);
  assert.ok(x.warnings.some((w) => /Faltam 1/.test(w)));
  // o mesmo carro não fica em dois contratos ao mesmo tempo
  const k2 = contrato();
  assert.throws(() => lig.addContractVehicle(1, licita, k2.id, { vehicle_id: a.id }), { code: 'CARRO_EM_CONTRATO' });
  assert.throws(() => lig.addContractVehicle(1, licita, k.id, { vehicle_id: a.id }), { code: 'CARRO_EM_CONTRATO' });
  // substituição: a sai, b entra no mesmo papel, ligadas
  const alloc = x.list.find((l) => l.vehicle_id === a.id && l.active);
  assert.throws(() => lig.replaceAllocation(1, licita, alloc.id, { vehicle_id: b.id }), { code: 'MOTIVO_OBRIGATORIO' });
  assert.throws(() => lig.replaceAllocation(1, licita, alloc.id, { vehicle_id: r.id, reason: 'manutenção' }), { code: 'CARRO_EM_CONTRATO' });
  x = lig.replaceAllocation(1, licita, alloc.id, { vehicle_id: b.id, reason: 'Manutenção da embreagem', date: day(-2) });
  const nb = x.list.find((l) => l.vehicle_id === b.id && l.active);
  const old = x.list.find((l) => l.id === alloc.id);
  assert.equal(nb.role, 'titular'); assert.equal(nb.replaces_id, alloc.id); assert.equal(old.replaced_by_id, nb.id);
  assert.equal(old.end_date, day(-2)); assert.match(old.end_reason, /Substituído por/);
  // a pode ir para outro contrato agora
  lig.addContractVehicle(1, licita, k2.id, { vehicle_id: a.id });
  // retirar a reserva
  const res = x.list.find((l) => l.vehicle_id === r.id);
  assert.throws(() => lig.endAllocation(1, licita, res.id, {}), { code: 'MOTIVO_OBRIGATORIO' });
  x = lig.endAllocation(1, licita, res.id, { reason: 'Órgão dispensou a reserva' });
  assert.equal(x.reserva, 0);
  assert.throws(() => lig.endAllocation(1, licita, res.id, { reason: 'de novo' }), { code: 'JA_ENCERRADA' });
  // linha do tempo do carro (quem vê a frota)
  const tl = gestao.timeline(1, atendente, a.id, { kinds: 'licitacao' });
  assert.ok(tl.list.some((e) => /Alocado no contrato CT-/.test(e.title)));
  assert.ok(tl.list.some((e) => /Saiu do contrato/.test(e.title) && /Substituído/.test(e.detail.motivo)));
  assert.ok(gestao.timeline(1, atendente, b.id, { kinds: 'licitacao' }).list.some((e) => /Entrou como substituto/.test(e.title)));
  assert.equal(lig.vehicleContracts(1, atendente, a.id).list.filter((l) => l.active).length, 1);
  // isolamento: outra empresa não vê nem usa
  assert.throws(() => lig.contractVehicles(2, outra, k.id), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => lig.addContractVehicle(2, outra, contrato(2).id, { vehicle_id: a.id }), { code: 'NAO_ENCONTRADO' });
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'licitacao.veiculo_substituido'").get());
});

test('carro vendido não entra; contrato encerrado não recebe carro', () => {
  const k = contrato();
  lic.updateContract(1, admin, k.id, { status: 'encerrado' });
  const v = carro();
  assert.throws(() => lig.addContractVehicle(1, licita, k.id, { vehicle_id: v.id }), { code: 'CONTRATO_INATIVO' });
  const k2 = contrato();
  db.prepare("UPDATE fleet_vehicles SET status = 'vendido' WHERE id = ?").run(v.id);
  assert.throws(() => lig.addContractVehicle(1, licita, k2.id, { vehicle_id: v.id }), { code: 'VEICULO_INVALIDO' });
});

// ------------------------------------------------------------------ 2) licitações → faturamento
test('nota da medição vira fatura + cobrança uma vez só; precisa das duas permissões; mostra nos dois lados', () => {
  const k = contrato();
  tender.addMeasurement(1, admin, k.id, { period: day().slice(0, 7), gross: '10.000,00' });
  let m = db.prepare('SELECT * FROM gov_measurements WHERE contract_id = ?').get(k.id);
  tender.updateMeasurement(1, admin, m.id, { status: 'enviada' });
  tender.updateMeasurement(1, admin, m.id, { status: 'atestada', attested_by: 'Fiscal Fulano' });
  tender.invoiceFromMeasurement(1, admin, m.id, { number: '123' });
  const gi = db.prepare('SELECT * FROM gov_invoices WHERE contract_id = ?').get(k.id);
  assert.throws(() => lig.billGovInvoice(1, licita, gi.id, { customer_doc: CNPJ_ORGAO }), { code: 'SEM_PERMISSAO' }); // sem faturamento.emitir
  assert.throws(() => lig.billGovInvoice(1, lion, gi.id, { customer_doc: CNPJ_ORGAO }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => lig.billGovInvoice(1, faturista, gi.id, {}), { code: 'DOC_INVALIDO' });
  const r = lig.billGovInvoice(1, faturista, gi.id, { customer_doc: CNPJ_ORGAO });
  assert.equal(r.invoice.total_cents, 1000000);
  assert.ok(r.invoice.fin_entry_id);
  const inv = fat.invoiceDetail(1, faturista, r.invoice.id);
  assert.equal(inv.customer_name, 'Secretaria de Saúde de Cuiabá');
  assert.equal(inv.competence, day().slice(0, 7));
  assert.equal(inv.due_date > day(), true);
  assert.equal(inv.origin.kind, 'contrato_publico');
  assert.equal(inv.origin.contract_id, k.id);
  const fe = db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(r.invoice.fin_entry_id);
  assert.equal(fe.amount_cents, 1000000); assert.equal(fe.source, 'faturamento');
  // não duplica
  assert.throws(() => lig.billGovInvoice(1, faturista, gi.id, { customer_doc: CNPJ_ORGAO }), { code: 'JA_FATURADA' });
  assert.equal(db.prepare('SELECT COUNT(*) FROM invoices WHERE company_id = 1 AND total_cents = 1000000').pluck().get(), 1);
  // CNPJ do órgão fica guardado no contrato
  const bl = lig.contractBilling(1, licita, k.id);
  assert.equal(bl.organ_doc, CNPJ_ORGAO);
  assert.equal(bl.list[0].billing.number, inv.number);
  // fatura paga lá e nota em aberto aqui → aviso
  fat.markPaid(1, faturista, inv.id, { paid_at: day(), method: 'transferencia' });
  assert.ok(lig.contractBilling(1, licita, k.id).list[0].warnings.length);
  // fatura cancelada libera gerar de novo (a cancelada continua lá)
  const k2 = contrato();
  lic.addInvoice(1, admin, k2.id, { period: day().slice(0, 7), amount: '500,00', number: '9' });
  const gi2 = db.prepare('SELECT * FROM gov_invoices WHERE contract_id = ?').get(k2.id);
  const r2 = lig.billGovInvoice(1, faturista, gi2.id, { customer_doc: CNPJ_ORGAO, create_fin: false });
  assert.equal(r2.invoice.fin_entry_id, null);
  fat.cancelInvoice(1, faturista, r2.invoice.id, 'Emitida com valor errado');
  const r3 = lig.billGovInvoice(1, faturista, gi2.id, { customer_doc: CNPJ_ORGAO, create_fin: false });
  assert.notEqual(r3.invoice.id, r2.invoice.id);
  // nota já recebida não gera cobrança no Financeiro
  const k3 = contrato();
  lic.addInvoice(1, admin, k3.id, { period: day().slice(0, 7), amount: '100,00', paid_at: day() });
  const gi3 = db.prepare('SELECT * FROM gov_invoices WHERE contract_id = ?').get(k3.id);
  assert.throws(() => lig.billGovInvoice(1, faturista, gi3.id, { customer_doc: CNPJ_ORGAO }), { code: 'NOTA_RECEBIDA' });
  // outra empresa
  assert.throws(() => lig.billGovInvoice(2, outra, gi.id, { customer_doc: CNPJ_ORGAO }), { code: 'NAO_ENCONTRADA' });
});

// ------------------------------------------------------------------ 3) compras → OS
test('requisição aberta da OS: ligada à OS e ao carro, sem repetir a mesma peça, permissões', () => {
  const v = carro();
  const w = ordens.createOrder(1, admin, { vehicle_id: v.id, kind: 'corretiva', problem: 'Barulho na suspensão' });
  const loc = c.createLocation(1, admin, { name: 'Almox OS' });
  const it = c.createItem(1, admin, { code: `AMORT${seq}`, description: 'Amortecedor dianteiro', category: 'peca', location_id: loc.id });
  assert.throws(() => lig.requestFromOrder(1, atendente, w.id, { items: [{ item_id: it.id, qty: 2 }] }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => lig.requestFromOrder(1, lion, w.id, { items: [{ item_id: it.id, qty: 2 }] }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => lig.requestFromOrder(1, oficina, w.id, { items: [] }), { code: 'SEM_ITENS' });
  const r = lig.requestFromOrder(1, oficina, w.id, { items: [{ item_id: it.id, qty: 2 }, { description: 'Bieleta', qty: 1 }], needed_by: day(3) });
  assert.match(r.purchase.code, /^RQ-/);
  const p = db.prepare('SELECT * FROM purchases WHERE id = ?').get(r.purchase.id);
  assert.equal(p.work_order_id, w.id); assert.equal(p.vehicle_id, v.id);
  assert.ok(db.prepare('SELECT 1 FROM fleet_work_order_events WHERE work_order_id = ? AND body LIKE ?').get(w.id, '%Requisição RQ-%'));
  assert.equal(r.list.length, 1);
  assert.throws(() => lig.requestFromOrder(1, oficina, w.id, { items: [{ item_id: it.id, qty: 1 }] }), { code: 'JA_REQUISITADO' });
  assert.throws(() => lig.requestFromOrder(1, oficina, w.id, { items: [{ description: 'bieleta', qty: 1 }] }), { code: 'JA_REQUISITADO' });
  // cancelada a requisição, pode pedir de novo
  c.cancel(1, admin, p.id, { reason: 'Peça achada no estoque da outra loja' });
  lig.requestFromOrder(1, oficina, w.id, { items: [{ item_id: it.id, qty: 1 }] });
  assert.equal(lig.purchaseLinks(1, admin, p.id).work_order.id, w.id);
  // OS concluída/cancelada não abre requisição
  ordens.cancel(1, admin, w.id, { reason: 'Cliente desistiu do conserto' });
  assert.throws(() => lig.requestFromOrder(1, oficina, w.id, { items: [{ description: 'Outra', qty: 1 }] }), { code: 'SITUACAO_INVALIDA' });
  // outra empresa
  assert.throws(() => lig.orderPurchases(2, outra, w.id), { code: 'OS_INVALIDA' });
});

// ------------------------------------------------------------------ 3b) pneus pelo Compras e custo uma vez só
function comprarPneus(qty, unit) {
  const loc = c.createLocation(1, admin, { name: `Almox pneus ${++seq}` });
  const it = c.createItem(1, admin, { code: `PNEU${seq}`, description: 'Pneu 185/65 R15', category: 'pneu', location_id: loc.id });
  let p = c.createPurchase(1, admin, { title: 'Pneus para a frota', items: [{ item_id: it.id, qty }], location_id: loc.id });
  p = c.addQuote(1, admin, p.id, { supplier_name: 'Pneus Cuiabá', prices: { [p.items[0].id]: unit } });
  p = c.chooseQuote(1, admin, p.id, p.quotes[0].id);
  p = c.submit(1, admin, p.id);
  p = c.approve(1, admin, p.id, { rev: p.rev });
  p = c.issueOrder(1, admin, p.id, {});
  p = c.receive(1, admin, p.id, { location_id: loc.id });
  return { p, it, loc };
}
test('pneus que entram pelo Compras: um por unidade recebida, saída do estoque na montagem e custo só uma vez na Rentabilidade', () => {
  const { p, it } = comprarPneus(2, '500,00');
  const links = lig.purchaseLinks(1, admin, p.id);
  assert.equal(links.tire_lines.length, 1);
  const line = links.tire_lines[0];
  assert.equal(line.left, 2);
  assert.throws(() => lig.tiresFromReceiptLine(1, atendente, line.id, { tires: [{ code: 'X1' }] }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => lig.tiresFromReceiptLine(1, lion, line.id, { tires: [{ code: 'X1' }] }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => lig.tiresFromReceiptLine(1, admin, line.id, { tires: [{ code: 'A' }, { code: 'B' }, { code: 'C' }] }), { code: 'PASSA_DO_RECEBIDO' });
  const out = lig.tiresFromReceiptLine(1, admin, line.id, { tires: [{ code: `FOGO-${seq}-1`, brand: 'Pirelli', tread_new_mm: '8' }] });
  assert.equal(out.tire_lines[0].left, 1);
  assert.throws(() => lig.tiresFromReceiptLine(1, admin, line.id, { tires: [{ code: 'Y' }, { code: 'Z' }] }), { code: 'PASSA_DO_RECEBIDO' });
  const tire = db.prepare('SELECT * FROM fleet_tires WHERE id = ?').get(out.ids[0]);
  assert.equal(tire.purchase_cents, 50000); assert.equal(tire.stock_item_id, it.id); assert.equal(tire.status, 'estoque');
  // pneu manual continua igual (sem estoque)
  const manual = pn.createTire(1, admin, { code: `MANUAL-${seq}`, purchase: '400,00' });
  // monta os dois num carro
  const v = carro();
  const before = c.itemDetail(1, admin, it.id).qty ?? null;
  pn.mountTire(1, admin, tire.id, { vehicle_id: v.id, position: 'de', km: 10000 });
  pn.mountTire(1, admin, manual.id, { vehicle_id: v.id, position: 'dd', km: 10000 });
  const t2 = db.prepare('SELECT * FROM fleet_tires WHERE id = ?').get(tire.id);
  assert.ok(t2.stock_movement_id, 'saída do estoque feita na montagem');
  const mv = db.prepare('SELECT * FROM stock_movements WHERE id = ?').get(t2.stock_movement_id);
  assert.equal(mv.vehicle_id, v.id); assert.equal(mv.kind, 'saida'); assert.equal(mv.qty_milli, -1000);
  if (before != null) assert.equal(c.itemDetail(1, admin, it.id).qty, before - 1);
  // desmonta e monta de novo: não sai do estoque de novo
  pn.removeTire(1, admin, tire.id, { km: 10500 });
  pn.mountTire(1, admin, tire.id, { vehicle_id: v.id, position: 'de', km: 10500 });
  assert.equal(db.prepare('SELECT COUNT(*) FROM stock_movements WHERE vehicle_id = ? AND kind = ?').pluck().get(v.id, 'saida'), 1);
  // rentabilidade: pneu do estoque entra pelas peças (500), pneu manual pela aba pneus (400) — total 900, sem dobrar
  const row = rent.profitability(1, { preset: '30', only: new Set([v.id]) }).list.find((x) => x.id === v.id);
  assert.equal(row.stock_parts_cents, 50000);
  assert.equal(row.tires_cents, 40000);
  assert.equal(row.costs_cents, 90000);
  // recapagem entra no carro da montagem seguinte; conserto montado entra na data
  pn.removeTire(1, admin, manual.id, { km: 11000, dest: 'recapagem' });
  pn.returnRecap(1, admin, manual.id, { cost: '150,00', tread_mm: '7' });
  pn.mountTire(1, admin, manual.id, { vehicle_id: v.id, position: 'dd', km: 11000 });
  pn.repair(1, admin, manual.id, { cost: '30,00', note: 'Furo' });
  const row2 = rent.profitability(1, { preset: '30', only: new Set([v.id]) }).list.find((x) => x.id === v.id);
  assert.equal(row2.tires_cents, 40000 + 15000 + 3000);
  // TCO mostra pneus no detalhamento
  const tco = desm.tco(1, admin, v.id, { series: false });
  assert.equal(tco.breakdown.pneus, 58000);
});

test('montagem de pneu do estoque por quem não movimenta estoque: monta, sem saída automática', () => {
  const { p } = comprarPneus(1, '300,00');
  const line = lig.purchaseLinks(1, admin, p.id).tire_lines[0];
  const out = lig.tiresFromReceiptLine(1, admin, line.id, { tires: [{ code: `SEMEST-${seq}` }] });
  const v = carro();
  const frotista = U(8, 'agent', 1, '["frota.editar"]');
  pn.mountTire(1, frotista, out.ids[0], { vehicle_id: v.id, position: 'te', km: 10000 });
  const t = db.prepare('SELECT * FROM fleet_tires WHERE id = ?').get(out.ids[0]);
  assert.equal(t.status, 'montado'); assert.equal(t.stock_movement_id, null);
  // e não conta pela aba pneus (o custo do pneu do estoque só entra pela saída do estoque)
  assert.equal(rent.profitability(1, { preset: '30', only: new Set([v.id]) }).list.find((x) => x.id === v.id).tires_cents, 0);
});

// ------------------------------------------------------------------ 4) frota → financeiro
test('venda do carro gera conta a receber só por pessoa com financeiro.editar, uma vez, sem placa e fora da receita', () => {
  const v = carro();
  db.prepare('UPDATE fleet_vehicles SET purchase_cents = 8000000, purchase_date = ? WHERE id = ?').run(day(-400), v.id);
  let d = desm.createDisposal(1, admin, { vehicle_id: v.id, reason: 'venda', asking: '60.000,00' });
  d = desm.addOffer(1, admin, d.id, { buyer_name: 'Comprador Teste', buyer_doc: CPF, amount: '58.000,00' });
  d = desm.decideOffer(1, admin, d.id, d.offers[0].id, 'aceitar', { confirm_cents: 5800000 });
  assert.throws(() => lig.createSaleReceivable(1, admin, d.id, { confirm_cents: 5800000 }), { code: 'SITUACAO' });
  d = desm.complete(1, admin, d.id, { confirm_cents: 5800000, date: day() });
  assert.throws(() => lig.createSaleReceivable(1, licita, d.id, { confirm_cents: 5800000 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => lig.createSaleReceivable(1, lion, d.id, { confirm_cents: 5800000 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => lig.createSaleReceivable(1, faturista, d.id, { confirm_cents: 1 }), { code: 'CONFIRMAR_VALOR' });
  assert.equal(lig.saleReceivable(1, faturista, d.id).can_create, true);
  const r = lig.createSaleReceivable(1, faturista, d.id, { confirm_cents: 5800000, due_date: day(10) });
  assert.ok(r.fin_entry.id);
  const e = db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(r.fin_entry.id);
  assert.equal(e.amount_cents, 5800000); assert.equal(e.doc, CPF); assert.equal(e.plate, null); assert.equal(e.source, 'frota_venda'); assert.equal(e.visible, 0);
  assert.throws(() => lig.createSaleReceivable(1, faturista, d.id, { confirm_cents: 5800000 }), { code: 'JA_LANCADA' });
  assert.equal(db.prepare("SELECT COUNT(*) FROM fin_entries WHERE source = 'frota_venda'").pluck().get(), 1);
  assert.ok(db.prepare('SELECT 1 FROM fleet_disposal_log WHERE disposal_id = ? AND text LIKE ?').get(d.id, '%Conta a receber%'));
  // mesmo que alguém ponha a placa, a rentabilidade não conta a venda como receita
  db.prepare('UPDATE fin_entries SET plate = ? WHERE id = ?').run(v.plate, e.id);
  const row = rent.profitability(1, { preset: '30' }).list.find((x) => x.id === v.id);
  assert.equal(row?.revenue_fin_cents || 0, 0);
  // a contabilidade não propõe essa conta como receita (a baixa do carro já reconhece a venda)
  assert.equal(contab.FIN_SOURCES.frota_venda, 'Venda de carro (Frota)');
  const prev = contab.generate(1, admin, { from: day(-1), to: day(1), dry: 1 });
  assert.ok(![...prev.proposals, ...prev.pending].some((p) => p.source_type === 'fin_lancamento' && p.source_id === e.id));
  const manual = fin.createEntry(1, admin, { audience: 'cliente', doc: CPF, description: 'Outra cobrança', amount: '10,00' });
  const prev2 = contab.generate(1, admin, { from: day(-1), to: day(1), dry: 1 });
  assert.ok([...prev2.proposals, ...prev2.pending].some((p) => p.source_type === 'fin_lancamento' && p.source_id === manual.id), 'a regra só exclui a venda do carro');
  // outra empresa
  assert.throws(() => lig.saleReceivable(2, outra, d.id), { code: 'NAO_ENCONTRADO' });
});

// ------------------------------------------------------------------ 5) jurídico ← multas
test('defesa/recurso da multa só com modelo do Jurídico que usa campos da multa; reaproveita o processo', () => {
  const v = carro();
  db.prepare('UPDATE fleet_vehicles SET renavam = ? WHERE id = ?').run('12345678901', v.id);
  const fine = multas.createFine(1, admin, { plate: v.plate, infraction_date: day(-5), ait: `AIT${seq}`, organ: 'DETRAN-MT', description: 'Avançar o sinal vermelho', amount: '293,47', code: '6050' });
  assert.throws(() => lig.fineLegal(1, atendente, fine.id), { code: 'SEM_PERMISSAO' });
  let x = lig.fineLegal(1, juridico, fine.id);
  assert.equal(x.templates.length, 0); assert.ok(x.note);
  const generic = jur.saveTemplate(1, juridico, null, { name: 'Procuração genérica', body: 'Outorgante {{empresa.razao}}, CNPJ {{empresa.cnpj}}, em {{data.hoje}}.' });
  const tpl = jur.saveTemplate(1, juridico, null, { name: 'Defesa prévia (modelo da empresa)', category: 'Trânsito', body: '<p>AIT {{multa.ait}} · placa {{multa.placa}} · {{multa.orgao}} · {{multa.descricao}} · {{multa.valor}} · Renavam {{multa.renavam}}</p>' });
  x = lig.fineLegal(1, juridico, fine.id);
  assert.deepEqual(x.templates.map((t) => t.id), [tpl.id]);
  assert.throws(() => lig.generateFineDefense(1, juridico, fine.id, { template_id: tpl.id }), { code: 'ETAPA_INVALIDA' });
  assert.throws(() => lig.generateFineDefense(1, juridico, fine.id, { template_id: generic.id, stage: 'defesa_previa' }), { code: 'MODELO_SEM_MULTA' });
  assert.throws(() => lig.generateFineDefense(1, U(9, 'agent', 1, '["juridico.ver"]'), fine.id, { template_id: tpl.id, stage: 'defesa_previa' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => lig.generateFineDefense(1, lion, fine.id, { template_id: tpl.id, stage: 'defesa_previa' }), { code: 'SEM_PERMISSAO' });
  const g1 = lig.generateFineDefense(1, juridico, fine.id, { template_id: tpl.id, stage: 'defesa_previa' });
  assert.equal(g1.created, true);
  const html = db.prepare('SELECT html FROM legal_generated WHERE id = ?').pluck().get(g1.generated_id);
  assert.match(html, new RegExp(`AIT ${fine.ait}`));
  assert.match(html, /DETRAN-MT/); assert.match(html, /Avançar o sinal vermelho/); assert.match(html, /293,47/); assert.match(html, /12345678901/);
  const kase = db.prepare('SELECT * FROM legal_cases WHERE id = ?').get(g1.case_id);
  assert.equal(kase.fine_id, fine.id); assert.equal(kase.kind, 'transito');
  // segunda etapa: mesmo processo, outro documento
  const g2 = lig.generateFineDefense(1, juridico, fine.id, { template_id: tpl.id, stage: 'recurso_jari' });
  assert.equal(g2.created, false); assert.equal(g2.case_id, g1.case_id);
  assert.equal(db.prepare('SELECT COUNT(*) FROM legal_cases WHERE fine_id = ?').pluck().get(fine.id), 1);
  assert.equal(g2.docs.length, 2);
  // outra empresa não vê a multa nem usa o modelo
  assert.throws(() => lig.fineLegal(2, outra, fine.id), { code: 'NAO_ENCONTRADO' });
  const f2 = multas.createFine(2, outra, { plate: carro(2).plate, infraction_date: day(-1), ait: `OUT${seq}` });
  assert.throws(() => lig.generateFineDefense(2, outra, f2.id, { template_id: tpl.id, stage: 'defesa_previa' }), { code: 'MODELO_OBRIGATORIO' });
});

// ------------------------------------------------------------------ permissões e HTTP
test('permissões: tudo é HUMAN_ONLY e o Lion não tem nenhuma das permissões usadas', async () => {
  const perms = await import('../src/core/permissions.js');
  for (const p of ['licitacoes.editar', 'faturamento.emitir', 'financeiro.editar', 'compras.solicitar', 'estoque.movimentar', 'juridico.gerenciar']) assert.ok(perms.HUMAN_ONLY.has(p), p);
  for (const p of ['licitacoes.editar', 'faturamento.emitir', 'financeiro.editar', 'compras.solicitar', 'frota.editar', 'frota.ver', 'estoque.movimentar', 'juridico.gerenciar']) assert.equal(perms.can(lion, p), false, p);
});

test('rotas HTTP: 403 sem permissão, 404 de outra empresa, 200 com permissão', async () => {
  const k = contrato();
  const v = carro();
  let r = await call(5, `/api/ligacoes/licitacoes/contratos/${k.id}/veiculos`, { method: 'POST', body: { vehicle_id: v.id } });
  assert.equal(r.status, 403);
  r = await call(7, `/api/ligacoes/licitacoes/contratos/${k.id}/veiculos`);
  assert.equal(r.status, 404);
  r = await call(2, `/api/ligacoes/licitacoes/contratos/${k.id}/veiculos`, { method: 'POST', body: { vehicle_id: v.id } });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).titular, 1);
  r = await call(2, '/api/ligacoes/licitacoes/veiculos');
  assert.ok((await r.json()).list.find((x) => x.id === v.id).in_contract);
  r = await call(5, `/api/ligacoes/frota/veiculos/${v.id}/contratos-publicos`);
  assert.equal(r.status, 200);
  r = await call(7, `/api/ligacoes/frota/veiculos/${v.id}/contratos-publicos`);
  assert.equal(r.status, 404);
  r = await call(2, `/api/ligacoes/licitacoes/contratos/${k.id}/faturas`);
  const j = await r.json();
  assert.equal(j.can_bill, false);
  r = await call(5, '/api/ligacoes/multas/999999/juridico');
  assert.equal(r.status, 403);
});
