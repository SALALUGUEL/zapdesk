// Frente 145 (SAL UX/UI r3):
// (1) nenhum alert()/confirm()/prompt() nativo em public/*.js (fora o ds.js) — tudo pelos diálogos do padrão (ds.js);
// (2) tokens novos do design system (reserva, texto sobre cor, texto de situação no escuro) e a frota-r2.css sem cor local;
// (3) window.fc virou apelido das dsForm* do ds.js; (4) indicador de rolagem na faixa .ds-kpis.rolar;
// (5) /ds-guia.html sem script inline, com a CSP rígida do painel; (6) cxPrompt/cxEscolher só repassam para ds*.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { subir } from './e2e-servidor.js';

const PUB = path.resolve('public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');
const JS = fs.readdirSync(PUB).filter((f) => f.endsWith('.js'));

// Exceções justificadas (arquivo → motivo). Deve ficar vazia: o ds.js é o único lugar que monta diálogo.
const EXCECOES = {};

/** Chamadas nativas fora de comentário (linha que começa com //, /* ou *), sem pegar dsConfirm( nem obj.confirm(. */
function nativos(src) {
  const achados = [];
  src.split('\n').forEach((l, i) => {
    if (/^\s*(\/\/|\/\*|\*)/.test(l)) return;
    const sem = l.replace(/\s\/\/\s.*$/, ''); // comentário no fim da linha
    const re = /(?<![\w$.])(?:(?:window|self|globalThis)\.)?(alert|confirm|prompt)\s*\(/g;
    let m; while ((m = re.exec(sem))) achados.push(`${i + 1}: ${m[1]}( → ${l.trim().slice(0, 110)}`);
    if (/(?:window|self|globalThis)\.(alert|confirm|prompt)\b(?!\s*\()/.test(sem)) achados.push(`${i + 1}: referência a diálogo nativo → ${l.trim().slice(0, 110)}`);
  });
  return achados;
}

test('145: detector de diálogo nativo pega as formas comuns e ignora ds*/comentários', () => {
  assert.equal(nativos("if (!confirm('x')) return;").length, 1);
  assert.equal(nativos("  window.alert(err.message);").length, 1);
  assert.equal(nativos("const n = prompt('Nome?', '');").length, 1);
  assert.equal(nativos("const f = window.confirm;").length, 1);
  assert.equal(nativos("await dsConfirm({ texto: 'x' }); dsAlert('y'); dsPrompt({}); cxPrompt({});").length, 0);
  assert.equal(nativos("// confirm() antigo\n  /** prompt() */\n   * alert(1)").length, 0);
  assert.equal(nativos("const card = (n, label, alert) => n; opts.confirm(1);").length, 0);
});

test('145: nenhum alert/confirm/prompt nativo em public/*.js (fora o ds.js); lista de exceções vazia', () => {
  assert.deepEqual(Object.keys(EXCECOES), [], 'exceções devem ficar vazias');
  const todos = [];
  for (const f of JS) {
    if (f === 'ds.js' || EXCECOES[f]) continue;
    for (const a of nativos(read(f))) todos.push(`${f}:${a}`);
  }
  assert.deepEqual(todos, [], `Use dsToast/dsAlert/dsConfirm/dsPrompt/dsEscolher (public/ds.js), com await:\n${todos.join('\n')}`);
});

test('145: telas convertidas usam os diálogos do padrão (amostra) e os fluxos síncronos foram refeitos', () => {
  const app = read('app.js');
  assert.match(app, /async function action\(fn\) \{ try \{ await fn\(\); \} catch \(err\) \{ dsToast\(err\.message, 'danger'\); \} \}/);
  assert.match(app, /dsConfirm\(\{ titulo: 'Liberar permissão', texto: `Permitir que \$\{u\.name\}/);
  assert.match(app, /dsPrompt\(\{ titulo: 'Trocar senha', rotulo: 'Nova senha', tipo: 'password'/);
  assert.match(app, /dsEscolher\(\{ titulo: 'Fotos de quê\?'/);
  // link de download: segura o clique e só navega depois do "Baixar"
  assert.match(app, /\$\('#btnBkKeys'\)\.onclick = async \(e\) => \{[^]*?e\.preventDefault\(\);[^]*?if \(ok\) location\.href = \$\('#btnBkKeys'\)\.href;/);
  const fe = read('flow-editor.js');
  assert.match(fe, /async function fxClose\(\)/);
  assert.match(fe, /addEventListener\('cancel', \(e\) => \{ if \(fxDirty\(\)\) \{ e\.preventDefault\(\); fxClose\(\); \} \}\)/);
  assert.match(fe, /async function fxDelete\(id\)/);
  assert.match(read('orcamento.js'), /dsConfirm\(\{ titulo: 'Aprovar orçamento', confirmar: 'Aprovar'/);
  assert.match(read('atendimento-avancado.js'), /window\.atdCloseBody = async \(\) =>/);
  for (const f of ['app.js', 'flow-editor.js', 'atendimento-avancado.js', 'orcamento.js', 'bi.js', 'empresa-ativa.js', 'atendimento-pesquisa-canal.js', 'ds.js', 'form-campos.js', 'ds-guia.js']) {
    execFileSync(process.execPath, ['--check', path.join(PUB, f)]);
  }
});

test('145: cxPrompt / cxEscolher (nomes antigos) só repassam para dsPrompt / dsEscolher', () => {
  const cx = read('comercial-ux.js');
  assert.match(cx, /window\.cxPrompt = \(o = \{\}\) => window\.dsPrompt\(/);
  assert.match(cx, /window\.cxEscolher = \(o = \{\}\) => window\.dsEscolher\(/);
});

test('145: tokens novos no ds.css (claro e escuro) e frota-r2.css sem variáveis de cor locais', () => {
  const css = read('css/ds.css');
  const claro = css.slice(css.indexOf(':root {'), css.indexOf(':root[data-theme="dark"]'));
  const escuro = css.slice(css.indexOf(':root[data-theme="dark"]'), css.indexOf('/* ============================== 2.'));
  const toks = ['--ds-reserva', '--ds-reserva-ink', '--ds-reserva-bg', '--ds-on-color', '--ds-on-brand', '--ds-on-reserva', '--ds-on-info', '--ds-on-ok', '--ds-on-warn', '--ds-on-danger', '--ds-on-muted', '--ds-ok-txt', '--ds-warn-txt', '--ds-danger-txt', '--ds-info-txt'];
  for (const t of toks) {
    assert.match(claro, new RegExp(`${t}:`), `${t} no claro`);
    assert.match(escuro, new RegExp(`${t}:`), `${t} no escuro`);
  }
  // no escuro as cores cheias são claras: o texto sobre elas tem de ser escuro
  for (const t of ['--ds-on-info', '--ds-on-warn', '--ds-on-reserva']) assert.match(escuro, new RegExp(`${t}: #0d1420`));
  const r2 = read('css/frota-r2.css');
  assert.ok(!/--r2-(reserva|on-ev|ok-txt|warn-txt|danger-txt)/.test(r2), 'frota-r2.css ainda tem variável de cor local');
  for (const s of ['.r2-ev-reserva { background: var(--ds-reserva); }', '#frCal .r2-ev.r2-ev-reserva { color: var(--ds-on-reserva); }', '#frCal .r2-ev.r2-ev-uso { color: var(--ds-on-info); }', '#frCal .r2-ev.r2-ev-manut { color: var(--ds-on-warn); }', 'color: var(--ds-ok-txt)', 'color: var(--ds-danger-txt)', 'border-left-color: var(--ds-reserva)']) assert.ok(r2.includes(s), `frota-r2.css sem ${s}`);
});

// contraste WCAG dos pares novos (valores do próprio ds.css)
const hex6 = (h) => (h.length === 4 ? `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}` : h);
const lum = (h0) => { const h = hex6(h0); const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const contraste = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
test('145: pares novos com contraste AA (texto sobre barra e texto de situação no escuro)', () => {
  const css = read('css/ds.css');
  const bloco = (ini, fim) => css.slice(css.indexOf(ini), css.indexOf(fim));
  const val = (b, t) => { const m = b.match(new RegExp(`${t}: (#[0-9a-f]{6}|#[0-9a-f]{3})\\b`)); assert.ok(m, `${t} sem valor hexadecimal`); return m[1]; };
  const claro = bloco(':root {', ':root[data-theme="dark"]');
  const escuro = bloco(':root[data-theme="dark"]', '/* ============================== 2.');
  const painelEscuro = '#172131'; // --panel do escuro (style.css)
  assert.ok(contraste(val(claro, '--ds-on-reserva'), val(claro, '--ds-reserva')) >= 4.5);
  assert.ok(contraste(val(escuro, '--ds-on-reserva'), val(escuro, '--ds-reserva')) >= 4.5);
  assert.ok(contraste(val(escuro, '--ds-on-info'), val(escuro, '--info')) >= 4.5);
  assert.ok(contraste(val(escuro, '--ds-on-warn'), val(escuro, '--warn')) >= 4.5);
  assert.ok(contraste(val(claro, '--ds-on-warn'), val(claro, '--warn')) >= 4.5);
  for (const t of ['--ds-ok-txt', '--ds-warn-txt', '--ds-danger-txt', '--ds-info-txt', '--ds-reserva-ink']) assert.ok(contraste(val(escuro, t), painelEscuro) >= 4.5, `${t} no escuro`);
});

test('145: faixa .ds-kpis.rolar com indicador de rolagem (degradê na borda) ligado pelo ds.js', () => {
  const css = read('css/ds.css');
  assert.match(css, /\.ds-kpis\.rolar\.mais-dir \{ -webkit-mask-image: linear-gradient\(to right/);
  assert.match(css, /\.ds-kpis\.rolar\.mais-esq \{ -webkit-mask-image: linear-gradient\(to left/);
  const ds = read('ds.js');
  assert.ok(ds.includes("el.classList.toggle('mais-dir'") && ds.includes("el.classList.toggle('mais-esq'"));
  assert.ok(ds.includes("document.getElementsByClassName('rolar')"));
});

// ds.js num "navegador" mínimo: só o necessário para as dsForm* e o apelido window.fc
function carregarDs() {
  const ctx = { window: {}, requestAnimationFrame: (f) => f(), MutationObserver: class { observe() {} }, document: { body: null, addEventListener() {}, getElementsByClassName: () => [], querySelector: () => null }, Intl, Date, Math, String, Number, RegExp, isNaN };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('ds.js'), ctx);
  vm.runInContext(read('form-campos.js'), ctx);
  return ctx;
}
test('145: dsForm* no ds.js e window.fc como apelido que repassa', () => {
  const w = carregarDs();
  for (const f of ['dsFormCampo', 'dsFormSecao', 'dsFormValidar', 'dsFormErroServidor', 'dsFormLigar']) assert.equal(typeof w[f], 'function', f);
  for (const f of ['campo', 'secao', 'validar', 'erroServidor', 'ligar']) assert.equal(typeof w.fc[f], 'function', `fc.${f}`);
  const html = w.fc.campo('Placa', '<input name="plate" required>', { obrigatorio: true, dica: 'ex.: ABC1D23', cheio: true, chave: 'placa' });
  assert.equal(html, w.dsFormCampo('Placa', '<input name="plate" required>', { obrigatorio: true, dica: 'ex.: ABC1D23', cheio: true, chave: 'placa' }));
  assert.match(html, /^<label class="ds-field ds-full" data-fc-chave="placa"><span class="ds-req">Placa<\/span><input name="plate" required><span class="ds-hint">ex\.: ABC1D23<\/span><span class="ds-field-error"><\/span><\/label>$/);
  assert.match(w.fc.secao('Documentos', 'CNH e RG'), /<h4 class="ds-section-title">Documentos<\/h4><p class="ds-hint">CNH e RG<\/p>/);
  // validar repassa o formulário
  let visto = null; w.dsFormValidar = (f) => { visto = f; return true; };
  assert.equal(w.fc.validar('F'), true); assert.equal(visto, 'F');
  // form-campos.js não sobrescreve o apelido quando o ds.js já carregou
  assert.ok(!read('form-campos.js').includes('function marcar('), 'form-campos.js ficou só com o apelido');
});

test('145: dsPrompt aceita password/tel/email e "selecionar"', () => {
  const ds = read('ds.js');
  assert.match(ds, /const TIPOS_PROMPT = \{ number: 'number', date: 'date', password: 'password', tel: 'tel', email: 'email', text: 'text' \}/);
  assert.ok(ds.includes('if (o.selecionar) v.select();'));
});

test('145: /ds-guia.html sem <script> inline nem handler on*=; script em /ds-guia.js', () => {
  const html = read('ds-guia.html');
  const inline = [...html.matchAll(/<script\b([^>]*)>/gi)].filter((m) => !/\bsrc=/.test(m[1]));
  assert.equal(inline.length, 0, 'ds-guia.html com <script> inline');
  assert.ok(!/\son[a-z]+\s*=/i.test(html.replace(/<!--[\s\S]*?-->/g, '')), 'ds-guia.html com handler inline');
  assert.ok(html.indexOf('src="/ds-guia.js"') < html.indexOf('</head>'), 'ds-guia.js no <head> (tema sem piscar)');
  const js = read('ds-guia.js');
  assert.ok(js.includes("document.addEventListener('DOMContentLoaded'") && js.includes('dsFormValidar(form)'));
});

const S = await subir('ux145');
after(() => S.stop());

test('145: servidor manda a CSP rígida do painel em /ds-guia.html e serve /ds-guia.js', async () => {
  const r = await fetch(`${S.base}/ds-guia.html`);
  assert.equal(r.status, 200);
  const csp = r.headers.get('content-security-policy');
  assert.match(csp, /script-src 'self'(;|$)/, csp);
  assert.match(csp, /script-src-attr 'none'/);
  // 147: a CSP do painel libera style inline; scripts continuam sem unsafe-inline
  assert.ok(!/script-src[^;]*unsafe-inline/.test(csp), csp);
  const html = await r.text();
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html));
  const j = await fetch(`${S.base}/ds-guia.js`);
  assert.equal(j.status, 200);
  assert.match(await j.text(), /DOMContentLoaded/);
  // 147: a ajuda (sem script) também passou a ter script-src 'self'
  const a = await fetch(`${S.base}/ajuda.html`);
  assert.match(a.headers.get('content-security-policy'), /script-src 'self'/);
});
