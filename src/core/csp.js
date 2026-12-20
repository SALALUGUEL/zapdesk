// 147: CSP das páginas HTML geradas pelo servidor (impressão, 2ª via, fatura/recibo público, contrato, aceite,
// procuração/jurídico, etiquetas, relatório LGPD…). Nenhuma delas pode ter script nem handler inline (onclick=…):
// os botões usam atributos data-* e o comportamento vem de arquivos do próprio servidor em public/
// (imprimir.js: Imprimir, copiar código Pix, selecionar; aceite.js: formulário de aceite do contrato/aditivo).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** CSP de base (138) — vale para tudo; respostas HTML ganham também a restrição de scripts abaixo. */
export const CSP_BASE = "object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'";
/** Só scripts de arquivo do próprio servidor; nenhum handler inline. */
export const CSP_SCRIPTS = "script-src 'self'; script-src-attr 'none'";
/** CSP das páginas HTML do servidor que não definem política própria. */
export const CSP_HTML = `${CSP_SCRIPTS}; ${CSP_BASE}`;
/** Páginas estáticas que ainda têm script inline e são de outra frente (ficam só com a CSP de base). */
export const CSP_HTML_EXCECOES = new Set(['/ds-guia.html']);

const versao = (arq) => {
  try { return crypto.createHash('sha256').update(fs.readFileSync(path.resolve('public', arq))).digest('hex').slice(0, 10); } catch { return '1'; }
};
const V_IMPRIMIR = versao('imprimir.js');
const V_ACEITE = versao('aceite.js');
/** <script> do public/imprimir.js com cache-busting pelo conteúdo do arquivo. Pode aparecer mais de uma vez na página. */
export const SCRIPT_IMPRIMIR = `<script src="/imprimir.js?v=${V_IMPRIMIR}" defer></script>`;
export const SCRIPT_ACEITE = `<script src="/aceite.js?v=${V_ACEITE}" defer></script>`;
/** Botão "Imprimir" sem handler inline (o clique é tratado por public/imprimir.js, incluído junto). */
export const botaoImprimir = (rotulo = '🖨️ Imprimir / salvar PDF', attrs = '') => `<button type="button" data-imprimir${attrs ? ` ${attrs}` : ''}>${rotulo}</button>${SCRIPT_IMPRIMIR}`;

/**
 * Middleware: toda resposta text/html que ainda carrega a CSP de base passa a ter também a restrição de scripts.
 * Quem define uma política própria (painel, chat do site, documentos isolados) não é alterado.
 */
export function cspHtmlRigida(req, res, next) {
  if (CSP_HTML_EXCECOES.has(req.path)) return next();
  const writeHead = res.writeHead;
  res.writeHead = function (...args) {
    try {
      const tipo = String(res.getHeader('Content-Type') || '');
      if (/^text\/html/i.test(tipo) && res.getHeader('Content-Security-Policy') === CSP_BASE) res.setHeader('Content-Security-Policy', CSP_HTML);
    } catch { /* cabeçalhos já enviados */ }
    return writeHead.apply(this, args);
  };
  next();
}

/**
 * 147: CSP do painel (/ e /index.html). Além dos scripts (144), restringe:
 *  - connect-src: o próprio servidor (fetch /api e o socket.io, que roda no mesmo host — ws/wss do host do pedido
 *    entram explícitos porque Safari antigo não casa 'self' com WebSocket);
 *  - img-src: o servidor, data: (QR do 2FA, gráficos), blob: (miniaturas antes do envio) e https: — desde a 148 a foto
 *    do modelo de veículo do Comercial é ENVIADA como arquivo (src/lion/modelo-foto.js), mas os modelos que já tinham
 *    um ENDEREÇO de imagem digitado (de qualquer site) continuam mostrando essa foto; é a única dependência de imagem
 *    externa que sobrou. Quando nenhum modelo tiver "foto por endereço", tire o https: (ver docs/SEGURANCA.md);
 *  - media-src: áudio/vídeo do WhatsApp servidos por /media (e blob: das prévias);
 *  - font-src: só do servidor/data: (o painel usa fontes do sistema); style-src: arquivos do servidor + inline
 *    (a tela inteira usa style="…" — ficar sem 'unsafe-inline' em estilo exigiria reescrever o painel; ver docs).
 * frame-src fica livre (sem default-src): o e-mail abre num <iframe sandbox> do próprio servidor.
 */
export function cspPainel(host) {
  const h = /^[a-z0-9.-]+(:\d{1,5})?$/i.test(String(host || '')) ? String(host) : '';
  const ws = h ? ` ws://${h} wss://${h}` : '';
  return [
    CSP_SCRIPTS,
    `connect-src 'self'${ws}`,
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: data:",
    "font-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    "worker-src 'self'",
    "manifest-src 'self'",
    CSP_BASE,
  ].join('; ');
}
