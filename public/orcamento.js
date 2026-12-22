// 📊 Orçamento e BI (Missão M17): orçamento anual por versões (rascunho → aprovado por uma pessoa; aprovado fica
// travado; revisar cria nova versão), linhas mês × categoria × centro de custo, cópia do realizado do ano anterior
// ± %, importar/exportar XLSX; orçado × realizado (caixa ou competência) com variação no mês e no acumulado,
// estouros destacados e drill-down; centros de custo hierárquicos; hub de relatórios exportáveis (CSV/XLSX) de todos
// os módulos, só dos que a pessoa pode ver. Gráficos em SVG simples (sem biblioteca externa).
// Botão "📊 Orçamento e BI" na barra lateral. Usa os utilitários globais de app.js: $, $$, api, esc, toast, state.
// Documentação: docs/ORCAMENTO-BI.md
(() => {
  const ox = { meta: null, cur: null, cmp: null, report: null };
  const brl = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const money2 = (c) => (c ? (c / 100).toFixed(2).replace('.', ',') : '');
  const pct = (p) => (p == null ? '—' : `${p > 0 ? '+' : ''}${String(p).replace('.', ',')}%`);
  const el = (id) => $(`#${id}`);
  const fail = (err) => dsToast(err.message, 'danger');
  const qs = (o) => new URLSearchParams(Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null))).toString();
  const opt = (obj, cur, empty) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + Object.entries(obj).map(([k, v]) => `<option value="${k}"${String(k) === String(cur ?? '') ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const ents = (cur, empty = 'Grupo todo') => `<option value="">${esc(empty)}</option>${ox.meta.entities.map((e) => `<option value="${e.id}"${Number(cur) === e.id ? ' selected' : ''}>${esc(e.label)}</option>`).join('')}`;
  const ccOpts = (cur, empty = 'Sem centro de custo') => `<option value="">${esc(empty)}</option>${ox.meta.cost_centers.map((c) => `<option value="${c.id}"${Number(cur) === c.id ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}`;
  const catOpts = (cur) => ['receita', 'despesa'].map((k) => `<optgroup label="${k === 'receita' ? 'Receitas' : 'Despesas'}">${ox.meta.categories.filter((c) => c.kind === k).map((c) => `<option value="${c.id}"${Number(cur) === c.id ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}</optgroup>`).join('');
  const ST = { rascunho: 'fr-al-soon', aprovado: 'fr-al-info', substituido: '', descartado: '' };
  const tag = (k, label) => `<span class="fr-al ${ST[k] || ''}">${esc(label)}</span>`;
  const cents = (v) => { const s = String(v || '').replace(/[R$\s]/g, ''); if (!s) return 0; const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s); return Number.isFinite(n) ? Math.round(n * 100) : NaN; };
  const act = async (fn, msg, after) => { try { const r = await fn(); if (r?.alcada && !r.alcada.concluida) { toast(`✍️ ${r.alcada.mensagem}`); window.refreshAlcadasBadge?.(); } else if (msg) toast(msg); refreshBadge(); if (after) await after(r); } catch (err) { fail(err); } };
  const year = () => Number(ox.meta.today.slice(0, 4));

  function pane(id) {
    $$('#orcTabs button').forEach((b) => b.classList.toggle('active', b.dataset.orcpane === id));
    $$('#orcDlg .orc-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
    $('#orcDlg').scrollTop = 0;
  }
  async function loadMeta() { ox.meta = await api('/api/orcamento/meta'); return ox.meta; }
  async function open(tab) {
    try { await loadMeta(); } catch (err) { return dsToast(err.message, 'danger'); }
    $$('#orcTabs button').forEach((b) => b.classList.toggle('hidden', (b.dataset.orcpane === 'orcRel' || b.dataset.bi) ? !ox.meta.can_reports : !ox.meta.can_view)); // data-bi: abas do SAL BI (public/bi.js)
    if (!$('#orcDlg').open) $('#orcDlg').showModal();
    go(tab || (ox.meta.can_view ? 'orcOrc' : 'orcRel'));
  }
  function go(tab) { pane(tab); ({ orcOrc: renderList, orcCmp: renderCmp, orcCc: renderCc, orcRel: renderReports })[tab]?.(); }

  // ======================================================== VERSÕES
  async function renderList() {
    const m = ox.meta; ox.cur = null;
    el('orcOrc').innerHTML = `<div class="rep-filters">
        <label>Ano <input type="number" id="orcLY" value="${year()}" min="2000" max="2100" style="width:90px" /></label>
        ${m.can_edit ? '<button type="button" class="btn primary" data-orc="nova">➕ Nova versão</button>' : ''}
      </div><div id="orcNew"></div>
      <div class="table-wrap"><table class="table com-table" id="orcLTable"></table></div>
      <p class="muted small-note">Rascunho → aprovado (por quem tem "Aprova orçamento"). A versão aprovada fica travada: para mudar, use <b>Revisar</b> (cria uma nova versão; a anterior continua valendo até a revisão ser aprovada). Nada é apagado.</p>`;
    $('#orcLY').onchange = loadList;
    loadList();
  }
  async function loadList() {
    try {
      const { list } = await api(`/api/orcamento/versoes?${qs({ year: $('#orcLY').value })}`);
      $('#orcLTable').innerHTML = list.length ? `<tr><th>Versão</th><th>Empresa</th><th>Origem</th><th>Receitas</th><th>Despesas</th><th>Resultado</th><th>Situação</th></tr>${list.map((b) => `
        <tr class="fr-row" data-orc-open="${b.id}"><td><b>${esc(b.year)} · v${b.version}</b><br><small class="muted">${esc(b.name)}</small></td><td><small>${esc(b.entity_name)}</small></td>
        <td><small>${esc(b.origin_label)}${b.origin_pct ? ` (${pct(b.origin_pct)})` : ''}</small></td><td>${brl(b.receitas_cents)}</td><td>${brl(b.despesas_cents)}</td><td>${brl(b.resultado_cents)}</td>
        <td>${tag(b.status, b.status_label)}${b.approved_by_name ? `<br><small class="muted">por ${esc(b.approved_by_name)}</small>` : ''}</td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhum orçamento neste ano.</td></tr>';
    } catch (err) { $('#orcLTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }
  async function newForm() {
    let list = [];
    try { list = (await api('/api/orcamento/versoes')).list.filter((b) => b.status !== 'descartado'); } catch { /* sem versões */ }
    el('orcNew').innerHTML = `<form class="pt-new" id="orcNewForm" novalidate><h3 style="margin:4px 0">➕ Nova versão do orçamento</h3>
      <div class="rep-filters">
        <label>Ano * <input type="number" name="year" value="${year() + (Number(ox.meta.today.slice(5, 7)) >= 10 ? 1 : 0)}" min="2000" max="2100" style="width:90px" required /></label>
        <label>Empresa <select name="entity_id">${ents('')}</select></label>
        <label>Nome <input name="name" maxlength="80" placeholder="ex.: Orçamento base" /></label>
        <label>Começar <select name="origem" id="orcOrig"><option value="vazio">Em branco</option><option value="realizado">Do realizado do ano anterior (caixa)</option>${list.length ? '<option value="copia">Copiando outra versão</option>' : ''}</select></label>
        <label class="hidden" id="orcBaseL">Versão <select name="base_id">${list.map((b) => `<option value="${b.id}">${esc(`${b.year} · v${b.version} · ${b.name} (${b.status_label})`)}</option>`).join('')}</select></label>
        <label class="hidden" id="orcPctL">Ajuste % <input name="pct" inputmode="decimal" placeholder="ex.: 5 ou -10" style="width:90px" /></label>
        <label class="hidden" id="orcCcL"><input type="checkbox" name="por_centro" value="1" /> separar por centro de custo</label>
      </div>
      <p class="row"><button class="btn primary">Criar rascunho</button> <button type="button" class="btn" data-orc="fecha-nova">Cancelar</button></p>
      <p class="muted small-note">"Do realizado" soma as movimentações das contas (sem transferências) de cada categoria e mês do ano anterior e aplica o ajuste. Revise antes de aprovar.</p></form>`;
    $('#orcOrig').onchange = () => { const v = $('#orcOrig').value; $('#orcBaseL').classList.toggle('hidden', v !== 'copia'); $('#orcPctL').classList.toggle('hidden', v === 'vazio'); $('#orcCcL').classList.toggle('hidden', v !== 'realizado'); };
  }
  async function openBudget(id) { try { ox.cur = await api(`/api/orcamento/versoes/${id}`); renderBudget(); } catch (err) { fail(err); } }
  const monthInputs = (r, editable) => r.values.map((v, i) => (editable ? `<td><input data-m="${i}" inputmode="decimal" class="orc-in" value="${money2(v)}" placeholder="0" /></td>` : `<td class="n">${v ? brl(v) : ''}</td>`)).join('');
  function rowHtml(r, editable) {
    return `<tr class="orc-row" data-cat="${r.category_id}" data-cc="${r.cost_center_id || ''}"><td><small>${r.kind === 'receita' ? '🟢' : '🔴'} ${esc(r.category)}</small>${r.cost_center ? `<br><small class="muted">${esc(r.cost_center)}</small>` : ''}</td>${monthInputs(r, editable)}<td class="n orc-tot"><b>${brl(r.total_cents ?? r.values.reduce((s, x) => s + x, 0))}</b></td></tr>`;
  }
  function renderBudget() {
    const b = ox.cur; const m = ox.meta;
    const editable = m.can_edit && b.status === 'rascunho';
    el('orcOrc').innerHTML = `<p><button type="button" class="link" data-orc="lista">← Voltar</button></p>
      <h3 style="margin:4px 0">${esc(b.title)} ${tag(b.status, b.status_label)}</h3>
      <div class="rep-filters"><div><small class="muted">Empresa</small><br>${esc(b.entity_name)}</div><div><small class="muted">Origem</small><br>${esc(b.origin_label)}${b.origin_pct ? ` (${pct(b.origin_pct)})` : ''}</div>
        <div><small class="muted">Receitas</small><br><b>${brl(b.receitas_cents)}</b></div><div><small class="muted">Despesas</small><br><b>${brl(b.despesas_cents)}</b></div><div><small class="muted">Resultado</small><br><b>${brl(b.resultado_cents)}</b></div>
        ${b.approved_at ? `<div><small class="muted">Aprovado</small><br>${esc(b.approved_by_name || '')} em ${new Date(b.approved_at * 1000).toLocaleString('pt-BR')}</div>` : ''}</div>
      ${b.discard_reason ? `<p class="muted">Descartado: ${esc(b.discard_reason)}</p>` : ''}
      <div class="table-wrap"><table class="table com-table orc-grid" id="orcGrid"><tr><th>Categoria / centro de custo</th>${m.months.map((x) => `<th>${x}</th>`).join('')}<th>Total</th></tr>
        ${b.rows.filter((r) => r.total_cents || editable).map((r) => rowHtml(r, editable)).join('') || `<tr><td colspan="14" class="muted">Sem linhas.${editable ? ' Adicione abaixo.' : ''}</td></tr>`}</table></div>
      ${editable ? `<div class="pt-new"><b>➕ Linha</b><div class="rep-filters">
          <label>Categoria <select id="orcAddCat">${catOpts('')}</select></label>
          <label>Centro de custo <select id="orcAddCc">${ccOpts('')}</select></label>
          <label>Valor anual (divide por 12) <input id="orcAddVal" inputmode="decimal" placeholder="0,00" style="width:120px" /></label>
          <button type="button" class="btn small" data-orc="add-linha">Adicionar</button></div></div>
        <p class="row"><button type="button" class="btn primary" data-orc="salvar">💾 Salvar linhas</button></p>` : ''}
      <p class="row">
        ${m.can_approve && b.status === 'rascunho' ? '<button type="button" class="btn primary" data-orc="aprovar">✅ Aprovar</button>' : ''}
        ${m.can_edit && ['aprovado', 'substituido'].includes(b.status) ? '<button type="button" class="btn" data-orc="revisar">✏️ Revisar (nova versão)</button>' : ''}
        ${editable ? '<button type="button" class="btn" data-orc="descartar">🗑️ Descartar</button>' : ''}
        <a class="btn small" href="/api/orcamento/versoes/${b.id}/exportar.xlsx">⬇️ Excel</a> <a class="btn small" href="/api/orcamento/versoes/${b.id}/exportar.csv">⬇️ CSV</a>
        ${b.status !== 'descartado' ? `<button type="button" class="btn small" data-orc-cmp="${b.id}">⚖️ Orçado × realizado</button>` : ''}</p>
      ${editable ? `<div class="pt-new"><b>⬆️ Importar planilha</b> <small class="muted">(mesmo layout da exportação: ${esc(m.columns.join(', '))}; categoria pelo id ou pelo nome, centro de custo pelo código; só as linhas da planilha mudam)</small>
        <div class="rep-filters"><input type="file" id="orcImpFile" accept=".xlsx,.csv" /> <button type="button" class="btn small" data-orc="importar">Conferir e importar</button></div><div id="orcImpOut"></div></div>` : ''}
      <p class="muted small-note">Valores em reais, sempre positivos: receita ou despesa vem da categoria. ${b.locked ? '🔒 Esta versão está travada.' : ''}</p>`;
    if (editable) $('#orcGrid').addEventListener('input', (ev) => { const tr = ev.target.closest('tr.orc-row'); if (!tr) return; const t = $$('input[data-m]', tr).reduce((s, i) => s + (cents(i.value) || 0), 0); $('.orc-tot', tr).innerHTML = `<b>${brl(t)}</b>`; });
  }
  const gridRows = () => $$('#orcGrid tr.orc-row').map((tr) => ({ category_id: tr.dataset.cat, cost_center_id: tr.dataset.cc, values: $$('input[data-m]', tr).map((i) => i.value.trim() || '0') }));

  // ======================================================== ORÇADO × REALIZADO
  async function renderCmp(budgetId) {
    let list = [];
    try { list = (await api('/api/orcamento/versoes')).list.filter((b) => b.status !== 'descartado'); } catch (err) { el('orcCmp').innerHTML = `<p>${esc(err.message)}</p>`; return; }
    if (!list.length) { el('orcCmp').innerHTML = '<p class="muted">Ainda não há orçamento. Crie uma versão na aba 📋 Orçamento.</p>'; return; }
    const pick = budgetId || ox.cmp?.budget?.id || (list.find((b) => b.status === 'aprovado' && b.year === year()) || list.find((b) => b.status === 'aprovado') || list[0]).id;
    const sel = list.find((b) => b.id === Number(pick)) || list[0];
    const curMonth = sel.year === year() ? Number(ox.meta.today.slice(5, 7)) : 12;
    el('orcCmp').innerHTML = `<div class="ds-rel"><div class="ds-toolbar">
        <label class="ds-filter" style="flex:1 1 280px">Versão <select id="orcCV">${list.map((b) => `<option value="${b.id}"${b.id === sel.id ? ' selected' : ''}>${esc(`${b.year} · v${b.version} · ${b.name} — ${b.status_label} (${b.entity_name})`)}</option>`).join('')}</select></label>
        <label class="ds-filter">Base <select id="orcCB">${opt(ox.meta.bases, 'caixa')}</select></label>
        <label class="ds-filter">Mês de referência <select id="orcCM">${ox.meta.months.map((x, i) => `<option value="${i + 1}"${i + 1 === curMonth ? ' selected' : ''}>${x}</option>`).join('')}</select></label>
        <label class="ds-filter">Tipo <select id="orcCK"><option value="">Receitas e despesas</option><option value="despesa">Só despesas</option><option value="receita">Só receitas</option></select></label>
        <label class="ds-filter">Centro de custo <select id="orcCC">${ccOpts('', 'Todos')}</select></label>
      </div><div id="orcCOut"></div><div id="orcDrill"></div></div>`;
    ['#orcCV', '#orcCB', '#orcCM', '#orcCK', '#orcCC'].forEach((s) => { $(s).onchange = loadCmp; });
    loadCmp();
  }
  const cmpParams = () => ({ basis: $('#orcCB').value, month: $('#orcCM').value, kind: $('#orcCK').value, cost_center_id: $('#orcCC').value });
  async function loadCmp() {
    const id = $('#orcCV').value; const p = cmpParams();
    el('orcDrill').innerHTML = '';
    try { ox.cmp = await api(`/api/orcamento/versoes/${id}/comparativo?${qs(p)}`); } catch (err) { el('orcCOut').innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const r = ox.cmp; const t = r.totals; const ml = r.month_label;
    const card = (label, v, kind) => { const ruim = kind && v.variacao_cents && ((kind === 'despesa') === (v.variacao_cents > 0)); return `<div class="ds-kpi${ruim ? ' alerta' : ''}"><span class="ds-kpi-label">${esc(label)}</span><strong class="ds-kpi-value ds-num">${brl(v.realizado_cents)}</strong><span class="ds-kpi-sub">orçado ${brl(v.orcado_cents)}</span><span class="ds-kpi-delta ${!v.variacao_cents ? '' : ruim ? 'down' : 'up'}">${v.variacao_cents > 0 ? '▲' : v.variacao_cents < 0 ? '▼' : ''} ${brl(v.variacao_cents)} (${pct(v.variacao_pct)})</span></div>`; };
    const cell = (row, v, scope) => `<td class="ds-num">${brl(v.orcado_cents)}</td><td class="ds-num">${r.can_drill && v.realizado_cents ? `<button type="button" class="link" data-orc-drill="${scope}" data-cat="${row.category_id || ''}" data-cc="${row.cost_center_id || ''}" data-kind="${row.kind}">${brl(v.realizado_cents)}</button>` : brl(v.realizado_cents)}</td><td class="ds-num ${(row.kind === 'despesa' ? v.variacao_cents > 0 : v.variacao_cents < 0) ? 'ds-ruim' : ''}">${brl(v.variacao_cents)}<br><small>${pct(v.variacao_pct)}</small></td>`;
    const xq = qs({ ...cmpParams(), cabecalho: 1 });
    el('orcCOut').innerHTML = `<div class="ds-rel"><div id="orcCHead"></div>
      <div class="ds-rel-acoes"><a class="btn small" href="/api/orcamento/versoes/${r.budget.id}/comparativo.xlsx?${xq}">⬇️ Excel</a> <a class="btn small" href="/api/orcamento/versoes/${r.budget.id}/comparativo.csv?${xq}">⬇️ CSV</a></div>
      <div class="ds-kpis">${card(`Receitas em ${ml}`, t.receitas.mes, 'receita')}${card(`Despesas em ${ml}`, t.despesas.mes, 'despesa')}${card(`Receitas no ano até ${ml}`, t.receitas.ytd, 'receita')}${card(`Despesas no ano até ${ml}`, t.despesas.ytd, 'despesa')}${card(`Resultado no ano até ${ml}`, t.resultado.ytd, 'receita')}</div>
      ${r.estouros ? `<p class="orc-over" role="alert">⚠️ ${r.estouros} linha(s) com estouro (despesa acima ou receita abaixo do orçado) no acumulado.</p>` : ''}
      ${r.notes.map((n) => `<p class="ds-rel-nota">ℹ️ ${esc(n)}</p>`).join('')}
      <div id="orcCChart" class="dsc-host"></div>
      <div class="ds-table-wrap" style="max-height:60vh"><table class="ds-table"><thead><tr><th>Categoria / centro de custo</th><th class="ds-num">Orçado ${ml}</th><th class="ds-num">Realizado ${ml}</th><th class="ds-num">Variação</th><th class="ds-num">Orçado acum.</th><th class="ds-num">Realizado acum.</th><th class="ds-num">Variação acum.</th><th class="ds-num">Orçado no ano</th></tr></thead><tbody>
        ${r.rows.map((x) => `<tr class="${x.estouro_ytd ? 'orc-row-over' : ''}"><td><small>${x.kind === 'receita' ? '🟢' : '🔴'} ${esc(x.category)}${x.nao_orcado ? ' <span class="ds-badge warn">não orçado</span>' : ''}${x.estouro_ytd ? ` <span class="ds-badge danger">${x.kind === 'receita' ? 'abaixo' : 'estouro'}</span>` : ''}</small>${x.cost_center ? `<br><small class="muted">${esc(x.cost_center)}</small>` : ''}</td>
          ${cell(x, x.mes, 'mes')}${cell(x, x.ytd, 'ytd')}<td class="ds-num">${brl(x.ano_orcado_cents)}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Nada orçado nem realizado no filtro.</td></tr>'}</tbody></table></div>
      <p class="ds-rel-nota">${esc(r.basis_label)}. Variação = realizado − orçado. O realizado vai para a linha orçada mais próxima (a categoria ou a categoria-mãe; idem centro de custo). Na base caixa, o centro de custo da movimentação é ligado pelo código ou nome do centro cadastrado.${r.can_drill ? ' Toque no valor realizado para ver as movimentações.' : ''}</p></div>`;
    dsRelatorioHead($('#orcCHead'), { titulo: 'Orçado × realizado', periodo: `${ml}/${r.budget.year} e acumulado do ano`, empresa: r.budget.entity_name, unidade: 'Todas',
      criterios: [['Versão', `v${r.budget.version} · ${r.budget.name} (${r.budget.status_label})`], ['Base', r.basis_label], ['Tipo', selTxt('orcCK') || 'Receitas e despesas'], ['Centro de custo', selTxt('orcCC') || 'Todos']] });
    chart(r);
  }
  /** Barras agrupadas por mês: orçado × realizado (despesas, ou receitas se o filtro for só receitas); clique no mês abre as movimentações. */
  function chart(r) {
    const kind = $('#orcCK').value === 'receita' ? 'receitas' : 'despesas';
    const o = r.totals[kind].orcado; const re = r.totals[kind].realizado;
    dsChart($('#orcCChart'), {
      tipo: 'barras', formato: 'brl', titulo: `${kind === 'despesas' ? 'Despesas' : 'Receitas'} orçadas e realizadas por mês`, rotulos: ox.meta.months, rotuloCategoria: 'Mês',
      series: [{ nome: `Orçado (${kind})`, valores: o, cor: 2 }, { nome: 'Realizado', valores: re, cor: 3 }],
      destaque: { nome: kind === 'despesas' ? 'Realizado acima do orçado' : 'Realizado abaixo do orçado', cor: 1, teste: (si, i) => si === 1 && i < r.month && (kind === 'despesas' ? re[i] > o[i] : re[i] < o[i]) },
    });
  }
  async function showDrill(b) {
    const p = { basis: $('#orcCB').value, category_id: b.dataset.cat, cost_center_id: b.dataset.cc, kind: b.dataset.kind, month: b.dataset.orcDrill === 'ytd' ? 'ytd' : $('#orcCM').value, ate: $('#orcCM').value };
    try {
      const r = await api(`/api/orcamento/versoes/${$('#orcCV').value}/detalhe?${qs(p)}`);
      el('orcDrill').innerHTML = `<div class="pt-new"><p class="row"><b>🔎 ${esc(r.category || 'Sem categoria')} — ${b.dataset.orcDrill === 'ytd' ? 'acumulado' : 'mês'}: ${brl(r.total_cents)}</b> <button type="button" class="link" data-orc="fecha-drill">fechar</button></p>
        <div class="table-wrap"><table class="table com-table">${r.basis === 'caixa'
          ? `<tr><th>Data</th><th>Conta</th><th>Descrição</th><th>Centro de custo (texto)</th><th>Movimento</th><th>Efeito no realizado</th></tr>${r.list.map((x) => `<tr><td>${brDate(x.date)}</td><td><small>${esc(x.account)}</small></td><td>${esc(x.description)}${x.reversal_of ? ' <small class="muted">(estorno)</small>' : ''}${x.reversed ? ' <small class="muted">(estornada)</small>' : ''}</td><td><small>${esc(x.cost_center_text)}</small></td><td class="n">${brl(x.amount_cents)}</td><td class="n">${brl(x.valor_cents)}</td></tr>`).join('')}`
          : `<tr><th>Data</th><th>Lançamento</th><th>Conta</th><th>Histórico</th><th>Débito</th><th>Crédito</th><th>Efeito</th></tr>${r.list.map((x) => `<tr><td>${brDate(x.date)}</td><td>${esc(x.code)}</td><td><small>${esc(x.account)}</small></td><td>${esc(x.description)}</td><td class="n">${x.debit_cents ? brl(x.debit_cents) : ''}</td><td class="n">${x.credit_cents ? brl(x.credit_cents) : ''}</td><td class="n">${brl(x.valor_cents)}</td></tr>`).join('')}`}
        </table></div></div>`;
      el('orcDrill').scrollIntoView({ block: 'nearest' });
    } catch (err) { fail(err); }
  }

  // ======================================================== CENTROS DE CUSTO
  async function renderCc() {
    const m = ox.meta;
    let list;
    try { list = (await api('/api/orcamento/centros?all=1')).list; } catch (err) { el('orcCc').innerHTML = `<p>${esc(err.message)}</p>`; return; }
    el('orcCc').innerHTML = `${m.can_edit ? '<p class="row"><button type="button" class="btn primary" data-orc="novo-cc">➕ Novo centro de custo</button></p>' : ''}<div id="orcCcForm"></div>
      <div class="table-wrap"><table class="table com-table"><tr><th>Código</th><th>Nome</th><th>Unidade</th><th>Situação</th><th></th></tr>
        ${list.map((c) => `<tr class="${c.active ? '' : 'inactive'}"><td><b>${esc(c.code)}</b></td><td>${'&nbsp;&nbsp;&nbsp;'.repeat(c.level - 1)}${c.level > 1 ? '└ ' : ''}${esc(c.name)}</td><td><small>${esc(c.unit_name || '—')}</small></td>
          <td>${c.active ? 'Ativo' : 'Desativado'}${c.used ? ' <small class="muted">(em orçamento)</small>' : ''}</td><td>${m.can_edit ? `<button type="button" class="btn small" data-orc-cc="${c.id}">✏️</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nenhum centro de custo cadastrado.</td></tr>'}</table></div>
      <p class="muted small-note">Na movimentação de caixa (💰 Contas e caixa), escreva o <b>código</b> (ou o nome) do centro de custo no campo "Centro de custo" para que ela entre no orçado × realizado desse centro. Centro que não serve mais é desativado (nunca apagado).</p>`;
    ox.ccList = list;
  }
  function ccForm(c = null) {
    const m = ox.meta;
    const parents = (ox.ccList || []).filter((x) => x.active && (!c || x.id !== c.id));
    el('orcCcForm').innerHTML = `<form class="pt-new" id="orcCcF" data-id="${c?.id || ''}" novalidate><h3 style="margin:4px 0">${c ? `✏️ ${esc(c.code)}` : '➕ Novo centro de custo'}</h3><div class="rep-filters">
      ${c ? '' : '<label>Código * <input name="code" maxlength="30" placeholder="ex.: FROTA-CGB" required /></label>'}
      <label>Nome * <input name="name" maxlength="120" value="${esc(c?.name || '')}" required /></label>
      <label>Centro-mãe <select name="parent_id"><option value="">— nenhum —</option>${parents.map((x) => `<option value="${x.id}"${c?.parent_id === x.id ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select></label>
      <label>Unidade <select name="unit_id"><option value="">— nenhuma —</option>${m.units.map((u) => `<option value="${u.id}"${c?.unit_id === u.id ? ' selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>
      ${c ? `<label>Situação <select name="active"><option value="1"${c.active ? ' selected' : ''}>Ativo</option><option value="0"${c.active ? '' : ' selected'}>Desativado</option></select></label>` : ''}
      <label style="flex:1">Observação <input name="notes" maxlength="500" value="${esc(c?.notes || '')}" /></label></div>
      <p class="row"><button class="btn primary">Salvar</button> <button type="button" class="btn" data-orc="fecha-cc">Cancelar</button></p></form>`;
  }

  // ======================================================== RELATÓRIOS (padrão de relatório da frente 131: cabeçalho, filtros, KPIs, ds-chart, tabela com detalhe)
  // Relatórios em que somar as colunas em R$ das linhas dá um total verdadeiro (lista de lançamentos/itens ou meses).
  const SOMAVEIS = new Set(['faturamento', 'faturamento_cnpj', 'contas_receber', 'contas_pagar', 'fluxo_caixa', 'movimentacoes', 'centros_custo', 'rentabilidade', 'os_manutencao', 'compras', 'sinistros', 'multas', 'combustivel']);
  const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const mesBr = (v) => { const m = String(v ?? '').match(/^(\d{4})-(\d{2})$/); return m ? `${MESES[Number(m[2]) - 1]}/${m[1].slice(2)}` : String(v ?? ''); };
  const selTxt = (id) => { const s = $(`#${id}`); return s && s.value ? s.options[s.selectedIndex]?.textContent?.trim() : ''; };
  async function renderReports() {
    let list;
    try { list = (await api('/api/orcamento/relatorios')).list; } catch (err) { dsError(el('orcRel'), err, renderReports); return; }
    const mods = [...new Set(list.map((r) => r.module))];
    el('orcRel').innerHTML = `<div class="ds-rel">
      <div class="ds-fav" id="orcRFav" aria-label="Relatórios favoritos"></div>
      <div class="ds-toolbar">
        <label class="ds-filter" style="flex:1 1 280px">Relatório <select id="orcRK">${mods.map((m) => `<optgroup label="${esc(m)}">${list.filter((r) => r.module === m).map((r) => `<option value="${r.key}"${r.available ? '' : ' disabled'}>${esc(r.title)}${r.available ? '' : ' (módulo sem dados)'}${r.bloqueado ? ' — só da empresa toda (fora do seu acesso)' : ''}</option>`).join('')}</optgroup>`).join('')}</select></label>
        <label class="ds-filter">De <input type="date" id="orcRF" value="${ox.meta.today.slice(0, 4)}-01-01" /></label>
        <label class="ds-filter">Até <input type="date" id="orcRT" value="${ox.meta.today}" /></label>
        <label class="ds-filter">Empresa <select id="orcRE">${ents('', 'Todas')}</select></label>
        <label class="ds-filter">Unidade <select id="orcRU"><option value="">${ox.meta.report_restricted ? 'Minhas unidades' : 'Todas'}</option>${(ox.meta.report_units || []).map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select></label>
        ${window.regional183?.lista().length ? `<label class="ds-filter" title="Vale em todos os relatórios que têm unidade. Nos que não têm (prazos jurídicos, orçado × realizado e precificação) o relatório avisa que os números são da empresa toda.">Regional <select id="orcRG">${regional183.opcoes('')}</select></label>` : '' /* 193 (P-183a) */}
        <button type="button" class="btn primary" data-orc="ver-rel">Ver relatório</button>
      </div><div id="orcROut"></div>
      <p class="ds-rel-nota">Aparecem só os relatórios dos módulos que você pode ver. "Empresa" filtra os relatórios por CNPJ (faturamento, caixa, DRE e orçamento); os demais ignoram. "Unidade" e "Regional" (quando há regionais cadastradas) valem em todos os relatórios que têm unidade; só prazos jurídicos, orçado × realizado e precificação não têm unidade — são da empresa toda e o relatório avisa. Quem tem o acesso restrito às suas unidades vê cada relatório só com os dados delas, e não abre os relatórios que são só da empresa toda. A exportação (CSV com separador ;, Excel ou PDF) leva o mesmo cabeçalho de critérios. ⭐ Favoritar guarda o relatório com os filtros da tela, inclusive a regional (aparece também em 🧩 Relatórios salvos).</p></div>`;
    loadFavs();
    if (!list.length) dsEmpty($('#orcROut'), { icone: '📈', titulo: 'Nenhum relatório disponível', texto: 'Peça ao administrador a permissão do módulo que você precisa ver.' });
    else dsEmpty($('#orcROut'), { icone: '📈', titulo: 'Escolha o relatório e o período', texto: 'Depois toque em "Ver relatório".' });
  }
  // 139: favoritos (⭐) — relatórios salvos marcados pela pessoa (src/bi-gerencial.js)
  async function loadFavs() {
    const host = $('#orcRFav'); if (!host) return;
    let list = [];
    try { list = (await api('/api/relatorios/favoritos')).list; } catch { host.innerHTML = ''; return; }
    ox.favs = list;
    marcarEstrela(); // 201
    host.innerHTML = `<span class="ds-fav-titulo">⭐ Favoritos</span>${list.length ? `<div class="ds-fav-lista">${list.map((f) => `<span class="ds-fav-item"><button type="button" class="ds-fav-abrir" data-orc-fav="${f.id}" title="${esc(f.report_title)} · ${esc(f.period_label)}${f.regional_name ? ` · regional: ${esc(f.regional_name)}` : ''}">${esc(f.name)}</button><button type="button" class="ds-fav-tirar" data-orc-fav-del="${f.id}" aria-label="Tirar ${esc(f.name)} dos favoritos" title="Tirar dos favoritos">✕</button></span>`).join('')}</div>` : '<span class="ds-fav-vazio">Abra um relatório e toque em "☆ Favoritar" para ele aparecer aqui.</span>'}`;
  }
  // 201 (P-200e): a estrela do relatório reflete o favorito aberto — "★ Favorito" quando o relatório e os filtros da tela
  // são os de um favorito da pessoa; senão "☆ Favoritar". Clicar na estrela cheia oferece tirar dos favoritos.
  const favDoRelatorio = (favs, key, q) => (favs || []).find((f) => f.report_key === key && f.from === q.from && f.to === q.to
    && String(f.entity_id || '') === String(q.entity_id || '') && String(f.unit_id || '') === String(q.unit_id || '') && String(f.regional_id || '') === String(q.regional || '')) || null;
  window.orcFavDoRelatorio = favDoRelatorio; // para o teste da tela
  function marcarEstrela() {
    const b = $('#orcRStar'); if (!b || !ox.report) return;
    const f = favDoRelatorio(ox.favs, ox.report.key || $('#orcRK').value, ox.consulta || relConsulta());
    b.textContent = f ? '★ Favorito' : '☆ Favoritar';
    b.setAttribute('aria-pressed', f ? 'true' : 'false');
    b.title = f ? `Nos favoritos como "${f.name}". Clique para tirar.` : 'Guardar este relatório, com estes filtros, nos favoritos';
    b.dataset.favId = f ? String(f.id) : '';
  }
  function openFav(id) {
    const f = (ox.favs || []).find((x) => x.id === Number(id)); if (!f) return;
    const opt = $(`#orcRK option[value="${f.report_key}"]`);
    if (!opt || opt.disabled) return dsToast('Este relatório não está disponível para você agora.', 'warn');
    $('#orcRK').value = f.report_key; $('#orcRF').value = f.from; $('#orcRT').value = f.to;
    $('#orcRE').value = f.entity_id ? String(f.entity_id) : '';
    if ($('#orcRU')) $('#orcRU').value = f.unit_id ? String(f.unit_id) : '';
    // 195 (P-193b): o favorito guarda a regional. Se ela não está mais entre as que a pessoa pode escolher, avisa e não abre "todas" por engano.
    const rg = $('#orcRG');
    if (f.regional_id) {
      if (!rg || ![...rg.options].some((o) => o.value === String(f.regional_id))) return dsToast(`A regional deste favorito (${f.regional_name || 'regional'}) não está mais disponível para você. Tire o favorito e crie outro.`, 'warn');
      rg.value = String(f.regional_id);
    } else if (rg) rg.value = '';
    return loadReport();
  }
  async function addFav() {
    const r = ox.report; if (!r) return;
    const jaE = $('#orcRStar')?.dataset.favId; if (jaE) return delFav(jaE); // 201: estrela cheia = já é favorito; clicar oferece tirar
    const name = await dsPrompt({ titulo: '⭐ Favoritar relatório', texto: 'O relatório fica no topo do hub com estes filtros. Se as datas forem um período pronto (mês atual, ano atual…), ele acompanha o calendário. Deixe o nome em branco para usar o nome do relatório.', rotulo: 'Nome do favorito (opcional)', obrigatorio: false });
    if (name == null) return;
    try {
      const f = await api('/api/relatorios/favoritos', { method: 'POST', body: { report_key: r.key, name, ...relConsulta() } }); // 195 (P-193b): com a regional da tela
      dsToast(f.already ? 'Este relatório já estava nos favoritos' : 'Relatório nos favoritos', 'ok'); loadFavs();
    } catch (err) { dsToast(err.message, 'danger'); }
  }
  async function delFav(id) {
    const f = (ox.favs || []).find((x) => x.id === Number(id));
    if (!(await dsConfirm({ titulo: 'Tirar dos favoritos?', texto: `"${f?.name || ''}" continua em 🧩 Relatórios salvos.`, confirmar: 'Tirar' }))) return;
    try { await api(`/api/relatorios/favoritos/${id}/remover`, { method: 'POST', body: {} }); dsToast('Tirado dos favoritos', 'ok'); loadFavs(); } catch (err) { dsToast(err.message, 'danger'); }
  }
  const relParams = () => ({ from: $('#orcRF').value, to: $('#orcRT').value, entity_id: $('#orcRE').value, unit_id: $('#orcRU')?.value || '' });
  const relConsulta = () => ({ ...relParams(), ...($('#orcRG')?.value ? { regional: $('#orcRG').value } : {}) }); // 193: a regional vale na consulta e na exportação · 195 (P-193b): e fica guardada no favorito
  const fmtCell = (v, t) => (t === 'money' ? brl(v) : t === 'pct' ? (v == null ? '—' : `${(Math.round(v * 1000) / 10).toString().replace('.', ',')}%`) : t === 'date' ? brDate(v) : t === 'int' ? (v == null ? '—' : Number(v).toLocaleString('pt-BR')) : esc(v ?? ''));
  /** Indicadores do relatório: da linha "Total" quando o relatório traz uma; senão, soma das colunas em R$ só nos relatórios somáveis. */
  function reportKpis(r, key) {
    if (r.kpis) return `<div class="ds-kpis">${r.kpis.map((k) => `<div class="ds-kpi${k.type === 'money' && k.value < 0 ? ' alerta' : ''}"><span class="ds-kpi-label">${esc(k.label)}</span><strong class="ds-kpi-value ds-num">${fmtCell(k.value, k.type)}</strong></div>`).join('')}</div>`; // 139
    const cols = r.columns; const out = [{ l: 'Linhas', v: Number(r.rows.filter((x) => x[0] !== 'Total').length).toLocaleString('pt-BR') }];
    const tot = r.rows.find((x) => x[0] === 'Total');
    const pick = (fn) => cols.map((c, i) => ({ c, i })).filter(({ c }) => fn(c)).slice(0, 4);
    if (tot) for (const { c, i } of pick((c) => ['money', 'pct', 'int'].includes(c.type))) out.push({ l: `${c.label} (total)`, v: fmtCell(tot[i], c.type), neg: c.type === 'money' && tot[i] < 0 });
    else if (SOMAVEIS.has(key)) for (const { c, i } of pick((c) => c.type === 'money')) { const v = r.rows.reduce((s, x) => s + (Number(x[i]) || 0), 0); out.push({ l: `${c.label} (soma)`, v: brl(v), neg: v < 0 }); }
    return `<div class="ds-kpis">${out.map((k) => `<div class="ds-kpi${k.neg ? ' alerta' : ''}"><span class="ds-kpi-label">${esc(k.l)}</span><strong class="ds-kpi-value ds-num">${k.v}</strong></div>`).join('')}</div>`;
  }
  /** Cor fixa por significado (não pela posição): entradas/receitas azul, saídas/despesas/custos vermelho SAL, resultado verde-água. */
  const corDe = (label, k) => (/sa[íi]da|despesa|custo/i.test(label) ? 1 : /entrada|receita|faturad/i.test(label) ? 2 : /resultado|saldo/i.test(label) ? 3 : k + 4);
  function reportChart(host, r) {
    if (r.chart_series) return dsChart(host, { tipo: 'barras', titulo: r.title, formato: r.chart_series.formato || 'brl', rotulos: r.chart_series.rotulos, rotuloCategoria: 'Mês', series: r.chart_series.series }); // 139: várias séries
    const cols = r.columns; const mensal = /^m[eê]s$/i.test(cols[0]?.label || '');
    const linhas = r.rows.filter((x) => x[0] !== 'Total');
    const din = cols.map((c, i) => ({ c, i })).filter(({ c }) => c.type === 'money').slice(0, 3);
    if (mensal && din.length && linhas.length) {
      return dsChart(host, { tipo: 'barras', titulo: r.title, formato: 'brl', rotulos: linhas.map((x) => mesBr(x[0])), rotuloCategoria: cols[0].label,
        series: din.map(({ c, i }, k) => ({ nome: c.label, cor: corDe(c.label, k), valores: linhas.map((x) => x[i]), ...(k === 2 && din.length === 3 ? { tipo: 'linha' } : {}) })) });
    }
    if (!r.chart.length || !r.chart.some((c) => c.value)) { host.innerHTML = ''; return null; }
    const formato = r.chart_unit === 'R$' ? 'brl' : r.chart_unit === '%' ? 'pct' : 'num';
    const longos = r.chart.length > 12 || r.chart.some((c) => String(c.label).length > 10);
    return dsChart(host, { tipo: 'barras', horizontal: !mensal && longos, titulo: r.title, formato, rotulos: r.chart.map((c) => (mensal ? mesBr(c.label) : c.label)), rotuloCategoria: cols[0]?.label || '',
      series: [{ nome: r.chart_unit === 'R$' || r.chart_unit === '%' ? (cols.find((c) => c.type === (formato === 'brl' ? 'money' : 'pct'))?.label || r.chart_unit) : r.chart_unit, valores: r.chart.map((c) => c.value) }] });
  }
  async function loadReport() {
    const key = $('#orcRK').value; if (!key) return;
    const out = $('#orcROut'); out.style.opacity = '.55';
    const consulta = relConsulta();
    try { ox.report = await api(`/api/orcamento/relatorios/${key}?${qs(consulta)}`); ox.consulta = consulta; } catch (err) {
      out.style.opacity = '';
      // 200 (P-195c): relatório que só existe para a empresa toda não é falha de carregamento — explica e não oferece "Tentar de novo"
      if (err.data?.code === 'FORA_DA_UNIDADE') { ox.report = null; dsEmpty(out, { icone: '🏢', titulo: 'Relatório só da empresa toda', texto: `${err.message} Escolha outro relatório ou peça este a quem vê a empresa inteira.` }); return; }
      dsError(out, err, loadReport); return;
    }
    out.style.opacity = '';
    const r = ox.report; const LIM = 300; const xq = qs({ ...relConsulta(), cabecalho: 1 });
    out.innerHTML = `<div class="ds-rel"><div id="orcRHead"></div>
      <div class="ds-rel-acoes"><a class="btn small" id="orcRX" href="/api/orcamento/relatorios/${key}/exportar.xlsx?${xq}">⬇️ Excel</a> <a class="btn small" href="/api/orcamento/relatorios/${key}/exportar.csv?${xq}">⬇️ CSV</a> <a class="btn small" id="orcRPdf" href="/api/orcamento/relatorios/${key}/exportar.pdf?${xq}" target="_blank" rel="noopener">🖨️ PDF</a> <button type="button" class="btn small" data-orc="fav-rel" id="orcRStar" aria-pressed="false">☆ Favoritar</button></div>
      ${reportKpis(r, key)}
      ${r.note ? `<p class="ds-rel-nota"${r.regional && !r.regional.aplicada ? ' role="note"' : ''}>${r.regional && !r.regional.aplicada ? '<span class="ds-badge warn">🏢 Empresa toda</span> ' : 'ℹ️ '}${esc(r.note)}</p>` : '' /* 193: regional não aplicada = aviso de empresa toda */}
      <div id="orcRChart" class="dsc-host"></div>
      ${r.rows.length ? `<div class="ds-table-wrap" style="max-height:60vh"><table class="ds-table" id="orcRTab"><thead><tr>${r.columns.map((c) => `<th class="${['money', 'int', 'pct'].includes(c.type) ? 'ds-num' : ''}">${esc(c.label)}</th>`).join('')}</tr></thead>
        <tbody>${r.rows.slice(0, LIM).map((row, ri) => `<tr class="ds-click" tabindex="0" data-rrow="${ri}"${row[0] === 'Total' ? ' style="font-weight:700"' : ''}>${row.map((v, i) => `<td class="${['money', 'int', 'pct'].includes(r.columns[i].type) ? 'ds-num' : ''}${r.columns[i].type === 'money' && v < 0 ? ' ds-ruim' : ''}">${r.columns[i].type === 'text' && /^m[eê]s$/i.test(r.columns[i].label) ? esc(mesBr(v)) : fmtCell(v, r.columns[i].type)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
        <p class="ds-rel-nota">${r.rows.length > LIM ? `Mostrando ${LIM} de ${r.rows.length} linhas — exporte para ver tudo. ` : ''}Toque numa linha para ver o detalhe.</p>` : '<div id="orcREmpty"></div>'}</div>`;
    marcarEstrela(); // 201 (P-200e)
    dsRelatorioHead($('#orcRHead'), { titulo: r.title, periodo: { de: r.from, ate: r.to }, empresa: selTxt('orcRE') || 'Todas', unidade: selTxt('orcRU') || (ox.meta.report_restricted ? 'Minhas unidades' : 'Todas'), criterios: [['Módulo', r.module], ...(r.criterios || [])] });
    reportChart($('#orcRChart'), r);
    if (!r.rows.length) dsEmpty($('#orcREmpty'), { icone: '🗂️', titulo: 'Nada no período', texto: 'Mude as datas ou os filtros.' });
  }
  /** Detalhe da linha (todas as colunas, legível no celular, onde a tabela rola de lado). */
  function toggleRowDetail(tr) {
    const r = ox.report; const row = r.rows[Number(tr.dataset.rrow)];
    const next = tr.nextElementSibling;
    if (next?.classList.contains('ds-detalhe')) { next.remove(); tr.classList.remove('ds-aberta'); return; }
    tr.classList.add('ds-aberta');
    tr.insertAdjacentHTML('afterend', `<tr class="ds-detalhe"><td colspan="${r.columns.length}"><dl class="ds-detalhe-lista">${r.columns.map((c, i) => `<div><dt>${esc(c.label)}</dt><dd>${c.type === 'text' && /^m[eê]s$/i.test(c.label) ? esc(mesBr(row[i])) : fmtCell(row[i], c.type)}</dd></div>`).join('')}</dl></td></tr>`);
  }

  // ======================================================== EVENTOS
  $('#orcDlg').addEventListener('click', async (ev) => {
    const t = ev.target;
    const o = t.closest('[data-orc-open]'); if (o) return openBudget(o.dataset.orcOpen);
    const c = t.closest('[data-orc-cmp]'); if (c) { pane('orcCmp'); return renderCmp(c.dataset.orcCmp); }
    const d = t.closest('[data-orc-drill]'); if (d) return showDrill(d);
    const rr = t.closest('tr[data-rrow]'); if (rr) return toggleRowDetail(rr);
    const fv = t.closest('[data-orc-fav]'); if (fv) return openFav(fv.dataset.orcFav); // 139
    const fd = t.closest('[data-orc-fav-del]'); if (fd) return delFav(fd.dataset.orcFavDel);
    const e = t.closest('[data-orc-cc]'); if (e) return ccForm((ox.ccList || []).find((x) => x.id === Number(e.dataset.orcCc)));
    const btn = t.closest('[data-orc]'); if (!btn) return;
    const a = btn.dataset.orc; const b = ox.cur;
    if (a === 'lista') return renderList();
    if (a === 'nova') return newForm();
    if (a === 'fecha-nova') { el('orcNew').innerHTML = ''; return; }
    if (a === 'fecha-drill') { el('orcDrill').innerHTML = ''; return; }
    if (a === 'novo-cc') return ccForm();
    if (a === 'fecha-cc') { el('orcCcForm').innerHTML = ''; return; }
    if (a === 'ver-rel') return loadReport();
    if (a === 'fav-rel') return addFav(); // 139
    if (a === 'add-linha') {
      const cat = $('#orcAddCat').value; const cc = $('#orcAddCc').value;
      if ($(`#orcGrid tr.orc-row[data-cat="${cat}"][data-cc="${cc}"]`)) return dsToast('Essa categoria (com esse centro de custo) já está na tabela: altere os meses nela.', 'warn');
      const annual = cents($('#orcAddVal').value); if (Number.isNaN(annual)) return dsToast('Valor inválido.', 'warn');
      const base = Math.floor(annual / 12); const values = Array.from({ length: 12 }, (_, i) => base + (i === 11 ? annual - base * 12 : 0));
      const c = ox.meta.categories.find((x) => x.id === Number(cat)); const ccr = ox.meta.cost_centers.find((x) => x.id === Number(cc));
      $('#orcGrid').querySelector('td[colspan]')?.closest('tr')?.remove();
      $('#orcGrid').insertAdjacentHTML('beforeend', rowHtml({ category_id: c.id, category: c.label, kind: c.kind, cost_center_id: ccr?.id || null, cost_center: ccr?.label || '', values }, true));
      $('#orcAddVal').value = '';
      return;
    }
    if (a === 'salvar') {
      const rows = gridRows(); if (!rows.length) return dsToast('Adicione ao menos uma linha.', 'warn');
      return act(() => api(`/api/orcamento/versoes/${b.id}/linhas`, { method: 'PUT', body: { rows } }), 'Linhas salvas', (r) => { ox.cur = r; renderBudget(); });
    }
    if (a === 'aprovar') {
      if ($$('#orcGrid input[data-m]').length && !(await dsConfirm({ titulo: 'Aprovar orçamento', texto: 'Salve as linhas antes, se mudou algo. Continuar para a aprovação?', confirmar: 'Continuar' }))) return;
      if (!(await dsConfirm({ titulo: 'Aprovar orçamento', confirmar: 'Aprovar', texto: `APROVAR ${b.title}?\n\nReceitas: ${brl(b.receitas_cents)}\nDespesas: ${brl(b.despesas_cents)}\nResultado: ${brl(b.resultado_cents)}\n\nA versão aprovada fica travada (para mudar, cria-se uma revisão) e substitui a aprovada anterior deste ano/empresa.` }))) return;
      return act(() => api(`/api/orcamento/versoes/${b.id}/aprovar`, { method: 'POST', body: { confirm_total_cents: b.total_cents } }), 'Orçamento aprovado', (r) => { ox.cur = r; renderBudget(); });
    }
    if (a === 'revisar') {
      if (!(await dsConfirm({ titulo: 'Criar revisão', texto: 'Criar uma nova versão (rascunho) copiando esta? A versão aprovada continua valendo até a revisão ser aprovada.', confirmar: 'Criar revisão' }))) return;
      return act(() => api(`/api/orcamento/versoes/${b.id}/revisar`, { method: 'POST', body: {} }), 'Revisão criada', (r) => { ox.cur = r; renderBudget(); });
    }
    if (a === 'descartar') {
      const reason = (await dsPrompt({ titulo: 'Descartar rascunho', texto: 'Ele fica guardado.', rotulo: 'Motivo', confirmar: 'Descartar', perigo: true })); if (!reason) return;
      return act(() => api(`/api/orcamento/versoes/${b.id}/descartar`, { method: 'POST', body: { reason } }), 'Rascunho descartado', (r) => { ox.cur = r; renderBudget(); });
    }
    if (a === 'importar') {
      const f = $('#orcImpFile').files[0]; if (!f) return dsToast('Escolha a planilha (.xlsx ou .csv).', 'warn');
      const send = (dry) => { const fd = new FormData(); fd.append('file', f); if (dry) fd.append('dry', '1'); return api(`/api/orcamento/versoes/${b.id}/importar`, { method: 'POST', body: fd }); };
      return act(() => send(true), null, async (r) => {
        if (r.errors.length) { $('#orcImpOut').innerHTML = `<p class="orc-over">Corrija a planilha:</p><ul>${r.errors.slice(0, 30).map((x) => `<li>Linha ${x.line}: ${esc(x.error)}</li>`).join('')}</ul>`; return; }
        if (!(await dsConfirm({ titulo: 'Importar planilha', texto: `${r.rows} linha(s), total ${brl(r.total_cents)}. Importar para este rascunho?`, confirmar: 'Importar' }))) return;
        await act(() => send(false), 'Planilha importada', (x) => { ox.cur = x.budget; renderBudget(); });
      });
    }
  });
  $('#orcDlg').addEventListener('keydown', (ev) => {
    const rr = ev.target.closest?.('tr[data-rrow]');
    if (rr && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); toggleRowDetail(rr); }
  });
  $('#orcDlg').addEventListener('submit', (ev) => {
    const f = ev.target; ev.preventDefault();
    if (f.id === 'orcNewForm') {
      const body = Object.fromEntries(new FormData(f));
      return act(() => api('/api/orcamento/versoes', { method: 'POST', body }), 'Rascunho criado', (r) => { ox.cur = r; renderBudget(); });
    }
    if (f.id === 'orcCcF') {
      const body = Object.fromEntries(new FormData(f)); const id = f.dataset.id;
      return act(() => (id ? api(`/api/orcamento/centros/${id}`, { method: 'PUT', body }) : api('/api/orcamento/centros', { method: 'POST', body })), 'Centro de custo salvo', async () => { await loadMeta(); renderCc(); });
    }
  });

  async function refreshBadge() {
    try {
      if (!state.me) return;
      const m = await api('/api/orcamento/meta');
      $('#btnOrc').classList.remove('hidden');
      let n = 0;
      if (m.can_view) { const s = await api('/api/orcamento/resumo'); n = s.rascunhos || 0; }
      for (const id of ['orcBadge', 'orcDraftCount']) { const c = $(`#${id}`); c.textContent = n; c.classList.toggle('hidden', !n); }
    } catch { $('#btnOrc').classList.add('hidden'); } // sem permissão: esconde o botão
  }
  $('#btnOrc').onclick = () => open();
  $('#orcTabs').addEventListener('click', (ev) => { const b = ev.target.closest('[data-orcpane]'); if (b) go(b.dataset.orcpane); });
  setTimeout(refreshBadge, 5300);
  setInterval(refreshBadge, 600000);
  window.openOrcamento = open;
})();
