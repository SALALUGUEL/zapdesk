// Portal — pastas da empresa no Dropbox e importação dos cadastros do sistema de locação.
// 1) Leitor de .xlsx sem dependências (planilha montada aqui mesmo).
// 2) Importar clientes/fornecedores: documento válido, telefones/e-mails genéricos ignorados, completa sem apagar.
// 3) Modo "empresa": acha a pasta pelo CPF/CNPJ no começo do nome, cria se não houver, não sai das duas pastas
//    e, com a opção "portal", o cliente só vê as duas subpastas do portal.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-portal-empresa-'));

let db, store, accounts, dropbox, importar, xlsx;
const ACTOR = { type: 'user', id: 1, user: { id: 1, name: 'Admin', role: 'admin' } }; // 230 (P-229a): a importação confere "administrador" por dentro (a rota entrega a ficha)
const CLI_ROOT = '/3-DEPARTAMENTOS/3-COMERCIAL/7-CLIENTES';
const FOR_ROOT = '/3-departamentos/2-frota/1-COMPRAS/5-FORNECEDORES';

// ---------------------------------------------------------------- .xlsx mínimo (zip "deflate")
function crc32(buf) {
  let c = ~0;
  for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return ~c >>> 0;
}
function zip(files) {
  const parts = []; const central = []; let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text, 'utf8'); const data = zlib.deflateRawSync(raw); const nm = Buffer.from(name);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8);
    h.writeUInt32LE(crc32(raw), 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nm.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10);
    c.writeUInt32LE(crc32(raw), 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(off, 42);
    parts.push(h, nm, data); central.push(c, nm); off += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}
const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const col = (i) => String.fromCharCode(65 + i);
function makeXlsx(rows) {
  const shared = []; const idx = new Map();
  const si = (v) => { if (!idx.has(v)) { idx.set(v, shared.length); shared.push(v); } return idx.get(v); };
  const body = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
    if (v === null || v === '') return '';
    const ref = `${col(ci)}${ri + 1}`;
    return typeof v === 'number' ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="s"><v>${si(v)}</v></c>`;
  }).join('')}</row>`).join('');
  return zip({
    '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    'xl/workbook.xml': '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Planilha" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${shared.map((s) => `<si><t>${xmlEsc(s)}</t></si>`).join('')}</sst>`,
    'xl/worksheets/sheet1.xml': `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`,
  });
}

// ---------------------------------------------------------------- Dropbox da empresa simulado
const fake = {
  items: new Map(), seq: 0, calls: [],
  connected: () => true,
  mode: () => 'empresa',
  _put(p, tag, extra = {}) {
    const key = p.toLowerCase();
    if (!this.items.has(key)) this.items.set(key, { '.tag': tag, id: `id:EMP${++this.seq}abc`, name: p.split('/').pop(), path_display: p, path_lower: key, ...extra });
    return this.items.get(key);
  },
  async createFolder(p) {
    this.calls.push(['createFolder', p]);
    if (!dropbox.allowedPath(p)) throw Object.assign(new Error('fora'), { code: 'DROPBOX_FORA_DA_PASTA', status: 403 });
    if (this.items.has(p.toLowerCase())) return null;
    return this._put(p, 'folder');
  },
  async listFolders(p) {
    this.calls.push(['listFolders', p]);
    const k = p.toLowerCase();
    return [...this.items.values()].filter((e) => e['.tag'] === 'folder' && e.path_lower.startsWith(`${k}/`) && !e.path_lower.slice(k.length + 1).includes('/'));
  },
  async list(p) {
    this.calls.push(['list', p]);
    const k = p.toLowerCase();
    if (!this.items.has(k)) throw Object.assign(new Error('not found'), { code: 'DROPBOX_NAO_ENCONTRADO' });
    return [...this.items.values()].filter((e) => e.path_lower.startsWith(`${k}/`));
  },
  async upload(p, buf) {
    this.calls.push(['upload', p]);
    return this._put(p, 'file', { size: buf.length, server_modified: new Date(Date.now() + this.seq * 1000).toISOString() });
  },
  async metadata(id) {
    const e = [...this.items.values()].find((x) => x.id === id || x.path_lower === String(id).toLowerCase());
    if (!e) throw Object.assign(new Error('not found'), { code: 'DROPBOX_NAO_ENCONTRADO' });
    return e;
  },
  async tempLink(id) { return `https://dl.example/${encodeURIComponent(id)}`; },
};

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  await import('../src/crm/customers.js');
  store = await import('../src/portal/store.js');
  accounts = await import('../src/portal/accounts.js');
  dropbox = await import('../src/portal/dropbox.js');
  importar = await import('../src/portal/importar.js');
  xlsx = await import('../src/core/xlsx.js');
  dropbox._setDropbox(fake);
});
after(() => { dropbox?._setDropbox(null); });

const HEAD_CLI = ['Cliente', 'CPF/CNPJ', 'Insc. Estadual/RG', 'Logradouro', 'Cep', 'Número', 'Bairro', 'Município', 'Estado', 'Telefone', 'E-mail'];
const HEAD_FOR = ['Fornecedor', 'CNPJ/CPF', 'Insc. Estadual/RG', 'Logradouro', 'Cep', 'Número', 'Bairro', 'Município', 'Estado', 'Telefone', 'E-mail', 'Região', 'Categorias'];

test('leitor de .xlsx: textos, números e células vazias no lugar certo', () => {
  const buf = makeXlsx([['Nome', 'Doc', 'Fone'], ['Ana & Cia', '07.848.394/0001-81', 65999990000], ['Só nome', '', 'x']]);
  const rows = xlsx.readXlsx(buf);
  assert.deepEqual(rows[0], ['Nome', 'Doc', 'Fone']);
  assert.deepEqual(rows[1], ['Ana & Cia', '07.848.394/0001-81', '65999990000']);
  assert.deepEqual(rows[2], ['Só nome', '', 'x']);
  assert.throws(() => xlsx.readXlsx(Buffer.from('não é planilha')), { code: 'PLANILHA_INVALIDA' });
});

test('documento: CPF/CNPJ válido, zero da frente perdido pela planilha volta', () => {
  assert.equal(importar.docOf('529.982.247-25'), '52998224725');
  assert.equal(importar.docOf('7848394000181'), '07848394000181'); // 13 dígitos: o Excel comeu o zero
  assert.equal(importar.docOf('111.111.111-11'), null);
  assert.equal(importar.docOf(''), null);
});

test('importar clientes: novos, completa os existentes, ignora contatos genéricos e é idempotente', () => {
  const rows = [HEAD_CLI,
    ['Maria Silva', '529.982.247-25', '', 'Rua A', '78000-000', '10', 'Centro', 'Cuiabá', 'MT', '(65) 99988-7766', 'maria@exemplo.com'],
    ['Empresa X Ltda', '07.848.394/0001-81', '', '', '', '', '', 'Várzea Grande', 'MT', '(65) 3626-1030', 'atualizaremail@atualizar.com'],
    ['Sem documento', '', '', '', '', '', '', '', '', '65999990000', ''],
    ['Pedro Antigo', '935.411.347-80', '', '', '', '', '', '', '', '(65) 9988-7700', ''],
    ['Maria Silva (repetida)', '52998224725', '', '', '', '', '', '', '', '', ''],
  ];
  for (let i = 0; i < 6; i++) rows.push([`Placeholder ${i}`, ['11144477735', '12345678909', '98765432100', '39053344705', '15350946056', '45317828791'][i], '', '', '', '', '', '', '', '(65) 3626-1031', '']);
  const r = importar.importXlsx(1, ACTOR, 'clientes', makeXlsx(rows));
  assert.equal(r.linhas_validas, 9);
  assert.equal(r.sem_documento_valido, 1);
  assert.equal(r.repetidos_na_planilha, 1);
  assert.equal(r.novos, 9);
  assert.equal(db.prepare("SELECT phone FROM customers WHERE doc = '93541134780'").pluck().get(), '5565999887700', 'celular antigo (sem o 9) volta com o 9');
  const maria = db.prepare("SELECT * FROM customers WHERE doc = '52998224725'").get();
  assert.equal(maria.phone, '5565999887766');
  assert.equal(maria.email, 'maria@exemplo.com');
  assert.equal(maria.stage, 'cliente');
  const x = db.prepare("SELECT * FROM customers WHERE doc = '07848394000181'").get();
  assert.equal(x.type, 'pj');
  assert.equal(x.email, null, 'e-mail "atualizar" é ignorado');
  assert.equal(x.phone, null, 'fixo não vira WhatsApp');
  assert.match(x.notes, /Telefone fixo/);
  const ph = db.prepare("SELECT phone FROM customers WHERE name LIKE 'Placeholder%'").pluck().all();
  assert.ok(ph.every((p) => p === null), 'telefone repetido em muitas linhas é ignorado');
  assert.equal(db.prepare("SELECT customer_id FROM customer_identities WHERE channel = 'whatsapp' AND value = '5565999887766'").pluck().get(), maria.id);

  // de novo: nada muda; com e-mail novo para a empresa, só completa
  assert.equal(importar.importXlsx(1, ACTOR, 'clientes', makeXlsx(rows)).novos, 0);
  const again = importar.importRows(1, ACTOR, 'clientes', [HEAD_CLI, ['Empresa X Ltda', '07848394000181', '', '', '', '', '', '', '', '', 'contato@empresax.com.br']]);
  assert.equal(again.atualizados, 1);
  assert.equal(db.prepare("SELECT email FROM customers WHERE doc = '07848394000181'").pluck().get(), 'contato@empresax.com.br');
  assert.throws(() => importar.importRows(1, ACTOR, 'outros', rows), { code: 'TIPO_INVALIDO' });
  assert.throws(() => importar.importRows(1, ACTOR, 'clientes', [HEAD_CLI, ['Sem doc', '', '', '', '', '', '', '', '', '', '']]), { code: 'PLANILHA_VAZIA' });
});

test('importar fornecedores: aprovados, com área e cidade; CPF também vale', () => {
  const r = importar.importRows(1, ACTOR, 'fornecedores', [HEAD_FOR,
    ['Auto Peças Boa', '11.222.333/0001-81', '', 'Av. B', '78000-000', '200', 'Centro', 'Cuiabá', 'MT', '(65) 98877-6655', 'pecas@boa.com.br', 'Centro-Oeste', 'Peças, Pneus'],
    ['João Mecânico', '390.533.447-05', '', '', '', '', '', 'Sinop', 'MT', '', '', '', 'Oficina'],
  ]);
  assert.equal(r.novos, 2);
  const s = db.prepare("SELECT * FROM suppliers WHERE cnpj = '11222333000181'").get();
  assert.equal(s.status, 'aprovado');
  assert.equal(s.phone, '5565988776655');
  assert.deepEqual(JSON.parse(s.categories), ['Peças', 'Pneus']);
  assert.equal(s.cities, 'Cuiabá/MT');
  assert.equal(s.reviewed_by, 1);
  assert.ok(db.prepare("SELECT 1 FROM suppliers WHERE cnpj = '39053344705'").get(), 'fornecedor pessoa física (CPF)');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'portal.importacao_fornecedores'").get());
});

test('modo empresa: acha a pasta pelo CPF/CNPJ, cria as subpastas e mostra só as do portal', async () => {
  store.saveSettings({ docs_enabled: true });
  // pasta que a equipe já usa, com arquivo interno
  fake._put(CLI_ROOT, 'folder');
  fake._put(FOR_ROOT, 'folder');
  fake._put(`${CLI_ROOT}/52998224725 - MARIA SILVA`, 'folder');
  fake._put(`${CLI_ROOT}/529982247250 - OUTRO`, 'folder'); // começa com o CPF mas é outro número
  fake._put(`${CLI_ROOT}/52998224725 - MARIA SILVA/Contrato interno.pdf`, 'file', { size: 10, server_modified: '2026-01-01T00:00:00Z' });
  const acc = accounts.findOrCreateAccount('cliente', '52998224725');
  const a = db.prepare('SELECT * FROM portal_accounts WHERE id = ?').get(acc.id);
  const docs = await accounts.listDocs(a);
  const saved = db.prepare('SELECT dropbox_path, dropbox_folder_id FROM portal_accounts WHERE id = ?').get(a.id);
  assert.equal(saved.dropbox_path, `${CLI_ROOT}/52998224725 - MARIA SILVA`);
  assert.ok(saved.dropbox_folder_id);
  assert.ok(fake.items.has(`${CLI_ROOT}/52998224725 - MARIA SILVA/enviados pelo cliente`.toLowerCase()));
  assert.ok(fake.items.has(`${CLI_ROOT}/52998224725 - MARIA SILVA/documentos da sal`.toLowerCase()));
  assert.equal(docs.files.length, 0, 'arquivo interno da equipe não aparece');
  const interno = fake.items.get(`${CLI_ROOT}/52998224725 - MARIA SILVA/contrato interno.pdf`.toLowerCase());
  await assert.rejects(accounts.docLink({ ...a, ...saved }, interno.id), { code: 'NAO_ENCONTRADO' });

  // envio vai para "Enviados pelo cliente" e aparece
  const PDF = Buffer.from('%PDF-1.4\n' + 'x'.repeat(100));
  const up = await accounts.uploadDocs({ ...a, ...saved }, [{ originalname: 'rg.pdf', buffer: PDF }]);
  assert.deepEqual(up.files.map((f) => f.name), ['rg.pdf']);
  assert.equal(fake.calls.filter((c) => c[0] === 'upload').pop()[1], `${CLI_ROOT}/52998224725 - MARIA SILVA/Enviados pelo cliente/rg.pdf`);

  // "tudo": a pasta inteira aparece
  store.saveSettings({ docs_show: 'tudo' });
  assert.equal((await accounts.listDocs({ ...a, ...saved })).files.length, 2);
  store.saveSettings({ docs_show: 'portal' });
});

test('modo empresa: sem pasta, cria "CPF/CNPJ - NOME" dentro da raiz; equipe renomeia e o portal reacha pelo código', async () => {
  const s = db.prepare("SELECT * FROM suppliers WHERE cnpj = '11222333000181'").get();
  const f = await accounts.staffEnsureFolder(1, { type: 'user', user: { id: 1 } }, { supplierId: s.id });
  assert.equal(f.folder, `${FOR_ROOT}/11222333000181 - AUTO PEÇAS BOA`);
  // a equipe renomeia a pasta: o caminho guardado deixa de existir, mas o código (id) continua
  const old = fake.items.get(f.folder.toLowerCase());
  const renamed = `${FOR_ROOT}/11222333000181 - AUTO PECAS BOA LTDA`;
  for (const [k, v] of [...fake.items]) {
    if (k === old.path_lower || k.startsWith(`${old.path_lower}/`)) {
      fake.items.delete(k);
      const np = renamed + v.path_display.slice(f.folder.length);
      fake.items.set(np.toLowerCase(), { ...v, path_display: np, path_lower: np.toLowerCase(), name: np.split('/').pop() });
    }
  }
  accounts._clearRootCache();
  const acc = accounts.findOrCreateAccount('fornecedor', '11222333000181');
  const a = db.prepare('SELECT * FROM portal_accounts WHERE id = ?').get(acc.id);
  await accounts.listDocs(a);
  assert.equal(db.prepare('SELECT dropbox_path FROM suppliers WHERE id = ?').pluck().get(s.id), renamed);
});

test('modo empresa: caminho fora das duas pastas é recusado; teste só conta as pastas', async () => {
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('portal_dbx_refresh_token', 'rt')").run();
  assert.equal(dropbox.allowedPath(`${CLI_ROOT}/x`), true);
  assert.equal(dropbox.allowedPath('/3-DEPARTAMENTOS/1-FINANCEIRO/x'), false);
  assert.equal(dropbox.allowedPath(`${CLI_ROOT}-falso/x`), false);
  assert.equal(dropbox.companyStatus().connected, true);
  dropbox.companyDisconnect();
  assert.equal(dropbox.companyStatus().connected, false);
  const r = await accounts.testDocs();
  assert.equal(r.ok, true);
  assert.equal(r.mode, 'empresa');
  assert.equal(r.roots[0].label, 'Clientes');
  assert.ok(r.roots[0].with_doc >= 1);
  assert.throws(() => store.saveSettings({ docs_root_clientes: '/../' }), { code: 'PASTA_INVALIDA' });
});

// ---------------------------------------------------------------- contato confirmado e pedido de acesso
const sentWa = [];
const lastCodeTo = (phone) => /\*(\d{6})\*/.exec([...sentWa].reverse().find((m) => m.phone === phone).text)[1];
const PDFDOC = Buffer.from('%PDF-1.4\n' + 'x'.repeat(100));

test('contato que veio só da planilha não recebe código até ser confirmado (conversa no WhatsApp)', async () => {
  store.setNotifier({ whatsapp: async (phone, text) => { sentWa.push({ phone, text }); }, staff: () => {} });
  store.saveSettings({ login_enabled: true });
  // Pedro (importado, celular antigo) ainda não falou com a SAL
  assert.throws(() => accounts.loginStart('cliente', '93541134780'), { code: 'SEM_CONTATO' });
  // mandou mensagem pelo WhatsApp: passa a valer
  db.prepare("INSERT INTO chats (id, phone, name, status, last_at) VALUES ('5565999887700@s.whatsapp.net', '5565999887700', 'Pedro', 'fila', 1)").run();
  db.prepare("INSERT INTO messages (id, chat_id, from_me, type, body, ts) VALUES ('m1', '5565999887700@s.whatsapp.net', 0, 'text', 'oi', 1)").run();
  assert.deepEqual(accounts.loginStart('cliente', '93541134780').options.map((o) => o.channel), ['whatsapp']);
  assert.equal(db.prepare("SELECT COUNT(*) FROM portal_untrusted_contacts WHERE value = '5565999887700'").pluck().get(), 0);
});

test('pedido de acesso: confirma o WhatsApp informado, administrador libera e o contato novo passa a valer', async () => {
  const acesso = await import('../src/portal/acesso.js');
  const NOVO = '5565988880000';
  assert.throws(() => accounts.loginStart('cliente', '52998224725'), { code: 'SEM_CONTATO' }); // Maria: celular só da planilha
  await assert.rejects(acesso.startAccess({ audience: 'cliente', doc: '52998224725', name: 'Maria Silva', phone: '(65) 3626-1000' }), { code: 'WHATSAPP_INVALIDO' });
  await assert.rejects(acesso.startAccess({ audience: 'cliente', doc: '86288366757', name: 'Ninguém', phone: '(65) 98888-0000' }), { code: 'NAO_CADASTRADO' });
  const st = await acesso.startAccess({ audience: 'cliente', doc: '529.982.247-25', name: 'Maria Silva', phone: '(65) 98888-0000', email: 'maria.nova@exemplo.com' }, { ip: '1.2.3.4' });
  assert.equal(st.channel, 'whatsapp');
  assert.equal(sentWa.at(-1).phone, NOVO);
  assert.throws(() => acesso.verifyAccess({ token: st.token, code: '000000' === lastCodeTo(NOVO) ? '111111' : '000000' }), { code: 'CODIGO_ERRADO' });
  const ok = acesso.verifyAccess({ token: st.token, code: lastCodeTo(NOVO) }, [{ originalname: 'rg.pdf', buffer: PDFDOC }]);
  assert.match(ok.message, /Recebemos seu pedido/);
  assert.throws(() => acesso.verifyAccess({ token: st.token, code: lastCodeTo(NOVO) }), { code: 'CODIGO_EXPIRADO' }); // não reaproveita
  assert.throws(() => accounts.loginStart('cliente', '52998224725'), { code: 'SEM_CONTATO' }); // ainda não liberado

  const list = acesso.listAccess(1);
  assert.equal(list.pending, 1);
  const it = list.list[0];
  assert.equal(it.record.phone, '5565999887766');
  assert.equal(it.record.phone_ok, false);
  assert.equal(it.phone, NOVO);
  assert.equal(it.files.length, 1);
  assert.equal(acesso.accessFile(1, it.id, 0).buffer.toString().slice(0, 8), '%PDF-1.4');

  const done = await acesso.approveAccess(1, { type: 'user', user: { id: 1, name: 'Admin', role: 'admin' } }, it.id);
  assert.equal(done.status, 'liberado');
  assert.equal(done.notified, true);
  assert.match(sentWa.at(-1).text, /foi liberado/);
  assert.equal(sentWa.at(-1).phone, NOVO);
  const c = db.prepare("SELECT * FROM customers WHERE doc = '52998224725'").get();
  assert.equal(c.phone, NOVO);
  assert.equal(c.email, 'maria.nova@exemplo.com');
  assert.match(c.notes, /Contato atualizado pelo pedido de acesso.*\(65\) 99988-7766 → \(65\) 98888-0000/);
  const opts = accounts.loginStart('cliente', '52998224725').options;
  assert.equal(opts[0].channel, 'whatsapp');
  assert.match(opts[0].hint, /0000$/);
  await assert.rejects(acesso.approveAccess(1, { type: 'user', user: { id: 1, role: 'admin' } }, it.id), { code: 'JA_DECIDIDO' });
  assert.equal(acesso.listAccess(1, { status: 'liberado' }).list.length, 1);
});

test('pedido de acesso recusado: a pessoa recebe o motivo; fornecedor também pode pedir', async () => {
  const acesso = await import('../src/portal/acesso.js');
  const st = await acesso.startAccess({ audience: 'fornecedor', doc: '39053344705', name: 'João Mecânico', phone: '65977776666' });
  acesso.verifyAccess({ token: st.token, code: lastCodeTo('5565977776666') });
  const id = acesso.listAccess(1).list[0].id;
  const r = await acesso.rejectAccess(1, { type: 'user', user: { id: 1, role: 'admin' } }, id, 'Não conseguimos confirmar os dados');
  assert.equal(r.status, 'recusado');
  assert.match(sentWa.at(-1).text, /Motivo: Não conseguimos confirmar os dados/);
  assert.equal(db.prepare("SELECT phone FROM suppliers WHERE cnpj = '39053344705'").pluck().get(), null, 'recusado não muda o cadastro');
});

test('pré-cadastro na tela de entrar: confirma o WhatsApp, cria o cadastro e já entra', async () => {
  const acesso = await import('../src/portal/acesso.js');
  const staff = [];
  store.setNotifier({ whatsapp: async (phone, text) => { sentWa.push({ phone, text }); }, staff: (e) => staff.push(e) });
  // quem já tem cadastro é mandado entrar
  await assert.rejects(acesso.startSignup({ audience: 'cliente', doc: '52998224725', name: 'Maria Silva', phone: '65988880000', consent: true }), { code: 'JA_CADASTRADO' });
  await assert.rejects(acesso.startSignup({ audience: 'cliente', doc: '86288366757', name: 'Ana Nova', phone: '65977770001' }), { code: 'CONSENTIMENTO' });
  await assert.rejects(acesso.startSignup({ audience: 'cliente', doc: '86288366757', name: 'Ana Nova', phone: '(65) 3626-0000', consent: true }), { code: 'WHATSAPP_INVALIDO' });
  assert.throws(() => accounts.loginStart('cliente', '86288366757'), { code: 'NAO_CADASTRADO' });

  const st = await acesso.startSignup({ audience: 'cliente', doc: '862.883.667-57', name: 'Ana Nova', phone: '(65) 97777-0001', email: 'ana@exemplo.com', consent: true });
  assert.match(sentWa.at(-1).text, /pré-cadastro/);
  assert.throws(() => acesso.verifyAccess({ token: st.token, code: lastCodeTo('5565977770001') }), { code: 'CODIGO_EXPIRADO' }, 'token de pré-cadastro não serve para pedido de acesso');
  const s = acesso.verifySignup({ token: st.token, code: lastCodeTo('5565977770001') });
  assert.ok(s.token);
  assert.equal(accounts.sessionAccount(s.token).doc, '86288366757');
  const c = db.prepare("SELECT * FROM customers WHERE doc = '86288366757'").get();
  assert.equal(c.stage, 'lead');
  assert.equal(c.source, 'portal');
  assert.equal(c.phone, '5565977770001');
  assert.match(c.notes, /Pré-cadastro feito pelo site/);
  assert.equal(staff.at(-1).event, 'precadastro');
  // depois disso entra normalmente pelo código
  assert.equal(accounts.loginStart('cliente', '86288366757').options[0].channel, 'whatsapp');
  assert.throws(() => acesso.verifySignup({ token: st.token, code: lastCodeTo('5565977770001') }), { code: 'CODIGO_EXPIRADO' });
  assert.equal(acesso.pendingCount(1), 0, 'pré-cadastro não entra na fila de liberação');

  // fornecedor: fica "em análise" para Compras aprovar
  await assert.rejects(acesso.startSignup({ audience: 'fornecedor', doc: '11444777000161', name: 'Pneus Bons Ltda', phone: '65966660002', consent: true }), { code: 'O_QUE_FORNECE' });
  const sf = await acesso.startSignup({ audience: 'fornecedor', doc: '11.444.777/0001-61', name: 'Pneus Bons Ltda', phone: '65966660002', note: 'Pneus e alinhamento', consent: true });
  const fs2 = acesso.verifySignup({ token: sf.token, code: lastCodeTo('5565966660002') });
  assert.equal(accounts.sessionAccount(fs2.token).audience, 'fornecedor');
  const sup = db.prepare("SELECT * FROM suppliers WHERE cnpj = '11444777000161'").get();
  assert.equal(sup.status, 'em_analise');
  assert.equal(sup.description, 'Pneus e alinhamento');
});
