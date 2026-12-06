// Testes da geometria do editor LION FLOW (ligações que contornam blocos e submenus recolhidos).
// O módulo é o mesmo que o navegador carrega: public/flow-route.js. Rodar: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
// O módulo se registra em globalThis.FlowGeo. Carregado no mesmo "realm" dos testes (e não num vm),
// porque arrays criados num vm são de outro realm e o assert.deepEqual os recusa.
new Function(fs.readFileSync(path.join(here, '..', 'public', 'flow-route.js'), 'utf8'))();
const G = globalThis.FlowGeo;

const W = 240; // largura de um bloco (igual ao editor)
const rect = (id, x, y, h = 112) => ({ id, x0: x, y0: y, x1: x + W, y1: y + h });
const axisAligned = (pts) => pts.slice(1).every((p, k) => Math.abs(p[0] - pts[k][0]) < 1e-6 || Math.abs(p[1] - pts[k][1]) < 1e-6);

/**
 * Trechos em comum: cada ponto de 1 px que duas ligações diferentes ocupam no mesmo sentido.
 * O último trecho de cada ligação (o que chega à entrada) não conta: chegadas à mesma entrada se juntam de propósito.
 */
function sharedTracks(routes) {
  const owner = new Map(); let n = 0;
  routes.forEach((r, idx) => {
    const p = r.pts.map((q) => [Math.round(q[0]), Math.round(q[1])]);
    for (let k = 0; k + 2 < p.length; k++) {
      const [ax, ay] = p[k]; const [bx, by] = p[k + 1];
      const dx = Math.sign(bx - ax); const dy = Math.sign(by - ay);
      const len = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
      for (let s = 0; s < len; s++) {
        const key = `${dx ? 'h' : 'v'}${ax + dx * s},${ay + dy * s}`;
        if (!owner.has(key)) owner.set(key, idx); else if (owner.get(key) !== idx) n++;
      }
    }
  });
  return n;
}

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

test('alvos de cada tipo de bloco', () => {
  assert.deepEqual(G.targets({ type: 'menu', options: [{ key: '1', goto: 'a' }, { key: '2', goto: null }] }), ['a']);
  assert.deepEqual(G.targets({ type: 'question', next: 'b' }), ['b']);
  assert.deepEqual(G.targets({ type: 'message', next: null }), []);
  assert.deepEqual(G.targets({ type: 'condition', yes: 'y', no: 'n' }), ['y', 'n']);
  assert.deepEqual(G.targets({ type: 'queue', department_id: 1 }), []);
  assert.deepEqual(G.targets({ type: 'lion' }), []);
});

test('recolher esconde só o que é exclusivo do submenu', () => {
  const nodes = {
    inicio: { type: 'menu', options: [{ key: '1', goto: 'm1' }, { key: '2', goto: 'm2' }, { key: '3', goto: 'comum' }] },
    m1: { type: 'menu', options: [{ key: '1', goto: 'q1' }, { key: '2', goto: 'l1' }, { key: '0', goto: 'inicio' }] },
    m2: { type: 'menu', options: [{ key: '1', goto: 'q2' }, { key: '2', goto: 'comum' }] },
    q1: { type: 'queue', department_id: 1 },
    l1: { type: 'lion', department_id: 1 },
    q2: { type: 'queue', department_id: 2 },
    comum: { type: 'queue', department_id: 3 },
  };
  const none = G.hiddenInfo(nodes, 'inicio');
  assert.deepEqual([...none.excl.get('m1')].sort(), ['l1', 'q1']);
  assert.deepEqual([...none.excl.get('m2')].sort(), ['q2']); // "comum" também vem do início: não some
  assert.equal(none.hidden.size, 0, 'sem nada recolhido, nada fica escondido');
  nodes.m1.collapsed = true;
  let r = G.hiddenInfo(nodes, 'inicio');
  assert.deepEqual([...r.hidden].sort(), ['l1', 'q1']);
  assert.deepEqual([...r.colVis], ['m1']);
  nodes.m2.collapsed = true;
  r = G.hiddenInfo(nodes, 'inicio');
  assert.deepEqual([...r.hidden].sort(), ['l1', 'q1', 'q2']);
  // início inválido: nada é escondido
  assert.equal(G.hiddenInfo(nodes, 'nao-existe').hidden.size, 0);
});

test('ligação reta quando não há bloco no caminho', () => {
  const rects = [rect('a', 40, 40), rect('b', 410, 40)];
  const r = G.route(rects, [{ key: 'a|o0', sx: 280, sy: 96, tx: 410, ty: 66 }]).get('a|o0');
  assert.equal(r.ok, true);
  assert.deepEqual(r.pts[0], [280, 96]);
  assert.deepEqual(r.pts.at(-1), [410, 66]);
  assert.equal(G.crosses(r.pts, rects), false);
  assert.ok(axisAligned(r.pts));
});

test('a ligação contorna um bloco que está no meio do caminho', () => {
  const rects = [rect('a', 40, 40), rect('meio', 410, 0, 300), rect('b', 780, 40)];
  const r = G.route(rects, [{ key: 'a|o0', sx: 280, sy: 96, tx: 780, ty: 66 }]).get('a|o0');
  assert.equal(r.ok, true);
  assert.equal(G.crosses(r.pts.slice(1, -1), rects, -0.5), false, 'nenhum trecho entra no bloco do meio');
  assert.ok(axisAligned(r.pts));
});

test('ligação para trás (destino à esquerda) também não atravessa blocos', () => {
  const rects = [rect('a', 410, 200), rect('b', 40, 200), rect('c', 410, 0)];
  const r = G.route(rects, [{ key: 'a|o0', sx: 650, sy: 226, tx: 40, ty: 226 }]).get('a|o0');
  assert.equal(r.ok, true);
  assert.equal(G.crosses(r.pts, rects), false);
});

test('linhas separadas quando várias ligações saem para o mesmo lado', () => {
  const rects = [rect('a', 40, 40, 400), rect('b', 410, 0), rect('c', 410, 300)];
  const edges = [0, 1, 2, 3].map((k) => ({ key: `a|o${k}`, sx: 280, sy: 60 + k * 26, tx: 410, ty: 26 + (k % 2) * 300 }));
  const res = G.route(rects, edges);
  const routes = edges.map((e) => res.get(e.key));
  for (const r of routes) { assert.equal(r.ok, true); assert.equal(G.crosses(r.pts, rects), false); }
  assert.equal(sharedTracks(routes), 0, 'nenhuma ligação corre em cima de outra');
  const lanes = new Set(); // x dos trechos verticais: as ligações não se empilham todas no mesmo corredor
  for (const r of routes) for (let k = 0; k + 1 < r.pts.length; k++) if (r.pts[k][0] === r.pts[k + 1][0] && r.pts[k][1] !== r.pts[k + 1][1]) lanes.add(r.pts[k][0]);
  assert.ok(lanes.size >= 2, `trechos verticais em corredores diferentes (${[...lanes].join(', ')})`);
});

test('caminho em SVG com cantos arredondados', () => {
  const d = G.pathD([[0, 0], [100, 0], [100, 80]]);
  assert.match(d, /^M0,0 L91,0 Q100,0 100,9 L100,80$/);
  assert.equal(G.pathD([[0, 0], [50, 0], [100, 0]]), 'M0,0 L100,0', 'pontos retos no meio são removidos');
});

test('layouts aleatórios: nenhuma ligação atravessa um bloco e todas acham caminho', () => {
  let total = 0; let failed = 0; let crossed = 0; let margin = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const r = rng(seed * 7919);
    const rects = [];
    let guard = 0;
    while (rects.length < 25 && guard++ < 2000) {
      const x = 40 + Math.floor(r() * 5) * 370; const y = 40 + Math.floor(r() * 14) * 60; const h = 60 + Math.floor(r() * 8) * 26;
      const cand = rect(`n${rects.length}`, x, y, h);
      if (rects.some((o) => cand.x0 < o.x1 + 30 && cand.x1 + 30 > o.x0 && cand.y0 < o.y1 + 30 && cand.y1 + 30 > o.y0)) continue;
      rects.push(cand);
    }
    const edges = [];
    rects.forEach((src, i) => {
      const outs = 1 + Math.floor(r() * 3);
      for (let k = 0; k < outs; k++) {
        const dst = rects[Math.floor(r() * rects.length)];
        if (dst === src) continue;
        edges.push({ key: `${src.id}|o${k}`, sx: src.x1, sy: src.y0 + 52 + 17 + k * 26, tx: dst.x0, ty: dst.y0 + 26 });
      }
    });
    const res = G.route(rects, edges);
    for (const e of edges) {
      const out = res.get(e.key);
      total++;
      if (!out.ok) { failed++; continue; }
      assert.ok(axisAligned(out.pts), `trechos retos (semente ${seed})`);
      assert.deepEqual(out.pts[0], [e.sx, e.sy]);
      assert.deepEqual(out.pts.at(-1), [e.tx, e.ty]);
      if (G.crosses(out.pts, rects)) crossed++;
      if (G.crosses(out.pts.slice(1, -1), rects, G.M - 1)) margin++;
    }
  }
  assert.ok(total > 1000, `amostra suficiente (${total})`);
  assert.equal(crossed, 0, 'nenhuma ligação atravessa um bloco');
  assert.equal(margin, 0, 'nenhuma ligação encosta na borda de um bloco (folga de 12 px)');
  assert.ok(failed / total < 0.005, `quase todas acham caminho (falharam ${failed} de ${total})`);
});

test('desempenho: fluxo de 16 blocos e ~110 ligações (modelo LION) cabe em um quadro', () => {
  const rects = [];
  const cols = [[0, 1], [1, 6], [2, 7]];
  const root = rect('inicio', 40, 40, 52 + 7 * 26 + 8);
  rects.push(root);
  for (let i = 0; i < 7; i++) rects.push(rect(`m${i}`, 410, 40 + i * 260, 52 + 12 * 26 + 8));
  for (let i = 0; i < 7; i++) for (let k = 0; k < 12; k++) rects.push(rect(`q${i}_${k}`, 780, 40 + (i * 12 + k) * 60, 80));
  const edges = [];
  for (let i = 0; i < 7; i++) edges.push({ key: `inicio|o${i}`, sx: 280, sy: 40 + 52 + 4 + i * 26 + 13, tx: 410, ty: 40 + i * 260 + 26 });
  for (let i = 0; i < 7; i++) for (let k = 0; k < 12; k++) edges.push({ key: `m${i}|o${k}`, sx: 650, sy: 40 + i * 260 + 52 + 4 + k * 26 + 13, tx: 780, ty: 40 + (i * 12 + k) * 60 + 26 });
  void cols;
  const t0 = Date.now();
  const res = G.route(rects, edges);
  const ms = Date.now() - t0;
  let bad = 0; for (const e of edges) if (!res.get(e.key).ok || G.crosses(res.get(e.key).pts, rects)) bad++;
  console.log(`  rota completa: ${edges.length} ligações em ${ms} ms`);
  assert.equal(bad, 0);
  assert.ok(ms < 3000, `tempo razoável (${ms} ms)`);
});
