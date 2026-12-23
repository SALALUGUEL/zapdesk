// Frente 208 — ENSAIO GERAL, 2ª parte, versão enxuta (servidor de verdade, só HTTP; gateway de pagamento SIMULADO em
// 127.0.0.1 por test/apoio-asaas-falso.js — nada sai para a internet). O mês inteiro de janeiro fica fora do `npm test`
// porque leva minutos: `node scripts/ensaio-mes.mjs --parte2` (docs/ENSAIO-GERAL-208.md).
//   1. a variável só de teste ZAPDESK_TESTE_ASAAS_URL: só loopback, nunca em produção, sem efeito quando ausente;
//   2. reserva paga por Pix: webhook com token errado é recusado, o repetido não baixa duas vezes, a reserva fica como
//      ADIANTAMENTO até a retirada e vira receita do carro usado (decisão do dono de 22/12, P-54);
//   3. (208-01) a fatura de encerramento da reserva paga online também é receita do carro — não some;
//   4. (208-02) fatura paga pela baixa no Caixa mostra recebido = total e saldo zero;
//   5. (208-03) fatura parcelada: soma das parcelas = total, parcela paga conta como recebida, não cancela com parcela paga;
//   6. (208-04/05) Fleet: carro substituto não perde o km do carro que saiu e a medição fechada atualiza o km do carro;
//   7. quem não tem a permissão não libera pagamento, não guarda a chave do gateway nem gera Pix da fatura.
// Sem rede; nenhum dado real (CPF/CNPJ de teste com dígito válido). Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { subir, ok, nowS, isoDay, DAY } from './e2e-servidor.js';
import { subirAsaasFalso } from './apoio-asaas-falso.js';
import { baseDeTeste } from '../src/pagamentos/asaas.js';

let S, G, adm, equipe, fin, ana;
const X = {};
const hoje = isoDay(nowS());
const rent = async () => ok(await S.get(`/api/frota/rentabilidade?de=${hoje}&ate=${hoje}`, adm));
const entregar = (corpo, token = X.token, empresa = 1) => G.entregar(S.base, empresa, token, corpo);
const banco = (f) => { const d = S.dbx(); try { return f(d); } finally { d.close(); } };
const conta = (sql, ...a) => banco((d) => d.prepare(sql).get(...a).n);

before(async () => {
  G = await subirAsaasFalso();
  process.env.ZAPDESK_TESTE_ASAAS_URL = G.base; // o servidor do teste herda: fala com o gateway falso local
  S = await subir('208-ensaio');
  delete process.env.ZAPDESK_TESTE_ASAAS_URL;
  S.user('equipe', { perms: ['reservas.ver', 'reservas.criar', 'reservas.aprovar', 'contratos.ver', 'contratos.emitir', 'crm.ver', 'crm.editar', 'frota.ver', 'frota.editar', 'locacoes.ver', 'locacoes.fechar', 'locacoes.gerenciar'] });
  S.user('financeiro', { perms: ['faturamento.ver', 'faturamento.emitir', 'financeiro.ver', 'financeiro.editar', 'pagamentos.liberar'] });
  S.user('ana', { perms: ['reservas.ver', 'reservas.criar', 'crm.ver', 'crm.editar', 'contratos.ver', 'frota.ver'] }); // atendente padrão
  adm = await S.login('admin', 'admin123');
  [equipe, fin, ana] = [await S.login('equipe'), await S.login('financeiro'), await S.login('ana')];
  // preços, empresa, carro e cliente (como em locacaoFechada)
  const cat = ok(await S.get('/api/lion/catalog', adm));
  const popular = cat.categories.find((c) => c.code === 'popular');
  ok(await S.put(`/api/lion/categories/${popular.id}`, { extra_km_cents: 100 }, adm));
  X.model = ok(await S.post('/api/lion/models', { category_id: popular.id, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 2 }, adm)).id;
  ok(await S.put('/api/lion/km-prices', { category_id: popular.id, model_id: 0, prices: { 1: 0, 100: 2000, 300: 4000, 1000: 7000 } }, adm));
  ok(await S.put('/api/contracts/company', { razao: 'Locadora Exemplo Ltda', cnpj: '11222333000181', city: 'Cuiabá', state: 'MT' }, adm));
  X.carro = ok(await S.post('/api/frota/veiculos', { plate: 'QBE1A23', brand: 'Fiat', model: 'Mobi', km: 10000, category: 'Popular', year: 2025 }, equipe));
  X.cli = ok(await S.post('/api/crm/customers', { name: 'Maria Cliente PF', doc: '52998224725', phone: '65988887777', street: 'Rua A', number: '1', city: 'Cuiabá', state: 'MT', cnh_number: '01234567890', cnh_expires: '2035-01-01' }, equipe));
  X.banco = ok(await S.post('/api/caixa/contas', { name: 'Banco 208', type: 'conta_corrente', opening_balance: '0,00', opening_date: hoje }, fin), 200, 'conta').id;
});
after(async () => { await S?.stop(); await G?.parar(); });

test('208: a variável de teste do gateway só aceita endereço local, nunca em produção, e não muda nada quando ausente', () => {
  assert.equal(baseDeTeste('sandbox', {}), null, 'sem a variável: endereço oficial');
  assert.equal(baseDeTeste('sandbox', { ZAPDESK_TESTE_ASAAS_URL: 'http://127.0.0.1:4010/v3/' }), 'http://127.0.0.1:4010/v3');
  assert.equal(baseDeTeste('sandbox', { ZAPDESK_TESTE_ASAAS_URL: 'http://localhost:4010' }), 'http://localhost:4010');
  assert.equal(baseDeTeste('producao', { ZAPDESK_TESTE_ASAAS_URL: 'http://127.0.0.1:4010' }), null, 'em produção a variável é ignorada');
  for (const u of ['https://api.asaas.com/v3', 'http://exemplo.com:4010', 'http://127.0.0.1.exemplo.com:80', 'http://10.0.0.5:4010', 'https://127.0.0.1:4010', 'http://127.0.0.1', 'http://usuario@127.0.0.1:4010'])
    assert.equal(baseDeTeste('sandbox', { ZAPDESK_TESTE_ASAAS_URL: u }), null, `recusa ${u}`);
});

test('208: só o administrador guarda a chave do gateway; sem permissão ninguém libera pagamento', async () => {
  assert.equal((await S.put('/api/integracoes/gateway_pagamento/credenciais/api_key', { value: G.G.chave }, fin)).status, 403, 'financeiro não guarda a chave');
  assert.equal((await S.put('/api/integracoes/gateway_pagamento/credenciais/api_key', { value: G.G.chave }, ana)).status, 403);
  ok(await S.put('/api/integracoes/gateway_pagamento/credenciais/api_key', { value: G.G.chave }, adm), 200, 'chave');
  assert.equal((await S.post('/api/pagamentos/config/token-webhook', {}, fin)).status, 403, 'financeiro não gera o token do webhook');
  X.token = ok(await S.post('/api/pagamentos/config/token-webhook', {}, adm), 200, 'token').token;
  assert.ok(X.token && X.token.length >= 20);
  X.gateway = ok(await S.post('/api/caixa/contas', { name: 'Gateway (simulado)', type: 'gateway', opening_balance: '0,00', opening_date: hoje }, fin), 200, 'conta gateway').id;
  // pedido aprovado
  const T0 = Math.floor((nowS() + 5 * DAY) / 3600) * 3600;
  const r = ok(await S.post('/api/lion/reservations', { model_id: X.model, start_at: T0, end_at: T0 + 3 * DAY, km_package: '300', protection: 'prata', customer_name: 'Maria Cliente PF', customer_doc: '52998224725', customer_phone: '65988887777' }, equipe));
  ok(await S.post(`/api/lion/reservations/${r.id}/decision`, { decision: 'aprovar', justification: 'Cliente conferido' }, equipe));
  X.resv = r.id;
  X.det = ok(await S.get(`/api/lion/reservations/${r.id}`, equipe));
  X.total = X.det.approved_total_cents;
  assert.equal((await S.post(`/api/lion/reservations/${r.id}/checkout`, {}, ana)).status, 403, 'atendente não libera pagamento');
  assert.equal((await S.post(`/api/lion/reservations/${r.id}/checkout`, {}, equipe)).status, 403, 'quem aprova a reserva não libera o pagamento');
  X.pay = ok(await S.post(`/api/lion/reservations/${r.id}/checkout`, {}, fin), 200, 'liberar pagamento');
  assert.ok(X.pay.provider_ref, 'cobrança criada no gateway');
  assert.equal(G.cobranca(X.pay.provider_ref).valueCents, X.total, 'a cobrança no gateway tem o valor aprovado');
  assert.ok(G.G.chamadas.length > 0 && G.G.chamadas.every((c) => c.chave_ok), 'toda chamada foi ao gateway falso local, com a chave guardada');
});

test('208: webhook com token errado é recusado; o certo confirma a reserva; repetido não baixa duas vezes; fica como adiantamento', async () => {
  const ev = G.pagar(X.pay.provider_ref, { forma: 'PIX', data: hoje });
  for (const [tk, emp] of [['token-errado-000000000000000000', 1], [null, 1], [X.token, 999]]) {
    const r = await entregar(ev, tk, emp);
    assert.ok(r.status >= 400, `recusado (token ${tk ? 'presente' : 'ausente'}, empresa ${emp}): ${r.status}`);
  }
  assert.equal(ok(await S.get(`/api/lion/reservations/${X.resv}`, equipe)).status, 'aguardando_pagamento', 'nada mudou com o webhook recusado');
  assert.equal(conta("SELECT COUNT(*) AS n FROM fin_entries WHERE source = 'reserva_online'"), 0);
  const r1 = await entregar(ev);
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  await entregar(ev); // o MESMO evento outra vez
  await entregar(G.evento('PAYMENT_CONFIRMED', X.pay.provider_ref)); // outro evento do mesmo pagamento
  assert.equal(ok(await S.get(`/api/lion/reservations/${X.resv}`, equipe)).status, 'confirmada');
  assert.equal(conta("SELECT COUNT(*) AS n FROM fin_entries WHERE source = 'reserva_online' AND status = 'pago' AND amount_cents = ?", X.total), 1, 'um lançamento só');
  assert.equal(conta('SELECT COUNT(*) AS n FROM fin_movements WHERE account_id = ? AND amount_cents = ?', X.gateway, X.total), 1, 'uma entrada só na conta do gateway');
  assert.equal(ok(await S.get('/api/caixa/contas', fin)).list.find((a) => a.id === X.gateway).balance_cents, X.total);
  // reserva paga e carro ainda não retirado: ADIANTAMENTO, fora da receita de qualquer carro
  const t = (await rent()).totals;
  assert.equal(t.adiantamento_clientes_cents, X.total, 'adiantamento = o que o cliente pagou');
  assert.equal(t.revenue_reserva_online_cents, 0);
  // reserva confirmada não é cancelada pela tela (só pelo estorno no gateway); a mensagem diz o caminho
  const c = await S.post(`/api/lion/reservations/${X.resv}/cancel`, { justification: 'Cliente desistiu' }, equipe);
  assert.equal(c.status, 400);
  assert.match(c.body.error, /confirmada.*gateway/i);
});

test('208-01: na retirada o pagamento online vira receita do carro; a fatura de encerramento soma (não some)', async () => {
  ok(await S.post('/api/contracts', { reservation_id: X.resv, override_reason: 'Documentos conferidos no balcão' }, equipe));
  const use = ok(await S.post(`/api/frota/veiculos/${X.carro.id}/saida`, { kind: 'locacao', reservation_id: X.resv, km_out: 10000, start_date: hoje }, equipe));
  let r = await rent();
  assert.equal(r.totals.adiantamento_clientes_cents, 0, 'saiu do adiantamento');
  assert.equal(r.list.find((c) => c.plate === 'QBE1A23').revenue_reserva_online_cents, X.total, 'virou receita do carro usado');
  // devolução com km excedente → fechamento com cobrança → fatura só do que faltou (o pagamento online é abatido)
  ok(await S.post(`/api/frota/usos/${use.id}/devolucao`, { km_in: 11500, returned_at: isoDay(X.det.end_at) }, equipe));
  const closing = ok(await S.post(`/api/rent/reservas/${X.resv}/fechamento`, { returned_at: X.det.end_at }, equipe));
  assert.ok(closing.net_cents > 0, 'o fechamento tem cobrança (km excedente)');
  const lote = ok(await S.post('/api/faturamento/lote', { origem: 'rac', ids: [X.resv], emitir: true, issue_date: hoje, due_date: hoje }, fin), 200, 'faturar');
  assert.equal(lote.emitted.length, 1, JSON.stringify(lote.errors));
  X.fatura = ok(await S.get(`/api/faturamento/faturas/${lote.emitted[0].invoice_id}`, fin));
  assert.equal(X.fatura.total_cents, closing.net_cents, 'a fatura cobra só o que faltou: o pagamento online foi abatido');
  r = await rent();
  const carro = r.list.find((c) => c.plate === 'QBE1A23');
  assert.equal(carro.revenue_cents, X.total + closing.net_cents, 'receita do carro = pagamento online + fatura de encerramento');
  assert.equal(r.totals.adiantamento_clientes_cents, 0);
});

test('208: Pix da fatura gerado pela plataforma dá baixa sozinho, uma vez; atendente não gera cobrança', async () => {
  assert.equal((await S.post(`/api/pagamentos/faturas/${X.fatura.id}/cobrancas`, { tipo: 'pix' }, ana)).status, 403);
  const g = ok(await S.post(`/api/pagamentos/faturas/${X.fatura.id}/cobrancas`, { tipo: 'pix' }, fin), 200, 'gerar Pix');
  const c = g.list[0];
  assert.equal(G.cobranca(c.provider_ref).valueCents, X.fatura.total_cents);
  assert.equal((await S.post(`/api/pagamentos/faturas/${X.fatura.id}/cobrancas`, { tipo: 'boleto' }, fin)).status, 409, 'segunda cobrança em aberto é recusada');
  const ev = G.pagar(c.provider_ref, { forma: 'PIX', data: hoje });
  const w = await entregar(ev);
  assert.equal(w.body.result, 'baixa_registrada', JSON.stringify(w.body));
  assert.equal((await entregar(ev)).status, 200, 'o repetido é aceito e ignorado');
  const f = ok(await S.get(`/api/faturamento/faturas/${X.fatura.id}`, fin));
  assert.equal(f.status, 'paga');
  assert.equal(f.received_cents, f.total_cents);
  assert.equal(f.balance_cents, 0);
  assert.equal(ok(await S.get('/api/caixa/contas', fin)).list.find((a) => a.id === X.gateway).balance_cents, X.total + f.total_cents, 'entrou uma vez só na conta do gateway');
});

test('208-02 e 208-03: fatura paga pelo Caixa mostra recebido = total; parcelada soma o total e conta a parcela paga', async () => {
  const rascunho = async (valor, extra = {}) => ok(await S.post('/api/faturamento/rascunhos', { customer_doc: '52998224725', customer_name: 'Maria Cliente PF', issue_date: hoje, due_date: hoje, items: [{ description: 'Locação mensal (fictício)', unit: valor, category: 'locacao' }], ...extra }, fin), 200, 'rascunho');
  const parcelas = (fid) => banco((d) => d.prepare('SELECT id, amount_cents, status FROM fin_entries WHERE source_ref LIKE ? ORDER BY due_date, id').all(`fatura:${fid}%`));
  // à vista, paga pela baixa no Caixa (o caminho de todo dia)
  const a = ok(await S.post(`/api/faturamento/rascunhos/${(await rascunho('500,00')).id}/emitir`, {}, fin), 200, 'emitir');
  ok(await S.post(`/api/caixa/baixar/${parcelas(a.id)[0].id}`, { account_id: X.banco, paid: '500,00', paid_at: hoje }, fin), 200, 'baixa');
  const fa = ok(await S.get(`/api/faturamento/faturas/${a.id}`, fin));
  assert.equal(fa.status, 'paga');
  assert.equal(fa.received_cents, 50000, 'recebido = total (antes vinha R$ 0,00)');
  assert.equal(fa.balance_cents, 0, 'saldo zero (antes vinha o total)');
  // parcelada: R$ 1.000,00 em 3 e R$ 100,00 em 7
  const p3 = ok(await S.post(`/api/faturamento/rascunhos/${(await rascunho('1.000,00', { parcelas: 3, intervalo_dias: 30 })).id}/emitir`, {}, fin));
  const p7 = ok(await S.post(`/api/faturamento/rascunhos/${(await rascunho('100,00', { parcelas: 7, intervalo_dias: 30 })).id}/emitir`, {}, fin));
  const l3 = parcelas(p3.id); const l7 = parcelas(p7.id);
  assert.deepEqual(l3.map((x) => x.amount_cents), [33334, 33333, 33333]);
  assert.equal(l7.length, 7);
  assert.equal(l7.reduce((s, x) => s + x.amount_cents, 0), 10000, 'soma das 7 parcelas = total');
  ok(await S.post(`/api/caixa/baixar/${l3[0].id}`, { account_id: X.banco, paid: '333,34', paid_at: hoje }, fin));
  let f = ok(await S.get(`/api/faturamento/faturas/${p3.id}`, fin));
  assert.equal(f.status, 'emitida');
  assert.equal(f.received_cents, 33334, 'a parcela paga conta como recebida (antes: R$ 0,00)');
  assert.equal(f.balance_cents, 66666, 'o saldo é o que falta (antes: o total)');
  const c = await S.post(`/api/faturamento/faturas/${p3.id}/cancelar`, { reason: 'Cancelar com parcela paga' }, fin);
  assert.equal(c.body.code, 'PARCELA_PAGA');
  // a menos é recusado (não existe desconto na liquidação); a mais entra como juros
  assert.equal((await S.post(`/api/caixa/baixar/${l3[1].id}`, { account_id: X.banco, paid: '323,33', paid_at: hoje }, fin)).status, 409);
  ok(await S.post(`/api/caixa/baixar/${l3[1].id}`, { account_id: X.banco, paid: '343,33', paid_at: hoje }, fin));
  ok(await S.post(`/api/caixa/baixar/${l3[2].id}`, { account_id: X.banco, paid: '333,33', paid_at: hoje }, fin));
  f = ok(await S.get(`/api/faturamento/faturas/${p3.id}`, fin));
  assert.equal(f.status, 'paga');
  assert.equal(f.received_cents, 100000);
  assert.equal(f.balance_cents, 0);
  // sem parcela paga, cancelar tira as 7 cobranças
  ok(await S.post(`/api/faturamento/faturas/${p7.id}/cancelar`, { reason: 'Fatura emitida por engano' }, fin));
  assert.ok(parcelas(p7.id).every((x) => x.status === 'cancelado'));
});

test('208-04 e 208-05: Fleet — o carro substituto não perde o km do que saiu e a medição fechada atualiza o km do carro', async () => {
  const titular = ok(await S.post('/api/frota/veiculos', { plate: 'QFL1A11', brand: 'Chevrolet', model: 'S10', km: 20000, category: 'Pickup', year: 2025 }, adm));
  const reserva = ok(await S.post('/api/frota/veiculos', { plate: 'QFL2B22', brand: 'Chevrolet', model: 'S10', km: 5000, category: 'Pickup', year: 2025 }, adm));
  const ent = ok(await S.get('/api/empresas', adm)).list[0].id;
  const m = ok(await S.post('/api/fleet-master/masters', { entity_id: ent, kind: 'fleet', charge_km_excess: 1, customer_name: 'Empresa Cliente Ltda', customer_doc: '11444777000161', customer_email: 'frota@exemplo.example', renewal_type: 'mes_cheio' }, adm), 200, 'master');
  const item = (ok(await S.post(`/api/fleet-master/filhos/itens/${m.id}`, { model_name: 'Chevrolet S10', qty: 1, period_cents: 400000, km_cents: 100, franchise_km: 1000, pickup_location: 'Matriz' }, adm)).itens || [])[0];
  ok(await S.post(`/api/fleet-master/filhos/veiculos/${item.id}`, { plate: 'QFL1A11', driver_name: 'Motorista' }, adm));
  ok(await S.post(`/api/fleet-master/filhos/pagamentos/${m.id}`, { method: 'boleto', installments: 1, weekend_rule: 'postergar', principal: 1 }, adm));
  const cheio = ok(await S.get(`/api/fleet-master/masters/${m.id}`, adm));
  const inicio = `${hoje}T08:00`;
  const g = ok(await S.post(`/api/fleet-master/masters/${m.id}/gerar-contratos`, { start_at: inicio, vehicles: ((cheio.itens || [])[0]?.vehicles || []).map((v) => v.id), gerar_movimentacao: 1, movement_at: inicio }, adm), 200, 'gerar contratos');
  const cid = (g.created || []).map((k) => k.id ?? k.contract_id ?? k)[0];
  const linha = () => banco((d) => d.prepare('SELECT plate, start_km, end_km, vehicle_id FROM fm_contracts WHERE id = ?').get(cid));
  const km = (id) => banco((d) => d.prepare('SELECT km FROM fleet_vehicles WHERE id = ?').get(id).km);
  assert.equal(linha().start_km, 20000);
  // o titular rodou 800 km e vai para a oficina; entra a reserva com 5.000 km no hodômetro
  ok(await S.post(`/api/fleet-master/contratos/${cid}/substituir`, { plate: 'QFL2B22', reason: 'Titular na oficina', at: `${hoje}T09:00`, old_km: 20800, new_km: 5000 }, adm), 200, 'substituir');
  assert.equal(linha().plate, 'QFL2B22');
  assert.equal(linha().start_km, 4200, 'km de partida ajustado: 5.000 − 800 já rodados (antes ficava 5.000 e os 800 km sumiam)');
  assert.equal(km(titular.id), 20800, 'o titular fica com o km da devolução');
  // medição: o substituto está com 5.700 km → rodou 800 + 700 = 1.500 km no mês; franquia 1.000 → 500 km excedentes
  const calc = ok(await S.post('/api/fleet-master/calcular', { contracts: [cid], km: { [cid]: 5700 } }, adm), 200, 'calcular');
  const total = banco((d) => d.prepare('SELECT calc_total_cents AS n FROM fm_contracts WHERE id = ?').get(cid).n);
  assert.equal(total, 400000 + 500 * 100, `mensalidade + 500 km excedentes (${JSON.stringify(calc).slice(0, 200)})`);
  assert.equal(km(reserva.id), 5000, 'calcular não mexe no cadastro');
  ok(await S.post('/api/fleet-master/fechar', { contracts: [cid] }, adm), 200, 'fechar');
  assert.equal(km(reserva.id), 5700, 'a medição fechada leva o hodômetro ao cadastro do carro (antes ficava 5.000)');
  // nunca para trás: reabrir e fechar com hodômetro menor não diminui o km do carro
  ok(await S.post('/api/fleet-master/reabrir', { contracts: [cid] }, adm), 200, 'reabrir');
  ok(await S.post('/api/fleet-master/calcular', { contracts: [cid], km: { [cid]: 5600 } }, adm));
  ok(await S.post('/api/fleet-master/fechar', { contracts: [cid] }, adm));
  assert.equal(km(reserva.id), 5700, 'o km do cadastro não volta');
});
