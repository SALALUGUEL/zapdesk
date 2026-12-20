// Frente 131 — funções puras do gráfico SVG (public/ds-chart.js): escala, ticks, formatação pt-BR, pilhas, arcos,
// cabeçalho de critérios e CSV. Rodam em node, sem DOM (o arquivo do navegador é avaliado num contexto isolado).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const code = fs.readFileSync(new URL('../public/ds-chart.js', import.meta.url), 'utf8');
const ctx = { window: {} };
vm.runInNewContext(code, ctx);
const L = ctx.window.dsChartLib;
const nbsp = (s) => s.replace(/\u00a0/g, ' ');
// arrays criados no outro contexto (vm) não são reference-equal aos daqui: compara pelo conteúdo
const plain = (v) => JSON.parse(JSON.stringify(v));

test('sem DOM só exporta as funções puras', () => {
  assert.ok(L);
  assert.equal(ctx.window.dsChart, undefined);
});

test('fmt: R$, %, inteiros e abreviação do eixo', () => {
  assert.equal(nbsp(L.fmt(123456, 'brl')), 'R$ 1.234,56');
  assert.equal(nbsp(L.fmt(-5000, 'brl')), '-R$ 50,00');
  assert.equal(nbsp(L.fmt(1234.5, 'reais')), 'R$ 1.234,50');
  assert.equal(L.fmt(12.345, 'pct'), '12,3%');
  assert.equal(L.fmt(0.5, 'fracao'), '50%');
  assert.equal(L.fmt(1234567, 'int'), '1.234.567');
  assert.equal(L.fmt(null, 'brl'), '—');
  assert.equal(L.fmt('', 'int'), '—');
  assert.equal(nbsp(L.fmt(250000000, 'brl', true)), 'R$ 2,5 mi');
  assert.equal(nbsp(L.fmt(120000, 'brl', true)), 'R$ 1,2 mil');
  assert.equal(L.fmt(950, 'int', true), '950');
  assert.equal(L.abrev(-1500), '-1,5 mil');
  assert.equal(L.abrev(3.2e9), '3,2 bi');
});

test('niceTicks: passos 1-2-2,5-5, inclui o zero e cobre o domínio', () => {
  const a = L.niceTicks(0, 97);
  assert.equal(a.min, 0); assert.ok(a.max >= 97); assert.equal(a.step, 20);
  assert.deepEqual(plain(a.ticks), [0, 20, 40, 60, 80, 100]);
  const b = L.niceTicks(-30, 70);
  assert.ok(b.min <= -30 && b.max >= 70); assert.ok(b.ticks.includes(0));
  const c = L.niceTicks(5, 5); // tudo igual: não divide por zero
  assert.ok(c.max > c.min);
  const d = L.niceTicks(0, 0);
  assert.deepEqual([d.min, d.max > 0], [0, true]);
  const e = L.niceTicks(1000, 2400); // positivo começa no zero
  assert.equal(e.min, 0);
  for (const t of L.niceTicks(0, 0.37).ticks) assert.ok(Number.isFinite(t));
});

test('escala linear e invertida (eixo Y do SVG)', () => {
  const y = L.escala(0, 100, 200, 0);
  assert.equal(y(0), 200); assert.equal(y(100), 0); assert.equal(y(50), 100);
  assert.equal(L.escala(5, 5, 0, 10)(7), 0); // domínio degenerado
});

test('empilhar e dominio: positivos sobem, negativos descem', () => {
  const p = L.empilhar([[10, -5], [20, -5]]);
  assert.deepEqual(plain(p[0]), [[0, 10], [0, -5]]);
  assert.deepEqual(plain(p[1]), [[10, 30], [-5, -10]]);
  assert.deepEqual(plain(L.dominio([[10, -5], [20, -5]], true)), [-10, 30]);
  assert.deepEqual(plain(L.dominio([[10, -5], [20, null]], false)), [-5, 20]);
});

test('arcos da rosca: frações somam 1, negativos e nulos ficam de fora', () => {
  const a = L.arcos([1, 3, 0, -2]);
  assert.equal(a[0].frac, 0.25); assert.equal(a[1].frac, 0.75); assert.equal(a[2].frac, 0); assert.equal(a[3].frac, 0);
  assert.ok(Math.abs(a[1].fim - 2 * Math.PI) < 1e-9);
  assert.match(L.arcoPath(50, 50, 40, 25, 0, Math.PI), /^M50\.00 10\.00A40 40 0 0 1 /);
  assert.ok(L.arcoPath(50, 50, 40, 25, 0, 2 * Math.PI).includes('A40 40 0 1 1')); // anel completo
  assert.deepEqual(plain(L.arcos([])), []);
});

test('barraPath: vazio sem altura; ponta arredondada', () => {
  assert.equal(L.barraPath(0, 0, 10, 0, 4), '');
  assert.match(L.barraPath(0, 0, 10, 50, 4), /^M0\.00 50\.00V4\.00Q/);
  assert.match(L.barraPath(0, 0, 50, 10, 4, true), /^M0\.00 0\.00H46\.00/);
});

test('passoRotulos evita encavalar rótulos', () => {
  assert.equal(L.passoRotulos(['jan', 'fev'], 600), 1);
  assert.ok(L.passoRotulos(Array.from({ length: 60 }, (_, i) => `dia ${i}`), 300) > 1);
  assert.equal(L.passoRotulos([], 300), 1);
});

test('critérios do cabeçalho: período, empresa e unidade sempre presentes', () => {
  const c = L.criterios({ titulo: 'Fluxo', periodo: { de: '2026-01-01', ate: '2026-12-20' }, criterios: { Base: 'caixa', Vazio: '' } });
  assert.deepEqual(plain(c), [['Relatório', 'Fluxo'], ['Período', '01/01/2026 a 20/12/2026'], ['Empresa', 'Todas'], ['Unidade', 'Todas'], ['Base', 'caixa']]);
  assert.deepEqual(plain(L.criterios({ empresa: 'SAL LTDA', unidade: 'Cuiabá', criterios: [['Tipo', 'despesa']] }).slice(0, 3)), [['Empresa', 'SAL LTDA'], ['Unidade', 'Cuiabá'], ['Tipo', 'despesa']]);
});

test('CSV: cabeçalho de critérios, separador ;, BOM e proteção contra fórmula', () => {
  const t = L.csvTexto({ cabecalho: { titulo: 'Teste', periodo: 'dez/2026' }, colunas: ['Nome', 'Valor'], linhas: [['=SOMA(A1)', '-12,50'], ['a;b', 'x"y']] });
  assert.ok(t.startsWith('\ufeffRelatório;Teste\r\nPeríodo;dez/2026\r\nEmpresa;Todas\r\nUnidade;Todas\r\n\r\nNome;Valor\r\n'));
  assert.ok(t.includes(`"'=SOMA(A1)";-12,50`)); // número negativo não é fórmula
  assert.ok(t.includes('"a;b";"x""y"'));
  assert.equal(L.csvCelula('@x'), `"'@x"`);
  assert.equal(L.csvTexto({ colunas: ['A'], linhas: [] }), '\ufeffA\r\n');
});
