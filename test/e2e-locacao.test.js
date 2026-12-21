// Teste de ponta a ponta (homologação interna) — Fluxo 1: Comercial → Locação, com o servidor de verdade e só HTTP
// com cookie de sessão. Cliente PF e PJ no CRM → cotação → pedido de reserva → aprovação humana → contrato numerado
// (3218/1; renovação 3218/2) → retirada com vistoria e checklist → prorrogação → devolução com km excedente,
// combustível e avaria → fechamento → conta a receber no Financeiro. Os números têm de bater entre os módulos.
// Segurança: o Lion nunca executa a etapa humana, outra empresa recebe 404/403, atendente sem permissão recebe 403.
// Dependências externas (WhatsApp, gateway, IA) ficam desligadas: sem credencial. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { subir, ok, negado, DAY, nowS, isoDay, modulosNoMesmoBanco, LION } from './e2e-servidor.js';

let S, adm, gerente, atendente, outra, ids = {};
const T0 = Math.floor((nowS() + 5 * DAY) / 3600) * 3600; // retirada daqui a 5 dias, hora cheia

before(async () => {
  S = await subir('e2e-locacao');
  S.empresa(2, 'Outra Locadora');
  S.user('gerente', { perms: ['reservas.ver', 'reservas.criar', 'reservas.aprovar', 'contratos.ver', 'contratos.emitir', 'crm.ver', 'crm.editar', 'frota.ver', 'frota.editar', 'financeiro.ver', 'financeiro.editar', 'locacoes.fechar', 'locacoes.gerenciar', 'precos.gerenciar'] });
  S.user('atendente', { perms: ['reservas.ver', 'reservas.criar', 'crm.ver', 'crm.editar', 'contratos.ver', 'frota.ver'] });
  S.user('outra', { role: 'admin', company: 2 });
  adm = await S.login('admin', 'admin123');
  gerente = await S.login('gerente');
  atendente = await S.login('atendente');
  outra = await S.login('outra');
});
after(() => S?.stop());

test('preparação: tabela de preços, dados da locadora, numeração 3218 e um carro na Frota', async () => {
  const cat = ok(await S.get('/api/lion/catalog', adm));
  const popular = cat.categories.find((c) => c.code === 'popular');
  assert.ok(popular, 'categoria Popular padrão');
  ids.cat = popular.id;
  ok(await S.put(`/api/lion/categories/${popular.id}`, { extra_km_cents: 100 }, adm));
  ids.model = ok(await S.post('/api/lion/models', { category_id: popular.id, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 2 }, adm)).id;
  ok(await S.put('/api/lion/km-prices', { category_id: popular.id, model_id: 0, prices: { 1: 0, 100: 2000, 300: 4000, 1000: 7000 } }, adm));
  ok(await S.put('/api/contracts/company', { razao: 'SAL Aluguel de Carros Ltda', cnpj: '11222333000181', city: 'Cuiabá', state: 'MT' }, adm));
  const num = ok(await S.put('/api/contracts/numbering', { mode: 'base', next_base: 3218 }, adm));
  assert.equal(num.mode, 'base');
  // atendente não mexe na numeração nem nos preços
  assert.equal((await S.put('/api/contracts/numbering', { mode: 'base', next_base: 1 }, atendente)).status, 403);
  assert.equal((await S.put(`/api/lion/categories/${popular.id}`, { extra_km_cents: 1 }, atendente)).status, 403);
  const v = ok(await S.post('/api/frota/veiculos', { plate: 'QBE1A23', brand: 'Fiat', model: 'Mobi', km: 10000, category: 'Popular', year: 2025 }, gerente));
  ids.vehicle = v.id; ids.plate = v.plate;
});

test('CRM: cliente PF e cliente PJ, sem duplicar o documento; outra empresa não vê', async () => {
  const pf = ok(await S.post('/api/crm/customers', { name: 'Maria Cliente PF', doc: '529.982.247-25', phone: '65988887777', email: 'maria@example.com', street: 'Rua A', number: '1', city: 'Cuiabá', state: 'MT', cnh_number: '01234567890', cnh_expires: '2035-01-01' }, atendente));
  assert.equal(pf.type, 'pf');
  const pj = ok(await S.post('/api/crm/customers', { type: 'pj', name: 'Empresa Cliente PJ Ltda', doc: '11.444.777/0001-61', phone: '65977776666', street: 'Av. B', number: '100', city: 'Várzea Grande', state: 'MT', legal_rep_name: 'João Representante' }, atendente));
  assert.equal(pj.type, 'pj');
  ids.pf = pf; ids.pj = pj;
  const dup = await S.post('/api/crm/customers', { name: 'Maria de novo', doc: '52998224725' }, atendente);
  assert.notEqual(dup.status, 200, 'CPF duplicado não entra');
  negado(await S.get(`/api/crm/customers/${pf.id}`, outra), 'cliente de outra empresa', [404]);
  const lista = ok(await S.get('/api/crm/customers', outra));
  assert.ok(!JSON.stringify(lista).includes('Maria Cliente'), 'a outra empresa não lista o cliente');
});

test('cotação → pedido → aprovação humana (Lion e atendente não aprovam) → contrato 3218/1 aceito pelo link', async () => {
  const body = { model_id: ids.model, start_at: T0, end_at: T0 + 3 * DAY, km_package: '300', protection: 'prata' };
  const q = ok(await S.post('/api/lion/quote', body, atendente));
  assert.ok(q.totalCents > 0, `cotação com valor: ${JSON.stringify(q).slice(0, 200)}`);
  const r = ok(await S.post('/api/lion/reservations', { ...body, customer_name: ids.pf.name, customer_doc: ids.pf.doc, customer_phone: ids.pf.phone }, atendente));
  ids.resv = r.id;
  const det = ok(await S.get(`/api/lion/reservations/${r.id}`, gerente));
  assert.equal(det.customer_id, ids.pf.id, 'pedido ligado ao cliente do CRM');
  ids.total = det.total_cents;
  assert.equal(ids.total, q.totalCents, 'o valor do pedido é o da cotação');
  // atendente sem "Aprova reservas": 403; outra empresa: 404
  const recusa = await S.post(`/api/lion/reservations/${r.id}/decision`, { decision: 'aprovar', justification: 'tentativa' }, atendente);
  assert.equal(recusa.status, 403, JSON.stringify(recusa.body));
  assert.equal((await S.post(`/api/lion/reservations/${r.id}/decision`, { decision: 'aprovar', justification: 'tentativa' }, outra)).status, 404);
  assert.equal((await S.get(`/api/lion/reservations/${r.id}`, outra)).status, 404);
  // o Lion (mesmo banco, ator Lion) não aprova
  const { db } = await modulosNoMesmoBanco(S.dataDir);
  const resv = await import('../src/lion/reservations.js');
  assert.throws(() => resv.decide(1, LION, r.id, 'aprovar', 'Lion tentando'), (e) => /permiss|Lion|funcion/i.test(e.message));
  assert.equal(db.prepare('SELECT status FROM reservation_requests WHERE id = ?').pluck().get(r.id), 'solicitada');
  ok(await S.post(`/api/lion/reservations/${r.id}/decision`, { decision: 'aprovar', justification: 'Cliente conferido, CNH ok' }, gerente));
  assert.equal(ok(await S.get(`/api/lion/reservations/${r.id}`, gerente)).status, 'aprovada');

  // contrato: atendente não emite; Lion não emite; gerente emite 3218/1
  assert.equal((await S.post('/api/contracts', { reservation_id: r.id }, atendente)).status, 403);
  const ct = await import('../src/contracts/store.js');
  assert.throws(() => ct.issueContract(1, LION, r.id, {}), (e) => /funcion|permiss/i.test(e.message));
  const pre = ok(await S.get(`/api/contracts/precheck/${r.id}`, gerente));
  assert.deepEqual(pre.blockers, [], 'sem bloqueio para emitir');
  const k = ok(await S.post('/api/contracts', { reservation_id: r.id, override_reason: pre.pending.length ? 'Documentos conferidos no balcão' : undefined }, gerente));
  assert.equal(k.number, '3218/1');
  ids.contract = k;
  negado(await S.get(`/api/contracts/${k.id}`, outra), 'contrato de outra empresa', [404]);
  const link = ok(await S.post(`/api/contracts/${k.id}/link`, {}, gerente));
  const token = link.url.split('/contrato/')[1];
  assert.equal((await S.post(`/api/public/contracts/${token}/accept`, { doc: '00000000000', agree: true })).status, 400, 'documento errado não aceita');
  ok(await S.post(`/api/public/contracts/${token}/accept`, { doc: '52998224725', agree: true }));
  assert.equal(ok(await S.get(`/api/contracts/${k.id}`, gerente)).status, 'aceito');
});

test('retirada do carro ligada ao pedido, com vistoria e checklist; Lion não registra saída', async () => {
  const fr = await import('../src/frota/checkout.js');
  assert.throws(() => fr.startLinkedUse(1, LION, ids.vehicle, { kind: 'locacao', reservation_id: ids.resv }), (e) => /Lion|funcion/i.test(e.message));
  assert.equal((await S.post(`/api/frota/veiculos/${ids.vehicle}/saida`, { kind: 'locacao', reservation_id: ids.resv, km_out: 10000 }, atendente)).status, 403, 'atendente sem frota.editar');
  assert.equal((await S.post(`/api/frota/veiculos/${ids.vehicle}/saida`, { kind: 'locacao', reservation_id: ids.resv, km_out: 10000 }, outra)).status, 404);
  const use = ok(await S.post(`/api/frota/veiculos/${ids.vehicle}/saida`, { kind: 'locacao', reservation_id: ids.resv, km_out: 10000, start_date: isoDay(nowS()) }, gerente)); // o carro sai hoje (retirada antecipada no balcão)
  ids.use = use.id ?? use.use?.id;
  assert.ok(ids.use, `saída registrada: ${JSON.stringify(use).slice(0, 300)}`);
  const meta = ok(await S.get('/api/frota/vistoria/meta', gerente));
  assert.ok(meta.checklist.length >= 10, 'checklist da empresa');
  const itens = Object.fromEntries(meta.checklist.map((i) => [i.k, { s: 'ok' }]));
  const vs = ok(await S.post(`/api/frota/veiculos/${ids.vehicle}/vistorias`, { kind: 'saida', use_id: ids.use, km: 10000, fuel: 8, items: itens }, gerente));
  assert.equal(vs.kind, 'saida');
  ids.itens = itens; ids.checklist = meta.checklist;
  const ck = ok(await S.get(`/api/frota/checkout/reserva/${ids.resv}`, gerente));
  assert.ok(ck.uses.some((u) => u.id === ids.use), 'a saída aparece no pedido');
  const veic = ok(await S.get(`/api/frota/veiculos/${ids.vehicle}`, gerente));
  assert.equal(veic.vehicle?.status ?? veic.status, 'locado');
});

test('prorrogação com preço congelado: atendente pede, gerente decide; Lion não decide; conta a receber da prorrogação', async () => {
  const det = ok(await S.get(`/api/lion/reservations/${ids.resv}`, gerente));
  const novoFim = det.end_at + DAY;
  const sim = ok(await S.post(`/api/rent/reservas/${ids.resv}/prorrogacoes/simular`, { new_end_at: novoFim }, atendente));
  assert.equal(sim.added_days, 1);
  assert.ok(sim.amount_cents > 0);
  const e = ok(await S.post(`/api/rent/reservas/${ids.resv}/prorrogacoes`, { new_end_at: novoFim, reason: 'Cliente pediu mais um dia' }, atendente));
  assert.equal((await S.post(`/api/rent/prorrogacoes/${e.id}/decidir`, { decision: 'aprovar', justification: 'ok' }, atendente)).status, 403);
  assert.equal((await S.post(`/api/rent/prorrogacoes/${e.id}/decidir`, { decision: 'aprovar', justification: 'ok' }, outra)).status, 404);
  const L = await import('../src/rent/locacoes.js');
  assert.throws(() => L.decideExtension(1, LION, e.id, { decision: 'aprovar', justification: 'Lion' }), (x) => /permiss|funcion|Lion/i.test(x.message));
  const dec = ok(await S.post(`/api/rent/prorrogacoes/${e.id}/decidir`, { decision: 'aprovar', justification: 'Cliente fiel, carro livre', generate_charge: true, issue_amendment: true }, gerente));
  assert.equal(dec.status, 'aprovada');
  ids.ext = { amount: sim.amount_cents, fin: dec.fin_entry_id };
  const fin = ok(await S.get('/api/financeiro/lancamentos?audience=cliente', gerente));
  const fe = (fin.list || fin).find((x) => x.id === dec.fin_entry_id);
  assert.ok(fe, 'conta a receber da prorrogação no Financeiro');
  assert.equal(fe.amount_cents, sim.amount_cents, 'valor da prorrogação = conta a receber');
  assert.equal(fe.status, 'aberto');
  ids.end = novoFim;
});

test('devolução com km excedente, combustível e avaria → fechamento → conta a receber igual ao fechamento', async () => {
  // regra de combustível (por 1/8) cadastrada pela empresa; sem ela a linha fica "a informar"
  ok(await S.put('/api/rent/regras/0', { fuel_eighth_cents: 5000, late_tolerance_min: 60 }, gerente));
  ok(await S.post(`/api/frota/usos/${ids.use}/devolucao`, { km_in: 11500, returned_at: isoDay(ids.end) }, gerente));
  const itens = { ...ids.itens, [ids.checklist[0].k]: { s: 'avaria', n: 'Risco na porta dianteira' } };
  ok(await S.post(`/api/frota/veiculos/${ids.vehicle}/vistorias`, { kind: 'devolucao', use_id: ids.use, km: 11500, fuel: 6, items: itens }, gerente));
  const fila = ok(await S.get('/api/rent/fechamentos', gerente));
  assert.ok(fila.a_fechar.some((x) => x.id === ids.resv), 'na fila "A fechar"');
  let p = ok(await S.post(`/api/rent/reservas/${ids.resv}/fechamento/simular`, { returned_at: ids.end }, gerente));
  const line = (k) => p.lines.find((l) => l.key === k);
  // franquia 300 km/dia × 4 diárias = 1200 km; rodou 1500 → 300 km × R$ 1,00
  assert.equal(p.km.driven, 1500);
  assert.equal(line('km_excedente').suggested_cents, 30000);
  assert.equal(line('combustivel').suggested_cents, 10000, '2/8 × R$ 50');
  const av = p.lines.find((l) => l.key.startsWith('avaria:'));
  assert.ok(av, 'avaria nova apontada pela vistoria');
  assert.equal(av.suggested_cents, null, 'avaria sem preço fica a informar');
  const body = { returned_at: ids.end, amounts: { [av.key]: 25000 } };
  assert.equal((await S.post(`/api/rent/reservas/${ids.resv}/fechamento`, body, atendente)).status, 403);
  assert.equal((await S.post(`/api/rent/reservas/${ids.resv}/fechamento`, body, outra)).status, 404);
  const F = await import('../src/rent/fechamento.js');
  assert.throws(() => F.confirmClosing(1, LION, ids.resv, body), (x) => /permiss|funcion|Lion/i.test(x.message));
  const c = ok(await S.post(`/api/rent/reservas/${ids.resv}/fechamento`, body, gerente));
  assert.equal(c.charges_cents, (30000 + 10000 + 25000) * 1.2, 'cobranças + taxa administrativa padrão de 20% (169: decidido pelo dono em 21/12/2026)');
  ids.closing = c;
  const fin = ok(await S.get('/api/financeiro/lancamentos?audience=cliente', gerente));
  const fe = (fin.list || fin).find((x) => x.id === c.fin_entry_id);
  assert.ok(fe, 'conta a receber do fechamento');
  assert.deepEqual([fe.amount_cents, fe.status, fe.source, fe.plate], [c.net_cents, 'aberto', 'rent_fechamento', ids.plate]);
  // nada a mais foi lançado para o cliente além da prorrogação e do fechamento (nada em dobro)
  const doCliente = (fin.list || fin).filter((x) => x.doc === '52998224725' && x.status !== 'cancelado');
  assert.equal(doCliente.length, 2, JSON.stringify(doCliente.map((x) => [x.source, x.amount_cents])));
  assert.equal(doCliente.reduce((s, x) => s + x.amount_cents, 0), ids.ext.amount + c.net_cents);
  // a saída do carro foi devolvida e o carro voltou para disponível
  const veic = ok(await S.get(`/api/frota/veiculos/${ids.vehicle}`, gerente));
  assert.equal(veic.vehicle?.status ?? veic.status, 'disponivel');
});

test('renovação: novo pedido aprovado vira o contrato 3218/2 (contrato novo, não aditivo)', async () => {
  const rn = ok(await S.post(`/api/contracts/${ids.contract.id}/renovar`, {}, atendente));
  const novo = rn.reservation_id ?? rn.id;
  assert.ok(novo, JSON.stringify(rn));
  ok(await S.post(`/api/lion/reservations/${novo}/decision`, { decision: 'aprovar', justification: 'Renovação conferida' }, gerente));
  const pre = ok(await S.get(`/api/contracts/precheck/${novo}`, gerente));
  const k2 = ok(await S.post('/api/contracts', { reservation_id: novo, override_reason: pre.pending.length ? 'Documentos conferidos no balcão' : undefined }, gerente));
  assert.equal(k2.number, '3218/2');
  const serie = ok(await S.get(`/api/contracts/${k2.id}/series`, gerente));
  assert.deepEqual(serie.list.map((x) => x.number).sort(), ['3218/1', '3218/2']);
});
