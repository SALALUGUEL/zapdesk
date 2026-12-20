// Frente 144 (SECURITY + UX acabamento):
// (1) CSP rígida de scripts no painel — nenhum handler inline (onclick= etc.), <script> inline, javascript:, eval ou
//     document.write nos arquivos do painel; o servidor manda script-src 'self' sem 'unsafe-inline' só na página do painel;
// (2) lista de Lançamentos do Financeiro montada direto no padrão (sem adaptação posterior em caixa.js);
// (3) formulários longos (RH, Jurídico, Frota, Compras) em .ds-form/.ds-field com obrigatórios e erro por campo;
// (4) /api/portal/meta não expõe SMTP nem a conta/pastas do Dropbox fora do administrador da empresa principal.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { subir } from './e2e-servidor.js';

const PUB = path.resolve('public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');
// arquivos que rodam dentro do painel (index.html carrega todos os public/*.js, menos o service worker)
const PAINEL_JS = fs.readdirSync(PUB).filter((f) => f.endsWith('.js') && f !== 'sw.js');

test('144: nenhum handler inline (onclick=, onerror=, onsubmit=…) nos arquivos do painel', () => {
  const achados = [];
  const re = /<[a-z][^<>]*?\son[a-z]+\s*=/gi; // atributo on* dentro de uma tag montada em texto
  const attr = /\son[a-z]+=\\?["'`$]/gi; // on*=" / on*=' / on*=${ em template
  for (const f of [...PAINEL_JS, 'index.html']) {
    read(f).split('\n').forEach((l, i) => {
      if (/^\s*(\/\/|\*)/.test(l)) return; // comentário
      if (re.test(l) || attr.test(l)) achados.push(`${f}:${i + 1}: ${l.trim().slice(0, 120)}`);
      re.lastIndex = 0; attr.lastIndex = 0;
    });
  }
  assert.deepEqual(achados, [], `Handler inline barrado pela CSP do painel (use addEventListener / el.onclick = …):\n${achados.join('\n')}`);
});

test('144: sem <script> inline, javascript:, eval, new Function, setTimeout com texto nem document.write no painel', () => {
  const html = read('index.html');
  const inline = [...html.matchAll(/<script\b([^>]*)>/gi)].filter((m) => !/\bsrc=/.test(m[1]));
  assert.equal(inline.length, 0, 'index.html não pode ter <script> sem src');
  assert.ok(html.includes('<script src="/tema-inicial.js"></script>'), 'tema aplicado por arquivo antes de desenhar a tela');
  const proibido = [/javascript:/i, /\beval\s*\(/, /new Function\s*\(/, /set(Timeout|Interval)\(\s*['"`]/, /document\.write\s*\(/];
  const achados = [];
  for (const f of PAINEL_JS) {
    read(f).split('\n').forEach((l, i) => {
      if (/^\s*(\/\/|\*)/.test(l)) return;
      for (const re of proibido) if (re.test(l.replace(/\/\/ .*$/, ''))) achados.push(`${f}:${i + 1}: ${l.trim().slice(0, 100)}`);
    });
  }
  assert.deepEqual(achados, [], achados.join('\n'));
  for (const f of ['tema-inicial.js', 'form-campos.js', 'app.js', 'rh.js', 'juridico.js', 'compras.js', 'caixa.js', 'governanca.js', 'rh-gestao.js', 'fin-rotinas.js']) {
    execFileSync(process.execPath, ['--check', path.join(PUB, f)]);
  }
});

test('144: impressões do RH e da Governança pelo quadro oculto (printHtml), sem janela com document.write', () => {
  assert.match(read('governanca.js'), /printHtml\(`<!DOCTYPE html>/);
  assert.match(read('rh-gestao.js'), /printHtml\(`<!DOCTYPE html>/);
  assert.match(read('rh.js'), /printHtml\(html\);/);
  assert.match(read('app.js'), /function printHtml\(html\)/);
});

test('144: lista de Lançamentos montada direto no padrão; caixa.js não adapta mais #finCards/#finTable', () => {
  const app = read('app.js');
  const ini = app.indexOf('async function loadFin()'); const fim = app.indexOf("$('#finTable').addEventListener('click'", ini);
  const fn = app.slice(ini, fim);
  for (const s of ['ds-kpi-label', 'ds-kpi-value ds-num', 'fin-kpi-alert', 'window.dsBadge(', 'window.dsEmpty(', 'window.dsError(', 'class="ds-num"']) assert.ok(fn.includes(s), `loadFin sem ${s}`);
  assert.ok(!fn.includes('pt-card'), 'loadFin ainda monta .pt-card');
  const cx = read('caixa.js');
  assert.ok(!/watch: \[[^\]]*#fin(Cards|Table)/.test(cx), 'caixa.js ainda observa #finCards/#finTable');
  assert.ok(!cx.includes("TIPO = { 'Em aberto'"), 'sobrou a adaptação de situação em caixa.js');
  const html = read('index.html');
  assert.match(html, /<div class="ds-kpis" id="finCards"><\/div>/);
  assert.match(html, /<table class="ds-table" id="finTable"><\/table>/);
  // o id do formulário de recorrentes não colide mais com o cadastro de veículo
  assert.equal((html.match(/id="frForm"/g) || []).length, 1);
  assert.ok(!read('fin-rotinas.js').includes('id="frForm"'));
});

test('144: formulários longos em .ds-form/.ds-field com obrigatórios marcados e erro por campo', () => {
  // 145: a implementação foi para public/ds.js (dsForm*); window.fc continua como apelido que repassa
  const fc = read('ds.js');
  for (const s of ['window.fc = {', 'window.dsFormValidar = (form)', 'window.dsFormErroServidor = (form, err, msgEl)', 'ds-req', 'ds-field-error', "classList.add('invalid')", 'aria-invalid']) assert.ok(fc.includes(s), `ds.js sem ${s}`);
  const casos = [
    ['rh.js', 'rhEmpForm', "F('Nome completo'", 'data-rh-msg'],
    ['juridico.js', 'jurCaseForm', "F('Objeto / resumo'", 'data-jur-msg'],
    ['app.js', "$('#frForm').classList.add('fc-form')", "inp('plate', 'Placa'", 'data-fr-msg'],
    ['compras.js', 'ceReqForm', "F('O que precisa e por quê'", 'data-ce-msg'],
  ];
  for (const [f, id, campo, msg] of casos) {
    const src = read(f);
    const i = src.indexOf(id); assert.ok(i > 0, `${f}: ${id}`);
    const bloco = src.slice(i, i + 9000);
    assert.ok(bloco.includes('class="ds-form"'), `${f}: sem .ds-form`);
    assert.ok(bloco.includes(campo) && /obrigatorio: true/.test(bloco), `${f}: campo obrigatório não marcado`);
    assert.ok(!/class="rep-filters/.test(bloco.slice(0, bloco.indexOf('ds-form-actions'))), `${f}: ainda usa rep-filters no formulário`);
    assert.ok(bloco.includes('window.fc.validar(') && bloco.includes('window.fc.erroServidor('), `${f}: sem erro por campo`);
    assert.ok(bloco.includes(msg), `${f}: mensagem do rodapé`);
  }
  const html = read('index.html');
  assert.ok(html.indexOf('href="/css/formularios.css"') > html.indexOf('href="/css/ds.css"'), 'formularios.css depois do ds.css');
  assert.ok(html.indexOf('src="/form-campos.js"') < html.indexOf('src="/flow-editor.js"'), 'form-campos.js antes do flow-editor.js');
  const srv = fs.readFileSync(path.resolve('src/server.js'), 'utf8');
  for (const s of ['src="/tema-inicial.js?v=', 'src="/form-campos.js?v=', 'href="/css/formularios.css?v=']) assert.ok(srv.includes(s), `cache-busting ${s}`);
});

// ------------------------------------------------------------------ servidor de verdade
const S = await subir('csp144');
after(() => S.stop());

test('144: CSP rígida (script-src self, sem unsafe-inline) só na página do painel; ajuda, guia e impressões com a de base', async () => {
  for (const u of ['/', '/index.html']) {
    const r = await fetch(S.base + u);
    const csp = r.headers.get('content-security-policy');
    assert.equal(r.status, 200);
    assert.match(csp, /script-src 'self'(;|$)/, `${u}: ${csp}`);
    assert.match(csp, /script-src-attr 'none'/);
    const scr = csp.split(';').find((d) => d.trim().startsWith('script-src ')) || '';
    assert.ok(!scr.includes('unsafe-inline') && !csp.includes('unsafe-eval'), csp); // 147: estilo inline segue liberado (style-src)
    assert.match(csp, /object-src 'none'/); assert.match(csp, /frame-ancestors 'self'/);
    const html = await r.text();
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), 'página do painel sem <script> inline');
  }
  for (const u of ['/ajuda.html']) { // 145: /ds-guia.html passou a receber a CSP rígida (test/145-ux-r3.test.js)
    const r = await fetch(S.base + u);
    assert.equal(r.status, 200);
    const csp = r.headers.get('content-security-policy');
    if (u === '/ds-guia.html') assert.ok(!csp.includes('script-src'), `${u} não deve ganhar a CSP rígida: ${csp}`);
    else assert.match(csp, /script-src 'self'; script-src-attr 'none'/);
    assert.match(csp, /object-src 'none'/);
  }
  const t = await fetch(`${S.base}/tema-inicial.js`);
  assert.equal(t.status, 200);
  assert.match(await t.text(), /dataset\.theme = 'dark'/);
});

test('144: /api/portal/meta só mostra SMTP e Dropbox ao administrador da empresa principal', async () => {
  const d = S.dbx();
  try {
    for (const [k, v] of [['smtp_host', 'smtp.salteste.com.br'], ['smtp_user', 'envio@salteste.com.br'], ['smtp_from', 'envio@salteste.com.br'],
      ['portal_dbx_account', JSON.stringify({ name: 'Conta Dropbox Teste', email: 'dono@salteste.com.br' })], ['portal_dbx_refresh_token', 'x'], ['portal_docs_root', '/Pasta Secreta']]) {
      d.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);
    }
  } finally { d.close(); }
  S.empresa(2, 'Licenciada 144');
  S.user('adm144', { role: 'admin' });
  S.user('adm144b', { role: 'admin', company: 2 });
  S.user('atd144', { role: 'agent' });
  S.user('atd144b', { role: 'agent', company: 2 });
  const vaza = (b) => /smtp\.salteste|envio@salteste|Conta Dropbox Teste|dono@salteste|Pasta Secreta/.test(JSON.stringify(b));

  const adm = await S.login('adm144');
  const a = await S.get('/api/portal/meta', adm);
  assert.equal(a.status, 200);
  assert.equal(a.body.settings.mail.host, 'smtp.salteste.com.br', 'o administrador da principal continua vendo para configurar');
  assert.equal(a.body.settings.dbx_company.account.name, 'Conta Dropbox Teste');
  assert.equal(a.body.settings.pode_configurar, true);

  for (const u of ['adm144b', 'atd144', 'atd144b']) {
    const ck = await S.login(u);
    const r = await S.get('/api/portal/meta', ck);
    assert.equal(r.status, 200, `${u}: ${JSON.stringify(r.body)}`);
    assert.ok(!vaza(r.body), `${u} viu dado da instalação: ${JSON.stringify(r.body.settings)}`);
    assert.equal(r.body.settings.mail, undefined);
    assert.equal(r.body.settings.pode_configurar, false);
    assert.equal(r.body.settings.dbx_company.connected, true, 'só o "conectado" (sem conta nem chave)');
    assert.equal(r.body.settings.dbx_company.app_key, undefined);
    assert.equal(typeof r.body.settings.mail_ready, 'boolean');
    assert.equal(typeof r.body.settings.notify_whatsapp, 'boolean', 'o que a tela de solicitações usa continua vindo');
  }
  // e o administrador de outra empresa continua sem poder alterar (138)
  const b = await S.login('adm144b');
  assert.equal((await S.put('/api/portal/settings', { notify_whatsapp: true }, b)).status, 403);
});
