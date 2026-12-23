// SAL BI (migração 091): abas novas na janela 📊 Orçamento e BI — 🎯 Indicadores (comparativo período × período anterior
// × ano anterior), 🏁 Metas (por mês e escopo, com realizado, % e ritmo) e 🧩 Relatórios salvos (construtor sobre os
// relatórios do hub + envio agendado por e-mail/WhatsApp). A visibilidade das abas é feita por public/orcamento.js
// (data-bi = precisa de "Relatórios: ver"). Usa os utilitários globais de app.js: $, $$, api, esc, toast, state.
// Documentação: docs/BI.md
(() => {
  const bx = { meta: null, def: null, reports: [], saved: [] };
  const brl = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const pctTxt = (v) => (v == null ? '—' : `${(Math.round(v * 1000) / 10).toString().replace('.', ',')}%`);
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const qs = (o) => new URLSearchParams(Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null))).toString();
  const el = (id) => document.getElementById(id);
  const fail = (err) => dsToast(err.message, 'danger');
  const opts = (obj, cur, empty) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + Object.entries(obj).map(([k, v]) => `<option value="${esc(k)}"${String(k) === String(cur ?? '') ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const listOpts = (list, cur, empty) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + list.map((x) => `<option value="${x.id}"${Number(cur) === x.id ? ' selected' : ''}>${esc(x.label || x.name)}</option>`).join('');
  const fmt = (v, t) => (t === 'money' ? brl(v) : t === 'pct' ? pctTxt(v) : t === 'date' ? brDate(v) : v == null ? '—' : t === 'num' ? String(v).replace('.', ',') : esc(String(v)));
  async function loadMeta() { bx.meta = await api('/api/bi/meta'); return bx.meta; }

  // ======================================================== 🎯 INDICADORES
  async function renderInd() {
    try { await loadMeta(); } catch (err) { el('biInd').innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const m = bx.meta;
    el('biInd').innerHTML = `<div class="ds-rel"><div class="ds-toolbar">
        <label class="ds-filter">De <input type="date" id="biIF" value="${m.today.slice(0, 8)}01" /></label>
        <label class="ds-filter">Até <input type="date" id="biIT" value="${m.today}" /></label>
        <label class="ds-filter" title="Frota, comercial e faturamento (113)">Unidade <select id="biIU">${listOpts(m.units, '', m.restricted ? 'Minhas unidades' : 'Todas')}</select></label>
        <label class="ds-filter">Empresa (faturamento) <select id="biIE">${listOpts(m.entities, '', 'Todas')}</select></label>
        ${window.regional183?.lista().length ? `<label class="ds-filter" title="Frota, comercial e faturamento só das unidades da regional. Registro sem unidade fica de fora enquanto o filtro está ligado.">Regional <select id="biIG">${regional183.opcoes('')}</select></label>` : '' /* 193 (P-183a) */}
        <button type="button" class="btn primary" data-bi="ind-ver">Ver</button>
      </div><div id="biIOut"></div>
      <p class="ds-rel-nota">Compara o período com o <b>período anterior de mesmo tamanho</b> e com o <b>mesmo período do ano anterior</b>. Só números que já estão no sistema; aparecem só os blocos que você pode ver. Detalhes por categoria, unidade, carro, vendedor e cliente: aba 📈 Relatórios › "Indicadores da locadora".</p></div>`;
    loadInd();
  }
  const indParams = () => ({ from: el('biIF').value, to: el('biIT').value, unit_id: el('biIU').value, entity_id: el('biIE').value, ...(el('biIG')?.value ? { regional: el('biIG').value } : {}) }); // 193: regional
  const selTxt = (id) => { const s = el(id); return s && s.value ? s.options[s.selectedIndex].textContent.trim() : ''; };
  async function loadInd() {
    let r;
    const out = el('biIOut'); out.style.opacity = '.55';
    try { r = await api(`/api/bi/indicadores?${qs(indParams())}`); } catch (err) { out.style.opacity = ''; dsError(out, err, loadInd); return; }
    out.style.opacity = '';
    const sinal = (s) => (s === 'melhor' ? 'up' : s === 'pior' ? 'down' : '');
    const arrow = (s, d) => (d.pct == null ? '' : `<small class="ds-kpi-delta ${sinal(s)}">${d.pct > 0 ? '▲' : d.pct < 0 ? '▼' : '='} ${String(d.pct).replace('.', ',')}%${s === 'melhor' ? ' (melhor)' : s === 'pior' ? ' (pior)' : ''}</small>`);
    const blocos = [...new Set(r.items.map((x) => x.bloco))];
    // destaques: o primeiro indicador de cada bloco (até 4), com a variação sobre o período anterior
    const kpis = blocos.map((b) => r.items.find((x) => x.bloco === b)).filter(Boolean).slice(0, 4);
    const xq = qs({ ...indParams(), cabecalho: 1 });
    out.innerHTML = `<div class="ds-rel"><div id="biIHead"></div>
      <div class="ds-rel-acoes"><a class="btn small" href="/api/bi/indicadores.xlsx?${xq}">⬇️ Excel</a> <a class="btn small" href="/api/bi/indicadores.csv?${xq}">⬇️ CSV</a></div>
      ${r.sem_acesso.length ? `<p class="ds-rel-nota">🔒 Fora deste painel: ${r.sem_acesso.map(esc).join(' · ')}</p>` : ''}
      ${kpis.length ? `<div class="ds-kpis">${kpis.map((x) => `<div class="ds-kpi${x.sinal_anterior === 'pior' ? ' alerta' : ''}"><span class="ds-kpi-label">${esc(x.bloco)} · ${esc(x.label)}</span><strong class="ds-kpi-value ds-num">${fmt(x.atual, x.type)}</strong>${arrow(x.sinal_anterior, x.var_anterior) || '<span class="ds-kpi-sub">sem comparação</span>'}</div>`).join('')}</div>` : ''}
      ${r.items.length ? `<div class="ds-table-wrap"><table class="ds-table"><thead><tr><th>Indicador</th><th class="ds-num">${brDate(r.from)} a ${brDate(r.to)}</th><th class="ds-num">Anterior<br><small>${brDate(r.anterior.from)} a ${brDate(r.anterior.to)}</small></th><th class="ds-num">Ano anterior<br><small>${brDate(r.ano_anterior.from)} a ${brDate(r.ano_anterior.to)}</small></th></tr></thead><tbody>
        ${blocos.map((b) => `<tr><th colspan="4" style="text-align:left;position:static">${esc(b)}</th></tr>${r.items.filter((x) => x.bloco === b).map((x) => `<tr><td>${esc(x.label)}${x.nota ? `<br><small class="muted bi-nota-conta">${esc(x.nota)}</small>` : ''}</td><td class="ds-num"><b>${fmt(x.atual, x.type)}</b></td>
          <td class="ds-num">${fmt(x.anterior, x.type)} ${arrow(x.sinal_anterior, x.var_anterior)}</td><td class="ds-num">${fmt(x.ano_anterior, x.type)} ${arrow(x.sinal_ano_anterior, x.var_ano_anterior)}</td></tr>`).join('')}`).join('')}
      </tbody></table></div>` : '<div id="biIEmpty"></div>'}
      <p class="ds-rel-nota">▲/▼ = variação do período atual sobre o comparado; verde é melhor, vermelho é pior (para custo, oficina, ociosidade e inadimplência, menor é melhor).</p></div>`;
    dsRelatorioHead(el('biIHead'), { titulo: 'Indicadores da locadora', periodo: { de: r.from, ate: r.to }, empresa: selTxt('biIE') || 'Todas', unidade: selTxt('biIU') || (bx.meta?.restricted ? 'Minhas unidades' : 'Todas'),
      criterios: [...(r.regional ? [['Regional', `${r.regional.nome} (frota, comercial e faturamento só das unidades dela; registro sem unidade fica de fora)`]] : []), ['Comparado com', `${brDate(r.anterior.from)} a ${brDate(r.anterior.to)} e ${brDate(r.ano_anterior.from)} a ${brDate(r.ano_anterior.to)}`]] });
    if (!r.items.length) dsEmpty(el('biIEmpty'), { icone: '🔒', titulo: 'Nenhum indicador disponível', texto: 'Suas permissões não incluem os módulos de origem destes indicadores.' });
  }

  // ======================================================== 🏁 METAS
  const curMonth = () => (bx.meta?.today || new Date().toISOString()).slice(0, 7);
  async function renderMetas() {
    try { await loadMeta(); } catch (err) { el('biMetas').innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const m = bx.meta;
    el('biMetas').innerHTML = `<div class="rep-filters">
        <label>Mês <input type="month" id="biMM" value="${curMonth()}" /></label>
        <label><input type="checkbox" id="biMA" /> mostrar desativadas</label>
        ${m.can_goals ? '<button type="button" class="btn primary" data-bi="meta-nova">➕ Nova meta</button> <button type="button" class="btn" data-bi="meta-copiar">📋 Copiar do mês anterior</button>' : ''}
      </div><div id="biMForm"></div><div id="biMOut"></div>
      <p class="muted small-note">Realizado calculado na hora com os dados do sistema. "Ritmo" = projeção do mês corrente mantida a média diária até hoje (não vale para ocupação). Metas não são apagadas: desative a que não vale mais. Quem é vendedor vê as próprias metas.</p>`;
    el('biMM').onchange = loadMetas; el('biMA').onchange = loadMetas;
    loadMetas();
  }
  const ST = { atingida: '', no_ritmo: 'fr-al-info', abaixo_do_ritmo: 'fr-al-soon', nao_atingida: 'fr-al-late', futura: 'fr-al-info' };
  async function loadMetas() {
    let r;
    try { r = await api(`/api/bi/metas?${qs({ month: el('biMM').value, all: el('biMA').checked ? '1' : '' })}`); } catch (err) { el('biMOut').innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    bx.goals = r.list;
    const v = (g, x) => (x == null ? '—' : g.type === 'money' ? brl(x) : g.type === 'pct' ? `${String(x).replace('.', ',')}%` : Number(x).toLocaleString('pt-BR'));
    el('biMOut').innerHTML = r.list.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Indicador</th><th>Escopo</th><th>Meta</th><th>Realizado</th><th>Atingido</th><th>Ritmo (fim do mês)</th><th>Situação</th>${r.can_manage ? '<th></th>' : ''}</tr>
      ${r.list.map((g) => `<tr${g.active ? '' : ' class="muted"'}><td>${esc(g.indicator_label)}${g.mine ? ' <small class="fr-al fr-al-info">minha</small>' : ''}</td><td><small>${esc(g.scope_label)}</small></td><td class="n">${v(g, g.target)}</td><td class="n"><b>${v(g, g.actual)}</b></td>
        <td class="n">${g.pct == null ? '—' : `${String(g.pct).replace('.', ',')}%`}<div style="height:4px;background:var(--line);border-radius:2px;margin-top:3px"><div style="height:4px;width:${Math.min(100, g.pct || 0)}%;background:${(g.pct || 0) >= 100 ? '#1e8e3e' : '#257de0'};border-radius:2px"></div></div></td>
        <td class="n">${v(g, g.projection)}</td><td><span class="fr-al ${ST[g.status] || ''}">${esc(g.active ? g.status_label : 'Desativada')}</span></td>
        ${r.can_manage ? `<td><button type="button" class="btn small" data-bi-meta="${g.id}">Alterar</button></td>` : ''}</tr>`).join('')}</table></div>`
      : '<p class="muted">Nenhuma meta neste mês.</p>';
  }
  function metaForm(g = null) {
    const m = bx.meta;
    const ind = g ? g.indicator : Object.keys(m.goal_indicators)[0];
    if (!ind) { el('biMForm').innerHTML = '<p class="muted">Você não vê nenhum indicador que aceite meta.</p>'; return; }
    el('biMForm').innerHTML = `<form class="pt-new" id="biMF" data-id="${g?.id || ''}" novalidate><h3 style="margin:4px 0">${g ? `Alterar meta: ${esc(g.indicator_label)} · ${esc(g.scope_label)}` : '➕ Nova meta'}</h3><div class="rep-filters">
      ${g ? '' : `<label>Mês <input type="month" name="month" value="${el('biMM').value || curMonth()}" required /></label>
        <label>Indicador <select name="indicator" id="biMFI">${opts(Object.fromEntries(Object.entries(m.goal_indicators).map(([k, d]) => [k, d.label])), ind)}</select></label>
        <label>Escopo <select name="scope" id="biMFS"></select></label><label id="biMFIdL">Qual <select name="scope_id" id="biMFId"></select></label>`}
      <label>Meta <input name="target" id="biMFT" value="${g ? (g.type === 'money' ? (g.target / 100).toFixed(2).replace('.', ',') : String(g.target).replace('.', ',')) : ''}" inputmode="decimal" style="width:130px" required /></label>
      <label style="flex:1">Observação <input name="notes" maxlength="500" value="${esc(g?.notes || '')}" /></label>
      ${g ? `<label>Situação <select name="active"><option value="1"${g.active ? ' selected' : ''}>Ativa</option><option value="0"${g.active ? '' : ' selected'}>Desativada</option></select></label>` : ''}
      </div><p class="row"><button class="btn primary">Salvar</button> <button type="button" class="btn" data-bi="meta-fecha">Cancelar</button> <small class="muted" id="biMFHint"></small></p></form>`;
    if (!g) { el('biMFI').onchange = metaScopes; metaScopes(); } else el('biMFHint').textContent = g.type === 'money' ? 'Em reais' : g.type === 'pct' ? 'Em % (0 a 100)' : 'Quantidade';
  }
  function metaScopes() {
    const m = bx.meta; const d = m.goal_indicators[el('biMFI').value];
    el('biMFS').innerHTML = d.scopes.filter((s) => !m.restricted || s === 'unidade').map((s) => `<option value="${s}">${esc(m.goal_scopes[s])}</option>`).join('');
    el('biMFHint').textContent = d.type === 'money' ? 'Meta em reais' : d.type === 'pct' ? 'Meta em % (0 a 100)' : 'Meta em quantidade';
    const fill = () => {
      const s = el('biMFS').value;
      el('biMFIdL').classList.toggle('hidden', s === 'empresa');
      el('biMFId').innerHTML = s === 'cnpj' ? listOpts(m.entities) : s === 'unidade' ? listOpts(m.units) : s === 'vendedor' ? listOpts(m.users) : '';
    };
    el('biMFS').onchange = fill; fill();
  }

  // ======================================================== 🧩 RELATÓRIOS SALVOS E ENVIO AGENDADO
  async function renderSalvos() {
    try { await loadMeta(); bx.reports = (await api('/api/orcamento/relatorios')).list; bx.saved = (await api('/api/bi/salvos')).list; } catch (err) { el('biSalvos').innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const m = bx.meta;
    el('biSalvos').innerHTML = `<p class="row"><button type="button" class="btn primary" data-bi="salvo-novo">➕ Montar relatório</button></p>
      <div id="biSForm"></div><div id="biSOut"></div>
      <div class="table-wrap"><table class="table com-table">${bx.saved.length ? `<tr><th>Nome</th><th>Relatório base</th><th>Período</th><th>Dono</th><th>Envios</th><th></th></tr>${bx.saved.map((s) => `<tr>
        <td><b>${esc(s.name)}</b>${s.shared ? ' <small class="fr-al fr-al-info">compartilhado</small>' : ''}</td><td><small>${esc(s.report_title)}</small></td><td><small>${esc(s.period_label)}${s.regional_name ? ` · regional: ${esc(s.regional_name)}` : ''}</small></td><td><small>${esc(s.owner_name)}</small></td><td class="n">${s.schedules || ''}</td>
        <td><button type="button" class="btn small" data-bi-abrir="${s.id}">Abrir</button>${s.owner_id === m.user_id || m.is_admin ? ` <button type="button" class="btn small" data-bi-editar="${s.id}">Editar</button>` : ''}</td></tr>`).join('')}` : '<tr><td class="muted">Nenhum relatório salvo ainda. Monte um a partir de qualquer relatório do hub.</td></tr>'}</table></div>
      ${m.can_schedule ? '<h3 style="margin:14px 0 4px">⏰ Envio agendado</h3><div id="biAg"></div>' : '<p class="muted small-note">Envio agendado por e-mail/WhatsApp: precisa da permissão "Relatórios: agendar envio".</p>'}
      ${m.is_admin ? '<h3 style="margin:14px 0 4px">👥 Quem pode (administrador)</h3><div id="biPerm"></div>' : ''}`;
    if (m.can_schedule) loadAgenda();
    if (m.is_admin) renderPerm();
  }
  function salvoForm(s = null) {
    const m = bx.meta; const cfg = s?.config || {};
    const mods = [...new Set(bx.reports.map((r) => r.module))];
    el('biSForm').innerHTML = `<form class="pt-new" id="biSF" data-id="${s?.id || ''}" novalidate><h3 style="margin:4px 0">${s ? `Editar: ${esc(s.name)}` : '➕ Montar relatório'}</h3>
      <div class="rep-filters">
        <label style="flex:1">Nome <input name="name" maxlength="100" value="${esc(s?.name || '')}" required /></label>
        <label style="flex:2">Relatório base <select id="biSK" ${s ? 'disabled' : ''}>${mods.map((md) => `<optgroup label="${esc(md)}">${bx.reports.filter((r) => r.module === md).map((r) => `<option value="${r.key}"${r.key === (s?.report_key) ? ' selected' : ''}>${esc(r.title)}</option>`).join('')}</optgroup>`).join('')}</select></label>
      </div><div class="rep-filters">
        <label>Período <select name="period" id="biSP">${opts(m.periods, cfg.period || 'mes_atual')}</select></label>
        <label class="biSFix">De <input type="date" name="from" value="${cfg.from || ''}" /></label><label class="biSFix">Até <input type="date" name="to" value="${cfg.to || ''}" /></label>
        <label>Empresa <select name="entity_id">${listOpts(m.entities, cfg.entity_id, 'Todas')}</select></label>
        ${window.regional183?.lista().length || cfg.regional ? `<label title="O relatório salvo guarda a regional. Vale nos relatórios que têm unidade; quem abre ou recebe continua vendo só as unidades que já pode ver.">Regional <select name="regional">${window.regional183?.opcoes(cfg.regional ? String(cfg.regional) : '') || '<option value="">Todas</option>'}</select></label>` : '' /* 195 (P-193b) */}
        <label>Ordenar por <select name="sort_col" id="biSSort"></select></label>
        <label>Ordem <select name="sort_dir"><option value="desc"${cfg.sort?.dir === 'asc' ? '' : ' selected'}>maior → menor</option><option value="asc"${cfg.sort?.dir === 'asc' ? ' selected' : ''}>menor → maior</option></select></label>
        <label>Limite de linhas <input name="limit" type="number" min="1" max="5000" value="${cfg.limit || ''}" style="width:90px" placeholder="todas" /></label>
        <label><input type="checkbox" name="shared" value="1"${s?.shared ? ' checked' : ''} /> compartilhar com quem pode ver o relatório</label>
      </div>
      <p style="margin:6px 0 2px"><b>Colunas</b> <small class="muted">(nenhuma marcada = todas)</small></p><div id="biSCols" class="rep-filters"></div>
      <p style="margin:6px 0 2px"><b>Filtros</b> <small class="muted">(até 5; dinheiro em reais, % de 0 a 100)</small></p><div id="biSFil"></div>
      <p class="row"><button type="button" class="btn" data-bi="salvo-previa">👁️ Prévia</button> <button class="btn primary">Salvar</button> <button type="button" class="btn" data-bi="salvo-fecha">Cancelar</button></p></form>`;
    const fill = () => {
      const def = bx.reports.find((r) => r.key === el('biSK').value); if (!def) return;
      const cols = def.columns;
      el('biSCols').innerHTML = cols.map((c) => `<label style="flex-direction:row;gap:4px"><input type="checkbox" name="col" value="${esc(c.label)}"${(cfg.columns || []).includes(c.label) ? ' checked' : ''} /> ${esc(c.label)}</label>`).join('');
      el('biSSort').innerHTML = `<option value="">(ordem do relatório)</option>${cols.map((c) => `<option value="${esc(c.label)}"${cfg.sort?.column === c.label ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}`;
      const f = cfg.filters || [];
      el('biSFil').innerHTML = Array.from({ length: 5 }, (_, i) => `<div class="rep-filters biSFRow"><select class="biFc"><option value="">—</option>${cols.map((c) => `<option value="${esc(c.label)}"${f[i]?.column === c.label ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}</select>
        <select class="biFo">${opts(m.filter_ops, f[i]?.op || 'contem')}</select><input class="biFv" value="${esc(f[i]?.value || '')}" maxlength="120" /></div>`).join('');
    };
    el('biSK').onchange = () => { cfg.columns = []; cfg.filters = []; cfg.sort = null; fill(); };
    const fix = () => document.querySelectorAll('#biSF .biSFix').forEach((x) => x.classList.toggle('hidden', el('biSP').value !== 'fixo'));
    el('biSP').onchange = fix; fix(); fill();
  }
  function salvoBody() {
    const f = el('biSF'); const fd = new FormData(f);
    return {
      name: fd.get('name'), report_key: el('biSK').value, period: fd.get('period'), from: fd.get('from'), to: fd.get('to'), entity_id: fd.get('entity_id'), regional: fd.get('regional') || '', // 195 (P-193b)
      sort: fd.get('sort_col') ? { column: fd.get('sort_col'), dir: fd.get('sort_dir') } : null, limit: fd.get('limit'), shared: fd.get('shared') ? 1 : 0,
      columns: fd.getAll('col'),
      filters: [...f.querySelectorAll('.biSFRow')].map((r) => ({ column: r.querySelector('.biFc').value, op: r.querySelector('.biFo').value, value: r.querySelector('.biFv').value })).filter((x) => x.column && x.value.trim()),
    };
  }
  function showResult(r, savedId = null) {
    const LIM = 300;
    el('biSOut').innerHTML = `<h3 style="margin:8px 0 4px">${esc(r.saved?.name || r.title)} <small class="muted">${brDate(r.from)} a ${brDate(r.to)} · ${r.rows.length} de ${r.total_rows} linha(s)</small></h3>
      ${savedId ? `<p class="row"><a class="btn small" href="/api/bi/salvos/${savedId}/exportar.xlsx">⬇️ Excel</a> <a class="btn small" href="/api/bi/salvos/${savedId}/exportar.csv">⬇️ CSV</a> <a class="btn small" href="/api/bi/salvos/${savedId}/exportar.pdf" title="Baixa agora o mesmo PDF que vai de anexo no envio agendado">⬇️ PDF</a> <button type="button" class="btn small" data-bi="fecha-res">Fechar</button></p>` : '<p class="muted small-note">Prévia (ainda não salvo).</p>'}
      ${r.regional ? `<p class="muted small-note">🗺️ Regional: <b>${esc(r.regional.nome)}</b>${r.regional.aplicada ? '' : ' — não aplicada (relatório sem unidade: empresa toda)'}</p>` : '' /* 195 (P-193b) */}
      ${r.note ? `<p class="muted small-note">ℹ️ ${esc(r.note)}</p>` : ''}
      <div class="table-wrap"><table class="table com-table"><tr>${r.columns.map((c) => `<th>${esc(c.label)}</th>`).join('')}</tr>
      ${r.rows.slice(0, LIM).map((row) => `<tr>${row.map((v, i) => `<td class="${['money', 'int', 'pct'].includes(r.columns[i].type) ? 'n' : ''}">${fmt(v, r.columns[i].type)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${r.columns.length || 1}" class="muted">Nada no período com esses filtros.</td></tr>`}</table></div>
      ${r.rows.length > LIM ? `<p class="muted">Mostrando ${LIM} — exporte para ver tudo.</p>` : ''}`;
  }
  async function loadAgenda() {
    let r;
    try { r = await api('/api/bi/agendamentos'); } catch (err) { el('biAg').innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    bx.schedules = r.list;
    el('biAg').innerHTML = `<p class="muted small-note">Canais agora: WhatsApp ${r.whatsapp_conectado ? '✅ conectado' : '❌ desconectado'} · E-mail ${r.email_configurado ? '✅ configurado' : '❌ não configurado (Ajustes › Portal do site)'}. Sem canal, nada é enviado (fica registrado). O relatório é gerado com as permissões de cada destinatário na hora do envio; a mensagem leva só totais e destaques (sem CPF).</p>
      ${bx.saved.length ? '<p class="row"><button type="button" class="btn" data-bi="ag-novo">➕ Agendar envio</button></p>' : ''}<div id="biAgForm"></div>
      <div class="table-wrap"><table class="table com-table">${r.list.length ? `<tr><th>Relatório</th><th>Quando</th><th>Canais</th><th>Para</th><th>Últimos envios</th><th></th></tr>${r.list.map((s) => `<tr${s.active ? '' : ' class="muted"'}>
        <td>${esc(s.saved_name)}</td><td><small>${esc(s.when)}${s.active ? '' : ' (desligado)'}</small></td><td><small>${[s.channels.email && (s.channels.xlsx ? 'e-mail + Excel' : 'e-mail'), s.channels.whatsapp && (s.channels.wa_anexo ? `WhatsApp + ${s.channels.wa_anexo === 'pdf' ? 'PDF' : 'Excel'}` : 'WhatsApp')].filter(Boolean).join(', ')}</small></td>
        <td><small>${s.recipient_names.map(esc).join(', ')}</small></td>
        <td><small>${s.runs.slice(0, 4).map((x) => `${esc(x.user_name || '')} · ${esc(x.channel)}: <b>${esc(x.status)}</b>${x.error ? ` (${esc(x.error)})` : ''}`).join('<br>') || '—'}</small></td>
        <td>${s.active ? `<button type="button" class="btn small" data-bi-agenv="${s.id}">Enviar agora</button> <button type="button" class="btn small" data-bi-ageditar="${s.id}">Alterar</button> <button type="button" class="btn small" data-bi-agoff="${s.id}">Desligar</button>` : `<button type="button" class="btn small" data-bi-agon="${s.id}">Religar</button>`}</td></tr>`).join('')}` : '<tr><td class="muted">Nenhum envio agendado.</td></tr>'}</table></div>`;
  }
  function agForm(s = null) {
    const m = bx.meta;
    el('biAgForm').innerHTML = `<form class="pt-new" id="biAgF" data-id="${s?.id || ''}" novalidate><div class="rep-filters">
      <label>Relatório salvo <select name="saved_report_id" ${s ? 'disabled' : ''}>${bx.saved.map((x) => `<option value="${x.id}"${s?.saved_report_id === x.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
      <label>Frequência <select name="frequency" id="biAgFr">${opts(m.frequencies, s?.frequency || 'semanal')}</select></label>
      <label id="biAgWd">Dia da semana <select name="weekday">${m.weekdays.map((d, i) => `<option value="${i}"${(s?.weekday ?? 1) === i ? ' selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
      <label id="biAgMd">Dia do mês <input type="number" name="monthday" min="1" max="28" value="${s?.monthday || 1}" style="width:70px" /></label>
      <label>Hora (Cuiabá) <input type="number" name="hour" min="6" max="22" value="${s?.hour ?? 8}" style="width:70px" /></label>
      <label style="flex-direction:row;gap:4px"><input type="checkbox" name="email" value="1"${!s || s.channels.email ? ' checked' : ''} /> e-mail</label>
      <label style="flex-direction:row;gap:4px"><input type="checkbox" name="whatsapp" value="1"${s?.channels.whatsapp ? ' checked' : ''} /> WhatsApp</label>
      <label style="flex-direction:row;gap:4px" title="Planilha com as linhas que cada pessoa pode ver (só no e-mail)"><input type="checkbox" name="xlsx" value="1"${s?.channels.xlsx ? ' checked' : ''} /> anexar Excel (.xlsx) no e-mail</label>
      <label title="Arquivo com as linhas que cada pessoa pode ver, enviado depois do texto (113)">Anexo no WhatsApp <select name="wa_anexo"><option value="">— só o texto —</option><option value="xlsx"${s?.channels.wa_anexo === 'xlsx' ? ' selected' : ''}>Excel (.xlsx)</option><option value="pdf"${s?.channels.wa_anexo === 'pdf' ? ' selected' : ''}>PDF</option></select></label>
      </div><p style="margin:6px 0 2px"><b>Para quem</b> <small class="muted">(só aparecem pessoas com "Relatórios: ver"; quem não pode ver o módulo do relatório é recusado)</small></p>
      <div class="rep-filters">${m.users.filter((u) => u.can_reports).map((u) => `<label style="flex-direction:row;gap:4px"><input type="checkbox" name="rec" value="${u.id}"${s?.recipients.includes(u.id) ? ' checked' : ''} /> ${esc(u.name)}</label>`).join('')}</div>
      <p class="row"><button class="btn primary">Salvar</button> <button type="button" class="btn" data-bi="ag-fecha">Cancelar</button></p></form>`;
    const sync = () => { const v = el('biAgFr').value; el('biAgWd').classList.toggle('hidden', v !== 'semanal'); el('biAgMd').classList.toggle('hidden', v !== 'mensal'); };
    el('biAgFr').onchange = sync; sync();
  }
  const PERMS = [['relatorios.ver', 'Relatórios: ver'], ['metas.gerenciar', 'Metas: gerenciar'], ['relatorios.agendar', 'Relatórios: agendar envio']];
  function renderPerm() {
    const list = bx.meta.users.filter((u) => u.role !== 'admin');
    el('biPerm').innerHTML = `<div class="table-wrap"><table class="table com-table"><tr><th>Pessoa</th>${PERMS.map(([, l]) => `<th>${esc(l)}</th>`).join('')}</tr>
      ${list.map((u) => `<tr><td>${esc(u.name)}</td>${PERMS.map(([k]) => `<td><button type="button" class="dept-toggle ${u.permissions.includes(k) ? 'on' : ''}" data-bi-perm="${u.id}" data-k="${k}">${u.permissions.includes(k) ? '✅ Sim' : 'Não'}</button></td>`).join('')}</tr>`).join('') || '<tr><td class="muted">Só há administradores (já podem tudo).</td></tr>'}</table></div>
      <p class="muted small-note">Administradores sempre podem. As três permissões são só de pessoas (o Lion nunca tem). Também ficam em Ajustes › Usuários (coluna Relatórios).</p>`;
  }

  // ======================================================== EVENTOS
  const dlg = el('orcDlg');
  if (!dlg) return;
  el('orcTabs').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-orcpane]'); if (!b || !b.dataset.bi) return;
    ({ biInd: renderInd, biMetas: renderMetas, biSalvos: renderSalvos })[b.dataset.orcpane]?.();
  });
  dlg.addEventListener('click', async (ev) => {
    const t = ev.target;
    const pm = t.closest('[data-bi-perm]');
    if (pm) {
      const u = bx.meta.users.find((x) => x.id === Number(pm.dataset.biPerm)); const k = pm.dataset.k;
      const on = u.permissions.includes(k);
      if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Dar a ${u.name} a permissão "${PERMS.find((p) => p[0] === k)[1]}"?`, confirmar: 'Permitir' }))) return;
      const next = on ? u.permissions.filter((x) => x !== k) : [...new Set([...u.permissions, k, ...(k === 'relatorios.agendar' ? ['relatorios.ver'] : [])])];
      try { await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } }); await loadMeta(); renderPerm(); } catch (err) { fail(err); }
      return;
    }
    const gm = t.closest('[data-bi-meta]'); if (gm) return metaForm(bx.goals.find((g) => g.id === Number(gm.dataset.biMeta)));
    const ab = t.closest('[data-bi-abrir]'); if (ab) { try { showResult(await api(`/api/bi/salvos/${ab.dataset.biAbrir}`), ab.dataset.biAbrir); } catch (err) { fail(err); } return; }
    const ed = t.closest('[data-bi-editar]'); if (ed) return salvoForm(bx.saved.find((s) => s.id === Number(ed.dataset.biEditar)));
    const en = t.closest('[data-bi-agenv]');
    if (en) {
      if (!(await dsConfirm({ titulo: 'Enviar agora', texto: 'Enviar agora para os destinatários deste agendamento?', confirmar: 'Enviar' }))) return;
      try { const r = await api(`/api/bi/agendamentos/${en.dataset.biAgenv}/enviar`, { method: 'POST', body: {} }); toast(`Enviados: ${r.enviados} · sem canal: ${r.sem_canal} · sem permissão: ${r.sem_permissao} · falhas: ${r.falhas}`); loadAgenda(); } catch (err) { fail(err); }
      return;
    }
    const ae = t.closest('[data-bi-ageditar]'); if (ae) return agForm(bx.schedules.find((s) => s.id === Number(ae.dataset.biAgeditar)));
    const off = t.closest('[data-bi-agoff], [data-bi-agon]');
    if (off) {
      const id = off.dataset.biAgoff || off.dataset.biAgon;
      try { await api(`/api/bi/agendamentos/${id}`, { method: 'PUT', body: { active: off.dataset.biAgoff ? 0 : 1 } }); loadAgenda(); } catch (err) { fail(err); }
      return;
    }
    const btn = t.closest('[data-bi]'); if (!btn || btn.dataset.orcpane) return;
    const a = btn.dataset.bi;
    if (a === 'ind-ver') return loadInd();
    if (a === 'meta-nova') return metaForm();
    if (a === 'meta-fecha') { el('biMForm').innerHTML = ''; return; }
    if (a === 'meta-copiar') {
      const to = el('biMM').value; const d = new Date(`${to}-15T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); const from = d.toISOString().slice(0, 7);
      if (!(await dsConfirm({ titulo: 'Copiar metas', texto: `Copiar as metas ativas de ${from} para ${to}? As que já existem em ${to} ficam como estão.`, confirmar: 'Copiar' }))) return;
      try { const r = await api('/api/bi/metas/copiar', { method: 'POST', body: { from_month: from, to_month: to } }); toast(`${r.copied} meta(s) copiada(s)${r.skipped ? `, ${r.skipped} já existia(m)` : ''}`); loadMetas(); } catch (err) { fail(err); }
      return;
    }
    if (a === 'salvo-novo') return salvoForm();
    if (a === 'salvo-fecha') { el('biSForm').innerHTML = ''; return; }
    if (a === 'fecha-res') { el('biSOut').innerHTML = ''; return; }
    if (a === 'salvo-previa') { try { showResult(await api('/api/bi/salvos/previa', { method: 'POST', body: salvoBody() })); } catch (err) { fail(err); } return; }
    if (a === 'ag-novo') return agForm();
    if (a === 'ag-fecha') { el('biAgForm').innerHTML = ''; }
  });
  dlg.addEventListener('submit', async (ev) => {
    const f = ev.target;
    if (!['biMF', 'biSF', 'biAgF'].includes(f.id)) return;
    ev.preventDefault(); ev.stopImmediatePropagation();
    const id = f.dataset.id;
    try {
      if (f.id === 'biMF') {
        const body = Object.fromEntries(new FormData(f));
        await api(id ? `/api/bi/metas/${id}` : '/api/bi/metas', { method: id ? 'PUT' : 'POST', body });
        toast('Meta salva'); el('biMForm').innerHTML = ''; return loadMetas();
      }
      if (f.id === 'biSF') {
        await api(id ? `/api/bi/salvos/${id}` : '/api/bi/salvos', { method: id ? 'PUT' : 'POST', body: salvoBody() });
        toast('Relatório salvo'); return renderSalvos();
      }
      const fd = new FormData(f);
      const body = { saved_report_id: fd.get('saved_report_id'), frequency: fd.get('frequency'), weekday: fd.get('weekday'), monthday: fd.get('monthday'), hour: fd.get('hour'), channels: { email: !!fd.get('email'), whatsapp: !!fd.get('whatsapp'), xlsx: !!fd.get('xlsx'), wa_anexo: fd.get('whatsapp') ? fd.get('wa_anexo') || '' : '' }, recipients: fd.getAll('rec').map(Number) };
      await api(id ? `/api/bi/agendamentos/${id}` : '/api/bi/agendamentos', { method: id ? 'PUT' : 'POST', body });
      toast('Envio agendado salvo'); el('biAgForm').innerHTML = ''; return loadAgenda();
    } catch (err) { fail(err); }
  }, true);
})();
