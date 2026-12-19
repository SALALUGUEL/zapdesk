// SAL CONNECT (106): eventos de negócio nos webhooks de saída — reserva.criada, reserva.aprovada, contrato.emitido,
// fatura.emitida, fatura.paga (manual e gateway), cobranca.paga e veiculo.devolvido. Confere: o evento vai só para
// destinos inscritos da MESMA empresa, sem dado pessoal (CPF/CNPJ, telefone) nos dados, contato só com "incluir
// contato", falha no webhook nunca quebra nem desfaz a operação principal, e o Lion continua sem decidir reserva.
// Sem rede: fetch e DNS falsos; a fila não roda sozinha nos testes. Rodar: npm test
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-connect-eventos-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, wh, ev, res, cat, crm, ct, fat, fin, f, ck, emp, perms;
const U = (id, role = 'agent', company_id = 1, permissions = []) => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions: JSON.stringify(permissions) } });
const admin = U(1, 'admin');
const agent = U(2, 'agent', 1, []);
const outra = U(4, 'admin', 2);
const lion = { type: 'lion' };
const day = 86400;
const T0 = Math.floor(Date.now() / 1000) + 3 * day;
const CPF = '52998224725';
let modelId; let cust; let epAll; let epContato; let epOutra; let plateN = 0;

const deliveries = (event, endpointId = null) => db.prepare(`SELECT * FROM wh_deliveries WHERE event = ? ${endpointId ? 'AND endpoint_id = ?' : ''} ORDER BY id`).all(...[event, endpointId].filter((x) => x != null));
const lastPayload = (event, endpointId) => { const d = deliveries(event, endpointId).pop(); return d ? JSON.parse(d.payload) : null; };
const noPersonal = (dados) => {
  const s = JSON.stringify(dados);
  assert.doesNotMatch(s, new RegExp(CPF), 'sem CPF');
  assert.doesNotMatch(s, /65988887777|65999990000/, 'sem telefone');
  assert.equal(dados.contato, undefined, 'sem contato no destino sem "incluir contato"');
};
const EVENTS = ['reserva.criada', 'reserva.aprovada', 'contrato.emitido', 'fatura.emitida', 'fatura.paga', 'cobranca.paga', 'veiculo.devolvido'];

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  wh = await import('../src/webhooks-saida.js');
  ev = await import('../src/core/eventos.js');
  res = await import('../src/lion/reservations.js');
  cat = await import('../src/lion/catalog.js');
  crm = await import('../src/crm/customers.js');
  ct = await import('../src/contracts/store.js');
  fat = await import('../src/faturamento.js');
  fin = await import('../src/financeiro.js');
  f = await import('../src/frota/store.js');
  ck = await import('../src/frota/checkout.js');
  emp = await import('../src/empresas.js');
  perms = await import('../src/core/permissions.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [admin, agent, outra]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `u${a.user.id}`, a.user.role, a.user.company_id);
    db.prepare('UPDATE users SET role = ?, company_id = ?, permissions = ? WHERE id = ?').run(a.user.role, a.user.company_id, a.user.permissions, a.user.id);
  }
  wh.setTestDeps({ lookup: async () => [{ address: '93.184.216.34', family: 4 }], fetch: async () => new Response('ok', { status: 200 }) });
  epAll = wh.createEndpoint(1, admin, { name: 'BI', url: 'https://bi.example.com/hook', events: EVENTS });
  epContato = wh.createEndpoint(1, admin, { name: 'CRM', url: 'https://crm.example.com/hook', events: EVENTS, include_contact: true });
  epOutra = wh.createEndpoint(2, outra, { name: 'Outra', url: 'https://outra.example.com/hook', events: EVENTS });
  const popular = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get();
  modelId = cat.saveModel(1, null, { category_id: popular.id, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 50 });
  cat.saveKmPrices(1, popular.id, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
  cust = crm.createCustomer(1, agent, { name: 'Cliente Evento', doc: CPF, phone: '65988887777', street: 'Rua A', number: '1', city: 'Cuiabá', state: 'MT', cnh_number: '01234567890', cnh_expires: '2030-01-01' });
});
after(() => { wh?.setTestDeps(); ev?.setPublicador(wh.emitEvent, wh.temInscrito); });
beforeEach(() => { ev.setPublicador(wh.emitEvent, wh.temInscrito); });

const newReservation = (actor = agent) => res.createRequest(1, actor, { customer_name: cust.name, customer_doc: CPF, customer_phone: '65999990000', model_id: modelId, start_at: T0, end_at: T0 + 3 * day, km_package: '300', protection: 'prata' });

test('catálogo: os 7 eventos novos existem e aceitam inscrição', () => {
  const nomes = wh.catalogo().map((e) => e.nome);
  for (const e of EVENTS) assert.ok(nomes.includes(e), e);
  assert.ok(wh.temInscrito(1, 'fatura.paga'));
  assert.equal(wh.temInscrito(1, 'atendimento.aberto'), false);
});

test('reserva.criada e reserva.aprovada: só identificadores; contato só no destino com "incluir contato"; outra empresa não recebe', () => {
  const r = newReservation();
  const p = lastPayload('reserva.criada', epAll.id);
  assert.equal(p.evento, 'reserva.criada');
  assert.equal(p.empresa_id, 1);
  assert.equal(p.dados.reserva_id, r.id);
  assert.equal(p.dados.codigo, r.code);
  assert.equal(p.dados.origem, 'atendente');
  assert.equal(p.dados.total_centavos, r.total_cents);
  assert.match(p.dados.retirada_em, /^\d{4}-\d{2}-\d{2}T/);
  noPersonal(p.dados);
  const pc = lastPayload('reserva.criada', epContato.id);
  assert.deepEqual(pc.dados.contato, { nome: 'Cliente Evento', telefone: '65999990000' });
  assert.doesNotMatch(JSON.stringify(pc), new RegExp(CPF), 'CPF nunca vai, nem com contato');
  assert.equal(deliveries('reserva.criada', epOutra.id).length, 0, 'isolamento entre empresas');
  // aprovação: só por pessoa (o Lion continua sem decidir) e evento depois da aprovação
  assert.throws(() => res.decide(1, lion, r.id, 'aprovar', 'ok'), (e) => e instanceof perms.PermissionError);
  assert.equal(deliveries('reserva.aprovada').length, 0);
  res.decide(1, admin, r.id, 'aprovar', 'conferido');
  const a = lastPayload('reserva.aprovada', epAll.id);
  assert.equal(a.dados.reserva_id, r.id);
  assert.equal(a.dados.versao, 1);
  assert.ok(a.dados.validade_ate > a.dados.aprovada_em);
  noPersonal(a.dados);
  // rejeição não publica "aprovada"
  const r2 = newReservation();
  res.decide(1, admin, r2.id, 'rejeitar', 'sem vaga');
  assert.equal(deliveries('reserva.aprovada').filter((d) => JSON.parse(d.payload).dados.reserva_id === r2.id).length, 0);
});

test('contrato.emitido: número, reserva e valor; sem CPF', () => {
  const r = newReservation();
  db.prepare('UPDATE reservation_requests SET customer_id = ? WHERE id = ?').run(cust.id, r.id);
  res.decide(1, admin, r.id, 'aprovar', 'conferido');
  const k = ct.issueContract(1, admin, r.id, { override_reason: 'teste dos eventos' });
  const p = lastPayload('contrato.emitido', epAll.id);
  assert.equal(p.dados.contrato_id, k.id);
  assert.equal(p.dados.numero, k.number);
  assert.equal(p.dados.reserva_id, r.id);
  assert.equal(p.dados.codigo_reserva, r.code);
  noPersonal(p.dados);
  assert.equal(lastPayload('contrato.emitido', epContato.id).dados.contato.nome, 'Cliente Evento');
});

test('fatura.emitida, fatura.paga (manual) e cobranca.paga (baixa da cobrança ligada)', () => {
  const x = fat.issueInvoice(1, admin, { customer_doc: CPF, customer_name: 'Cliente Evento', customer_phone: '65988887777', due_date: '2099-12-31', items: [{ description: 'Diária', qty: 2, unit: '150,00' }] });
  const e = lastPayload('fatura.emitida', epAll.id);
  assert.equal(e.dados.fatura_id, x.id);
  assert.equal(e.dados.total_centavos, 30000);
  assert.equal(e.dados.vencimento, '2099-12-31');
  noPersonal(e.dados);
  assert.equal(lastPayload('fatura.emitida', epContato.id).dados.contato.telefone, '65988887777');
  fat.markPaid(1, admin, x.id, { paid_at: '2026-12-19', method: 'pix' });
  const p = lastPayload('fatura.paga', epAll.id);
  assert.equal(p.dados.fatura_id, x.id);
  assert.equal(p.dados.pago_em, '2026-12-19');
  assert.equal(p.dados.forma, 'pix');
  assert.equal(p.dados.origem, 'manual');
  noPersonal(p.dados);
  const c = lastPayload('cobranca.paga', epAll.id);
  assert.equal(c.dados.origem, 'faturamento');
  assert.equal(c.dados.valor_centavos, 30000);
  noPersonal(c.dados);
});

test('fatura.paga pelo gateway (dentro da transação de quem chama) e cobranca.paga junto', () => {
  const x = fat.issueInvoice(1, admin, { customer_doc: CPF, customer_name: 'Cliente Evento', due_date: '2099-12-31', items: [{ description: 'Diária', qty: 1, unit: '100,00' }] });
  const antes = deliveries('cobranca.paga').length;
  const r = db.transaction(() => fat.registrarPagamentoGateway(1, x.id, { paidAt: '2026-12-19', method: 'pix', amountCents: 10000, gw: { provider: 'asaas', charge_id: 'pay_1' } }))();
  assert.equal(r.ok, true);
  assert.equal(lastPayload('fatura.paga', epAll.id).dados.origem, 'gateway');
  assert.equal(deliveries('cobranca.paga').length, antes + 2, 'um por destino inscrito');
  // transação desfeita: o evento também some (nada de "paga" que não foi paga)
  const y = fat.issueInvoice(1, admin, { customer_doc: CPF, customer_name: 'Cliente Evento', due_date: '2099-12-31', items: [{ description: 'Diária', qty: 1, unit: '100,00' }] });
  const n = deliveries('fatura.paga').length;
  assert.throws(() => db.transaction(() => { fat.registrarPagamentoGateway(1, y.id, { paidAt: '2026-12-19', method: 'pix', amountCents: 10000, gw: { provider: 'asaas' } }); throw new Error('falhou depois'); })());
  assert.equal(deliveries('fatura.paga').length, n);
  assert.equal(db.prepare('SELECT status FROM invoices WHERE id = ?').pluck().get(y.id), 'emitida');
});

test('cobranca.paga no Financeiro: só a receber (cliente) e só na passagem para "pago"', () => {
  const e = fin.createEntry(1, admin, { audience: 'cliente', doc: CPF, description: 'Franquia de avaria', amount: '250.00', due_date: '2099-01-10' });
  const n = deliveries('cobranca.paga', epAll.id).length;
  fin.updateEntry(1, admin, e.id, { notes: 'só uma nota' });
  assert.equal(deliveries('cobranca.paga', epAll.id).length, n, 'alterar sem pagar não publica');
  fin.updateEntry(1, admin, e.id, { status: 'pago', paid_at: '2026-12-19' });
  const p = lastPayload('cobranca.paga', epAll.id);
  assert.equal(p.dados.cobranca_id, e.id);
  assert.equal(p.dados.pago_centavos, 25000);
  assert.equal(p.dados.origem, 'manual');
  noPersonal(p.dados);
  fin.updateEntry(1, admin, e.id, { status: 'pago', paid_at: '2026-12-20' });
  assert.equal(deliveries('cobranca.paga', epAll.id).length, n + 1, 'já estava pago: não repete');
  const forn = fin.createEntry(1, admin, { audience: 'fornecedor', doc: '11222333000181', description: 'Peças', amount: '90.00' });
  fin.updateEntry(1, admin, forn.id, { status: 'pago' });
  assert.equal(deliveries('cobranca.paga', epAll.id).length, n + 1, 'conta a pagar (fornecedor) não é cobrança');
});

test('veiculo.devolvido: placa, km e situação do carro; contato só com "incluir contato"', () => {
  const v = f.createVehicle(1, admin, { plate: `EVT${plateN++}A11`, brand: 'Fiat', model: 'Mobi', km: 10000 });
  ck.startLinkedUse(1, admin, v.id, { kind: 'locacao', customer_name: 'Cliente Evento', phone: '65988887777', km_out: 10000 });
  const u = db.prepare('SELECT * FROM fleet_uses WHERE vehicle_id = ? AND returned_at IS NULL').get(v.id);
  f.endUse(1, admin, u.id, { km_in: 10350, set_status: 'manutencao' });
  const p = lastPayload('veiculo.devolvido', epAll.id);
  assert.equal(p.dados.veiculo_id, v.id);
  assert.equal(p.dados.placa, v.plate);
  assert.equal(p.dados.saida_id, u.id);
  assert.equal(p.dados.km_saida, 10000);
  assert.equal(p.dados.km_devolucao, 10350);
  assert.equal(p.dados.situacao_carro, 'manutencao');
  noPersonal(p.dados);
  assert.equal(lastPayload('veiculo.devolvido', epContato.id).dados.contato.nome, 'Cliente Evento');
});

test('webhook com defeito nunca quebra a operação: publicador que lança, montador que lança, sem publicador', () => {
  ev.setPublicador(() => { throw new Error('fila quebrada'); }, () => true);
  const r = newReservation();
  assert.ok(r.id, 'reserva criada mesmo com a publicação quebrada');
  const x = fat.issueInvoice(1, admin, { customer_doc: CPF, customer_name: 'Cliente Evento', due_date: '2099-12-31', items: [{ description: 'Diária', qty: 1, unit: '10,00' }] });
  assert.ok(x.id);
  ev.setPublicador(wh.emitEvent, () => { throw new Error('consulta quebrada'); });
  assert.ok(newReservation().id);
  ev.setPublicador(wh.emitEvent, wh.temInscrito);
  assert.equal(ev.publicar(1, 'fatura.paga', () => { throw new Error('dado faltando'); }), 0);
  ev.setPublicador(null);
  assert.equal(ev.publicar(1, 'fatura.paga', { a: 1 }), 0);
  assert.ok(newReservation().id);
});

test('nenhum destino inscrito: não monta os dados nem enfileira', () => {
  let montou = false;
  assert.equal(ev.publicar(2, 'reserva.criada', () => { montou = true; return { dados: {} }; }) >= 0, true);
  wh.updateEndpoint(2, outra, epOutra.id, { active: false });
  montou = false;
  assert.equal(ev.publicar(2, 'reserva.criada', () => { montou = true; return { dados: {} }; }), 0);
  assert.equal(montou, false, 'sem destino ligado, nem monta o evento');
});
