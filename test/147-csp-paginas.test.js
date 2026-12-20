// Frente 147 (SAL SECURITY + formulários r3):
// (1) páginas HTML geradas pelo servidor (impressão, 2ª via, fatura/recibo público, contrato/aditivo e aceite, jurídico,
//     etiquetas, relatório LGPD, chat do site) sem script nem handler inline, com CSP rígida de scripts;
// (2) CSP do painel também restringe connect/img/media/font/style;
// (3) formulários restantes (RH: documento e afastamento; Jurídico: parte, prazo, audiência e documento; Compras: emitir e
//     receber pedido) no padrão .ds-form/.ds-field com window.fc.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { subir } from './e2e-servidor.js';
import { CSP_BASE, CSP_HTML, cspPainel, cspHtmlRigida, botaoImprimir, SCRIPT_IMPRIMIR } from '../src/core/csp.js';

const SRC = path.resolve('src');
const arquivosSrc = (dir = SRC) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? arquivosSrc(path.join(dir, d.name)) : d.name.endsWith('.js') ? [path.join(dir, d.name)] : []));
const scr = (csp) => (csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src ')) || '');

test('147: nenhum handler inline (onclick=…) nem <script> inline sem nonce no HTML que o servidor monta', () => {
  const achados = [];
  const handler = /<[a-z][^<>]*?\son[a-z]+\s*=\s*\\?["'`$]/i; // atributo on* numa tag montada em texto
  const scriptInline = /<script(?![^>]*\b(src|nonce)=)[^>]*>/i; // <script> sem src= e sem nonce=
  for (const f of arquivosSrc()) {
    const rel = path.relative(process.cwd(), f);
    if (rel === path.join('src', 'email.js')) continue; // saneador de e-mail: só cita on*/script para removê-los
    fs.readFileSync(f, 'utf8').split('\n').forEach((l, i) => {
      if (/^\s*(\/\/|\/?\*)/.test(l)) return; // comentário
      if (handler.test(l) || scriptInline.test(l) || /javascript:/i.test(l.replace(/links javascript:/, ''))) achados.push(`${rel}:${i + 1}: ${l.trim().slice(0, 140)}`);
    });
  }
  assert.deepEqual(achados, [], `HTML do servidor com script/handler inline (use data-imprimir / public/imprimir.js):\n${achados.join('\n')}`);
  // nenhuma página do servidor volta a pedir 'unsafe-inline' em script
  const unsafe = arquivosSrc().filter((f) => /script-src[^"`;]*'unsafe-inline'/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(process.cwd(), f));
  assert.deepEqual(unsafe, [], `script-src 'unsafe-inline' em: ${unsafe.join(', ')}`);
});

test('147: botão Imprimir sem handler, script externo com cache-busting e CSPs montadas', () => {
  const b = botaoImprimir();
  assert.match(b, /^<button type="button" data-imprimir>🖨️ Imprimir \/ salvar PDF<\/button><script src="\/imprimir\.js\?v=[0-9a-f]{10}" defer><\/script>$/);
  assert.ok(!/onclick/i.test(b));
  assert.ok(b.endsWith(SCRIPT_IMPRIMIR));
  const js = fs.readFileSync(path.resolve('public/imprimir.js'), 'utf8');
  for (const s of ['data-imprimir', 'data-selecionar', 'data-copiar', 'window.print()', 'window.__salImprimir']) assert.ok(js.includes(s), `imprimir.js sem ${s}`);
  assert.equal(CSP_HTML, `script-src 'self'; script-src-attr 'none'; ${CSP_BASE}`);
  const p = cspPainel('sal.exemplo.com.br:3000');
  for (const d of ["script-src 'self'", "script-src-attr 'none'", "connect-src 'self' ws://sal.exemplo.com.br:3000 wss://sal.exemplo.com.br:3000", "img-src 'self' data: blob: https:",
    "media-src 'self' blob: data:", "font-src 'self' data:", "style-src 'self' 'unsafe-inline'", "object-src 'none'", "frame-ancestors 'self'"]) assert.ok(p.includes(d), `painel sem ${d}: ${p}`);
  assert.ok(!scr(p).includes('unsafe'), p);
  // Host forjado não entra na política
  const forjado = cspPainel("evil.com; script-src *");
  assert.ok(!forjado.includes('evil.com'), forjado);
  assert.match(forjado, /connect-src 'self'; /);
});

test('147: cspHtmlRigida só troca a CSP de base em respostas HTML', () => {
  const resp = (tipo, csp) => {
    const h = { 'content-type': tipo, 'content-security-policy': csp };
    return { h, getHeader: (k) => h[k.toLowerCase()], setHeader: (k, v) => { h[k.toLowerCase()] = v; }, writeHead() { return this; } };
  };
  const roda = (pathReq, tipo, csp) => { const r = resp(tipo, csp); cspHtmlRigida({ path: pathReq }, r, () => {}); r.writeHead(200); return r.h['content-security-policy']; };
  assert.equal(roda('/x', 'text/html; charset=utf-8', CSP_BASE), CSP_HTML);
  assert.equal(roda('/x', 'application/json', CSP_BASE), CSP_BASE, 'JSON não muda');
  assert.equal(roda('/x', 'application/pdf', CSP_BASE), CSP_BASE, 'PDF não muda');
  assert.equal(roda('/x', 'text/html', "default-src 'none'; sandbox"), "default-src 'none'; sandbox", 'política própria fica');
  assert.equal(roda('/ds-guia.html', 'text/html', CSP_BASE), CSP_BASE, 'guia (outra frente) fica com a de base');
});

test('147: formulários longos restantes no padrão .ds-form com window.fc', () => {
  const read = (f) => fs.readFileSync(path.resolve('public', f), 'utf8');
  const casos = [
    ['rh.js', 'data-rh-form="doc"', "FC('Tipo'", 'data-rh-msg'],
    ['rh.js', 'data-rh-form="afast"', "FC('Início'", 'data-rh-msg'],
    ['juridico.js', 'data-jur-form="parte"', "FC('Papel'", 'data-jur-msg'],
    ['juridico.js', 'data-jur-form="prazo"', "FC('Vencimento'", 'data-jur-msg'],
    ['juridico.js', 'data-jur-form="audiencia"', "FC('Data'", 'data-jur-msg'],
    ['juridico.js', 'data-jur-form="documento"', "FC('Arquivo (PDF/imagem)'", 'data-jur-msg'],
    ['compras.js', 'data-ce-form="emitir"', "FC('Data do pedido'", 'data-ce-msg'],
    ['compras.js', 'data-ce-form="receber"', "FC('Local de estoque'", 'data-ce-msg'],
  ];
  for (const [f, marca, campo, msg] of casos) {
    const src = read(f);
    const ini = src.lastIndexOf('<form', src.indexOf(marca));
    assert.ok(src.indexOf(marca) > 0 && ini > 0, `${f}: ${marca}`);
    const bloco = src.slice(ini, src.indexOf('</form>', ini));
    assert.ok(!/class="[^"]*rep-filters/.test(bloco), `${f} ${marca}: ainda usa rep-filters`);
    assert.ok(bloco.includes('fc-form') && bloco.includes('novalidate') && bloco.includes('class="ds-form"'), `${f} ${marca}: sem .fc-form/.ds-form`);
    assert.ok(bloco.includes(campo) && /obrigatorio: true/.test(bloco), `${f} ${marca}: campo obrigatório não marcado`);
    assert.ok(bloco.includes('ds-form-actions') && bloco.includes(msg) && bloco.includes('>Cancelar</button>'), `${f} ${marca}: rodapé Cancelar/Salvar`);
  }
  for (const [f, re] of [['rh.js', /window\.fc\.validar\(f\)[\s\S]{0,400}window\.fc\.erroServidor\(f, err/], ['juridico.js', /window\.fc\.validar\(f\)[\s\S]{0,300}window\.fc\.erroServidor\(f, err/], ['compras.js', /window\.fc\.erroServidor\(f, err[\s\S]{0,200}window\.fc\.validar\(f\)/]]) {
    assert.match(read(f), re, `${f}: valida antes e liga o erro do servidor ao campo`);
  }
  assert.ok(read('ds.js').includes("form.addEventListener('reset'"), 'Cancelar (reset) limpa os erros'); // 145: o helper foi para o ds.js (dsFormLigar)
});

// ------------------------------------------------------------------ servidor de verdade
const S = await subir('csp147');
after(() => S.stop());

test('147: painel com connect/img/style restritos; ajuda com scripts restritos; arquivos de script servidos', async () => {
  const r = await fetch(`${S.base}/`);
  const csp = r.headers.get('content-security-policy');
  const host = new URL(S.base).host;
  assert.ok(csp.includes(`connect-src 'self' ws://${host} wss://${host}`), csp);
  assert.ok(csp.includes("img-src 'self' data: blob: https:") && csp.includes("style-src 'self' 'unsafe-inline'"), csp);
  assert.ok(!scr(csp).includes('unsafe'), csp);
  const a = await fetch(`${S.base}/ajuda.html`);
  assert.equal(a.headers.get('content-security-policy'), CSP_HTML);
  for (const f of ['/imprimir.js', '/aceite.js']) {
    const j = await fetch(S.base + f);
    assert.equal(j.status, 200, f);
    assert.match(j.headers.get('content-type'), /javascript/);
  }
  const api = await fetch(`${S.base}/api/me`);
  assert.equal(api.headers.get('content-security-policy'), CSP_BASE, 'JSON fica com a de base');
});

test('147: fatura impressa, link público da fatura e contrato público com CSP rígida e botão sem onclick', async () => {
  S.user('fat147', { role: 'admin' });
  const c = await S.login('fat147');
  const f = await S.post('/api/faturamento/faturas', { customer_doc: '529.982.247-25', customer_name: 'Cliente 147', due_date: '2099-12-31', items: [{ description: 'Diária', qty: 1, unit: '100,00' }] }, c);
  assert.equal(f.status, 200, JSON.stringify(f.body));
  const imp = await fetch(`${S.base}/api/faturamento/faturas/${f.body.id}/imprimir`, { headers: { cookie: c } });
  assert.equal(imp.status, 200);
  assert.equal(imp.headers.get('content-security-policy'), CSP_HTML);
  const html = await imp.text();
  assert.match(html, /<button type="button" data-imprimir>/);
  assert.match(html, /<script src="\/imprimir\.js\?v=[0-9a-f]+" defer><\/script>/);
  assert.ok(!/\son[a-z]+=/i.test(html), 'sem handler inline');
  // link público (o token só existe na mensagem; no banco fica o hash)
  const token = crypto.randomBytes(24).toString('base64url');
  const d = S.dbx();
  try {
    d.prepare('INSERT INTO invoice_links (company_id, invoice_id, token_hash, expires_at, created_by, created_at) VALUES (1, ?, ?, ?, 1, ?)')
      .run(f.body.id, crypto.createHash('sha256').update(`fatura-link:${token}`).digest('hex'), Math.floor(Date.now() / 1000) + 86400, Math.floor(Date.now() / 1000));
  } finally { d.close(); }
  const pub = await fetch(`${S.base}/api/faturamento/publica/${token}`);
  assert.equal(pub.status, 200);
  const cspPub = pub.headers.get('content-security-policy');
  assert.match(cspPub, /script-src 'self'; script-src-attr 'none'/);
  assert.ok(!cspPub.includes('unsafe-inline\'; img') && !scr(cspPub).includes('unsafe'), cspPub);
  const hp = await pub.text();
  assert.ok(hp.includes('data-imprimir') && !/\son[a-z]+=/i.test(hp));
  // contrato e aditivo públicos (link inválido também é página HTML do servidor)
  for (const u of ['/contrato/abc', '/aditivo/abc']) {
    const r = await fetch(S.base + u);
    assert.equal(r.status, 404);
    assert.equal(r.headers.get('content-security-policy'), CSP_HTML, u);
  }
});

test('147: chat do site com script por nonce (sem unsafe-inline em script)', async () => {
  const r = await fetch(`${S.base}/webchat`);
  assert.equal(r.status, 200);
  const csp = r.headers.get('content-security-policy');
  const nonce = (csp.match(/'nonce-([^']+)'/) || [])[1];
  assert.ok(nonce, csp);
  assert.ok(!scr(csp).includes('unsafe-inline'), csp);
  assert.match(csp, /script-src-attr 'none'/);
  const html = await r.text();
  assert.ok(html.includes(`<script nonce="${nonce}">`));
  const r2 = await fetch(`${S.base}/webchat`);
  assert.notEqual((r2.headers.get('content-security-policy').match(/'nonce-([^']+)'/) || [])[1], nonce, 'nonce novo a cada página');
});
