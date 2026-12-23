// Portal do cliente e do fornecedor (Fase A).
// 1) Regras: formulários, protocolo + chave, resposta do cliente, nota interna x resposta pública, avisos.
// 2) Fornecedores: cadastro pelo CNPJ (sem duplicar), aprovação só com permissão.
// 3) LGPD: anonimizar o cliente apaga dados e anexos das solicitações; solicitação aberta segura o prazo de guarda.
// 4) HTTP: CORS só dos sites autorizados, armadilha para robôs, limite de envios, envio com foto.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ate } from './apoio-espera.js';
import http from 'node:http';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-portal-'));

let db, store, routes, crm, lgpd, perms, express;
const ADMIN = { type: 'user', user: { id: 1, name: 'Admin', role: 'admin' } };
const AGENTE = { type: 'user', user: { id: 7, name: 'Ana Souza', role: 'agent', permissions: '[]' } };
const sent = [];
const staffEvents = [];
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const PDF = Buffer.from('%PDF-1.4\n' + 'x'.repeat(100));
const CPF = '52998224725';
const CNPJ = '11222333000181';

const avaria = (extra = {}) => ({
  type: 'avaria', name: 'Maria da Silva', phone: '(65) 99999-1234', email: 'maria@example.com', doc: CPF,
  plate: 'abc-1d23', when: '2026-12-10T14:30', location: 'Av. do CPA, Cuiabá', kind: 'Arranhão ou amassado',
  third_party: 'nao', details: 'Raspei na coluna do estacionamento', consent: '1', ...extra,
});

let server; let base;
before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js'); // aplica as migrações, na mesma ordem do servidor
  store = await import('../src/portal/store.js');
  routes = await import('../src/portal/routes.js');
  crm = await import('../src/crm/customers.js');
  lgpd = await import('../src/crm/lgpd.js');
  perms = await import('../src/core/permissions.js');
  express = (await import('express')).default;
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role) VALUES (7, 'Ana Souza', 'ana7', 'x', 'agent')").run();
  store.setNotifier({ whatsapp: async (phone, text) => { sent.push({ phone, text }); }, staff: (e) => staffEvents.push(e) });

  const app = express();
  app.use(express.json());
  routes.mountPortal(app);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('formulários: todos os tipos têm contato + campos, e o fornecedor exige CNPJ', () => {
  const { forms } = store.publicTypes();
  assert.ok(forms.length >= 12);
  for (const f of forms) {
    assert.ok(f.fields.find((x) => x.k === 'name' && x.req), `${f.id} sem nome`);
    assert.ok(f.fields.find((x) => x.k === 'phone' && x.req), `${f.id} sem WhatsApp`);
  }
  const cred = forms.find((f) => f.id === 'credenciamento');
  assert.equal(cred.audience, 'fornecedor');
  assert.ok(cred.fields.find((x) => x.k === 'doc' && x.req && x.cnpj));
  assert.ok(forms.find((f) => f.id === 'lgpd').fields.find((x) => x.k === 'doc' && x.req), 'LGPD exige CPF/CNPJ');
});

test('validação: junta todos os erros e normaliza placa, telefone e documento', () => {
  assert.throws(() => store.validateForm('avaria', { type: 'avaria', name: '', phone: '123', plate: 'XX', doc: '11111111111' }), (e) => {
    assert.equal(e.code, 'DADOS_INVALIDOS');
    assert.ok(e.errors.length >= 5);
    assert.ok(e.errors.some((m) => m.includes('placa inválida')));
    return true;
  });
  const v = store.validateForm('avaria', avaria());
  assert.equal(v.contact.plate, 'ABC1D23');
  assert.equal(v.contact.phone, '5565999991234');
  assert.equal(v.contact.doc, CPF);
  assert.equal(v.data.third_party, 'Não');
  assert.equal(v.data.when, '2026-12-10 14:30');
  assert.throws(() => store.validateForm('nao-existe', {}), /inválido/);
  assert.throws(() => store.validateForm('avaria', avaria({ kind: 'Inventado' })), /escolha uma opção/);
});

test('criar: protocolo SOL, chave, prazo pela urgência e aviso por WhatsApp com a chave', async () => {
  sent.length = 0; staffEvents.length = 0;
  const r = await store.createRequest(avaria(), [{ originalname: 'foto.jpg', buffer: JPG }], { ip: '1.2.3.4' });
  assert.match(r.protocol, /^SOL-\d{6}$/);
  assert.match(r.key, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const row = db.prepare('SELECT * FROM portal_requests WHERE protocol = ?').get(r.protocol);
  assert.equal(row.priority, 'alta');
  assert.equal(row.status, 'nova');
  assert.ok(row.due_at - row.created_at === 24 * 3600);
  assert.notEqual(row.access_key_hash, r.key, 'a chave não fica gravada em texto');
  await ate(() => sent.length >= 1, 'o aviso da solicitação sair pelo WhatsApp'); // 211 (P-189b): era espera fixa de 10 ms
  assert.equal(sent.length, 1);
  assert.equal(sent[0].phone, '5565999991234');
  assert.ok(sent[0].text.includes(r.protocol) && sent[0].text.includes(r.key));
  assert.equal(staffEvents[0].event, 'nova');
  // o anexo fica criptografado no disco
  const att = db.prepare('SELECT * FROM portal_attachments WHERE request_id = ?').get(row.id);
  const raw = fs.readFileSync(path.join(store.PORTAL_DIR, att.file));
  assert.ok(!raw.subarray(0, 4).equals(JPG.subarray(0, 4)));
  assert.deepEqual(store._readAttachment(att).buffer, JPG);
});

test('criar: sem consentimento, robô (armadilha) e arquivo que não é foto/PDF são recusados', async () => {
  await assert.rejects(store.createRequest(avaria({ consent: '' })), /concorda/);
  await assert.rejects(store.createRequest(avaria({ nao_preencha: 'http://spam' })), /bloqueado/);
  await assert.rejects(store.createRequest(avaria(), [{ originalname: 'virus.exe', buffer: Buffer.from('MZ' + 'x'.repeat(50)) }]), /foto .* ou PDF/);
  await assert.rejects(store.createRequest(avaria(), Array.from({ length: 7 }, () => ({ originalname: 'a.jpg', buffer: JPG }))), /no máximo 6/);
});

test('acompanhar: protocolo + chave; chave errada não revela nada; nota interna não aparece', async () => {
  const r = await store.createRequest(avaria(), []);
  assert.throws(() => store.trackRequest(r.protocol, 'AAAA-BBBB'), /não conferem/);
  assert.throws(() => store.trackRequest('SOL-999999', r.key), /não conferem/);
  const id = db.prepare('SELECT id FROM portal_requests WHERE protocol = ?').get(r.protocol).id;
  const numero = Number(r.protocol.slice(4));
  assert.equal(store.trackRequest(`sol${numero}`, r.key.toLowerCase().replace('-', '')).protocol, r.protocol, 'aceita sem traço, sem zeros e minúsculo');

  sent.length = 0;
  await store.staffMessage(1, AGENTE, id, { text: 'Cliente parece nervoso', internal: '1' });
  await store.staffMessage(1, AGENTE, id, { text: 'Pode enviar mais uma foto da lateral?', internal: '0', status: 'aguardando_cliente' });
  const v = store.trackRequest(r.protocol, r.key);
  assert.equal(v.status, 'aguardando_cliente');
  assert.ok(!JSON.stringify(v).includes('nervoso'), 'nota interna não vai para o cliente');
  assert.ok(v.events.some((e) => e.text === 'Pode enviar mais uma foto da lateral?'));
  assert.equal(sent.length, 1, 'só a resposta pública vai por WhatsApp');
  assert.ok(sent[0].text.includes('Aguardando sua resposta'));
  const d = store.requestDetail(1, id);
  assert.equal(d.assigned_user_id, 7, 'quem responde primeiro vira responsável');
  assert.ok(d.events.some((e) => e.internal && e.text === 'Cliente parece nervoso'));

  // cliente responde com foto → volta para "em andamento" e avisa a equipe
  staffEvents.length = 0;
  const v2 = store.customerReply(r.protocol, r.key, 'Segue a foto', [{ originalname: 'lateral.jpg', buffer: JPG }]);
  assert.equal(v2.status, 'em_andamento');
  assert.equal(v2.events.at(-1).attachments.length, 1);
  assert.equal(staffEvents[0].event, 'resposta');
  const attId = v2.events.at(-1).attachments[0].id;
  assert.deepEqual(store.publicAttachment(r.protocol, r.key, attId).buffer, JPG);

  // concluída: cliente não responde mais
  await store.updateRequest(1, AGENTE, id, { status: 'resolvida' });
  assert.throws(() => store.customerReply(r.protocol, r.key, 'oi'), /encerrada/);
  assert.ok(store.requestDetail(1, id).closed_at);
});

test('painel: filtros, atrasadas, responsável, prioridade e histórico de mudanças', async () => {
  const r = await store.createRequest({ type: 'assistencia', name: 'João Pereira', phone: '65988887777', doc: '12345678909', plate: 'QWE4R56', location: 'BR-163 km 500', problem: 'Pneu furado', can_drive: 'nao', consent: 'on' });
  const id = db.prepare('SELECT id FROM portal_requests WHERE protocol = ?').get(r.protocol).id;
  db.prepare('UPDATE portal_requests SET due_at = ? WHERE id = ?').run(Math.floor(Date.now() / 1000) - 60, id);
  const list = store.listRequests(1, 7, { overdue: '1' });
  assert.ok(list.find((x) => x.id === id && x.overdue && x.priority === 'urgente'));
  assert.equal(store.listRequests(1, 7, { q: 'QWE4R56' })[0].id, id);
  assert.equal(store.listRequests(1, 7, { q: '88887777' })[0].id, id);
  staffEvents.length = 0;
  await store.updateRequest(1, ADMIN, id, { assigned_user_id: 7, priority: 'alta', due_at: Math.floor(Date.now() / 1000) + 3600 });
  assert.equal(staffEvents[0].event, 'atribuida');
  assert.deepEqual(staffEvents[0].to, [7]);
  assert.ok(store.listRequests(1, 7, { assigned: 'me' }).find((x) => x.id === id));
  const kinds = store.requestDetail(1, id).events.map((e) => e.kind);
  for (const k of ['criada', 'responsavel', 'prioridade', 'prazo']) assert.ok(kinds.includes(k), k);
  const s = store.summary(1, 7);
  assert.ok(s.abertas >= 1 && s.minhas >= 1);
  await assert.rejects(store.updateRequest(1, ADMIN, id, { status: 'inventado' }), /Status inválido/);
});

test('nova chave: a antiga deixa de valer', async () => {
  const r = await store.createRequest(avaria(), []);
  const id = db.prepare('SELECT id FROM portal_requests WHERE protocol = ?').get(r.protocol).id;
  const { key } = await store.regenerateKey(1, ADMIN, id);
  assert.throws(() => store.trackRequest(r.protocol, r.key), /não conferem/);
  assert.equal(store.trackRequest(r.protocol, key).protocol, r.protocol);
});

test('fornecedor: cadastro pelo CNPJ sem duplicar, aprovação só com permissão', async () => {
  const body = { type: 'credenciamento', name: 'Oficina Boa Ltda', doc: CNPJ, contact_name: 'Carlos', phone: '65 3333-4444', email: 'compras@oficina.com',
    categories: ['Oficina mecânica', 'Inventada'], cities: 'Cuiabá', details: 'Oficina com 20 anos', consent: '1' };
  const a = await store.createRequest(body, [{ originalname: 'cnpj.pdf', buffer: PDF }]);
  assert.match(a.protocol, /^FOR-\d{6}$/);
  await store.createRequest({ ...body, categories: 'Pneus e alinhamento', details: 'Agora com pneus' });
  const list = store.listSuppliers(1, {});
  assert.equal(list.length, 1, 'mesmo CNPJ = mesmo fornecedor');
  assert.deepEqual(list[0].categories, ['Pneus e alinhamento']);
  assert.equal(list[0].status, 'em_analise');
  assert.equal(list[0].requests, 2);
  assert.equal(store.listSuppliers(1, { category: 'Pneus e alinhamento' }).length, 1);
  assert.equal(store.listSuppliers(1, { category: 'Seguros' }).length, 0);
  // atendente comum não aprova
  assert.ok(!perms.can(AGENTE, 'fornecedores.aprovar'));
  assert.ok(perms.can(AGENTE, 'solicitacoes.atender'));
  await assert.rejects(store.updateSupplier(1, AGENTE, list[0].id, { status: 'aprovado' }, { canApprove: false }), /Sem permissão/);
  sent.length = 0;
  const s = await store.updateSupplier(1, ADMIN, list[0].id, { status: 'aprovado', notes: 'Visitado' }, { canApprove: true });
  assert.equal(s.status, 'aprovado');
  assert.equal(s.reviewed_by, 1);
  assert.ok(sent[0].text.includes('aprovado'));
  // reenvio do cadastro não tira a aprovação
  await store.createRequest(body);
  assert.equal(store.supplierDetail(1, s.id).status, 'aprovado');
  const d = store.requestDetail(1, db.prepare('SELECT id FROM portal_requests WHERE protocol = ?').get(a.protocol).id);
  assert.equal(d.supplier.name, 'Oficina Boa Ltda');
  assert.ok(d.fields.find((f) => f.label === 'Quem preencheu' && f.value === 'Carlos'));
});

test('CRM: liga ao cliente existente pelo WhatsApp; sem cadastro, cria ao vincular', async () => {
  const c = crm.createCustomer(1, ADMIN, { type: 'pf', name: 'Cliente Antigo', phone: '65977776666' });
  const r = await store.createRequest({ type: 'documentos', name: 'Cliente Antigo', phone: '65 97777-6666', doc: '98765432100', doc_kind: 'Boleto', consent: '1' });
  const row = db.prepare('SELECT * FROM portal_requests WHERE protocol = ?').get(r.protocol);
  assert.equal(row.customer_id, c.id, 'achou pelo WhatsApp');
  const r2 = await store.createRequest({ type: 'documentos', name: 'Pessoa Nova', phone: '65 96666-5555', doc: '11144477735', doc_kind: 'Contrato', consent: '1' });
  const id2 = db.prepare('SELECT id FROM portal_requests WHERE protocol = ?').get(r2.protocol).id;
  assert.equal(store.requestDetail(1, id2).customer, null);
  const d = await store.linkCustomer(1, ADMIN, id2);
  assert.equal(d.customer.name, 'Pessoa Nova');
  assert.equal(crm.findByIdentity(1, 'whatsapp', '5565966665555').id, d.customer.id);
});

test('LGPD: anonimizar apaga dados e anexos; solicitação aberta segura o prazo de guarda', async () => {
  const c = crm.createCustomer(1, ADMIN, { type: 'pf', name: 'Titular Teste', phone: '65955554444', email: 'titular@example.com' });
  const r = await store.createRequest({ type: 'reclamacao', name: 'Titular Teste', phone: '65955554444', doc: '22233344405', kind: 'Reclamação', details: 'Texto pessoal', consent: '1' },
    [{ originalname: 'x.jpg', buffer: JPG }]);
  const row = db.prepare('SELECT * FROM portal_requests WHERE protocol = ?').get(r.protocol);
  assert.equal(row.customer_id, c.id);
  // passado o prazo, mas com solicitação aberta: não entra na lista
  const old = Math.floor(Date.now() / 1000) - 400 * 24 * 3600;
  db.prepare('UPDATE customers SET created_at = ?, updated_at = ? WHERE id = ?').run(old, old, c.id);
  db.prepare('UPDATE customer_identities SET created_at = ? WHERE customer_id = ?').run(old, c.id);
  db.prepare('UPDATE portal_requests SET created_at = ?, updated_at = ? WHERE id = ?').run(old, old, row.id);
  assert.ok(!lgpd.retentionCandidates(1, 12).find((x) => x.id === c.id), 'aberta segura');
  db.prepare("UPDATE portal_requests SET status = 'resolvida' WHERE id = ?").run(row.id);
  assert.ok(lgpd.retentionCandidates(1, 12).find((x) => x.id === c.id), 'encerrada e antiga: entra');

  const att = db.prepare('SELECT file FROM portal_attachments WHERE request_id = ?').get(row.id);
  crm.anonymizeCustomer(1, ADMIN, c.id, 'Pedido do titular');
  const after = db.prepare('SELECT * FROM portal_requests WHERE id = ?').get(row.id);
  assert.equal(after.phone, null);
  assert.equal(after.email, null);
  assert.equal(after.data, '{}');
  assert.match(after.name, /anonimizado/);
  assert.ok(!fs.existsSync(path.join(store.PORTAL_DIR, att.file)), 'anexo apagado do disco');
  assert.ok(!db.prepare("SELECT 1 FROM portal_events WHERE request_id = ? AND text LIKE '%pessoal%'").get(row.id));
});

// ---------------------------------------------------------------- HTTP
const ORIGEM = 'https://www.aluguenasal.com.br';

test('HTTP: formulários liberados para o site; outro site não envia', async () => {
  routes._resetLimits();
  const t = await fetch(`${base}/portal/api/types`, { headers: { origin: ORIGEM } });
  assert.equal(t.headers.get('access-control-allow-origin'), ORIGEM);
  assert.ok((await t.json()).forms.length >= 12);
  const pre = await fetch(`${base}/portal/api/track`, { method: 'OPTIONS', headers: { origin: 'https://golpe.example', 'access-control-request-method': 'POST' } });
  assert.equal(pre.status, 403);
  const fd = new FormData();
  for (const [k, v] of Object.entries(avaria())) fd.append(k, v);
  const bad = await fetch(`${base}/portal/api/requests`, { method: 'POST', body: fd, headers: { origin: 'https://golpe.example' } });
  assert.equal(bad.status, 403);
});

test('HTTP: envio com foto, acompanhamento e resposta pelo site', async () => {
  routes._resetLimits();
  const fd = new FormData();
  for (const [k, v] of Object.entries(avaria())) fd.append(k, v);
  fd.append('files', new Blob([JPG], { type: 'image/jpeg' }), 'batida.jpg');
  const res = await fetch(`${base}/portal/api/requests`, { method: 'POST', body: fd, headers: { origin: ORIGEM } });
  const r = await res.json();
  assert.equal(res.status, 200, JSON.stringify(r));
  assert.match(r.protocol, /^SOL-/);

  const tf = new FormData(); tf.append('protocol', r.protocol); tf.append('key', r.key);
  const tr = await (await fetch(`${base}/portal/api/track`, { method: 'POST', body: tf, headers: { origin: ORIGEM } })).json();
  assert.equal(tr.status, 'nova');
  const att = tr.events[0].attachments[0];
  assert.equal(att.name, 'batida.jpg');
  const file = await fetch(`${base}/portal/api/file/${att.id}?p=${r.protocol}&k=${r.key}`);
  assert.equal(file.status, 200);
  assert.match(file.headers.get('content-disposition'), /^attachment/);
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), JPG);

  const rf = new FormData(); rf.append('protocol', r.protocol); rf.append('key', r.key); rf.append('text', 'Mais detalhes');
  const rr = await (await fetch(`${base}/portal/api/reply`, { method: 'POST', body: rf, headers: { origin: ORIGEM } })).json();
  assert.equal(rr.events.at(-1).text, 'Mais detalhes');

  const big = new FormData();
  for (const [k, v] of Object.entries(avaria())) big.append(k, v);
  big.append('files', new Blob([Buffer.concat([JPG, Buffer.alloc(store.MAX_FILE_BYTES)])]), 'grande.jpg');
  const rb = await fetch(`${base}/portal/api/requests`, { method: 'POST', body: big, headers: { origin: ORIGEM } });
  assert.equal(rb.status, 400);
  assert.match((await rb.json()).error, /até 10 MB/);
});

test('HTTP: cadastro de fornecedor pela página (campo Site + armadilha vazia) passa; armadilha preenchida bloqueia', async () => {
  routes._resetLimits();
  const campos = { type: 'credenciamento', name: 'Oficina Site Ltda', doc: '11444777000161', contact_name: 'Ana', phone: '65911112222', email: 'a@oficina.com',
    cities: 'Cuiabá', details: 'Oficina', consent: '1', website: '', nao_preencha: '' };
  const fd = new FormData();
  for (const [k, v] of Object.entries(campos)) fd.append(k, v);
  fd.append('categories', 'Autopeças');
  fd.append('website', ''); // a página manda o campo "Site ou Instagram" vazio
  const ok = await fetch(`${base}/portal/api/requests`, { method: 'POST', body: fd, headers: { origin: ORIGEM } });
  assert.equal(ok.status, 200, JSON.stringify(await ok.clone().json()));
  const robo = new FormData();
  for (const [k, v] of Object.entries({ ...campos, nao_preencha: 'spam' })) robo.append(k, v);
  robo.append('categories', 'Autopeças');
  const r = await fetch(`${base}/portal/api/requests`, { method: 'POST', body: robo, headers: { origin: ORIGEM } });
  assert.equal(r.status, 400);
});

test('HTTP: limite de envios por IP e de tentativas de chave por protocolo', async () => {
  routes._resetLimits();
  let last;
  for (let i = 0; i < 7; i++) {
    const fd = new FormData();
    for (const [k, v] of Object.entries(avaria({ consent: '' }))) fd.append(k, v); // inválido de propósito: não grava nada
    last = await fetch(`${base}/portal/api/requests`, { method: 'POST', body: fd, headers: { origin: ORIGEM } });
  }
  assert.equal(last.status, 429);
  routes._resetLimits();
  let st;
  for (let i = 0; i < 16; i++) {
    const tf = new FormData(); tf.append('protocol', 'SOL-000001'); tf.append('key', `ZZZZ-ZZ${String(i).padStart(2, '2')}`);
    st = (await fetch(`${base}/portal/api/track`, { method: 'POST', body: tf, headers: { origin: ORIGEM } })).status;
  }
  assert.equal(st, 429, 'chave chutada várias vezes bloqueia o protocolo');
});

test('equipe abre solicitação para o cliente: sem aceite, com responsável, protocolo no WhatsApp e o cliente acompanha', async () => {
  const before = sent.length;
  const { consent: _c, ...semAceite } = avaria({ name: 'Joana Balcão', phone: '(65) 99777-1000', doc: '86288366757', email: '' });
  const r = await store.staffCreateRequest(1, ADMIN, { ...semAceite, assign_me: '1', notify: '1' }, [{ originalname: 'foto.jpg', buffer: JPG }]);
  assert.match(r.protocol, /^SOL-\d{6}$/);
  assert.equal(r.notified, true);
  assert.equal(sent.length, before + 1);
  assert.match(sent.at(-1).text, /A equipe da SAL abriu para você/);
  assert.match(sent.at(-1).text, new RegExp(r.key));
  const d = store.requestDetail(1, r.id);
  assert.equal(d.status, 'em_andamento');
  assert.equal(d.assigned_user_id, 1);
  assert.ok(d.events.some((e) => e.internal && /Aberta pela equipe \(Admin\)/.test(e.text)));
  assert.equal(store.trackRequest(r.protocol, r.key).protocol, r.protocol, 'cliente acompanha pelo site');
  assert.equal(staffEvents.at(-1).event, 'nova');
  // sem avisar: nada vai para o WhatsApp, a chave volta para a equipe repassar
  const n = sent.length;
  const r2 = await store.staffCreateRequest(1, AGENTE, { ...semAceite, notify: '0' });
  assert.equal(r2.notified, false);
  assert.equal(sent.length, n);
  assert.equal(store.requestDetail(1, r2.id).status, 'nova');
  await assert.rejects(store.staffCreateRequest(1, ADMIN, { type: 'avaria', name: 'X' }), { code: 'DADOS_INVALIDOS' });
});

test('equipe abre solicitação para fornecedor com CPF (pessoa física), sem e-mail', async () => {
  const forms = store.staffForms();
  const cad = forms.find((f) => f.id === 'credenciamento');
  assert.equal(cad.fields.find((f) => f.k === 'doc').cnpj, undefined, 'fornecedor pode ter CPF');
  assert.equal(cad.fields.find((f) => f.k === 'email').req, false);
  assert.ok(!cad.fields.some((f) => f.type === 'file'));
  const r = await store.staffCreateRequest(1, ADMIN, {
    type: 'credenciamento', name: 'João Funileiro', doc: '39053344705', phone: '65966661111',
    categories: ['Funilaria e pintura'], cities: 'Cuiabá', details: 'Ligou pedindo para ser fornecedor',
  });
  assert.match(r.protocol, /^FOR-\d{6}$/);
  const s = db.prepare("SELECT * FROM suppliers WHERE cnpj = '39053344705'").get();
  assert.equal(s.status, 'em_analise');
  assert.equal(store.getRaw(r.id).supplier_id, s.id);
});
