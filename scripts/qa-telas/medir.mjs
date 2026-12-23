// Frente 205 — QA de telas: as MEDIÇÕES de uma tela. `medir` roda DENTRO do navegador (page.evaluate), por isso é uma
// função só, sem nada de fora: tudo o que ela usa está dentro dela. Devolve { problemas, avisos }, cada item
// { tipo, detalhe }. O que cada tipo significa e quando é exceção: docs/QA-TELAS.md.
//
// A tela medida é a ÚLTIMA janela aberta (dialog[open]); sem janela aberta, a página inteira.

/* eslint-disable no-undef */
export function medir(opcoes) {
  const { celular, permissoes = [], ignorar = [], largura } = opcoes || {};
  // largura da TELA do aparelho: no celular, quando a página passa da largura, o navegador afasta o zoom e innerWidth
  // cresce junto (a página "cabe" e o defeito some da conta) — por isso vale a largura informada por quem chama
  const vw = largura || innerWidth; const vh = innerHeight;
  const problemas = []; const avisos = [];
  const por = (lista, tipo, itens, max = 6) => { const u = [...new Set(itens)]; if (u.length) lista.push({ tipo, detalhe: `(${u.length}) ${u.slice(0, max).join(' | ')}`, itens: u.slice(0, 40) }); };

  // exceções aceitas (scripts/qa-telas/excecoes.mjs): por texto (medições de texto) e por bloco da tela (as demais)
  const regras = ignorar.map((g) => ({ tipo: g.tipo, re: new RegExp(g.texto || '', g.flags || ''), dentro: g.dentro || null }));
  const aceito = (tipo, achado, frase, el) => regras.some((g) => g.tipo === tipo && (g.re.test(achado) || g.re.test(frase)) && (!g.dentro || el.closest(g.dentro)));
  const isento = (tipo, el) => regras.some((g) => g.tipo === tipo && g.dentro && el.closest(g.dentro) && g.re.test(el.textContent || ''));

  const janelas = [...document.querySelectorAll('dialog[open]')];
  const dlg = janelas[janelas.length - 1] || null;
  const raiz = dlg || document.body;

  const estilos = new WeakMap();
  const cs = (el) => { let s = estilos.get(el); if (!s) { s = getComputedStyle(el); estilos.set(el, s); } return s; };
  const visiveis = new WeakMap();
  /** Na tela de verdade: com caixa, sem visibility:hidden e sem estar dentro de algo transparente. */
  const vis = (el) => {
    if (visiveis.has(el)) return visiveis.get(el);
    let ok = el.getClientRects().length > 0;
    if (ok) { const s = cs(el); ok = s.visibility !== 'hidden' && s.visibility !== 'collapse'; }
    if (ok) { const r = el.getBoundingClientRect(); ok = r.width > 0 && r.height > 0; }
    if (ok) for (let p = el; p && p !== document.documentElement; p = p.parentElement) { if (Number(cs(p).opacity) === 0) { ok = false; break; } }
    visiveis.set(el, ok);
    return ok;
  };
  const nome = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${[...el.classList].slice(0, 2).map((c) => `.${c}`).join('')}`;
  const texto = (el) => (el.textContent || el.getAttribute('aria-label') || el.placeholder || el.value || el.title || '').replace(/\s+/g, ' ').trim().slice(0, 28);
  const rotulo = (el) => `${nome(el)} "${texto(el)}"`;
  const rolaX = (el) => { const o = cs(el).overflowX; return o === 'auto' || o === 'scroll'; };
  /** Está dentro de um bloco que rola de lado (tabela larga no próprio quadro, barra de abas): não é transbordo. */
  const dentroDeRolagem = (el) => { for (let p = el.parentElement; p && p !== document.body && p !== dlg; p = p.parentElement) if (rolaX(p) && p.scrollWidth > p.clientWidth) return true; return false; };

  // ------------------------------------------------------------------ 1. transbordo horizontal (página e janela)
  const larguraPagina = Math.max(document.documentElement.scrollWidth, innerWidth);
  if (larguraPagina > vw + 1) problemas.push({ tipo: 'transbordo-pagina', detalhe: `a página tem ${larguraPagina} px de largura numa tela de ${vw} px` });
  if (dlg) {
    const r = dlg.getBoundingClientRect();
    if (dlg.scrollWidth > dlg.clientWidth + 1) problemas.push({ tipo: 'transbordo-janela', detalhe: `${nome(dlg)}: conteúdo com ${dlg.scrollWidth} px numa janela de ${dlg.clientWidth} px` });
    if (r.width > vw + 1 || r.left < -1 || r.right > vw + 1) problemas.push({ tipo: 'transbordo-janela', detalhe: `${nome(dlg)}: a janela (${Math.round(r.left)} a ${Math.round(r.right)} px) passa da tela de ${vw} px` });
  }
  const paineis = [];
  for (const el of raiz.querySelectorAll('.com-pane, .fr-pane, [class*="pane"], .mod-dlg-body, .ds-dlg-body, .ds-page, form')) {
    if (vis(el) && rolaX(el) && el.scrollWidth > el.clientWidth + 2) paineis.push(`${nome(el)} ${el.scrollWidth}>${el.clientWidth}`);
  }
  por(problemas, 'transbordo-janela', paineis.map((p) => `painel rola de lado: ${p}`));
  const fora = [];
  for (const el of raiz.querySelectorAll('button, input, select, textarea, table, label, a, h1, h2, h3, h4, p, img, summary')) {
    if (!vis(el)) continue;
    const r = el.getBoundingClientRect();
    if ((r.right > vw + 2 || r.left < -2) && !dentroDeRolagem(el) && cs(el).position !== 'fixed' && !isento('fora-da-tela', el)) fora.push(`${rotulo(el)} vai de ${Math.round(r.left)} a ${Math.round(r.right)} px`);
  }
  por(problemas, 'fora-da-tela', fora);
  const abas = [];
  for (const nav of raiz.querySelectorAll('nav.tabs, nav.ds-tabs, [role=tablist]')) if (vis(nav) && nav.scrollWidth > nav.clientWidth + 2 && !rolaX(nav)) abas.push(nome(nav));
  por(problemas, 'abas-cortadas', abas);

  // ------------------------------------------------------------------ 2. alvo de toque menor que 40 px (só no celular)
  // Tamanho de leiaute (offsetWidth/offsetHeight): não muda com a animação de abrir a janela, que encolhe o desenho
  // por um instante. Se o desenho estiver menor que o leiaute, é animação e vira só aviso.
  if (celular) {
    const pequenos = []; const animados = [];
    const linhaDeTexto = (el) => { // link no meio de uma frase: o alvo é a linha do texto (não se mede)
      if (el.tagName !== 'A') return false;
      const p = el.parentElement; if (!p) return false;
      return [...p.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1);
    };
    for (const el of raiz.querySelectorAll('button, a, select, summary, [role=button], [role=tab], input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=range]), textarea')) {
      if (!vis(el) || el.disabled || linhaDeTexto(el) || isento('toque', el)) continue;
      if (el.tagName === 'A' && !el.getAttribute('href') && !el.onclick && !Object.keys(el.dataset).length && el.getAttribute('role') !== 'button') continue;
      let w = el.offsetWidth; let h = el.offsetHeight;
      const r = el.getBoundingClientRect();
      if (!w && !h) { w = r.width; h = r.height; } // elemento em linha sem caixa de leiaute própria
      // a área de toque pode ser maior que o desenho: ::before/::after posicionados em volta do elemento
      for (const pseudo of ['::before', '::after']) {
        const s = getComputedStyle(el, pseudo);
        if (s.content !== 'none' && s.position === 'absolute') { const ph = parseFloat(s.height); const pw = parseFloat(s.width); if (ph > h) h = ph; if (pw > w) w = pw; }
      }
      const curto = h < 39.5; const estreito = w < 31.5;
      if (curto || estreito) pequenos.push(`${rotulo(el)} ${Math.round(w)}×${Math.round(h)}`);
      else if (r.height < 39.5) animados.push(`${rotulo(el)} desenhado com ${Math.round(r.height)} px, leiaute ${h} px`);
    }
    por(problemas, 'toque', pequenos, 8);
    por(avisos, 'toque-animacao', animados, 4);
  }

  // ------------------------------------------------------------------ 3. texto cortado
  const cortados = []; const reticencias = [];
  const ROTULOS = 'button, th, label, legend, summary, h1, h2, h3, h4, .ds-badge, .badge, option';
  for (const el of raiz.querySelectorAll('button, th, td, label, legend, summary, h1, h2, h3, h4, span, b, strong, a, div, p, small')) {
    if (el.scrollWidth <= el.clientWidth + 1 || el.clientWidth < 4) continue; // menos de 4 px: texto só para leitor de tela
    const s = cs(el);
    if (s.overflowX !== 'hidden' && s.overflowX !== 'clip') continue;
    if (!vis(el) || !texto(el) || el.querySelector('table, img, svg, canvas, input, select, textarea') || isento('texto-cortado', el)) continue;
    if ([...el.children].some((c) => c.scrollWidth > c.clientWidth + 1 && ['hidden', 'clip'].includes(cs(c).overflowX))) continue; // conta só o mais interno
    (el.matches(ROTULOS) ? cortados : reticencias).push(`${rotulo(el)} ${el.scrollWidth}>${el.clientWidth}`);
  }
  por(problemas, 'texto-cortado', cortados);
  por(avisos, 'texto-com-reticencias', reticencias, 4);

  // ------------------------------------------------------------------ 4. imagem quebrada
  const imagens = [];
  for (const img of raiz.querySelectorAll('img')) if (vis(img) && img.complete && img.naturalWidth === 0 && img.getAttribute('src') && !isento('imagem-quebrada', img)) imagens.push(`${nome(img)} ${String(img.getAttribute('src')).slice(0, 60)}`);
  por(problemas, 'imagem-quebrada', imagens);

  // ------------------------------------------------------------------ 5. texto: data crua, telefone cru, código interno
  const DDD = new Set('11 12 13 14 15 16 17 18 19 21 22 24 27 28 31 32 33 34 35 37 38 41 42 43 44 45 46 47 48 49 51 53 54 55 61 62 63 64 65 66 67 68 69 71 73 74 75 77 79 81 82 83 84 85 86 87 88 89 91 92 93 94 95 96 97 98 99'.split(' '));
  const telefone = (n) => { // sequência só de dígitos que é um telefone brasileiro sem máscara
    let x = n; if ((x.length === 12 || x.length === 13) && x.startsWith('55')) x = x.slice(2);
    if (!DDD.has(x.slice(0, 2))) return false;
    return (x.length === 11 && x[2] === '9') || (x.length === 10 && /[2-5]/.test(x[2]));
  };
  const perms = new Set(permissoes);
  const datas = []; const fones = []; const codigos = [];
  const olhar = (frase, el) => {
    if (frase.length < 4) return;
    const perto = (i, n) => frase.slice(Math.max(0, i - 18), i + n + 18).trim();
    for (const m of frase.matchAll(/(?<![\w/.-])(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:[0-2]\d|3[01])(?:[T ]\d{2}:\d{2}(?::\d{2})?)?(?![\w-])/g)) if (!aceito('data-crua', m[0], frase, el)) datas.push(`"${perto(m.index, m[0].length)}"`);
    for (const m of frase.matchAll(/(?<![\d:])(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?![\d:])/g)) if (!aceito('data-crua', m[0], frase, el)) datas.push(`"${perto(m.index, m[0].length)}" (com segundos)`);
    for (const m of frase.matchAll(/(?<![\d.,/-])\d{10,13}(?![\d.,/-])/g)) if (telefone(m[0]) && !aceito('telefone-cru', m[0], frase, el)) fones.push(`"${perto(m.index, m[0].length)}"`);
    for (const m of frase.matchAll(/(?<![\w@./{-])[a-z][a-z0-9]*(?:_[a-z0-9]+)+(?![\w@(}]|\.[a-z]{2,4}\b)/g)) if (!aceito('codigo-interno', m[0], frase, el)) codigos.push(`"${m[0]}" em "${perto(m.index, m[0].length)}"`);
    for (const m of frase.matchAll(/(?<![\w-])P-\d{1,3}[a-z]?(?![\w-])/g)) if (!aceito('codigo-interno', m[0], frase, el)) codigos.push(`"${m[0]}" em "${perto(m.index, m[0].length)}"`);
    for (const m of frase.matchAll(/(?<![\w@./-])[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+(?![\w@-])/g)) if (perms.has(m[0]) && !aceito('codigo-interno', m[0], frase, el)) codigos.push(`permissão "${m[0]}" em "${perto(m.index, m[0].length)}"`);
  };
  const FORA_DO_TEXTO = 'script, style, noscript, code, pre, kbd, samp, textarea, template, [data-qa-ignorar]';
  const andar = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
  for (let n = andar.nextNode(); n; n = andar.nextNode()) {
    const frase = n.textContent.replace(/\s+/g, ' ').trim();
    if (frase.length < 4) continue;
    const el = n.parentElement;
    if (!el || el.closest(FORA_DO_TEXTO)) continue;
    if (el.tagName === 'OPTION') { const sel = el.closest('select'); if (!sel || !vis(sel)) continue; } else if (!vis(el)) continue;
    olhar(frase, el);
  }
  for (const el of raiz.querySelectorAll('input[placeholder], textarea[placeholder]')) if (vis(el)) olhar(el.placeholder, el);
  por(problemas, 'data-crua', datas);
  por(problemas, 'telefone-cru', fones);
  por(problemas, 'codigo-interno', codigos);

  return { problemas, avisos, janela: dlg ? nome(dlg) : null, largura: vw, altura: vh };
}
