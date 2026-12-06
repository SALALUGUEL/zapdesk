// Geometria do editor LION FLOW, sem tela: ligações ortogonais que contornam os blocos e o cálculo
// dos blocos escondidos quando um submenu é recolhido. Usado pelo editor (public/app.js) e testado
// em test/flow-route.test.js. Não depende do navegador.
(function (root) {
  'use strict';
  const M = 12; // folga mínima entre uma linha e a borda de um bloco (px)
  const S = 18; // trecho reto que sai da saída e entra na entrada (px)
  const BEND = 24; // custo de cada curva: prefere linhas com poucas curvas (px equivalentes)
  const CONG = 0.8; // custo extra por reutilizar um trecho já ocupado por outra ligação
  const PAD = 60; // espaço livre em volta de todos os blocos (px)
  const CORNER = 9; // raio dos cantos arredondados (px)
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  /** Ids de destino de um bloco (mesma regra das saídas do editor). */
  function targets(node) {
    if (!node) return [];
    if (node.type === 'menu') return (node.options || []).map((o) => o.goto).filter(Boolean);
    if (node.type === 'question' || node.type === 'message') return node.next ? [node.next] : [];
    if (node.type === 'condition') return [node.yes, node.no].filter(Boolean);
    return [];
  }

  /** Blocos alcançáveis a partir de `from` sem passar por `skip`. */
  function reach(nodes, from, skip) {
    const seen = new Set(); const stack = [from];
    while (stack.length) {
      const id = stack.pop();
      if (id == null || id === skip || seen.has(id) || !has(nodes, id)) continue;
      seen.add(id);
      for (const t of targets(nodes[id])) stack.push(t);
    }
    return seen;
  }

  /**
   * Recolher um bloco esconde os blocos que só são alcançados por ele ("exclusivos").
   * excl: para cada bloco com saídas, os blocos exclusivos dele (quem recolher pode esconder).
   * colVis: blocos recolhidos que de fato estão escondendo alguma coisa.
   * hidden: todos os blocos escondidos agora.
   */
  function hiddenInfo(nodes, start) {
    const excl = new Map();
    if (!nodes || !has(nodes, start)) return { excl, colVis: new Set(), hidden: new Set() };
    for (const id of Object.keys(nodes)) {
      if (id === start || !targets(nodes[id]).length) continue;
      const all = reach(nodes, id, null);
      const without = reach(nodes, start, id);
      const ex = new Set();
      for (const j of all) if (j !== id && !without.has(j)) ex.add(j);
      if (ex.size) excl.set(id, ex);
    }
    const cand = [...excl.keys()].filter((id) => nodes[id].collapsed);
    const underCand = new Set();
    for (const c of cand) for (const j of excl.get(c)) underCand.add(j);
    const colVis = new Set(cand.filter((c) => !underCand.has(c)));
    const hidden = new Set();
    for (const c of colVis) for (const j of excl.get(c)) hidden.add(j);
    return { excl, colVis, hidden };
  }

  // fila de prioridade mínima (chave = custo estimado, valor = estado da busca)
  class Heap {
    constructor() { this.k = []; this.v = []; }
    get size() { return this.k.length; }
    clear() { this.k.length = 0; this.v.length = 0; }
    push(key, val) {
      const k = this.k; const v = this.v; let i = k.length; k.push(key); v.push(val);
      while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
      k[i] = key; v[i] = val;
    }
    pop() {
      const k = this.k; const v = this.v; const top = v[0];
      const lk = k.pop(); const lv = v.pop(); const n = k.length;
      if (n) {
        let i = 0;
        for (;;) {
          let c = 2 * i + 1; if (c >= n) break;
          if (c + 1 < n && k[c + 1] < k[c]) c++;
          if (k[c] >= lk) break;
          k[i] = k[c]; v[i] = v[c]; i = c;
        }
        k[i] = lk; v[i] = lv;
      }
      return top;
    }
  }

  /**
   * Caminho ortogonal de cada ligação, sem atravessar blocos.
   * rects: [{ id, x0, y0, x1, y1 }] (blocos visíveis, em px).
   * edges: [{ key, sx, sy, tx, ty }]: saída (borda direita do bloco de origem) e entrada (borda esquerda do destino).
   * Devolve Map(key -> { pts, ok }). ok = false quando não há caminho (desenhado como linha tracejada).
   * Trabalha em décimos de pixel para as contas serem exatas. Grade = linhas dos blocos + folga + trechos de entrada/saída.
   */
  function route(rects, edges, opt = {}) {
    const out = new Map();
    if (!edges || !edges.length) return out;
    const bendT = (opt.bend ?? BEND) * 10; const cong = opt.cong ?? CONG;
    const T = (v) => Math.round(v * 10);
    const MT = M * 10; const ST = S * 10; const PT = PAD * 10;
    const R = rects.map((r) => ({ x0: T(r.x0) - MT, y0: T(r.y0) - MT, x1: T(r.x1) + MT, y1: T(r.y1) + MT }));
    const E = edges.map((e) => ({ key: e.key, sx: T(e.sx), sy: T(e.sy), tx: T(e.tx), ty: T(e.ty) }));
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    const grow = (x, y) => { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); };
    for (const r of R) { grow(r.x0, r.y0); grow(r.x1, r.y1); }
    for (const e of E) { grow(e.sx, e.sy); grow(e.tx, e.ty); }
    const xs = new Set([minX - PT, maxX + PT]); const ys = new Set([minY - PT, maxY + PT]);
    for (const r of R) { xs.add(r.x0); xs.add(r.x1); ys.add(r.y0); ys.add(r.y1); }
    for (const e of E) { xs.add(e.sx + ST); xs.add(e.tx - ST); ys.add(e.sy); ys.add(e.ty); }
    // colunas: entre duas linhas distantes também entra o meio, para as linhas ficarem no meio dos corredores
    const xa = [...xs].sort((a, b) => a - b); const X = [];
    xa.forEach((v, i) => { X.push(v); if (i + 1 < xa.length && xa[i + 1] - v > 20) X.push(Math.round((v + xa[i + 1]) / 2)); });
    const Y = [...ys].sort((a, b) => a - b);
    const NX = X.length; const NY = Y.length; const N = NX * NY;
    const xIdx = new Map(X.map((v, i) => [v, i])); const yIdx = new Map(Y.map((v, j) => [v, j]));
    const blocked = new Uint8Array(N); // nó dentro de um bloco (com folga)
    const hBlk = new Uint8Array(N); // trecho horizontal (i → i+1) que atravessa um bloco
    const vBlk = new Uint8Array(N); // trecho vertical (j → j+1) que atravessa um bloco
    const gtIdx = (arr, v) => { let lo = 0; let hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] > v) hi = m; else lo = m + 1; } return lo; };
    const geIdx = (arr, v) => { let lo = 0; let hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] >= v) hi = m; else lo = m + 1; } return lo; };
    for (const r of R) {
      const i0 = gtIdx(X, r.x0); const i1 = geIdx(X, r.x1); const j0 = gtIdx(Y, r.y0); const j1 = geIdx(Y, r.y1);
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) blocked[j * NX + i] = 1;
      for (let j = j0; j < j1; j++) {
        for (let i = Math.max(0, i0 - 1); i < Math.min(NX - 1, i1); i++) { const mid = (X[i] + X[i + 1]) / 2; if (mid > r.x0 && mid < r.x1) hBlk[j * NX + i] = 1; }
      }
      for (let i = i0; i < i1; i++) {
        for (let j = Math.max(0, j0 - 1); j < Math.min(NY - 1, j1); j++) { const mid = (Y[j] + Y[j + 1]) / 2; if (mid > r.y0 && mid < r.y1) vBlk[j * NX + i] = 1; }
      }
    }
    const hUse = new Float32Array(N); const vUse = new Float32Array(N); // quantas ligações já usaram cada trecho
    const SN = N * 4; // estados = nó × direção de chegada (leste, sul, oeste, norte)
    const gS = new Float64Array(SN); const par = new Int32Array(SN); const closed = new Uint8Array(SN);
    const DX = [1, 0, -1, 0]; const DY = [0, 1, 0, -1];
    const heap = new Heap();
    const search = (s, g) => {
      gS.fill(Infinity); par.fill(-1); closed.fill(0); heap.clear();
      const gi = g % NX; const gj = (g - gi) / NX; const tx = X[gi]; const ty = Y[gj];
      const h = (n) => { const i = n % NX; const j = (n - i) / NX; return Math.abs(X[i] - tx) + Math.abs(Y[j] - ty); };
      gS[s * 4] = 0; heap.push(h(s), s * 4);
      while (heap.size) {
        const st = heap.pop();
        if (st >= SN) { // fim: volta pelo caminho escolhido
          const nodes = []; let cur = st - SN;
          while (cur >= 0) { nodes.push(cur >> 2); cur = par[cur]; }
          return nodes.reverse();
        }
        if (closed[st]) continue;
        closed[st] = 1;
        const node = st >> 2; const d = st & 3;
        if (node === g) { heap.push(gS[st] + (d === 0 ? 0 : bendT), SN + st); continue; } // a última volta é para entrar de lado
        const i = node % NX; const j = (node - i) / NX;
        for (let nd = 0; nd < 4; nd++) {
          const ni = i + DX[nd]; const nj = j + DY[nd];
          if (ni < 0 || nj < 0 || ni >= NX || nj >= NY) continue;
          const nn = nj * NX + ni;
          if (blocked[nn] && nn !== g) continue;
          let segBlocked; let len; let use;
          if (nd === 0) { segBlocked = hBlk[j * NX + i]; len = X[ni] - X[i]; use = hUse[j * NX + i]; }
          else if (nd === 2) { segBlocked = hBlk[j * NX + ni]; len = X[i] - X[ni]; use = hUse[j * NX + ni]; }
          else if (nd === 1) { segBlocked = vBlk[j * NX + i]; len = Y[nj] - Y[j]; use = vUse[j * NX + i]; }
          else { segBlocked = vBlk[nj * NX + i]; len = Y[j] - Y[nj]; use = vUse[nj * NX + i]; }
          if (segBlocked) continue;
          const ng = gS[st] + len * (1 + cong * use) + (nd !== d ? bendT : 0);
          const ns = nn * 4 + nd;
          if (ng < gS[ns]) { gS[ns] = ng; par[ns] = st; heap.push(ng + h(nn), ns); }
        }
      }
      return null;
    };
    for (const e of E) {
      const s = yIdx.get(e.sy) * NX + xIdx.get(e.sx + ST);
      const g = yIdx.get(e.ty) * NX + xIdx.get(e.tx - ST);
      const nodes = search(s, g);
      if (!nodes) {
        out.set(e.key, { pts: [[e.sx / 10, e.sy / 10], [(e.sx + ST) / 10, e.sy / 10], [(e.tx - ST) / 10, e.ty / 10], [e.tx / 10, e.ty / 10]], ok: false });
        continue;
      }
      for (let k = 0; k + 1 < nodes.length; k++) { // marca os trechos usados (as próximas ligações evitam o mesmo corredor)
        const a = nodes[k]; const b = nodes[k + 1];
        const ai = a % NX; const aj = (a - ai) / NX; const bi = b % NX; const bj = (b - bi) / NX;
        if (aj === bj) hUse[aj * NX + Math.min(ai, bi)] += 1; else vUse[Math.min(aj, bj) * NX + ai] += 1;
      }
      const pts = [[e.sx / 10, e.sy / 10]];
      for (const n of nodes) { const i = n % NX; pts.push([X[i] / 10, Y[(n - i) / NX] / 10]); }
      pts.push([e.tx / 10, e.ty / 10]);
      out.set(e.key, { pts, ok: true });
    }
    return out;
  }

  /** Tira pontos repetidos e os do meio de trechos retos. */
  function simplify(pts) {
    const p = [];
    for (const q of pts) { const l = p[p.length - 1]; if (!l || Math.abs(l[0] - q[0]) > 1e-6 || Math.abs(l[1] - q[1]) > 1e-6) p.push(q); }
    const c = [];
    for (let i = 0; i < p.length; i++) {
      if (i > 0 && i < p.length - 1) {
        const a = p[i - 1]; const b = p[i]; const d = p[i + 1];
        const sameX = Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(b[0] - d[0]) < 1e-6;
        const sameY = Math.abs(a[1] - b[1]) < 1e-6 && Math.abs(b[1] - d[1]) < 1e-6;
        if (sameX || sameY) continue;
      }
      c.push(p[i]);
    }
    return c;
  }

  /** Caminho SVG com cantos arredondados. */
  function pathD(pts, radius = CORNER) {
    const c = simplify(pts); if (c.length < 2) return '';
    const f = (v) => Math.round(v * 10) / 10;
    let d = `M${f(c[0][0])},${f(c[0][1])}`;
    for (let i = 1; i < c.length - 1; i++) {
      const a = c[i - 1]; const b = c[i]; const e = c[i + 1];
      const l1 = Math.hypot(b[0] - a[0], b[1] - a[1]); const l2 = Math.hypot(e[0] - b[0], e[1] - b[1]);
      const rr = Math.min(radius, l1 / 2, l2 / 2);
      const p1 = [b[0] + (a[0] - b[0]) / l1 * rr, b[1] + (a[1] - b[1]) / l1 * rr];
      const p2 = [b[0] + (e[0] - b[0]) / l2 * rr, b[1] + (e[1] - b[1]) / l2 * rr];
      d += ` L${f(p1[0])},${f(p1[1])} Q${f(b[0])},${f(b[1])} ${f(p2[0])},${f(p2[1])}`;
    }
    const last = c[c.length - 1];
    d += ` L${f(last[0])},${f(last[1])}`;
    return d;
  }

  /** Algum trecho do caminho entra dentro de um bloco (com `grow` px de folga extra)? */
  function crosses(pts, rects, grow = 0) {
    for (let k = 0; k + 1 < pts.length; k++) {
      const [ax, ay] = pts[k]; const [bx, by] = pts[k + 1];
      const x0 = Math.min(ax, bx); const x1 = Math.max(ax, bx); const y0 = Math.min(ay, by); const y1 = Math.max(ay, by);
      for (const r of rects) {
        if (x1 > r.x0 - grow && x0 < r.x1 + grow && y1 > r.y0 - grow && y0 < r.y1 + grow) return true;
      }
    }
    return false;
  }

  root.FlowGeo = { M, S, targets, hiddenInfo, route, pathD, crosses, simplify };
})(typeof window !== 'undefined' ? window : globalThis);
