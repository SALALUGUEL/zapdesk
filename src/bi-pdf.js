// ---------------------------------------------------------------------------
// Frente 139 (SAL BI r2) — PDF de relatório em TABELA, sem biblioteca nova.
// Usa as larguras da Helvetica e a codificação WinAnsi do gerador mínimo de src/ged/pdf.js (o mesmo do anexo do
// WhatsApp agendado). A4 deitado, cabeçalho de critérios (o mesmo do dsRelatorioHead e do ?cabecalho=1), tabela com
// o cabeçalho repetido em cada página, números alinhados à direita, zebra leve, linha "Total" em negrito e rodapé
// "página N de T". Texto longo é cortado com "…" (os números nunca são cortados: a fonte diminui até 6 pt).
// Documentação: docs/BI.md ("SAL BI r2").
// ---------------------------------------------------------------------------
import { toWinAnsi, textWidth, wrap } from './ged/pdf.js';
import { logoPdf, AREA_MM, imagemPdfObjeto, LARGURA_MM } from './core/marca.js'; // 163: logo oficial SAL no alto da 1ª página (cfg.marca)

const PW = 841.89; const PH = 595.28; const M = 30;
const escBytes = (bytes) => {
  const out = [];
  for (const b of bytes) { if (b === 0x28 || b === 0x29 || b === 0x5c) out.push(0x5c, b); else out.push(b); }
  return Buffer.from(out);
};
const NUM_TYPES = new Set(['money', 'int', 'pct']);
// Caracteres fora da WinAnsi que aparecem nos títulos e notas da SAL: troca pelo equivalente; emoji some (em vez de "?").
const SWAP = { '−': '-', '›': '>', '‹': '<', '→': '->', '←': '<-', '≥': '>=', '≤': '<=', '✓': 'v', '✔': 'v', '⭐': '*', '☆': '*' };
export function pdfSafe(text) {
  return String(text ?? '').replace(/[−›‹→←≥≤✓✔⭐☆]/g, (c) => SWAP[c]).replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, '').replace(/ {2,}/g, (m, i) => (i === 0 ? m : ' '));
}

/** Corta o texto com "…" para caber em `max` pontos. */
export function fitText(text, size, max, bold = false) {
  const s = String(text ?? '');
  if (textWidth(toWinAnsi(s), size, bold) <= max) return s;
  let n = s.length;
  while (n > 0 && textWidth(toWinAnsi(`${s.slice(0, n)}…`), size, bold) > max) n -= 1;
  return n > 0 ? `${s.slice(0, n)}…` : '';
}

/**
 * Larguras das colunas para a fonte `fs`: largura natural (cabeçalho e até 400 linhas) + folga; se não couber,
 * as colunas de texto encolhem (até 40 pt) e o resto é proporcional. Retorna { widths, fits }.
 */
export function columnWidths(columns, rows, fs, avail) {
  const pad = 6;
  const sample = rows.slice(0, 400);
  // o cabeçalho pode quebrar em até 2 linhas: conta a maior palavra ou metade do rótulo (o que for maior)
  const headW = (label) => Math.max(...String(label).split(/ +/).map((w) => textWidth(toWinAnsi(w), fs, true)), textWidth(toWinAnsi(label), fs, true) / 2 + fs);
  const nat = columns.map((c, i) => Math.max(headW(c.label), ...sample.map((r) => textWidth(toWinAnsi(r[i]), fs, r.bold))) + pad);
  const total = nat.reduce((a, b) => a + b, 0);
  if (total <= avail) {
    const extra = (avail - total) / columns.length; // sobra distribuída por igual
    return { widths: nat.map((w) => w + extra), fits: true };
  }
  const numW = nat.reduce((s, w, i) => s + (NUM_TYPES.has(columns[i].type) ? w : 0), 0);
  const txtIdx = nat.map((_, i) => i).filter((i) => !NUM_TYPES.has(columns[i].type));
  const txtNat = txtIdx.reduce((s, i) => s + nat[i], 0);
  const room = avail - numW;
  if (txtIdx.length && room >= txtIdx.length * 40) {
    const k = room / txtNat;
    return { widths: nat.map((w, i) => (NUM_TYPES.has(columns[i].type) ? w : Math.max(40, w * k))), fits: true };
  }
  return { widths: nat.map((w) => (w * avail) / total), fits: false };
}

/**
 * Monta o PDF. cfg: { title, criterios: [[rótulo, valor]], note, columns: [{ label, type }],
 * rows: [[texto já formatado]] (row.bold = true para destaque), footer, marca }. Retorna Buffer "%PDF-".
 * marca = true: logo SAL (vetor, 34 mm) no alto da 1ª página, com a área de segurança do manual.
 */
export function buildTablePdf(cfg) {
  let columns = (cfg.columns || []).map((c) => ({ ...c, label: pdfSafe(c.label) }));
  let rows = (cfg.rows || []).map((r) => { const x = r.map((v) => pdfSafe(v)); x.bold = !!r.bold; return x; });
  const avail = PW - 2 * M;
  let fs = 7.5; let lay = columnWidths(columns, rows, fs, avail);
  while (!lay.fits && fs > 6) { fs = Math.round((fs - 0.5) * 10) / 10; lay = columnWidths(columns, rows, fs, avail); }
  // ainda não cabe a 6 pt: tira colunas do fim (a primeira fica) e avisa quais ficaram só no Excel/CSV
  const omitted = [];
  while (!lay.fits && columns.length > 1) {
    omitted.unshift(columns.at(-1).label);
    columns = columns.slice(0, -1); rows = rows.map((r) => { const x = r.slice(0, -1); x.bold = r.bold; return x; });
    lay = columnWidths(columns, rows, fs, avail);
  }
  const widths = lay.widths;
  const rowH = fs * 1.75;
  const pages = [[]];
  const op = (s) => pages[pages.length - 1].push(typeof s === 'string' ? Buffer.from(s) : s);
  const text = (x, y, size, bold, str) => { op(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (`); op(escBytes(toWinAnsi(str))); op(') Tj ET\n'); };
  let y = PH - M;
  if (cfg.marca) { const lg = logoPdf(M, y); op(lg.ops); y -= lg.altura + (AREA_MM * 72) / 25.4; }
  // 176: logo próprio (empresa que não é a marca SAL), vindo de marcaPdf()
  const proprio = !cfg.marca && cfg.logo ? cfg.logo : null;
  const proprioTopo = y;
  if (proprio) y -= Math.min((LARGURA_MM * 72 / 25.4) * proprio.altura / proprio.largura, 25 * 72 / 25.4) + (AREA_MM * 72) / 25.4;
  // cabeçalho do relatório (só na 1ª página)
  for (const ln of wrap(pdfSafe(cfg.title || 'Relatório'), 13, avail, true)) { y -= 16; text(M, y, 13, true, ln); }
  y -= 4;
  const crit = pdfSafe((cfg.criterios || []).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}: ${v}`).join('   ·   '));
  for (const ln of wrap(crit, 8.5, avail)) { y -= 11; text(M, y, 8.5, false, ln); }
  if (cfg.note) for (const ln of wrap(`Obs.: ${pdfSafe(cfg.note)}`, 7.5, avail)) { y -= 10; text(M, y, 7.5, false, ln); }
  const fora = [...(cfg.omitted || []), ...omitted];
  if (fora.length) for (const ln of wrap(`Colunas que não cabem no PDF (estão no Excel e no CSV): ${fora.join(', ')}.`, 7.5, avail)) { y -= 10; text(M, y, 7.5, false, ln); }
  y -= 8;
  op(`0.75 G 0.6 w ${M} ${y.toFixed(2)} m ${(PW - M).toFixed(2)} ${y.toFixed(2)} l S 0 G\n`);
  y -= 6;
  const bottom = M + 18;
  const headLines = columns.map((c, i) => { const l = wrap(c.label, fs, widths[i] - 6, true); return l.length > 2 ? [l[0], fitText(l.slice(1).join(' '), fs, widths[i] - 6, true)] : l; });
  const headH = rowH + (headLines.some((l) => l.length > 1) ? fs * 1.15 : 0);
  const header = () => {
    op(`q 0.9 g ${M} ${(y - headH).toFixed(2)} ${avail.toFixed(2)} ${headH.toFixed(2)} re f Q\n`);
    let x = M;
    columns.forEach((c, i) => {
      const lines = headLines[i];
      lines.forEach((s, li) => {
        const w = textWidth(toWinAnsi(s), fs, true);
        const yy = y - headH + fs * 0.55 + (lines.length - 1 - li) * fs * 1.15; // alinhado por baixo
        text(NUM_TYPES.has(c.type) ? x + widths[i] - 3 - w : x + 3, yy, fs, true, s);
      });
      x += widths[i];
    });
    y -= headH;
  };
  header();
  rows.forEach((r, ri) => {
    if (y - rowH < bottom) { pages.push([]); y = PH - M; header(); }
    if (ri % 2 === 1) op(`q 0.965 g ${M} ${(y - rowH).toFixed(2)} ${avail.toFixed(2)} ${rowH.toFixed(2)} re f Q\n`);
    let x = M;
    columns.forEach((c, i) => {
      const num = NUM_TYPES.has(c.type);
      const s = num ? r[i] : fitText(r[i], fs, widths[i] - 6, r.bold);
      const w = textWidth(toWinAnsi(s), fs, r.bold);
      text(num ? x + widths[i] - 3 - w : x + 3, y - rowH + fs * 0.55, fs, r.bold, s);
      x += widths[i];
    });
    y -= rowH;
  });
  if (!rows.length) { y -= 14; text(M, y, 9, false, 'Nada no período com estes filtros.'); }
  // monta os objetos
  const total = pages.length;
  const objs = [];
  const add = (body) => { objs.push(body); return objs.length; };
  const catalog = add(null); const pagesObj = add(null);
  const fontR = add(Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'));
  const fontB = add(Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'));
  const kids = [];
  const im = proprio ? imagemPdfObjeto(proprio, add) : null;
  if (im) pages[0].unshift(Buffer.from(`q ${im.largura.toFixed(2)} 0 0 ${im.altura.toFixed(2)} ${M} ${(proprioTopo - im.altura).toFixed(2)} cm /Im1 Do Q\n`));
  pages.forEach((ops, idx) => {
    const foot = fitText(pdfSafe(`${cfg.footer ? `${cfg.footer} · ` : ''}página ${idx + 1} de ${total}`), 7, avail);
    const stream = Buffer.concat([...ops, Buffer.from('BT /F1 7 Tf '), Buffer.from(`${M} ${(M - 4).toFixed(2)} Td (`), escBytes(toWinAnsi(foot)), Buffer.from(') Tj ET\n')]);
    const content = add(Buffer.concat([Buffer.from(`<< /Length ${stream.length} >>\nstream\n`), stream, Buffer.from('\nendstream')]));
    kids.push(add(Buffer.from(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /Font << /F1 ${fontR} 0 R /F2 ${fontB} 0 R >>${im && idx === 0 ? ` /XObject << /Im1 ${im.ref} 0 R >>` : ''} >> /Contents ${content} 0 R >>`)));
  });
  objs[catalog - 1] = Buffer.from(`<< /Type /Catalog /Pages ${pagesObj} 0 R >>`);
  objs[pagesObj - 1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`);
  const info = add(Buffer.concat([Buffer.from('<< /Producer (SAL BI) /Title ('), escBytes(toWinAnsi(pdfSafe(cfg.title || 'Relatório'))), Buffer.from(') >>')]));
  const chunks = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  let pos = chunks[0].length;
  const offsets = [];
  objs.forEach((body, i) => {
    offsets.push(pos);
    const c = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), body, Buffer.from('\nendobj\n')]);
    chunks.push(c); pos += c.length;
  });
  const xref = [`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)].join('');
  chunks.push(Buffer.from(`${xref}trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${pos}\n%%EOF\n`));
  return { buffer: Buffer.concat(chunks), pages: total, fontSize: fs, omitted: fora };
}
