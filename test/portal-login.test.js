// Portal — Fase B: login do cliente/fornecedor e pasta de documentos (Dropbox simulado em memória).
// 1) Só entra quem tem relação com a SAL; código de 6 dígitos pelo WhatsApp; tentativas limitadas; senha opcional.
// 2) "Meus pedidos": vê as próprias solicitações (inclusive as antigas, sem login) e não vê as dos outros.
// 3) Documentos: pasta própria, envio sem sobrescrever, download só da própria pasta, sem rota de apagar.
// 4) Fornecedor bloqueado não entra; equipe bloqueia acesso; LGPD desliga o acesso.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-portal-login-'));

let db, store, accounts, routes, dropbox, crm, express, backupMod;
const sent = [];
const staffEvents = [];
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const PDF = Buffer.from('%PDF-1.4\n' + 'x'.repeat(100));
const CNPJ = '11222333000181';
const CPF_M = '52998224725'; // Maria
const mails = [];
const ADMIN = { type: 'user', user: { id: 1, name: 'Admin', role: 'admin' } };

// Dropbox de mentira: caminhos em minúsculas como chave, ids estáveis, "add" com autorename
const fake = {
  items: new Map(), seq: 0, calls: [],
  connected: () => true,
  _put(p, tag, extra = {}) {
    const key = p.toLowerCase();
    if (!this.items.has(key)) this.items.set(key, { '.tag': tag, id: `id:FAKE${++this.seq}abc`, name: p.split('/').pop(), path_display: p, path_lower: key, ...extra });
    return this.items.get(key);
  },
  async createFolder(p) { this.calls.push(['createFolder', p]); this._put(p, 'folder'); },
  async list(p) {
    this.calls.push(['list', p]);
    const k = p.toLowerCase();
    if (!this.items.has(k)) throw Object.assign(new Error('not found'), { code: 'DROPBOX_NAO_ENCONTRADO' });
    return [...this.items.values()].filter((e) => e.path_lower.startsWith(`${k}/`));
  },
  async upload(p, buf) {
    this.calls.push(['upload', p]);
    let target = p; let n = 0;
    const dot = p.lastIndexOf('.');
    while (this.items.has(target.toLowerCase())) { n += 1; target = dot > p.lastIndexOf('/') ? `${p.slice(0, dot)} (${n})${p.slice(dot)}` : `${p} (${n})`; }
    return this._put(target, 'file', { size: buf.length, server_modified: new Date(Date.now() + this.seq * 1000).toISOString(), content: buf });
  },
  async metadata(id) {
    const e = [...this.items.values()].find((x) => x.id === id || x.path_lower === String(id).toLowerCase());
    if (!e) throw Object.assign(new Error('not found'), { code: 'DROPBOX_NAO_ENCONTRADO' });
    return e;
  },
  async tempLink(id) { return `https://dl.example/${encodeURIComponent(id)}`; },
};

let server; let base;
before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  store = await import('../src/portal/store.js');
  accounts = await import('../src/portal/accounts.js');
  routes = await import('../src/portal/routes.js');
  dropbox = await import('../src/portal/dropbox.js');
  crm = await import('../src/crm/customers.js');
  backupMod = await import('../src/backup.js');
  express = (await import('express')).default;
  dropbox._setDropbox(fake);
  store.setNotifier({ whatsapp: async (phone, text) => { sent.push({ phone, text }); }, staff: (e) => staffEvents.push(e) });
  const app = express();
  app.use(express.json());
  routes.mountPortal(app);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); dropbox?._setDropbox(null); });

const lastCode = () => /\*(\d{6})\*/.exec(sent[sent.length - 1].text)[1];
const api = async (p, { token, body, form, method } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (form) payload = form; else if (body) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(base + p, { method: method || (payload ? 'POST' : 'GET'), headers, body: payload });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const lastMailCode = () => /(\d{6})/.exec(mails[mails.length - 1].subject)[1];
async function loginByCode(audience, doc, channel = 'whatsapp') {
  const c = await api('/portal/api/login/code', { body: { audience, doc, channel } });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  const v = await api('/portal/api/login/verify', { body: { audience, doc, code: channel === 'email' ? lastMailCode() : lastCode() } });
  assert.equal(v.status, 200, JSON.stringify(v.body));
  return v.body.token;
}
const avaria = (extra = {}) => ({
  type: 'avaria', name: 'Maria da Silva', phone: '(65) 99999-1234', email: 'maria@example.com',
  plate: 'ABC1D23', when: '2026-12-10T14:30', location: 'Cuiabá', kind: 'Arranhão ou amassado',
  third_party: 'nao', details: 'Raspei na coluna', consent: '1', doc: CPF_M, ...extra,
});

test('quem não tem relação com a SAL não recebe código; documento inválido é recusado', async () => {
  routes._resetLimits();
  const r = await api('/portal/api/login/start', { body: { audience: 'cliente', doc: '123.456.789-09' } });
  assert.equal(r.status, 404);
  assert.equal(r.body.code, 'NAO_CADASTRADO');
  assert.equal((await api('/portal/api/login/code', { body: { audience: 'cliente', doc: '12345678909' } })).body.code, 'NAO_CADASTRADO');
  assert.equal((await api('/portal/api/login/start', { body: { audience: 'cliente', doc: '111.111.111-11' } })).body.code, 'DOCUMENTO_INVALIDO');
  assert.equal((await api('/portal/api/login/start', { body: { audience: 'fornecedor', doc: CPF_M } })).body.code, 'NAO_CADASTRADO', 'fornecedor também entra com CPF (cadastro antigo de pessoa física)');
  assert.equal((await api('/portal/api/login/start', { body: { audience: 'fornecedor', doc: '11.111.111/1111-11' } })).body.code, 'DOCUMENTO_INVALIDO');
  assert.equal((await api('/portal/api/login/start', { body: { audience: 'outro', doc: CPF_M } })).status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) FROM portal_accounts').pluck().get(), 0);
});

test('cliente com solicitação antiga entra com o CPF e o código do WhatsApp e vê "Meus pedidos"', async () => {
  routes._resetLimits();
  const antiga = await store.createRequest(avaria());
  const outra = await store.createRequest(avaria({ name: 'João', phone: '(65) 97777-0000', doc: '12345678909' }));
  sent.length = 0;
  // e-mail ainda não configurado: só o WhatsApp é oferecido
  const st = await api('/portal/api/login/start', { body: { audience: 'cliente', doc: '529.982.247-25' } });
  assert.equal(st.status, 200, JSON.stringify(st.body));
  assert.deepEqual(st.body, { options: [{ channel: 'whatsapp', hint: '(65) •••••-1234' }], has_password: false });
  assert.equal(sent.length, 0, 'só consultar não envia nada');
  assert.equal((await api('/portal/api/login/code', { body: { audience: 'cliente', doc: CPF_M, channel: 'email' } })).body.code, 'CANAL_INDISPONIVEL');
  const c = await api('/portal/api/login/code', { body: { audience: 'cliente', doc: '529.982.247-25', channel: 'whatsapp' } });
  assert.equal(c.status, 200);
  assert.equal(c.body.hint, '(65) •••••-1234');
  assert.equal(c.body.channel, 'whatsapp');
  assert.equal(sent[0].phone, '5565999991234');
  assert.match(sent[0].text, /código de acesso à Área do cliente/);
  // código errado conta tentativa
  const errado = await api('/portal/api/login/verify', { body: { audience: 'cliente', doc: CPF_M, code: lastCode() === '000000' ? '111111' : '000000' } });
  assert.equal(errado.status, 400);
  assert.equal(errado.body.code, 'CODIGO_ERRADO');
  const v = await api('/portal/api/login/verify', { body: { audience: 'cliente', doc: CPF_M, code: lastCode() } });
  assert.equal(v.status, 200);
  assert.ok(v.body.token.length > 30);
  assert.equal(v.body.account.first_name, 'Maria');
  // o token não fica guardado em claro
  assert.equal(db.prepare('SELECT COUNT(*) FROM portal_sessions WHERE token_hash = ?').pluck().get(v.body.token), 0);
  // código já usado não vale de novo
  assert.equal((await api('/portal/api/login/verify', { body: { audience: 'cliente', doc: CPF_M, code: lastCode() } })).status, 400);

  const me = await api('/portal/api/me', { token: v.body.token });
  assert.equal(me.status, 200);
  assert.deepEqual(me.body.requests.map((x) => x.protocol), [antiga.protocol]);
  assert.equal(me.body.prefill.name, 'Maria da Silva');
  assert.equal(me.body.prefill.phone, '65999991234');
  // acompanha e responde sem chave
  const d = await api(`/portal/api/me/requests/${antiga.protocol}`, { token: v.body.token });
  assert.equal(d.status, 200);
  assert.equal(d.body.label, 'Avaria, batida ou sinistro');
  const fd = new FormData();
  fd.append('text', 'Segue a foto');
  fd.append('files', new Blob([JPG], { type: 'image/jpeg' }), 'foto.jpg');
  const rep = await api(`/portal/api/me/requests/${antiga.protocol}/reply`, { token: v.body.token, form: fd });
  assert.equal(rep.status, 200);
  const att = rep.body.events.at(-1).attachments[0];
  const f = await fetch(`${base}/portal/api/me/file/${att.id}?p=${antiga.protocol}`, { headers: { Authorization: `Bearer ${v.body.token}` } });
  assert.equal(f.status, 200);
  assert.deepEqual(Buffer.from(await f.arrayBuffer()), JPG);
  // a solicitação de outra pessoa não aparece nem abre
  assert.equal((await api(`/portal/api/me/requests/${outra.protocol}`, { token: v.body.token })).status, 404);
  // sem token ou token inventado: 401
  assert.equal((await api('/portal/api/me')).status, 401);
  assert.equal((await api('/portal/api/me', { token: 'x'.repeat(43) })).status, 401);
});

test('logado, a nova solicitação fica na conta; sair encerra a sessão', async () => {
  routes._resetLimits();
  const token = await loginByCode('cliente', CPF_M);
  const fd = new FormData();
  for (const [k, v] of Object.entries(avaria({ phone: '(65) 96666-5555', name: 'Maria S.' }))) fd.append(k, v);
  const r = await api('/portal/api/requests', { token, form: fd });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const me = await api('/portal/api/me', { token });
  assert.ok(me.body.requests.some((x) => x.protocol === r.body.protocol), 'pedido feito logado com outro telefone aparece');
  assert.equal((await api('/portal/api/logout', { token, body: {} })).status, 200);
  assert.equal((await api('/portal/api/me', { token })).status, 401);
});

test('código: 5 erros invalidam; código vence em 10 minutos; WhatsApp fora do ar avisa', async () => {
  routes._resetLimits();
  await api('/portal/api/login/code', { body: { audience: 'cliente', doc: CPF_M } });
  const certo = lastCode();
  const errado = certo === '123456' ? '654321' : '123456';
  for (let i = 0; i < 4; i++) assert.equal((await api('/portal/api/login/verify', { body: { audience: 'cliente', doc: CPF_M, code: errado } })).body.code, 'CODIGO_ERRADO');
  assert.equal((await api('/portal/api/login/verify', { body: { audience: 'cliente', doc: CPF_M, code: errado } })).body.code, 'CODIGO_BLOQUEADO');
  assert.equal((await api('/portal/api/login/verify', { body: { audience: 'cliente', doc: CPF_M, code: certo } })).body.code, 'CODIGO_EXPIRADO');

  routes._resetLimits();
  await api('/portal/api/login/code', { body: { audience: 'cliente', doc: CPF_M } });
  db.prepare('UPDATE portal_login_codes SET expires_at = 1 WHERE used_at IS NULL').run();
  assert.equal((await api('/portal/api/login/verify', { body: { audience: 'cliente', doc: CPF_M, code: lastCode() } })).body.code, 'CODIGO_EXPIRADO');

  routes._resetLimits();
  store.setNotifier({ whatsapp: async () => { throw new Error('desconectado'); } });
  const r = await api('/portal/api/login/code', { body: { audience: 'cliente', doc: CPF_M } });
  assert.equal(r.status, 502);
  assert.equal(r.body.code, 'WHATSAPP_FALHOU');
  store.setNotifier({ whatsapp: async (phone, text) => { sent.push({ phone, text }); } });
});

test('limite: no máximo 3 códigos por CPF/CNPJ a cada 15 minutos', async () => {
  routes._resetLimits();
  for (let i = 0; i < 3; i++) assert.equal((await api('/portal/api/login/code', { body: { audience: 'cliente', doc: CPF_M } })).status, 200);
  assert.equal((await api('/portal/api/login/code', { body: { audience: 'cliente', doc: CPF_M } })).status, 429);
});

test('senha opcional: criar (forte), entrar com senha, trocar exige a atual, remover', async () => {
  routes._resetLimits();
  const token = await loginByCode('cliente', CPF_M);
  assert.equal((await api('/portal/api/login/password', { body: { audience: 'cliente', doc: CPF_M, password: 'qualquer1' } })).body.code, 'SEM_SENHA');
  assert.equal((await api('/portal/api/me/password', { token, body: { password: 'curta1' } })).body.code, 'SENHA_FRACA');
  assert.equal((await api('/portal/api/me/password', { token, body: { password: 'somenteletras' } })).body.code, 'SENHA_FRACA');
  const ok = await api('/portal/api/me/password', { token, body: { password: 'Sal2026segura' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.has_password, true);
  assert.match(db.prepare("SELECT password_hash FROM portal_accounts WHERE doc = '52998224725'").pluck().get(), /^scrypt\$/);
  assert.equal((await api('/portal/api/login/password', { body: { audience: 'cliente', doc: CPF_M, password: 'errada123' } })).status, 401);
  const li = await api('/portal/api/login/password', { body: { audience: 'cliente', doc: '529.982.247-25', password: 'Sal2026segura' } });
  assert.equal(li.status, 200);
  assert.equal((await api('/portal/api/me/password', { token, body: { password: 'Nova2026senha', current: 'errada' } })).body.code, 'SENHA_ATUAL');
  assert.equal((await api('/portal/api/me/password', { token, body: { password: 'Nova2026senha', current: 'Sal2026segura' } })).status, 200);
  assert.equal((await api('/portal/api/me/password/remove', { token, body: { current: 'Nova2026senha' } })).body.has_password, false);
});

test('documentos do cliente: pasta própria, envio sem sobrescrever, download só da própria pasta', async () => {
  routes._resetLimits();
  const token = await loginByCode('cliente', CPF_M);
  const vazio = await api('/portal/api/me/docs', { token });
  assert.equal(vazio.status, 200, JSON.stringify(vazio.body));
  assert.deepEqual(vazio.body.files, []);
  const acc = db.prepare("SELECT * FROM portal_accounts WHERE doc = '52998224725'").get();
  assert.equal(acc.dropbox_path, `/Portal SAL/Clientes/Maria da Silva - CPF final 4725 #${acc.id}`);
  assert.ok(fake.items.has(`${acc.dropbox_path}/Enviados pelo cliente`.toLowerCase()));
  assert.ok(fake.items.has(`${acc.dropbox_path}/Documentos da SAL`.toLowerCase()));

  const envia = async (nome, buf) => {
    const fd = new FormData();
    fd.append('files', new Blob([buf]), nome);
    return api('/portal/api/me/docs', { token, form: fd });
  };
  staffEvents.length = 0;
  const r1 = await envia('CNH Maria.pdf', PDF);
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  const r2 = await envia('CNH Maria.pdf', PDF);
  assert.deepEqual(r2.body.sent, ['CNH Maria (1).pdf'], 'mesmo nome não sobrescreve');
  assert.equal(r2.body.files.length, 2);
  assert.ok(r2.body.files.every((f) => f.from === 'voce' && f.folder === 'Enviados pelo cliente'));
  assert.equal(staffEvents.at(-1).event, 'documento');
  // acento no nome do arquivo chega certo
  assert.deepEqual((await envia('Comprovante de endereço.jpg', JPG)).body.sent, ['Comprovante de endereço.jpg']);
  // tipo não aceito
  assert.equal((await envia('virus.exe', Buffer.from('MZ\x90\x00binario'))).body.code, 'ARQUIVO_INVALIDO');
  assert.equal((await envia('planilha.xlsx', Buffer.from('nao e zip'))).body.code, 'ARQUIVO_INVALIDO');
  assert.equal((await envia('planilha.xlsx', Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(50)]))).status, 200);
  assert.equal((await envia('nota.xml', Buffer.from('<?xml version="1.0"?><nfe/>'))).status, 200);

  // a equipe põe um contrato em "Documentos da SAL" direto no Dropbox
  const contrato = await fake.upload(`${acc.dropbox_path}/Documentos da SAL/Contrato 123.pdf`, PDF);
  const lista = await api('/portal/api/me/docs', { token });
  const doc = lista.body.files.find((f) => f.name === 'Contrato 123.pdf');
  assert.equal(doc.from, 'sal');
  const link = await api('/portal/api/me/docs/link', { token, body: { id: doc.id } });
  assert.equal(link.status, 200);
  assert.match(link.body.link, /^https:\/\/dl\.example\//);
  assert.equal(contrato.id, doc.id);

  // arquivo de fora da pasta (outro cliente / raiz) não abre
  const alheio = await fake.upload('/Portal SAL/Clientes/Outro - 0000 #99/Documentos da SAL/segredo.pdf', PDF);
  assert.equal((await api('/portal/api/me/docs/link', { token, body: { id: alheio.id } })).status, 404);
  assert.equal((await api('/portal/api/me/docs/link', { token, body: { id: '../../segredo' } })).status, 404);
  assert.equal((await api('/portal/api/me/docs/link', { token, body: { id: acc.dropbox_path } })).status, 404);

  // não existe rota para apagar
  for (const m of ['DELETE', 'PUT', 'PATCH']) assert.equal((await api('/portal/api/me/docs', { token, method: m })).status, 404);
  assert.equal((await api(`/portal/api/me/docs/${encodeURIComponent(doc.id)}`, { token, method: 'DELETE' })).status, 404);
  assert.ok(!Object.keys(fake).some((k) => /delete|remove|move/i.test(k)) && !Object.keys(dropbox.dbx).length, 'o módulo do Dropbox não tem função de apagar');
  // registro de envios e downloads
  assert.ok(db.prepare("SELECT COUNT(*) FROM portal_doc_log WHERE action = 'download'").pluck().get() >= 1);
});

test('fornecedor: entra pelo CNPJ (código no WhatsApp do cadastro), vê a situação e a pasta da empresa; bloqueado não entra', async () => {
  routes._resetLimits();
  const cad = await store.createRequest({
    type: 'credenciamento', name: 'Auto Peças Boa Vista LTDA', doc: CNPJ, contact_name: 'Carlos Lima', phone: '(65) 98111-2222', email: 'carlos@example.com',
    categories: ['Autopeças'], cities: 'Cuiabá', details: 'Peças em geral', consent: '1',
  });
  assert.equal((await api('/portal/api/login/code', { body: { audience: 'cliente', doc: CNPJ } })).status, 404, 'como cliente não entra');
  const token = await loginByCode('fornecedor', '11.222.333/0001-81');
  const me = await api('/portal/api/me', { token });
  assert.equal(me.body.account.supplier.status_label, 'Em análise');
  assert.equal(me.body.prefill.doc, CNPJ);
  assert.deepEqual(me.body.requests.map((x) => x.protocol), [cad.protocol]);
  const docs = await api('/portal/api/me/docs', { token });
  assert.equal(docs.status, 200);
  assert.equal(docs.body.upload_folder, 'Enviados pelo fornecedor');
  assert.equal(db.prepare('SELECT dropbox_path FROM suppliers WHERE cnpj = ?').pluck().get(CNPJ), `/Portal SAL/Fornecedores/Auto Peças Boa Vista LTDA - CNPJ ${CNPJ}`);

  db.prepare("UPDATE suppliers SET status = 'bloqueado' WHERE cnpj = ?").run(CNPJ);
  assert.equal((await api('/portal/api/me', { token })).status, 403);
  routes._resetLimits();
  assert.equal((await api('/portal/api/login/code', { body: { audience: 'fornecedor', doc: CNPJ } })).body.code, 'ACESSO_BLOQUEADO');
  db.prepare("UPDATE suppliers SET status = 'aprovado' WHERE cnpj = ?").run(CNPJ);
});

test('equipe: info no detalhe, criar pasta antes do cliente entrar, bloquear acesso', async () => {
  routes._resetLimits();
  const req = await store.createRequest(avaria({ name: 'Pedro Alves', phone: '(65) 95555-4444', doc: '98765432100' }));
  const row = db.prepare('SELECT * FROM portal_requests WHERE protocol = ?').get(req.protocol);
  assert.equal(accounts.staffRequestInfo(row).account, null);
  const f = await accounts.staffEnsureFolder(1, ADMIN, { requestId: row.id });
  assert.match(f.folder, /^\/Portal SAL\/Clientes\/Pedro Alves - CPF final 2100 #\d+$/);
  const info = accounts.staffRequestInfo(db.prepare('SELECT * FROM portal_requests WHERE id = ?').get(row.id));
  assert.equal(info.folder, f.folder);
  assert.equal(info.account.active, true);
  // o cliente entra depois e encontra a mesma pasta
  const token = await loginByCode('cliente', '98765432100');
  await api('/portal/api/me/docs', { token });
  assert.equal(db.prepare('SELECT dropbox_path FROM portal_accounts WHERE id = ?').pluck().get(info.account.id), f.folder);
  // bloquear derruba a sessão
  accounts.staffSetAccountActive(1, ADMIN, info.account.id, false);
  assert.equal((await api('/portal/api/me', { token })).status, 401);
  routes._resetLimits();
  assert.equal((await api('/portal/api/login/code', { body: { audience: 'cliente', doc: '98765432100' } })).body.code, 'ACESSO_BLOQUEADO');
  accounts.staffSetAccountActive(1, ADMIN, info.account.id, true);
  // fornecedor: pasta pela empresa
  const sup = db.prepare('SELECT * FROM suppliers WHERE cnpj = ?').get(CNPJ);
  assert.equal(accounts.staffSupplierInfo(sup).accounts.length, 1);
  // botão "Testar" de Ajustes
  const t = await accounts.testDocs();
  assert.equal(t.ok, true, t.error);
  assert.ok(fake.items.has('/portal sal/leia-me.txt'));
});

test('desligar o login ou a pasta pelo Ajustes', async () => {
  routes._resetLimits();
  const token = await loginByCode('cliente', CPF_M);
  store.saveSettings({ docs_enabled: false });
  assert.equal((await api('/portal/api/me/docs', { token })).body.code, 'DOCS_DESLIGADO');
  assert.equal((await api('/portal/api/me', { token })).body.account.docs_enabled, false);
  store.saveSettings({ docs_enabled: true, login_enabled: false });
  assert.equal((await api('/portal/api/me', { token })).status, 503);
  assert.equal((await api('/portal/api/login/code', { body: { audience: 'cliente', doc: CPF_M } })).body.code, 'LOGIN_DESLIGADO');
  store.saveSettings({ login_enabled: true });
  assert.throws(() => store.saveSettings({ docs_root: '../..' }), /Pasta do Dropbox inválida/);
  assert.equal(store.saveSettings({ docs_root: ' Portal SAL / Clientes do site ' }).docs_root, '/Portal SAL/Clientes do site');
  store.saveSettings({ docs_root: '/Portal SAL' });
});

test('LGPD: anonimizar o cliente desliga o acesso e apaga os dados da conta', async () => {
  routes._resetLimits();
  const c = crm.createCustomer(1, ADMIN, { name: 'Lia Rocha', phone: '65944443333', type: 'pf', doc: '11144477735' });
  await store.createRequest(avaria({ name: 'Lia Rocha', phone: '(65) 94444-3333', doc: '11144477735' }));
  const token = await loginByCode('cliente', '11144477735');
  const acc = db.prepare("SELECT * FROM portal_accounts WHERE doc = '11144477735'").get();
  assert.equal(acc.customer_id, c.id);
  crm.anonymizeCustomer(1, ADMIN, c.id, 'Pedido do titular');
  const after = db.prepare('SELECT * FROM portal_accounts WHERE id = ?').get(acc.id);
  assert.equal(after.phone, null);
  assert.equal(after.doc, null);
  assert.equal(after.name, null);
  assert.equal(after.active, 0);
  assert.equal((await api('/portal/api/me', { token })).status, 401);
});

test('Dropbox de verdade: erro de permissão do app vira instrução clara', async () => {
  dropbox._setDropbox(null);
  const original = globalThis.fetch;
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('dropbox_refresh_token', 'rt'), ('dropbox_app_key', 'abcdefgh12')").run();
  globalThis.fetch = async (url) => {
    if (String(url).includes('oauth2/token')) return new Response(JSON.stringify({ access_token: 'at', expires_in: 14400 }), { status: 200 });
    return new Response('{"error_summary": "missing_scope/..", "error": {".tag": "missing_scope", "required_scope": "files.content.write"}}', { status: 401 });
  };
  try {
    const r = await accounts.testDocs();
    assert.equal(r.ok, false);
    assert.match(r.error, /files\.content\.write/);
    assert.match(r.error, /reconecte o Dropbox/);
  } finally {
    globalThis.fetch = original;
    backupMod.dropboxDisconnect();
    dropbox._setDropbox(fake);
  }
});

test('celular com ou sem o 9 da frente: a conta antiga (só WhatsApp) é adotada ao entrar com o CPF', async () => {
  const { phoneVariants } = await import('../src/core/validate.js');
  assert.deepEqual(phoneVariants('5565981373244'), ['5565981373244', '556581373244']);
  assert.deepEqual(phoneVariants('556581373244'), ['556581373244', '5565981373244']);
  assert.deepEqual(phoneVariants('556536261030'), ['556536261030', '556536261030']); // fixo: não mexe
  routes._resetLimits();
  // a equipe criou a pasta antes (pedido sem CPF, WhatsApp guardado sem o 9)
  db.prepare("INSERT INTO portal_accounts (company_id, audience, name, phone, active, created_at) VALUES (1, 'cliente', 'Nove Teste', '556581373244', 1, 1)").run();
  const old = db.prepare("SELECT id FROM portal_accounts WHERE phone = '556581373244'").pluck().get();
  const r = await store.createRequest(avaria({ name: 'Nove Teste', phone: '(65) 98137-3244', doc: '22233344405' }));
  const token = await loginByCode('cliente', '22233344405');
  const me = await api('/portal/api/me', { token });
  assert.equal(me.body.account.first_name, 'Nove');
  assert.ok(me.body.requests.some((x) => x.protocol === r.protocol));
  assert.equal(db.prepare("SELECT id FROM portal_accounts WHERE doc = '22233344405'").pluck().get(), old, 'mesma conta, sem duplicar');
});

test('código por e-mail: aparece quando o e-mail está configurado; duas pessoas podem ter o mesmo WhatsApp', async () => {
  const mailer = await import('../src/core/mailer.js');
  mailer._setMailer(async (m) => { mails.push(m); });
  try {
    routes._resetLimits();
    const st = await api('/portal/api/login/start', { body: { audience: 'cliente', doc: CPF_M } });
    assert.deepEqual(st.body.options.map((o) => o.channel), ['whatsapp', 'email']);
    assert.equal(st.body.options[1].hint, 'm•••a@example.com');
    sent.length = 0;
    const token = await loginByCode('cliente', CPF_M, 'email');
    assert.equal(mails.at(-1).to, 'maria@example.com');
    assert.match(mails.at(-1).text, /código de acesso à Área do cliente/);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(sent.length, 1, 'código só pelo e-mail; no WhatsApp vai só o aviso de entrada');
    assert.match(sent[0].text, /foi acessada agora/);
    assert.doesNotMatch(sent[0].text, /\*\d{6}\*/);
    assert.equal((await api('/portal/api/me', { token })).status, 200);
    // e-mail fora do ar: avisa e sugere o WhatsApp
    routes._resetLimits();
    mailer._setMailer(async () => { throw new Error('smtp caiu'); });
    const f = await api('/portal/api/login/code', { body: { audience: 'cliente', doc: CPF_M, channel: 'email' } });
    assert.equal(f.status, 502);
    assert.equal(f.body.code, 'EMAIL_FALHOU');
    assert.match(f.body.error, /pelo WhatsApp/);
  } finally { mailer._setMailer(null); }
  // mesma pessoa cuida de duas locações (CPFs diferentes, mesmo WhatsApp)
  routes._resetLimits();
  await store.createRequest(avaria({ name: 'Filho da Maria', doc: '55566677720' }));
  const t2 = await loginByCode('cliente', '55566677720');
  const me2 = await api('/portal/api/me', { token: t2 });
  assert.equal(me2.body.account.first_name, 'Filho');
  assert.equal(me2.body.requests.filter((x) => x.label).length >= 1, true);
  // cadastro sem WhatsApp nem e-mail não tem para onde mandar
  crm.createCustomer(1, ADMIN, { name: 'Sem Contato', type: 'pf', doc: '31415926590' });
  assert.equal((await api('/portal/api/login/start', { body: { audience: 'cliente', doc: '31415926590' } })).body.code, 'SEM_CONTATO');
  // ajustes do e-mail: senha cifrada, nunca devolvida
  const ms = mailer.saveMailSettings({ host: 'email-ssl.com.br', port: 465, user: 'site@aluguenasal.com.br', password: 'segredo123', from: 'site@aluguenasal.com.br' });
  assert.equal(ms.has_password, true);
  assert.ok(!JSON.stringify(ms).includes('segredo123'));
  assert.ok(!db.prepare("SELECT value FROM settings WHERE key = 'smtp_pass'").pluck().get().includes('segredo123'));
  assert.equal(mailer.mailConfigured(), true);
  assert.throws(() => mailer.saveMailSettings({ from: 'nao-e-email' }), /remetente/);
  mailer.saveMailSettings({ host: '' });
});
