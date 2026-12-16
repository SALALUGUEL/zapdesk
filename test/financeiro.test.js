// Financeiro: lançamentos por CPF/CNPJ, baixa, arquivo, importação de planilha, visão da Minha conta
// (só o que é do dono, sem observações internas), multas a cobrar e permissões.
// Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-financeiro-'));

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

let s, perms, db;
const ACTOR = { type: 'user', user: { id: 1, role: 'admin' } };
const CPF = '52998224725';
const CPF2 = '11144477735';
const CNPJ = '11222333000181';
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const day = (n) => new Date(Date.parse(`${today()}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const pdf = { originalname: 'boleto.pdf', buffer: Buffer.from('%PDF-1.4\n% boleto de teste\n%%EOF') };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  s = await import('../src/financeiro.js');
  perms = await import('../src/core/permissions.js');
  const t = Math.floor(Date.now() / 1000);
  db.prepare('INSERT INTO customers (company_id, name, phone, doc, created_at, updated_at) VALUES (1, ?, ?, ?, ?, ?)').run('Maria Souza', '5565999990000', CPF, t, t);
});

test('permissões: só pessoas com acesso (ou administrador); o Lion nunca', () => {
  assert.equal(perms.can({ type: 'user', user: { role: 'agent', permissions: '[]' } }, 'financeiro.ver'), false);
  assert.equal(perms.can({ type: 'user', user: { role: 'agent', permissions: '["financeiro.ver"]' } }, 'financeiro.ver'), true);
  assert.equal(perms.can(ACTOR, 'financeiro.editar'), true);
  assert.equal(perms.can({ type: 'lion' }, 'financeiro.ver'), false);
});

test('lançamento: valida, acha o nome pelo CPF, marca vencido, dá baixa e guarda o boleto', () => {
  assert.throws(() => s.createEntry(1, ACTOR, { doc: '123', description: 'X', amount: '10' }), /CPF ou CNPJ/);
  assert.throws(() => s.createEntry(1, ACTOR, { doc: CPF, amount: '10' }), /Descreva/);
  assert.throws(() => s.createEntry(1, ACTOR, { doc: CPF, description: 'X', amount: '0' }), /valor/);
  assert.throws(() => s.createEntry(1, ACTOR, { doc: CPF, description: 'X', amount: '10', pay_link: 'javascript:alert(1)' }), /https/);
  const e = s.createEntry(1, ACTOR, { doc: '529.982.247-25', description: 'Locação de março', ref: 'FAT-12', amount: '1.250,50', due_date: day(-3),
    method: 'boleto', pix_code: '000201PIXTESTE', notes: 'cliente pediu para parcelar' }, pdf);
  assert.equal(e.name, 'Maria Souza');
  assert.equal(e.amount_cents, 125050);
  assert.equal(e.alert.level, 'vencido');
  assert.equal(e.has_file, true);
  assert.equal(e.file, undefined);
  assert.equal(s.entryFile(1, e.id).buffer.toString().startsWith('%PDF'), true);
  assert.equal(s.listEntries(1, { status: 'vencido' }).length, 1);
  assert.equal(s.listEntries(1, { q: 'março' }).length, 1);
  assert.equal(s.listEntries(1, { q: '52998' }).length, 1);
  const sum = s.summary(1);
  assert.equal(sum.receber_vencido_cents, 125050);
  const p = s.updateEntry(1, ACTOR, e.id, { status: 'pago' });
  assert.equal(p.paid_at, today());
  assert.equal(p.paid_cents, 125050);
  assert.equal(p.alert, null);
  assert.equal(s.summary(1).recebido_mes_cents, 125050);
  const o = s.updateEntry(1, ACTOR, e.id, { status: 'aberto' });
  assert.equal(o.paid_at, null);
});

test('Minha conta: vê só o que é dele, sem observações internas, com multa a cobrar; arquivo só do dono', () => {
  const t = Math.floor(Date.now() / 1000);
  s.createEntry(1, ACTOR, { doc: CPF2, description: 'De outra pessoa', amount: '99' });
  s.createEntry(1, ACTOR, { doc: CPF, description: 'Interno, não mostrar', amount: '50', visible: '0' });
  const canc = s.createEntry(1, ACTOR, { doc: CPF, description: 'Cancelado', amount: '70' });
  s.updateEntry(1, ACTOR, canc.id, { status: 'cancelado' });
  db.prepare(`INSERT INTO fleet_fines (company_id, plate, ait, infraction_date, amount_cents, doc, charge, status, created_at, updated_at)
    VALUES (1, 'ABC1D23', 'AIT123', ?, 19523, ?, 'cobrar', 'encerrada', ?, ?)`).run(day(-20), CPF, t, t);
  const acc = { audience: 'cliente', doc: CPF };
  const me = s.myFinance(1, acc);
  assert.deepEqual(me.items.map((i) => i.description).sort(), ['Locação de março', `Multa de trânsito · ABC1D23 · ${day(-20).split('-').reverse().join('/')}`].sort());
  const loc = me.items.find((i) => i.kind === 'lancamento');
  assert.equal(loc.notes, undefined);
  assert.equal(loc.pix_code, '000201PIXTESTE');
  assert.equal(me.totals.aberto_cents, 125050 + 19523);
  assert.equal(me.totals.vencido_cents, 125050);
  assert.equal(s.hasFinance(1, acc), true);
  assert.equal(s.myFile(1, acc, null, loc.id).name, 'boleto.pdf');
  const other = s.listEntries(1, { q: 'outra' })[0];
  assert.throws(() => s.myFile(1, acc, null, `l${other.id}`), /não encontrado/);
  assert.throws(() => s.myFile(1, { audience: 'fornecedor', doc: CPF }, null, loc.id), /não encontrado/);
  assert.equal(s.hasFinance(1, { audience: 'cliente', doc: '39053344705' }), false);
});

test('planilha: lê pelas colunas, ignora linha ruim, não duplica e atualiza a situação', () => {
  const rows = [
    ['CPF/CNPJ', 'Nome', 'Descrição', 'Nº Documento', 'Valor', 'Vencimento', 'Situação'],
    ['11.222.333/0001-81', 'Oficina Boa', 'Revisão ABC1D23', 'NF 55', '850,00', day(10).split('-').reverse().join('/'), 'Em aberto'],
    ['111', 'Sem doc', 'x', '', '10', '', ''],
    [CNPJ, 'Oficina Boa', 'Pneus', 'NF 56', 1200.5, 46100, 'Pago'],
  ];
  const dry = s.importEntries(1, ACTOR, makeXlsx(rows), { audience: 'fornecedor', dryRun: true });
  assert.equal(dry.novos, 2);
  assert.equal(dry.ignorados.length, 1);
  assert.equal(s.listEntries(1, { audience: 'fornecedor', status: '' }).length, 0);
  const r = s.importEntries(1, ACTOR, makeXlsx(rows), { audience: 'fornecedor' });
  assert.equal(r.novos, 2);
  const list = s.listEntries(1, { audience: 'fornecedor', status: '' });
  assert.equal(list.length, 2);
  assert.equal(list.find((e) => e.ref === 'NF 56').status, 'pago');
  assert.equal(list.find((e) => e.ref === 'NF 55').amount_cents, 85000);
  rows[1][6] = 'Pago';
  const again = s.importEntries(1, ACTOR, makeXlsx(rows), { audience: 'fornecedor' });
  assert.equal(again.novos, 0);
  assert.equal(again.atualizados, 1);
  assert.equal(s.listEntries(1, { audience: 'fornecedor', status: 'aberto' }).length, 0);
  const forn = s.myFinance(1, { audience: 'fornecedor', doc: null }, { cnpj: CNPJ });
  assert.equal(forn.items.length, 2);
  assert.throws(() => s.importEntries(1, ACTOR, makeXlsx([['Nome', 'Total']]), {}), /CPF\/CNPJ/);
});

test('lembrete automático de cobrança: antes e depois do vencimento, com Pix e boleto anexado, uma vez só', async () => {
  const av = await import('../src/avisos.js');
  db.prepare("UPDATE fin_entries SET status = 'pago' WHERE status = 'aberto'").run();
  const antes = s.createEntry(1, ACTOR, { doc: CPF, description: 'Locação de dezembro', ref: 'FAT-13', amount: '900', due_date: day(3), pix_code: 'PIX123' }, pdf);
  s.createEntry(1, ACTOR, { doc: CPF, description: 'Avaria', amount: '300', due_date: day(-1) });
  s.createEntry(1, ACTOR, { doc: CPF, description: 'Interno', amount: '300', due_date: day(3), visible: '0' });
  const sentTxt = [], files = [];
  av.setSender({ connected: () => true, check: async (p) => `${p}@s.whatsapp.net`, optedOut: () => false,
    send: async (jid, t) => sentTxt.push(t), sendFile: async (jid, buf, mime, name) => files.push(name) });
  av.saveAvisosSettings({ enabled: true });
  const p = (await av.pending()).filter((x) => x.kind.startsWith('cobranca'));
  assert.deepEqual(p.map((x) => x.kind).sort(), ['cobranca_vencendo', 'cobranca_vencida']);
  const v = p.find((x) => x.kind === 'cobranca_vencendo');
  assert.equal(v.phone, '5565999990000');
  assert.match(v.body, /Olá, Maria! .*\*Locação de dezembro \(FAT-13\)\* no valor de \*R\$\s?900,00\* vence em/);
  assert.match(v.body, /Pix copia e cola:\nPIX123/);
  assert.match(v.body, /Minha conta › Financeiro/);
  const r = await av.runAvisos({ force: true, delayMs: [0, 0] });
  assert.equal(r.enviados, 2);
  assert.deepEqual(files, ['boleto.pdf']);
  assert.equal((await av.pending()).filter((x) => x.kind.startsWith('cobranca')).length, 0, 'não repete');
  s.updateEntry(1, ACTOR, antes.id, { due_date: day(3) });
  av.saveAvisosSettings({ enabled: false });
});
