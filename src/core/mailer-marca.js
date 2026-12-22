// Frente 173 — e-mails com a marca SAL (docs/MARCA-SAL.md › E-mails).
// Todo e-mail do SMTP (src/core/mailer.js) com remetente/empresa SAL sai em multipart/alternative: o texto de sempre,
// IGUAL, e uma versão HTML simples com o logo oficial no topo. O logo é um PNG rasterizado do SVG oficial
// (public/marca/sal-logo.svg → public/marca/sal-logo-email.png, 352×198, fundo branco, sem redesenho), embutido por
// cid: muitos leitores de e-mail não mostram SVG nem imagem de URL externa sem o usuário liberar.
// Regras do manual aplicadas: logo inteiro sobre bloco branco, só a largura definida (176 px ≥ 96 px de mínimo na
// tela), área de segurança de 3x (x = 176/22 = 8 px → 24 px livres), cores oficiais (#B62025 no fio e nos links).
// Pantanal (ou empresa ≠ 1) → sem a marca SAL. 179 (P-176a): se a empresa/CNPJ emissor tem LOGO PRÓPRIO (frente 176,
// src/sistema-176.js), o e-mail sai em HTML com o logo DELA (por cid, sem o vermelho nem o fio da SAL); sem logo
// próprio, só o texto, como antes. A marca SAL nunca entra em e-mail de outra empresa.
import fs from 'node:fs';
import path from 'node:path';
import { ehMarcaSal, logoProprio, SAL_VERMELHO } from './marca.js';

export const LOGO_CID = 'sal-logo@aluguenasal';
export const LOGO_ARQUIVO = 'sal-logo-email.png';
export const LOGO_LARGURA_PX = 176;
const AREA_PX = Math.ceil((LOGO_LARGURA_PX * 3) / 22); // 24
const NOME_PADRAO = 'SAL Aluguel de Carros';

let png = null;
function logoPng() {
  if (!png) png = fs.readFileSync(path.resolve('public', 'marca', LOGO_ARQUIVO));
  return png;
}

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Texto → HTML: escapa tudo, quebra de linha vira <br>, endereços http(s) viram link (mesmo texto visível). */
export function textoParaHtml(text, corLink = SAL_VERMELHO) {
  return String(text ?? '').split(/\r?\n/).map((linha) => esc(linha).replace(/https?:\/\/[^\s<>"']+/g, (u) => {
    const limpo = u.replace(/[.,;:!?)]+$/, '');
    const resto = u.slice(limpo.length);
    return `<a href="${limpo}" style="color:${corLink};text-decoration:underline">${limpo}</a>${resto}`;
  })).join('<br>\n');
}

/**
 * Monta as partes do e-mail. Devolve { text, html|null, inline: [anexo do logo por cid] }.
 * `ligado`: opção "E-mails com a marca SAL" dos ajustes; `emissor`: nomes de remetente/emissor (Pantanal tira a marca).
 */
export function montarEmail({ text, companyId = 1, emissor = [], ligado = true, rodape = '', nomeEmissor = '' }) {
  const t = String(text ?? '');
  if (!ligado) return { text: t, html: null, inline: [] };
  if (!ehMarcaSal(companyId, ...[].concat(emissor || []))) return emailLogoProprio(t, companyId, emissor, nomeEmissor);
  const nome = /sal/i.test(String(rodape || '')) ? String(rodape) : NOME_PADRAO;
  const html = `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(nome)}</title></head>
<body style="margin:0;padding:0;background:#f4f4f4">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f4f4"><tr><td align="center" style="padding:16px 8px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border-collapse:collapse">
<tr><td style="padding:${AREA_PX}px;background:#ffffff"><img src="cid:${LOGO_CID}" width="${LOGO_LARGURA_PX}" alt="SAL Aluguel de Carros" style="display:block;width:${LOGO_LARGURA_PX}px;max-width:${LOGO_LARGURA_PX}px;height:auto;border:0;outline:none"></td></tr>
<tr><td style="height:4px;line-height:4px;font-size:0;background:${SAL_VERMELHO}">&nbsp;</td></tr>
<tr><td style="padding:24px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a;word-break:break-word;overflow-wrap:anywhere">${textoParaHtml(t)}</td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid #e6e6e6;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.4;color:#555555"><strong style="color:${SAL_VERMELHO}">${esc(nome)}</strong></td></tr>
</table></td></tr></table>
</body></html>`;
  return { text: t, html, inline: [{ filename: LOGO_ARQUIVO, content: logoPng(), contentType: 'image/png', cid: LOGO_CID, contentDisposition: 'inline' }] };
}

// ---------------------------------------------------------------- 179 (P-176a): e-mail de empresa de OUTRA marca com logo próprio
export const LOGO_PROPRIO_CID = 'logo-empresa@email';
const PROPRIO_COR = '#1a1a1a'; // neutro: as cores oficiais da SAL não entram em e-mail de outra empresa
const PROPRIO_ALTURA_MAX_PX = 132;
/**
 * Emissor que não é SAL: com logo próprio cadastrado (da empresa ou do CNPJ emissor) → HTML simples com o logo dela no
 * topo (mesma largura do logo SAL, 176 px; altura proporcional, no máximo 132 px); sem logo → só o texto, como antes.
 * `nomeEmissor` (razão/fantasia de quem emite, quando quem envia informou) vai no rodapé; sem ele, não há rodapé.
 */
function emailLogoProprio(t, companyId, emissor, nomeEmissor) {
  const l = logoProprio(companyId, [].concat(emissor || []));
  const m = /^data:(image\/(png|jpeg));base64,(.+)$/.exec(String(l?.dataUri || ''));
  if (!m || !(l.largura > 0) || !(l.altura > 0)) return { text: t, html: null, inline: [] };
  let w = Math.min(LOGO_LARGURA_PX, l.largura); let h = Math.round((w * l.altura) / l.largura);
  if (h > PROPRIO_ALTURA_MAX_PX) { w = Math.max(1, Math.round((PROPRIO_ALTURA_MAX_PX * l.largura) / l.altura)); h = PROPRIO_ALTURA_MAX_PX; }
  const nome = String(nomeEmissor || '').trim().slice(0, 120);
  const html = `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(nome || 'Mensagem')}</title></head>
<body style="margin:0;padding:0;background:#f4f4f4">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f4f4"><tr><td align="center" style="padding:16px 8px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border-collapse:collapse">
<tr><td style="padding:${AREA_PX}px;background:#ffffff;border-bottom:1px solid #e6e6e6"><img src="cid:${LOGO_PROPRIO_CID}" width="${w}" height="${h}" alt="${esc(nome)}" style="display:block;width:${w}px;max-width:100%;height:auto;border:0;outline:none"></td></tr>
<tr><td style="padding:24px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a;word-break:break-word;overflow-wrap:anywhere">${textoParaHtml(t, PROPRIO_COR)}</td></tr>
${nome ? `<tr><td style="padding:16px 24px;border-top:1px solid #e6e6e6;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.4;color:#555555"><strong style="color:${PROPRIO_COR}">${esc(nome)}</strong></td></tr>\n` : ''}</table></td></tr></table>
</body></html>`;
  const ext = m[2] === 'jpeg' ? 'jpg' : 'png';
  return { text: t, html, inline: [{ filename: `logo.${ext}`, content: Buffer.from(m[3], 'base64'), contentType: m[1], cid: LOGO_PROPRIO_CID, contentDisposition: 'inline' }] };
}
