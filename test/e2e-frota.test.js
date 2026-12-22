// Teste de ponta a ponta (homologação interna) — Fluxo 3: Frota, com o servidor de verdade e só HTTP com cookie de
// sessão. Compra do carro (valor e data) → manutenção preventiva: OS → requisição da peça no Compras → cotação →
// aprovação na alçada (quem pediu não aprova) → pedido → recebimento com lote → saída do estoque na OS → OS aprovada,
// executada e concluída com conta a pagar em aberto → multa (quem estava com o carro) → defesa no Jurídico → venda do
// carro → conta a receber. Rentabilidade e TCO coerentes (peça e OS contadas uma vez; compra e venda fora da receita).
// Segurança: Lion não aprova nem recebe nem vende; atendente 403; outra empresa 404. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { subir, ok, negado, nowS, isoDay, DAY, modulosNoMesmoBanco, LION } from './e2e-servidor.js';

let S, adm, frotista, comprador, gestor, diretor, almox, juridico, vendedor, atendente, outra;
const X = {};
const hoje = isoDay(nowS());
// 189: a validade do lote é relativa (daqui a um ano). Era '2027-06-30' fixo: a partir de 01/07/2027 a saída da peça na OS
// era recusada ("lote vencido") e o fluxo inteiro passava a falhar sem defeito no código.
const VALIDADE_LOTE = isoDay(nowS() + 365 * DAY);

before(async () => {
  S = await subir('e2e-frota');
  S.empresa(2, 'Outra Locadora');
  S.user('frotista', { perms: ['frota.ver', 'frota.editar', 'manutencao.ver', 'manutencao.editar', 'estoque.ver', 'estoque.movimentar', 'compras.solicitar', 'financeiro.ver', 'financeiro.editar'] });
  S.user('comprador', { perms: ['compras.solicitar', 'compras.gerenciar', 'compras.aprovar', 'estoque.ver'] });
  S.user('gestor', { perms: ['manutencao.ver', 'manutencao.aprovar', 'compras.aprovar', 'estoque.ver', 'frota.ver'] });
  S.user('diretor', { perms: ['compras.aprovar', 'manutencao.aprovar', 'manutencao.ver', 'estoque.ver'] });
  S.user('almox', { perms: ['estoque.ver', 'estoque.movimentar', 'compras.solicitar'] });
  S.user('juridico', { perms: ['juridico.ver', 'juridico.gerenciar', 'frota.ver'] });
  S.user('vendedor', { perms: ['frota.ver', 'frota.editar', 'frota.vender', 'financeiro.ver', 'financeiro.editar', 'painel.ver'] });
  S.user('atendente', { perms: ['frota.ver'] });
  S.user('outra', { role: 'admin', company: 2 });
  adm = await S.login('admin', 'admin123');
  [frotista, comprador, gestor, diretor, almox, juridico, vendedor, atendente, outra] = await Promise.all(['frotista', 'comprador', 'gestor', 'diretor', 'almox', 'juridico', 'vendedor', 'atendente', 'outra'].map((u) => S.login(u)));
  // fornecedor aprovado (entra pelo cadastro do site e é aprovado em Solicitações; aqui direto no banco)
  const d = S.dbx();
  const t = nowS();
  X.sup = Number(d.prepare("INSERT INTO suppliers (company_id, cnpj, name, status, created_at, updated_at) VALUES (1, '11444777000161', 'Auto Peças Cuiabá', 'aprovado', ?, ?)").run(t, t).lastInsertRowid);
  d.close();
});
after(() => S?.stop());

test('compra do carro: valor e data de compra no cadastro; atendente não cadastra; outra empresa não vê', async () => {
  assert.equal((await S.post('/api/frota/veiculos', { plate: 'RVX2B34', brand: 'VW', model: 'Gol' }, atendente)).status, 403);
  const v = ok(await S.post('/api/frota/veiculos', { plate: 'RVX2B34', brand: 'VW', model: 'Gol', year: 2024, km: 20000, category: 'Popular', purchase: '60.000,00', purchase_date: isoDay(nowS() - 400 * DAY) }, frotista));
  X.v = v;
  const det = ok(await S.get(`/api/frota/veiculos/${v.id}`, frotista));
  assert.equal((det.vehicle || det).purchase_cents, 6000000);
  negado(await S.get(`/api/frota/veiculos/${v.id}`, outra), 'carro de outra empresa', [404]);
});

test('OS preventiva → requisição da peça → cotação → alçada (quem pediu não aprova) → pedido → recebimento com lote', async () => {
  // estoque: local e item com lote
  X.loc = ok(await S.post('/api/compras/locais', { name: 'Almoxarifado Cuiabá' }, almox));
  X.oleo = ok(await S.post('/api/compras/itens', { code: 'OLEO5W30', description: 'Óleo 5W30 (litro)', unit: 'L', location_id: X.loc.id, track_lot: '1', track_expiry: '1' }, almox));
  // alçada de compras: até R$ 10 mil, aprovação do nível Diretoria; quem pediu não aprova
  const nivel = ok(await S.post('/api/alcadas/niveis', { name: 'Diretoria', user_ids: [S.dbx().prepare("SELECT id FROM users WHERE username = 'diretor'").pluck().get()] }, adm));
  ok(await S.post('/api/alcadas/regras', { tipo: 'compra', min: '0,00', max: '10.000,00', level1_id: nivel.id }, adm));
  // OS
  const os = ok(await S.post('/api/manutencao/os', { vehicle_id: X.v.id, kind: 'preventiva', km: '20.500', problem: 'Revisão dos 20 mil: troca de óleo', supplier_name: 'Mecânica do Zé', supplier_doc: '11.222.333/0001-81' }, frotista));
  assert.equal(os.status, 'aberta');
  X.os = os;
  // peça em falta: requisição aberta pela OS
  const rq = ok(await S.post(`/api/ligacoes/os/${os.id}/requisicao`, { items: [{ item_id: X.oleo.id, qty: 4 }], location_id: X.loc.id }, frotista));
  X.pid = rq.purchase.id;
  let p = ok(await S.get(`/api/compras/pedidos/${X.pid}`, comprador));
  assert.equal(p.work_order_id, os.id, 'requisição ligada à OS');
  p = ok(await S.post(`/api/compras/pedidos/${X.pid}/cotacoes`, { supplier_id: X.sup, prices: Object.fromEntries(p.items.map((i) => [i.id, '45,00'])) }, comprador));
  p = ok(await S.post(`/api/compras/pedidos/${X.pid}/cotacoes/${p.quotes[0].id}/escolher`, {}, comprador));
  p = ok(await S.post(`/api/compras/pedidos/${X.pid}/enviar`, {}, comprador));
  assert.equal(p.total_cents, 18000);
  // o comprador tem compras.aprovar, mas está fora do nível da alçada; o atendente nem tem a permissão; o Lion não aprova
  negado(await S.post(`/api/compras/pedidos/${X.pid}/aprovar`, { rev: p.rev, total_cents: p.total_cents }, comprador), 'fora da alçada', [403]);
  negado(await S.post(`/api/compras/pedidos/${X.pid}/aprovar`, { rev: p.rev, total_cents: p.total_cents }, atendente), 'atendente', [403]);
  negado(await S.post(`/api/compras/pedidos/${X.pid}/aprovar`, { rev: p.rev, total_cents: p.total_cents }, outra), 'outra empresa', [404]);
  const { db } = await modulosNoMesmoBanco(S.dataDir);
  const C = await import('../src/compras.js');
  assert.throws(() => C.approve(1, LION, X.pid, { rev: p.rev, total_cents: p.total_cents }), /Lion|pessoa|funcion|permiss/i);
  p = ok(await S.post(`/api/compras/pedidos/${X.pid}/aprovar`, { rev: p.rev, total_cents: p.total_cents }, diretor));
  assert.equal(p.status, 'aprovada');
  p = ok(await S.post(`/api/compras/pedidos/${X.pid}/emitir`, {}, comprador));
  assert.match(p.order_code || p.code || '', /PC|RQ/);
  // recebimento com lote e validade; conta a pagar em aberto (não entra na rentabilidade)
  assert.throws(() => C.receive(1, LION, X.pid, {}), /Lion|pessoa|funcion|permiss/i);
  const linha = p.items[0];
  const rec = ok(await S.post(`/api/compras/pedidos/${X.pid}/receber`, { location_id: X.loc.id, lines: [{ purchase_item_id: linha.id, qty: '4', lot: 'L2027A', expiry: VALIDADE_LOTE }] }, almox));
  assert.ok(rec);
  const lotes = ok(await S.get(`/api/compras/itens/${X.oleo.id}/lotes`, almox));
  assert.ok(JSON.stringify(lotes).includes('L2027A'), 'lote no saldo');
  const item = ok(await S.get(`/api/compras/itens/${X.oleo.id}`, almox));
  X.custoMedio = (item.item || item).avg_cost_cents;
  assert.equal(X.custoMedio, 4500, 'custo médio = preço da compra');
  assert.equal(db.prepare('SELECT status FROM purchases WHERE id = ?').pluck().get(X.pid), 'recebida');
});

test('peça sai do estoque na OS; OS aprovada pelo gestor, executada e concluída com conta a pagar em aberto', async () => {
  assert.equal((await S.post(`/api/compras/os/${X.os.id}/pecas`, { item_id: X.oleo.id, qty: 4, location_id: X.loc.id }, atendente)).status, 403);
  ok(await S.post(`/api/compras/os/${X.os.id}/pecas`, { item_id: X.oleo.id, qty: 4, location_id: X.loc.id, lot: 'L2027A' }, frotista));
  const d = S.dbx();
  const saldo = d.prepare('SELECT COALESCE(SUM(qty_milli), 0) FROM stock_balances WHERE item_id = ?').pluck().get(X.oleo.id);
  d.close();
  assert.equal(saldo, 0, 'baixa de estoque');
  // orçamento da oficina: só a mão de obra (a peça já saiu do estoque)
  ok(await S.put(`/api/manutencao/os/${X.os.id}/itens`, { items: [{ kind: 'servico', description: 'Mão de obra da revisão', qty: '1', unit: '150,00' }] }, frotista));
  const env = ok(await S.post(`/api/manutencao/os/${X.os.id}/enviar`, {}, frotista));
  assert.equal(env.status, 'orcamento');
  negado(await S.post(`/api/manutencao/os/${X.os.id}/aprovar`, { total_cents: env.total_cents }, frotista), 'quem edita não aprova', [403]);
  const M = await import('../src/frota/ordens.js');
  assert.throws(() => M.approve(1, LION, X.os.id, { total_cents: env.total_cents }), /permiss|Lion|pessoa/i);
  ok(await S.post(`/api/manutencao/os/${X.os.id}/aprovar`, { total_cents: env.total_cents }, gestor));
  ok(await S.post(`/api/manutencao/os/${X.os.id}/iniciar`, { expected_return: hoje }, frotista));
  const vd = ok(await S.get(`/api/frota/veiculos/${X.v.id}`, frotista));
  assert.equal(vd.vehicle?.status ?? vd.status, 'manutencao', 'carro indisponível durante a OS');
  const fim = ok(await S.post(`/api/manutencao/os/${X.os.id}/concluir`, { final_cost: '150,00', km: '20.520', conta_pagar: true, due_date: hoje }, frotista));
  assert.equal(fim.status, 'concluida');
  X.osFin = fim.fin_entry_id;
  assert.ok(X.osFin, 'conta a pagar da oficina');
  const fe = ok(await S.get('/api/financeiro/lancamentos?status=&audience=fornecedor', frotista)).list.find((x) => x.id === X.osFin);
  assert.deepEqual([fe.status, fe.amount_cents, fe.source], ['aberto', 15000, 'manutencao'], 'nunca paga sozinha');
});

test('multa: o sistema acha quem estava com o carro; defesa gerada no Jurídico (processo de trânsito ligado à multa)', async () => {
  // o carro esteve com um cliente ontem
  const use = ok(await S.post(`/api/frota/veiculos/${X.v.id}/saida`, { kind: 'locacao', customer_name: 'Carlos Condutor', doc: '52998224725', phone: '65999998888', km_out: 20520, start_date: isoDay(nowS() - 3 * DAY), link_justification: 'Locação de balcão registrada no sistema antigo' }, frotista));
  ok(await S.post(`/api/frota/usos/${use.id}/devolucao`, { km_in: 20900, returned_at: hoje }, frotista));
  const m = ok(await S.post('/api/frota/multas', { plate: X.v.plate, infraction_date: isoDay(nowS() - 2 * DAY), ait: 'AIT123456', amount: '195,23', organ: 'DETRAN-MT' }, frotista));
  assert.equal(m.customer_name, 'Carlos Condutor', 'quem estava com o carro na data');
  X.multa = m;
  ok(await S.put(`/api/frota/multas/${m.id}`, { charge: 'nao_cobrar' }, frotista));
  const tpl = ok(await S.post('/api/juridico/modelos', { name: 'Defesa prévia de multa', body: 'Defesa prévia do AIT {{multa.ait}}, placa {{multa.placa}}.' }, juridico));
  assert.equal((await S.post(`/api/ligacoes/multas/${m.id}/defesa`, { stage: 'defesa_previa', template_id: tpl.id }, frotista)).status, 403, 'sem Jurídico: gerenciar');
  negado(await S.post(`/api/ligacoes/multas/${m.id}/defesa`, { stage: 'defesa_previa', template_id: tpl.id }, outra), 'outra empresa', [404]);
  const def = ok(await S.post(`/api/ligacoes/multas/${m.id}/defesa`, { stage: 'defesa_previa', template_id: tpl.id }, juridico));
  assert.ok(def.case_id && def.created);
  const kase = ok(await S.get(`/api/juridico/processos/${def.case_id}`, juridico));
  assert.equal((kase.case || kase).fine_id, m.id);
});

test('venda do carro → conta a receber (fora da receita de locação); rentabilidade e TCO coerentes', async () => {
  const rent0 = ok(await S.get('/api/frota/rentabilidade?periodo=365', vendedor));
  const linha0 = (rent0.vehicles || rent0.list || rent0.rows).find((x) => x.plate === X.v.plate || x.vehicle_id === X.v.id || x.id === X.v.id);
  assert.ok(linha0, JSON.stringify(rent0).slice(0, 300));
  // manutenção = mão de obra da OS + peça do estoque pelo custo médio, uma vez só (a conta a pagar da OS e a da compra não somam de novo)
  assert.equal(linha0.maintenance_cents, 15000 + 4 * X.custoMedio, JSON.stringify(linha0));
  const desm = ok(await S.post('/api/frota/desmobilizacao', { vehicle_id: X.v.id, reason: 'venda', motive: 'Renovação da frota', asking: '52.000,00' }, vendedor));
  assert.equal((await S.post(`/api/frota/desmobilizacao/${desm.id}/concluir`, { amount: '50.000,00', buyer_name: 'Comprador Final', date: hoje, confirm_cents: 5000000 }, atendente)).status, 403);
  const D = await import('../src/frota/desmobilizacao.js');
  assert.throws(() => D.complete(1, LION, desm.id, { amount: '50.000,00', buyer_name: 'x', date: hoje, confirm_cents: 5000000 }), /Lion|pessoa|funcion|permiss/i);
  const fim = ok(await S.post(`/api/frota/desmobilizacao/${desm.id}/concluir`, { amount: '50.000,00', buyer_name: 'Comprador Final', buyer_doc: '52998224725', date: hoje, km: '20.900', confirm_cents: 5000000 }, vendedor));
  const vv = ok(await S.get(`/api/frota/veiculos/${X.v.id}`, vendedor));
  assert.equal(vv.vehicle?.status ?? vv.status, 'vendido');
  assert.ok(fim);
  const cr = ok(await S.post(`/api/ligacoes/desmobilizacao/${desm.id}/conta-receber`, { confirm_cents: 5000000, due_date: hoje }, vendedor));
  const finId = cr.fin_entry_id ?? cr.entry?.id ?? cr.id;
  const fe = ok(await S.get('/api/financeiro/lancamentos?status=&audience=cliente', vendedor)).list.find((x) => x.source === 'frota_venda');
  assert.ok(fe, JSON.stringify(cr).slice(0, 200));
  assert.deepEqual([fe.amount_cents, fe.status], [5000000, 'aberto']);
  assert.equal((await S.post(`/api/ligacoes/desmobilizacao/${desm.id}/conta-receber`, { confirm_cents: 5000000 }, vendedor)).status, 409, 'uma conta por venda');
  void finId;
  // a venda não vira receita de locação; TCO = depreciação (compra − venda) + custos de operação
  const rent1 = ok(await S.get('/api/frota/rentabilidade?periodo=365', vendedor));
  const linha1 = (rent1.vehicles || rent1.list || rent1.rows).find((x) => x.plate === X.v.plate || x.vehicle_id === X.v.id || x.id === X.v.id);
  assert.equal(linha1.revenue_cents, linha0.revenue_cents, 'venda fora da receita');
  const tco = ok(await S.get(`/api/frota/veiculos/${X.v.id}/tco`, vendedor));
  assert.equal(tco.depreciation_cents, 6000000 - 5000000);
  assert.equal(tco.tco_cents, tco.depreciation_cents + tco.operating_cents);
  assert.ok(tco.operating_cents >= 15000 + 4 * X.custoMedio + 19523, `operação inclui OS, peça e multa não cobrada: ${JSON.stringify(tco.breakdown)}`);
  negado(await S.get(`/api/frota/veiculos/${X.v.id}/tco`, outra), 'TCO de outra empresa', [404]);
  assert.equal((await S.get(`/api/frota/veiculos/${X.v.id}/tco`, atendente)).status, 403, 'atendente sem painel/financeiro não vê dinheiro');
});
