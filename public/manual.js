// Frente 185 — 📘 MANUAL DA PLATAFORMA (dentro da própria plataforma). Só leitura, para qualquer pessoa logada.
//  - 198: IMAGENS das telas. Capítulo e tarefa aceitam "imagens": [{ arquivo, legenda, alt }] (arquivos em
//    public/manual/img/, pedidos só quando chegam perto da tela — loading="lazy"). Clicar na imagem amplia numa janela
//    simples (fecha com Esc, ✕ ou clique fora). Como capturar e nomear: docs/MANUAL.md.
//  - Abre pelo cartão "Ajuda › Manual" (botão #btnManual do rail; computador e celular), pela busca da tela inicial
//    (resultados do tipo "Manual") e pelo botão "❓ Manual" que aparece no cabeçalho de cada módulo aberto.
//  - Nada pesa no carregamento do painel: o índice (GET /api/manual/indice) só é pedido quando o Manual abre ou quando
//    um módulo abre pela primeira vez (para o botão "❓"); o texto de cada módulo (GET /api/manual/modulo/:id) vem ao
//    abrir o capítulo; a pesquisa carrega o restante em segundo plano e monta o índice de busca na memória.
//  - SELO DE ACESSO: cada capítulo declara qual permissão dá acesso à tela ("acesso"). A conta usa as permissões que
//    GET /api/me devolve para quem está logado (state.me.permissions — userPermissions() do servidor) e o papel de
//    administrador. O Manual mostra TODO o texto para todos; quem não tem o acesso vê "🔒 Sem acesso" e continua lendo.
//    O Manual nunca dá acesso: "Abrir esta tela" só clica no botão do módulo, que tem as regras de sempre.
//  - Endereço compartilhável: /#manual, /#manual/<modulo>, /#manual/<modulo>/<capitulo>.
//  Conteúdo: public/manual/*.json. Como acrescentar capítulo: docs/MANUAL.md. Cobertura: test/185-manual.test.js.
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const fmt = (t) => esc(t).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>'); // **nome do botão** → negrito
  const semMarca = (t) => String(t ?? '').replace(/\*\*/g, '');
  const celular = () => window.matchMedia('(max-width: 800px)').matches;
  const MIN = 2;
  // 206 — pergunta em linguagem comum: palavras de ligação não contam, cada palavra vale pelo radical e casa no começo
  // de uma palavra do texto, e com três palavras ou mais pode faltar uma. É a mesma conta de buscarManual (src/manual.js).
  const LIGACAO = new Set('a o as os um uma uns umas de do da dos das no na nos nas em para pra pro por pelo pela que e ou com sem se eu meu minha ao aos como onde qual quando quem esta este esse essa isso foi ser ter tem quer quero quis preciso posso pode fazer faco faz fez dar dou deu nao sim ja la aqui muito mais'.split(' '));
  const FINAIS = ['mente', 'acoes', 'acao', 'ando', 'endo', 'indo', 'aram', 'eram', 'iram', 'avam', 'ados', 'idos', 'adas', 'idas', 'ava', 'iam', 'ado', 'ido', 'ada', 'ida', 'ar', 'er', 'ir', 'ou', 'eu', 'iu', 'ei', 'ia', 'as', 'os', 'es', 'a', 'o', 'e', 's'];
  function radical(p) {
    if (p.length < 5 || /\d/.test(p)) return p;
    for (const f of FINAIS) if (p.endsWith(f) && p.length - f.length >= 4) return p.slice(0, p.length - f.length);
    return p;
  }
  function palavrasDaBusca(termo) {
    const todas = norm(termo).split(/[^a-z0-9]+/).filter(Boolean);
    const uteis = todas.filter((p) => !LIGACAO.has(p));
    const usar = (uteis.length ? uteis : todas).slice(0, 6);
    return [...new Set(usar)].map((palavra) => { const r = radical(palavra); return { palavra, radical: r, re: new RegExp(`(?:^|[^a-z0-9])${r}`) }; });
  }
  /** Nota do capítulo (menor é melhor) ou null. `trechos` = [{ peso, n }]. Devolve { nota, melhor (índice), pos }. */
  function notaDoCapitulo(trechos, palavras, tituloModulo) {
    const pesos = palavras.map(() => null);
    let melhor = -1; let melhorQtd = 0; let melhorPeso = 99; let melhorExatas = 0; let todasPeso = null;
    trechos.forEach(({ peso, n }, idx) => {
      let qtd = 0; let exatas = 0;
      palavras.forEach((p, i) => { if (p.re.test(n)) { qtd++; if (n.includes(p.palavra)) exatas++; if (pesos[i] == null || peso < pesos[i]) pesos[i] = peso; } });
      if (qtd === palavras.length && (todasPeso == null || peso < todasPeso)) todasPeso = peso;
      if (qtd > melhorQtd || (qtd === melhorQtd && qtd > 0 && (exatas > melhorExatas || (exatas === melhorExatas && peso < melhorPeso)))) { melhor = idx; melhorQtd = qtd; melhorPeso = peso; melhorExatas = exatas; }
    });
    palavras.forEach((p, i) => { if (pesos[i] == null && p.re.test(tituloModulo)) pesos[i] = 2.5; });
    const faltam = pesos.filter((x) => x == null).length;
    if (faltam && (palavras.length < 3 || faltam > 1)) return null;
    let nota = pesos.reduce((s, x) => s + (x == null ? 0 : x), 0) / (palavras.length - faltam);
    if (todasPeso != null) nota = Math.min(nota, todasPeso - 0.5);
    if (faltam) nota += 10;
    if (melhor < 0) return { nota, melhor: -1, pos: 0 };
    const m = palavras.map((p) => { const t = trechos[melhor].n; const i = t.indexOf(p.palavra); return i >= 0 ? i : t.search(p.re); }).filter((x) => x >= 0);
    return { nota, melhor, pos: Math.min(...m) };
  }
  const SEM_ACESSO = '🔒 Sem acesso — você ainda não tem acesso a esta função. Para usar, peça ao seu superior ou ao administrador.';
  const ABA_ATTR = /pane$|^dp$|tab$|sub$|^ct$/i; // data-fpane, data-cpane, data-dp, data-p170tab, data-rsub, data-ct…

  const E = { indice: null, pedindoIndice: null, mods: new Map(), pedindo: new Map(), busca: null, pedindoTudo: null, rota: { mod: '', cap: '' }, termo: '' };

  // ------------------------------------------------------------------ dados
  async function pegar(url) {
    const r = await fetch(url, { credentials: 'same-origin' });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Não foi possível carregar o Manual agora.');
    return r.json();
  }
  function carregarIndice() {
    if (E.indice) return Promise.resolve(E.indice);
    if (!E.pedindoIndice) E.pedindoIndice = pegar('/api/manual/indice').then((j) => { E.indice = j; return j; }).finally(() => { E.pedindoIndice = null; });
    return E.pedindoIndice;
  }
  function carregarModulo(id) {
    if (E.mods.has(id)) return Promise.resolve(E.mods.get(id));
    if (!E.pedindo.has(id)) E.pedindo.set(id, pegar(`/api/manual/modulo/${encodeURIComponent(id)}`).then((j) => { E.mods.set(id, j); return j; }).finally(() => E.pedindo.delete(id)));
    return E.pedindo.get(id);
  }
  /** Carrega o texto de todos os módulos (poucos de cada vez) e monta o índice de busca na memória. */
  function carregarTudo() {
    if (E.busca) return Promise.resolve(E.busca);
    if (E.pedindoTudo) return E.pedindoTudo;
    E.pedindoTudo = (async () => {
      const ind = await carregarIndice();
      const fila = ind.modulos.map((m) => m.id);
      const um = async () => { while (fila.length) { const id = fila.shift(); try { await carregarModulo(id); } catch { /* fica fora da busca */ } } };
      await Promise.all([um(), um(), um(), um()]);
      const lista = [];
      for (const mi of ind.modulos) {
        const m = E.mods.get(mi.id);
        if (!m) continue;
        for (const c of m.capitulos || []) {
          const t = [[0, c.titulo, '']];
          (c.tarefas || []).forEach((x, i) => { t.push([1, x.titulo, `t${i}`]); (x.passos || []).forEach((p) => t.push([3, p, `t${i}`])); });
          if (c.chaves?.length) t.push([2, c.chaves.join(' · '), '']);
          if (c.serve) t.push([3, c.serve, 'serve']);
          (c.regras || []).forEach((r) => t.push([3, r, 'regras']));
          (c.duvidas || []).forEach((d, i) => { t.push([3, d[0], `d${i}`]); t.push([3, d[1], `d${i}`]); });
          // 202 (P-198d): legenda e texto alternativo das imagens entram na pesquisa (o mesmo que src/manual.js › trechosDoCapitulo)
          const figuras = (figs, ancora) => (Array.isArray(figs) ? figs : []).forEach((f) => { if (f?.legenda) t.push([3, f.legenda, ancora]); if (f?.alt) t.push([3, f.alt, ancora]); });
          figuras(c.imagens, '');
          (c.tarefas || []).forEach((x, i) => figuras(x.imagens, `t${i}`));
          const trechos = t.map(([peso, texto, ancora]) => { const limpo = semMarca(texto); return { peso, texto: limpo, n: norm(limpo), ancora }; });
          lista.push({ mod: mi, cap: c, trechos, modN: norm(mi.titulo) });
        }
      }
      E.busca = lista;
      return lista;
    })().finally(() => { E.pedindoTudo = null; });
    return E.pedindoTudo;
  }

  // ------------------------------------------------------------------ acesso (as mesmas permissões de GET /api/me)
  const eu = () => (typeof state === 'object' && state && state.me) || null;
  function temAcesso(a) {
    if (!a || a.todos) return true;
    const me = eu();
    if (!me) return false;
    const admin = me.role === 'admin' || !!me.is_superadmin;
    if (a.admin) return admin;
    const minhas = new Set(me.permissions || []);
    return admin || (a.perms || []).some((p) => minhas.has(p));
  }
  function quemTemAcesso(a) {
    if (!a || a.todos) return `<p>Todas as pessoas com login na plataforma.${a?.nota ? ` ${fmt(a.nota)}` : ''}</p>`;
    if (a.admin) return `<p>Só o <b>administrador</b> da empresa.${a.nota ? ` ${fmt(a.nota)}` : ''}</p>`;
    const rot = E.indice?.permissoes || {};
    const itens = (a.perms || []).map((p) => `<li>${esc(rot[p] || p)}</li>`).join('');
    return `<p>O administrador (que tem todos os acessos) e quem recebeu ${a.perms?.length > 1 ? 'uma destas permissões' : 'esta permissão'}:</p><ul>${itens}</ul>${a.nota ? `<p>${fmt(a.nota)}</p>` : ''}<p class="mn-fraco">Quem dá as permissões é o administrador, em <b>⚙️ Ajustes › 👤 Usuários</b>.</p>`;
  }
  const cadeado = (a) => (temAcesso(a) ? '' : '<span class="mn-cad" title="Sem acesso: você ainda não tem acesso a esta função" aria-label="Sem acesso">🔒</span>');
  function selo(a, mod, cap) {
    if (a?.info) return '';
    if (!temAcesso(a)) return `<div class="ds-alert warn mn-selo mn-selo-nao" role="note"><div>${esc(SEM_ACESSO)}</div></div>`;
    const alvo = (cap?.botao || mod?.btn) ? `<button type="button" class="btn primary small" data-mn-abrir>Abrir esta tela</button>` : '';
    return `<div class="ds-alert ok mn-selo mn-selo-sim" role="note"><span>✅ Você tem acesso</span>${alvo}</div>`;
  }

  // ------------------------------------------------------------------ imagens das telas (198)
  const IMG_OK = /^[a-z0-9][a-z0-9-]*\.(?:webp|jpg|png)$/; // só nome de arquivo da pasta public/manual/img/ (sem barra, sem "..")
  /** Figuras de um capítulo ou de uma tarefa: imagem (texto alternativo obrigatório) + legenda; o clique amplia. */
  function figuras(lista) {
    const ok = (Array.isArray(lista) ? lista : []).filter((x) => x && IMG_OK.test(String(x.arquivo || '')) && String(x.alt || '').trim());
    if (!ok.length) return '';
    return `<div class="mn-figs">${ok.map((x) => {
      const dim = x.largura > 0 && x.altura > 0 ? ` width="${Number(x.largura)}" height="${Number(x.altura)}"` : '';
      return `<figure class="mn-fig"><button type="button" class="mn-fig-btn" data-mn-img="${esc(x.arquivo)}" data-mn-leg="${esc(semMarca(x.legenda || ''))}" title="Clique para ampliar" aria-label="Ampliar a imagem: ${esc(x.alt)}"><img src="/manual/img/${esc(x.arquivo)}" alt="${esc(x.alt)}" loading="lazy" decoding="async"${dim} /><span class="mn-fig-lupa" aria-hidden="true">🔍 Ampliar</span></button>${x.legenda ? `<figcaption>${fmt(x.legenda)}</figcaption>` : ''}</figure>`;
    }).join('')}</div>`;
  }
  let zoom = null;
  /** Janela de ampliar: um <dialog> por cima do Manual. Esc e ✕ fecham; clique fora da imagem também. */
  function ampliar(botao) {
    const img = botao.querySelector('img');
    if (!img) return;
    if (!zoom) {
      zoom = document.createElement('dialog');
      zoom.id = 'mnZoom';
      zoom.className = 'mn-zoom';
      zoom.setAttribute('aria-label', 'Imagem ampliada');
      zoom.innerHTML = `<header class="mn-zoom-head"><span class="mn-zoom-leg"></span><button type="button" class="mn-zoom-x" data-mn-zoom-x aria-label="Fechar a imagem ampliada" title="Fechar (Esc)">✕</button></header>
        <div class="mn-zoom-corpo"><img alt="" /></div>
        <p class="mn-zoom-dica">Toque ou clique na imagem para alternar entre caber na tela e o tamanho real. Esc ou ✕ fecha.</p>`;
      document.body.appendChild(zoom);
      zoom.addEventListener('click', (e) => {
        if (e.target === zoom || e.target.closest('[data-mn-zoom-x]')) return void zoom.close();
        if (e.target.tagName === 'IMG') zoom.classList.toggle('mn-zoom-real');
      });
    }
    zoom.classList.remove('mn-zoom-real');
    const grande = zoom.querySelector('img');
    grande.src = img.currentSrc || img.src;
    grande.alt = img.alt;
    zoom.querySelector('.mn-zoom-leg').textContent = botao.dataset.mnLeg || img.alt;
    if (!zoom.open) zoom.showModal();
    zoom.querySelector('[data-mn-zoom-x]').focus({ preventScroll: true });
  }

  // ------------------------------------------------------------------ janela
  let dlg = null;
  function janela() {
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.id = 'manualDlg';
    dlg.className = 'dlg com-dlg mn-dlg';
    dlg.setAttribute('aria-labelledby', 'mnTitulo');
    dlg.innerHTML = `<header class="dlg-head mn-head">
        <button type="button" class="btn small mn-btn-indice" data-mn-indice aria-expanded="false">☰ Índice</button>
        <strong id="mnTitulo">📘 Manual</strong>
        <div class="mn-busca" role="search"><span aria-hidden="true">🔎</span><input type="search" id="mnBusca" placeholder="Pesquisar no Manual: vistoria, boleto, desconto…" aria-label="Pesquisar no Manual" autocomplete="off" spellcheck="false" enterkeyhint="search" maxlength="80" /></div>
        <button type="button" class="btn small mn-btn-print" data-mn-print title="Imprimir ou salvar em PDF esta página do Manual">🖨️<span> Imprimir</span></button>
        <button class="icon" type="button" data-mn-fechar aria-label="Fechar o Manual">✕</button>
      </header>
      <div class="mn-corpo">
        <nav class="mn-indice" aria-label="Índice do Manual"></nav>
        <main class="mn-pagina" tabindex="-1"></main>
      </div>`;
    document.body.appendChild(dlg);
    dlg.addEventListener('click', aoClicar);
    dlg.addEventListener('close', () => { dlg.classList.remove('mn-indice-aberto'); if (location.hash.startsWith('#manual')) history.replaceState(null, '', location.pathname + location.search); });
    let tm = 0;
    $('#mnBusca', dlg).addEventListener('input', (e) => { clearTimeout(tm); tm = setTimeout(() => pesquisar(e.target.value), 200); });
    $('#mnBusca', dlg).addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); clearTimeout(tm); pesquisar(e.target.value); }
      if (e.key === 'Escape' && e.target.value) { e.preventDefault(); e.stopPropagation(); e.target.value = ''; pesquisar(''); }
    });
    return dlg;
  }
  const pagina = () => $('.mn-pagina', janela());

  function aoClicar(e) {
    const t = e.target;
    if (t.closest('[data-mn-fechar]')) return void dlg.close();
    if (t.closest('[data-mn-print]')) return void window.print();
    if (t.closest('[data-mn-indice]')) { const ab = dlg.classList.toggle('mn-indice-aberto'); $('[data-mn-indice]', dlg).setAttribute('aria-expanded', ab ? 'true' : 'false'); return; }
    if (t.closest('[data-mn-abrir]')) return void abrirTela();
    const fig = t.closest('[data-mn-img]');
    if (fig) return void ampliar(fig);
    const a = t.closest('a[data-mn-ir]');
    if (a) {
      e.preventDefault();
      const [mod = '', cap = ''] = a.dataset.mnIr.split('/');
      ir(mod, cap, { ancora: a.dataset.mnAncora || '', termo: a.dataset.mnTermo || '' });
    }
  }

  // ------------------------------------------------------------------ índice lateral
  const link = (mod, cap, html, extra = '') => `<a href="#manual${mod ? `/${mod}` : ''}${cap ? `/${cap}` : ''}" data-mn-ir="${esc(mod)}${cap ? `/${esc(cap)}` : ''}"${extra}>${html}</a>`;
  function desenharIndice() {
    const ind = E.indice;
    const nav = $('.mn-indice', dlg);
    const { mod, cap } = E.rota;
    let h = `<div class="mn-ind-topo">${link('', '', '🏠 Início do Manual', mod ? '' : ' aria-current="page"')}</div>`;
    for (const g of ind.grupos) {
      const ms = ind.modulos.filter((m) => m.grupo === g.id);
      if (!ms.length) continue;
      h += `<div class="mn-ind-grupo"><h3>${esc(g.icone || '')} ${esc(g.nome)}</h3>`;
      for (const m of ms) {
        const aberto = m.id === mod;
        h += `<details${aberto ? ' open' : ''}><summary><span class="mn-ic" aria-hidden="true">${esc(m.icone)}</span><span class="mn-tx">${esc(m.titulo)}</span>${cadeado(m.acesso)}</summary><ul>`;
        h += `<li>${link(m.id, '', 'Visão geral', aberto && !cap ? ' aria-current="page"' : '')}</li>`;
        for (const c of m.capitulos) h += `<li>${link(m.id, c.id, `${esc(c.titulo)}${cadeado(c.acesso)}`, aberto && cap === c.id ? ' aria-current="page"' : '')}</li>`;
        h += '</ul></details>';
      }
      h += '</div>';
    }
    nav.innerHTML = h;
    nav.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
  }

  // ------------------------------------------------------------------ páginas
  const grupoDe = (m) => E.indice.grupos.find((g) => g.id === m.grupo);
  /** "Onde fica": caminho de cliques no computador e no celular, montado pelo registro de módulos (cartão e botão). */
  function ondeFica(mi, cap) {
    if (cap?.onde) return `<p><b>No computador:</b> ${fmt(cap.onde.pc)}</p><p><b>No celular:</b> ${fmt(cap.onde.cel)}</p>`;
    const m = E.mods.get(mi.id) || mi;
    if (m.onde && !cap?.aba) return `<p><b>No computador:</b> ${fmt(m.onde.pc)}</p><p><b>No celular:</b> ${fmt(m.onde.cel)}</p>`;
    if (!mi.btn) return m.onde ? `<p><b>No computador:</b> ${fmt(m.onde.pc)}</p><p><b>No celular:</b> ${fmt(m.onde.cel)}</p>` : '';
    const btn = $(mi.btn);
    const nome = `${(btn?.querySelector('.ri')?.textContent || mi.icone).trim()} ${(btn?.querySelector('.rl')?.textContent || mi.titulo).trim()}`;
    const cartao = (window.MODULOS_SAL || []).find((x) => x.itens.includes(mi.btn));
    const noCartao = cartao ? `no cartão <b>${esc(cartao.icone)} ${esc(cartao.nome)}</b>, ` : '';
    const aba = cap?.aba ? ` Depois clique na aba <b>${esc(cap.rotulo || cap.titulo)}</b>${cap.dentro ? ` e, dentro dela, em <b>${esc(cap.dentro)}</b>` : ''}.` : '';
    const abaCel = cap?.aba ? ` Depois toque na aba <b>${esc(cap.rotulo || cap.titulo)}</b>${cap.dentro ? ` e, dentro dela, em <b>${esc(cap.dentro)}</b>` : ''} (as abas rolam para o lado).` : '';
    return `<p><b>No computador:</b> na tela inicial (botão <b>🏠 Módulos</b> no alto), ${noCartao}clique em <b>${esc(nome)}</b>.${aba}</p>
      <p><b>No celular:</b> toque em <b>☰ Módulos</b> na barra de baixo e, ${noCartao}toque em <b>${esc(nome)}</b>.${abaCel}</p>
      <p class="mn-fraco">Também dá para achar pela busca da tela inicial (<b>🔎 Buscar…</b> ou as teclas Ctrl+K): digite o nome do módulo ou da aba.</p>`;
  }
  function ordem() { // sequência linear para Anterior / Próximo
    const o = [];
    for (const g of E.indice.grupos) for (const m of E.indice.modulos.filter((x) => x.grupo === g.id)) { o.push([m.id, '', m.titulo]); for (const c of m.capitulos) o.push([m.id, c.id, `${m.titulo} › ${c.titulo}`]); }
    return o;
  }
  function antProx() {
    const o = ordem();
    const i = o.findIndex((x) => x[0] === E.rota.mod && x[1] === (E.rota.cap === 'tudo' ? '' : E.rota.cap));
    const a = i > 0 ? o[i - 1] : null;
    const p = i >= 0 && i < o.length - 1 ? o[i + 1] : (i < 0 ? o[0] : null);
    return `<nav class="mn-antprox" aria-label="Anterior e próximo">${a ? link(a[0], a[1], `<small>← Anterior</small><span>${esc(a[2])}</span>`, ' class="mn-ant"') : '<span></span>'}${p ? link(p[0], p[1], `<small>Próximo →</small><span>${esc(p[2])}</span>`, ' class="mn-prox"') : '<span></span>'}</nav>`;
  }
  const trilha = (mi, cap) => `<nav class="mn-trilha" aria-label="Você está em">${link('', '', 'Manual')}${mi ? ` <span aria-hidden="true">›</span> ${cap ? link(mi.id, '', esc(mi.titulo)) : `<span aria-current="page">${esc(mi.titulo)}</span>`}` : ''}${cap ? ` <span aria-hidden="true">›</span> <span aria-current="page">${esc(cap.titulo)}</span>` : ''}</nav>`;

  function htmlCapitulo(mi, c, { comTitulo = true } = {}) {
    const acesso = c.acesso || mi.acesso;
    let h = comTitulo ? `<h1 class="ds-h1">${esc(c.titulo)}</h1>` : `<h2 class="ds-h2 mn-cap-h" id="mn-cap-${esc(c.id)}">${esc(c.titulo)}</h2>`;
    h += selo(acesso, mi, c);
    if (c.aviso) h += `<div class="ds-alert mn-aviso"><div>${fmt(c.aviso)}</div></div>`;
    if (c.serve) h += `<section data-mn-a="serve"><h2 class="ds-h3">Para que serve</h2><p>${fmt(c.serve)}</p></section>`;
    const onde = ondeFica(mi, c);
    if (onde) h += `<section><h2 class="ds-h3">Onde fica</h2>${onde}</section>`;
    const figs = figuras(c.imagens);
    if (figs) h += `<section class="mn-sec-figs" data-mn-a="imagens"><h2 class="ds-h3">Como é a tela</h2>${figs}</section>`;
    if (c.links?.length) {
      h += `<section><h2 class="ds-h3">${esc(c.links_titulo || 'O que esta função normalmente usa')}</h2><ul class="mn-links">`;
      for (const [m2, c2] of c.links) {
        const alvoM = E.indice.modulos.find((x) => x.id === m2);
        const alvoC = alvoM?.capitulos.find((x) => x.id === c2);
        if (!alvoM) continue;
        h += `<li>${link(m2, alvoC ? c2 : '', `${esc(alvoM.icone)} ${esc(alvoM.titulo)}${alvoC ? ` › ${esc(alvoC.titulo)}` : ''}${cadeado(alvoC?.acesso || alvoM.acesso)}`)}</li>`;
      }
      h += '</ul></section>';
    }
    if (c.tarefas?.length) {
      h += '<section><h2 class="ds-h3">Passo a passo</h2>';
      c.tarefas.forEach((t, i) => { h += `<div class="mn-tarefa" data-mn-a="t${i}"><h3>${fmt(t.titulo)}</h3><ol>${(t.passos || []).map((p) => `<li>${fmt(p)}</li>`).join('')}</ol>${figuras(t.imagens)}${t.obs ? `<p class="mn-fraco">${fmt(t.obs)}</p>` : ''}</div>`; });
      h += '</section>';
    }
    if (c.regras?.length) h += `<section data-mn-a="regras"><h2 class="ds-h3">Regras que você precisa saber</h2><ul>${c.regras.map((r) => `<li>${fmt(r)}</li>`).join('')}</ul></section>`;
    if (c.duvidas?.length) h += `<section><h2 class="ds-h3">Dúvidas frequentes e mensagens</h2><dl class="mn-duvidas">${c.duvidas.map((d, i) => `<div data-mn-a="d${i}"><dt>${fmt(d[0])}</dt><dd>${fmt(d[1])}</dd></div>`).join('')}</dl></section>`;
    if (!acesso?.info) h += `<section class="mn-quem"><h2 class="ds-h3">Quem tem acesso</h2>${quemTemAcesso(acesso)}</section>`;
    return h;
  }

  function desenharInicio() {
    const ind = E.indice;
    const me = eu();
    let h = `<div class="mn-inicio"><h1 class="ds-h1">📘 Manual da plataforma</h1>
      <p class="ds-sub">${me?.name ? `${esc(me.name.split(' ')[0])}, aqui` : 'Aqui'} está o passo a passo de cada tela do sistema. Use a pesquisa no alto ou escolha um assunto.</p>
      <div class="ds-alert mn-aviso"><div>Você pode ler <b>todos</b> os capítulos, mesmo os das telas que ainda não usa. Onde aparecer <b>🔒 Sem acesso</b>, a tela existe mas ainda não está liberada para você: peça ao seu superior ou ao administrador. Onde aparecer <b>✅ Você tem acesso</b>, o botão <b>Abrir esta tela</b> leva direto para lá.</div></div>`;
    for (const g of ind.grupos) {
      const ms = ind.modulos.filter((m) => m.grupo === g.id);
      if (!ms.length) continue;
      h += `<section class="mn-grupo"><h2 class="ds-h2">${esc(g.icone || '')} ${esc(g.nome)}</h2><div class="mn-cartoes">`;
      for (const m of ms) h += link(m.id, '', `<span class="mn-ic" aria-hidden="true">${esc(m.icone)}</span><span class="mn-tx"><b>${esc(m.titulo)}</b><small>${esc(m.resumo)}</small><em>${m.capitulos.length} ${m.capitulos.length === 1 ? 'capítulo' : 'capítulos'}${temAcesso(m.acesso) ? '' : ' · 🔒 sem acesso'}</em></span>`, ' class="mn-cartao"');
      h += '</div></section>';
    }
    h += '</div>';
    pagina().innerHTML = h;
  }

  async function desenharModulo(mi, tudo) {
    const m = await carregarModulo(mi.id);
    let h = trilha(mi, tudo ? { titulo: 'Módulo inteiro' } : null);
    h += `<h1 class="ds-h1">${esc(mi.icone)} ${esc(mi.titulo)}</h1>${selo(mi.acesso, mi, null)}`;
    if (m.resumo) h += `<p class="ds-sub">${fmt(m.resumo)}</p>`;
    if (m.texto) h += `<p>${fmt(m.texto)}</p>`;
    const onde = ondeFica(mi, null);
    if (onde) h += `<section><h2 class="ds-h3">Onde fica</h2>${onde}</section>`;
    if (tudo) {
      h += (m.capitulos || []).map((c) => `<article class="mn-cap-inteiro">${htmlCapitulo(mi, c, { comTitulo: false })}</article>`).join('');
    } else {
      h += `<section><h2 class="ds-h3">Capítulos deste módulo</h2><ul class="mn-caps">${(m.capitulos || []).map((c) => `<li>${link(mi.id, c.id, `<b>${esc(c.titulo)}</b>${cadeado(c.acesso || mi.acesso)}<small>${esc(semMarca(c.serve || ''))}</small>`)}</li>`).join('')}</ul>
        <p>${link(mi.id, 'tudo', '📄 Ver o módulo inteiro numa página só (bom para imprimir ou salvar em PDF)')}</p></section>`;
      if (!mi.acesso?.info) h += `<section class="mn-quem"><h2 class="ds-h3">Quem tem acesso ao módulo</h2>${quemTemAcesso(mi.acesso)}</section>`;
    }
    h += antProx();
    pagina().innerHTML = h;
  }
  async function desenharCapitulo(mi, capId) {
    const m = await carregarModulo(mi.id);
    const c = (m.capitulos || []).find((x) => x.id === capId);
    if (!c) return desenharModulo(mi, false);
    pagina().innerHTML = `${trilha(mi, c)}<article>${htmlCapitulo(mi, c)}</article>${antProx()}`;
    return undefined;
  }

  // ------------------------------------------------------------------ realce do termo pesquisado
  function partes(texto, palavras) { // devolve HTML com <mark> nos trechos que combinam (sem acento; 1 letra = 1 posição)
    const n = norm(texto);
    if (n.length !== texto.length) return esc(texto);
    const marcas = [];
    for (const p of palavras) { let i = 0; while (p && (i = n.indexOf(p, i)) >= 0) { marcas.push([i, i + p.length]); i += p.length; } }
    if (!marcas.length) return esc(texto);
    marcas.sort((a, b) => a[0] - b[0]);
    let h = ''; let pos = 0;
    for (const [a, b] of marcas) { if (a < pos) continue; h += `${esc(texto.slice(pos, a))}<mark>${esc(texto.slice(a, b))}</mark>`; pos = b; }
    return h + esc(texto.slice(pos));
  }
  function realcar(raiz, termo) {
    const palavras = palavrasDaBusca(termo).map((p) => p.radical).filter((p) => p.length >= MIN);
    if (!palavras.length || !raiz) return;
    const w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
    const nos = [];
    while (w.nextNode()) { const no = w.currentNode; if (no.nodeValue.trim() && !no.parentElement.closest('.mn-trilha, .mn-antprox, .mn-selo, button')) nos.push(no); }
    for (const no of nos) {
      const h = partes(no.nodeValue, palavras);
      if (!h.includes('<mark>')) continue;
      const span = document.createElement('span');
      span.innerHTML = h;
      no.replaceWith(...span.childNodes);
    }
  }

  // ------------------------------------------------------------------ pesquisa
  async function pesquisar(valor) {
    const termo = String(valor || '').replace(/\s+/g, ' ').trim();
    E.termo = termo;
    if (termo.length < MIN) { if (!termo) await desenhar(); else pagina().innerHTML = `<p class="mn-msg">Digite pelo menos ${MIN} letras.</p>`; return; }
    if (!E.busca) pagina().innerHTML = '<p class="mn-msg"><span class="ds-spinner" aria-hidden="true"></span> Carregando o conteúdo do Manual para pesquisar…</p>';
    let lista;
    try { lista = await carregarTudo(); } catch (err) { pagina().innerHTML = `<div class="ds-alert danger">${esc(err.message)}</div>`; return; }
    if (termo !== E.termo) return;
    const pal = palavrasDaBusca(termo);
    const palavras = pal.map((p) => p.radical); // o realce marca o radical ("devol" em "devolução" e em "devolver")
    const achados = [];
    for (const x of lista) {
      const r = notaDoCapitulo(x.trechos, pal, x.modN);
      if (!r) continue;
      const t = x.trechos[r.melhor >= 0 ? r.melhor : 0];
      const pos = r.melhor >= 0 ? r.pos : 0;
      const ini = Math.max(0, pos - 50);
      const fim = Math.min(t.texto.length, pos + 130);
      achados.push({ x, nota: r.nota, ancora: t.ancora, trecho: `${ini > 0 ? '…' : ''}${partes(t.texto.slice(ini, fim), palavras)}${fim < t.texto.length ? '…' : ''}` });
    }
    achados.sort((a, b) => a.nota - b.nota);
    let h = `<h1 class="ds-h1">Pesquisa no Manual</h1><p class="ds-sub" role="status">${achados.length ? `${achados.length} ${achados.length === 1 ? 'resultado' : 'resultados'} para “${esc(termo)}”` : `Nada encontrado para “${esc(termo)}”`}</p>`;
    if (!achados.length) h += '<div class="ds-alert mn-aviso">Confira a grafia ou tente outra palavra (ex.: “fatura” em vez de “nota”). A pesquisa não diferencia maiúsculas nem acentos.</div>';
    h += `<ul class="mn-res">${achados.slice(0, 60).map((a) => `<li>${link(a.x.mod.id, a.x.cap.id, `<b>${partes(`${a.x.mod.titulo} › ${a.x.cap.titulo}`, palavras)}</b>${cadeado(a.x.cap.acesso || a.x.mod.acesso)}<small>${a.trecho}</small>`, ` data-mn-ancora="${esc(a.ancora)}" data-mn-termo="${esc(termo)}"`)}</li>`).join('')}</ul>`;
    if (achados.length > 60) h += '<p class="mn-fraco">Mostrando os 60 primeiros. Escreva mais uma palavra para afinar.</p>';
    pagina().innerHTML = h;
    pagina().scrollTop = 0;
  }

  // ------------------------------------------------------------------ navegação
  async function desenhar({ ancora = '', termo = '' } = {}) {
    const ind = await carregarIndice();
    const mi = ind.modulos.find((m) => m.id === E.rota.mod);
    if (!mi) E.rota = { mod: '', cap: '' };
    desenharIndice();
    try {
      if (!mi) desenharInicio();
      else if (!E.rota.cap || E.rota.cap === 'tudo') await desenharModulo(mi, E.rota.cap === 'tudo');
      else await desenharCapitulo(mi, E.rota.cap);
    } catch (err) { pagina().innerHTML = `<div class="ds-alert danger"><div><strong>Não foi possível abrir este capítulo.</strong> ${esc(err.message)}</div></div>`; return; }
    const pg = pagina();
    if (termo) realcar(pg, termo);
    const alvo = ancora && pg.querySelector(`[data-mn-a="${ancora}"]`);
    if (alvo) { alvo.scrollIntoView({ block: 'start' }); alvo.classList.add('mn-achado'); } else pg.scrollTop = 0;
  }
  async function ir(mod, cap, opts = {}) {
    E.rota = { mod: mod || '', cap: cap || '' };
    E.termo = '';
    const d = janela();
    d.classList.remove('mn-indice-aberto');
    $('[data-mn-indice]', d).setAttribute('aria-expanded', 'false');
    if (!opts.termo) $('#mnBusca', d).value = '';
    const hash = `#manual${mod ? `/${mod}` : ''}${cap ? `/${cap}` : ''}`;
    if (location.hash !== hash) history.replaceState(null, '', hash);
    await desenhar(opts);
  }
  /** Abre o Manual (no início, num módulo ou num capítulo). Usado pelo menu, pela busca da tela inicial e pelo botão "❓". */
  async function abrir(mod = '', cap = '', opts = {}) {
    if (!eu()) return;
    const d = janela();
    if (!d.open) { d.showModal(); pagina().innerHTML = '<p class="mn-msg"><span class="ds-spinner" aria-hidden="true"></span> Abrindo o Manual…</p>'; }
    try { await carregarIndice(); } catch (err) { pagina().innerHTML = `<div class="ds-alert danger"><div><strong>O Manual não abriu.</strong> ${esc(err.message)}</div></div>`; return; }
    await ir(mod, cap, opts);
    if (!celular()) pagina().focus({ preventScroll: true });
  }
  window.manualAbrir = abrir;
  // 218 (P-217c): atalho para um capítulo escrito no texto de uma tela — <button type="button" class="link" data-mn-ir="módulo/capítulo">.
  // Substitui os textos que mandavam ler um arquivo docs/*.md, que quem usa a plataforma não tem.
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-mn-ir]');
    if (!b) return;
    e.preventDefault();
    const [mod, cap] = String(b.dataset.mnIr).split('/');
    abrir(mod, cap || '');
  });

  // ------------------------------------------------------------------ "Abrir esta tela" (só clica no botão do módulo)
  // 206: a aba pode estar recolhida dentro de um GRUPO de abas que não é o aberto (Financeiro: "🤝 Cobrança",
  // "📈 Planejamento e controle" — classe fin-grp-off). Ela existe e a pessoa tem acesso: clicar nela abre o grupo.
  // Aba escondida por falta de permissão (classe hidden) continua fora.
  // 220 (P-218a): no celular, Ajustes e Cadastros LOCAVIA escondem a barra de abas INTEIRA e põem um seletor no lugar
  // ("Ir para", "Aba"). O botão da aba continua existindo, só não está à vista — e o Manual, que exigia botão à vista,
  // dizia "esta aba não está disponível para você" e deixava a pessoa na primeira aba (WhatsApp, Reservas). A aba conta
  // como alcançável quando o que está escondido é a BARRA (não o botão: aba sem permissão tem a classe hidden ou
  // display:none próprio) e a mesma aba é oferecida num seletor à vista da mesma janela. Clicar no botão troca a aba
  // e a própria tela acerta o seletor.
  const idsDaAba = (b) => Object.entries(b.dataset).filter(([k]) => ABA_ATTR.test(k)).map(([, v]) => v);
  const abaNoSeletor = (b) => {
    if (b.getClientRects().length > 0 || b.classList.contains('hidden') || getComputedStyle(b).display === 'none') return false;
    const barra = b.parentElement; const d = b.closest('dialog'); const ids = idsDaAba(b);
    if (!barra || !d || !ids.length || getComputedStyle(barra).display !== 'none') return false;
    return [...d.querySelectorAll('select')].some((s) => s.getClientRects().length > 0 && [...s.options].some((o) => ids.includes(o.value)));
  };
  const abaAlcancavel = (b) => b.getClientRects().length > 0 || (b.classList.contains('fin-grp-off') && !b.classList.contains('hidden')) || abaNoSeletor(b);
  const achaAba = (id) => [...document.querySelectorAll('dialog[open]:not(#manualDlg) button')].find((b) => abaAlcancavel(b) && Object.entries(b.dataset).some(([k, v]) => v === id && ABA_ATTR.test(k)));
  const ESPERA_MODULOS_MS = 12000; // 211: até quando, depois de a página carregar, um botão de módulo ainda pode aparecer
  async function esperar(fn, ms = 3000) { const fim = Date.now() + ms; let el = fn(); while (!el && Date.now() < fim) { await new Promise((r) => setTimeout(r, 90)); el = fn(); } return el; }
  async function abrirTela() {
    const mi = E.indice?.modulos.find((m) => m.id === E.rota.mod);
    if (!mi) return;
    const cap = (E.mods.get(mi.id)?.capitulos || []).find((c) => c.id === E.rota.cap) || null;
    const sel = cap?.botao || mi.btn;
    const btn = sel && $(sel);
    const estaFora = () => {
      const cartao = sel && $(`${celular() ? '#modDlg' : '#emptyState'} .mod-item[data-btn="${sel}"]`); // mesma visibilidade do menu de módulos
      return !btn || btn.classList.contains('hidden') || (btn.classList.contains('admin-only') && !document.body.classList.contains('is-admin')) || (cartao && cartao.classList.contains('hidden'));
    };
    // 211 (P-206c): o botão de vários módulos só aparece alguns segundos DEPOIS de a página carregar (cada módulo pergunta
    // ao servidor, em fila, se a pessoa pode vê-lo). Clicar em "Abrir esta tela" nesse intervalo dizia "não aparece para
    // você" a quem tem acesso. Enquanto a página é nova (até ESPERA_MODULOS_MS), o Manual espera o botão aparecer; passado
    // isso, botão escondido é falta de acesso mesmo e o aviso sai na hora, como antes.
    if (estaFora() && btn && performance.now() < ESPERA_MODULOS_MS) {
      const alvoBtn = dlg.querySelector('[data-mn-abrir]');
      if (alvoBtn) { alvoBtn.disabled = true; alvoBtn.textContent = 'Abrindo…'; }
      await esperar(() => !estaFora(), Math.max(0, ESPERA_MODULOS_MS - performance.now()));
      if (alvoBtn) { alvoBtn.disabled = false; alvoBtn.textContent = 'Abrir esta tela'; }
    }
    if (estaFora()) { window.dsToast?.('Esta tela não aparece para você nesta empresa. Fale com o administrador.', 'warn'); return; }
    document.querySelectorAll('dialog[open]').forEach((d) => d.close());
    btn.click();
    // 211 (P-206c): a janela de alguns módulos só abre depois de uma consulta ao servidor (Qualidade, Cadastros LOCAVIA…) e
    // é só então que as abas aparecem. A espera da ABA (3 s) passa a contar a partir de a janela do módulo estar aberta —
    // antes contava do clique, e na primeira abertura (consulta mais lenta) dizia "esta aba não está disponível".
    if (cap?.aba || cap?.sub) await esperar(() => (mi.dlg && !cap.botao && document.getElementById(mi.dlg) ? document.getElementById(mi.dlg).open : document.querySelector('dialog[open]:not(#manualDlg)')), 10000);
    for (const id of [cap?.aba, cap?.sub]) {
      if (!id) continue;
      const el = await esperar(() => achaAba(id));
      if (!el) { window.dsToast?.('O módulo abriu, mas esta aba não está disponível para você.', 'info'); return; }
      // 191 (P-185e): sem espera fixa — as telas de Contratos e Locações passaram a descartar a resposta atrasada da aba anterior
      if (!el.classList.contains('active')) el.click();
    }
    // 188: aba acrescentada dentro de outra, sem id próprio (ex.: "📅 Tarifa por calendário"): acha pelo rótulo, só em barras de abas
    if (cap?.aba && cap.dentro && !cap.sub) {
      const achaDentro = () => [...document.querySelectorAll('dialog[open]:not(#manualDlg) :is(.com-subtabs, .ds-tabs, .tabs, [role="tablist"]) button')].find((x) => x.getClientRects().length && x.textContent.trim() === cap.dentro);
      const el = await esperar(achaDentro, 4000);
      if (el && !el.classList.contains('active')) el.click();
      // 220 (P-218a): quando a janela já tinha ficado nesta mesma aba (ex.: Comercial em Precificação), o botão de dentro
      // já está na tela na hora do clique, mas a aba de fora ainda está buscando os dados e REDESENHA logo depois — a
      // escolha se perdia e a pessoa ficava na primeira subtela. Por 2,5 s o Manual confere se a escolha continua valendo
      // e, se a tela foi redesenhada, escolhe de novo. Se a pessoa tocar ou digitar nesse meio-tempo, para na hora.
      if (el) {
        let mexeu = false; const parar = () => { mexeu = true; };
        for (const ev of ['pointerdown', 'keydown']) document.addEventListener(ev, parar, { once: true, capture: true });
        const fim = Date.now() + 2500;
        while (Date.now() < fim && !mexeu) {
          await new Promise((r) => setTimeout(r, 120));
          const agora = achaDentro();
          if (!agora) { if (!document.querySelector('dialog[open]:not(#manualDlg)')) break; continue; } // janela fechada: a pessoa saiu
          if (!mexeu && !agora.classList.contains('active')) agora.click();
        }
        for (const ev of ['pointerdown', 'keydown']) document.removeEventListener(ev, parar, { capture: true });
      }
    }
  }

  // ------------------------------------------------------------------ "❓ Manual" no cabeçalho de cada módulo (um ponto só)
  // Quando qualquer janela de módulo abre, o Manual confere no índice se há um módulo com aquela janela ("dlg") e põe o
  // botão no cabeçalho. Ao clicar, abre o capítulo da aba que está ativa. Nenhuma tela precisa ser editada.
  function capituloDaJanela(d, mi) {
    const ativos = [...d.querySelectorAll('button.active, button[aria-selected="true"]')].filter((b) => b.getClientRects().length || abaNoSeletor(b)).flatMap((b) => Object.entries(b.dataset).filter(([k]) => ABA_ATTR.test(k)).map(([, v]) => v));
    const comSub = mi.capitulos.find((c) => c.aba && c.sub && ativos.includes(c.aba) && ativos.includes(c.sub));
    const rotulos = [...d.querySelectorAll('button.active')].filter((x) => x.getClientRects().length).map((x) => x.textContent.trim()); // 188: aba "dentro" de outra, sem id
    const comDentro = mi.capitulos.find((c) => c.aba && !c.sub && c.dentro && ativos.includes(c.aba) && rotulos.includes(c.dentro));
    return comSub || comDentro || mi.capitulos.find((c) => c.aba && !c.sub && ativos.includes(c.aba)) || null;
  }
  async function marcarJanela(d) {
    if (!d.id || d.id === 'manualDlg' || d.querySelector(':scope > .dlg-head [data-mn-ctx], :scope > header [data-mn-ctx]') || !eu()) return;
    let ind;
    try { ind = await carregarIndice(); } catch { return; }
    const mi = ind.modulos.find((m) => m.dlg === d.id);
    const head = d.querySelector(':scope > .dlg-head, :scope > header');
    if (!mi || !head || head.querySelector('[data-mn-ctx]')) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mn-ctx';
    b.dataset.mnCtx = mi.id;
    b.title = 'Manual desta tela: passo a passo de como usar';
    b.setAttribute('aria-label', 'Manual desta tela');
    b.innerHTML = '❓<span> Manual</span>';
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); const c = capituloDaJanela(d, mi); abrir(mi.id, c ? c.id : ''); });
    const fechar = head.querySelector('[data-close], .icon:last-child');
    if (fechar && fechar.parentElement === head) head.insertBefore(b, fechar); else head.appendChild(b);
  }
  new MutationObserver((muts) => { for (const m of muts) if (m.target.tagName === 'DIALOG' && m.target.open) marcarJanela(m.target); })
    .observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });

  // impressão: só a página do Manual vai para o papel/PDF (public/css/manual.css, @media print)
  // 198: as imagens são pedidas só perto da tela (loading="lazy"); antes de imprimir, todas passam a carregar.
  window.addEventListener('beforeprint', () => { if (dlg?.open) { document.body.classList.add('mn-imprimindo'); dlg.querySelectorAll('.mn-fig img[loading="lazy"]').forEach((i) => { i.loading = 'eager'; }); } });
  window.addEventListener('afterprint', () => document.body.classList.remove('mn-imprimindo'));

  // ------------------------------------------------------------------ botão do menu e endereço /#manual/...
  $('#btnManual')?.addEventListener('click', () => abrir());
  const daHash = () => { const m = /^#manual(?:\/([a-z0-9-]+))?(?:\/([a-z0-9-]+))?$/.exec(location.hash); return m ? [m[1] || '', m[2] || ''] : null; };
  window.addEventListener('hashchange', () => { const h = daHash(); if (h && eu() && !(dlg?.open && E.rota.mod === h[0] && E.rota.cap === h[1])) abrir(h[0], h[1]); });
  let tentativas = 0;
  const boot = setInterval(() => {
    tentativas += 1;
    if (!eu()) { if (tentativas > 240) clearInterval(boot); return; }
    clearInterval(boot);
    const h = daHash();
    if (h) abrir(h[0], h[1]);
  }, 500);
})();
