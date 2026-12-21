// Frente 163 — marca SAL nos documentos que saem para clientes, fornecedores e terceiros (docs/MARCA-SAL.md).
// Uma fonte só para o logo oficial (public/marca/*.svg, vetor do Manual de Aplicação da Marca) e as cores oficiais:
//  - logoSvg(variante): o SVG oficial, embutido no HTML (sem depender de URL nem de rede: funciona no "salvar PDF",
//    no arquivo .html baixado e na página pública com CSP rígida);
//  - marcaHtml()/MARCA_CSS: o bloco do logo com proporção preservada (só a largura é definida), área de segurança de
//    3x (x = 1/22 da largura) livre em volta e largura de 34 mm — acima do mínimo de impressão do manual (30 mm) e,
//    na tela, ~128 px (acima do mínimo de 96 px);
//  - logoPdf(): os mesmos caminhos vetoriais em operadores de PDF, para os geradores sem biblioteca
//    (src/ged/pdf.js e src/bi-pdf.js);
//  - ehMarcaSal(): só documentos da SAL levam o logo. Pantanal Locadora é outra marca (o manual não se aplica a ela)
//    e licenciados (empresas ≠ 1) têm identidade própria ainda não definida: nesses casos nada muda.
import fs from 'node:fs';
import path from 'node:path';

export const SAL_VERMELHO = '#B62025';
export const SAL_AMARELO = '#FFD41B';
/** Tom escuro do vermelho oficial (estado/hover); derivado de #B62025. */
export const SAL_VERMELHO_ESCURO = '#8E191D';

const ARQUIVOS = {
  cor: 'sal-logo.svg',                              // preferencial: fundo branco/claro
  preto: 'sal-logo-preto.svg',                      // 1 cor
  'branco-fundo-preto': 'sal-logo-branco-fundo-preto.svg',
  'branco-fundo-vermelho': 'sal-logo-branco-fundo-vermelho.svg',
};
/** Largura do logo nos documentos (mm). Manual: mínimo 30 mm na impressão. */
export const LARGURA_MM = 34;
/** Área de segurança (mm): 3x, com x = largura/22 (arredondada para cima). */
export const AREA_MM = Math.ceil((LARGURA_MM * 3 / 22) * 10) / 10;

const cache = new Map();
function lerSvg(variante) {
  const nome = ARQUIVOS[variante] || ARQUIVOS.cor;
  if (!cache.has(nome)) cache.set(nome, fs.readFileSync(path.resolve('public', 'marca', nome), 'utf8').trim());
  return cache.get(nome);
}

/** SVG oficial (string). Opcional: classe extra no <svg>. Sem largura/altura fixas: quem usa define só a largura. */
export function logoSvg(variante = 'cor', { classe = '' } = {}) {
  const svg = lerSvg(variante);
  return classe ? svg.replace('<svg ', `<svg class="${classe}" `) : svg;
}

/** É documento com a marca SAL? Empresa 1 (a SAL) e nenhum nome de emissor de outra marca (Pantanal). */
export function ehMarcaSal(companyId, ...nomesEmissor) {
  if (companyId != null && Number(companyId) !== 1) return false;
  return !nomesEmissor.some((n) => /pantanal/i.test(String(n || '')));
}

/** CSS do bloco do logo. `.sal-marca` = área de segurança (padding) + logo de largura fixa e altura automática. */
export const MARCA_CSS = `.sal-marca{display:block;box-sizing:content-box;width:${LARGURA_MM}mm;padding:${AREA_MM}mm;margin:0 0 2mm;line-height:0;background:#fff}
.sal-marca svg,.sal-marca img{display:block;width:${LARGURA_MM}mm;max-width:none;height:auto}
.sal-marca-faixa{height:1.2mm;background:${SAL_VERMELHO};margin:0 0 4mm;-webkit-print-color-adjust:exact;print-color-adjust:exact}
@media print{.sal-marca,.sal-marca svg{-webkit-print-color-adjust:exact;print-color-adjust:exact}}`;

/** Bloco do logo (HTML). `faixa`: fio vermelho oficial embaixo, separado do logo pela área de segurança. */
export function marcaHtml({ variante = 'cor', faixa = false } = {}) {
  return `<div class="sal-marca">${logoSvg(variante)}</div>${faixa ? '<div class="sal-marca-faixa" aria-hidden="true"></div>' : ''}`;
}

/** Logo + CSS juntos, para páginas que não têm onde pôr o CSS separado. Vazio quando não é SAL. */
export function marcaDoc(sal, opts) {
  return sal ? `<style>${MARCA_CSS}</style>${marcaHtml(opts)}` : '';
}

// ---------------------------------------------------------------- PDF (vetor)
let pdfCache = null;
/** Caminhos do SVG oficial (cor) em [{ cor: [r,g,b] 0..1, d: 'M … C … L … Z' }] e a viewBox. */
function caminhos() {
  if (pdfCache) return pdfCache;
  const svg = lerSvg('cor');
  const vb = svg.match(/viewBox="([^"]+)"/)[1].split(/\s+/).map(Number);
  const paths = [...svg.matchAll(/<path fill="#([0-9a-fA-F]{6})" d="([^"]+)"/g)].map((m) => ({
    cor: [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255), d: m[2],
  }));
  pdfCache = { vb, paths };
  return pdfCache;
}
/**
 * Operadores de PDF que desenham o logo oficial (cores do manual) com o canto superior esquerdo em (x, yTopo),
 * em pontos, com `largura` pontos (padrão 34 mm). Proporção da viewBox preservada. Devolve { ops, altura }.
 */
export function logoPdf(x, yTopo, largura = LARGURA_MM * 72 / 25.4) {
  const { vb: [vx, vy, vw, vh], paths } = caminhos();
  const k = largura / vw;
  const altura = vh * k;
  const px = (n) => (x + (n - vx) * k).toFixed(2);
  const py = (n) => (yTopo - (n - vy) * k).toFixed(2);
  const out = ['q'];
  for (const p of paths) {
    out.push(`${p.cor.map((c) => c.toFixed(4)).join(' ')} rg`);
    const t = p.d.trim().split(/\s+/);
    let i = 0;
    while (i < t.length) {
      const c = t[i++];
      if (c === 'M' || c === 'L') { out.push(`${px(+t[i])} ${py(+t[i + 1])} ${c === 'M' ? 'm' : 'l'}`); i += 2; }
      else if (c === 'C') { out.push(`${px(+t[i])} ${py(+t[i + 1])} ${px(+t[i + 2])} ${py(+t[i + 3])} ${px(+t[i + 4])} ${py(+t[i + 5])} c`); i += 6; }
      else if (c === 'Z') out.push('h');
    }
    out.push('f');
  }
  out.push('Q');
  return { ops: `${out.join('\n')}\n`, altura };
}
