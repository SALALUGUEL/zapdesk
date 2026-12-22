// 🏛️ Painel da diretoria (Governança) e visão executiva no celular.
// Indicadores consolidados do grupo e por CNPJ/unidade: receita faturada e recebida, despesas, resultado (DRE),
// caixa e projeção 30/60/90 dias, inadimplência e aging, ocupação/rentabilidade da frota, ticket e diária média,
// orçado × realizado e pendências críticas, comparando com o período anterior e o mesmo período do ano anterior.
// Tela compacta: cartões grandes em rolagem vertical (sem tabelas largas), boa a 390 px de largura. Abre pelo botão
// 🏛️ Diretoria (computador), pelo menu ☰ Mais (celular) ou pelo endereço /#diretoria (dá para salvar na tela inicial).
// Só leitura. Exige "Diretoria: ver o painel" e, em cada bloco, a permissão do módulo de origem (o servidor decide).
// Usa os utilitários globais de app.js: $, $$, api, esc, toast, state. Documentação: docs/DIRETORIA.md
(() => {
  // 136: diálogos do padrão (public/ds.js) no lugar de prompt()/confirm()/alert() nativos
  const TITULO_DLG = '🏛️ Diretoria'; // título dos diálogos deste módulo (dsPrompt/dsConfirm direto, 148)
  const note = (texto) => { const p = dsConfirm({ titulo: '🏛️ Diretoria', texto: String(texto), confirmar: 'Entendi' }); const d = [...document.querySelectorAll('body > dialog.dlg')].pop(); d?.querySelector('p')?.style.setProperty('white-space', 'pre-line'); const n = d?.querySelector('[data-n]'); if (n) n.hidden = true; return p; }; // aviso longo que precisa ser lido
  const sure = (texto, perigo = false) => dsConfirm({ titulo: TITULO_DLG, texto: String(texto), perigo });
  const dx = { meta: null, data: null, f: { periodo: 'mes', mes: '', ano: '', from: '', to: '', entity_id: '', unit_id: '', regional: '' }, install: null };
  const brl = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const pct = (v) => (v == null ? '—' : `${String(v).replace('.', ',')}%`);
  const int = (v) => (v == null ? '—' : Number(v).toLocaleString('pt-BR'));
  const brD = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');

  // ------------------------------------------------------------------ estrutura (criada aqui: index.html só tem o botão)
  const css = `
  #dirDlg{width:min(1100px,96vw);max-height:94vh;padding:0}
  #dirDlg .dir-body{padding:12px 14px 28px;overflow-y:auto;max-height:calc(94vh - 52px)}
  #dirDlg .dir-bar{display:flex;flex-wrap:wrap;gap:6px;align-items:end;margin-bottom:10px}
  #dirDlg .dir-bar label{display:flex;flex-direction:column;font-size:12px;gap:2px;flex:1 1 140px;min-width:0}
  #dirDlg .dir-bar select,#dirDlg .dir-bar input{width:100%;min-height:40px;font-size:15px}
  #dirDlg .dir-actions{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0 8px}
  #dirDlg .dir-actions .btn{min-height:40px}
  #dirDlg .dir-sec{margin:16px 0 6px;font-size:15px;display:flex;justify-content:space-between;gap:8px;align-items:baseline}
  #dirDlg .dir-sec small{font-weight:400}
  #dirDlg .dir-d{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px}
  #dirDlg .dir-d i{font-style:normal;font-size:11.5px;padding:1px 6px;border-radius:999px;background:rgba(0,0,0,.06)}
  #dirDlg .dir-d i.up{color:#1b7a3a;background:rgba(27,122,58,.1)} #dirDlg .dir-d i.down{color:#b42318;background:rgba(180,35,24,.08)}
  #dirDlg .dir-empty{border:1px dashed var(--line,#ccc);border-radius:12px;padding:10px 12px;color:var(--muted,#666);font-size:14px}
  #dirDlg .dir-list{border:1px solid var(--line,#ddd);border-radius:12px;overflow:hidden}
  #dirDlg .dir-list div{display:flex;justify-content:space-between;gap:10px;padding:9px 12px;border-top:1px solid var(--line,#eee);font-size:14px}
  #dirDlg .dir-list div:first-child{border-top:0}
  #dirDlg .dir-list div span:last-child{text-align:right;white-space:nowrap;font-weight:600}
  #dirDlg .dir-list div.hi{background:rgba(180,35,24,.06)}
  #dirDlg .dir-src{font-size:11.5px;color:var(--muted,#777);margin:4px 2px 0}
  @media (max-width:600px){
    #dirDlg{width:100vw;max-width:100vw;height:100dvh;max-height:100dvh;margin:0;border-radius:0}
    #dirDlg .dir-body{max-height:calc(100dvh - 52px);padding:10px 10px 40px}
    #dirDlg .dir-bar label{flex:1 1 45%}
  }`;
  function build() {
    if ($('#dirDlg')) return;
    const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    const d = document.createElement('dialog');
    d.id = 'dirDlg'; d.className = 'dlg';
    d.innerHTML = `<header class="dlg-head"><strong>🏛️ Painel da diretoria</strong><button class="icon" data-close aria-label="Fechar">✕</button></header>
      <div class="dir-body">
        <form class="dir-bar ds-toolbar" id="dirF">
          <label>Período<select name="periodo"><option value="mes">Mês</option><option value="ano">Ano</option><option value="custom">Escolher datas</option></select></label>
          <label data-p="mes">Mês<input type="month" name="mes"></label>
          <label data-p="ano" class="hidden">Ano<input type="number" name="ano" min="2000" max="2100" inputmode="numeric"></label>
          <label data-p="custom" class="hidden">De<input type="date" name="from"></label>
          <label data-p="custom" class="hidden">Até<input type="date" name="to"></label>
          <label>CNPJ<select name="entity_id"></select></label>
          <label>Unidade (frota)<select name="unit_id"></select></label>
          <label class="hidden" title="Filtra os blocos que têm unidade. Orçamento e pendências continuam sendo da empresa toda.">Regional<select name="regional"></select></label>
        </form>
        <div class="dir-actions">
          <button type="button" class="btn primary small" id="dirGo">🔄 Atualizar</button>
          <a class="btn small" id="dirXlsx" href="#">⬇️ Excel</a>
          <a class="btn small" id="dirCsv" href="#">⬇️ CSV</a>
          <button type="button" class="btn small" id="dirShare">📤 Enviar resumo</button>
          <button type="button" class="btn small hidden" id="dirInstall">📲 Instalar como app</button>
        </div>
        <div id="dirRange"></div>
        <div id="dirOut"><p class="muted">Carregando…</p></div>
      </div>`;
    document.body.appendChild(d);
    d.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) d.close(); });
    d.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-dir-conferir]'); if (!b) return;
      try { await api(`/api/alcadas/autoaprovacoes/${b.dataset.dirConferir}/conferir`, { method: 'POST', body: {} }); toast('Autoaprovação conferida'); load(); } catch (err) { dsToast(err.message, 'danger'); }
    });
    d.addEventListener('close', () => { if (location.hash === '#diretoria') history.replaceState(null, '', location.pathname + location.search); });
    const f = $('#dirF');
    f.addEventListener('change', () => { readForm(); syncForm(); load(); });
    $('#dirGo').onclick = () => { readForm(); load(); };
    $('#dirShare').onclick = share;
    $('#dirInstall').onclick = installApp;
  }

  // ------------------------------------------------------------------ filtros
  function readForm() { const fd = new FormData($('#dirF')); for (const k of Object.keys(dx.f)) dx.f[k] = String(fd.get(k) ?? ''); }
  function syncForm() {
    const f = $('#dirF');
    for (const [k, v] of Object.entries(dx.f)) if (f.elements[k]) f.elements[k].value = v;
    $$('#dirF [data-p]').forEach((el) => el.classList.toggle('hidden', el.dataset.p !== dx.f.periodo));
    const q = qs();
    $('#dirXlsx').href = `/api/diretoria/exportar.xlsx?${q}&cabecalho=1`;
    $('#dirCsv').href = `/api/diretoria/exportar.csv?${q}&cabecalho=1`;
  }
  const qs = () => new URLSearchParams(Object.entries(dx.f).filter(([k, v]) => v && (k === 'periodo' || k === 'entity_id' || k === 'unit_id' || k === 'regional' || (dx.f.periodo === 'mes' && k === 'mes') || (dx.f.periodo === 'ano' && k === 'ano') || (dx.f.periodo === 'custom' && (k === 'from' || k === 'to'))))).toString();

  async function open() {
    build();
    try { dx.meta = await api('/api/diretoria/meta'); } catch (err) { return dsToast(err.message, 'danger'); }
    const m = dx.meta;
    if (!dx.f.mes) dx.f.mes = m.hoje.slice(0, 7);
    if (!dx.f.ano) dx.f.ano = m.hoje.slice(0, 4);
    const f = $('#dirF');
    f.elements.entity_id.innerHTML = `<option value="">Grupo todo</option>${m.entities.map((e) => `<option value="${e.id}">${esc(e.label)}</option>`).join('')}`;
    f.elements.entity_id.closest('label').classList.toggle('hidden', !m.entities.length);
    f.elements.unit_id.innerHTML = `<option value="">${m.restrito ? 'Minhas unidades' : 'Todas'}</option>${m.units.map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}`;
    f.elements.unit_id.closest('label').classList.toggle('hidden', !m.units.length);
    const regs = window.regional183?.lista() || []; // 183/193: a regional filtra os blocos com unidade; os demais dizem "empresa toda"
    f.elements.regional.innerHTML = window.regional183 ? regional183.opcoes(dx.f.regional) : '';
    f.elements.regional.closest('label').classList.toggle('hidden', !regs.length);
    f.elements.mes.max = m.hoje.slice(0, 7); f.elements.to.max = m.hoje; f.elements.from.max = m.hoje;
    syncForm();
    const d = $('#dirDlg');
    if (!d.open) d.showModal();
    if (location.hash !== '#diretoria') history.replaceState(null, '', '#diretoria');
    updateInstall();
    load();
  }

  async function load() {
    if (dx.f.periodo === 'custom' && (!dx.f.from || !dx.f.to)) { dsEmpty($('#dirOut'), { icone: '📅', titulo: 'Escolha as duas datas' }); return; }
    syncForm();
    $('#dirOut').style.opacity = '.55';
    try { dx.data = await api(`/api/diretoria/painel?${qs()}`); } catch (err) { $('#dirOut').style.opacity = ''; dsError($('#dirOut'), err, load); return; }
    $('#dirOut').style.opacity = '';
    render();
  }

  // ------------------------------------------------------------------ desenho
  /** Variação em % (null se não dá para comparar). */
  const delta = (a, b) => (a == null || b == null || b === 0 ? null : Math.round(((a - b) / Math.abs(b)) * 1000) / 10);
  function badges(b, k, goodUp = true) {
    if (!b || !b.atual) return '';
    const out = [];
    for (const [key, lab] of [['anterior', 'vs ant.'], ['ano_anterior', 'vs ano ant.']]) {
      if (!b[key]) continue;
      const d = delta(b.atual[k], b[key][k]);
      if (d == null) { out.push(`<i title="${esc(dx.data.periodo[key].label)}">${lab} —</i>`); continue; }
      const cls = d === 0 ? '' : (d > 0) === goodUp ? 'up' : 'down';
      out.push(`<i class="${cls}" title="${esc(dx.data.periodo[key].label)}">${lab} ${d > 0 ? '▲' : d < 0 ? '▼' : '='} ${String(Math.abs(d)).replace('.', ',')}%</i>`);
    }
    return out.length ? `<div class="dir-d">${out.join('')}</div>` : '';
  }
  // indicadores no padrão .ds-kpi (frente 131); 'bad' = resultado negativo, 'alert' = atenção
  const card = (label, value, extra = '', cls = '') => `<div class="ds-kpi${cls === 'bad' || cls === 'alert' ? ' alerta' : ''}"><span class="ds-kpi-label">${esc(label)}</span><strong class="ds-kpi-value ds-num">${value}</strong>${extra}</div>`;
  const kpi = (b, k, label, fmt, goodUp = true, cls = '') => (b.atual && k in b.atual ? card(label, fmt(b.atual[k]), badges(b, k, goodUp), cls) : '');
  /** Bloco sem permissão ou sem dados: aviso curto, nunca número inventado. */
  function gate(b) {
    if (!b) return '<div class="dir-empty">sem dados</div>';
    if (!b.permitido) return `<div class="dir-empty">🔒 ${esc(b.motivo || 'Sem permissão')}</div>`;
    if (b.sem_dados) return `<div class="dir-empty"><b>sem dados</b>${b.nota ? ` · ${esc(b.nota)}` : ''}</div>`;
    return null;
  }
  const sec = (title, sub = '') => `<h4 class="dir-sec">${title}${sub ? `<small class="muted">${sub}</small>` : ''}</h4>`;
  // 193 (P-183a): com a regional escolhida, cada bloco diz se foi filtrado por ela ou se o número é da empresa toda
  const reg = (b) => (b?.regional ? `<p class="dir-src dir-reg">${b.regional.aplicada ? `🗺️ Regional ${esc(dx.data?.filtros?.regional_name || '')}: ${esc(b.regional.como)}.` : `🏢 <b>Empresa toda</b> — ${esc(b.regional.como)}.`}</p>` : '');
  const src = (b) => `${b?.fonte ? `<p class="dir-src">Fonte: ${esc(b.fonte)}${b.nota ? ` · ${esc(b.nota)}` : ''}</p>` : ''}${reg(b)}`;
  const list = (rows) => (rows.length ? `<div class="dir-list">${rows.map(([l, v, hi]) => `<div class="${hi ? 'hi' : ''}"><span>${l}</span><span>${v}</span></div>`).join('')}</div>` : '');

  function render() {
    const d = dx.data; const B = d.blocos; const P = d.periodo;
    dsRelatorioHead($('#dirRange'), { titulo: 'Painel da diretoria', periodo: P.atual.label, empresa: d.filtros.entity_name, unidade: d.filtros.unit_name,
      criterios: [['Comparado com', [P.anterior?.label, P.ano_anterior?.label].filter(Boolean).join(' e ')], ['Atualizado', new Date(d.gerado_em * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })]] });
    const charts = []; // gráficos ds-chart desenhados depois do innerHTML
    const slot = (cfg) => { charts.push(cfg); return `<div class="dsc-host" data-dir-chart="${charts.length - 1}"></div>`; };
    const pend = d.pendencias;
    let h = '';
    // pendências primeiro: é o que pede ação
    h += sec('🚨 Pendências críticas', pend.itens?.length ? `${pend.total} item(ns)` : '');
    if (pend.permitido === false) h += `<div class="dir-empty">🔒 ${esc(pend.motivo)}</div>`;
    else if (!pend.itens.length) h += '<div class="dir-empty">Nenhuma pendência crítica nos módulos que você vê. ✅</div>';
    else h += `${d.filtros.regional_aviso ? `<p class="dir-src dir-reg">🏢 <b>Empresa toda</b> — as pendências não têm unidade (a regional não filtra esta lista).</p>` : ''}` + list(pend.itens.map((x) => [`${x.nivel === 'alto' ? '🔴' : '🟠'} ${esc(x.label)}<br><small class="muted">${esc(x.onde)}${x.detalhe ? ` · ${esc(x.detalhe)}` : ''}${x.valor_cents ? ` · ${brl(x.valor_cents)}` : ''}</small>`, int(x.n), x.nivel === 'alto']));
    if (pend.sem_permissao?.length) h += `<p class="dir-src">Sem permissão para ver as pendências de: ${esc(pend.sem_permissao.join(', '))}.</p>`;

    // 078: autoaprovações (segregação de funções) — conferência posterior
    const A = d.autoaprovacoes;
    if (A && A.permitido !== false && A.list?.length) {
      h += sec('✍️ Autoaprovações', `${int(A.pendentes)} para conferir`);
      h += '<p class="dir-src">Aprovações em que quem pediu também aprovou (administrador, ou regra de alçada que permite). Confira e marque como conferida.</p>';
      h += list(A.list.map((x) => [`${x.conferida_at ? '✅' : '🟠'} ${esc(x.label)}<br><small class="muted">${esc(x.tipo_label)} · ${esc(x.user_name || '')} · ${new Date(x.at * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })} · ${esc(x.motivo_label)}${x.valido ? '' : ' · item mudou depois'}${x.conferida_at ? ` · conferida por ${esc(x.conferida_name || '')}` : ''}</small>`,
        `${brl(x.valor_cents)}${x.conferida_at ? '' : ` <button type="button" class="btn small" data-dir-conferir="${x.id}">Conferida</button>`}`, !x.conferida_at]));
    }

    h += sec('💵 Receita e despesas', esc(P.atual.label));
    const g1 = gate(B.faturamento); const g2 = gate(B.caixa_realizado);
    h += `<div class="ds-kpis">${g1 ? '' : kpi(B.faturamento, 'faturado_cents', 'Receita faturada', brl) + kpi(B.faturamento, 'ticket_medio_cents', 'Ticket médio por fatura', brl)}
      ${g2 ? '' : kpi(B.caixa_realizado, 'recebido_cents', 'Receita recebida (caixa)', brl) + kpi(B.caixa_realizado, 'despesas_cents', 'Despesas pagas (caixa)', brl, false) + kpi(B.caixa_realizado, 'resultado_caixa_cents', 'Resultado de caixa', brl, true, B.caixa_realizado.atual.resultado_caixa_cents < 0 ? 'bad' : '')}</div>`;
    if (g1) h += `<p class="dir-src">Faturamento:</p>${g1}`; else h += src(B.faturamento);
    if (g2) h += `<p class="dir-src">Caixa realizado:</p>${g2}`; else h += src(B.caixa_realizado);
    if (!g1 && B.faturamento.por_cnpj?.length > 1) h += `<p class="dir-src">Faturado por CNPJ</p>${slot({ tipo: 'rosca', formato: 'brl', titulo: 'Faturado por CNPJ', rotuloTotal: 'Faturado', rotuloCategoria: 'CNPJ', rotulos: B.faturamento.por_cnpj.map((c) => c.nome), series: [{ nome: 'Faturado', valores: B.faturamento.por_cnpj.map((c) => c.faturado_cents) }], tabela: false })}${list(B.faturamento.por_cnpj.map((c) => [esc(c.nome), brl(c.faturado_cents)]))}`;

    h += sec('📒 Resultado gerencial (DRE)');
    const g3 = gate(B.resultado);
    h += g3 || `<div class="ds-kpis">${kpi(B.resultado, 'receitas_cents', 'Receitas', brl)}${kpi(B.resultado, 'custos_cents', 'Custos', brl, false)}${kpi(B.resultado, 'despesas_cents', 'Despesas', brl, false)}${kpi(B.resultado, 'resultado_cents', 'Resultado do período', brl, true, B.resultado.atual.resultado_cents < 0 ? 'bad' : '')}${kpi(B.resultado, 'margem', 'Margem', pct)}</div>${src(B.resultado)}`;

    h += sec('🏦 Caixa e projeção', 'situação de hoje');
    const g4 = gate(B.caixa);
    h += g4 || `<div class="ds-kpis">${card('Saldo das contas hoje', brl(B.caixa.saldo_atual_cents), '', B.caixa.saldo_atual_cents < 0 ? 'bad' : '')}
      ${B.caixa.projecao.map((x) => card(`Saldo projetado em ${x.dias} dias`, brl(x.saldo_final_cents), `<small class="muted">menor saldo ${brl(x.menor_saldo_cents)} em ${brD(x.menor_saldo_data)}${x.negativo_em ? ` · ⚠️ negativo em ${brD(x.negativo_em)}` : ''}</small>`, x.negativo_em ? 'bad' : '')).join('')}</div>${src(B.caixa)}`;

    h += sec('⏰ Inadimplência e aging', 'situação de hoje');
    const g5 = gate(B.inadimplencia);
    h += g5 || `<div class="ds-kpis">${card('Vencido a receber', brl(B.inadimplencia.vencido_cents), `<small class="muted">${int(B.inadimplencia.vencidos)} cobrança(s)</small>`, B.inadimplencia.vencido_cents ? 'alert' : '')}${card('Inadimplência', pct(B.inadimplencia.pct_inadimplencia))}${card('A pagar vencido', brl(B.inadimplencia.pagar_vencido_cents), `<small class="muted">${int(B.inadimplencia.pagar_vencidos)} pagamento(s)</small>`, B.inadimplencia.pagar_vencido_cents ? 'alert' : '')}</div>
      ${B.inadimplencia.aging.some((a) => a.valor_cents) ? slot({ tipo: 'barras', horizontal: true, formato: 'brl', titulo: 'Aging do vencido a receber', rotuloCategoria: 'Faixa de atraso', rotulos: B.inadimplencia.aging.map((a) => a.label), series: [{ nome: 'Vencido', valores: B.inadimplencia.aging.map((a) => a.valor_cents) }], tabela: false }) : ''}
      ${list(B.inadimplencia.aging.map((a) => [`${esc(a.label)} <small class="muted">(${int(a.qtd)})</small>`, brl(a.valor_cents), a.label.startsWith('mais')]))}${src(B.inadimplencia)}`;

    h += sec('🚗 Frota', esc(P.atual.label));
    const g6 = gate(B.frota);
    h += g6 || `<div class="ds-kpis">${kpi(B.frota, 'ocupacao', 'Ocupação', pct)}${kpi(B.frota, 'diaria_media_cents', 'Diária média', brl)}${kpi(B.frota, 'receita_cents', 'Receita da frota', brl)}${kpi(B.frota, 'resultado_cents', 'Resultado da frota', brl, true, B.frota.atual.resultado_cents < 0 ? 'bad' : '')}${kpi(B.frota, 'margem', 'Margem da frota', pct)}${kpi(B.frota, 'veiculos', 'Veículos no período', int)}</div>
      ${B.frota.por_unidade?.length > 1 ? `<p class="dir-src">Por unidade</p>${slot({ tipo: 'barras', horizontal: true, formato: 'pct', titulo: 'Ocupação da frota por unidade', rotuloCategoria: 'Unidade', rotulos: B.frota.por_unidade.map((u) => u.unidade), series: [{ nome: 'Ocupação', valores: B.frota.por_unidade.map((u) => u.ocupacao) }], tabela: false })}${list(B.frota.por_unidade.map((u) => [`${esc(u.unidade)} <small class="muted">(${u.veiculos} carro(s))</small>`, `${pct(u.ocupacao)}${u.resultado_cents != null ? ` · ${brl(u.resultado_cents)}` : ''}`]))}` : ''}${src(B.frota)}`;

    h += sec('🦁 Comercial (reservas)', esc(P.atual.label));
    const g7 = gate(B.comercial);
    h += g7 || `<div class="ds-kpis">${kpi(B.comercial, 'receita_reservas_cents', 'Receita das reservas', brl)}${kpi(B.comercial, 'ticket_medio_cents', 'Ticket médio', brl)}${kpi(B.comercial, 'reservas_pagas', 'Reservas pagas', int)}${kpi(B.comercial, 'conversao', 'Conversão', pct)}</div>${src(B.comercial)}`;

    h += sec('📊 Orçado × realizado');
    const g8 = gate(B.orcamento);
    if (g8) h += g8;
    else {
      const o = B.orcamento;
      const v = (x, goodUp) => `<small class="muted">orçado ${brl(x.orcado_cents)}</small><div class="dir-d"><i class="${x.variacao_cents === 0 ? '' : (x.variacao_cents > 0) === goodUp ? 'up' : 'down'}">${x.variacao_cents >= 0 ? '+' : ''}${brl(x.variacao_cents)}${x.variacao_pct != null ? ` (${pct(x.variacao_pct)})` : ''}</i></div>`;
      h += `<p class="dir-src">Acumulado do ano até ${esc(o.mes_label)} · versão ${o.versao}${o.estouros ? ` · ⚠️ ${o.estouros} linha(s) acima do orçado` : ''}</p>
        <div class="ds-kpis">${card('Receitas realizadas', brl(o.acumulado.receitas.realizado_cents), v(o.acumulado.receitas, true))}${card('Despesas realizadas', brl(o.acumulado.despesas.realizado_cents), v(o.acumulado.despesas, false), o.acumulado.despesas.variacao_cents > 0 ? 'alert' : '')}${card('Resultado realizado', brl(o.acumulado.resultado.realizado_cents), v(o.acumulado.resultado, true))}</div>${src(o)}`;
    }
    $('#dirOut').innerHTML = h;
    $$('#dirOut [data-dir-chart]').forEach((n) => dsChart(n, charts[Number(n.dataset.dirChart)]));
  }

  // ------------------------------------------------------------------ resumo para compartilhar (WhatsApp do próprio aparelho)
  function summaryText() {
    const d = dx.data; if (!d) return '';
    const B = d.blocos; const L = [`🏛️ *Painel da diretoria* — ${d.periodo.atual.label}`, `${d.filtros.entity_name}`];
    const ok = (b) => b && b.permitido && !b.sem_dados;
    if (ok(B.faturamento)) L.push(`Faturado: ${brl(B.faturamento.atual.faturado_cents)}`);
    if (ok(B.caixa_realizado)) L.push(`Recebido: ${brl(B.caixa_realizado.atual.recebido_cents)} · Despesas: ${brl(B.caixa_realizado.atual.despesas_cents)}`);
    if (ok(B.resultado)) L.push(`Resultado (DRE): ${brl(B.resultado.atual.resultado_cents)}`);
    if (ok(B.caixa)) L.push(`Caixa hoje: ${brl(B.caixa.saldo_atual_cents)} · em 30 dias: ${brl(B.caixa.projecao[0].saldo_final_cents)}`);
    if (ok(B.inadimplencia)) L.push(`Vencido a receber: ${brl(B.inadimplencia.vencido_cents)} (${pct(B.inadimplencia.pct_inadimplencia)})`);
    if (ok(B.frota)) L.push(`Ocupação da frota: ${pct(B.frota.atual.ocupacao)}${B.frota.atual.diaria_media_cents != null ? ` · diária média ${brl(B.frota.atual.diaria_media_cents)}` : ''}`);
    if (d.pendencias.itens?.length) L.push(`Pendências: ${d.pendencias.itens.slice(0, 5).map((x) => `${x.label} (${x.n})`).join('; ')}`);
    return L.join('\n');
  }
  async function share() {
    const text = summaryText();
    if (!text) return;
    if (navigator.share) { try { await navigator.share({ text }); return; } catch { /* cancelado */ } }
    try { await navigator.clipboard.writeText(text); toast('Resumo copiado: cole no WhatsApp'); } catch { window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener'); }
  }

  // ------------------------------------------------------------------ instalar como app (manifest + service worker já existem)
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); dx.install = e; updateInstall(); });
  const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
  const ios = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
  function updateInstall() { const b = $('#dirInstall'); if (b) b.classList.toggle('hidden', standalone() || !(dx.install || ios())); }
  async function installApp() {
    if (dx.install) { dx.install.prompt(); try { await dx.install.userChoice; } catch { /* ignore */ } dx.install = null; updateInstall(); return; }
    note('No iPhone: toque em Compartilhar (□↑) e depois em "Adicionar à Tela de Início". Abra o app e o painel fica a um toque em ☰ Mais › 🏛️ Diretoria (ou salve o endereço /#diretoria).');
  }

  // ------------------------------------------------------------------ botões, menu do celular e rota /#diretoria
  async function refreshButton() {
    if (!state.me) return false;
    let ok = false;
    try { await api('/api/diretoria/meta'); ok = true; } catch { ok = false; }
    $('#btnDir')?.classList.toggle('hidden', !ok);
    $$('[data-more="diretoria"]').forEach((b) => b.classList.toggle('hidden', !ok));
    return ok;
  }
  $('#btnDir')?.addEventListener('click', () => open());
  document.addEventListener('click', (e) => { if (e.target.closest('[data-more="diretoria"]')) { $('#moreDlg')?.close(); open(); } });
  window.addEventListener('hashchange', () => { if (location.hash === '#diretoria' && state.me && !$('#dirDlg')?.open) open(); });
  let tries = 0;
  const boot = setInterval(async () => {
    tries += 1;
    if (!state.me) { if (tries > 120) clearInterval(boot); return; }
    clearInterval(boot);
    const ok = await refreshButton();
    if (ok && location.hash === '#diretoria') open();
  }, 500);
  window.openDiretoria = open;
})();
