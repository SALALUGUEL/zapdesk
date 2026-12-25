// Frente 228 — GRÁFICO NO CELULAR (P-227a, parte 2). Nas barras horizontais de public/ds-chart.js os rótulos do eixo de
// valores encostavam em tela estreita ("R$ 20 mil R$ 40 mil"). A função pura marcasQueCabem decide quais marcas do eixo
// cabem lado a lado; a escala e os números não mudam. Roda em node, sem DOM (como test/bi-ds-chart.test.js).
// As telas foram conferidas no navegador em 1366, 390 e 360, claro e escuro (docs/UX-PADRAO.md, frente 228).
// Rodar: node --test test/228-b-grafico.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const code = fs.readFileSync(new URL('../public/ds-chart.js', import.meta.url), 'utf8');
const ctx = { window: {} };
vm.runInNewContext(code, ctx);
const L = ctx.window.dsChartLib;
const plain = (v) => JSON.parse(JSON.stringify(v));
const eixo = (min, max, n, formato = 'reais') => { const nt = L.niceTicks(min, max, n); return { ticks: plain(nt.ticks), rot: plain(nt.ticks).map((t) => L.fmt(t, formato, true).replace(/\u00a0/g, ' ')) }; };
/** Folga em px entre rótulos vizinhos mostrados (rótulo centrado na marca; largura estimada como no componente). */
function menorFolga(rot, mostra, largura, px = 6.2) {
  const passo = largura / (rot.length - 1); let ant = null; let menor = Infinity;
  rot.forEach((r, i) => { if (!mostra[i]) return; const meio = i * passo; const w = r.length * px; if (ant != null) menor = Math.min(menor, (meio - w / 2) - ant); ant = meio + w / 2; });
  return menor;
}

test('o caso da pendência: R$ 0 · R$ 20 mil · R$ 40 mil · R$ 60 mil em 132 px (celular de 360) deixa de encostar', () => {
  const e = eixo(0, 40500, 3);
  assert.deepEqual(e.rot, ['R$ 0', 'R$ 20 mil', 'R$ 40 mil', 'R$ 60 mil']);
  assert.ok(menorFolga(e.rot, e.rot.map(() => true), 132) < 0, 'com todas as marcas, os rótulos se sobrepõem (o defeito)');
  const mostra = plain(L.marcasQueCabem(e.ticks, e.rot, 132));
  assert.deepEqual(mostra, [true, false, true, false], 'de duas em duas, a partir do zero');
  assert.ok(menorFolga(e.rot, mostra, 132) >= 10, 'sobra folga entre os rótulos mostrados');
});

test('em tela larga nada muda: todas as marcas aparecem', () => {
  for (const [min, max, n, largura] of [[0, 40500, 5, 800], [0, 1100, 5, 840], [-720000, 0, 5, 700], [0, 33, 5, 900]]) {
    const e = eixo(min, max, n);
    assert.deepEqual(plain(L.marcasQueCabem(e.ticks, e.rot, largura)), e.ticks.map(() => true), `${e.rot.join(' · ')} em ${largura}px`);
  }
});

test('o zero nunca some, as marcas mostradas nunca encostam e os valores das marcas são os mesmos', () => {
  for (const largura of [40, 60, 90, 110, 132, 150, 180, 220, 260, 300, 400]) {
    for (const [min, max] of [[0, 40500], [0, 1512], [0, 7900], [-720000, 0], [-3000, 9000], [0, 0.33], [0, 123456789], [-12, 5]]) {
      for (const formato of ['reais', 'brl', 'int', 'pct']) {
        const e = eixo(min, max, 3, formato);
        const mostra = plain(L.marcasQueCabem(e.ticks, e.rot, largura));
        assert.equal(mostra.length, e.ticks.length);
        assert.equal(mostra[e.ticks.indexOf(0)], true, `o zero aparece (${e.rot.join(' · ')} em ${largura}px)`);
        const n = mostra.filter(Boolean).length;
        if (n > 1) assert.ok(menorFolga(e.rot, mostra, largura) >= 9.9, `folga entre rótulos (${e.rot.filter((_, i) => mostra[i]).join(' · ')} em ${largura}px)`);
      }
    }
  }
});

test('quando só o zero caberia de tantas em tantas, a ponta do eixo aparece se houver lugar', () => {
  const e = eixo(0, 40500, 3); // 4 marcas
  const mostra = plain(L.marcasQueCabem(e.ticks, e.rot, 100)); // passo de 33 px: de três em três só sobraria... zero e a última
  assert.equal(mostra[0], true);
  assert.equal(mostra.filter(Boolean).length, 2);
  assert.ok(menorFolga(e.rot, mostra, 100) >= 10);
  // sem lugar nem para duas: fica só o zero (nada encosta)
  assert.deepEqual(plain(L.marcasQueCabem(e.ticks, e.rot, 40)), [true, false, false, false]);
});

test('casos de borda: uma marca só, largura zero', () => {
  assert.deepEqual(plain(L.marcasQueCabem([0], ['R$ 0'], 100)), [true]);
  assert.deepEqual(plain(L.marcasQueCabem([0, 1], ['0', '1'], 0)), [true, true]);
});

test('o componente usa a função nas barras horizontais e reserva lugar para o valor da barra negativa', () => {
  assert.match(code, /const cabe = marcasQueCabem\(nt\.ticks, rotT, W - R - L - Lv\)/);
  assert.match(code, /const Lv = unica && d0 < 0 \? 76 : 0;/);
});
