// Portais SAL FLEET CLIENT, DRIVER e OWNER (M19) — dentro da Minha conta, com o mesmo login do portal.
// 1) Rotas só com sessão do portal; sem o perfil liberado pela equipe, 403.
// 2) Isolamento: um cliente de frota não vê carros, faturas, multas, pedágios nem o relatório de outro.
// 3) Lançamentos ocultos (visible = 0) do Financeiro não aparecem (fatura e pedágio).
// 4) Motorista: o cliente libera/revoga pelo CPF; entra pelo login normal; vê só o carro atribuído.
// 5) Ocorrência do motorista vira solicitação para a equipe (nada de sinistro decidido).
// 6) Proprietário vê só os próprios carros (rentabilidade) e repasse "a definir".
// 7) Equipe: perfis e proprietário só por pessoa com permissão, auditado.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-portais-'));

let db, store, routes, portais, crm, frota, express;
const sent = [];
const ADMIN = { type: 'user', user: { id: 1, name: 'Admin', role: 'admin' } };
const AGENTE = { type: 'user', user: { id: 2, name: 'Agente', role: 'agent', permissions: '[]' } }; // crm.ver/crm.editar/frota.ver por padrão, sem frota.editar
const CNPJ_A = '11222333000181';
const CNPJ_B = '11444777000161';
const CPF_O = '39053344705';
const CPF_D = '12345678909';
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const day = (n) => new Date(Date.now() - 4 * 3600 * 1000 + n * 86400000).toISOString().slice(0, 10);
const ids = {};

let server; let base;
before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  store = await import('../src/portal/store.js');
  routes = await import('../src/portal/routes.js');
  portais = await import('../src/portal/portais.js');
  crm = await import('../src/crm/customers.js');
  frota = await import('../src/frota/store.js');
  express = (await import('express')).default;
  store.setNotifier({ whatsapp: async (phone, text) => { sent.push({ phone, text }); }, staff: () => {} });
  const app = express();
  app.use(express.json());
  routes.mountPortal(app);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;

  // ---- dados: duas empresas clientes de frota, um proprietário, três carros
  ids.A = crm.createCustomer(1, ADMIN, { name: 'Alfa Transportes Ltda', type: 'pj', doc: CNPJ_A, phone: '65911110000' }).id;
  ids.B = crm.createCustomer(1, ADMIN, { name: 'Beta Serviços Ltda', type: 'pj', doc: CNPJ_B, phone: '65922220000' }).id;
  ids.O = crm.createCustomer(1, ADMIN, { name: 'Olga Investidora', type: 'pf', doc: CPF_O, phone: '65933330000' }).id;
  ids.V1 = frota.createVehicle(1, ADMIN, { plate: 'AAA1A11', brand: 'Fiat', model: 'Strada', purchase_date: day(-300) }).id;
  ids.V2 = frota.createVehicle(1, ADMIN, { plate: 'BBB2B22', brand: 'VW', model: 'Saveiro', purchase_date: day(-300) }).id;
  ids.V3 = frota.createVehicle(1, ADMIN, { plate: 'CCC3C33', brand: 'Renault', model: 'Duster', purchase_date: day(-300) }).id;
  frota.startUse(1, ADMIN, ids.V1, { customer_name: 'Alfa Transportes', doc: CNPJ_A, start_date: day(-20), end_date: day(40), km_out: 1000, contract_ref: 'A-1' });
  frota.startUse(1, ADMIN, ids.V2, { customer_name: 'Beta Serviços', doc: CNPJ_B, start_date: day(-20), end_date: day(40), km_out: 2000, contract_ref: 'B-1' });
  frota.startUse(1, ADMIN, ids.V3, { customer_name: 'Beta Serviços', doc: CNPJ_B, start_date: day(-30), km_out: 3000, amount: '3.000,00', contract_ref: 'B-2' });

  // faturas: A tem uma visível e uma oculta; B tem uma visível
  let ent = db.prepare('SELECT id FROM legal_entities WHERE company_id = 1 LIMIT 1').pluck().get();
  if (!ent) ent = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'SAL TESTE LTDA', '19226325000115', 1, 1, 0, 0)").run().lastInsertRowid);
  const t = Math.floor(Date.now() / 1000);
  const fin = (doc, cust, visible, desc) => Number(db.prepare(`INSERT INTO fin_entries (company_id, audience, doc, name, customer_id, description, amount_cents, due_date, status, visible, source, created_at, updated_at)
    VALUES (1, 'cliente', ?, 'x', ?, ?, 10000, ?, 'aberto', ?, 'teste', ?, ?)`).run(doc, cust, desc, day(10), visible, t, t).lastInsertRowid);
  const inv = (n, cust, doc, finId) => {
    const html = `<h1>Fatura ${n}</h1>`;
    return Number(db.prepare(`INSERT INTO invoices (company_id, entity_id, number, customer_id, customer_name, customer_doc, issue_date, due_date, status, subtotal_cents, total_cents, internal_notes, fin_entry_id, data_json, html, sha256, created_at, updated_at)
      VALUES (1, ?, ?, ?, 'Cliente', ?, ?, ?, 'emitida', 10000, 10000, 'NOTA INTERNA SECRETA', ?, '{}', ?, ?, ?, ?)`).run(ent, n, cust, doc, day(-1), day(10), finId, html, crypto.createHash('sha256').update(html).digest('hex'), t, t).lastInsertRowid);
  };
  ids.invA = inv(101, ids.A, CNPJ_A, fin(CNPJ_A, ids.A, 1, 'Fatura 101'));
  ids.invAhidden = inv(102, ids.A, CNPJ_A, fin(CNPJ_A, ids.A, 0, 'Fatura 102 oculta'));
  ids.invB = inv(201, ids.B, CNPJ_B, fin(CNPJ_B, ids.B, 1, 'Fatura 201'));
  ids.recA = Number(db.prepare(`INSERT INTO receipts (company_id, entity_id, number, invoice_id, payer_name, payer_doc, amount_cents, paid_at, description, status, html, sha256, created_at)
    VALUES (1, ?, 501, ?, 'Alfa', ?, 5000, ?, 'Parcial', 'emitido', '<p>Recibo</p>', 'x', ?)`).run(ent, ids.invA, CNPJ_A, day(-1), t).lastInsertRowid);
  ids.recB = Number(db.prepare(`INSERT INTO receipts (company_id, entity_id, number, invoice_id, payer_name, payer_doc, amount_cents, paid_at, description, status, html, sha256, created_at)
    VALUES (1, ?, 502, ?, 'Beta', ?, 5000, ?, 'Parcial', 'emitido', '<p>Recibo</p>', 'x', ?)`).run(ent, ids.invB, CNPJ_B, day(-1), t).lastInsertRowid);

  // multas: A tem uma avisada e uma ainda em conferência ("recebida"); B tem uma
  const fine = (plate, cust, doc, status, desc) => db.prepare(`INSERT INTO fleet_fines (company_id, plate, vehicle_id, infraction_date, description, amount_cents, status, customer_id, doc, indication_due, created_at, updated_at)
    VALUES (1, ?, NULL, ?, ?, 19523, ?, ?, ?, ?, ?, ?)`).run(plate, day(-5), desc, status, cust, doc, day(20), t, t);
  fine('AAA1A11', ids.A, CNPJ_A, 'aguardando_condutor', 'Avançar sinal vermelho A');
  fine('AAA1A11', ids.A, CNPJ_A, 'recebida', 'Em conferência A');
  fine('BBB2B22', ids.B, CNPJ_B, 'aguardando_condutor', 'Velocidade B');

  // pedágios repassados: A um visível e um oculto; B um visível
  const toll = (vid, plate, cust, doc, visible, plaza) => db.prepare(`INSERT INTO fleet_tolls (company_id, vehicle_id, plate, date, plaza, amount_cents, customer_id, doc, charge, fin_entry_id, status, created_at, updated_at)
    VALUES (1, ?, ?, ?, ?, 1250, ?, ?, 'repassado', ?, 'ativo', ?, ?)`).run(vid, plate, day(-3), plaza, cust, doc, fin(doc, cust, visible, `Pedágio ${plaza}`), t, t);
  toll(ids.V1, 'AAA1A11', ids.A, CNPJ_A, 1, 'Praça A visível');
  toll(ids.V1, 'AAA1A11', ids.A, CNPJ_A, 0, 'Praça A oculta');
  toll(ids.V2, 'BBB2B22', ids.B, CNPJ_B, 1, 'Praça B');
});
after(() => { server?.close(); });

const lastCode = () => /\*(\d{6})\*/.exec(sent[sent.length - 1].text)[1];
const api = async (p, { token, body, form, method } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (form) payload = form; else if (body) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(base + p, { method: method || (payload ? 'POST' : 'GET'), headers, body: payload });
  const text = await r.text();
  let json = {}; try { json = JSON.parse(text); } catch { json = { text }; }
  return { status: r.status, body: json, text, type: r.headers.get('content-type') };
};
async function login(doc) {
  routes._resetLimits();
  const c = await api('/portal/api/login/code', { body: { audience: 'cliente', doc, channel: 'whatsapp' } });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  const v = await api('/portal/api/login/verify', { body: { audience: 'cliente', doc, code: lastCode() } });
  assert.equal(v.status, 200, JSON.stringify(v.body));
  return v.body.token;
}
const tk = {};

test('rotas dos portais exigem a sessão do portal e o perfil liberado pela equipe', async () => {
  for (const p of ['/portal/api/me/frota', '/portal/api/me/frota/faturas', '/portal/api/me/frota/relatorio.csv', '/portal/api/me/motorista', '/portal/api/me/proprietario']) {
    assert.equal((await api(p)).status, 401, p);
    assert.equal((await api(p, { token: 'x'.repeat(40) })).status, 401, p);
  }
  tk.A = await login(CNPJ_A);
  const me = await api('/portal/api/me', { token: tk.A });
  assert.deepEqual(me.body.portais, { frota: null, proprietario: null, motorista: null });
  const r = await api('/portal/api/me/frota', { token: tk.A });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'SEM_PERFIL');
  // a equipe liga o perfil (pessoa com crm.editar), fica auditado
  assert.throws(() => portais.staffSetProfile(1, { type: 'lion' }, ids.A, 'frota', true), /pessoa da equipe/);
  assert.throws(() => portais.staffSetProfile(1, { type: 'user', user: { id: 3, role: 'agent', permissions: '[]' }, }, ids.A, 'nada', true), /Perfil inválido/);
  portais.staffSetProfile(1, AGENTE, ids.A, 'frota', true, 'contrato de frota');
  portais.staffSetProfile(1, ADMIN, ids.B, 'frota', true);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'portal.perfil_ligado' AND entity_id = ?").get(String(ids.A)));
  assert.equal((await api('/portal/api/me', { token: tk.A })).body.portais.frota.name, 'Alfa Transportes Ltda');
});

test('isolamento: cliente de frota vê só os próprios carros, faturas, multas, pedágios e relatório', async () => {
  tk.B = await login(CNPJ_B);
  const a = (await api('/portal/api/me/frota', { token: tk.A })).body;
  assert.deepEqual(a.vehicles.map((v) => v.plate), ['AAA1A11']);
  const b = (await api('/portal/api/me/frota', { token: tk.B })).body;
  assert.deepEqual(b.vehicles.map((v) => v.plate).sort(), ['BBB2B22', 'CCC3C33']);
  // faturas: só a visível do próprio cliente; nota interna nunca sai
  const fa = await api('/portal/api/me/frota/faturas', { token: tk.A });
  assert.deepEqual(fa.body.invoices.map((i) => i.number), [101], 'fatura com cobrança oculta (visible = 0) não aparece');
  assert.equal(fa.body.invoices[0].received_cents, 5000);
  assert.deepEqual(fa.body.receipts.map((r) => r.number), [501]);
  assert.doesNotMatch(fa.text, /SECRETA/);
  const pa = await api(`/portal/api/me/frota/faturas/${ids.invA}/imprimir`, { token: tk.A });
  assert.equal(pa.status, 200);
  assert.match(pa.type, /text\/html/);
  assert.match(pa.text, /Fatura 101/);
  assert.doesNotMatch(pa.text, /SECRETA/);
  assert.equal((await api(`/portal/api/me/frota/faturas/${ids.invB}/imprimir`, { token: tk.A })).status, 404, 'fatura de outro cliente');
  assert.equal((await api(`/portal/api/me/frota/faturas/${ids.invAhidden}/imprimir`, { token: tk.A })).status, 404, 'fatura oculta');
  assert.equal((await api(`/portal/api/me/frota/recibos/${ids.recB}/imprimir`, { token: tk.A })).status, 404, 'recibo de outro cliente');
  assert.equal((await api(`/portal/api/me/frota/recibos/${ids.recA}/imprimir`, { token: tk.A })).status, 200);
  // multas: só as do cliente e já avisadas
  const ma = (await api('/portal/api/me/frota/multas', { token: tk.A })).body.list;
  assert.deepEqual(ma.map((f) => f.description), ['Avançar sinal vermelho A']);
  assert.equal(ma[0].indication_due, day(20));
  assert.deepEqual((await api('/portal/api/me/frota/multas', { token: tk.B })).body.list.map((f) => f.description), ['Velocidade B']);
  // pedágios: só repassados com conta a receber visível
  const pd = (await api('/portal/api/me/frota/pedagios', { token: tk.A })).body;
  assert.deepEqual(pd.list.map((x) => x.plaza), ['Praça A visível']);
  assert.equal(pd.total_cents, 1250);
  // relatório CSV
  const csv = await api('/portal/api/me/frota/relatorio.csv', { token: tk.A });
  assert.equal(csv.status, 200);
  assert.match(csv.type, /text\/csv/);
  assert.match(csv.text, /AAA1A11/);
  assert.doesNotMatch(csv.text, /BBB2B22|CCC3C33/);
  // agenda: devolução prevista do próprio carro
  const ag = (await api('/portal/api/me/frota/agenda', { token: tk.A })).body.items;
  assert.ok(ag.some((x) => x.kind === 'devolucao' && x.plate === 'AAA1A11'));
  assert.ok(!ag.some((x) => x.plate !== 'AAA1A11'));
  // perfil desligado: acesso cai na hora, com a mesma sessão
  portais.staffSetProfile(1, ADMIN, ids.B, 'frota', false);
  assert.equal((await api('/portal/api/me/frota', { token: tk.B })).status, 403);
  portais.staffSetProfile(1, ADMIN, ids.B, 'frota', true);
});

test('motorista: o cliente cadastra, libera e revoga pelo CPF; entra pelo login normal e vê só o carro atribuído', async () => {
  // antes da liberação o CPF não tem acesso
  routes._resetLimits();
  assert.equal((await api('/portal/api/login/start', { body: { audience: 'cliente', doc: CPF_D } })).body.code, 'NAO_CADASTRADO');
  let r = await api('/portal/api/me/frota/motoristas', { token: tk.A, body: { name: 'Davi Motorista', cpf: CPF_D, cnh_number: '12345678900', cnh_category: 'b', cnh_expires: day(400), phone: '(65) 98888-7777' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const drv = r.body.list.find((d) => d.cpf === CPF_D);
  assert.equal(drv.portal_access, false);
  assert.equal(drv.cnh_category, 'B');
  assert.equal((await api('/portal/api/me/frota/motoristas', { token: tk.A, body: { name: 'X', cpf: '11111111111' } })).body.code, 'CPF_INVALIDO');
  // CNH cifrada no disco
  const fd = new FormData(); fd.append('file', new Blob([JPG], { type: 'image/jpeg' }), 'cnh.jpg');
  r = await api(`/portal/api/me/frota/motoristas/${drv.id}/cnh`, { token: tk.A, form: fd });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const row = db.prepare('SELECT doc_file FROM customer_drivers WHERE id = ?').get(drv.id);
  const disk = fs.readFileSync(path.join(process.env.DATA_DIR, 'portais', row.doc_file));
  assert.equal(disk.indexOf(JPG.subarray(4, 64)), -1, 'arquivo cifrado');
  const dl = await fetch(`${base}/portal/api/me/frota/motoristas/${drv.id}/cnh`, { headers: { Authorization: `Bearer ${tk.A}` } });
  assert.ok(Buffer.from(await dl.arrayBuffer()).equals(JPG));
  // outro cliente não mexe no motorista de A
  assert.equal((await api(`/portal/api/me/frota/motoristas/${drv.id}/acesso`, { token: tk.B, body: { grant: true } })).status, 404);
  assert.equal((await api(`/portal/api/me/frota/motoristas/${drv.id}/cnh`, { token: tk.B })).status, 404);
  // carro: só um dos que estão com A
  assert.equal((await api(`/portal/api/me/frota/motoristas/${drv.id}/carro`, { token: tk.A, body: { vehicle_id: ids.V2 } })).body.code, 'VEICULO_INVALIDO');
  r = await api(`/portal/api/me/frota/motoristas/${drv.id}/carro`, { token: tk.A, body: { vehicle_id: ids.V1 } });
  assert.equal(r.body.list.find((d) => d.id === drv.id).vehicle.plate, 'AAA1A11');
  // libera
  r = await api(`/portal/api/me/frota/motoristas/${drv.id}/acesso`, { token: tk.A, body: { grant: true } });
  assert.equal(r.body.list.find((d) => d.id === drv.id).portal_access, true);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'portal.motorista_acesso_liberado' AND entity_id = ?").get(String(drv.id)));
  sent.length = 0;
  tk.D = await login(CPF_D);
  assert.equal(sent[0].phone, '5565988887777', 'o código vai para o WhatsApp informado pelo cliente');
  const me = (await api('/portal/api/me', { token: tk.D })).body;
  assert.deepEqual(me.portais.motorista, { clients: ['Alfa Transportes Ltda'] });
  assert.equal(me.portais.frota, null);
  assert.equal((await api('/portal/api/me/frota', { token: tk.D })).status, 403, 'motorista não vê o portal da empresa');
  const dv = (await api('/portal/api/me/motorista', { token: tk.D })).body;
  assert.equal(dv.assignments.length, 1);
  assert.equal(dv.assignments[0].vehicle.plate, 'AAA1A11');
  assert.ok(dv.incident_types.includes('Furto'));
  assert.doesNotMatch(JSON.stringify(dv), /BBB2B22|CCC3C33|Beta/);
  // revoga: a mesma sessão perde o acesso na hora
  await api(`/portal/api/me/frota/motoristas/${drv.id}/acesso`, { token: tk.A, body: { grant: false } });
  assert.equal((await api('/portal/api/me/motorista', { token: tk.D })).status, 403);
  assert.equal((await api('/portal/api/me', { token: tk.D })).body.portais.motorista, null);
  // a equipe também pode liberar (pedido por telefone)
  portais.staffDriverAccess(1, AGENTE, ids.A, drv.id, true);
  assert.equal((await api('/portal/api/me/motorista', { token: tk.D })).status, 200);
  ids.drv = drv.id;
});

test('ocorrência do motorista vira solicitação para a equipe analisar (não cria nem decide sinistro)', async () => {
  const before = db.prepare('SELECT COUNT(*) FROM fleet_claims').pluck().get();
  const fd = new FormData();
  for (const [k, v] of Object.entries({ when: `${day(0)}T09:30`, location: 'Av. das Torres', kind: 'Arranhão ou amassado', third_party: 'nao', details: 'Raspei no portão' })) fd.append(k, v);
  fd.append('files', new Blob([JPG], { type: 'image/jpeg' }), 'foto.jpg');
  const r = await api('/portal/api/me/motorista/ocorrencia', { token: tk.D, form: fd });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.protocol, /^SOL-/);
  const req = db.prepare('SELECT * FROM portal_requests WHERE protocol = ?').get(r.body.protocol);
  assert.equal(req.type, 'avaria');
  assert.equal(req.status, 'nova');
  assert.equal(req.plate, 'AAA1A11');
  assert.equal(req.fleet_customer_id, ids.A);
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_claims').pluck().get(), before, 'nenhum sinistro criado automaticamente');
  // o motorista acompanha em "Meus pedidos"; a empresa vê em ocorrências; a outra empresa não
  assert.ok((await api('/portal/api/me', { token: tk.D })).body.requests.some((x) => x.protocol === r.body.protocol));
  assert.deepEqual((await api('/portal/api/me/frota/ocorrencias', { token: tk.A })).body.list.map((x) => x.protocol), [r.body.protocol]);
  assert.deepEqual((await api('/portal/api/me/frota/ocorrencias', { token: tk.B })).body.list, []);
  // sem carro atribuído: não abre
  await api(`/portal/api/me/frota/motoristas/${ids.drv}/carro`, { token: tk.A, body: { vehicle_id: '' } });
  const fd2 = new FormData(); fd2.append('details', 'x');
  assert.equal((await api('/portal/api/me/motorista/ocorrencia', { token: tk.D, form: fd2 })).body.code, 'SEM_CARRO');
  // motorista desativado pelo cliente: sem acesso, nada apagado
  await api(`/portal/api/me/frota/motoristas/${ids.drv}/ativo`, { token: tk.A, body: { active: false } });
  assert.equal((await api('/portal/api/me/motorista', { token: tk.D })).status, 403);
  assert.ok(db.prepare('SELECT 1 FROM customer_drivers WHERE id = ? AND active = 0 AND portal_access = 0').get(ids.drv));
});

test('código do motorista vai SÓ para o celular cadastrado dele (nunca digitado na hora nem do cliente de frota); sem celular, nada é enviado', async () => {
  const CPF_E = '11144477735';
  routes._resetLimits();
  let r = await api('/portal/api/me/frota/motoristas', { token: tk.A, body: { name: 'Edu Motorista', cpf: CPF_E, phone: '(65) 91111-0000' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const drv = r.body.list.find((d) => d.cpf === CPF_E);
  // o WhatsApp informado é o da própria empresa: não libera
  r = await api(`/portal/api/me/frota/motoristas/${drv.id}/acesso`, { token: tk.A, body: { grant: true } });
  assert.equal(r.body.code, 'WHATSAPP_DO_CLIENTE');
  r = await api(`/portal/api/me/frota/motoristas/${drv.id}`, { token: tk.A, body: { phone: '(65) 97777-1234' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await api(`/portal/api/me/frota/motoristas/${drv.id}/acesso`, { token: tk.A, body: { grant: true } });
  assert.equal(r.body.list.find((d) => d.id === drv.id).portal_access, true);
  // alguém abriu uma solicitação no site com este CPF e OUTRO número (digitado na hora): não vale para o código
  const t = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO portal_requests (company_id, audience, type, name, phone, doc, access_key_hash, created_at, updated_at) VALUES (1, 'cliente', 'outro', 'Edu', '5565966665555', ?, 'x', ?, ?)").run(CPF_E, t, t);
  routes._resetLimits();
  const st = await api('/portal/api/login/start', { body: { audience: 'cliente', doc: CPF_E } });
  assert.equal(st.status, 200, JSON.stringify(st.body));
  assert.deepEqual(st.body.options, [{ channel: 'whatsapp', hint: '(65) •••••-1234' }], 'número mascarado, sem o número inteiro');
  assert.doesNotMatch(JSON.stringify(st.body), /977771234|5565977771234/);
  sent.length = 0;
  const c = await api('/portal/api/login/code', { body: { audience: 'cliente', doc: CPF_E, channel: 'whatsapp' } });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.equal(c.body.hint, '(65) •••••-1234');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].phone, '5565977771234', 'vai para o celular cadastrado do motorista');
  // sem celular cadastrado (ou só o da empresa): mensagem clara e NADA é enviado
  for (const phone of [null, '5565911110000']) {
    db.prepare('UPDATE customer_drivers SET phone = ? WHERE id = ?').run(phone, drv.id);
    routes._resetLimits();
    sent.length = 0;
    const s0 = await api('/portal/api/login/start', { body: { audience: 'cliente', doc: CPF_E } });
    assert.equal(s0.body.code, 'MOTORISTA_SEM_CELULAR', JSON.stringify(s0.body));
    assert.match(s0.body.error || s0.body.message || '', /atualizar o seu celular/);
    const c0 = await api('/portal/api/login/code', { body: { audience: 'cliente', doc: CPF_E, channel: 'whatsapp' } });
    assert.equal(c0.body.code, 'MOTORISTA_SEM_CELULAR');
    assert.equal(sent.length, 0, 'nada enviado (nem para o número digitado no site, nem para a empresa)');
  }
  db.prepare('UPDATE customer_drivers SET phone = ? WHERE id = ?').run('5565977771234', drv.id);
});

test('proprietário vê só os próprios carros (rentabilidade) e o repasse fica "a definir"', async () => {
  // a equipe liga o carro ao proprietário (frota.editar) e o perfil (crm.editar)
  assert.throws(() => portais.staffSetVehicleOwner(1, AGENTE, ids.V3, { doc: CPF_O }), /Sem permissão/);
  assert.throws(() => portais.staffSetVehicleOwner(1, ADMIN, ids.V3, { doc: '52998224725' }), /Cadastre o proprietário/);
  portais.staffSetVehicleOwner(1, ADMIN, ids.V3, { doc: CPF_O, since: day(-60) });
  assert.equal(portais.staffVehicleOwner(1, ADMIN, ids.V3).owner.customer_id, ids.O);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'frota.proprietario_definido' AND entity_id = ?").get(String(ids.V3)));
  tk.O = await login(CPF_O);
  assert.equal((await api('/portal/api/me/proprietario', { token: tk.O })).status, 403, 'sem o perfil ligado, nada aparece');
  portais.staffSetProfile(1, ADMIN, ids.O, 'proprietario', true);
  assert.deepEqual((await api('/portal/api/me', { token: tk.O })).body.portais.proprietario, { vehicles: 1 });
  const o = (await api('/portal/api/me/proprietario?periodo=90', { token: tk.O })).body;
  assert.deepEqual(o.list.map((x) => x.plate), ['CCC3C33']);
  assert.ok(o.list[0].revenue_cents > 0, 'receita bruta do carro');
  assert.ok(o.list[0].occupancy > 0);
  assert.equal(o.repasse.defined, false);
  assert.doesNotMatch(JSON.stringify(o), /Beta|AAA1A11|BBB2B22/, 'não mostra quem alugou nem os outros carros');
  // os clientes de frota não veem o portal do proprietário, e o proprietário não vê o de frota
  assert.equal((await api('/portal/api/me/proprietario', { token: tk.A })).status, 403);
  assert.equal((await api('/portal/api/me/frota', { token: tk.O })).status, 403);
  // equipe: bloco do CRM mostra perfis, motoristas e carros do proprietário
  const s = portais.staffCustomerPortal(1, AGENTE, ids.O);
  assert.equal(s.profiles.proprietario.active, true);
  assert.deepEqual(s.owned_vehicles.map((v) => v.plate), ['CCC3C33']);
  // tirar o proprietário corta o acesso
  portais.staffSetVehicleOwner(1, ADMIN, ids.V3, { doc: '' });
  assert.equal((await api('/portal/api/me/proprietario', { token: tk.O })).status, 403);
});
