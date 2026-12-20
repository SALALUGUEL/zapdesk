// Frente 130 — PAINEL PRINCIPAL na tela inicial (acima dos cartões dos módulos).
//  - Computador: dentro do centro (#emptyState › .mod-painel › .pe-slot[data-pe=desk]).
//  - Celular: no diálogo "Módulos" (#modDlg › .pe-slot[data-pe=mob]), atualizado sempre que ele abre.
//  - Dados: GET /api/painel/resumo (src/painel-exec.js) — já vem só o que a pessoa pode ver, da empresa ativa e
//    das unidades dela. Aqui só desenhamos e abrimos o módulo/aba certo pelos botões ORIGINAIS do rail.
//  - Conversas na fila/minhas: números lidos dos contadores que o rail já mostra (respeitam os setores da pessoa).
//  - Componentes .ds-* (docs/UX-PADRAO.md); estilo próprio em public/css/painel.css.
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (c) => (window.dsMoney ? window.dsMoney(c) : `R$ ${((Number(c) || 0) / 100).toFixed(2)}`);
  const num = (n) => (window.dsNum ? window.dsNum(n) : String(n ?? 0));
  const slots = () => [...document.querySelectorAll('.pe-slot')];
  if (!slots().length) return;

  let dados = null;
  let carregando = false;
  let ultimo = 0;

  // ------------------------------------------------------------------ abrir módulo / aba / ação
  const esperar = async (sel, ms = 2500) => {
    const fim = Date.now() + ms;
    while (Date.now() < fim) {
      const el = $(sel);
      if (el && el.getClientRects().length) return el;
      await new Promise((r) => setTimeout(r, 80));
    }
    return $(sel);
  };
  async function abrir(item) {
    const dlg = $('#modDlg');
    if (dlg?.open) dlg.close();
    if (item.alvo === 'pendencias') {
      const box = [...document.querySelectorAll('.pe-pend')].find((x) => x.getClientRects().length);
      box?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const b = item.btn && $(item.btn);
    if (!b) { window.dsToast?.('Abra o módulo pela lista de módulos.', 'info'); return; }
    b.click();
    for (const sel of [item.aba, item.acao]) {
      if (!sel) continue;
      const el = await esperar(sel);
      if (el && !el.classList.contains('active')) el.click();
      else if (el && sel === item.acao) el.click();
    }
  }

  // ------------------------------------------------------------------ desenho
  const nivelCls = (n) => (n ? ` pe-${n}` : '');
  const contador = (nome) => {
    const c = $(`#tabs [data-count="${nome}"]`);
    const t = c && !c.classList.contains('hidden') ? c.textContent.trim() : '';
    return t && /^\d+\+?$/.test(t) ? t : '0';
  };
  function valorKpi(k) {
    if (k.contador) return contador(k.contador);
    return k.tipo === 'money' ? money(k.valor) : num(k.valor);
  }
  function subKpi(k) {
    if (k.detalhe_money != null) return `${esc(k.detalhe_prefixo || '')}${esc(money(k.detalhe_money))}`;
    return k.detalhe ? esc(k.detalhe) : '';
  }
  function dataLonga(iso) {
    const d = new Date(`${iso}T12:00:00`);
    if (Number.isNaN(d.getTime())) return '';
    const s = d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function html(d) {
    const s = d.saudacao;
    const un = s.unidades?.length ? s.unidades.map((u) => u.code || u.name).join(', ') : '';
    const ctx = [
      `<span class="ds-badge info" title="Empresa ativa">🏢 ${esc(s.empresa?.nome)}</span>`,
      s.entidade?.nome && s.entidade.nome !== s.empresa?.nome ? `<span class="ds-badge" title="CNPJ principal">${esc(s.entidade.nome)}</span>` : '',
      un ? `<span class="ds-badge${s.restrito ? ' warn' : ''}" title="${s.restrito ? 'Você vê só os números destas unidades' : 'Suas unidades'}">📍 ${esc(un)}${s.restrito ? ' · só as suas' : ''}</span>` : '<span class="ds-badge">📍 Todas as unidades</span>',
    ].join(' ');
    const kpis = d.kpis.map((k, i) => `<button type="button" class="ds-kpi pe-kpi${nivelCls(k.nivel)}" data-pe-k="${i}" title="Abrir ${esc(k.rotulo)}">
        <span class="ds-kpi-label">${k.icone ? `<span aria-hidden="true">${esc(k.icone)}</span> ` : ''}${esc(k.rotulo)}</span>
        <strong class="ds-kpi-value ds-num" ${k.contador ? `data-pe-cont="${esc(k.contador)}"` : ''}>${esc(valorKpi(k))}</strong>
        <span class="pe-kpi-sub">${subKpi(k)}</span></button>`).join('');
    const pend = d.pendencias.map((p, i) => `<li><button type="button" class="pe-pend-item${nivelCls(p.nivel)}" data-pe-p="${i}">
        <span class="pe-pend-ic" aria-hidden="true">${esc(p.icone || '•')}</span>
        <span class="pe-pend-tx"><b>${esc(p.titulo)}</b><small>${esc(p.detalhe || '')}${p.voce_pediu ? ' · você pediu' : ''}</small></span>
        <span class="pe-pend-n">${p.n != null ? `<span class="ds-badge ${p.nivel === 'danger' ? 'danger' : p.nivel === 'warn' ? 'warn' : 'info'}">${esc(num(p.n))}</span>` : ''}${p.valor_cents ? `<small class="ds-num">${esc(money(p.valor_cents))}</small>` : ''}</span>
        <span class="pe-pend-go" aria-hidden="true">›</span></button></li>`).join('');
    const atalhos = d.atalhos.map((a, i) => `<button type="button" class="pe-atalho" data-pe-a="${i}" data-btn="${esc(a.btn)}"><span aria-hidden="true">${esc(a.icone)}</span><span>${esc(a.rotulo)}</span></button>`).join('');
    return `<section class="pe-painel" aria-label="Painel principal">
      <header class="pe-head">
        <div class="pe-ola"><p class="pe-data">${esc(dataLonga(s.hoje))}</p><h1 class="ds-h1">${esc(s.texto)}, ${esc(s.nome)}</h1><p class="pe-ctx">${ctx}</p></div>
        <button type="button" class="btn small pe-refresh" data-pe-refresh title="Atualizar os números" aria-label="Atualizar os números">↻<span class="pe-refresh-tx"> Atualizar</span></button>
      </header>
      ${d.kpis.length ? `<div class="ds-kpis pe-kpis">${kpis}</div>` : ''}
      <div class="pe-cols">
        <section class="ds-card pe-pend"><h2 class="ds-section-title">Pendências e aprovações</h2>${d.pendencias.length ? `<ul class="pe-pend-list">${pend}</ul>` : '<div class="pe-pend-vazio"></div>'}</section>
        ${d.atalhos.length ? `<section class="ds-card pe-atalhos"><h2 class="ds-section-title">Atalhos frequentes</h2><div class="pe-atalhos-grid">${atalhos}</div></section>` : ''}
      </div>
    </section>`;
  }

  function render() {
    for (const slot of slots()) {
      if (!dados) continue;
      slot.innerHTML = html(dados);
      const vazio = $('.pe-pend-vazio', slot);
      if (vazio && window.dsEmpty) window.dsEmpty(vazio, { icone: '✅', titulo: 'Tudo em dia', texto: 'Nenhuma pendência ou aprovação esperando por você agora.' });
    }
    sincronizar();
  }
  function esqueleto() {
    for (const slot of slots()) {
      if (slot.firstChild) continue;
      slot.innerHTML = `<section class="pe-painel" aria-busy="true"><div class="ds-skeleton" style="height:28px;max-width:320px"></div><div class="ds-kpis pe-kpis">${'<div class="ds-skeleton" style="height:76px"></div>'.repeat(4)}</div></section>`;
    }
  }

  // contadores do atendimento e atalhos de módulos escondidos acompanham o rail
  function sincronizar() {
    for (const el of document.querySelectorAll('[data-pe-cont]')) {
      const v = contador(el.dataset.peCont);
      if (el.textContent !== v) el.textContent = v;
    }
    for (const a of document.querySelectorAll('.pe-atalho[data-btn]')) {
      const b = $(a.dataset.btn);
      a.classList.toggle('hidden', !b || b.classList.contains('hidden') || b.style.display === 'none');
    }
  }

  async function carregar(forcar = false) {
    if (carregando || (!forcar && Date.now() - ultimo < 20000 && dados)) return;
    carregando = true;
    if (!dados) esqueleto();
    try {
      const r = await fetch('/api/painel/resumo', { credentials: 'same-origin' });
      if (r.status === 401) { for (const s of slots()) s.textContent = ''; return; }
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Não foi possível carregar o painel.');
      dados = j;
      ultimo = Date.now();
      render();
    } catch (err) {
      if (!dados) for (const s of slots()) { if (window.dsError) window.dsError(s, err, () => carregar(true)); else s.textContent = err.message; }
    } finally { carregando = false; }
  }

  // ------------------------------------------------------------------ eventos
  document.addEventListener('click', (ev) => {
    const t = ev.target.closest?.('.pe-painel [data-pe-k], .pe-painel [data-pe-p], .pe-painel [data-pe-a], .pe-painel [data-pe-refresh]');
    if (!t || !dados) return;
    if (t.hasAttribute('data-pe-refresh')) { carregar(true); return; }
    const item = t.dataset.peK != null ? dados.kpis[t.dataset.peK] : t.dataset.peP != null ? dados.pendencias[t.dataset.peP] : dados.atalhos[t.dataset.peA];
    if (item) abrir(item);
  });

  const app = $('#app');
  const logado = () => !app || !app.classList.contains('hidden');
  if (app) new MutationObserver(() => { if (logado()) carregar(); else { dados = null; for (const s of slots()) s.textContent = ''; } }).observe(app, { attributes: true, attributeFilter: ['class'] });
  const dlg = $('#modDlg');
  if (dlg) new MutationObserver(() => { if (dlg.open && logado()) carregar(); }).observe(dlg, { attributes: true, attributeFilter: ['open'] });
  const host = $('#emptyState');
  if (host) new MutationObserver(() => { if (!host.classList.contains('hidden') && logado()) carregar(); }).observe(host, { attributes: true, attributeFilter: ['class'] });
  const rail = $('#rail');
  let agendado = false;
  if (rail) new MutationObserver(() => { if (!agendado) { agendado = true; requestAnimationFrame(() => { agendado = false; sincronizar(); }); } })
    .observe(rail, { subtree: true, attributes: true, attributeFilter: ['class', 'style'], childList: true, characterData: true });
  // ao fechar a janela de um módulo (algo pode ter mudado), atualiza os números
  let tmFechar = 0;
  document.addEventListener('close', (ev) => {
    if (ev.target?.tagName !== 'DIALOG' || ev.target.id === 'modDlg' || !logado() || !dados) return;
    clearTimeout(tmFechar); tmFechar = setTimeout(() => carregar(true), 600);
  }, true);
  // a cada 2 minutos, se a tela inicial estiver à vista
  setInterval(() => { if (document.visibilityState === 'visible' && logado() && slots().some((s) => s.getClientRects().length)) carregar(true); }, 120000);
  if (logado()) carregar();
})();
