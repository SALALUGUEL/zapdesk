// SAL — gráficos em SVG sem biblioteca externa e cabeçalho padrão de relatório (frente 131, docs/UX-PADRAO.md).
// Dona: frente 131 (SAL BI / Relatórios). Estilos em public/css/relatorios.css.
//
//   dsChart(el, { tipo: 'barras'|'linha'|'rosca', rotulos: [...], series: [{ nome, valores: [...], cor?, tipo?: 'linha' }],
//                 formato: 'brl'|'reais'|'pct'|'fracao'|'int'|'num', horizontal, empilhado, titulo, altura,
//                 marcador: { indice, rotulo }, esmaecer: (i) => bool, destaque: { nome, teste: (si, i) => bool },
//                 aoClicar: (i, si) => void, tabela: true })
//     → { atualizar(cfg), destruir() }
//   dsRelatorioHead(el, { titulo, periodo: 'texto' | { de, ate }, empresa, unidade, criterios: [[rótulo, valor]] | {…} })
//   dsRelatorioCriterios(cfg) → linhas [[rótulo, valor]] (o mesmo cabeçalho, para exportação)
//   dsCsv(nomeArquivo, { cabecalho: cfgDoRelatorio, colunas: [...], linhas: [[...]] })  baixa CSV (;) com o cabeçalho
//
// As funções puras (escala, ticks, formatação, pilhas, arcos, CSV) ficam em window.dsChartLib e são testadas em node
// (test/bi-ds-chart.test.js) sem DOM. Cores: paleta categórica SAL validada (daltonismo e contraste) em claro e escuro.
(function (root) {
  'use strict';

  // ------------------------------------------------------------------ funções puras
  const nfCache = {};
  const nf = (min, max) => {
    const k = `${min}|${max}`;
    if (!nfCache[k]) nfCache[k] = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: min, maximumFractionDigits: max });
    return nfCache[k];
  };
  const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

  /** Formata um valor. formato: brl (centavos), reais, pct (0–100), fracao (0–1), int, num. curto = eixo (mil/mi). */
  function fmt(v, formato = 'num', curto = false) {
    const n = num(v);
    if (n == null) return '—';
    const reais = formato === 'brl' ? n / 100 : n;
    if (formato === 'brl' || formato === 'reais') {
      if (curto) return `R$ ${abrev(reais)}`;
      return `${reais < 0 ? '-' : ''}R$ ${nf(2, 2).format(Math.abs(reais))}`;
    }
    if (formato === 'pct' || formato === 'fracao') {
      const p = formato === 'fracao' ? n * 100 : n;
      return `${nf(0, curto ? 0 : 1).format(p)}%`;
    }
    if (formato === 'int') return curto ? abrev(n) : nf(0, 0).format(Math.round(n));
    return curto ? abrev(n) : nf(0, 2).format(n);
  }
  /** 1234 → "1,2 mil"; 3400000 → "3,4 mi"; 950 → "950". */
  function abrev(n) {
    const a = Math.abs(n); const s = n < 0 ? '-' : '';
    if (a >= 1e9) return `${s}${nf(0, 1).format(a / 1e9)} bi`;
    if (a >= 1e6) return `${s}${nf(0, 1).format(a / 1e6)} mi`;
    if (a >= 1e3) return `${s}${nf(0, 1).format(a / 1e3)} mil`;
    return `${s}${nf(0, a < 10 && a % 1 ? 1 : 0).format(a)}`;
  }
  /** Passo "bonito" (1, 2, 2,5, 5 × 10^k) para cobrir [min, max] em ~n intervalos. Sempre inclui o zero. */
  function niceTicks(min, max, n = 5) {
    let lo = Math.min(0, num(min) ?? 0); let hi = Math.max(0, num(max) ?? 0);
    if (lo === hi) hi = lo + 1;
    const raw = (hi - lo) / Math.max(1, n);
    const p = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw - 1e-12) || 10 * p;
    lo = Math.floor(lo / step + 1e-9) * step; hi = Math.ceil(hi / step - 1e-9) * step;
    const ticks = [];
    for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v / step) * step === 0 ? 0 : Number(v.toPrecision(12)));
    return { min: lo, max: hi, step, ticks };
  }
  /** Escala linear [d0,d1] → [r0,r1]. */
  function escala(d0, d1, r0, r1) {
    const k = d1 === d0 ? 0 : (r1 - r0) / (d1 - d0);
    return (v) => r0 + ((num(v) ?? 0) - d0) * k;
  }
  /** Empilha séries: para cada índice, positivos sobem e negativos descem a partir do zero. → [série][i] = [y0, y1]. */
  function empilhar(valoresPorSerie) {
    const n = Math.max(0, ...valoresPorSerie.map((s) => s.length));
    const pos = new Array(n).fill(0); const neg = new Array(n).fill(0);
    return valoresPorSerie.map((s) => Array.from({ length: n }, (_, i) => {
      const v = num(s[i]) ?? 0;
      if (v >= 0) { const a = pos[i]; pos[i] += v; return [a, pos[i]]; }
      const a = neg[i]; neg[i] += v; return [a, neg[i]];
    }));
  }
  /** Mínimo e máximo do domínio (com o zero), considerando pilhas se empilhado. */
  function dominio(valoresPorSerie, empilhado = false) {
    let lo = 0; let hi = 0;
    if (empilhado) for (const s of empilhar(valoresPorSerie)) for (const [a, b] of s) { lo = Math.min(lo, a, b); hi = Math.max(hi, a, b); }
    else for (const s of valoresPorSerie) for (const v of s) { const n = num(v); if (n != null) { lo = Math.min(lo, n); hi = Math.max(hi, n); } }
    return [lo, hi];
  }
  /** Arcos da rosca: ângulos em radianos a partir do topo, sentido horário; valores ≤ 0 ficam de fora (fracao 0). */
  function arcos(valores) {
    const vs = valores.map((v) => Math.max(0, num(v) ?? 0));
    const total = vs.reduce((a, b) => a + b, 0);
    let a = 0;
    return vs.map((v) => { const frac = total ? v / total : 0; const ini = a; a += frac * 2 * Math.PI; return { inicio: ini, fim: a, frac, valor: v }; });
  }
  const pt = (cx, cy, r, ang) => [cx + r * Math.sin(ang), cy - r * Math.cos(ang)];
  /** Caminho SVG de um setor de anel. */
  function arcoPath(cx, cy, rExt, rInt, a0, a1) {
    if (a1 - a0 >= 2 * Math.PI - 1e-6) a1 = a0 + 2 * Math.PI - 1e-4; // anel completo
    const big = a1 - a0 > Math.PI ? 1 : 0;
    const [x0, y0] = pt(cx, cy, rExt, a0); const [x1, y1] = pt(cx, cy, rExt, a1);
    const [x2, y2] = pt(cx, cy, rInt, a1); const [x3, y3] = pt(cx, cy, rInt, a0);
    const f = (v) => v.toFixed(2);
    return `M${f(x0)} ${f(y0)}A${rExt} ${rExt} 0 ${big} 1 ${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}A${rInt} ${rInt} 0 ${big} 0 ${f(x3)} ${f(y3)}Z`;
  }
  /** Barra com a ponta (longe da base) arredondada. vertical: base embaixo (ou em cima se negativa). */
  function barraPath(x, y, w, h, r, horizontal = false, negativo = false) {
    if (w <= 0 || h <= 0) return '';
    const f = (v) => v.toFixed(2);
    const rr = Math.max(0, Math.min(r, (horizontal ? h : w) / 2, horizontal ? w : h));
    if (!horizontal && !negativo) return `M${f(x)} ${f(y + h)}V${f(y + rr)}Q${f(x)} ${f(y)} ${f(x + rr)} ${f(y)}H${f(x + w - rr)}Q${f(x + w)} ${f(y)} ${f(x + w)} ${f(y + rr)}V${f(y + h)}Z`;
    if (!horizontal) return `M${f(x)} ${f(y)}V${f(y + h - rr)}Q${f(x)} ${f(y + h)} ${f(x + rr)} ${f(y + h)}H${f(x + w - rr)}Q${f(x + w)} ${f(y + h)} ${f(x + w)} ${f(y + h - rr)}V${f(y)}Z`;
    if (!negativo) return `M${f(x)} ${f(y)}H${f(x + w - rr)}Q${f(x + w)} ${f(y)} ${f(x + w)} ${f(y + rr)}V${f(y + h - rr)}Q${f(x + w)} ${f(y + h)} ${f(x + w - rr)} ${f(y + h)}H${f(x)}Z`;
    return `M${f(x + w)} ${f(y)}H${f(x + rr)}Q${f(x)} ${f(y)} ${f(x)} ${f(y + rr)}V${f(y + h - rr)}Q${f(x)} ${f(y + h)} ${f(x + rr)} ${f(y + h)}H${f(x + w)}Z`;
  }
  /** De quantos em quantos rótulos mostrar para não encavalar (largura média estimada por caractere). */
  function passoRotulos(rotulos, largura, px = 6.6, folga = 10) {
    if (!rotulos.length || largura <= 0) return 1;
    const maior = Math.max(...rotulos.map((r) => String(r ?? '').length)) * px + folga;
    return Math.max(1, Math.ceil((maior * rotulos.length) / largura));
  }
  /**
   * 228 (P-227a): quais marcas do eixo de valores CABEM lado a lado na largura (barras horizontais). Em tela estreita os
   * rótulos encostavam ("R$ 20 mil R$ 40 mil"): mostra de quantas em quantas for preciso para sobrar folga entre um rótulo
   * e o outro, sempre contando a partir do zero (o zero nunca some). A escala e os números não mudam. → [bool por marca].
   */
  function marcasQueCabem(ticks, rotulos, largura, px = 6.2, folga = 10) {
    const n = ticks.length;
    if (n < 2 || !(largura > 0)) return ticks.map(() => true);
    const maior = Math.max(...rotulos.map((r) => String(r ?? '').length)) * px + folga;
    const pass = Math.max(1, Math.ceil(maior / (largura / (n - 1))));
    const zero = Math.max(0, ticks.indexOf(0));
    const mostra = ticks.map((_, i) => (i - zero) % pass === 0);
    if (pass > 1 && mostra.filter(Boolean).length < 2) { // só o zero coube: mostra também a ponta mais distante dele, se couber
      const ponta = zero < n - 1 - zero ? n - 1 : 0;
      if (ponta !== zero && Math.abs(ponta - zero) * (largura / (n - 1)) >= maior) mostra[ponta] = true;
    }
    return mostra;
  }
  const corta = (s, n) => { s = String(s ?? ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

  /** Linhas do cabeçalho de critérios (para tela e exportação). */
  function criterios(cfg = {}) {
    const linhas = [];
    if (cfg.titulo) linhas.push(['Relatório', String(cfg.titulo)]);
    const p = cfg.periodo;
    if (p) linhas.push(['Período', typeof p === 'string' ? p : `${dataBr(p.de)} a ${dataBr(p.ate)}`]);
    linhas.push(['Empresa', cfg.empresa || 'Todas']);
    linhas.push(['Unidade', cfg.unidade || 'Todas']);
    const c = cfg.criterios;
    const extra = Array.isArray(c) ? c : c && typeof c === 'object' ? Object.entries(c) : [];
    for (const [k, v] of extra) if (v != null && v !== '') linhas.push([String(k), String(v)]);
    if (cfg.geradoEm) linhas.push(['Gerado em', String(cfg.geradoEm)]);
    return linhas;
  }
  function dataBr(iso) { if (!iso) return '—'; const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso); }
  /** Célula de CSV (;), protegendo contra fórmula (=, +, -, @) como o servidor (src/orcamento.js). */
  function csvCelula(v) {
    const s = String(v ?? '');
    const formula = /^[=+\-@]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s);
    const t = formula ? `'${s}` : s;
    return /[;"\r\n]/.test(t) || formula ? `"${t.replace(/"/g, '""')}"` : t;
  }
  /** Texto do CSV: cabeçalho de critérios, linha em branco, colunas e linhas. Com BOM para o Excel. */
  function csvTexto({ cabecalho = null, colunas = [], linhas = [] } = {}) {
    const out = [];
    if (cabecalho) { for (const l of criterios(cabecalho)) out.push(l); out.push([]); }
    if (colunas.length) out.push(colunas);
    for (const l of linhas) out.push(l);
    return `\ufeff${out.map((r) => r.map(csvCelula).join(';')).join('\r\n')}\r\n`;
  }

  const lib = { fmt, abrev, niceTicks, escala, empilhar, dominio, arcos, arcoPath, barraPath, passoRotulos, marcasQueCabem, criterios, csvCelula, csvTexto, dataBr, corta };
  root.dsChartLib = lib;
  if (typeof document === 'undefined') return; // node (testes): só as funções puras

  // ------------------------------------------------------------------ desenho (navegador)
  const NS = 'http://www.w3.org/2000/svg';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NCORES = 7;
  /** Cor da série: número 1..7 (paleta SAL), token CSS ('ok', 'danger', 'info', 'warn') ou cor CSS. Nunca repete por ciclo silencioso. */
  function cor(c, i) {
    if (typeof c === 'number') return `var(--dsc-${((c - 1) % NCORES) + 1})`;
    if (['ok', 'danger', 'info', 'warn', 'muted'].includes(c)) return `var(--${c})`;
    if (c) return c;
    return i < NCORES ? `var(--dsc-${i + 1})` : 'var(--dsc-outros)';
  }
  const el = (tag, attrs = {}, parent) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v); if (parent) parent.appendChild(e); return e; };
  const txt = (parent, x, y, s, cls, anchor = 'middle') => { const t = el('text', { x: x.toFixed(1), y: y.toFixed(1), class: cls, 'text-anchor': anchor }, parent); t.textContent = s; return t; };

  function dsChart(host, cfg) {
    let atual = null; let ro = null; let ultimaLargura = 0;
    const wrap = document.createElement('div'); wrap.className = 'dsc';
    host.innerHTML = ''; host.appendChild(wrap);
    function desenhar() {
      const c = atual; wrap.innerHTML = '';
      const series = (c.series || []).filter(Boolean);
      const rotulos = c.rotulos || [];
      const formato = c.formato || 'num';
      const vazio = !series.length || series.every((s) => (s.valores || []).every((v) => !num(v)));
      if (vazio) { wrap.innerHTML = `<div class="dsc-vazio">${esc(c.vazio || 'Sem dados para o gráfico no filtro escolhido.')}</div>`; return; }
      // legenda (HTML; ≥ 2 séries ou rosca)
      const tipo = c.tipo || 'barras';
      if (c.legenda !== false && (series.length > 1 || tipo === 'rosca' || c.destaque)) {
        const lg = document.createElement('div'); lg.className = 'dsc-legenda';
        const itens = tipo === 'rosca'
          ? rotulos.map((r, i) => ({ nome: r, cor: cor(series[0].cores?.[i], i), forma: 'q' }))
          : series.map((s, i) => ({ nome: s.nome, cor: cor(s.cor, i), forma: (s.tipo || tipo) === 'linha' ? 'l' : 'q', claro: s.opacidade }));
        if (c.destaque) itens.push({ nome: c.destaque.nome, cor: cor(c.destaque.cor || 'danger', 0), forma: 'q' });
        for (const it of itens) {
          const s = document.createElement('span'); s.className = 'dsc-leg-item';
          const k = document.createElement('i'); k.className = it.forma === 'l' ? 'dsc-key-l' : 'dsc-key-q'; k.style.setProperty('--k', it.cor); if (it.claro) k.style.opacity = it.claro;
          s.appendChild(k); s.appendChild(document.createTextNode(String(it.nome ?? ''))); lg.appendChild(s);
        }
        if (c.notaLegenda) { const n = document.createElement('span'); n.className = 'dsc-leg-nota'; n.textContent = c.notaLegenda; lg.appendChild(n); }
        wrap.appendChild(lg);
      }
      const plot = document.createElement('div'); plot.className = 'dsc-plot'; wrap.appendChild(plot);
      const tip = document.createElement('div'); tip.className = 'dsc-tip'; tip.setAttribute('role', 'status'); tip.hidden = true; plot.appendChild(tip);
      const W = Math.max(280, Math.floor(host.clientWidth || plot.clientWidth || 640));
      ultimaLargura = W;
      const ctx = { c, series, rotulos, formato, W, plot, tip };
      const svg = tipo === 'rosca' ? rosca(ctx) : c.horizontal ? barrasH(ctx) : eixoX(ctx, tipo);
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', c.titulo || 'Gráfico');
      plot.insertBefore(svg, tip);
      if (c.tabela !== false) wrap.appendChild(tabela(ctx));
    }
    function mostrarTip(ctx, x, y, titulo, linhas) {
      const { tip, plot } = ctx;
      tip.innerHTML = '';
      const h = document.createElement('div'); h.className = 'dsc-tip-t'; h.textContent = titulo; tip.appendChild(h);
      for (const l of linhas) {
        const r = document.createElement('div'); r.className = 'dsc-tip-r';
        const k = document.createElement('i'); k.className = 'dsc-key-l'; k.style.setProperty('--k', l.cor); r.appendChild(k);
        const b = document.createElement('b'); b.textContent = l.valor; r.appendChild(b);
        const s = document.createElement('span'); s.textContent = l.nome; r.appendChild(s);
        tip.appendChild(r);
      }
      tip.hidden = false;
      const pw = plot.clientWidth; const tw = tip.offsetWidth; const th = tip.offsetHeight;
      let left = x + 12; if (left + tw > pw - 4) left = Math.max(4, x - tw - 12);
      tip.style.left = `${left}px`; tip.style.top = `${Math.max(4, y - th - 8)}px`;
    }
    const esconder = (ctx) => { ctx.tip.hidden = true; ctx.plot.querySelectorAll('.dsc-on').forEach((e) => e.classList.remove('dsc-on')); };
    /** Alvo de toque/hover/foco (maior que a marca). */
    function alvo(ctx, node, info) {
      node.setAttribute('tabindex', '0');
      node.classList.add('dsc-hit');
      const aria = `${info.titulo}: ${info.linhas().map((l) => `${l.nome} ${l.valor}`).join(', ')}`;
      node.setAttribute('aria-label', aria);
      const ver = (ev) => {
        esconder(ctx); node.classList.add('dsc-on'); info.on?.();
        const r = ctx.plot.getBoundingClientRect();
        let x; let y;
        if (ev && ev.clientX != null && ev.type !== 'focus') { x = ev.clientX - r.left; y = ev.clientY - r.top; } else { const b = node.getBoundingClientRect(); x = b.left - r.left + b.width / 2; y = b.top - r.top + 10; }
        mostrarTip(ctx, x, y, info.titulo, info.linhas());
      };
      node.addEventListener('pointermove', ver);
      node.addEventListener('pointerdown', ver);
      node.addEventListener('focus', ver);
      node.addEventListener('pointerleave', (ev) => { if (ev.pointerType !== 'touch') esconder(ctx); });
      node.addEventListener('blur', () => esconder(ctx));
      if (ctx.c.aoClicar) {
        node.style.cursor = 'pointer';
        node.addEventListener('click', () => ctx.c.aoClicar(info.indice, info.serie ?? null));
        node.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ctx.c.aoClicar(info.indice, info.serie ?? null); } });
      }
    }
    const linhasDoIndice = (ctx, i) => ctx.series.map((s, si) => ({ nome: s.nome || `Série ${si + 1}`, valor: fmt(s.valores?.[i], s.formato || ctx.formato), cor: cor(s.cor, si) }));

    // ---- barras verticais e linhas (categorias no eixo X)
    function eixoX(ctx, tipo) {
      const { c, series, rotulos, formato, W } = ctx;
      const H = c.altura || (W < 500 ? 240 : 280);
      const barras = tipo === 'barras' ? series.filter((s) => (s.tipo || 'barras') === 'barras') : [];
      const linhas = series.filter((s) => (s.tipo || tipo) === 'linha');
      const valsB = barras.map((s) => s.valores || []); const valsL = linhas.map((s) => s.valores || []);
      const [b0, b1] = dominio(valsB, !!c.empilhado); const [l0, l1] = dominio(valsL, false);
      const nt = niceTicks(Math.min(b0, l0), Math.max(b1, l1), H < 260 ? 4 : 5);
      const yLab = Math.max(...nt.ticks.map((t) => fmt(t, formato, true).length));
      const L = Math.min(90, 12 + yLab * 6.6); const R = 12; const T = 12; const B = 28;
      const n = Math.max(rotulos.length, ...series.map((s) => (s.valores || []).length));
      const step = (W - L - R) / Math.max(1, n);
      const y = escala(nt.min, nt.max, H - B, T);
      const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'dsc-svg' });
      for (const t of nt.ticks) { el('line', { x1: L, x2: W - R, y1: y(t).toFixed(1), y2: y(t).toFixed(1), class: t === 0 ? 'dsc-zero' : 'dsc-grid' }, svg); txt(svg, L - 6, y(t) + 4, fmt(t, formato, true), 'dsc-ax', 'end'); }
      const pass = passoRotulos(rotulos.map((r) => corta(r, 14)), W - L - R);
      rotulos.forEach((r, i) => { if (i % pass === 0) txt(svg, L + i * step + step / 2, H - B + 17, corta(r, 14), 'dsc-ax'); });
      if (c.marcador && c.marcador.indice > 0 && c.marcador.indice < n) {
        const mx = L + c.marcador.indice * step;
        el('line', { x1: mx, x2: mx, y1: T, y2: H - B, class: 'dsc-marca' }, svg);
        if (c.marcador.rotulo) txt(svg, mx + 4, T + 10, c.marcador.rotulo, 'dsc-ax', 'start');
      }
      const gB = el('g', {}, svg);
      if (barras.length) {
        const pilhas = c.empilhado ? empilhar(valsB) : null;
        const grupos = c.empilhado ? 1 : barras.length;
        const gap = 2; const bw = Math.max(2, Math.min(28, (step * 0.72 - gap * (grupos - 1)) / grupos));
        const total = bw * grupos + gap * (grupos - 1);
        barras.forEach((s, si) => {
          const sIdx = series.indexOf(s);
          (s.valores || []).forEach((v, i) => {
            const n0 = num(v); if (!n0) return;
            let a; let b;
            if (pilhas) [a, b] = pilhas[si][i]; else { a = 0; b = n0; }
            const x = L + i * step + step / 2 - total / 2 + (c.empilhado ? 0 : si * (bw + gap));
            const yTop = y(Math.max(a, b)); const yBot = y(Math.min(a, b));
            const neg = b < a || (b < 0 && a === 0);
            const ehTopo = !pilhas || si === barras.length - 1 || !barras.slice(si + 1).some((o) => num(o.valores?.[i]) && Math.sign(num(o.valores[i])) === Math.sign(n0));
            const destaque = c.destaque?.teste?.(sIdx, i);
            const p = el('path', { d: barraPath(x, yTop + (pilhas && !ehTopo ? 0 : 0), bw, Math.max(1, yBot - yTop - (pilhas ? 1 : 0)), ehTopo ? 4 : 0, false, neg), fill: destaque ? cor(c.destaque.cor || 'danger', 0) : cor(s.cor, sIdx), class: 'dsc-bar' }, gB);
            const op = (c.esmaecer?.(i) ? 0.45 : 1) * (s.opacidade || 1);
            if (op < 1) p.setAttribute('opacity', op);
          });
        });
      }
      const pontos = [];
      linhas.forEach((s) => {
        const sIdx = series.indexOf(s);
        const pts = (s.valores || []).map((v, i) => (num(v) == null ? null : [L + i * step + step / 2, y(v)]));
        let d = ''; let pen = false;
        pts.forEach((p) => { if (!p) { pen = false; return; } d += `${pen ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`; pen = true; });
        el('path', { d, class: 'dsc-line', stroke: cor(s.cor, sIdx), 'stroke-dasharray': s.tracejado ? '5 4' : null }, svg);
        const poucos = pts.filter(Boolean).length <= 16;
        pts.forEach((p, i) => { if (!p) return; const dot = el('circle', { cx: p[0].toFixed(1), cy: p[1].toFixed(1), r: poucos ? 3.5 : 0, class: 'dsc-dot', fill: cor(s.cor, sIdx) }, svg); (pontos[i] = pontos[i] || []).push(dot); });
      });
      // rótulos diretos (só série única de barras com poucos itens)
      if (barras.length === 1 && !linhas.length && n <= 12 && step > 44 && c.rotulosValores !== false) {
        (barras[0].valores || []).forEach((v, i) => { if (!num(v)) return; txt(svg, L + i * step + step / 2, (num(v) >= 0 ? y(v) - 5 : y(v) + 13), fmt(v, formato, true), 'dsc-val'); });
      }
      // camada de alvos: uma faixa por categoria com régua vertical (todas as séries no mesmo tooltip)
      const regua = el('line', { y1: T, y2: H - B, class: 'dsc-regua', visibility: 'hidden' }, svg);
      for (let i = 0; i < n; i++) {
        const xr = L + i * step;
        const hit = el('rect', { x: xr.toFixed(1), y: T, width: step.toFixed(1), height: H - B - T, fill: 'transparent' }, svg);
        alvo(ctx, hit, {
          indice: i, titulo: String(rotulos[i] ?? i + 1), linhas: () => linhasDoIndice(ctx, i),
          on: () => { const cx = (xr + step / 2).toFixed(1); regua.setAttribute('x1', cx); regua.setAttribute('x2', cx); regua.setAttribute('visibility', linhas.length ? 'visible' : 'hidden'); (pontos[i] || []).forEach((d) => d.classList.add('dsc-on')); },
        });
        hit.addEventListener('pointerleave', () => regua.setAttribute('visibility', 'hidden'));
        hit.addEventListener('blur', () => regua.setAttribute('visibility', 'hidden'));
      }
      return svg;
    }
    // ---- barras horizontais (categorias no eixo Y; bom para nomes longos e rankings)
    function barrasH(ctx) {
      const { c, series, rotulos, formato, W } = ctx;
      const vals = series.map((s) => s.valores || []);
      const n = rotulos.length; const grupos = c.empilhado ? 1 : series.length;
      const linha = Math.max(24, grupos * 12 + 12);
      const maxLab = Math.max(...rotulos.map((r) => String(r ?? '').length));
      const L = Math.min(Math.round(W * 0.38), 16 + Math.min(maxLab, 34) * 6.6);
      const unica = series.length === 1;
      const T = 4; const B = 24;
      const H = T + n * linha + B;
      const [d0, d1] = dominio(vals, !!c.empilhado);
      // 228: o valor escrito na ponta da barra precisa de lugar do lado para onde ela aponta. Barra negativa aponta para a
      // esquerda: sem a folga, o valor caía em cima do nome da categoria (tela estreita). Só negativos: a folga da direita sai.
      const R = unica ? (d0 < 0 && d1 <= 0 ? 16 : 76) : 16;
      const Lv = unica && d0 < 0 ? 76 : 0;
      const nt = niceTicks(d0, d1, W < 500 ? 3 : 5);
      const x = escala(nt.min, nt.max, L + Lv, W - R);
      const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'dsc-svg' });
      const rotT = nt.ticks.map((t) => fmt(t, formato, true));
      const cabe = marcasQueCabem(nt.ticks, rotT, W - R - L - Lv); // 228: em tela estreita, menos marcas (os rótulos encostavam)
      nt.ticks.forEach((t, i) => { if (!cabe[i]) return; el('line', { y1: T, y2: H - B, x1: x(t).toFixed(1), x2: x(t).toFixed(1), class: t === 0 ? 'dsc-zero' : 'dsc-grid' }, svg); const sai = x(t) + rotT[i].length * 3.1 > W - 2; txt(svg, sai ? W - 2 : x(t), H - B + 16, rotT[i], 'dsc-ax', sai ? 'end' : 'middle'); }); // rótulo da última marca não sai da área
      const pilhas = c.empilhado ? empilhar(vals) : null;
      const gap = 2; const bh = Math.max(6, Math.min(18, (linha - 10 - gap * (grupos - 1)) / grupos));
      rotulos.forEach((r, i) => {
        const y0 = T + i * linha;
        txt(svg, L - 8, y0 + linha / 2 + 4, corta(r, Math.max(8, Math.floor((L - 16) / 6.6))), 'dsc-ax', 'end');
        series.forEach((s, si) => {
          const v = num(s.valores?.[i]); if (!v) return;
          const [a, b] = pilhas ? pilhas[si][i] : [0, v];
          const yy = y0 + (linha - (bh * grupos + gap * (grupos - 1))) / 2 + (c.empilhado ? 0 : si * (bh + gap));
          const xa = x(Math.min(a, b)); const xb = x(Math.max(a, b));
          const destaque = c.destaque?.teste?.(si, i);
          el('path', { d: barraPath(xa, yy, Math.max(1, xb - xa), bh, 4, true, b < a || (b < 0 && a === 0)), fill: destaque ? cor(c.destaque.cor || 'danger', 0) : cor(s.cor, si), class: 'dsc-bar' }, svg);
          if (unica) txt(svg, (v >= 0 ? xb + 6 : xa - 6), yy + bh / 2 + 4, fmt(v, formato, true), 'dsc-val', v >= 0 ? 'start' : 'end');
        });
        const hit = el('rect', { x: 0, y: y0, width: W, height: linha, fill: 'transparent' }, svg);
        alvo(ctx, hit, { indice: i, titulo: String(r ?? ''), linhas: () => linhasDoIndice(ctx, i) });
      });
      return svg;
    }
    // ---- rosca (parte de um todo; até 7 fatias, o resto deve vir somado em "Outros")
    function rosca(ctx) {
      const { c, series, rotulos, formato, W } = ctx;
      const s = series[0]; const vals = s.valores || [];
      const H = c.altura || 220; const size = Math.min(H, W);
      const cx = W / 2; const cy = H / 2; const rE = size / 2 - 6; const rI = rE * 0.62;
      const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'dsc-svg' });
      const arcs = arcos(vals); const total = arcs.reduce((a, b) => a + b.valor, 0);
      const gapA = arcs.filter((a) => a.frac > 0).length > 1 ? 0.012 : 0;
      arcs.forEach((a, i) => {
        if (!a.frac) return;
        const p = el('path', { d: arcoPath(cx, cy, rE, rI, a.inicio + gapA, Math.max(a.inicio + gapA + 0.001, a.fim - gapA)), fill: cor(s.cores?.[i], i), class: 'dsc-arc' }, svg);
        alvo(ctx, p, { indice: i, titulo: String(rotulos[i] ?? ''), linhas: () => [{ nome: `${fmt(a.frac * 100, 'pct')} do total`, valor: fmt(a.valor, formato), cor: cor(s.cores?.[i], i) }] });
      });
      txt(svg, cx, cy - 2, fmt(total, formato, true), 'dsc-centro');
      txt(svg, cx, cy + 16, c.rotuloTotal || 'Total', 'dsc-ax');
      return svg;
    }
    // ---- tabela do gráfico (acessível; o mesmo dado sem passar o mouse)
    function tabela(ctx) {
      const { c, series, rotulos, formato } = ctx;
      const d = document.createElement('details'); d.className = 'dsc-tabela';
      const sm = document.createElement('summary'); sm.textContent = 'Ver os números do gráfico'; d.appendChild(sm);
      const w = document.createElement('div'); w.className = 'ds-table-wrap';
      const t = document.createElement('table'); t.className = 'ds-table';
      const hr = t.createTHead().insertRow();
      const th0 = document.createElement('th'); th0.textContent = c.rotuloCategoria || ''; hr.appendChild(th0);
      for (const s of series) { const th = document.createElement('th'); th.className = 'ds-num'; th.textContent = s.nome || ''; hr.appendChild(th); }
      if ((c.tipo || '') === 'rosca') { const th = document.createElement('th'); th.className = 'ds-num'; th.textContent = '%'; hr.appendChild(th); }
      const tb = t.createTBody();
      const arcs = (c.tipo || '') === 'rosca' ? arcos(series[0].valores || []) : null;
      rotulos.forEach((r, i) => {
        const tr = tb.insertRow(); const td = tr.insertCell(); td.textContent = String(r ?? '');
        for (const s of series) { const v = tr.insertCell(); v.className = 'ds-num'; v.textContent = fmt(s.valores?.[i], s.formato || formato); }
        if (arcs) { const v = tr.insertCell(); v.className = 'ds-num'; v.textContent = fmt(arcs[i].frac * 100, 'pct'); }
      });
      w.appendChild(t); d.appendChild(w); return d;
    }

    const api = {
      atualizar(novo) { atual = { ...novo }; desenhar(); return api; },
      destruir() { ro?.disconnect(); host.innerHTML = ''; },
    };
    api.atualizar(cfg);
    if (typeof ResizeObserver !== 'undefined') {
      let raf = 0;
      ro = new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { const w = Math.floor(host.clientWidth); if (w && Math.abs(w - ultimaLargura) > 8 && host.isConnected) desenhar(); }); });
      ro.observe(host);
    }
    return api;
  }
  /** Devolve o HTML de um contêiner que recebe o gráfico assim que entrar na página (útil em templates de string). */
  let seq = 0;
  function dsChartSlot(cfg, classe = '') {
    const id = `dsc-slot-${++seq}`;
    const tenta = (n) => { const h = document.getElementById(id); if (h) dsChart(h, cfg); else if (n < 40) requestAnimationFrame(() => tenta(n + 1)); };
    requestAnimationFrame(() => tenta(0));
    return `<div id="${id}" class="dsc-host ${esc(classe)}"></div>`;
  }

  function dsRelatorioHead(host, cfg = {}) {
    const linhas = criterios(cfg).filter(([k]) => k !== 'Relatório');
    host.classList.add('ds-rel-head');
    host.innerHTML = `${cfg.titulo ? `<div class="ds-rel-titulo">${esc(cfg.titulo)}</div>` : ''}<dl class="ds-rel-crit">${linhas.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`;
    return host;
  }
  function dsCsv(nome, dados) {
    const blob = new Blob([csvTexto(dados)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = /\.csv$/i.test(nome) ? nome : `${nome}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  root.dsChart = dsChart;
  root.dsChartSlot = dsChartSlot;
  root.dsRelatorioHead = dsRelatorioHead;
  root.dsRelatorioCriterios = criterios;
  root.dsCsv = dsCsv;
})(typeof window !== 'undefined' ? window : globalThis);
