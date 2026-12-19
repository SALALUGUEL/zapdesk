// Teste de ponta a ponta (homologação interna) — Fluxo 2: Faturamento → Financeiro → Contabilidade, com o servidor de
// verdade e só HTTP com cookie de sessão. Locação fechada → fatura numerada por CNPJ (sequência própria de cada CNPJ),
// fatura do fechamento ligada à conta a receber que o fechamento já criou (sem duplicar), recibo com numeração separada,
// baixa inteira e baixa parcial (114), conciliação do extrato, rascunhos contábeis gerados e lançados por uma pessoa,
// DRE e balancete batendo com os valores (nada contado em dobro). Lion, atendente e outra empresa recusados.
// Gateway, NFS-e e WhatsApp ficam desligados (sem credencial). Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { subir, ok, negado, nowS, isoDay, locacaoFechada, modulosNoMesmoBanco, LION } from './e2e-servidor.js';

let S, adm, gerente, fat, contador, atendente, outra, L = {}, E = {};
const hoje = isoDay(nowS());
const mes = hoje.slice(0, 7);
const lanc = async (q = '') => (ok(await S.get(`/api/financeiro/lancamentos?status=&audience=cliente${q}`, fat)).list);

before(async () => {
  S = await subir('e2e-fat');
  S.empresa(2, 'Outra Locadora');
  S.user('gerente', { perms: ['reservas.ver', 'reservas.criar', 'reservas.aprovar', 'contratos.ver', 'contratos.emitir', 'crm.ver', 'crm.editar', 'frota.ver', 'frota.editar', 'financeiro.ver', 'financeiro.editar', 'locacoes.fechar'] });
  S.user('faturista', { perms: ['faturamento.ver', 'faturamento.emitir', 'financeiro.ver', 'financeiro.editar'] });
  S.user('contador', { perms: ['contabil.ver', 'contabil.lancar', 'financeiro.ver'] });
  S.user('atendente', { perms: ['reservas.ver', 'financeiro.ver', 'faturamento.ver', 'contabil.ver'] });
  S.user('outra', { role: 'admin', company: 2 });
  adm = await S.login('admin', 'admin123');
  gerente = await S.login('gerente');
  fat = await S.login('faturista');
  contador = await S.login('contador');
  atendente = await S.login('atendente');
  outra = await S.login('outra');
  L = await locacaoFechada(S, { admin: adm, quem: gerente });
});
after(() => S?.stop());

test('dois CNPJs do grupo: cada um com a sua sequência de faturas; recibo com numeração separada', async () => {
  E.a = ok(await S.post('/api/empresas', { razao: 'SAL Aluguel de Carros Ltda', cnpj: '11.222.333/0001-81', is_default: true }, adm)).id;
  E.b = ok(await S.post('/api/empresas', { razao: 'SAL Frotas e Serviços Ltda', cnpj: '11.444.777/0001-61' }, adm)).id;
  assert.equal(L.closing.fin_entry_id > 0, true, 'o fechamento criou a conta a receber');
  // fatura da locação (valor aprovado do pedido), pelo CNPJ A
  const f1 = ok(await S.post('/api/faturamento/faturas', { entity_id: E.a, customer_doc: L.doc, contract_number: L.contract.number, plate: L.plate, due_date: hoje,
    items: [{ description: 'Locação — diárias, km e proteção', qty: 1, unit: (L.total / 100).toFixed(2) }] }, fat));
  // outra fatura no CNPJ B (sequência própria) e mais uma no A
  const f2 = ok(await S.post('/api/faturamento/faturas', { entity_id: E.b, customer_doc: L.doc, due_date: hoje, items: [{ description: 'Serviço de frota', qty: 1, unit: '200,00' }] }, fat));
  const f3 = ok(await S.post('/api/faturamento/faturas', { entity_id: E.a, customer_doc: L.doc, due_date: hoje, items: [{ description: 'Taxa de entrega', qty: 1, unit: '50,00' }] }, fat));
  assert.equal(f1.total_cents, L.total, 'fatura = valor aprovado do pedido');
  assert.deepEqual([f1.number, f2.number, f3.number].map(String), ['1', '1', '2'], 'numeração por CNPJ');
  E.f1 = f1; E.f2 = f2; E.f3 = f3;
  // cada fatura criou UMA cobrança no Financeiro, com o mesmo valor
  for (const f of [f1, f2, f3]) {
    const fe = (await lanc()).filter((x) => x.source === 'faturamento' && x.source_ref === `fatura:${f.id}`);
    assert.equal(fe.length, 1); assert.equal(fe[0].amount_cents, f.total_cents);
  }
  // recibo parcial da f1 e depois a baixa com o recibo do saldo: os recibos somam a fatura, com numeração própria
  const r1 = ok(await S.post(`/api/faturamento/faturas/${f1.id}/recibos`, { amount: (Math.round(L.total / 2) / 100).toFixed(2), paid_at: hoje, method: 'pix' }, fat));
  const pago = ok(await S.post(`/api/faturamento/faturas/${f1.id}/pagar`, { paid_at: hoje, method: 'pix', receipt: true }, fat));
  const recibos = ok(await S.get(`/api/faturamento/recibos?invoice_id=${f1.id}`, fat)).list.filter((x) => x.invoice_id === f1.id && x.status !== 'cancelado');
  assert.equal(recibos.reduce((s, x) => s + x.amount_cents, 0), L.total, 'recibos = total da fatura');
  assert.deepEqual(recibos.map((x) => String(x.number)).sort(), ['1', '2'], 'recibos numerados à parte');
  assert.ok(r1.id && pago.receipt_id);
  const fe1 = (await lanc()).find((x) => x.source_ref === `fatura:${f1.id}`);
  assert.equal(fe1.status, 'pago', 'a baixa da fatura baixa a cobrança do Financeiro');
});

test('fatura do fechamento usa a conta a receber que o fechamento já criou (sem cobrar o cliente duas vezes)', async () => {
  const antes = (await lanc()).filter((x) => x.doc === L.doc && x.status !== 'cancelado');
  const f4 = ok(await S.post('/api/faturamento/faturas', { entity_id: E.a, customer_doc: L.doc, contract_number: L.contract.number, plate: L.plate, due_date: hoje,
    fin_entry_id: L.closing.fin_entry_id, items: [{ description: 'Fechamento da locação: km excedente', qty: 1, unit: (L.closing.net_cents / 100).toFixed(2) }] }, fat));
  assert.equal(f4.total_cents, L.closing.net_cents);
  const depois = (await lanc()).filter((x) => x.doc === L.doc && x.status !== 'cancelado');
  assert.equal(depois.length, antes.length, 'nenhuma cobrança nova: a fatura usa a do fechamento');
  assert.equal(ok(await S.get(`/api/faturamento/faturas/${f4.id}`, fat)).fin_entry_id, L.closing.fin_entry_id);
  // valor diferente, conta paga, de outro cliente ou de outra empresa: recusado
  assert.equal((await S.post('/api/faturamento/faturas', { entity_id: E.a, customer_doc: L.doc, fin_entry_id: L.closing.fin_entry_id, items: [{ description: 'x', qty: 1, unit: '1,00' }] }, fat)).status, 400);
  negado(await S.post('/api/faturamento/faturas', { customer_doc: L.doc, fin_entry_id: L.closing.fin_entry_id, items: [{ description: 'x', qty: 1, unit: (L.closing.net_cents / 100).toFixed(2) }] }, outra), 'outra empresa', [400, 403, 404]);
  // dar baixa na fatura baixa a conta do fechamento
  ok(await S.post(`/api/faturamento/faturas/${f4.id}/pagar`, { paid_at: hoje, method: 'pix' }, fat));
  const fe = (await lanc()).find((x) => x.id === L.closing.fin_entry_id);
  assert.equal(fe.status, 'pago');
  E.f4 = f4;
});

test('baixa parcial (114) de uma cobrança avulsa e conciliação do saldo pelo extrato', async () => {
  const c = ok(await S.post('/api/financeiro/lancamentos', { audience: 'cliente', doc: L.doc, name: 'Maria Cliente PF', description: 'Multa repassada', amount: '300,00', due_date: hoje }, fat));
  E.multa = c;
  // o contador já gerou e lançou o mês antes da baixa parcial (rotina mensal)
  ok(await S.post('/api/contabil/contas/sugerido', {}, contador));
  const g1 = ok(await S.post('/api/contabil/gerar', { from: `${mes}-01`, to: hoje }, contador));
  assert.ok(g1.created > 0, JSON.stringify(g1.pending?.slice(0, 3)));
  ok(await S.post('/api/contabil/lancamentos/lancar-lote', { ids: g1.ids }, contador));
  const p = ok(await S.post(`/api/financeiro/lancamentos/${c.id}/parcial`, { paid: '100,00', paid_at: hoje, saldo_due: hoje }, fat));
  assert.equal(p.entry.status, 'pago'); assert.equal(p.entry.amount_cents, 10000);
  assert.equal(p.saldo.amount_cents, 20000); assert.equal(p.saldo.status, 'aberto');
  E.saldo = p.saldo;
  // conciliação: conta bancária, extrato com a entrada do saldo, uma pessoa confirma
  const conta = ok(await S.post('/api/caixa/contas', { name: 'Banco do Brasil', type: 'conta_corrente', entity_id: E.a, opening_balance: '0,00', opening_date: `${mes}-01` }, fat));
  E.conta = conta;
  const fd = new FormData();
  fd.append('file', new Blob([`Data;Descrição;Valor\n${hoje.split('-').reverse().join('/')};PIX RECEBIDO MARIA;200,00\n`], { type: 'text/csv' }), 'extrato.csv');
  ok(await S.call('POST', `/api/caixa/contas/${conta.id}/extrato`, fd, fat));
  const linhas = ok(await S.get(`/api/caixa/extrato?account_id=${conta.id}`, fat));
  const linha = (linhas.list || linhas.lines || linhas).find((x) => x.amount_cents === 20000);
  assert.ok(linha, JSON.stringify(linhas).slice(0, 300));
  assert.equal((await S.post(`/api/caixa/extrato/${linha.id}/conciliar`, { fin_entry_id: E.saldo.id }, atendente)).status, 403);
  negado(await S.post(`/api/caixa/extrato/${linha.id}/conciliar`, { fin_entry_id: E.saldo.id }, outra), 'outra empresa');
  const rc = ok(await S.post(`/api/caixa/extrato/${linha.id}/conciliar`, { fin_entry_id: E.saldo.id }, fat));
  assert.equal(rc.movement.amount_cents, 20000);
  assert.equal((await lanc()).find((x) => x.id === E.saldo.id).status, 'pago');
});

test('contabilidade: rascunhos gerados, lançados por pessoa; DRE e balancete batem com faturas e cobranças (nada em dobro)', async () => {
  const g = ok(await S.post('/api/contabil/gerar', { from: `${mes}-01`, to: hoje }, contador));
  assert.deepEqual(g.pending.filter((x) => !/fechado/i.test(x.reason)), [], 'nada pendente de de-para');
  if (g.ids.length) ok(await S.post('/api/contabil/lancamentos/lancar-lote', { ids: g.ids }, contador));
  const dre = ok(await S.get(`/api/contabil/dre?from=${mes}-01&to=${hoje}`, contador));
  // receita = faturas (f1 locação, f2, f3, f4 fechamento) + multa avulsa (300, já com o saldo) — a conta do fechamento entra uma vez só
  const esperado = E.f1.total_cents + E.f2.total_cents + E.f3.total_cents + E.f4.total_cents + 30000;
  assert.equal(dre.receitas_cents, esperado, `DRE ${JSON.stringify(dre.groups.map((x) => [x.key, x.contas.map((c) => [c.code, c.valor_cents])]))}`);
  const bal = ok(await S.get(`/api/contabil/balancete?from=${mes}-01&to=${hoje}`, contador));
  assert.equal(bal.totals.ok, true, 'débitos = créditos');
  const clientes = bal.rows.find((x) => x.code === '1.1.2.01');
  // a receber em aberto no fim: f2 e f3 (as outras foram pagas)
  assert.equal(clientes.saldo_atual_cents, E.f2.total_cents + E.f3.total_cents, 'Clientes no balancete = faturas em aberto no Faturamento');
  const resumo = ok(await S.get('/api/faturamento/resumo', fat));
  assert.equal(resumo.a_receber_cents ?? resumo.open_cents ?? resumo.receivable_cents, E.f2.total_cents + E.f3.total_cents, JSON.stringify(resumo).slice(0, 300));
});

test('cobrança já contabilizada que ganha fatura depois não vira receita de novo; cancelar a fatura não cancela a cobrança de origem', async () => {
  const dre0 = ok(await S.get(`/api/contabil/dre?from=${mes}-01&to=${hoje}`, contador)).receitas_cents;
  const av = ok(await S.post('/api/financeiro/lancamentos', { audience: 'cliente', doc: L.doc, name: 'Maria Cliente PF', description: 'Avaria na porta', amount: '400,00', due_date: hoje, plate: L.plate }, gerente));
  const g1 = ok(await S.post('/api/contabil/gerar', { from: `${mes}-01`, to: hoje }, contador));
  ok(await S.post('/api/contabil/lancamentos/lancar-lote', { ids: g1.ids }, contador));
  const f5 = ok(await S.post('/api/faturamento/faturas', { entity_id: E.a, customer_doc: L.doc, due_date: hoje, fin_entry_id: av.id, items: [{ description: 'Avaria na porta', qty: 1, unit: '400,00' }] }, fat));
  const g2 = ok(await S.post('/api/contabil/gerar', { from: `${mes}-01`, to: hoje }, contador));
  assert.ok(!g2.proposals.some((p) => p.source_type === 'fatura' && p.source_id === f5.id), 'a fatura da cobrança já contabilizada não gera receita');
  if (g2.ids.length) ok(await S.post('/api/contabil/lancamentos/lancar-lote', { ids: g2.ids }, contador));
  assert.equal(ok(await S.get(`/api/contabil/dre?from=${mes}-01&to=${hoje}`, contador)).receitas_cents, dre0 + 40000, 'a avaria entra uma vez só');
  ok(await S.post(`/api/faturamento/faturas/${f5.id}/cancelar`, { reason: 'Fatura emitida por engano' }, fat));
  assert.equal((await lanc()).find((x) => x.id === av.id).status, 'aberto', 'a cobrança de origem continua em aberto');
  // e pode ser faturada de novo
  ok(await S.post('/api/faturamento/faturas', { entity_id: E.a, customer_doc: L.doc, due_date: hoje, fin_entry_id: av.id, items: [{ description: 'Avaria na porta', qty: 1, unit: '400,00' }] }, fat));
});

test('segurança: o Lion não emite, não baixa e não lança; atendente 403; outra empresa 404', async () => {
  for (const [u, body] of [['/api/faturamento/faturas', { entity_id: E.a, customer_doc: L.doc, items: [{ description: 'x', qty: 1, unit: '10,00' }] }],
    [`/api/faturamento/faturas/${E.f2.id}/pagar`, { paid_at: hoje }], [`/api/faturamento/faturas/${E.f2.id}/cancelar`, { reason: 'tentativa de cancelar' }],
    ['/api/contabil/gerar', {}], [`/api/financeiro/lancamentos/${E.multa.id}/parcial`, { paid: '1,00' }]]) {
    assert.equal((await S.post(u, body, atendente)).status, 403, `atendente ${u}`);
  }
  negado(await S.get(`/api/faturamento/faturas/${E.f2.id}`, outra), 'fatura de outra empresa', [404]);
  negado(await S.post(`/api/faturamento/faturas/${E.f2.id}/pagar`, { paid_at: hoje }, outra), 'baixa de outra empresa', [404]);
  const { db } = await modulosNoMesmoBanco(S.dataDir);
  const F = await import('../src/faturamento.js');
  const C = await import('../src/contabilidade.js');
  const R = await import('../src/fin-rotinas.js');
  assert.throws(() => F.issueInvoice(1, LION, { entity_id: E.a, customer_doc: L.doc, items: [{ description: 'x', qty: 1, unit: '10,00' }] }), /pessoa|funcion|permiss|Lion/i);
  assert.throws(() => F.markPaid(1, LION, E.f2.id, {}), /pessoa|funcion|permiss|Lion/i);
  assert.throws(() => C.generate(1, LION, {}), /pessoa|funcion|permiss|Lion/i);
  assert.throws(() => R.partialPay(1, LION, E.multa.id, { paid: '1,00' }), /pessoa|funcion|permiss|Lion/i);
  assert.equal(db.prepare('SELECT status FROM invoices WHERE id = ?').pluck().get(E.f2.id), 'emitida');
});

test('122: recibo parcial abate o saldo da cobrança; conciliação do extrato deixa a fatura paga; estorno no Caixa volta a fatura a receber', async () => {
  const f = ok(await S.post('/api/faturamento/faturas', { entity_id: E.a, customer_doc: L.doc, due_date: hoje, items: [{ description: 'Diária extra', qty: 1, unit: '120,00' }] }, fat));
  const r0 = ok(await S.get('/api/financeiro/resumo', fat)).a_receber_cents;
  ok(await S.post(`/api/faturamento/faturas/${f.id}/recibos`, { amount: '20,00', paid_at: hoje, method: 'pix' }, fat));
  assert.equal(ok(await S.get('/api/financeiro/resumo', fat)).a_receber_cents, r0 - 2000, 'o recibo parcial abate o saldo a receber');
  const fe = (await lanc()).find((x) => x.source_ref === `fatura:${f.id}`);
  assert.deepEqual([fe.amount_cents, fe.saldo_cents, fe.status], [12000, 10000, 'aberto'], 'sem cobrança nova: o valor não muda, o saldo sim');
  const fd = new FormData();
  fd.append('file', new Blob([`Data;Descrição;Valor\n${hoje.split('-').reverse().join('/')};PIX FATURA ${f.number};100,00\n`], { type: 'text/csv' }), 'extrato122.csv');
  ok(await S.call('POST', `/api/caixa/contas/${E.conta.id}/extrato`, fd, fat));
  const linhas = ok(await S.get(`/api/caixa/extrato?account_id=${E.conta.id}`, fat));
  const linha = (linhas.list || linhas.lines || linhas).find((x) => x.amount_cents === 10000 && x.status === 'pendente');
  assert.ok(linha.suggestions.some((s) => s.type === 'lancamento' && s.id === fe.id), 'a sugestão usa o saldo');
  const rc = ok(await S.post(`/api/caixa/extrato/${linha.id}/conciliar`, { fin_entry_id: fe.id }, fat));
  let x = ok(await S.get(`/api/faturamento/faturas/${f.id}`, fat));
  assert.deepEqual([x.status, x.paid_at], ['paga', hoje], 'a conciliação deixa a fatura paga');
  assert.equal((await S.post(`/api/faturamento/faturas/${f.id}/pagar`, { paid_at: hoje }, fat)).status, 400, 'não dá baixa duas vezes');
  ok(await S.post(`/api/caixa/movimentacoes/${rc.movement.id}/estornar`, { reason: 'Pix devolvido' }, fat));
  x = ok(await S.get(`/api/faturamento/faturas/${f.id}`, fat));
  assert.equal(x.status, 'emitida', 'estorno no Caixa volta a fatura a receber');
  assert.equal((await lanc()).find((y) => y.id === fe.id).saldo_cents, 10000);
});
