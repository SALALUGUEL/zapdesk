// Frente 130 — PAINEL PRINCIPAL na tela inicial (acima dos cartões dos módulos).
//  - Computador: dentro do centro (#emptyState › .mod-painel › .pe-slot[data-pe=desk]).
//  - Celular: no diálogo "Módulos" (#modDlg › .pe-slot[data-pe=mob]), atualizado sempre que ele abre.
//  - Dados: GET /api/painel/resumo (src/painel-exec.js) — já vem só o que a pessoa pode ver, da empresa ativa e
//    das unidades dela. Aqui só desenhamos e abrimos o módulo/aba certo pelos botões ORIGINAIS do rail.
//  - Conversas na fila/minhas: números lidos dos contadores que o rail já mostra (respeitam os setores da pessoa).
//  - Componentes .ds-* (docs/UX-PADRAO.md); estilo próprio em public/css/painel.css.
// Frente 142 (rodada 2):
//  - ⚙️ Personalizar: escolher e ordenar indicadores e atalhos (PUT/DELETE /api/painel/preferencias), "Restaurar padrão".
//  - Comparação com o período anterior em cada indicador que tem histórico e o gráfico da tendência (dsChart, ds-chart.js).
//  - Agenda do dia (retiradas e devoluções de hoje com cliente, placa, hora e unidade).
//  - Filtro por unidade (quem tem mais de uma) e tempo real pelo socket do app (evento "painel"), com o intervalo de
//    2 minutos como reserva quando não há socket.
// Frente 166: no topo, o campo de BUSCA / AJUDA (public/busca-global.js, montado em [data-bg-host] e preservado entre
//  os desenhos para não perder o que a pessoa está digitando) e o atalho ✉️ E-mail (só para quem tem e-mail, com os não
//  lidos que o próprio módulo de e-mail já mostra no rail — #emailBadge). Os dois podem ser escondidos no ⚙️ Personalizar.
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
  let tendSel = null; // id do indicador cujo gráfico está aberto
  const graficos = [];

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
    // 142: texto a procurar (código do pedido, placa…) no primeiro campo de busca visível da janela aberta
    if (item.busca) {
      await new Promise((r) => setTimeout(r, 400));
      const campo = [...document.querySelectorAll('dialog[open] input[type="search"], dialog[open] input.search, dialog[open] input[placeholder*="uscar"]')].find((x) => x.getClientRects().length);
      if (campo) { campo.value = item.busca; campo.dispatchEvent(new Event('input', { bubbles: true })); campo.dispatchEvent(new Event('change', { bubbles: true })); }
    }
  }
  window.peAbrir = abrir; // 142: usado também pela tela da conferência de integridade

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
  /** 142: variação contra o período anterior (texto e sentido). Sem base (anterior 0) mostra a diferença absoluta. */
  function variacao(k) {
    const t = k.tendencia;
    if (!t || t.anterior == null || k.valor == null) return null;
    const dif = Number(k.valor) - Number(t.anterior);
    const fmt = (v) => (t.formato === 'brl' ? money(Math.abs(v)) : num(Math.abs(v)));
    let txt;
    if (dif === 0) txt = '= igual';
    else if (Number(t.anterior) > 0) txt = `${dif > 0 ? '▲' : '▼'} ${Math.abs(Math.round((dif / Number(t.anterior)) * 100))}%`;
    else txt = `${dif > 0 ? '▲ +' : '▼ −'}${fmt(dif)}`;
    const cls = t.sentido === 'alta_boa' && dif ? (dif > 0 ? ' up' : ' down') : '';
    return { txt, cls, title: `${t.rotulo_anterior}: ${t.formato === 'brl' ? money(t.anterior) : num(t.anterior)}` };
  }
  function dataLonga(iso) {
    const d = new Date(`${iso}T12:00:00`);
    if (Number.isNaN(d.getTime())) return '';
    const s = d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  const SIT = {
    a_retirar: ['A retirar', ''], retirado: ['Retirado', 'ok'],
    com_cliente: ['Com o cliente', 'warn'], devolvido: ['Devolvido', 'ok'], nao_retirado: ['Não retirado', ''],
  };

  function agendaHtml(ag) {
    const linha = (x, i, tipo) => {
      const [sit, cls] = SIT[x.situacao] || [x.situacao, ''];
      return `<li><button type="button" class="pe-ag-item" data-pe-g="${tipo}:${i}" title="Abrir o pedido ${esc(x.codigo)}">
        <span class="pe-ag-hora ds-num">${esc(x.hora || '—')}</span>
        <span class="pe-ag-tx"><b>${esc(x.cliente || 'Cliente não informado')}</b>
          <small>${esc(x.codigo)} · ${x.placa ? `<span class="pe-ag-placa">${esc(x.placa)}</span>` : 'carro a definir'}${x.unidade ? ` · 📍 ${esc(x.unidade.codigo || x.unidade.nome)}` : ''}${x.no_endereco ? ' · 🚚 no endereço' : ''}</small></span>
        <span class="ds-badge ${cls}">${esc(sit)}</span></button></li>`;
    };
    const col = (titulo, ic, lista, total, tipo) => `<div class="pe-ag-col"><h3 class="pe-ag-h">${ic} ${esc(titulo)} <span class="ds-badge">${esc(num(total))}</span></h3>
      ${lista.length ? `<ul class="pe-ag-list">${lista.map((x, i) => linha(x, i, tipo)).join('')}</ul>${total > lista.length ? `<p class="pe-ag-mais">Mais ${esc(num(total - lista.length))} na lista de pedidos.</p>` : ''}` : `<p class="pe-ag-vazio">Nenhuma ${tipo === 'r' ? 'retirada' : 'devolução'} hoje.</p>`}</div>`;
    return `<section class="ds-card pe-agenda" aria-label="Agenda do dia"><h2 class="ds-section-title">Agenda do dia</h2>
      <div class="pe-ag-cols">${col('Retiradas', '🔑', ag.retiradas, ag.retiradas_total, 'r')}${col('Devoluções', '↩️', ag.devolucoes, ag.devolucoes_total, 'd')}</div></section>`;
  }

  function tendenciaHtml(lista) {
    if (!lista.length) return '';
    if (!lista.some((k) => k.id === tendSel)) tendSel = lista[0].id;
    const k = lista.find((x) => x.id === tendSel);
    return `<section class="ds-card pe-tend" aria-label="Tendência"><div class="pe-tend-head"><h2 class="ds-section-title">Tendência</h2>
      <div class="pe-tend-chips" role="tablist">${lista.map((x) => `<button type="button" role="tab" class="pe-chip${x.id === tendSel ? ' active' : ''}" aria-selected="${x.id === tendSel}" data-pe-t="${esc(x.id)}">${esc(x.rotulo)}</button>`).join('')}</div></div>
      <p class="pe-tend-sub">${esc(k.tendencia.periodo || '')} · comparação: ${esc(k.tendencia.rotulo_anterior || '')}</p>
      <div class="pe-tend-chart" data-pe-chart></div></section>`;
  }

  function html(d) {
    const s = d.saudacao;
    const un = s.unidades?.length ? s.unidades.map((u) => u.code || u.name).join(', ') : '';
    const filtro = d.unidades?.opcoes?.length ? d.unidades : null;
    const ctx = [
      `<span class="ds-badge info" title="Empresa ativa">🏢 ${esc(s.empresa?.nome)}</span>`,
      s.entidade?.nome && s.entidade.nome !== s.empresa?.nome ? `<span class="ds-badge" title="CNPJ principal">${esc(s.entidade.nome)}</span>` : '',
      filtro ? '' : un ? `<span class="ds-badge${s.restrito ? ' warn' : ''}" title="${s.restrito ? 'Você vê só os números destas unidades' : 'Suas unidades'}">📍 ${esc(un)}${s.restrito ? ' · só as suas' : ''}</span>` : '<span class="ds-badge">📍 Todas as unidades</span>',
    ].join(' ');
    const sel = filtro ? `<label class="ds-filter pe-unid"><span>Unidade</span><select data-pe-unidade aria-label="Filtrar o painel por unidade">
        <option value="todas"${filtro.atual ? '' : ' selected'}>${s.restrito ? 'Todas as minhas' : 'Todas as unidades'}</option>
        ${filtro.opcoes.map((u) => `<option value="${u.id}"${filtro.atual?.id === u.id ? ' selected' : ''}>${esc(u.code ? `${u.code} · ${u.name}` : u.name)}</option>`).join('')}</select></label>` : '';
    // 193 (P-183a): filtro por regional (as opções vêm de public/frente183.js; sem regional cadastrada, não aparece)
    const regs = window.regional183?.lista() || [];
    const selReg = regs.length ? `<label class="ds-filter pe-unid" title="Mostra só o que é das unidades da regional. Registro sem unidade fica de fora enquanto o filtro está ligado."><span>Regional</span><select data-pe-regional aria-label="Filtrar o painel por regional">${window.regional183.opcoes(regional193)}</select></label>` : '';
    const avisoReg = d.regional ? `<p class="ds-hint pe-regional-aviso" role="note">🗺️ <b>Regional ${esc(d.regional.nome)}</b> — ${esc(d.regional.aviso)}</p>` : '';
    const kpis = d.kpis.map((k, i) => {
      const v = variacao(k);
      return `<button type="button" class="ds-kpi pe-kpi${nivelCls(k.nivel)}" data-pe-k="${i}" title="Abrir ${esc(k.rotulo)}">
        <span class="ds-kpi-label">${k.icone ? `<span aria-hidden="true">${esc(k.icone)}</span> ` : ''}${esc(k.rotulo)}</span>
        <strong class="ds-kpi-value ds-num" ${k.contador ? `data-pe-cont="${esc(k.contador)}"` : ''}>${esc(valorKpi(k))}</strong>
        ${v ? `<span class="ds-kpi-delta${v.cls}" title="${esc(v.title)}">${esc(v.txt)} <span class="pe-delta-base">vs. ${esc(k.tendencia.rotulo_curto || k.tendencia.rotulo_anterior)}</span></span>` : ''}
        <span class="pe-kpi-sub">${subKpi(k)}</span></button>`;
    }).join('');
    const pend = d.pendencias.map((p, i) => `<li><button type="button" class="pe-pend-item${nivelCls(p.nivel)}" data-pe-p="${i}">
        <span class="pe-pend-ic" aria-hidden="true">${esc(p.icone || '•')}</span>
        <span class="pe-pend-tx"><b>${esc(p.titulo)}</b><small>${esc(p.detalhe || '')}${p.voce_pediu ? ' · você pediu' : ''}</small></span>
        <span class="pe-pend-n">${p.n != null ? `<span class="ds-badge ${p.nivel === 'danger' ? 'danger' : p.nivel === 'warn' ? 'warn' : 'info'}">${esc(num(p.n))}</span>` : ''}${p.valor_cents ? `<small class="ds-num">${esc(money(p.valor_cents))}</small>` : ''}</span>
        <span class="pe-pend-go" aria-hidden="true">›</span></button></li>`).join('');
    const atalhos = d.atalhos.map((a, i) => `<button type="button" class="pe-atalho" data-pe-a="${i}" data-btn="${esc(a.btn)}"><span aria-hidden="true">${esc(a.icone)}</span><span>${esc(a.rotulo)}</span></button>`).join('');
    const ag = d.blocos?.reservas?.agenda;
    const tend = d.kpis.filter((k) => k.tendencia?.serie?.length);
    // 166: busca e atalho do e-mail (sem `tela`, de servidor antigo, mostra a busca)
    const tela = Array.isArray(d.tela) ? d.tela : ['busca'];
    const topo = tela.map((id) => (id === 'busca' ? '<div class="pe-busca" data-bg-host></div>'
      : id === 'email' ? `<button type="button" class="pe-email hidden" data-pe-email title="Abrir o e-mail" aria-label="Abrir o e-mail"><span class="pe-email-ic" aria-hidden="true">✉️</span><span class="pe-email-tx"><b>E-mail</b><small data-pe-email-n></small></span><span class="ds-badge danger pe-email-n hidden" data-pe-email-badge></span></button>` : '')).join('');
    return `<section class="pe-painel" aria-label="Painel principal">
      <header class="pe-head">
        <div class="pe-ola"><p class="pe-data">${esc(dataLonga(s.hoje))}</p><h1 class="ds-h1">${esc(s.texto)}, ${esc(s.nome)}</h1><p class="pe-ctx">${ctx}</p></div>
        <div class="pe-head-acoes">${sel}${selReg}
          <button type="button" class="btn small pe-refresh" data-pe-config title="Escolher e ordenar indicadores e atalhos" aria-label="Personalizar o painel">⚙️<span class="pe-refresh-tx"> Personalizar</span></button>
          <button type="button" class="btn small pe-refresh" data-pe-refresh title="Atualizar os números" aria-label="Atualizar os números">↻<span class="pe-refresh-tx"> Atualizar</span></button>
        </div>
      </header>${avisoReg}
      ${topo ? `<div class="pe-topo">${topo}</div>` : ''}
      ${d.kpis.length ? `<div class="ds-kpis pe-kpis">${kpis}</div>` : d.personalizacao?.kpis?.length ? '<p class="pe-nota">Todos os indicadores estão escondidos. Use ⚙️ Personalizar para mostrar de novo.</p>' : ''}
      ${ag || tend.length ? `<div class="pe-cols">${ag ? agendaHtml(ag) : ''}${tendenciaHtml(tend)}</div>` : ''}
      <div class="pe-cols">
        <section class="ds-card pe-pend"><h2 class="ds-section-title">Pendências e aprovações</h2>${d.pendencias.length ? `<ul class="pe-pend-list">${pend}</ul>` : '<div class="pe-pend-vazio"></div>'}</section>
        ${d.atalhos.length ? `<section class="ds-card pe-atalhos"><h2 class="ds-section-title">Atalhos frequentes</h2><div class="pe-atalhos-grid">${atalhos}</div></section>` : ''}
      </div>
    </section>`;
  }

  function desenharGraficos() {
    while (graficos.length) { try { graficos.pop().destruir(); } catch { /* já saiu da tela */ } }
    if (!window.dsChart || !dados) return;
    const k = dados.kpis.find((x) => x.id === tendSel);
    if (!k?.tendencia) return;
    const t = k.tendencia;
    for (const host of document.querySelectorAll('[data-pe-chart]')) {
      if (!host.getClientRects().length) continue;
      graficos.push(window.dsChart(host, {
        tipo: 'barras', rotulos: t.rotulos, formato: t.formato, altura: 190, titulo: `${k.rotulo} — ${t.periodo}`,
        series: [{ nome: k.rotulo, valores: t.serie }],
        destaque: { nome: 'Agora', cor: 2, teste: (si, i) => i === t.serie.length - 1 },
        legenda: false, vazio: 'Ainda não há movimento neste período.',
      }));
    }
  }

  function render() {
    for (const slot of slots()) {
      if (!dados) continue;
      // 166: o campo de busca sobrevive ao redesenho (texto, resultados e foco)
      const bar = slot.querySelector('.bg-bar');
      const foco = bar && bar.contains(document.activeElement) ? document.activeElement : null;
      const cur = foco ? [foco.selectionStart, foco.selectionEnd] : null;
      bar?.remove();
      slot.innerHTML = html(dados);
      const host = $('[data-bg-host]', slot);
      if (host && window.bgMontar) window.bgMontar(host, bar || null);
      if (foco && host) { foco.focus({ preventScroll: true }); try { foco.setSelectionRange(...cur); } catch { /* campo sem seleção */ } }
      const vazio = $('.pe-pend-vazio', slot);
      if (vazio && window.dsEmpty) window.dsEmpty(vazio, { icone: '✅', titulo: 'Tudo em dia', texto: 'Nenhuma pendência ou aprovação esperando por você agora.' });
    }
    sincronizar();
    requestAnimationFrame(desenharGraficos);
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
    // 166: atalho do e-mail acompanha o botão do rail (o módulo esconde quando o e-mail está desligado) e o contador dele
    const emBtn = $('#btnEmail');
    const emBadge = $('#emailBadge');
    const nTx = emBadge && !emBadge.classList.contains('hidden') ? emBadge.textContent.trim() : '';
    const n = /^\d+\+?$/.test(nTx) && nTx !== '0' ? nTx : '';
    for (const el of document.querySelectorAll('.pe-email')) {
      el.classList.toggle('hidden', !emBtn || emBtn.classList.contains('hidden'));
      const b = $('[data-pe-email-badge]', el);
      b.textContent = n; b.classList.toggle('hidden', !n);
      $('[data-pe-email-n]', el).textContent = n ? `${n} não lido${n === '1' ? '' : 's'}` : 'Abrir a caixa';
      el.setAttribute('aria-label', n ? `Abrir o e-mail: ${n} não lido${n === '1' ? '' : 's'}` : 'Abrir o e-mail');
    }
  }

  let regional193 = ''; // 193: regional escolhida no painel ('' = todas)
  async function carregar(forcar = false) {
    if (carregando || (!forcar && Date.now() - ultimo < 20000 && dados)) return;
    carregando = true;
    if (!dados) esqueleto();
    ligarSocket();
    try {
      const r = await fetch(`/api/painel/resumo${regional193 ? `?regional=${encodeURIComponent(regional193)}` : ''}`, { credentials: 'same-origin' }); // 193: regional escolhida na tela (não fica gravada)
      if (r.status === 401) { for (const s of slots()) s.textContent = ''; return; }
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Não foi possível carregar o painel.');
      dados = j;
      window.peEmpresaAtiva = j.saudacao?.empresa?.nome || null; // 142: cabeçalho do CSV da conferência de integridade
      ultimo = Date.now();
      render();
    } catch (err) {
      if (!dados) for (const s of slots()) { if (window.dsError) window.dsError(s, err, () => carregar(true)); else s.textContent = err.message; }
    } finally { carregando = false; }
  }
  const api = async (url, method, body) => {
    const r = await fetch(url, { method, credentials: 'same-origin', headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Não foi possível salvar.');
    return j;
  };

  // ------------------------------------------------------------------ 142: personalizar (indicadores e atalhos)
  function personalizar() {
    if (!dados?.personalizacao) return;
    const estado = { blocos: (dados.personalizacao.blocos || []).map((x) => ({ ...x })), kpis: dados.personalizacao.kpis.map((x) => ({ ...x })), atalhos: dados.personalizacao.atalhos.map((x) => ({ ...x })) };
    const d = document.createElement('dialog');
    d.className = 'dlg pe-cfg-dlg';
    d.setAttribute('aria-label', 'Personalizar o painel');
    const lista = (k) => estado[k].map((x, i) => `<li class="pe-cfg-item${x.visivel ? '' : ' off'}">
        <label class="pe-cfg-ck"><input type="checkbox" data-c="${k}:${i}" ${x.visivel ? 'checked' : ''} /><span aria-hidden="true">${esc(x.icone || '•')}</span> <span>${esc(x.rotulo)}</span></label>
        <span class="pe-cfg-mv"><button type="button" class="btn small" data-m="${k}:${i}:-1" aria-label="Subir ${esc(x.rotulo)}" ${i ? '' : 'disabled'}>↑</button><button type="button" class="btn small" data-m="${k}:${i}:1" aria-label="Descer ${esc(x.rotulo)}" ${i < estado[k].length - 1 ? '' : 'disabled'}>↓</button></span></li>`).join('');
    const corpo = () => `<header class="dlg-head"><strong>⚙️ Personalizar o painel</strong><button class="icon" type="button" data-x aria-label="Fechar">✕</button></header>
      <div class="pe-cfg-body">
        <p class="pe-cfg-nota">Marque o que quer ver e use ↑ ↓ para ordenar. A busca também abre com Ctrl+K (⌘K no Mac) de qualquer tela. Vale só para você, nesta empresa. Só aparecem aqui os indicadores e atalhos que as suas permissões liberam.</p>
        ${estado.blocos.length ? `<h3 class="ds-section-title">Topo da tela</h3><ul class="pe-cfg-list">${lista('blocos')}</ul>` : ''}
        ${estado.kpis.length ? `<h3 class="ds-section-title">Indicadores</h3><ul class="pe-cfg-list">${lista('kpis')}</ul>` : ''}
        ${estado.atalhos.length ? `<h3 class="ds-section-title">Atalhos</h3><ul class="pe-cfg-list">${lista('atalhos')}</ul>` : ''}
        <div class="error" data-err></div>
        <div class="ds-form-actions pe-cfg-acoes"><button type="button" class="btn" data-r>↺ Restaurar padrão</button><span class="pe-cfg-esp"></span><button type="button" class="btn" data-x>Cancelar</button><button type="button" class="btn primary" data-s>Salvar</button></div>
      </div>`;
    const redesenhar = (foco) => { d.innerHTML = corpo(); if (foco) d.querySelector(`[data-m="${foco}"]`)?.focus(); };
    redesenhar();
    document.body.appendChild(d);
    d.showModal();
    const fechar = () => { d.close(); d.remove(); };
    d.addEventListener('cancel', (e) => { e.preventDefault(); fechar(); });
    d.addEventListener('change', (e) => {
      const c = e.target.closest('[data-c]'); if (!c) return;
      const [k, i] = c.dataset.c.split(':'); estado[k][Number(i)].visivel = c.checked;
      c.closest('.pe-cfg-item').classList.toggle('off', !c.checked);
    });
    d.addEventListener('click', async (e) => {
      if (e.target.closest('[data-x]')) { fechar(); return; }
      const m = e.target.closest('[data-m]');
      if (m) {
        const [k, i, dir] = m.dataset.m.split(':'); const a = Number(i); const b = a + Number(dir);
        if (b < 0 || b >= estado[k].length) return;
        [estado[k][a], estado[k][b]] = [estado[k][b], estado[k][a]];
        redesenhar(`${k}:${b}:${dir}`);
        return;
      }
      const err = d.querySelector('[data-err]');
      try {
        if (e.target.closest('[data-r]')) {
          const ok = await (window.dsConfirm ? window.dsConfirm({ titulo: 'Restaurar o painel', texto: 'Voltar busca, e-mail, indicadores e atalhos ao padrão do sistema (todos à vista, na ordem original)?', confirmar: 'Restaurar' }) : Promise.resolve(true));
          if (!ok) return;
          await api('/api/painel/preferencias', 'DELETE');
          fechar(); window.dsToast?.('Painel restaurado ao padrão'); carregar(true);
        } else if (e.target.closest('[data-s]')) {
          const corpoPut = Object.fromEntries(['kpis', 'atalhos', ...(estado.blocos.length ? ['blocos'] : [])].map((k) => [k, { ordem: estado[k].map((x) => x.id), ocultos: estado[k].filter((x) => !x.visivel).map((x) => x.id) }]));
          await api('/api/painel/preferencias', 'PUT', corpoPut);
          fechar(); window.dsToast?.('Painel personalizado'); carregar(true);
        }
      } catch (er) { if (err) err.textContent = er.message; }
    });
  }

  // ------------------------------------------------------------------ eventos
  document.addEventListener('click', (ev) => {
    const t = ev.target.closest?.('.pe-painel [data-pe-k], .pe-painel [data-pe-p], .pe-painel [data-pe-a], .pe-painel [data-pe-refresh], .pe-painel [data-pe-config], .pe-painel [data-pe-t], .pe-painel [data-pe-g], .pe-painel [data-pe-email]');
    if (!t || !dados) return;
    if (t.hasAttribute('data-pe-email')) { // 166
      if ($('#modDlg')?.open) $('#modDlg').close();
      if (typeof window.openEmail === 'function') window.openEmail(); else $('#btnEmail')?.click();
      return;
    }
    if (t.hasAttribute('data-pe-refresh')) { carregar(true); return; }
    if (t.hasAttribute('data-pe-config')) { personalizar(); return; }
    if (t.dataset.peT) { tendSel = t.dataset.peT; render(); return; }
    if (t.dataset.peG) {
      const [tipo, i] = t.dataset.peG.split(':');
      const x = dados.blocos?.reservas?.agenda?.[tipo === 'r' ? 'retiradas' : 'devolucoes']?.[Number(i)];
      if (x) abrir({ btn: '#btnCom', aba: '#comTabs [data-cpane="comList"]', busca: x.codigo });
      return;
    }
    const item = t.dataset.peK != null ? dados.kpis[t.dataset.peK] : t.dataset.peP != null ? dados.pendencias[t.dataset.peP] : dados.atalhos[t.dataset.peA];
    if (item) abrir(item);
  });
  // 193 (P-183a): troca de regional recarrega os números; quando as opções chegam (frente183.js), o seletor aparece
  document.addEventListener('change', (ev) => {
    const s = ev.target.closest?.('.pe-painel [data-pe-regional]');
    if (!s) return;
    regional193 = s.value; carregar(true);
  });
  document.addEventListener('regional183:pronto', () => { if (dados) render(); });
  document.addEventListener('change', async (ev) => {
    const s = ev.target.closest?.('.pe-painel [data-pe-unidade]');
    if (!s) return;
    try { await api('/api/painel/preferencias', 'PUT', { unidade: s.value === 'todas' ? null : Number(s.value) }); } catch (err) { window.dsToast?.(err.message, 'danger'); }
    carregar(true);
  });

  const app = $('#app');
  const logado = () => !app || !app.classList.contains('hidden');
  const visivel = () => document.visibilityState === 'visible' && logado() && slots().some((s) => s.getClientRects().length);
  if (app) new MutationObserver(() => { if (logado()) carregar(); else { dados = null; for (const s of slots()) s.textContent = ''; } }).observe(app, { attributes: true, attributeFilter: ['class'] });
  const dlg = $('#modDlg');
  if (dlg) new MutationObserver(() => { if (dlg.open && logado()) carregar(atrasado); atrasado = false; }).observe(dlg, { attributes: true, attributeFilter: ['open'] });
  const host = $('#emptyState');
  if (host) new MutationObserver(() => { if (!host.classList.contains('hidden') && logado()) { carregar(atrasado); atrasado = false; } }).observe(host, { attributes: true, attributeFilter: ['class'] });
  const rail = $('#rail');
  let agendado = false;
  if (rail) new MutationObserver(() => { if (!agendado) { agendado = true; requestAnimationFrame(() => { agendado = false; sincronizar(); }); } })
    .observe(rail, { subtree: true, attributes: true, attributeFilter: ['class', 'style'], childList: true, characterData: true });
  // ao fechar a janela de um módulo (algo pode ter mudado), atualiza os números
  let tmFechar = 0;
  document.addEventListener('close', (ev) => {
    if (ev.target?.tagName !== 'DIALOG' || ev.target.id === 'modDlg' || ev.target.classList.contains('pe-cfg-dlg') || !logado() || !dados) return;
    clearTimeout(tmFechar); tmFechar = setTimeout(() => carregar(true), 600);
  }, true);

  // 142: tempo real — o servidor avisa "o painel mudou" (sem dados) e a tela busca de novo, se estiver à vista;
  // escondida, marca para atualizar ao voltar. O socket é o do app (public/app.js), criado depois do login.
  let atrasado = false;
  let tmSock = 0;
  let socketLigado = null;
  function ligarSocket() {
    let s = null;
    try { s = typeof socket !== 'undefined' ? socket : null; } catch { s = null; } // eslint-disable-line no-undef
    if (!s || s === socketLigado || typeof s.on !== 'function') return;
    socketLigado = s;
    s.on('painel', () => {
      if (!visivel()) { atrasado = true; return; }
      clearTimeout(tmSock); tmSock = setTimeout(() => carregar(true), 800);
    });
  }
  const socketOk = () => { try { return !!(socketLigado && socketLigado.connected); } catch { return false; } };
  // reserva: a cada 2 minutos sem socket (licenciado, conexão caída); com socket, a cada 10 minutos por garantia
  setInterval(() => { ligarSocket(); if (visivel() && (!socketOk() || Date.now() - ultimo > 600000)) carregar(true); }, 120000);
  let largura = window.innerWidth;
  window.addEventListener('resize', () => { if (Math.abs(window.innerWidth - largura) > 40) { largura = window.innerWidth; requestAnimationFrame(desenharGraficos); } });
  if (logado()) carregar();
})();
