// Frente 157 — teste de ponta a ponta (servidor de verdade, só HTTP com cookie de sessão), jornadas 1, 2 e 6:
//  1) cotação → pedido → aprovação humana → contrato → saída do carro com vistoria de saída → devolução com vistoria de
//     retorno → fechamento → fatura da locação e fatura do fechamento → baixa com JUROS e baixa com DESCONTO no Caixa →
//     rascunhos contábeis gerados e lançados por uma pessoa: cada baixa com diferença vira as 3 partidas da auditoria 152
//     (banco pelo valor recebido, Clientes pelo valor esperado e a diferença em conta própria) → DRE e balancete;
//  2) estorno da baixa com juros no Caixa (fatura volta a receber; a Contabilidade desfaz as 3 partidas) e baixa nova
//     depois do estorno (com conta e, na outra fatura, sem conta) entrando uma vez só;
//  6) isolamento multiempresa em cada passo: o administrador de outra empresa não lê nem altera nada (403/404) e a
//     Contabilidade/DRE dele não mostra nada da empresa 1.
// Sem rede: WhatsApp, gateway, IA e e-mail sem credencial. Nenhum dado real (CPF/CNPJ de teste com dígito válido).
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { subir, ok, negado, DAY, nowS, isoDay } from './e2e-servidor.js';

let S, adm, gerente, fat, contador, outra;
const X = {};
const hoje = isoDay(nowS());
const ini = `${hoje.slice(0, 7)}-01`;
const CPF = '52998224725';
const T0 = Math.floor((nowS() + 5 * DAY) / 3600) * 3600;

const gerarELancar = async () => {
  const g = ok(await S.post('/api/contabil/gerar', { from: ini, to: hoje }, contador), 200, 'gerar');
  if (g.ids.length) ok(await S.post('/api/contabil/lancamentos/lancar-lote', { ids: g.ids }, contador), 200, 'lançar lote');
  return g;
};
const proposta = (g, type, id) => g.proposals.find((p) => p.source_type === type && p.source_id === id);
const partidas = (p) => p.lines.map((l) => [l.account_code, l.debit_cents, l.credit_cents]).sort((a, b) => a[0].localeCompare(b[0]));
const dre = async (c = contador) => ok(await S.get(`/api/contabil/dre?from=${ini}&to=${hoje}`, c));
const saldo = async (code) => (ok(await S.get(`/api/contabil/balancete?from=${ini}&to=${hoje}`, contador)).rows.find((r) => r.code === code)?.saldo_atual_cents ?? 0);
const finEntry = async (id) => ok(await S.get('/api/financeiro/lancamentos?status=&audience=cliente', fat)).list.find((x) => x.id === id);

before(async () => {
  S = await subir('157-locacao');
  S.empresa(2, 'Outra Locadora 157');
  S.user('gerente', { perms: ['reservas.ver', 'reservas.criar', 'reservas.aprovar', 'contratos.ver', 'contratos.emitir', 'crm.ver', 'crm.editar', 'frota.ver', 'frota.editar', 'financeiro.ver', 'financeiro.editar', 'locacoes.fechar', 'locacoes.gerenciar', 'precos.gerenciar'] });
  S.user('faturista', { perms: ['faturamento.ver', 'faturamento.emitir', 'financeiro.ver', 'financeiro.editar'] });
  S.user('contador', { perms: ['contabil.ver', 'contabil.lancar', 'financeiro.ver'] });
  S.user('outra', { role: 'admin', company: 2 });
  adm = await S.login('admin', 'admin123');
  gerente = await S.login('gerente');
  fat = await S.login('faturista');
  contador = await S.login('contador');
  outra = await S.login('outra');
});
after(() => S?.stop());

test('jornada 1a: tabela de preços, CNPJ, plano de contas, conta bancária e carro (outra empresa não vê nada)', async () => {
  const cat = ok(await S.get('/api/lion/catalog', adm));
  const popular = cat.categories.find((c) => c.code === 'popular');
  ok(await S.put(`/api/lion/categories/${popular.id}`, { extra_km_cents: 100 }, adm));
  X.model = ok(await S.post('/api/lion/models', { category_id: popular.id, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 2 }, adm)).id;
  ok(await S.put('/api/lion/km-prices', { category_id: popular.id, model_id: 0, prices: { 1: 0, 100: 2000, 300: 4000, 1000: 7000 } }, adm));
  ok(await S.put('/api/contracts/company', { razao: 'Locadora Teste 157 Ltda', cnpj: '11222333000181', city: 'Cuiabá', state: 'MT' }, adm));
  X.ent = ok(await S.post('/api/empresas', { razao: 'Locadora Teste 157 Ltda', cnpj: '11.222.333/0001-81', is_default: true }, adm)).id;
  ok(await S.post('/api/contabil/contas/sugerido', {}, contador));
  X.conta = ok(await S.post('/api/caixa/contas', { name: 'Banco 157', type: 'conta_corrente', entity_id: X.ent, opening_balance: '0,00', opening_date: ini }, fat));
  const v = ok(await S.post('/api/frota/veiculos', { plate: 'QTE1A57', brand: 'Fiat', model: 'Mobi', km: 10000, category: 'Popular', year: 2025 }, gerente));
  X.v = v;
  // isolamento: o modelo, a conta bancária, o carro e o plano da empresa 1 não aparecem para a outra empresa
  negado(await S.get(`/api/frota/veiculos/${v.id}`, outra), 'carro de outra empresa', [404]);
  negado(await S.get(`/api/caixa/contas/${X.conta.id}`, outra), 'conta bancária de outra empresa', [404]);
  negado(await S.put(`/api/caixa/contas/${X.conta.id}`, { name: 'invadida' }, outra), 'alterar conta bancária de outra empresa', [404]);
  assert.ok(!JSON.stringify(ok(await S.get('/api/lion/catalog', outra))).includes('Mobi'), 'tabela de preços isolada');
  assert.ok(!JSON.stringify(ok(await S.get('/api/caixa/contas', outra))).includes('Banco 157'), 'lista de contas isolada');
});

test('jornada 1b: cotação → pedido → aprovação → contrato (outra empresa: 404 em ler, decidir e emitir)', async () => {
  const cli = ok(await S.post('/api/crm/customers', { name: 'Cliente Teste 157', doc: CPF, phone: '65988887777', street: 'Rua A', number: '1', city: 'Cuiabá', state: 'MT', cnh_number: '01234567890', cnh_expires: '2035-01-01' }, gerente));
  negado(await S.get(`/api/crm/customers/${cli.id}`, outra), 'cliente de outra empresa', [404]);
  const body = { model_id: X.model, start_at: T0, end_at: T0 + 3 * DAY, km_package: '300', protection: 'prata' };
  const q = ok(await S.post('/api/lion/quote', body, gerente));
  assert.ok(q.totalCents > 0);
  negado(await S.post('/api/lion/quote', body, outra), 'cotação com o modelo de outra empresa', [400, 403, 404]);
  const r = ok(await S.post('/api/lion/reservations', { ...body, customer_name: cli.name, customer_doc: CPF, customer_phone: '65988887777' }, gerente));
  X.resv = r.id;
  negado(await S.get(`/api/lion/reservations/${r.id}`, outra), 'pedido de outra empresa', [404]);
  negado(await S.post(`/api/lion/reservations/${r.id}/decision`, { decision: 'aprovar', justification: 'tentativa' }, outra), 'aprovar pedido de outra empresa', [404]);
  negado(await S.post(`/api/lion/reservations/${r.id}/cancel`, { justification: 'tentativa de cancelar' }, outra), 'cancelar pedido de outra empresa', [404]);
  ok(await S.post(`/api/lion/reservations/${r.id}/decision`, { decision: 'aprovar', justification: 'Cliente conferido, CNH ok' }, gerente));
  const det = ok(await S.get(`/api/lion/reservations/${r.id}`, gerente));
  assert.equal(det.status, 'aprovada');
  X.total = det.approved_total_cents; X.end = det.end_at;
  assert.equal(X.total, q.totalCents, 'o valor aprovado é o da cotação');
  negado(await S.post('/api/contracts', { reservation_id: r.id }, outra), 'emitir contrato do pedido de outra empresa', [400, 404]);
  const pre = ok(await S.get(`/api/contracts/precheck/${r.id}`, gerente));
  X.contract = ok(await S.post('/api/contracts', { reservation_id: r.id, override_reason: pre.pending.length ? 'Documentos conferidos no balcão' : undefined }, gerente));
  negado(await S.get(`/api/contracts/${X.contract.id}`, outra), 'contrato de outra empresa', [404]);
  negado(await S.post(`/api/contracts/${X.contract.id}/link`, {}, outra), 'link do contrato de outra empresa', [404]);
  assert.ok(!JSON.stringify(ok(await S.get('/api/contracts', outra))).includes(X.contract.number), 'lista de contratos isolada');
});

test('jornada 1c: saída com vistoria de saída → devolução com vistoria de retorno → fechamento (outra empresa: 404)', async () => {
  negado(await S.post(`/api/frota/veiculos/${X.v.id}/saida`, { kind: 'locacao', reservation_id: X.resv, km_out: 10000 }, outra), 'saída do carro de outra empresa', [404]);
  const use = ok(await S.post(`/api/frota/veiculos/${X.v.id}/saida`, { kind: 'locacao', reservation_id: X.resv, km_out: 10000, start_date: isoDay(nowS()) }, gerente));
  X.use = use.id ?? use.use?.id;
  const meta = ok(await S.get('/api/frota/vistoria/meta', gerente));
  const itens = Object.fromEntries(meta.checklist.map((i) => [i.k, { s: 'ok' }]));
  const vs = ok(await S.post(`/api/frota/veiculos/${X.v.id}/vistorias`, { kind: 'saida', use_id: X.use, km: 10000, fuel: 8, items: itens }, gerente));
  negado(await S.get(`/api/frota/vistorias/${vs.id}`, outra), 'vistoria de outra empresa', [404]);
  const lv = await S.get(`/api/frota/veiculos/${X.v.id}/vistorias`, outra); // lista do carro de outra empresa: 404 ou vazia, nunca a vistoria
  assert.ok(lv.status === 404 || (lv.status === 200 && lv.body.list.length === 0), `vistorias do carro de outra empresa: ${lv.status} ${JSON.stringify(lv.body).slice(0, 200)}`);
  negado(await S.post(`/api/frota/veiculos/${X.v.id}/vistorias`, { kind: 'devolucao', use_id: X.use, km: 1, fuel: 1, items: itens }, outra), 'vistoria no carro de outra empresa', [404]);
  negado(await S.post(`/api/frota/usos/${X.use}/devolucao`, { km_in: 99999 }, outra), 'devolução de outra empresa', [404]);
  ok(await S.put('/api/rent/regras/0', { fuel_eighth_cents: 5000 }, gerente));
  ok(await S.post(`/api/frota/usos/${X.use}/devolucao`, { km_in: 11000, returned_at: isoDay(X.end) }, gerente));
  const vr = ok(await S.post(`/api/frota/veiculos/${X.v.id}/vistorias`, { kind: 'devolucao', use_id: X.use, km: 11000, fuel: 7, items: itens }, gerente));
  assert.equal(vr.kind, 'devolucao');
  const lista = ok(await S.get(`/api/frota/veiculos/${X.v.id}/vistorias`, gerente)).list;
  assert.deepEqual(lista.map((x) => x.kind).sort(), ['devolucao', 'saida'], 'vistorias de saída e de retorno no carro');
  const p = ok(await S.post(`/api/rent/reservas/${X.resv}/fechamento/simular`, { returned_at: X.end }, gerente));
  assert.equal(p.lines.find((l) => l.key === 'combustivel').suggested_cents, 5000, 'o oitavo que faltou na vistoria de retorno vira cobrança');
  negado(await S.post(`/api/rent/reservas/${X.resv}/fechamento/simular`, { returned_at: X.end }, outra), 'simular fechamento de outra empresa', [404]);
  negado(await S.post(`/api/rent/reservas/${X.resv}/fechamento`, { returned_at: X.end }, outra), 'fechar locação de outra empresa', [404]);
  X.closing = ok(await S.post(`/api/rent/reservas/${X.resv}/fechamento`, { returned_at: X.end }, gerente));
  assert.ok(X.closing.net_cents > 0 && X.closing.fin_entry_id, JSON.stringify(X.closing).slice(0, 300));
  negado(await S.get(`/api/rent/fechamentos/${X.closing.id}`, outra), 'fechamento de outra empresa', [404]);
});

test('jornada 1d: faturas → baixa com juros e baixa com desconto → 3 partidas na Contabilidade → DRE (outra empresa: 404)', async () => {
  // contabiliza o que já existe (faturas e cobranças) para isolar o efeito das baixas
  X.f1 = ok(await S.post('/api/faturamento/faturas', { entity_id: X.ent, customer_doc: CPF, contract_number: X.contract.number, plate: X.v.plate, due_date: hoje,
    items: [{ description: 'Locação — diárias, km e proteção', qty: 1, unit: (X.total / 100).toFixed(2) }] }, fat));
  negado(await S.get(`/api/faturamento/faturas/${X.f1.id}`, outra), 'fatura de outra empresa', [404]);
  negado(await S.post(`/api/faturamento/faturas/${X.f1.id}/cancelar`, { reason: 'tentativa de cancelar' }, outra), 'cancelar fatura de outra empresa', [404]);
  const g0 = await gerarELancar();
  assert.deepEqual(g0.pending, [], JSON.stringify(g0.pending.slice(0, 2)));
  const dre0 = await dre();
  assert.equal(dre0.receitas_cents, X.f1.total_cents + X.closing.net_cents, 'receita = fatura da locação + cobrança do fechamento');
  const fe1 = (await S.get('/api/financeiro/lancamentos?status=&audience=cliente', fat)).body.list.find((x) => x.source_ref === `fatura:${X.f1.id}`);
  X.fe1 = fe1.id; X.fe2 = X.closing.fin_entry_id;
  // baixa com juros/multa de R$ 12,34 na fatura da locação
  X.juros = 1234; X.desconto = 500;
  const pago1 = (X.f1.total_cents + X.juros) / 100;
  negado(await S.post(`/api/caixa/baixar/${X.fe1}`, { account_id: X.conta.id, paid: pago1.toFixed(2), paid_at: hoje }, outra), 'baixa na cobrança de outra empresa', [404]);
  negado(await S.post(`/api/faturamento/faturas/${X.f1.id}/pagar`, { paid_at: hoje }, outra), 'baixa na fatura de outra empresa', [404]);
  const b1 = ok(await S.post(`/api/caixa/baixar/${X.fe1}`, { account_id: X.conta.id, paid: pago1.toFixed(2).replace('.', ','), paid_at: hoje }, fat));
  X.mov1 = b1.movement.id;
  assert.equal(b1.movement.amount_cents, X.f1.total_cents + X.juros);
  assert.equal(ok(await S.get(`/api/faturamento/faturas/${X.f1.id}`, fat)).status, 'paga', 'a baixa da cobrança deixa a fatura paga');
  // fatura não aceita baixa menor que o total (regra 122: parte do valor = recibo parcial na fatura)
  assert.equal((await S.post(`/api/caixa/baixar/${X.fe1}`, { account_id: X.conta.id, paid: '1,00', paid_at: hoje }, fat)).status, 400, 'já paga');
  // baixa com desconto de R$ 5,00 na cobrança do fechamento (sem fatura)
  const b2 = ok(await S.post(`/api/caixa/baixar/${X.fe2}`, { account_id: X.conta.id, paid: ((X.closing.net_cents - X.desconto) / 100).toFixed(2), paid_at: hoje }, fat));
  X.mov2 = b2.movement.id;
  assert.ok(!JSON.stringify((await S.get('/api/caixa/movimentacoes', outra)).body).includes('Cliente Teste 157'), 'movimentações isoladas');

  const g = await gerarELancar();
  assert.deepEqual(g.pending, [], JSON.stringify(g.pending.slice(0, 2)));
  const p1 = proposta(g, 'caixa_mov', X.mov1);
  const p2 = proposta(g, 'caixa_mov', X.mov2);
  assert.ok(p1 && p2, JSON.stringify(g.proposals.map((p) => [p.source_type, p.source_id])));
  // juros: D banco (recebido) · C Clientes (esperado) · C juros recebidos (3.3.01)
  assert.deepEqual(partidas(p1), [['1.1.1.02', X.f1.total_cents + X.juros, 0], ['1.1.2.01', 0, X.f1.total_cents], ['3.3.01', 0, X.juros]]);
  // desconto: D banco (recebido) · C Clientes (esperado) · D descontos concedidos (3.2.02)
  assert.deepEqual(partidas(p2), [['1.1.1.02', X.closing.net_cents - X.desconto, 0], ['1.1.2.01', 0, X.closing.net_cents], ['3.2.02', X.desconto, 0]]);
  for (const p of [p1, p2]) assert.equal(p.lines.reduce((s, l) => s + l.debit_cents, 0), p.lines.reduce((s, l) => s + l.credit_cents, 0), 'débitos = créditos');
  // Clientes zerado (nada de resto das diferenças) e DRE com os juros e o desconto
  assert.equal(await saldo('1.1.2.01'), 0, 'Clientes sem resto depois das baixas');
  const d1 = await dre();
  assert.equal(d1.resultado_cents - dre0.resultado_cents, X.juros - X.desconto, 'DRE: + juros − desconto');
  const bal = ok(await S.get(`/api/contabil/balancete?from=${ini}&to=${hoje}`, contador));
  assert.equal(bal.totals.ok, true, 'débitos = créditos no balancete');
  // os lançamentos lançados por uma pessoa (não automáticos) e nada da empresa 1 na Contabilidade da outra empresa
  const l1 = ok(await S.get('/api/contabil/lancamentos?status=lancado', contador)).list;
  assert.ok(l1.some((e) => e.source_type === 'caixa_mov' && e.source_id === X.mov1 && e.status === 'lancado' && e.lines.length === 3), 'a baixa com juros lançada com 3 partidas');
  negado(await S.get(`/api/contabil/lancamentos/${l1[0].id}`, outra), 'lançamento contábil de outra empresa', [403, 404]);
  negado(await S.post(`/api/contabil/lancamentos/${l1[0].id}/estornar`, { reason: 'tentativa de estornar' }, outra), 'estornar lançamento contábil de outra empresa', [403, 404]);
  const dreB = (await S.get(`/api/contabil/dre?from=${ini}&to=${hoje}`, outra));
  assert.equal(dreB.status, 200, 'o administrador da outra empresa vê a própria DRE');
  assert.equal(dreB.body.receitas_cents || 0, 0, 'DRE da outra empresa não soma nada da empresa 1');
  const lB = await S.get('/api/contabil/lancamentos', outra);
  assert.equal(lB.body.list.length, 0, 'a outra empresa não lista lançamentos da empresa 1');
  const gB = await S.post('/api/contabil/gerar', { from: ini, to: hoje }, outra);
  assert.equal(gB.status, 200);
  assert.equal(gB.body.proposals.length + gB.body.pending.length, 0, 'gerar na outra empresa não pega nada da empresa 1');
});

test('jornada 2: estorno da baixa com juros → fatura volta a receber, Contabilidade desfaz as 3 partidas → baixa nova uma vez só', async () => {
  const antes = await dre();
  negado(await S.post(`/api/caixa/movimentacoes/${X.mov1}/estornar`, { reason: 'Pix devolvido ao cliente' }, outra), 'estornar no Caixa de outra empresa', [404]);
  const est = ok(await S.post(`/api/caixa/movimentacoes/${X.mov1}/estornar`, { reason: 'Pix devolvido ao cliente' }, fat));
  assert.equal(est.fin_entry_reopened, X.fe1);
  assert.equal((await S.post(`/api/caixa/movimentacoes/${X.mov1}/estornar`, { reason: 'de novo' }, fat)).status, 400, 'não estorna duas vezes');
  assert.equal((await S.post(`/api/caixa/movimentacoes/${est.reversals[0].id}/estornar`, { reason: 'estorno do estorno' }, fat)).status, 400, 'estorno não se estorna');
  assert.equal(ok(await S.get(`/api/faturamento/faturas/${X.f1.id}`, fat)).status, 'emitida', 'a fatura volta a receber');
  assert.equal((await finEntry(X.fe1)).status, 'aberto');
  const g = await gerarELancar();
  const pe = proposta(g, 'caixa_mov', est.reversals[0].id);
  assert.ok(pe, 'o estorno gera lançamento');
  assert.deepEqual(partidas(pe), [['1.1.1.02', 0, X.f1.total_cents + X.juros], ['1.1.2.01', X.f1.total_cents, 0], ['3.3.01', X.juros, 0]], 'as 3 partidas com débito e crédito trocados');
  assert.equal(await saldo('1.1.2.01'), X.f1.total_cents, 'Clientes volta a ter a fatura inteira');
  assert.equal((await dre()).resultado_cents, antes.resultado_cents - X.juros, 'os juros saem da DRE');

  // baixa nova, agora pelo valor exato e com conta: 2 partidas, sem diferença
  const b = ok(await S.post(`/api/caixa/baixar/${X.fe1}`, { account_id: X.conta.id, paid_at: hoje }, fat));
  assert.equal(b.movement.amount_cents, X.f1.total_cents, 'sem valor informado, a baixa é o saldo');
  assert.equal((await S.post(`/api/caixa/baixar/${X.fe1}`, { account_id: X.conta.id, paid_at: hoje }, fat)).status, 400, 'não baixa duas vezes');
  const g2 = await gerarELancar();
  assert.deepEqual(partidas(proposta(g2, 'caixa_mov', b.movement.id)), [['1.1.1.02', X.f1.total_cents, 0], ['1.1.2.01', 0, X.f1.total_cents]]);
  assert.equal(await saldo('1.1.2.01'), 0);
  assert.equal(ok(await S.get(`/api/faturamento/faturas/${X.f1.id}`, fat)).status, 'paga');

  // na cobrança do fechamento: estorno da baixa com desconto e baixa nova SEM conta (no Financeiro) — entra na Contabilidade (correção 152)
  const est2 = ok(await S.post(`/api/caixa/movimentacoes/${X.mov2}/estornar`, { reason: 'Depósito não compensado' }, fat));
  negado(await S.put(`/api/financeiro/lancamentos/${X.fe2}`, { status: 'pago', paid_at: hoje }, outra), 'baixa sem conta em cobrança de outra empresa', [404]);
  ok(await S.put(`/api/financeiro/lancamentos/${X.fe2}`, { status: 'pago', paid_at: hoje, method: 'pix' }, fat));
  const g3 = await gerarELancar();
  assert.deepEqual(partidas(proposta(g3, 'caixa_mov', est2.reversals[0].id)), [['1.1.1.02', 0, X.closing.net_cents - X.desconto], ['1.1.2.01', X.closing.net_cents, 0], ['3.2.02', 0, X.desconto]]);
  const pb = proposta(g3, 'fin_baixa', X.fe2);
  assert.ok(pb, `a baixa sem conta depois do estorno vai para a Contabilidade: ${JSON.stringify(g3.proposals.map((p) => [p.source_type, p.source_id]))}`);
  assert.equal(pb.amount, X.closing.net_cents);
  assert.equal(await saldo('1.1.2.01'), 0, 'Clientes zerado: cada baixa entrou uma vez');
  const fim = await dre();
  assert.equal(fim.resultado_cents, antes.resultado_cents - X.juros + X.desconto, 'DRE final: nem juros nem desconto (ambos estornados)');
  assert.equal(fim.receitas_cents, X.f1.total_cents + X.closing.net_cents, 'receita = fatura + fechamento, uma vez só');
  // idempotente
  assert.equal(ok(await S.post('/api/contabil/gerar', { from: ini, to: hoje }, contador)).created, 0);
  // a auditoria registrou o estorno e a outra empresa não vê a auditoria da empresa 1
  const aud = S.dbx();
  try {
    assert.ok(aud.prepare("SELECT COUNT(*) FROM audit_log WHERE company_id = 1 AND action = 'caixa.estorno'").pluck().get() >= 2);
    assert.equal(aud.prepare('SELECT COUNT(*) FROM fin_movements WHERE company_id = 2').pluck().get(), 0, 'nenhuma movimentação caiu na outra empresa');
    assert.equal(aud.prepare('SELECT COUNT(*) FROM acc_entries WHERE company_id = 2').pluck().get(), 0, 'nenhum lançamento contábil caiu na outra empresa');
  } finally { aud.close(); }
});
