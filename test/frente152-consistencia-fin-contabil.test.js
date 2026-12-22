// Frente 152 — auditoria final: CONSISTÊNCIA Financeiro ↔ Caixa ↔ Contabilidade ↔ BI.
// Monta um mês com cobranças, pagamentos, baixas com e sem conta, estorno, transferência, fatura e diferenças de valor
// na baixa (juros recebidos / desconto obtido), gera e lança os rascunhos contábeis e confere que os totais batem:
//   - saldo das contas do Caixa = saldo da conta contábil de bancos (mais as baixas sem conta, que caem na mesma conta);
//   - Clientes no balancete = a receber em aberto no Financeiro; Fornecedores = a pagar em aberto;
//   - receitas da DRE = receitas do BI (DRE mês a mês);
//   - débitos = créditos.
// E as correções da frente 152:
//   1) baixa SEM conta depois de estornar uma baixa COM conta virava nada na Contabilidade (a movimentação estornada
//      escondia a nova baixa);
//   2) baixa com valor diferente da cobrança (juros/multa recebidos ou desconto) deixava resto em Clientes/Fornecedores:
//      agora a diferença vai a uma conta própria do de-para (sem regra: receita/despesa padrão);
//   3) divergências novas: baixa sem conta já contabilizada que ganhou movimentação de caixa (dinheiro contado duas
//      vezes) e cobrança/pagamento com valor alterado depois de contabilizado.
// Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afastarDaViradaDoDia } from './apoio-relogio.js';

// 189: este arquivo calcula o mês/dia de "hoje" no começo e confere contra o que os módulos calculam depois; se o dia (e o
// mês) virasse no meio, os dois lados ficavam em meses diferentes. Na última meia hora do dia o relógio é atrasado 30 min.
afastarDaViradaDoDia();

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-152-'));

let db, ct, fin, caixa, fat, emp, bi;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const outra = U(6, 'admin', 2);
const lion = { type: 'lion' };
const hoje = new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const ini = `${hoje.slice(0, 7)}-01`;
const CPF = '529.982.247-25';
const CNPJF = '11.444.777/0001-61';
let banco, banco2, E = {};

const accId = (code, cid = 1) => db.prepare('SELECT id FROM acc_accounts WHERE company_id = ? AND code = ?').pluck().get(cid, code);
const saldo = (code) => ct.balancete(1, admin, { from: ini, to: hoje }).rows.find((x) => x.code === code)?.saldo_atual_cents ?? 0;
const gerarELancar = () => {
  const g = ct.generate(1, admin, { from: ini, to: hoje });
  if (g.ids.length) ct.postBatch(1, admin, { ids: g.ids });
  return g;
};
const cobr = (b) => fin.createEntry(1, admin, { audience: 'cliente', doc: CPF, name: 'Cliente 152', due_date: hoje, ...b });
const pagar = (b) => fin.createEntry(1, admin, { audience: 'fornecedor', doc: CNPJF, name: 'Oficina 152', due_date: hoje, ...b });

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  ct = await import('../src/contabilidade.js');
  fin = await import('../src/financeiro.js');
  caixa = await import('../src/caixa.js');
  fat = await import('../src/faturamento.js');
  emp = await import('../src/empresas.js');
  bi = await import('../src/bi-gerencial.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[1, 1], [6, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  emp.defaultEntity(1);
  ct.seedSuggested(1, admin);
  banco = caixa.createAccount(1, admin, { name: 'Banco 152', type: 'conta_corrente', opening_balance: '0', opening_date: ini });
  banco2 = caixa.createAccount(1, admin, { name: 'Aplicação 152', type: 'aplicacao', opening_balance: '0', opening_date: ini });
});

test('de-para: chaves novas das diferenças na baixa existem e o plano sugerido as preenche', () => {
  for (const k of ['baixa_juros_recebidos', 'baixa_descontos_concedidos', 'baixa_juros_pagos', 'baixa_descontos_obtidos']) assert.ok(ct.MAP_KEYS[k], k);
  const map = Object.fromEntries(ct.listMappings(1, admin).fixed.map((r) => [r.key, String(r.account_label || '').split(' ')[0]]));
  assert.equal(map.baixa_juros_recebidos, '3.3.01');
  assert.equal(map.baixa_descontos_concedidos, '3.2.02');
  assert.equal(map.baixa_juros_pagos, '5.3.01');
  assert.equal(map.baixa_descontos_obtidos, '3.3.01');
});

test('mês completo: Caixa, Clientes, Fornecedores, DRE e BI batem depois de gerar e lançar', () => {
  // S1 cobrança 100 recebida no banco
  E.s1 = cobr({ description: 'Locação S1', amount: '100,00' });
  caixa.payEntry(1, admin, E.s1.id, { account_id: banco.id, paid_at: hoje });
  // S2 cobrança 200 recebida com juros/multa (210)
  E.s2 = cobr({ description: 'Locação S2 em atraso', amount: '200,00' });
  caixa.payEntry(1, admin, E.s2.id, { account_id: banco.id, paid_at: hoje, paid: '210,00' });
  // S3 pagamento 300 pago com desconto (290)
  E.s3 = pagar({ description: 'Revisão S3', amount: '300,00' });
  caixa.payEntry(1, admin, E.s3.id, { account_id: banco.id, paid_at: hoje, paid: '290,00' });
  // S4 cobrança 80 recebida com desconto concedido (75)
  E.s4 = cobr({ description: 'Locação S4', amount: '80,00' });
  caixa.payEntry(1, admin, E.s4.id, { account_id: banco.id, paid_at: hoje, paid: '75,00' });
  // S5 pagamento 40 pago com juros (42)
  E.s5 = pagar({ description: 'Peças S5', amount: '40,00' });
  caixa.payEntry(1, admin, E.s5.id, { account_id: banco.id, paid_at: hoje, paid: '42,00' });
  // S6 cobrança 500 em aberto; S7 pagamento 120 em aberto
  E.s6 = cobr({ description: 'Mensalidade S6', amount: '500,00' });
  E.s7 = pagar({ description: 'Seguro S7', amount: '120,00' });
  // S8 movimentação avulsa sem cobrança e transferência entre contas (não é receita nem despesa)
  caixa.createMovement(1, admin, { account_id: banco.id, direction: 'entrada', amount: '1.000,00', description: 'Aporte avulso', date: hoje });
  caixa.transfer(1, admin, { from_account_id: banco.id, to_account_id: banco2.id, amount: '300,00', date: hoje });
  // S9 fatura emitida e paga sem conta (baixa sem conta) e outra em aberto
  const ent = emp.defaultEntity(1).id;
  E.f1 = fat.issueInvoice(1, admin, { entity_id: ent, customer_doc: CPF, customer_name: 'Cliente 152', due_date: hoje, items: [{ description: 'Locação fatura', qty: 1, unit: '250,00' }] });
  fat.markPaid(1, admin, E.f1.id, { paid_at: hoje });
  E.f2 = fat.issueInvoice(1, admin, { entity_id: ent, customer_doc: CPF, customer_name: 'Cliente 152', due_date: hoje, items: [{ description: 'Locação fatura 2', qty: 1, unit: '60,00' }] });

  const g = gerarELancar();
  assert.deepEqual(g.pending, [], JSON.stringify(g.pending.slice(0, 3)));
  assert.deepEqual(g.divergences, []);

  const bal = ct.balancete(1, admin, { from: ini, to: hoje });
  assert.equal(bal.totals.ok, true, 'débitos = créditos');
  // Caixa: banco + aplicação; a baixa sem conta da fatura (250) cai em 1.1.1.02 também (de-para sugerido)
  const caixaTotal = caixa.accountDetail(1, admin, banco.id).balance_all_cents + caixa.accountDetail(1, admin, banco2.id).balance_all_cents;
  const bancoContabil = saldo('1.1.1.02') + saldo('1.1.1.03') + saldo('1.1.1.09');
  assert.equal(bancoContabil, caixaTotal + 25000, `bancos contábil ${bancoContabil} × caixa ${caixaTotal} + baixa sem conta 25000`);
  assert.equal(saldo('1.1.1.09'), 0, 'transitória das transferências zerada');
  // Clientes e Fornecedores = em aberto no Financeiro (sem resto das diferenças de valor na baixa)
  const r = fin.summary(1);
  assert.equal(saldo('1.1.2.01'), r.a_receber_cents, `Clientes ${saldo('1.1.2.01')} × a receber ${r.a_receber_cents}`);
  assert.equal(-saldo('2.1.1.01'), r.a_pagar_cents, `Fornecedores ${saldo('2.1.1.01')} × a pagar ${r.a_pagar_cents}`); // saldo devedor positivo
  // diferenças (saldo devedor positivo): juros recebidos 10 + desconto obtido 10 em 3.3.01; desconto concedido 5 em 3.2.02; juros pagos 2 em 5.3.01
  assert.equal(saldo('3.3.01'), -2000); // receita: saldo credor
  assert.equal(saldo('3.2.02'), 500);
  assert.equal(saldo('5.3.01'), 200);
  // DRE = BI (mesma base)
  const dre = ct.dre(1, admin, { from: ini, to: hoje });
  const b = bi.dreMensal(1, { from: ini, to: hoje }, admin);
  assert.equal(b.kpis.find((k) => k.label === 'Receitas').value, dre.receitas_cents, 'BI × DRE (receitas)');
  assert.equal(b.kpis.find((k) => k.label === 'Resultado do período').value, dre.resultado_cents, 'BI × DRE (resultado)');
  // idempotente: gerar de novo não cria nada
  assert.equal(ct.generate(1, admin, { from: ini, to: hoje }).created, 0);
});

test('estorno da baixa com juros desfaz as três partidas; regra vazia cai na receita padrão', () => {
  const mov = db.prepare("SELECT id FROM fin_movements WHERE fin_entry_id = ? AND kind = 'baixa'").pluck().get(E.s2.id);
  caixa.reverseMovement(1, admin, mov, { reason: 'Pix devolvido ao cliente' });
  const antes = saldo('3.3.01');
  gerarELancar();
  assert.equal(saldo('3.3.01'), antes + 1000, 'juros recebidos estornados');
  assert.equal(saldo('1.1.2.01'), fin.summary(1).a_receber_cents, 'Clientes volta a ter a S2 inteira');
  // empresa que semeou o plano antes da 152: regra nova vazia → receita padrão (3.3.02), nada fica pendente
  ct.setMapping(1, admin, { key: 'baixa_juros_recebidos', account_id: '' });
  const r0 = saldo('3.3.02');
  const x = cobr({ description: 'Locação com multa', amount: '100,00' });
  caixa.payEntry(1, admin, x.id, { account_id: banco.id, paid_at: hoje, paid: '103,00' });
  const g = gerarELancar();
  assert.deepEqual(g.pending, []);
  assert.equal(saldo('3.3.02'), r0 - 10300, 'cobrança manual (100, receita padrão) + juros 3 na receita padrão');
  assert.equal(saldo('1.1.2.01'), fin.summary(1).a_receber_cents);
  ct.setMapping(1, admin, { key: 'baixa_juros_recebidos', account_id: accId('3.3.01') });
});

test('estorno no Caixa e nova baixa SEM conta: a nova baixa entra na Contabilidade (antes sumia)', () => {
  E.e1 = cobr({ description: 'Locação E1', amount: '70,00' });
  const p = caixa.payEntry(1, admin, E.e1.id, { account_id: banco.id, paid_at: hoje });
  gerarELancar();
  caixa.reverseMovement(1, admin, p.movement.id, { reason: 'Pix devolvido pelo banco' });
  assert.equal(fin.getEntry(1, E.e1.id).status, 'aberto');
  fin.updateEntry(1, admin, E.e1.id, { status: 'pago', paid_at: hoje }); // recebido em dinheiro, sem escolher conta
  const g = gerarELancar();
  assert.ok(g.proposals.some((x) => x.source_type === 'fin_baixa' && x.source_id === E.e1.id), 'a baixa sem conta virou rascunho');
  assert.equal(saldo('1.1.2.01'), fin.summary(1).a_receber_cents, 'Clientes continua batendo com o a receber');
});

test('divergência: baixa sem conta já contabilizada que depois ganhou movimentação de caixa (dinheiro em dobro)', () => {
  E.d1 = cobr({ description: 'Locação D1', amount: '90,00' });
  fin.updateEntry(1, admin, E.d1.id, { status: 'pago', paid_at: hoje });
  gerarELancar();
  fin.updateEntry(1, admin, E.d1.id, { status: 'aberto' });
  caixa.payEntry(1, admin, E.d1.id, { account_id: banco.id, paid_at: hoje });
  const g = ct.generate(1, admin, { from: ini, to: hoje, dry: 1 });
  const d = g.divergences.find((x) => /baixa sem conta/i.test(x.reason));
  assert.ok(d, JSON.stringify(g.divergences));
  assert.match(d.action, /Estorne/);
});

test('divergência: valor da cobrança alterado depois de contabilizado; baixa parcial (114) não é divergência', () => {
  E.v1 = cobr({ description: 'Avaria V1', amount: '150,00' });
  E.v2 = cobr({ description: 'Avaria V2', amount: '150,00' });
  gerarELancar();
  fin.updateEntry(1, admin, E.v1.id, { amount: '120,00' });
  const rot = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'fin_recurring'").get();
  assert.ok(rot);
  return import('../src/fin-rotinas.js').then((R) => {
    R.partialPay(1, admin, E.v2.id, { paid: '50,00', paid_at: hoje });
    const g = ct.generate(1, admin, { from: ini, to: hoje, dry: 1 });
    const ds = g.divergences.filter((x) => /valor/i.test(x.reason));
    assert.equal(ds.length, 1, JSON.stringify(g.divergences));
    assert.match(ds[0].history, /V1/);
    assert.match(ds[0].reason, /150,00/);
  });
});

test('segurança: o Lion não gera nem lança; outra empresa não vê os lançamentos', () => {
  assert.throws(() => ct.generate(1, lion, {}), { code: 'SEM_PERMISSAO' });
  assert.throws(() => ct.postBatch(1, lion, { ids: [1] }), { code: 'SEM_PERMISSAO' });
  emp.defaultEntity(2);
  const g = ct.generate(2, outra, { from: ini, to: hoje, dry: 1 });
  assert.equal(g.proposals.length, 0);
  assert.equal(ct.listEntries(2, outra, { from: ini, to: hoje }).list?.length ?? ct.listEntries(2, outra, { from: ini, to: hoje }).length, 0);
});

test('tela: caixa de seleção da barra de filtros do Financeiro não estica no celular (Fluxo de caixa › vencidos)', () => {
  const css = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'public', 'css', 'financeiro.css'), 'utf8');
  assert.match(css, /\.fin-ux \.ds-toolbar > label > input\[type=checkbox\] \{ width: auto; flex: none; \}/);
  assert.match(css, /\.fin-ux \.ds-toolbar > label:has\(> input\[type=checkbox\]\) \{ flex-basis: 100%;/);
});

test('tela: na DRE o "Resultado do período" fica na coluna de valores (alinhado como o resultado bruto)', () => {
  const js = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'public', 'contabilidade.js'), 'utf8');
  assert.match(js, /= Resultado do período<\/b><\/td><td class="ds-num">/);
});
