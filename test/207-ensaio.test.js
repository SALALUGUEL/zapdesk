// Frente 207 — ENSAIO GERAL, versão enxuta (servidor de verdade, só HTTP): os invariantes principais que o mês simulado
// em scripts/ensaio-mes.mjs confere, numa locação só. O mês inteiro (26 locações, Fleet, oficina, compras…) fica fora
// do `npm test` porque leva minutos: `node scripts/ensaio-mes.mjs` (docs/ENSAIO-GERAL-207.md).
//   1. fatura de encerramento = contrato + fechamento, com a taxa administrativa UMA vez (207-03);
//   2. a receber + recebido = faturado, antes e depois do recibo parcial e da baixa do saldo no Caixa;
//   3. a conferência de integridade não acusa a locação faturada (207-04);
//   4. Contabilidade: recibo parcial + baixa do saldo no Caixa zeram "Clientes" (207-05) e débitos = créditos;
//   5. a exportação CSV das faturas traz o mesmo total da tela;
//   6. a atendente padrão não vê relatório financeiro, não cancela fatura, não desbloqueia inadimplente.
// Sem rede; nenhum dado real (CPF de teste com dígito válido). Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { subir, ok, nowS, isoDay, locacaoFechada } from './e2e-servidor.js';

let S, adm, equipe, fin, ana;
const X = {};
const hoje = isoDay(nowS());
const ini = `${hoje.slice(0, 7)}-01`;
// último dia do mês de verdade (frente 211: com "-31" fixo o teste quebrava em fevereiro, abril, junho, setembro e novembro)
const fimMes = `${hoje.slice(0, 7)}-${String(new Date(Date.UTC(Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)), 0)).getUTCDate()).padStart(2, '0')}`;
const faturado = async () => ok(await S.get('/api/faturamento/faturas', fin)).list.filter((f) => !['cancelada', 'substituida'].includes(f.status)).reduce((s, f) => s + f.total_cents, 0);
const cobrancas = async () => ok(await S.get('/api/financeiro/lancamentos?status=&audience=cliente', fin)).list.filter((x) => x.source === 'faturamento' && x.status !== 'cancelado');
const saldo = async (code) => (ok(await S.get(`/api/contabil/balancete?from=${ini}&to=${fimMes}`, adm)).rows.find((r) => r.code === code)?.saldo_atual_cents ?? 0);

before(async () => {
  S = await subir('207-ensaio');
  S.user('equipe', { perms: ['reservas.ver', 'reservas.criar', 'reservas.aprovar', 'contratos.ver', 'contratos.emitir', 'crm.ver', 'crm.editar', 'frota.ver', 'frota.editar', 'locacoes.ver', 'locacoes.fechar', 'locacoes.gerenciar'] });
  S.user('financeiro', { perms: ['faturamento.ver', 'faturamento.emitir', 'financeiro.ver', 'financeiro.editar'] });
  S.user('ana', { perms: ['reservas.ver', 'reservas.criar', 'crm.ver', 'crm.editar', 'contratos.ver', 'frota.ver'] }); // atendente padrão
  adm = await S.login('admin', 'admin123');
  [equipe, fin, ana] = [await S.login('equipe'), await S.login('financeiro'), await S.login('ana')];
  ok(await S.post('/api/contabil/contas/sugerido', {}, adm));
  X.conta = ok(await S.post('/api/caixa/contas', { name: 'Banco 207', type: 'conta_corrente', opening_balance: '0,00', opening_date: ini }, fin), 200, 'conta').id;
  // devolução com 2/8 a menos de combustível: o fechamento cobra o combustível e a taxa administrativa de 20% (padrão do dono)
  X.loc = await locacaoFechada(S, { admin: adm, quem: equipe });
});
after(() => S?.stop());

test('207 ensaio: fatura = contrato + fechamento (taxa administrativa uma vez) e integridade sem falso problema', async () => {
  const c = X.loc.closing;
  const cobr = c.lines.filter((l) => l.kind !== 'credito');
  const taxa = cobr.find((l) => l.key === 'taxa_administrativa');
  const semTaxa = cobr.filter((l) => l.key !== 'taxa_administrativa').reduce((s, l) => s + l.amount_cents, 0);
  assert.ok(semTaxa > 0, 'o fechamento tem cobrança (km excedente)');
  assert.equal(taxa.amount_cents, Math.round(semTaxa * 0.2), 'taxa administrativa = 20% das cobranças do fechamento');
  assert.equal(c.net_cents, semTaxa + taxa.amount_cents);
  const lote = ok(await S.post('/api/faturamento/lote', { origem: 'rac', ids: [X.loc.resv], emitir: true }, fin), 200, 'faturar o RAC');
  assert.equal(lote.emitted.length, 1, JSON.stringify(lote.errors));
  X.fatura = ok(await S.get(`/api/faturamento/faturas/${lote.emitted[0].invoice_id}`, fin));
  assert.equal(X.fatura.total_cents, X.loc.total + c.net_cents, 'fatura = contrato + fechamento');
  assert.equal(X.fatura.items.filter((i) => /taxa administrativa/i.test(i.description)).length, 1, 'uma taxa administrativa só');
  assert.equal(X.fatura.items.reduce((s, i) => s + i.total_cents, 0) - X.fatura.discount_cents, X.fatura.total_cents, 'itens somam o total');
  // a cobrança do fechamento foi substituída pela da fatura: nada em dobro no Financeiro, e a integridade não reclama
  const ativas = await cobrancas();
  assert.deepEqual(ativas.map((x) => x.amount_cents), [X.fatura.total_cents]);
  assert.equal(await faturado(), X.fatura.total_cents);
  const integ = ok(await S.get('/api/integridade', adm));
  assert.deepEqual(integ.itens.filter((i) => i.total > 0).map((i) => i.key), [], 'integridade sem problema depois de faturar');
});

test('207 ensaio: recibo parcial + baixa do saldo no Caixa — a receber + recebido = faturado e "Clientes" zera na Contabilidade', async () => {
  const total = X.fatura.total_cents; const metade = Math.floor(total / 2);
  ok(await S.post(`/api/faturamento/faturas/${X.fatura.id}/recibos`, { amount: (metade / 100).toFixed(2).replace('.', ','), paid_at: hoje, method: 'pix', description: 'Parte do valor' }, fin), 200, 'recibo parcial');
  const [fe] = await cobrancas();
  assert.equal(fe.status, 'aberto'); assert.equal(fe.received_cents, metade);
  // baixa de valor menor que o saldo é recusada (regra 122); a do saldo certo quita a fatura
  assert.equal((await S.post(`/api/caixa/baixar/${fe.id}`, { account_id: X.conta, paid: '1,00', paid_at: hoje }, fin)).status, 409);
  ok(await S.post(`/api/caixa/baixar/${fe.id}`, { account_id: X.conta, paid: ((total - metade) / 100).toFixed(2), paid_at: hoje }, fin), 200, 'baixa do saldo');
  const [pago] = await cobrancas();
  assert.equal(pago.status, 'pago'); assert.equal(pago.paid_cents, total, 'recebido = recibo parcial + baixa');
  assert.equal(ok(await S.get(`/api/faturamento/faturas/${X.fatura.id}`, fin)).status, 'paga');
  assert.equal(await faturado(), total, 'faturado não muda com o recebimento');
  assert.equal(ok(await S.get('/api/caixa/contas', fin)).list.find((a) => a.id === X.conta).balance_cents, total - metade, 'no banco entrou só o saldo (o recibo parcial não escolhe conta)');
  // Contabilidade: fatura (D Clientes), baixa do saldo no Caixa (C Clientes) e o recibo parcial (C Clientes) — antes da
  // correção 207-05 o recibo parcial não tinha lançamento e "Clientes" ficava com a metade para sempre
  const g = ok(await S.post('/api/contabil/gerar', { from: ini, to: fimMes }, adm), 200, 'gerar');
  const rec = g.proposals.filter((p) => p.source_type === 'recibo');
  assert.equal(rec.length, 1, 'o recibo parcial vira um lançamento');
  assert.deepEqual(rec[0].lines.map((l) => [l.account_code, l.debit_cents, l.credit_cents]).sort((a, b) => a[0].localeCompare(b[0])), [['1.1.1.02', metade, 0], ['1.1.2.01', 0, metade]]);
  ok(await S.post('/api/contabil/lancamentos/lancar-lote', { ids: g.ids }, adm), 200, 'lançar');
  assert.equal(await saldo('1.1.2.01'), 0, 'Clientes zerado: tudo o que foi faturado foi recebido');
  const bal = ok(await S.get(`/api/contabil/balancete?from=${ini}&to=${fimMes}`, adm));
  assert.equal(bal.totals.debitos_cents, bal.totals.creditos_cents);
  assert.equal(ok(await S.get(`/api/contabil/dre?from=${ini}&to=${fimMes}`, adm)).receitas_cents, total, 'receita da Contabilidade = faturado');
  // gerar de novo não duplica
  assert.equal(ok(await S.post('/api/contabil/gerar', { from: ini, to: fimMes }, adm)).created, 0);
});

test('207 ensaio: exportação CSV = tela; atendente padrão sem relatório financeiro, sem cancelar fatura, sem desbloquear', async () => {
  const csv = await S.call('GET', '/api/faturamento/exportar.csv', null, fin);
  assert.equal(csv.status, 200);
  const linhas = csv.body._text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean).map((l) => l.split(';'));
  const iT = linhas[0].indexOf('Total');
  assert.equal(linhas.slice(1).reduce((s, r) => s + Math.round(Number(r[iT].replace(/\./g, '').replace(',', '.')) * 100), 0), await faturado(), 'CSV com o mesmo total da tela');
  for (const u of [`/api/contabil/dre?from=${ini}&to=${fimMes}`, `/api/bi/indicadores?from=${ini}&to=${fimMes}`, '/api/diretoria/painel', '/api/financeiro/lancamentos?status=&audience=cliente', `/api/frota/rentabilidade?de=${ini}&ate=${fimMes}`, '/api/faturamento/faturas', '/api/caixa/contas', '/api/integridade']) {
    assert.equal((await S.get(u, ana)).status, 403, `atendente não vê ${u}`);
  }
  assert.equal((await S.post(`/api/faturamento/faturas/${X.fatura.id}/cancelar`, { reason: 'teste de permissão' }, ana)).status, 403);
  assert.equal((await S.post('/api/faturamento/inadimplencia/desbloquear', { doc: X.loc.doc, reason: 'teste de permissão da atendente' }, ana)).status, 403);
  assert.equal((await S.post('/api/faturamento/inadimplencia/desbloquear', { doc: X.loc.doc, reason: 'teste de permissão do financeiro' }, fin)).status, 403, 'só o administrador desbloqueia');
  assert.equal((await S.post(`/api/rent/reservas/${X.loc.resv}/fechamento`, { returned_at: nowS() }, ana)).status, 403, 'atendente não fecha locação (a simulação, que não grava nada, ela pode ver)');
});

test('207 ensaio: fatura mensal do Fleet = mensalidade + km excedente e herda a unidade do contrato master (207-06)', async () => {
  const ent = ok(await S.get('/api/empresas', adm));
  const entId = (ent.list || ent.entities || ent)[0].id;
  const un = ok(await S.post('/api/empresas/unidades', { name: 'Filial 207', code: 'F207', cidade: 'Cuiabá', uf: 'MT', entity_id: entId }, adm)).id;
  const carro = ok(await S.post('/api/frota/veiculos', { plate: 'QBF2B34', brand: 'Chevrolet', model: 'S10', km: 40000, category: 'Camionete 4x4', year: 2025, unit_id: un }, adm));
  const m = ok(await S.post('/api/fleet-master/masters', { entity_id: entId, kind: 'fleet', charge_km_excess: 1, customer_name: 'Empresa Cliente 207 Ltda', customer_doc: '11444777000161', customer_email: 'frota@cliente207.example', renewal_type: 'mes_cheio', unit_id: un }, adm));
  const item = ok(await S.post(`/api/fleet-master/filhos/itens/${m.id}`, { model_name: 'Chevrolet S10', qty: 1, period_cents: 420000, km_cents: 120, franchise_km: 3000, pickup_location: 'Filial' }, adm)).itens[0];
  ok(await S.post(`/api/fleet-master/filhos/veiculos/${item.id}`, { plate: carro.plate, driver_name: 'Motorista 207' }, adm));
  ok(await S.post(`/api/fleet-master/filhos/pagamentos/${m.id}`, { method: 'boleto', installments: 1, weekend_rule: 'postergar', principal: 1 }, adm));
  const cheio = ok(await S.get(`/api/fleet-master/masters/${m.id}`, adm));
  const inicio = `${isoDay(nowS() - 35 * 86400)}T10:00`;
  const k = ok(await S.post(`/api/fleet-master/masters/${m.id}/gerar-contratos`, { start_at: inicio, vehicles: cheio.itens[0].vehicles.map((v) => v.id), gerar_movimentacao: 1, movement_at: inicio }, adm)).created.map((c) => c.id ?? c);
  // rodou 3.400 km no período: 400 km além da franquia × R$ 1,20 = R$ 480,00
  const calc = ok(await S.post('/api/fleet-master/calcular', { contracts: k, km: { [k[0]]: 43400 } }, adm)).calculated[0];
  assert.equal(calc.total_cents, 420000 + 400 * 120, JSON.stringify(calc.lines));
  ok(await S.post('/api/fleet-master/fechar', { contracts: k }, adm));
  const rasc = ok(await S.post('/api/fleet-master/faturar', { contracts: k }, adm)).drafts[0];
  const apr = ok(await S.post(`/api/fleet-master/faturas/${rasc.id}/aprovar`, {}, adm));
  const f = ok(await S.get(`/api/faturamento/faturas/${apr.invoice_id}`, adm));
  assert.equal(f.total_cents, 468000, 'fatura = mensalidade + km excedente');
  assert.equal(f.unit_effective_id, un, 'a fatura do Fleet fica na unidade do contrato master');
  // por unidade = empresa: a fatura do Fleet entra no filtro da unidade dela
  const lista = ok(await S.get(`/api/faturamento/faturas?unit_id=${un}`, adm)).list;
  assert.ok(lista.some((x) => x.id === f.id), 'aparece na lista de faturas filtrada pela unidade');
});
