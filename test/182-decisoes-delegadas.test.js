// Frente 182 — decisões delegadas de 22/12/2026, segunda rodada (docs/DECISOES-2026-12-21.md § 9). Dados FICTÍCIOS, sem rede.
//  1. Tarifa Acordo com DIÁRIA FIXA passa pela alçada de desconto (tabela − fixa, em %); sem tabela, só o administrador.
//  2. CRÉDITO AVULSO do fechamento do RAC soma ao desconto para a alçada.
//  3. "Em débito automático" e "dias de atraso" do cliente: só com crm.desbloquear, com motivo e auditoria.
//  4. Fatura do contrato master CANCELADA no Faturamento reabre o ciclo ("a faturar"), sem gerar fatura nova.
//  5. Alienação: desfazer quitação (administrador, motivo, conta não paga); valor vazio recusado; quitado com parcela
//     aberta continua no endividamento.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-182-dec-'));

let db, crm, rac, fech, fat, FC, S, f, AL, B, fin, R, PR, server, base, entity, cust, catId, modelId, semTabelaId;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const gerente = U(2, 'agent', 1, '["crm.ver","crm.editar","credito.analisar","precos.acordos","frota.alienacao","faturamento.ver","faturamento.emitir"]');
const financeiro = U(3, 'agent', 1, '["financeiro.ver","financeiro.editar","financeiro.aprovar_rascunhos","frota.alienacao"]');
const atendente = U(4); // padrão: crm.ver / crm.editar
const lion = { type: 'lion' };
const CNPJ_SAL = '11222333000181';
const CNPJ_CLI = '11444777000161';
const now = () => Math.floor(Date.now() / 1000);
const segunda = (diasMin) => { const d = new Date(Date.now() + diasMin * 86400000); while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
const auditoria = (action) => db.prepare('SELECT COUNT(*) FROM audit_log WHERE action = ?').pluck().get(action);

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  crm = await import('../src/crm/customers.js');
  rac = await import('../src/rent/rac-locavia.js');
  fech = await import('../src/rent/fechamento.js');
  fat = await import('../src/faturamento.js');
  FC = await import('../src/faturamento-completo.js');
  S = await import('../src/fleet-master/store.js');
  f = await import('../src/frota/store.js');
  AL = await import('../src/frota/alienacao.js');
  B = await import('../src/frota/p170-base.js');
  fin = await import('../src/financeiro.js');
  R = await import('../src/crm/routes.js');
  PR = await import('../src/frota/p170-routes.js');
  await S.loadFrota();
  for (const a of [admin, gerente, financeiro, atendente]) db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, 1, ?)").run(a.user.id, a.user.name, `u182d${a.user.id}`, a.user.role, a.user.permissions);
  const t = now();
  db.prepare('UPDATE legal_entities SET is_default = 0 WHERE company_id = 1').run();
  entity = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'SAL Ficticia Ltda', 'SAL', ?, 1, 1, ?, ?)").run(CNPJ_SAL, t, t).lastInsertRowid);
  db.prepare('UPDATE vehicle_categories SET active = 0 WHERE company_id = 1').run(); // só as diárias fictícias deste teste entram na comparação
  db.prepare('UPDATE vehicle_models SET active = 0 WHERE company_id = 1').run();
  catId = Number(db.prepare("INSERT INTO vehicle_categories (company_id, code, name, daily_cents) VALUES (1, 'T182', 'Econômico 182', 20000)").run().lastInsertRowid);
  modelId = Number(db.prepare("INSERT INTO vehicle_models (company_id, category_id, brand, model, units, daily_cents, created_at, updated_at) VALUES (1, ?, 'Fiat', 'Mobi', 3, 15000, ?, ?)").run(catId, t, t).lastInsertRowid);
  const catSem = Number(db.prepare("INSERT INTO vehicle_categories (company_id, code, name) VALUES (1, 'S182', 'Sem preço 182')").run().lastInsertRowid);
  semTabelaId = Number(db.prepare("INSERT INTO vehicle_models (company_id, category_id, brand, model, units, created_at, updated_at) VALUES (1, ?, 'Fiat', 'Sem Preço', 1, ?, ?)").run(catSem, t, t).lastInsertRowid);
  cust = crm.createCustomer(1, admin, { name: 'Cliente 182', doc: '52998224725', phone: '65999990182' });
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: gerente.user, 3: financeiro.user, 4: atendente.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/crm', R.crmRouter({ auth }));
  app.use('/api/frota-patrimonio', PR.frotaPatrimonioRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = async (user, method, url, body) => { const res = await fetch(base + url, { method, headers: { 'x-user': String(user), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: res.status, body: await res.json().catch(() => ({})) }; };

// ============================================================================ 1
test('182/1: Tarifa Acordo com diária fixa passa pela alçada (tabela − fixa); sem tabela para comparar, só o administrador', () => {
  const acordo = (actor, extra) => rac.saveAgreement(1, actor, null, { customer_id: cust.id, mode: 'diaria', start_date: '2027-01-01', ...extra });
  assert.equal(rac.tableDailyFor(1, { modelId }), 15000);
  assert.equal(rac.tableDailyFor(1, { categoryId: catId }), 20000, 'categoria: a maior diária de tabela alcançada');
  assert.equal(rac.tableDailyFor(1, { modelId: semTabelaId }), null);
  // R$ 135,00 sobre R$ 150,00 = 10%: dentro da alçada base; R$ 134,00 = 10,67%: acima
  assert.equal(acordo(gerente, { model_id: modelId, identifier: 'FIXA-10', daily: '135,00' }).daily_cents, 13500);
  assert.throws(() => acordo(gerente, { model_id: modelId, identifier: 'FIXA-11', daily: '134,00' }), (e) => e.code === 'DESCONTO_ACIMA_DO_LIMITE' && e.status === 403 && /alçada/.test(e.message));
  // diária fixa igual ou acima da tabela não é desconto
  assert.equal(acordo(gerente, { model_id: modelId, identifier: 'FIXA-ACIMA', daily: '160,00' }).daily_cents, 16000);
  // categoria: compara com a maior diária de tabela (R$ 200,00): R$ 170,00 = 15% → recusa; R$ 180,00 = 10% → grava
  assert.throws(() => acordo(gerente, { category_id: catId, identifier: 'CAT-15', daily: '170,00' }), (e) => e.code === 'DESCONTO_ACIMA_DO_LIMITE');
  acordo(gerente, { category_id: catId, identifier: 'CAT-10', daily: '180,00' });
  // sem diária de tabela para comparar: só o administrador
  assert.throws(() => acordo(gerente, { model_id: semTabelaId, identifier: 'SEM-TAB', daily: '90,00' }), (e) => e.code === 'SEM_DIARIA_DE_TABELA' && e.status === 403 && /administrador/.test(e.message));
  assert.equal(acordo(admin, { model_id: semTabelaId, identifier: 'SEM-TAB', daily: '90,00' }).daily_cents, 9000);
  // administrador grava acima da alçada (auditado); alterar um acordo também confere; o Lion nunca
  const n = auditoria('descontos.acima_alcada');
  const a = acordo(admin, { model_id: modelId, identifier: 'FIXA-ADM', daily: '100,00' });
  assert.equal(auditoria('descontos.acima_alcada'), n + 1);
  assert.throws(() => rac.saveAgreement(1, gerente, a.id, { description: 'mesmo valor, outra pessoa' }), (e) => e.code === 'DESCONTO_ACIMA_DO_LIMITE');
  assert.throws(() => acordo(lion, { model_id: modelId, identifier: 'LION', daily: '135,00' }), /Lion nunca/);
  // grupo com alçada maior passa (mesma alçada do desconto percentual)
  db.prepare("UPDATE users SET perm_profile = 'Gerentes 182' WHERE id = 2").run();
  rac.saveDiscountLimit(1, admin, { profile_name: 'Gerentes 182', max_pct: 15 });
  assert.equal(acordo(gerente, { model_id: modelId, identifier: 'FIXA-15', daily: '127,50' }).daily_cents, 12750);
  rac.saveDiscountLimit(1, admin, { profile_name: 'Gerentes 182', max_pct: '' });
  db.prepare('UPDATE users SET perm_profile = NULL WHERE id = 2').run();
});

// ============================================================================ 2
test('182/2: crédito avulso no fechamento soma ao desconto para a alçada', () => {
  const run = (actor, p) => fech.confirmClosingHooks.forEach((h) => h(1, actor, p));
  const fechamento = (corte, credito, kind = 'credito') => ({ lines: [
    { key: 'km_excedente', kind: 'cobranca', suggested_cents: 10000, amount_cents: 10000 - corte },
    ...(credito ? [{ key: 'avulso:0', kind, label: 'Cortesia', suggested_cents: credito, amount_cents: credito, manual: true }] : []),
  ] });
  run(gerente, fechamento(0, 1000)); // crédito avulso de 10%: dentro da alçada
  assert.throws(() => run(gerente, fechamento(0, 1200)), (e) => e.code === 'DESCONTO_ACIMA_DO_LIMITE', 'crédito avulso de 12% sozinho passa da alçada');
  assert.throws(() => run(gerente, fechamento(600, 600)), (e) => e.code === 'DESCONTO_ACIMA_DO_LIMITE', '6% de redução + 6% de crédito avulso = 12%');
  run(gerente, fechamento(500, 500)); // 5% + 5% = 10%
  run(gerente, fechamento(0, 5000, 'cobranca')); // cobrança avulsa não é desconto
  // crédito calculado pelo sistema (ex.: devolução antecipada) não é crédito avulso
  run(gerente, { lines: [{ key: 'km_excedente', kind: 'cobranca', suggested_cents: 10000, amount_cents: 10000 }, { key: 'credito_antecipada', kind: 'credito', suggested_cents: 5000, amount_cents: 5000 }] });
  // crédito avulso sem cobrança sugerida para comparar: só acima da alçada (administrador)
  assert.throws(() => run(gerente, { lines: [{ key: 'avulso:0', kind: 'credito', suggested_cents: 3000, amount_cents: 3000, manual: true }] }), (e) => e.code === 'DESCONTO_ACIMA_DO_LIMITE');
  const n = auditoria('descontos.acima_alcada');
  run(admin, fechamento(0, 5000));
  assert.equal(auditoria('descontos.acima_alcada'), n + 1, 'administrador confirma acima, com auditoria');
  assert.throws(() => run(lion, fechamento(0, 500)), /Lion/);
});

// ============================================================================ 3
test('182/3: débito automático e dias de atraso do cliente — só com crm.desbloquear, com motivo e auditoria', async () => {
  // quem tem só crm.editar: 403 em português ao mudar os dois campos; os demais campos seguem editáveis
  let r = await call(4, 'PUT', `/api/crm/customers/${cust.id}`, { debt_days: 90 });
  assert.equal(r.status, 403, JSON.stringify(r.body));
  assert.match(r.body.error, /administrador/);
  r = await call(4, 'PUT', `/api/crm/customers/${cust.id}`, { auto_debt: '0' });
  assert.equal(r.status, 403);
  r = await call(4, 'PUT', `/api/crm/customers/${cust.id}`, { city: 'Cuiabá', auto_debt: '', debt_days: '' });
  assert.equal(r.status, 200, 'a tela manda os dois campos vazios (sem mudança): grava os demais');
  assert.equal(r.body.city, 'Cuiabá');
  assert.equal(r.body.auto_debt, null, 'vazio = regra da empresa (não vira "não")');
  assert.equal(r.body.debt_days, null);
  // quem tem análise de crédito mas não desbloqueia também não muda
  assert.throws(() => crm.updateCustomer(1, gerente, cust.id, { debt_days: 30 }), (e) => e.status === 403);
  // administrador: exige o motivo; com motivo grava e audita
  r = await call(1, 'PUT', `/api/crm/customers/${cust.id}`, { debt_days: 30, auto_debt: '0' });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'JUSTIFICATIVA_OBRIGATORIA');
  assert.equal(db.prepare('SELECT debt_days FROM customers WHERE id = ?').pluck().get(cust.id), null, 'sem motivo nada muda');
  const n = auditoria('crm.regra_debito_alterada');
  r = await call(1, 'PUT', `/api/crm/customers/${cust.id}`, { debt_days: 30, auto_debt: '0', debt_reason: 'Cliente com contrato de pagamento em 30 dias' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.debt_days, 30);
  assert.equal(r.body.auto_debt, 0);
  assert.equal(auditoria('crm.regra_debito_alterada'), n + 1);
  const det = JSON.parse(db.prepare("SELECT detail FROM audit_log WHERE action = 'crm.regra_debito_alterada' ORDER BY id DESC LIMIT 1").pluck().get() || '{}');
  assert.deepEqual(det.para, { auto_debt: 0, debt_days: 30 });
  assert.match(det.motivo, /30 dias/);
  // com os valores iguais aos gravados, quem só edita continua gravando o resto
  r = await call(4, 'PUT', `/api/crm/customers/${cust.id}`, { notes: 'observação', auto_debt: '0', debt_days: '30' });
  assert.equal(r.status, 200);
  assert.equal(r.body.debt_days, 30);
  // cadastro novo: também não nasce com a regra mudada por quem só edita; o Lion nunca
  r = await call(4, 'POST', '/api/crm/customers', { name: 'Novo 182', doc: '11144477735', debt_days: 365 });
  assert.equal(r.status, 403);
  assert.equal(db.prepare("SELECT COUNT(*) FROM customers WHERE name = 'Novo 182'").pluck().get(), 0);
  assert.throws(() => crm.updateCustomer(1, lion, cust.id, { debt_days: 1, debt_reason: 'pedido do Lion' }), (e) => e.status === 403 && /Lion/.test(e.message));
});

// ============================================================================ 4
let numero = 9300;
function ciclo(plate) {
  f.createVehicle(1, admin, { plate, brand: 'Fiat', model: 'Strada', km: 5000 });
  const m = S.createMaster(1, admin, { number: ++numero, entity_id: entity, kind: 'fleet', customer_name: 'Empresa Cliente Ficticia', customer_doc: CNPJ_CLI, renewal_type: 'mes_cheio' });
  S.addChild(1, admin, 'itens', m.id, { model_name: 'Fiat Strada', qty: 1, period_cents: 300000, km_cents: 0, franchise_km: 0, pickup_location: 'Matriz' });
  const item = S.masterDetail(1, admin, m.id).itens[0];
  S.addChild(1, admin, 'veiculos', item.id, { plate });
  const c = S.generateContracts(1, admin, m.id, { start_at: '2026-06-01T10:00', vehicles: S.masterDetail(1, admin, m.id).itens[0].vehicles.map((x) => x.id) }).created[0];
  S.calculate(1, admin, { contracts: [c] });
  S.closeCycle(1, admin, { contracts: [c] });
  return { m, c };
}
const emitir = (c) => {
  const dr = S.createDrafts(1, admin, { contracts: [c], issue_date: segunda(20) }).drafts[0];
  const sent = S.sendToBilling168(1, admin, dr.id);
  const inv = FC.emitDraft(1, admin, sent.draft168.id);
  return { dr, invoiceId: db.prepare('SELECT invoice_id FROM fm_billings WHERE id = ?').pluck().get(dr.id), inv };
};

test('182/4: fatura do master cancelada no Faturamento reabre o ciclo ("a faturar"), com auditoria e sem fatura nova', () => {
  const { m, c } = ciclo('DEC4A82');
  const { dr, invoiceId } = emitir(c);
  assert.ok(invoiceId);
  assert.equal(db.prepare('SELECT status FROM fm_contracts WHERE id = ?').pluck().get(c), 'faturado');
  const seguinte = db.prepare('SELECT renewed_to_id FROM fm_contracts WHERE id = ?').pluck().get(c);
  assert.ok(seguinte, 'a renovação abriu o ciclo seguinte');
  const faturas = db.prepare('SELECT COUNT(*) FROM invoices WHERE company_id = 1').pluck().get();
  const rascunhos = db.prepare('SELECT COUNT(*) FROM fm_billings WHERE master_id = ?').pluck().get(m.id);

  assert.throws(() => fat.cancelInvoice(1, lion, invoiceId, 'pedido do Lion'), (e) => e.status === 403 || /pessoa|Lion|funcion/i.test(e.message));
  fat.cancelInvoice(1, gerente, invoiceId, 'Valor contestado pelo cliente');
  const ct = db.prepare('SELECT status, invoiced_at, billing_id, cycle_closed_at, renewed_to_id FROM fm_contracts WHERE id = ?').get(c);
  assert.equal(ct.status, 'aberto', 'o ciclo volta para "a faturar" (aberto, com o ciclo fechado)');
  assert.equal(ct.invoiced_at, null);
  assert.equal(ct.billing_id, null);
  assert.ok(ct.cycle_closed_at);
  assert.equal(ct.renewed_to_id, seguinte, 'o ciclo seguinte continua como está');
  const b = db.prepare('SELECT status, discard_reason FROM fm_billings WHERE id = ?').get(dr.id);
  assert.equal(b.status, 'descartada');
  assert.match(b.discard_reason, /cancelada no Faturamento: Valor contestado/);
  assert.equal(auditoria('fleet.ciclo_reaberto_fatura_cancelada'), 1);
  assert.ok(db.prepare("SELECT 1 FROM fm_history WHERE master_id = ? AND action = 'ciclo_reaberto'").get(m.id));
  assert.equal(db.prepare('SELECT COUNT(*) FROM invoices WHERE company_id = 1').pluck().get(), faturas, 'nenhuma fatura nova');
  assert.equal(db.prepare('SELECT COUNT(*) FROM fm_billings WHERE master_id = ?').pluck().get(m.id), rascunhos, 'nenhum rascunho novo gerado sozinho');
  assert.equal(db.prepare("SELECT COUNT(*) FROM invoice_drafts WHERE company_id = 1 AND status = 'rascunho'").pluck().get(), 0, 'nenhum rascunho novo no Faturamento');

  // faturar de novo é ato de uma pessoa: gera o rascunho, emite, e o ciclo seguinte NÃO é aberto em dobro
  const de = emitir(c);
  assert.equal(db.prepare('SELECT status FROM fm_contracts WHERE id = ?').pluck().get(c), 'faturado');
  assert.equal(db.prepare('SELECT status FROM fm_billings WHERE id = ?').pluck().get(de.dr.id), 'emitida');
  assert.equal(db.prepare('SELECT COUNT(*) FROM fm_contracts WHERE master_id = ?').pluck().get(m.id), 2, 'continua um só ciclo seguinte');
  assert.equal(db.prepare('SELECT renewed_to_id FROM fm_contracts WHERE id = ?').pluck().get(c), seguinte);
});

test('182/4: substituir a fatura do master NÃO reabre o ciclo (a nova herda o vínculo)', async () => {
  const F174 = await import('../src/faturamento-174.js');
  const { c } = ciclo('DEC4B82');
  const { dr, invoiceId } = emitir(c);
  const n = auditoria('fleet.ciclo_reaberto_fatura_cancelada');
  const nova = F174.replaceInvoice(1, admin, invoiceId, { reason: 'Correção das observações da fatura', notes: 'Observação corrigida' });
  assert.equal(auditoria('fleet.ciclo_reaberto_fatura_cancelada'), n, 'substituição não reabre');
  assert.equal(db.prepare('SELECT status FROM fm_billings WHERE id = ?').pluck().get(dr.id), 'emitida');
  assert.equal(db.prepare('SELECT status FROM fm_contracts WHERE id = ?').pluck().get(c), 'faturado');
  assert.equal(db.prepare('SELECT invoice_id FROM fm_billings WHERE id = ?').pluck().get(dr.id), nova.id ?? nova.invoice?.id ?? db.prepare('SELECT MAX(id) FROM invoices').pluck().get());
});

// ============================================================================ 5
let seq = 0;
function contratoAlienacao(numeroCt) {
  seq += 1;
  const tp = AL.saveType(1, admin, null, { name: `CDC 182 ${seq}`, nature_principal: 'Financiamento de veículos', nature_interest: 'Juros de financiamento' });
  const v = f.createVehicle(1, admin, { plate: `ALN${seq}A82`, brand: 'Fiat', model: 'Argo', km: 10000 });
  const c = AL.createContract(1, admin, { type_id: tp.id, number: numeroCt, amortization: 'price', supplier_doc: CNPJ_SAL, supplier_name: 'Banco Ficticio', n_installments: 6, first_due: '2027-01-10',
    start_date: '2026-12-10', payment_method: 'boleto', rate: '1', vehicles: [{ vehicle_id: v.id, value: '60000' }] });
  return AL.generatePayments(1, admin, c.id);
}

test('182/5: quitação com valor vazio é recusada (400); "0" digitado continua valendo', async () => {
  const c = contratoAlienacao('CT-182-A');
  for (const value of ['', '   ', null, undefined]) assert.throws(() => AL.payoff(1, admin, c.id, { date: '2027-03-01', value }), (e) => e.code === 'VALOR_OBRIGATORIO' && (e.status || 400) === 400);
  const r = await call(1, 'POST', `/api/frota-patrimonio/alienacao/${c.id}/quitar`, { date: '2027-03-01' });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /valor de quitação/);
  assert.equal(db.prepare('SELECT status FROM p170_alien_contracts WHERE id = ?').pluck().get(c.id), 'pagamento_gerado');
  assert.equal(AL.payoff(1, admin, c.id, { date: '2027-03-01', value: '0' }).status, 'quitado');
});

test('182/5: desfazer quitação — só administrador, com motivo, enquanto a conta da quitação não estiver paga', async () => {
  const c = contratoAlienacao('CT-182-B');
  const aprovada = B.approveDrafts(1, financeiro, [c.drafts[0].id]).approved[0]; // 1ª parcela já lançada no Financeiro
  const q = AL.payoff(1, admin, c.id, { date: '2027-03-01', value: '50.000,00' });
  assert.equal(q.status, 'quitado');
  const quit = q.drafts.find((d) => d.label === 'Quitação');
  // endividamento: quitado com parcela ainda aberta no Financeiro continua aparecendo
  let rel = AL.debtReport(1, admin);
  const linha = rel.rows.find((x) => x.id === c.id);
  assert.ok(linha, 'contrato quitado com parcela aberta continua no relatório');
  assert.equal(linha.status, 'quitado');
  assert.ok(linha.em_aberto_cents > 0);
  // quem não é administrador (mesmo com a permissão de alienação), sem motivo e o Lion: recusados
  const r403 = await call(3, 'POST', `/api/frota-patrimonio/alienacao/${c.id}/desfazer-quitacao`, { reason: 'engano na quitação' });
  assert.equal(r403.status, 403);
  assert.match(r403.body.error, /administrador/);
  assert.throws(() => AL.undoPayoff(1, lion, c.id, { reason: 'pedido do Lion' }), (e) => e.status === 403 && /Lion/.test(e.message));
  assert.throws(() => AL.undoPayoff(1, admin, c.id, {}), (e) => e.code === 'SEM_MOTIVO');
  assert.throws(() => AL.undoPayoff(1, admin, c.id, { reason: 'x' }), (e) => e.code === 'SEM_MOTIVO');
  // conta da quitação aprovada e em aberto: desfazer cancela a conta, restaura os rascunhos e audita
  const conta = B.approveDrafts(1, financeiro, [quit.id]).approved[0];
  assert.equal(db.prepare('SELECT status FROM fin_entries WHERE id = ?').pluck().get(conta.fin_entry_id), 'aberto');
  const r = await call(1, 'POST', `/api/frota-patrimonio/alienacao/${c.id}/desfazer-quitacao`, { reason: 'Banco não confirmou a quitação' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, 'pagamento_gerado');
  assert.equal(r.body.payoff_cents, null);
  assert.equal(db.prepare('SELECT status FROM fin_entries WHERE id = ?').pluck().get(conta.fin_entry_id), 'cancelado', 'a conta em aberto da quitação é cancelada');
  assert.equal(db.prepare('SELECT status FROM fin_entries WHERE id = ?').pluck().get(aprovada.fin_entry_id), 'aberto', 'a parcela que já existia não é tocada');
  assert.equal(r.body.drafts.filter((d) => d.status === 'rascunho').length, 5, 'as 5 parcelas descartadas pela quitação voltam a aguardar aprovação');
  assert.equal(auditoria('alienacao.quitacao_desfeita'), 1);
  assert.match(db.prepare('SELECT body FROM p170_alien_log WHERE contract_id = ? ORDER BY id DESC LIMIT 1').pluck().get(c.id), /Quitação desfeita/);
  assert.throws(() => AL.undoPayoff(1, admin, c.id, { reason: 'de novo' }), (e) => e.status === 409, 'contrato que não está quitado');
  // quita de novo, a conta é PAGA: não se desfaz mais
  const q2 = AL.payoff(1, admin, c.id, { date: '2027-04-01', value: '48.000,00' });
  const quit2 = q2.drafts.find((d) => d.label === 'Quitação' && d.status === 'rascunho');
  const conta2 = B.approveDrafts(1, financeiro, [quit2.id]).approved[0];
  fin.updateEntry(1, financeiro, conta2.fin_entry_id, { status: 'pago' });
  assert.throws(() => AL.undoPayoff(1, admin, c.id, { reason: 'Tentativa depois de paga' }), (e) => e.code === 'QUITACAO_PAGA' && e.status === 409);
  assert.equal(db.prepare('SELECT status FROM p170_alien_contracts WHERE id = ?').pluck().get(c.id), 'quitado');
  // endividamento: quitado sem nada aberto no Financeiro não aparece; o que tem parcela aberta, aparece
  fin.updateEntry(1, financeiro, aprovada.fin_entry_id, { status: 'cancelado' });
  rel = AL.debtReport(1, admin);
  assert.equal(rel.rows.some((x) => x.id === c.id), false, 'quitado sem parcela aberta sai do endividamento');
});

test('182/5: desfazer quitação com a conta ainda em rascunho descarta o rascunho e o contrato volta a aberto quando não há parcelas', () => {
  seq += 1;
  const tp = AL.saveType(1, admin, null, { name: `CDC 182 ${seq}`, nature_principal: 'Financiamento de veículos', nature_interest: 'Juros de financiamento' });
  const v = f.createVehicle(1, admin, { plate: `ALN${seq}A82`, brand: 'Fiat', model: 'Argo', km: 10000 });
  const c = AL.createContract(1, admin, { type_id: tp.id, number: 'CT-182-C', amortization: 'price', supplier_doc: CNPJ_SAL, supplier_name: 'Banco Ficticio', n_installments: 6, first_due: '2027-01-10', payment_method: 'boleto', rate: '1', vehicles: [{ vehicle_id: v.id, value: '60000' }] });
  AL.payoff(1, admin, c.id, { date: '2027-03-01', value: '55000' });
  const d = AL.undoPayoff(1, admin, c.id, { reason: 'Quitação lançada no contrato errado' });
  assert.equal(d.status, 'aberto');
  assert.equal(d.drafts.filter((x) => x.status !== 'descartado').length, 0, 'o rascunho da quitação foi descartado');
  assert.equal(db.prepare("SELECT COUNT(*) FROM fin_entries WHERE source = 'p170_alienacao' AND description LIKE '%CT-182-C%'").pluck().get(), 0);
});
