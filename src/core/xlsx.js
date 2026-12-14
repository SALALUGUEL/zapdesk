// Leitura de planilhas .xlsx (Excel/LibreOffice) sem dependência externa: só a primeira aba, como texto.
// O .xlsx é um .zip com XML dentro; aqui só lemos (nunca gravamos) e com limites de tamanho.
import zlib from 'node:zlib';

const MAX_FILE = 25 * 1024 * 1024;
const MAX_PART = 200 * 1024 * 1024;

export class XlsxError extends Error {
  constructor(message) { super(message); this.code = 'PLANILHA_INVALIDA'; this.status = 400; }
}

/** Abre o .zip e devolve uma função que lê cada arquivo de dentro pelo nome. */
function openZip(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22 || buf.length > MAX_FILE) throw new XlsxError('Arquivo vazio ou grande demais (até 25 MB).');
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new XlsxError('Este arquivo não é uma planilha .xlsx. No sistema, exporte em Excel (.xlsx).');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new XlsxError('Planilha corrompida.');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    entries.set(buf.toString('utf8', p + 46, p + 46 + nlen), { method, csize, usize, local });
    p += 46 + nlen + elen + clen;
  }
  return (name) => {
    const e = entries.get(name);
    if (!e) return null;
    if (e.usize > MAX_PART) throw new XlsxError('Planilha grande demais.');
    if (buf.readUInt32LE(e.local) !== 0x04034b50) throw new XlsxError('Planilha corrompida.');
    const start = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28);
    const data = buf.subarray(start, start + e.csize);
    if (e.method === 0) return data.toString('utf8');
    if (e.method === 8) return zlib.inflateRawSync(data, { maxOutputLength: MAX_PART }).toString('utf8');
    throw new XlsxError('Planilha com compactação não suportada.');
  };
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (s) => String(s || '').replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  return ENT[e.toLowerCase()] ?? m;
});
/** Junta os <t> de um trecho (texto com formatação vem picado em vários <t>); ignora a leitura fonética (<rPh>). */
const texts = (xml) => [...String(xml).replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unxml(m[1])).join('');

function colIndex(ref) {
  const letters = /^([A-Z]+)/.exec(String(ref || ''))?.[1];
  if (!letters) return -1;
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Número como o Excel mostra (sem notação 1.2E+10 para CPF/CNPJ guardado como número). */
function numText(v) {
  if (!/e/i.test(v)) return v;
  const n = Number(v);
  return Number.isFinite(n) && Math.abs(n) < 1e21 ? (Number.isInteger(n) ? n.toFixed(0) : String(n)) : v;
}

/** Linhas da primeira aba: [[célula, célula, ...], ...] (tudo como texto; células vazias = ''). */
export function readXlsx(buf) {
  const read = openZip(buf);
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wb = read('xl/workbook.xml');
  const rels = read('xl/_rels/workbook.xml.rels');
  if (wb && rels) {
    const rid = /<sheet\b[^>]*\br:id="([^"]+)"/.exec(wb)?.[1];
    const target = rid && new RegExp(`<Relationship\\b[^>]*\\bId="${rid}"[^>]*\\bTarget="([^"]+)"`).exec(rels)?.[1]
      || rid && new RegExp(`<Relationship\\b[^>]*\\bTarget="([^"]+)"[^>]*\\bId="${rid}"`).exec(rels)?.[1];
    if (target) sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  }
  const sheet = read(sheetPath);
  if (!sheet) throw new XlsxError('Não achei a primeira aba da planilha.');
  const ssXml = read('xl/sharedStrings.xml');
  const shared = ssXml ? [...ssXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1])) : [];
  const rows = [];
  for (const rm of sheet.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const row = [];
    for (const cm of String(rm[1] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1];
      const body = cm[2] || '';
      let i = colIndex(/\br="([A-Z]+)\d*"/.exec(attrs)?.[1]);
      if (i < 0) i = row.length;
      const t = /\bt="([^"]+)"/.exec(attrs)?.[1] || 'n';
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let val = '';
      if (t === 's') val = shared[Number(v)] ?? '';
      else if (t === 'inlineStr') val = texts(body);
      else if (t === 'b') val = v === '1' ? 'VERDADEIRO' : 'FALSO';
      else if (v !== undefined) val = t === 'n' ? numText(unxml(v)) : unxml(v);
      while (row.length < i) row.push('');
      row[i] = String(val).trim();
    }
    rows.push(row);
  }
  return rows;
}
