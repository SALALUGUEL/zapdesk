// Frente 191 (P-187g) — teste de tela do despachante de abas de 🗂️ Cadastros LOCAVIA (public/locavia-186.js).
// O defeito que este teste teria pego: a frente 187 passou a entregar a ÁREA da aba a todas as abas; as abas próprias
// do módulo usam o 1º parâmetro como filtro/tabela, e a aba Tabelas pediu ao servidor a tabela "[object …]" (404).
// Regra: aba própria é chamada SEM argumento; aba acrescentada por window.lv186.addTab recebe a área (e só ela).
// Roda os dois arquivos de tela de verdade, com um DOM simulado mínimo (sem dependência nova). Rodar: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SRC186 = fs.readFileSync(new URL('../public/locavia-186.js', import.meta.url), 'utf8');
const SRC187 = fs.readFileSync(new URL('../public/locavia-187.js', import.meta.url), 'utf8');

// dado "universal" devolvido pela API simulada: qualquer campo existe, é lista vazia e vira '' dentro de texto
const U = new Proxy(() => {}, {
  get(_t, k) {
    if (k === Symbol.toPrimitive) return () => '';
    if (k === Symbol.iterator) return function* vazio() { /* lista vazia */ };
    if (k === 'then' || k === 'toJSON') return undefined;
    if (k === 'length') return 0;
    return U;
  },
  apply: () => U,
  ownKeys: () => [],
  has: () => true,
});

// o /meta de verdade traz a data de hoje em texto (uma aba monta um período a partir dela)
const META = new Proxy({ today: '2026-12-22' }, { get: (t, k) => (k in t ? t[k] : k === 'then' ? undefined : U) });

class El {
  constructor(tag = 'div') { this.tag = tag; this.dataset = {}; this.attrs = {}; this.children = []; this.style = {}; this.innerHTML = ''; this.textContent = ''; this.value = ''; this.open = false;
    this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false }; }
  toString() { return '[object ElementoDeTela]'; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  hasAttribute(k) { return k in this.attrs; }
  appendChild(c) { this.children.push(c); return c; }
  addEventListener() {} insertAdjacentHTML() {} scrollIntoView() {} remove() {} focus() {}
  showModal() { this.open = true; } close() { this.open = false; }
  closest() { return null; }
  // 224 (P-223b): cada abertura de aba troca a área de desenho por uma nova (cloneNode + replaceWith)
  cloneNode() { const n = new El(this.tag); n.dono = this.dono; return n; }
  replaceWith(n) { if (this.dono) this.dono.corpo = n; }
  get isConnected() { return !!this.dono && this.dono.corpo === this; }
  querySelector(sel) {
    if (this.tag === 'dialog') {
      if (sel === '#lv186Body') { if (!this.corpo) { this.corpo = new El(); this.corpo.dono = this; } return this.corpo; }
      if (sel === '.ds-tabs') return (this.nav ||= new El('nav'));
      if (sel === '#lv191TabSel') return (this.seletor ||= new El('select'));
    }
    return new El(); // qualquer outro elemento "existe", para os .onclick/.onsubmit das telas
  }
  querySelectorAll(sel) { return this.tag === 'dialog' && sel === '[data-lv186tab]' ? (this.nav?.children || []) : []; }
}

/** Carrega locavia-186.js (o texto dado) e locavia-187.js num ambiente simulado e devolve o que aconteceu. */
function tela(src186) {
  const pedidos = []; const erros = []; const chamadas = []; const adiados = [];
  let dlg = null;
  const base = {
    document: { getElementById: (id) => (id === 'btnLv186' ? new El('button') : null), createElement: (tag) => { const el = new El(tag); if (tag === 'dialog') dlg = el; return el; }, body: new El('body'), addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] },
    api: (url) => { pedidos.push(String(url)); return Promise.resolve(String(url).endsWith('/meta') ? META : U); },
    esc: (v) => String(v ?? ''),
    dsError: (_el, x) => { erros.push(x); },
    setTimeout: (fn, ms) => { if (!ms) adiados.push(fn); return 0; }, clearTimeout: () => {}, // só o que foi adiado "para já" roda (o registro das abas da 187)
    MutationObserver: class { observe() {} },
    console,
  };
  base.window = base;
  const amb = new Proxy(base, {
    has: () => true,
    get: (t, k) => (k === Symbol.unscopables ? undefined : k in t ? t[k] : k in globalThis ? globalThis[k] : U),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  const rodar = (src) => new Function('amb', `with (amb) { ${src}\n }`)(amb); // eslint-disable-line no-new-func
  rodar(src186);
  assert.ok(base.lv186, 'public/locavia-186.js expõe window.lv186');
  const addTab = base.lv186.addTab;
  base.lv186.addTab = (k, rotulo, fn) => addTab(k, rotulo, (...args) => { chamadas.push({ k, args }); return fn(...args); });
  rodar(SRC187);
  for (const fn of adiados.splice(0)) fn();
  return { base, pedidos, erros, chamadas, dlg: () => dlg };
}
const assentar = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
const proprias = () => { const m = /const propria = \{([^}]+)\}\[tab\]/.exec(SRC186); assert.ok(m, 'achei o mapa das abas próprias em go()'); return m[1].split(',').map((p) => p.split(':')[0].trim()); };
const sujo = (s) => /\[object |ElementoDeTela|undefined/.test(s);

test('191 Cadastros LOCAVIA: aba própria é chamada sem argumento — nenhum pedido ao servidor leva o elemento da tela (defeito da aba Tabelas)', async () => {
  const t = tela(SRC186);
  const keys = proprias();
  assert.deepEqual(keys, ['resv', 'pes', 'mul', 'fro', 'com', 'imp', 'tab'], 'as 7 abas próprias do módulo');
  for (const k of keys) {
    t.pedidos.length = 0; t.erros.length = 0;
    await t.base.lv186.go(k); await assentar();
    assert.ok(t.pedidos.some((u) => !u.endsWith('/meta')), `a aba ${k} buscou os dados dela: ${t.pedidos.join(' ')}`);
    assert.deepEqual(t.pedidos.filter(sujo), [], `aba ${k}: endereço pedido com o elemento da tela no lugar do filtro`);
    assert.equal(t.erros.length, 0, `aba ${k} desenhou sem erro: ${t.erros.map((x) => x?.message).join('; ')}`);
  }
  // a aba Tabelas abre na tabela padrão
  t.pedidos.length = 0; await t.base.lv186.go('tab'); await assentar();
  assert.ok(t.pedidos.includes('/api/locavia-186/tabelas/origem_reserva'), t.pedidos.join(' '));
});

test('191 Cadastros LOCAVIA: aba acrescentada por lv186.addTab recebe a área da aba (e só ela)', async () => {
  const t = tela(SRC186);
  const extras = t.dlg().nav.children.map((b) => b.dataset.lv186tab);
  assert.ok(extras.length >= 8, `as abas da frente 187 entraram pelo addTab: ${extras.join(',')}`);
  assert.equal(new Set(extras).size, extras.length, 'sem aba repetida');
  for (const k of extras) assert.ok(!proprias().includes(k), `chave ${k} não repete uma aba própria`);
  for (const k of extras) {
    t.chamadas.length = 0; t.pedidos.length = 0; t.erros.length = 0;
    await t.base.lv186.go(k); await assentar();
    assert.equal(t.chamadas.length, 1, `aba ${k} chamada uma vez`);
    assert.equal(t.chamadas[0].k, k);
    assert.equal(t.chamadas[0].args.length, 1, `aba ${k}: só a área como argumento`);
    assert.equal(t.chamadas[0].args[0], t.base.lv186.body(), `aba ${k} recebe a área (#lv186Body) — a que está na tela agora (224: cada abertura tem a sua)`);
    assert.deepEqual(t.pedidos.filter(sujo), [], `aba ${k}: endereço pedido com o elemento da tela`);
    assert.equal(t.erros.length, 0, `aba ${k} desenhou sem erro: ${t.erros.map((x) => x?.stack).join('; ')}`);
  }
  // uma aba nova qualquer também recebe a área
  let recebeu = null;
  t.base.lv186.addTab('nova191', 'Aba de teste', (...a) => { recebeu = a; });
  await t.base.lv186.go('nova191'); await assentar();
  assert.equal(recebeu?.[0], t.base.lv186.body());
});

test('191 Cadastros LOCAVIA: este teste pega o defeito — com o despachante entregando a área às abas próprias, a aba Tabelas pede uma tabela que não existe', async () => {
  const comDefeito = SRC186.replace('propria ? propria() : EXT[tab](area)', 'propria ? propria(area) : EXT[tab](area)');
  assert.notEqual(comDefeito, SRC186, 'o trecho do despachante foi encontrado');
  const t = tela(comDefeito);
  await t.base.lv186.go('tab'); await assentar();
  assert.ok(t.pedidos.some(sujo), `com o defeito, o pedido sai errado: ${t.pedidos.join(' ')}`);
  assert.ok(!t.pedidos.includes('/api/locavia-186/tabelas/origem_reserva'));
});

test('191 Cadastros LOCAVIA: o seletor de aba do celular acompanha a barra (toda aba tem a sua opção)', () => {
  const t = tela(SRC186);
  const d = t.dlg();
  const naBarra = d.nav.children.map((b) => b.dataset.lv186tab);
  const noSeletor = d.seletor.children.map((o) => o.value);
  assert.deepEqual(noSeletor, naBarra, 'cada aba acrescentada entra também no seletor');
  const fixas = [...d.innerHTML.matchAll(/<option value="(\w+)">/g)].map((m) => m[1]);
  assert.deepEqual(fixas, proprias(), 'as abas próprias estão no seletor');
});
