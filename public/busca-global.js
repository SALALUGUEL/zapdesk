// Frente 166 — BUSCA GLOBAL / AJUDA da tela inicial (e Ctrl+K / ⌘K de qualquer tela).
//  - Campo no topo do painel principal (public/painel-exec.js chama window.bgMontar no lugar [data-bg-host]).
//  - Fora da tela inicial (módulo aberto, conversa, celular sem o painel à vista), Ctrl+K abre o mesmo campo num diálogo.
//  - 176: as abas dos módulos montados por JS (Governança, Despesas, E-mail, Migração, Fleet, Patrimônio da frota) vêm de
//    GET /api/busca/abas, já filtradas pela permissão de cada aba.
//  - Enquanto digita (250 ms, mínimo 2 caracteres): "Módulos e funções" (procurados aqui, só os cartões/abas que a pessoa
//    vê — a mesma regra do menu de módulos, public/menu-modulos.js) + o que o servidor devolve em GET /api/busca
//    (clientes, fornecedores, veículos, contratos, faturas, conversas e ajuda — por permissão, empresa ativa e unidade).
//  - Teclado: ↑ ↓ escolhem, Enter abre, Esc fecha/limpa. Clique também abre.
//  - Abrir: usa as funções que já abrem cada ficha (openCrm, openPortalSup, openFrotaVehicle, openComDetail,
//    openFaturaDetalhe, openChat); sem função, abre o módulo com o termo no campo de busca (window.peAbrir).
//  - Sem resultado: mensagem e "Perguntar ao Lion" (abre o Lion com o texto digitado; o Lion só responde).
//  - Sem acento e sem diferenciar maiúsculas. Componentes .ds-*; estilo em public/css/painel.css (bloco "166").
//  Documentação: docs/BUSCA-GLOBAL.md
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const MIN = 2;
  const ESPERA = 250;
  const MAX_MOD = 6;
  const PLACEHOLDER = 'Buscar módulo, cliente, fornecedor, placa, contrato, fatura ou ajuda…';
  const PLACEHOLDER_CURTO = 'Buscar módulo, cliente, placa, fatura…'; // celular: cabe sem cortar
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
  const atalhoTx = mac ? '⌘K' : 'Ctrl K';

  // botão do módulo → barra de abas do diálogo dele (abas visíveis entram na busca como "Módulo › Aba")
  const ABAS = {
    '#btnCom': '#comTabs', '#btnCrm': '#crmTabs', '#btnPortal': '#portalTabs', '#btnFrota': '#frotaTabs', '#btnLic': '#lcTabs',
    '#btnFin': '#finTabs', '#btnFat': '#ftTabs', '#btnCompras': '#ceTabs', '#btnPat': '#patTabs', '#btnAlc': '#alcTabs',
    '#btnMkt': '#mktTabs', '#btnRh': '#rhTabs', '#btnJur': '#jurTabs', '#btnCtb': '#ctbTabs', '#btnFis': '#fisTabs',
    '#btnOrc': '#orcTabs', '#btnCmp': '#cmpTabs', '#btnInt': '#intTabs', '#btnLicenciados': '#licenTabs', '#btnGed': '#gedTabs', '#btnQual': '#qualTabs',
  };

  // 176: abas dos módulos montados por JS (Governança, Despesas, E-mail, Migração, Fleet, Patrimônio da frota). A lista vem
  // do servidor já filtrada pelas permissões da pessoa (GET /api/busca/abas); fica em memória por 5 minutos.
  let abasJs = { em: 0, mapa: new Map(), pedindo: null };
  function carregarAbasJs() {
    if (abasJs.pedindo || Date.now() - abasJs.em < 300000) return abasJs.pedindo;
    abasJs.pedindo = fetch('/api/busca/abas', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).then((j) => {
      if (j?.modulos) abasJs = { em: Date.now(), mapa: new Map(j.modulos.map((m) => [m.btn, m.abas])), pedindo: null };
      else abasJs.pedindo = null;
    }).catch(() => { abasJs.pedindo = null; });
    return abasJs.pedindo;
  }
  window.bgRecarregarAbas = () => { abasJs.em = 0; return carregarAbasJs(); };

  // ------------------------------------------------------------------ índice local de módulos e abas
  const celular = () => window.matchMedia('(max-width: 800px)').matches;
  const escondido = (el) => !el || el.classList.contains('hidden') || el.style.display === 'none' || !!el.dataset.foraDoPlano;
  function indiceModulos() {
    const grupos = window.MODULOS_SAL || [];
    const raiz = celular() ? '#modDlg .mod-grade' : '#emptyState .mod-grade';
    const lista = [];
    for (const tile of document.querySelectorAll(`${raiz} .mod-item[data-btn]`)) {
      const card = tile.closest('.mod-card');
      if (escondido(tile) || escondido(card)) continue; // mesma visibilidade dos cartões do menu de módulos
      const sel = tile.dataset.btn;
      const g = grupos.find((x) => x.itens.includes(sel));
      const nome = (tile.querySelector('.mi-tx b')?.textContent || '').trim();
      const desc = (tile.querySelector('.mi-tx small')?.textContent || '').trim();
      const icone = (tile.querySelector('.mi-ic')?.textContent || '').trim();
      lista.push({ titulo: nome, sub: [g?.nome, desc].filter(Boolean).join(' · '), icone, chave: norm(`${nome} ${desc} ${g?.nome || ''}`), nome: norm(nome), abrir: { tipo: 'modulo', btn: sel } });
      for (const x of abasJs.mapa.get(sel) || []) { // 176: abas dos módulos montados por JS
        lista.push({ titulo: `${nome} › ${x.rotulo}`, sub: `Aba do módulo ${nome}`, icone: '↳', chave: norm(`${x.rotulo} ${nome}`), nome: norm(x.rotulo.replace(/^[^\p{L}\p{N}]+/u, '')), abrir: { tipo: 'modulo', btn: sel, aba: x.seletor } });
      }
      const nav = ABAS[sel] && $(ABAS[sel]);
      if (!nav) continue;
      for (const b of nav.querySelectorAll(':scope > button')) {
        if (escondido(b)) continue;
        const k = Object.keys(b.dataset).find((x) => /pane$/.test(x));
        if (!k) continue;
        const cl = b.cloneNode(true);
        cl.querySelectorAll('span').forEach((s) => s.remove()); // contadores
        const aba = cl.textContent.replace(/\s+/g, ' ').trim();
        if (!aba) continue;
        lista.push({ titulo: `${nome} › ${aba}`, sub: `Aba do módulo ${nome}`, icone: '↳', chave: norm(`${aba} ${nome}`), nome: norm(aba.replace(/^\W+/u, '')), abrir: { tipo: 'modulo', btn: sel, aba: `${ABAS[sel]} [data-${k}="${b.dataset[k]}"]` } });
      }
    }
    return lista;
  }
  function buscarModulos(termo) {
    const palavras = norm(termo).split(/\s+/).filter(Boolean);
    const achados = indiceModulos().filter((x) => palavras.every((p) => x.chave.includes(p)));
    const peso = (x) => (x.nome.startsWith(palavras[0]) ? 0 : x.nome.includes(palavras[0]) ? 1 : 2) + (x.abrir.aba ? 0.5 : 0);
    achados.sort((a, b) => peso(a) - peso(b));
    return achados.length ? [{ id: 'modulos', titulo: 'Módulos e funções', icone: '🧭', itens: achados.slice(0, MAX_MOD), mais: achados.length > MAX_MOD }] : [];
  }

  // ------------------------------------------------------------------ abrir um resultado
  const fn = (nome) => (typeof window[nome] === 'function' ? window[nome] : null);
  function fecharTudo() {
    document.querySelectorAll('dialog[open]').forEach((d) => { if (!d.classList.contains('bg-dlg')) d.close(); });
    if (dlg?.open) dlg.close();
  }
  async function abrirItem(a, termo) {
    const pe = window.peAbrir || (async (x) => { $(x.btn)?.click(); });
    try {
      if (a.tipo === 'manual') { if (dlg?.open) dlg.close(); return void window.manualAbrir?.(a.modulo, a.capitulo, { termo, ancora: a.ancora }); } // 185
      if (a.tipo === 'ajuda') { window.open(`/ajuda.html#${encodeURIComponent(a.id)}`, '_blank', 'noopener'); return; }
      fecharTudo();
      if (a.tipo === 'modulo') return await pe({ btn: a.btn, aba: a.aba });
      if (a.tipo === 'cliente' && fn('openCrm')) return await fn('openCrm')({ id: a.id });
      if (a.tipo === 'fornecedor' && fn('openPortal') && fn('openPortalSup')) { await fn('openPortal')(); return await fn('openPortalSup')(a.id); }
      if (a.tipo === 'veiculo' && fn('openFrotaVehicle')) return await fn('openFrotaVehicle')(a.id);
      if (a.tipo === 'contrato' && a.reserva && fn('openCom') && fn('openComDetail')) { await fn('openCom')(); return await fn('openComDetail')(a.reserva); }
      if (a.tipo === 'fatura' && fn('openFaturaDetalhe')) return await fn('openFaturaDetalhe')(a.id);
      if (a.tipo === 'conversa' && fn('openChat')) {
        $('#emptyState')?.classList.add('hidden');
        return await fn('openChat')(a.id);
      }
      // sem função de ficha: abre o módulo com o termo no campo de busca
      const MOD = { cliente: { btn: '#btnCrm' }, fornecedor: { btn: '#btnPortal' }, veiculo: { btn: '#btnFrota' }, contrato: { btn: '#btnCom', aba: '#comTabs [data-cpane="comContracts"]' }, fatura: { btn: '#btnFat' } };
      if (MOD[a.tipo]) return await pe({ ...MOD[a.tipo], busca: a.numero ? String(a.numero) : termo });
    } catch (err) {
      window.dsToast?.(err?.message || 'Não foi possível abrir.', 'danger');
    }
  }
  async function perguntarLion(texto) {
    fecharTudo();
    if (!fn('abrirLion')) { window.dsToast?.('O Lion não está disponível nesta tela.', 'warn'); return; }
    await fn('abrirLion')();
    const q = $('#lionQ');
    if (q) { q.value = texto; q.dispatchEvent(new Event('input', { bubbles: true })); if (!q.disabled) q.focus(); } // com a IA desligada o campo fica travado, mas o texto aparece
  }

  // ------------------------------------------------------------------ componente (campo + lista de resultados)
  let seq = 0;
  function criar({ noDialogo = false } = {}) {
    const id = `bgRes${++seq}`;
    const bar = document.createElement('div');
    bar.className = `bg-bar${noDialogo ? ' bg-no-dlg' : ''}`;
    bar.setAttribute('role', 'search');
    bar.innerHTML = `<div class="bg-campo">
        <span class="bg-lupa" aria-hidden="true">🔎</span>
        <input type="search" class="bg-input" placeholder="${esc(window.matchMedia('(max-width: 480px)').matches ? PLACEHOLDER_CURTO : PLACEHOLDER)}" aria-label="Buscar na plataforma" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${id}" autocomplete="off" spellcheck="false" enterkeyhint="search" maxlength="80" />
        <kbd class="ds-kbd bg-kbd" title="Atalho do teclado">${esc(atalhoTx)}</kbd>
      </div>
      <div class="bg-res hidden" id="${id}" role="listbox" aria-label="Resultados da busca"></div>
      <span class="ds-sr" aria-live="polite" data-bg-status></span>`;
    const input = $('.bg-input', bar);
    const res = $('.bg-res', bar);
    const status = $('[data-bg-status]', bar);
    const st = { itens: [], sel: -1, tm: 0, ctrl: null, termo: '' };

    const abrirLista = (sim) => { res.classList.toggle('hidden', !sim); input.setAttribute('aria-expanded', sim ? 'true' : 'false'); bar.classList.toggle('aberta', sim); };
    function marcar(i) {
      const ops = res.querySelectorAll('[role="option"]');
      if (!ops.length) { st.sel = -1; input.removeAttribute('aria-activedescendant'); return; }
      st.sel = (i + ops.length) % ops.length;
      ops.forEach((o, k) => o.setAttribute('aria-selected', k === st.sel ? 'true' : 'false'));
      const o = ops[st.sel];
      input.setAttribute('aria-activedescendant', o.id);
      o.scrollIntoView({ block: 'nearest' });
    }
    function desenhar(grupos, { carregando = false, erro = null } = {}) {
      st.itens = [];
      let n = 0;
      const blocos = grupos.map((g) => `<div class="bg-grupo" role="group" aria-label="${esc(g.titulo)}"><div class="bg-grupo-h"><span aria-hidden="true">${esc(g.icone || '')}</span> ${esc(g.titulo)}${g.mais ? '<small>mostrando os primeiros</small>' : ''}</div>
        ${g.itens.map((x) => { st.itens.push(x); const i = n++; return `<div class="bg-item" role="option" id="${id}-${i}" data-bg-i="${i}" aria-selected="false">
          <span class="bg-item-ic" aria-hidden="true">${esc(x.icone || g.icone || '•')}</span>
          <span class="bg-item-tx"><b>${esc(x.titulo)}</b>${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</span>
          ${x.valor_cents != null && window.dsMoney ? `<span class="bg-item-v ds-num">${esc(window.dsMoney(x.valor_cents))}</span>` : ''}
          <span class="bg-item-go" aria-hidden="true">›</span></div>`; }).join('')}</div>`).join('');
      const rodape = carregando ? '<div class="bg-msg"><span class="ds-spinner" aria-hidden="true"></span> Procurando nos módulos que você pode ver…</div>'
        : erro ? `<div class="bg-msg bg-erro">${esc(erro)}</div>` : '';
      const vazio = !n && !carregando && !erro ? `<div class="bg-vazio"><p><b>Nada encontrado para “${esc(st.termo)}”.</b></p><p class="bg-dica">Confira a grafia, tente parte do nome, a placa sem traço ou o número do documento. Você só vê o que as suas permissões liberam.</p></div>` : '';
      const lion = !carregando && st.termo.length >= MIN && fn('abrirLion') ? `<button type="button" class="btn bg-lion" data-bg-lion>🦁 Perguntar ao Lion: “${esc(st.termo.length > 40 ? `${st.termo.slice(0, 40)}…` : st.termo)}”</button>` : '';
      res.innerHTML = blocos + rodape + vazio + (lion ? `<div class="bg-rodape">${lion}</div>` : '');
      abrirLista(true);
      if (n) marcar(0); else { st.sel = -1; input.removeAttribute('aria-activedescendant'); }
      status.textContent = carregando ? '' : n ? `${n} resultado${n === 1 ? '' : 's'}` : 'Nenhum resultado';
    }
    async function buscar() {
      const termo = input.value.replace(/\s+/g, ' ').trim();
      st.termo = termo;
      st.ctrl?.abort();
      if (termo.length < MIN) {
        if (termo.length) { res.innerHTML = `<div class="bg-msg">Digite pelo menos ${MIN} letras ou números.</div>`; abrirLista(true); st.itens = []; st.sel = -1; } else abrirLista(false);
        return;
      }
      if (!abasJs.em) await Promise.race([carregarAbasJs(), new Promise((r) => setTimeout(r, 600))]); // 176 (1ª busca: espera um pouco pelas abas)
      else carregarAbasJs();
      if (termo !== st.termo) return;
      const locais = buscarModulos(termo);
      desenhar(locais, { carregando: true });
      const ctrl = new AbortController();
      st.ctrl = ctrl;
      try {
        const r = await fetch(`/api/busca?q=${encodeURIComponent(termo)}`, { credentials: 'same-origin', signal: ctrl.signal });
        const j = await r.json().catch(() => ({}));
        if (ctrl.signal.aborted || termo !== st.termo) return;
        if (!r.ok) { desenhar(locais, { erro: j.error || 'Não foi possível buscar agora. Tente de novo.' }); return; }
        desenhar([...locais, ...(j.grupos || [])]);
      } catch (err) {
        if (err?.name === 'AbortError') return;
        desenhar(locais, { erro: 'Sem conexão com o servidor. Confira a internet e tente de novo.' });
      }
    }
    function escolher(i) {
      const x = st.itens[i];
      if (!x) return;
      const termo = st.termo;
      abrirLista(false);
      if (x.abrir?.tipo !== 'ajuda') { input.value = ''; st.termo = ''; }
      abrirItem(x.abrir || {}, termo);
    }

    input.addEventListener('input', () => { clearTimeout(st.tm); st.tm = setTimeout(buscar, ESPERA); });
    input.addEventListener('focus', () => { carregarAbasJs(); if (st.termo.length && res.innerHTML) abrirLista(true); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); if (res.classList.contains('hidden') && st.termo) abrirLista(true); marcar(st.sel + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); marcar(st.sel - 1); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        clearTimeout(st.tm);
        if (st.sel >= 0 && !res.classList.contains('hidden')) escolher(st.sel);
        else if (input.value.trim() !== st.termo) buscar();
      } else if (e.key === 'Escape') {
        if (!res.classList.contains('hidden')) { e.preventDefault(); e.stopPropagation(); abrirLista(false); }
        else if (input.value) { e.preventDefault(); e.stopPropagation(); input.value = ''; st.termo = ''; }
      }
    });
    res.addEventListener('mousedown', (e) => e.preventDefault()); // o campo não perde o foco ao clicar na lista
    res.addEventListener('click', (e) => {
      if (e.target.closest('[data-bg-lion]')) { const t = st.termo; abrirLista(false); perguntarLion(t); return; }
      const o = e.target.closest('[data-bg-i]');
      if (o) escolher(Number(o.dataset.bgI));
    });
    res.addEventListener('mousemove', (e) => { const o = e.target.closest('[data-bg-i]'); if (o && Number(o.dataset.bgI) !== st.sel) marcar(Number(o.dataset.bgI)); });
    if (!noDialogo) {
      document.addEventListener('pointerdown', (e) => { if (!bar.contains(e.target)) abrirLista(false); });
    }
    bar.bgFocar = () => { input.focus(); input.select(); };
    bar.bgLimpar = () => { input.value = ''; st.termo = ''; abrirLista(false); };
    return bar;
  }

  /** Monta (ou devolve) o campo dentro de `host` (o painel principal chama a cada desenho). */
  window.bgMontar = (host, existente) => {
    if (!host) return null;
    const bar = existente || criar();
    host.appendChild(bar);
    return bar;
  };

  // ------------------------------------------------------------------ Ctrl+K / ⌘K
  let dlg = null;
  let dlgBar = null;
  function dialogo() {
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.className = 'dlg bg-dlg';
    dlg.setAttribute('aria-labelledby', 'bgDlgTitle');
    dlg.innerHTML = `<header class="dlg-head"><strong id="bgDlgTitle">🔎 Buscar na plataforma</strong><button class="icon" type="button" data-close aria-label="Fechar">✕</button></header>
      <div class="bg-dlg-body"><p class="bg-dlg-dica">Módulos, clientes, fornecedores, placas, contratos, faturas, conversas e ajuda. <span class="ds-kbd">↑</span> <span class="ds-kbd">↓</span> escolhem, <span class="ds-kbd">Enter</span> abre, <span class="ds-kbd">Esc</span> fecha.</p></div>`;
    dlgBar = criar({ noDialogo: true });
    $('.bg-dlg-body', dlg).prepend(dlgBar);
    $('[data-close]', dlg).addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener('close', () => dlgBar.bgLimpar());
    document.body.appendChild(dlg);
    return dlg;
  }
  /** Abre a busca: foca o campo da tela inicial se estiver à vista; senão, o diálogo. */
  function abrirBusca() {
    const app = $('#app');
    if (app && app.classList.contains('hidden')) return; // sem login
    const aberto = [...document.querySelectorAll('dialog[open]')].some((d) => !d.classList.contains('bg-dlg'));
    const naTela = !aberto && [...document.querySelectorAll('.pe-slot .bg-bar')].find((b) => b.getClientRects().length && b.getBoundingClientRect().bottom > 0 && b.getBoundingClientRect().top < window.innerHeight);
    if (naTela) { naTela.bgFocar(); return; }
    const d = dialogo();
    if (!d.open) d.showModal();
    dlgBar.bgFocar();
  }
  window.bgAbrir = abrirBusca;
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      abrirBusca();
    }
  });
})();
