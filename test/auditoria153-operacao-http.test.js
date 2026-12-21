// Auditoria final 153 — Frota, Manutenção, Sinistros/Seguros, Combustível/Pedágio, Compras/Estoque e Patrimônio pelo
// servidor de verdade (só HTTP com cookie de sessão, como a tela faz). Cobre as rotas que até aqui só tinham teste nas
// funções: reprovação de OS e de compra, retirada de cotação, transferência entre locais, chaves, preventiva
// (agendar/feito), rodízio e custo de pneus, recall (carro na campanha e situação), propostas de venda, sinistro
// (imobilizar/liberar/cobrar), pedágio (destino e repasse), patrimônio (transferência e depreciação).
// Em cada uma: quem não tem a permissão recebe 403, outra empresa recebe 404. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { subir, ok, negado, nowS, isoDay, DAY } from './e2e-servidor.js';

let S, adm, frotista, gestor, comprador, almox, leitor, outra, semfin;
const X = {};
const hoje = isoDay(nowS());
const dia = (n) => isoDay(nowS() + n * DAY);

before(async () => {
  S = await subir('auditoria153');
  S.empresa(2, 'Outra Locadora');
  S.user('frotista', { perms: ['frota.ver', 'frota.editar', 'manutencao.ver', 'manutencao.editar', 'sinistros.ver', 'sinistros.editar', 'financeiro.ver', 'financeiro.editar', 'estoque.ver', 'estoque.movimentar'] });
  S.user('semfin', { perms: ['frota.ver', 'frota.editar'] });
  S.user('gestor', { perms: ['manutencao.ver', 'manutencao.aprovar', 'compras.aprovar', 'frota.ver', 'frota.vender', 'sinistros.ver', 'sinistros.decidir', 'financeiro.ver', 'financeiro.editar', 'estoque.ver'] });
  S.user('comprador', { perms: ['compras.solicitar', 'compras.gerenciar', 'estoque.ver'] });
  S.user('almox', { perms: ['estoque.ver', 'estoque.movimentar'] });
  S.user('leitor', { perms: ['frota.ver', 'manutencao.ver', 'sinistros.ver', 'estoque.ver', 'patrimonio.ver'] });
  S.user('outra', { role: 'admin', company: 2 });
  adm = await S.login('admin', 'admin123');
  [frotista, gestor, comprador, almox, leitor, outra, semfin] = await Promise.all(['frotista', 'gestor', 'comprador', 'almox', 'leitor', 'outra', 'semfin'].map((u) => S.login(u)));
  const d = S.dbx();
  const t = nowS();
  X.sup = Number(d.prepare("INSERT INTO suppliers (company_id, cnpj, name, status, created_at, updated_at) VALUES (1, '11444777000161', 'Auto Peças Cuiabá', 'aprovado', ?, ?)").run(t, t).lastInsertRowid);
  X.sup2 = Number(d.prepare("INSERT INTO suppliers (company_id, cnpj, name, status, created_at, updated_at) VALUES (1, '11222333000181', 'Peças do Porto', 'aprovado', ?, ?)").run(t, t).lastInsertRowid);
  d.close();
  X.v = ok(await S.post('/api/frota/veiculos', { plate: 'AUD1A53', brand: 'Fiat', model: 'Mobi', year: 2024, km: 20000, category: 'Popular' }, frotista));
  X.v2 = ok(await S.post('/api/frota/veiculos', { plate: 'AUD2B53', brand: 'Fiat', model: 'Mobi', year: 2024, km: 15000, category: 'Popular' }, frotista));
});
after(() => S?.stop());

test('OS: reprovação do orçamento exige motivo e permissão; volta para aberta; outra empresa 404', async () => {
  const os = ok(await S.post('/api/manutencao/os', { vehicle_id: X.v.id, kind: 'corretiva', km: '20.100', problem: 'Barulho no freio', supplier_name: 'Mecânica do Zé' }, frotista));
  ok(await S.put(`/api/manutencao/os/${os.id}/itens`, { items: [{ kind: 'servico', description: 'Pastilhas', qty: '1', unit: '320,00' }] }, frotista));
  ok(await S.post(`/api/manutencao/os/${os.id}/enviar`, {}, frotista));
  negado(await S.post(`/api/manutencao/os/${os.id}/reprovar`, { reason: 'caro demais' }, frotista), 'sem manutencao.aprovar', [403]);
  negado(await S.post(`/api/manutencao/os/${os.id}/reprovar`, { reason: 'caro demais' }, outra), 'outra empresa', [404]);
  assert.equal((await S.post(`/api/manutencao/os/${os.id}/reprovar`, {}, gestor)).status, 400, 'sem motivo');
  const r = ok(await S.post(`/api/manutencao/os/${os.id}/reprovar`, { reason: 'Pedir outro orçamento' }, gestor));
  assert.equal(r.status, 'aberta');
  assert.equal(r.reject_reason, 'Pedir outro orçamento');
  const rev = ok(await S.get('/api/manutencao/revisoes', leitor));
  assert.ok(Array.isArray(rev.list));
});

test('Compras: retirar cotação, reprovar requisição (com motivo, só quem aprova), transferência entre locais', async () => {
  X.loc = ok(await S.post('/api/compras/locais', { name: 'Almoxarifado Cuiabá' }, almox));
  X.loc2 = ok(await S.post('/api/compras/locais', { name: 'Loja VG' }, almox));
  X.item = ok(await S.post('/api/compras/itens', { code: 'FILTRO1', description: 'Filtro de óleo', unit: 'UN', location_id: X.loc.id }, almox));
  ok(await S.post('/api/compras/movimentos/entrada', { item_id: X.item.id, location_id: X.loc.id, qty: '5', unit_cost: '30,00', doc_ref: 'NF 1' }, almox));
  // transferência: sem permissão 403, outra empresa 404, mesmo local 400; saldo muda nos dois locais
  negado(await S.post('/api/compras/movimentos/transferencia', { item_id: X.item.id, from_location_id: X.loc.id, to_location_id: X.loc2.id, qty: '2' }, leitor), 'leitor', [403]);
  negado(await S.post('/api/compras/movimentos/transferencia', { item_id: X.item.id, from_location_id: X.loc.id, to_location_id: X.loc2.id, qty: '2' }, outra), 'outra empresa', [404]);
  assert.equal((await S.post('/api/compras/movimentos/transferencia', { item_id: X.item.id, from_location_id: X.loc.id, to_location_id: X.loc.id, qty: '2' }, almox)).status, 400);
  ok(await S.post('/api/compras/movimentos/transferencia', { item_id: X.item.id, from_location_id: X.loc.id, to_location_id: X.loc2.id, qty: '2' }, almox));
  const it = ok(await S.get(`/api/compras/itens/${X.item.id}`, almox));
  const saldo = Object.fromEntries((it.balances || it.stock || []).map((s) => [s.location_id, s.qty_milli ?? s.qty]));
  assert.ok(saldo[X.loc.id] === 3000 || saldo[X.loc.id] === 3, `saldo origem ${JSON.stringify(saldo)}`);
  assert.ok(saldo[X.loc2.id] === 2000 || saldo[X.loc2.id] === 2, `saldo destino ${JSON.stringify(saldo)}`);
  // requisição com duas cotações; retira uma; envia; reprova
  let p = ok(await S.post('/api/compras/pedidos', { title: 'Filtros', items: [{ item_id: X.item.id, qty: '10' }], location_id: X.loc.id }, comprador));
  p = ok(await S.post(`/api/compras/pedidos/${p.id}/cotacoes`, { supplier_id: X.sup, prices: Object.fromEntries(p.items.map((i) => [i.id, '28,00'])) }, comprador));
  p = ok(await S.post(`/api/compras/pedidos/${p.id}/cotacoes`, { supplier_id: X.sup2, prices: Object.fromEntries(p.items.map((i) => [i.id, '29,00'])) }, comprador));
  assert.equal(p.quotes.length, 2);
  negado(await S.post(`/api/compras/pedidos/${p.id}/cotacoes/${p.quotes[1].id}/retirar`, {}, almox), 'almox não é comprador', [403]);
  p = ok(await S.post(`/api/compras/pedidos/${p.id}/cotacoes/${p.quotes[1].id}/retirar`, { reason: 'fornecedor desistiu' }, comprador));
  assert.equal(p.quotes.filter((q) => !q.removed_at).length, 1);
  p = ok(await S.post(`/api/compras/pedidos/${p.id}/cotacoes/${p.quotes.find((q) => !q.removed_at).id}/escolher`, {}, comprador));
  p = ok(await S.post(`/api/compras/pedidos/${p.id}/enviar`, {}, comprador));
  assert.equal(p.status, 'aguardando_aprovacao');
  negado(await S.post(`/api/compras/pedidos/${p.id}/reprovar`, { reason: 'x' }, comprador), 'comprador sem compras.aprovar', [403]);
  negado(await S.post(`/api/compras/pedidos/${p.id}/reprovar`, { reason: 'x' }, outra), 'outra empresa', [404]);
  assert.equal((await S.post(`/api/compras/pedidos/${p.id}/reprovar`, {}, gestor)).status, 400);
  p = ok(await S.post(`/api/compras/pedidos/${p.id}/reprovar`, { reason: 'Comprar só 5' }, gestor));
  assert.equal(p.status, 'aberta');
});

test('Frota: chaves (cadastro, retirada, devolução) e preventiva (agendar e registrar feito) por HTTP', async () => {
  negado(await S.post(`/api/frota/veiculos/${X.v.id}/chaves`, { label: 'Principal' }, leitor), 'leitor', [403]);
  negado(await S.post(`/api/frota/veiculos/${X.v.id}/chaves`, { label: 'Principal' }, outra), 'outra empresa', [404]);
  let k = ok(await S.post(`/api/frota/veiculos/${X.v.id}/chaves`, { label: 'Principal', hook: 'A1' }, frotista));
  const key = (k.list || k.keys || k)[0];
  assert.ok(key?.id);
  k = ok(await S.post(`/api/frota/chaves/${key.id}/retirada`, { holder_name: 'Manobrista João', expected_back: dia(1) }, frotista));
  assert.equal((await S.post(`/api/frota/chaves/${key.id}/retirada`, { holder_name: 'Outro' }, frotista)).status, 409, 'chave já fora');
  k = ok(await S.post(`/api/frota/chaves/${key.id}/devolucao`, {}, frotista));
  const lista = ok(await S.get(`/api/frota/veiculos/${X.v.id}/chaves`, leitor));
  assert.equal((lista.list || lista.keys || lista)[0].status, 'no_quadro');
  // preventiva: plano → aplica ao carro → agenda → registra feito
  const plano = ok(await S.post('/api/frota/preventiva/planos', { name: 'Plano Mobi', items: [{ name: 'Troca de óleo', every_km: 10000, every_months: 12 }] }, frotista));
  ok(await S.put(`/api/frota/veiculos/${X.v.id}/preventiva/plano`, { plan_id: plano.id }, frotista));
  const pm = ok(await S.get(`/api/frota/veiculos/${X.v.id}/preventiva`, leitor));
  const item = (pm.items || pm.list)[0];
  assert.ok(item?.item_id, JSON.stringify(pm).slice(0, 300));
  negado(await S.post(`/api/frota/veiculos/${X.v.id}/preventiva/agendar`, { item_id: item.item_id, date: dia(3) }, leitor), 'leitor', [403]);
  ok(await S.post(`/api/frota/veiculos/${X.v.id}/preventiva/agendar`, { item_id: item.item_id, date: dia(3) }, frotista));
  ok(await S.post(`/api/frota/veiculos/${X.v.id}/preventiva/feito`, { item_id: item.item_id, date: hoje, km: '20.200', cost: '250,00', supplier_name: 'Oficina A' }, frotista));
  negado(await S.get(`/api/frota/veiculos/${X.v.id}/preventiva`, outra), 'outra empresa', [404]);
});

test('Pneus (rodízio e custo por km) e recall (carro na campanha e situação) por HTTP', async () => {
  const a = ok(await S.post('/api/frota/pneus', { code: 'P1', brand: 'Pirelli', size: '175/70 R14', purchase: '400,00', tread_new_mm: '8', vehicle_id: X.v.id, position: 'de', km: '20000' }, frotista));
  const b = ok(await S.post('/api/frota/pneus', { code: 'P2', brand: 'Pirelli', size: '175/70 R14', purchase: '400,00', tread_new_mm: '8', vehicle_id: X.v.id, position: 'dd', km: '20000' }, frotista));
  negado(await S.post(`/api/frota/veiculos/${X.v.id}/pneus/rodizio`, { km: '20300', moves: [{ tire_id: a.id, position: 'dd' }, { tire_id: b.id, position: 'de' }] }, leitor), 'leitor', [403]);
  ok(await S.post(`/api/frota/veiculos/${X.v.id}/pneus/rodizio`, { km: '20300', moves: [{ tire_id: a.id, position: 'dd' }, { tire_id: b.id, position: 'de' }] }, frotista));
  const pa = ok(await S.get(`/api/frota/pneus/${a.id}`, leitor));
  assert.equal((pa.tire || pa).position, 'dd');
  const custo = ok(await S.get('/api/frota/pneus-custo', leitor));
  assert.ok(custo && typeof custo === 'object');
  negado(await S.get(`/api/frota/pneus/${a.id}`, outra), 'outra empresa', [404]);
  // recall
  const rc = ok(await S.post('/api/frota/recalls', { title: 'Airbag', brand: 'Fiat', model: 'Mobi', year_from: 2023, year_to: 2025, description: 'Troca do insuflador', source: 'site da montadora' }, frotista));
  const rid = rc.id || rc.recall?.id;
  ok(await S.post(`/api/frota/recalls/${rid}/procurar`, {}, frotista));
  const det = ok(await S.get(`/api/frota/recalls/${rid}`, leitor));
  const cars = det.vehicles || det.cars || [];
  assert.ok(cars.some((c) => c.vehicle_id === X.v.id), 'carro do modelo/ano entra na campanha');
  const rv = cars.find((c) => c.vehicle_id === X.v.id);
  negado(await S.put(`/api/frota/recall-carros/${rv.id}`, { status: 'agendado', scheduled_date: dia(5) }, leitor), 'leitor', [403]);
  negado(await S.put(`/api/frota/recall-carros/${rv.id}`, { status: 'agendado', scheduled_date: dia(5) }, outra), 'outra empresa', [404]);
  assert.equal((await S.put(`/api/frota/recall-carros/${rv.id}`, { status: 'agendado' }, frotista)).status, 400, 'agendado sem data');
  ok(await S.put(`/api/frota/recall-carros/${rv.id}`, { status: 'agendado', scheduled_date: dia(5) }, frotista));
  const vr = ok(await S.get(`/api/frota/veiculos/${X.v.id}/recalls`, leitor));
  assert.ok(JSON.stringify(vr).includes('agendado'));
});

test('Venda do carro: anúncio, proposta, aceitar só com frota.vender e valor confirmado', async () => {
  const meta = ok(await S.get('/api/frota/venda/meta', leitor));
  assert.ok(meta && typeof meta === 'object');
  ok(await S.put(`/api/frota/veiculos/${X.v2.id}/valor-mercado`, { value: '62.000,00', source: 'avaliação de loja' }, frotista));
  const d = ok(await S.post('/api/frota/desmobilizacao', { vehicle_id: X.v2.id, reason: 'venda', motive: 'Renovação', asking: '65.000,00' }, frotista));
  ok(await S.put(`/api/frota/desmobilizacao/${d.id}/anuncio`, { channel: 'Loja própria', url: '', asking: '64.000,00' }, frotista));
  negado(await S.post(`/api/frota/desmobilizacao/${d.id}/propostas`, { buyer_name: 'Comprador', amount: '60.000,00' }, leitor), 'leitor', [403]);
  const o = ok(await S.post(`/api/frota/desmobilizacao/${d.id}/propostas`, { buyer_name: 'Comprador Final', buyer_doc: '52998224725', amount: '60.000,00', valid_until: dia(10) }, frotista));
  const offer = (o.offers || []).find((x) => x.buyer_name === 'Comprador Final');
  assert.ok(offer, JSON.stringify(o).slice(0, 300));
  negado(await S.post(`/api/frota/desmobilizacao/${d.id}/propostas/${offer.id}/aceitar`, { confirm_cents: 6000000 }, frotista), 'sem frota.vender', [403]);
  negado(await S.post(`/api/frota/desmobilizacao/${d.id}/propostas/${offer.id}/aceitar`, { confirm_cents: 6000000 }, outra), 'outra empresa', [404]);
  assert.equal((await S.post(`/api/frota/desmobilizacao/${d.id}/propostas/${offer.id}/aceitar`, { confirm_cents: 1 }, gestor)).status, 400, 'valor não confirmado');
  const ac = ok(await S.post(`/api/frota/desmobilizacao/${d.id}/propostas/${offer.id}/aceitar`, { confirm_cents: 6000000 }, gestor));
  assert.equal(ac.status, 'proposta_aceita');
});

test('Sinistro: imobilizar/liberar o carro e cobrar o cliente (decisão humana, conta em aberto)', async () => {
  const c = ok(await S.post('/api/sinistros/sinistros', { vehicle_id: X.v.id, kind: 'colisao', description: 'Para-choque amassado', customer_name: 'Fulano', driver_doc: '52998224725' }, frotista));
  negado(await S.post(`/api/sinistros/sinistros/${c.id}/imobilizar`, {}, leitor), 'leitor', [403]);
  negado(await S.post(`/api/sinistros/sinistros/${c.id}/imobilizar`, {}, outra), 'outra empresa', [404]);
  ok(await S.post(`/api/sinistros/sinistros/${c.id}/imobilizar`, {}, frotista));
  let v = ok(await S.get(`/api/frota/veiculos/${X.v.id}`, leitor));
  assert.equal((v.vehicle || v).status, 'sinistrado');
  ok(await S.post(`/api/sinistros/sinistros/${c.id}/liberar-carro`, {}, frotista));
  v = ok(await S.get(`/api/frota/veiculos/${X.v.id}`, leitor));
  assert.notEqual((v.vehicle || v).status, 'sinistrado');
  negado(await S.post(`/api/sinistros/sinistros/${c.id}/cobrar`, { amount: '500,00' }, frotista), 'sem sinistros.decidir', [403]);
  assert.equal((await S.post(`/api/sinistros/sinistros/${c.id}/cobrar`, { amount: '0' }, gestor)).status, 400);
  ok(await S.post(`/api/sinistros/sinistros/${c.id}/cobrar`, { amount: '500,00', lancamento: '1', due_date: dia(10) }, gestor));
  const d = S.dbx();
  try {
    const e = d.prepare("SELECT * FROM fin_entries WHERE source = 'sinistro' AND company_id = 1").get();
    assert.ok(e, 'conta a receber criada');
    assert.equal(e.amount_cents, 50000);
    assert.notEqual(e.status, 'pago', 'nunca paga sozinha');
  } finally { d.close(); }
});

test('Pedágio: destino (repassar) e repasse ao cliente exigem financeiro.editar; importações listadas', async () => {
  ok(await S.post(`/api/frota/veiculos/${X.v2.id}/saida`, { kind: 'locacao', customer_name: 'Carla Cliente', doc: '52998224725', phone: '65999998888', km_out: 15100, start_date: dia(-3), end_date: dia(3) }, frotista));
  const t = ok(await S.post('/api/combustivel/pedagios', { vehicle_id: X.v2.id, date: dia(-1), time: '10:00', plaza: 'Praça 1', amount: '8,90' }, frotista));
  negado(await S.put(`/api/combustivel/pedagios/${t.id}/destino`, { charge: 'repassar' }, leitor), 'leitor', [403]);
  negado(await S.put(`/api/combustivel/pedagios/${t.id}/destino`, { charge: 'repassar' }, outra), 'outra empresa', [404]);
  ok(await S.put(`/api/combustivel/pedagios/${t.id}/destino`, { charge: 'repassar' }, frotista));
  negado(await S.post('/api/combustivel/pedagios/repassar', { ids: [t.id] }, semfin), 'sem financeiro.editar', [403]);
  ok(await S.post('/api/combustivel/pedagios/repassar', { ids: [t.id], due_date: dia(5) }, frotista));
  const d = S.dbx();
  try {
    const e = d.prepare("SELECT * FROM fin_entries WHERE source = 'pedagio' AND company_id = 1").get();
    assert.ok(e && e.amount_cents === 890 && e.status !== 'pago');
  } finally { d.close(); }
  const imp = ok(await S.get('/api/combustivel/importacoes', frotista));
  assert.ok(Array.isArray(imp.list));
});

test('Patrimônio: transferência com histórico e relatório de depreciação; leitor não transfere; outra empresa 404', async () => {
  ok(await S.post('/api/patrimonio/categorias/sugeridas', {}, adm));
  const cats = ok(await S.get('/api/patrimonio/categorias', adm));
  const cat = (cats.list || cats)[0];
  const bem = ok(await S.post('/api/patrimonio/bens', { description: 'Compressor de ar', category_id: cat.id, acquired_at: '2024-03-10', acquisition_value: '12.000,00', residual_value: '0', useful_life_months: 120 }, adm));
  negado(await S.post(`/api/patrimonio/bens/${bem.id}/transferir`, { location: 'Oficina' }, leitor), 'leitor', [403]);
  negado(await S.post(`/api/patrimonio/bens/${bem.id}/transferir`, { location: 'Oficina' }, outra), 'outra empresa', [404]);
  ok(await S.post(`/api/patrimonio/bens/${bem.id}/transferir`, { location: 'Oficina', responsible_name: 'Seu Zé', note: 'mudou de sala' }, adm));
  const det = ok(await S.get(`/api/patrimonio/bens/${bem.id}`, leitor));
  assert.equal((det.asset || det).location, 'Oficina');
  assert.ok((det.movements || []).length >= 1, 'histórico da transferência');
  const dep = ok(await S.get('/api/patrimonio/depreciacao?period=2024-04', leitor));
  assert.ok(JSON.stringify(dep).includes('10000'), `R$ 12.000 em 120 meses = R$ 100/mês: ${JSON.stringify(dep).slice(0, 300)}`);
  const depOutra = ok(await S.get('/api/patrimonio/depreciacao?period=2024-04', outra));
  assert.ok(!JSON.stringify(depOutra).includes('Compressor'), 'outra empresa não vê o bem');
});

test('ficha do veículo no celular: a grade da ficha não cresce com a tabela/formulário da aba Documentos (153)', async () => {
  const fs = await import('node:fs');
  const css = fs.readFileSync(new URL('../public/css/frota.css', import.meta.url), 'utf8');
  assert.match(css, /#frDetail, #frDisp \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  assert.match(css, /#frDetail \.fr-vpanel > \* \{ min-width: 0; \}/);
  const r = await S.get('/css/frota.css');
  assert.equal(r.status, 200);
});
