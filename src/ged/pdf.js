// ---------------------------------------------------------------------------
// SAL DOCS — gerador de PDF mínimo (sem biblioteca nova).
// Gera um PDF 1.4 de texto (A4, Helvetica / Helvetica-Bold, codificação WinAnsi para os acentos do português),
// com quebra de linha pela largura real das letras (tabela de larguras da Helvetica, AFM padrão do PDF) e quebra
// de página. Serve para os documentos gerados a partir dos modelos (declarações, notificações, termos).
// Blocos aceitos: { kind: 'title' | 'subtitle' | 'p' | 'small', text }.
// Documentação: docs/SAL-DOCS.md
// 163: opts.marca = true desenha o logo oficial SAL (vetor, cores do manual, 34 mm) no alto da 1ª página.
// 184: bloco { kind: 'imagens', itens: [{ img, legenda }], colunas, altura } — grade de imagens (fotos em miniatura,
//      assinatura) com legenda. img = { tipo: 'jpeg'|'flate', cores, dados, alfa, largura, altura } (o mesmo formato do logo).
// ---------------------------------------------------------------------------
import { logoPdf, AREA_MM, imagemPdfObjeto, LARGURA_MM } from '../core/marca.js';

// Larguras (1/1000 em) da Helvetica para os caracteres 32..126 (AFM padrão).
const W = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
// Caracteres fora do Latin-1 que a WinAnsi tem em 0x80..0x9F.
const WIN = { '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '™': 0x99 };

// 204: sinais comuns nos textos do sistema que a WinAnsi não tem — saem escritos com letras simples, não como "?".
const TROCA = { '→': '->', '←': '<-', '↔': '<->', '⇒': '=>', '−': '-', '‑': '-', '‐': '-', '≥': '>=', '≤': '<=', '≠': '<>', '✓': 'x', '✔': 'x', '\u00a0': ' ', '\u202f': ' ', '\u2009': ' ' };
/** Converte o texto para bytes WinAnsi (o que não existe vira "?"). */
export function toWinAnsi(s) {
  const out = [];
  for (const ch of String(s ?? '').normalize('NFC').replace(/[→←↔⇒−‑‐≥≤≠✓✔\u00a0\u202f\u2009]/g, (c) => TROCA[c])) {
    const c = ch.codePointAt(0);
    if (WIN[ch]) out.push(WIN[ch]);
    else if (c === 9) out.push(32);
    else if (c >= 32 && c <= 126) out.push(c);
    else if (c >= 160 && c <= 255) out.push(c);
    else out.push(63);
  }
  return out;
}
/** Largura de um caractere WinAnsi (acentuados usam a largura da letra base; aproximação segura). */
function charWidth(b) {
  if (b >= 32 && b <= 126) return W[b - 32];
  const base = 'AAAAAAACEEEEIIIIDNOOOOOxOUUUUYPsaaaaaaaceeeeiiiidnooooo/ouuuuypy';
  if (b >= 192) { const ch = base[b - 192]; return W[ch.charCodeAt(0) - 32]; }
  return 556;
}
export function textWidth(bytes, size, bold = false) {
  let w = 0;
  for (const b of bytes) w += charWidth(b);
  return (w * size * (bold ? 1.06 : 1)) / 1000;
}
/** Quebra um parágrafo em linhas que cabem em `max` pontos. */
export function wrap(text, size, max, bold = false) {
  const lines = [];
  for (const raw of String(text ?? '').split('\n')) {
    const words = raw.split(/ +/).filter((x) => x !== '');
    let cur = '';
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (textWidth(toWinAnsi(next), size, bold) <= max) { cur = next; continue; }
      if (cur) lines.push(cur);
      // palavra maior que a linha: corta
      let rest = w;
      while (textWidth(toWinAnsi(rest), size, bold) > max) {
        let n = rest.length;
        while (n > 1 && textWidth(toWinAnsi(rest.slice(0, n)), size, bold) > max) n -= 1;
        lines.push(rest.slice(0, n)); rest = rest.slice(n);
      }
      cur = rest;
    }
    lines.push(cur);
  }
  return lines;
}
const esc = (bytes) => {
  const out = [];
  for (const b of bytes) {
    if (b === 0x28 || b === 0x29 || b === 0x5c) out.push(0x5c, b);
    else out.push(b);
  }
  return Buffer.from(out);
};

/**
 * Monta o PDF. blocks: [{ kind, text }]. opts: { title, footer, marca } (rodapé em todas as páginas, com "página N de T";
 * marca = logo SAL no alto da 1ª página, com a área de segurança do manual antes do texto).
 * Retorna um Buffer que começa com "%PDF-".
 */
export function buildPdf(blocks, opts = {}) {
  const PW = 595.28; const PH = 841.89; const M = 64; const maxW = PW - 2 * M;
  const STYLE = { title: [15, true, 'center', 14], subtitle: [12, true, 'left', 10], p: [11, false, 'justify', 8], small: [9, false, 'left', 6] };
  const pages = [[]];
  let y = PH - M;
  const bottom = M + 28;
  const logo = opts.marca ? logoPdf(M, PH - 40) : null;
  if (logo) y = PH - 40 - logo.altura - (AREA_MM * 72) / 25.4;
  // 176: logo próprio (empresa que não é a marca SAL) — opts.logo vem de marcaPdf(); a altura é calculada antes do texto
  const proprio = !logo && opts.logo ? opts.logo : null;
  const proprioAlt = proprio ? Math.min((LARGURA_MM * 72 / 25.4) * proprio.altura / proprio.largura, 25 * 72 / 25.4) : 0;
  if (proprio) y = PH - 40 - proprioAlt - (AREA_MM * 72) / 25.4;
  const push = (op) => pages[pages.length - 1].push(op);
  const imagens = []; // 184: imagens usadas (uma vez cada no arquivo)
  for (const b of blocks || []) {
    if (b.kind === 'imagens') {
      // 184: grade de imagens com legenda; cada imagem cabe na célula mantendo a proporção
      const itens = (b.itens || []).filter((it) => it?.img?.dados && it.img.largura > 0 && it.img.altura > 0);
      const cols = Math.max(1, Math.min(6, Number(b.colunas) || 3)); const gap = 8;
      const cw = (maxW - gap * (cols - 1)) / cols; const ch = Math.max(20, Math.min(400, Number(b.altura) || 110));
      for (let i = 0; i < itens.length; i += cols) {
        const linha = itens.slice(i, i + cols);
        const comLegenda = linha.some((it) => it.legenda);
        const rowH = ch + (comLegenda ? 12 : 0);
        if (y - rowH < bottom) { pages.push([]); y = PH - M; }
        linha.forEach((it, j) => {
          const k = Math.min(cw / it.img.largura, ch / it.img.altura);
          const w = it.img.largura * k; const h = it.img.altura * k;
          let n = imagens.indexOf(it.img); if (n < 0) { imagens.push(it.img); n = imagens.length - 1; }
          const x0 = M + j * (cw + gap);
          push({ img: n, x: x0, y: y - h, w, h });
          if (it.legenda) push({ x: x0, y: y - ch - 9, size: 8, bold: false, bytes: toWinAnsi(wrap(it.legenda, 8, cw)[0] || ''), tw: 0 });
        });
        y -= rowH + 6;
      }
      y -= 4;
      continue;
    }
    const [size, bold, alignPadrao, after] = STYLE[b.kind] || STYLE.p;
    const align = ['left', 'center', 'justify'].includes(b.align) ? b.align : alignPadrao; // 184: { align: 'left' } para listas (sem esticar a linha)
    const lead = size * 1.4;
    const lines = wrap(b.text, size, maxW, bold);
    lines.forEach((ln, i) => {
      if (y - lead < bottom) { pages.push([]); y = PH - M; }
      y -= lead;
      const bytes = toWinAnsi(ln);
      const w = textWidth(bytes, size, bold);
      let x = M; let tw = 0;
      if (align === 'center') x = M + (maxW - w) / 2;
      const last = i === lines.length - 1 || lines[i + 1] === '';
      const spaces = bytes.filter((c) => c === 32).length;
      if (align === 'justify' && !last && spaces > 0 && w > maxW * 0.75) tw = (maxW - w) / spaces;
      push({ x, y, size, bold, bytes, tw });
    });
    y -= after;
  }
  const total = pages.length;
  const objs = [];
  const add = (body) => { objs.push(body); return objs.length; };
  const catalog = add(null); const pagesObj = add(null);
  const fontR = add(Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'));
  const fontB = add(Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'));
  const kids = [];
  const im = proprio ? imagemPdfObjeto(proprio, add) : null;
  // 184: objetos das imagens dos blocos 'imagens' (nomes /G1, /G2…)
  const corpoImg = (dict, dados) => Buffer.concat([Buffer.from(`<< ${dict} /Length ${dados.length} >>\nstream\n`), dados, Buffer.from('\nendstream')]);
  const imgRefs = imagens.map((img) => {
    const base = `/Type /XObject /Subtype /Image /Width ${img.largura} /Height ${img.altura} /BitsPerComponent 8`;
    const smask = img.alfa ? add(corpoImg(`${base} /ColorSpace /DeviceGray /Filter /FlateDecode`, img.alfa)) : null;
    return add(corpoImg(`${base} /ColorSpace /${img.cores === 1 ? 'DeviceGray' : 'DeviceRGB'} /Filter /${img.tipo === 'jpeg' ? 'DCTDecode' : 'FlateDecode'}${smask ? ` /SMask ${smask} 0 R` : ''}`, img.dados));
  });
  pages.forEach((ops, idx) => {
    const parts = [];
    if (logo && idx === 0) parts.push(Buffer.from(logo.ops));
    if (im && idx === 0) parts.push(Buffer.from(`q ${im.largura.toFixed(2)} 0 0 ${im.altura.toFixed(2)} ${M} ${(PH - 40 - im.altura).toFixed(2)} cm /Im1 Do Q\n`));
    const usadas = new Set();
    for (const o of ops) {
      if (o.img != null) { usadas.add(o.img); parts.push(Buffer.from(`q ${o.w.toFixed(2)} 0 0 ${o.h.toFixed(2)} ${o.x.toFixed(2)} ${o.y.toFixed(2)} cm /G${o.img + 1} Do Q\n`)); continue; }
      parts.push(Buffer.from(`BT /${o.bold ? 'F2' : 'F1'} ${o.size} Tf ${o.tw ? o.tw.toFixed(3) : 0} Tw ${o.x.toFixed(2)} ${o.y.toFixed(2)} Td (`), esc(o.bytes), Buffer.from(') Tj ET\n'));
    }
    const foot = `${opts.footer ? `${opts.footer} · ` : ''}página ${idx + 1} de ${total}`;
    for (const [i, ln] of wrap(foot, 8, maxW).entries()) {
      parts.push(Buffer.from(`BT /F1 8 Tf 0 Tw ${M} ${(M - 10 - i * 10).toFixed(2)} Td (`), esc(toWinAnsi(ln)), Buffer.from(') Tj ET\n'));
    }
    const stream = Buffer.concat(parts);
    const content = add(Buffer.concat([Buffer.from(`<< /Length ${stream.length} >>\nstream\n`), stream, Buffer.from('\nendstream')]));
    kids.push(add(Buffer.from(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /Font << /F1 ${fontR} 0 R /F2 ${fontB} 0 R >>${(im && idx === 0) || usadas.size ? ` /XObject <<${im && idx === 0 ? ` /Im1 ${im.ref} 0 R` : ''}${[...usadas].map((n) => ` /G${n + 1} ${imgRefs[n]} 0 R`).join('')} >>` : ''} >> /Contents ${content} 0 R >>`)));
  });
  objs[catalog - 1] = Buffer.from(`<< /Type /Catalog /Pages ${pagesObj} 0 R >>`);
  objs[pagesObj - 1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`);
  const info = add(Buffer.concat([Buffer.from('<< /Producer (SAL DOCS) /Title ('), esc(toWinAnsi(opts.title || 'Documento')), Buffer.from(') >>')]));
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
  return Buffer.concat(chunks);
}
