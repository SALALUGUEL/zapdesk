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
  const short = (c) => { const v = Number(c) / 100; const a = Math.abs(v); return a >= 1e6 ? `${(v / 1e6).toFixed(1).replace('.', ',')} mi` : a >= 1e3 ? `${(v / 1e3).toFixed(1).replace('.', ',')} mil` : v.toFixed(0); };
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const money2 = (c) => (c ? (c / 100).toFixed(2).replace('.', ',') : '');
  const pct = (p) => (p == null ? '—' : `${p > 0 ? '+' : ''}${String(p).replace('.', ',')}%`);
  const el = (id) => $(`#${id}`);
  const fail = (err) => alert(err.message);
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
    try { await loadMeta(); } catch (err) { return alert(err.message); }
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
    el('orcCmp').innerHTML = `<div class="rep-filters">
        <label>Versão <select id="orcCV">${list.map((b) => `<option value="${b.id}"${b.id === sel.id ? ' selected' : ''}>${esc(`${b.year} · v${b.version} · ${b.name} — ${b.status_label} (${b.entity_name})`)}</option>`).join('')}</select></label>
        <label>Base <select id="orcCB">${opt(ox.meta.bases, 'caixa')}</select></label>
        <label>Mês de referência <select id="orcCM">${ox.meta.months.map((x, i) => `<option value="${i + 1}"${i + 1 === curMonth ? ' selected' : ''}>${x}</option>`).join('')}</select></label>
        <label>Tipo <select id="orcCK"><option value="">Receitas e despesas</option><option value="despesa">Só despesas</option><option value="receita">Só receitas</option></select></label>
        <label>Centro de custo <select id="orcCC">${ccOpts('', 'Todos')}</select></label>
      </div><div id="orcCOut"></div><div id="orcDrill"></div>`;
    ['#orcCV', '#orcCB', '#orcCM', '#orcCK', '#orcCC'].forEach((s) => { $(s).onchange = loadCmp; });
    loadCmp();
  }
  const cmpParams = () => ({ basis: $('#orcCB').value, month: $('#orcCM').value, kind: $('#orcCK').value, cost_center_id: $('#orcCC').value });
  async function loadCmp() {
    const id = $('#orcCV').value; const p = cmpParams();
    el('orcDrill').innerHTML = '';
    try { ox.cmp = await api(`/api/orcamento/versoes/${id}/comparativo?${qs(p)}`); } catch (err) { el('orcCOut').innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const r = ox.cmp; const t = r.totals; const ml = r.month_label;
    const card = (label, v, kind) => `<div class="kpi ${kind && v.variacao_cents && ((kind === 'despesa') === (v.variacao_cents > 0)) ? 'alert' : ''}"><b>${brl(v.realizado_cents)}</b><span>${esc(label)}</span><small class="kpi-sub">orçado ${brl(v.orcado_cents)} · variação ${brl(v.variacao_cents)} (${pct(v.variacao_pct)})</small></div>`;
    const cell = (row, v, scope) => `<td class="n">${brl(v.orcado_cents)}</td><td class="n">${r.can_drill && v.realizado_cents ? `<button type="button" class="link" data-orc-drill="${scope}" data-cat="${row.category_id || ''}" data-cc="${row.cost_center_id || ''}" data-kind="${row.kind}">${brl(v.realizado_cents)}</button>` : brl(v.realizado_cents)}</td><td class="n ${(row.kind === 'despesa' ? v.variacao_cents > 0 : v.variacao_cents < 0) ? 'orc-over' : ''}">${brl(v.variacao_cents)}<br><small>${pct(v.variacao_pct)}</small></td>`;
    el('orcCOut').innerHTML = `<div class="kpis">${card(`Receitas em ${ml}`, t.receitas.mes, 'receita')}${card(`Despesas em ${ml}`, t.despesas.mes, 'despesa')}${card(`Receitas no ano até ${ml}`, t.receitas.ytd, 'receita')}${card(`Despesas no ano até ${ml}`, t.despesas.ytd, 'despesa')}${card(`Resultado no ano até ${ml}`, t.resultado.ytd, 'receita')}</div>
      ${r.estouros ? `<p class="orc-over">⚠️ ${r.estouros} linha(s) com estouro (despesa acima ou receita abaixo do orçado) no acumulado.</p>` : ''}
      ${r.notes.map((n) => `<p class="muted small-note">ℹ️ ${esc(n)}</p>`).join('')}
      <div class="cx-chart">${chart(r)}</div>
      <p class="row"><a class="btn small" href="/api/orcamento/versoes/${r.budget.id}/comparativo.xlsx?${qs(cmpParams())}">⬇️ Excel</a> <a class="btn small" href="/api/orcamento/versoes/${r.budget.id}/comparativo.csv?${qs(cmpParams())}">⬇️ CSV</a></p>
      <div class="table-wrap"><table class="table com-table"><tr><th>Categoria / centro de custo</th><th>Orçado ${ml}</th><th>Realizado ${ml}</th><th>Variação</th><th>Orçado acum.</th><th>Realizado acum.</th><th>Variação acum.</th><th>Orçado no ano</th></tr>
        ${r.rows.map((x) => `<tr class="${x.estouro_ytd ? 'orc-row-over' : ''}"><td><small>${x.kind === 'receita' ? '🟢' : '🔴'} ${esc(x.category)}${x.nao_orcado ? ' <span class="fr-al fr-al-soon">não orçado</span>' : ''}${x.estouro_ytd ? ` <span class="fr-al fr-al-late">${x.kind === 'receita' ? 'abaixo' : 'estouro'}</span>` : ''}</small>${x.cost_center ? `<br><small class="muted">${esc(x.cost_center)}</small>` : ''}</td>
          ${cell(x, x.mes, 'mes')}${cell(x, x.ytd, 'ytd')}<td class="n">${brl(x.ano_orcado_cents)}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Nada orçado nem realizado no filtro.</td></tr>'}</table></div>
      <p class="muted small-note">${esc(r.basis_label)}. Variação = realizado − orçado. O realizado vai para a linha orçada mais próxima (a categoria ou a categoria-mãe; idem centro de custo). Na base caixa, o centro de custo da movimentação é ligado pelo código ou nome do centro cadastrado.${r.can_drill ? ' Clique no realizado para ver as movimentações.' : ''}</p>`;
  }
  /** Barras agrupadas por mês: orçado × realizado (despesas, ou receitas se o filtro for só receitas). */
  function chart(r) {
    const kind = $('#orcCK').value === 'receita' ? 'receitas' : 'despesas';
    const o = r.totals[kind].orcado; const re = r.totals[kind].realizado;
    const W = 720, H = 240, L = 64, R = 16, T = 26, B = 30;
    let max = Math.max(1, ...o, ...re); const min = Math.min(0, ...re);
    max *= 1.08;
    const y = (v) => T + ((max - v) / (max - min)) * (H - T - B);
    const step = (W - L - R) / 12; const bw = Math.max(4, step / 2 - 4);
    const grid = [0, 0.25, 0.5, 0.75, 1].map((k) => { const v = min + (max - min) * k; return `<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="cx-grid"/><text x="${L - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" class="cx-ax">${esc(short(v))}</text>`; }).join('');
    const bars = ox.meta.months.map((lab, i) => {
      const x = L + i * step + step / 2;
      const h = (v) => Math.max(v ? 1 : 0, Math.abs(y(0) - y(v)));
      const over = kind === 'despesas' ? re[i] > o[i] : re[i] < o[i];
      return `<g><title>${esc(`${lab}: orçado ${brl(o[i])}, realizado ${brl(re[i])}`)}</title>
        <rect class="cx-in" x="${(x - bw - 1).toFixed(1)}" y="${y(Math.max(0, o[i])).toFixed(1)}" width="${bw.toFixed(1)}" height="${h(o[i]).toFixed(1)}" rx="2" opacity=".55"/>
        <rect class="${over && i < r.month ? 'cx-out' : 'cx-in'}" x="${(x + 1).toFixed(1)}" y="${y(Math.max(0, re[i])).toFixed(1)}" width="${bw.toFixed(1)}" height="${h(re[i]).toFixed(1)}" rx="2"/>
        <text x="${x.toFixed(1)}" y="${H - B + 16}" text-anchor="middle" class="cx-ax"${i + 1 === r.month ? ' font-weight="bold"' : ''}>${esc(lab)}</text></g>`;
    }).join('');
    return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="max-width:none" role="img" aria-label="${esc(`${kind === 'despesas' ? 'Despesas' : 'Receitas'} orçadas e realizadas por mês`)}">
      <g transform="translate(${L},10)"><rect width="10" height="10" rx="2" class="cx-in" opacity=".55"/><text x="14" y="9" class="cx-ax">Orçado (${kind})</text>
        <rect x="140" width="10" height="10" rx="2" class="cx-in"/><text x="154" y="9" class="cx-ax">Realizado</text>
        <rect x="230" width="10" height="10" rx="2" class="cx-out"/><text x="244" y="9" class="cx-ax">${kind === 'despesas' ? 'Realizado acima do orçado' : 'Realizado abaixo do orçado'}</text></g>
      ${grid}<line x1="${L}" x2="${W - R}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" class="cx-zero"/>${bars}</svg>`;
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

  // ======================================================== RELATÓRIOS
  async function renderReports() {
    let list;
    try { list = (await api('/api/orcamento/relatorios')).list; } catch (err) { el('orcRel').innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const mods = [...new Set(list.map((r) => r.module))];
    el('orcRel').innerHTML = `<div class="rep-filters">
        <label style="flex:1">Relatório <select id="orcRK">${mods.map((m) => `<optgroup label="${esc(m)}">${list.filter((r) => r.module === m).map((r) => `<option value="${r.key}"${r.available ? '' : ' disabled'}>${esc(r.title)}${r.available ? '' : ' (módulo sem dados)'}</option>`).join('')}</optgroup>`).join('')}</select></label>
        <label>De <input type="date" id="orcRF" value="${ox.meta.today.slice(0, 4)}-01-01" /></label>
        <label>Até <input type="date" id="orcRT" value="${ox.meta.today}" /></label>
        <label>Empresa <select id="orcRE">${ents('', 'Todas')}</select></label>
        <label>Unidade <select id="orcRU"><option value="">Todas</option>${(ox.meta.report_units || []).map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select></label>
        <button type="button" class="btn primary" data-orc="ver-rel">Ver</button>
      </div><div id="orcROut"></div>
      <p class="muted small-note">Aparecem só os relatórios dos módulos que você pode ver. "Empresa" filtra os relatórios por CNPJ (faturamento, caixa, DRE e orçamento); os demais ignoram. "Unidade" filtra o funil comercial e os contratos (unidade do pedido/contrato); os demais ignoram. Exportação em CSV (separador ;) ou Excel.</p>`;
    if (!list.length) $('#orcROut').innerHTML = '<p class="muted">Nenhum relatório disponível para as suas permissões.</p>';
  }
  const relParams = () => ({ from: $('#orcRF').value, to: $('#orcRT').value, entity_id: $('#orcRE').value, unit_id: $('#orcRU')?.value || '' });
  const fmtCell = (v, t) => (t === 'money' ? brl(v) : t === 'pct' ? (v == null ? '—' : `${(Math.round(v * 1000) / 10).toString().replace('.', ',')}%`) : t === 'date' ? brDate(v) : esc(v ?? ''));
  async function loadReport() {
    const key = $('#orcRK').value; if (!key) return;
    try { ox.report = await api(`/api/orcamento/relatorios/${key}?${qs(relParams())}`); } catch (err) { $('#orcROut').innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const r = ox.report; const LIM = 300;
    $('#orcROut').innerHTML = `<h3 style="margin:8px 0 4px">${esc(r.title)} <small class="muted">${brDate(r.from)} a ${brDate(r.to)} · ${r.rows.length} linha(s)</small></h3>
      <p class="row"><a class="btn small" id="orcRX" href="/api/orcamento/relatorios/${key}/exportar.xlsx?${qs(relParams())}">⬇️ Excel</a> <a class="btn small" href="/api/orcamento/relatorios/${key}/exportar.csv?${qs(relParams())}">⬇️ CSV</a></p>
      ${r.note ? `<p class="muted small-note">ℹ️ ${esc(r.note)}</p>` : ''}
      ${r.chart.length && r.chart.some((c) => c.value) ? `<div class="cx-chart">${barChart(r.chart, r.chart_unit)}</div>` : ''}
      <div class="table-wrap"><table class="table com-table"><tr>${r.columns.map((c) => `<th>${esc(c.label)}</th>`).join('')}</tr>
        ${r.rows.slice(0, LIM).map((row) => `<tr>${row.map((v, i) => `<td class="${['money', 'int', 'pct'].includes(r.columns[i].type) ? 'n' : ''}">${fmtCell(v, r.columns[i].type)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${r.columns.length}" class="muted">Nada no período.</td></tr>`}</table></div>
      ${r.rows.length > LIM ? `<p class="muted">Mostrando ${LIM} de ${r.rows.length} linhas — exporte para ver tudo.</p>` : ''}`;
  }
  /** Barras horizontais (até 15 itens) — sem biblioteca externa. */
  function barChart(items, unit) {
    const W = 720, row = 22, L = 220, R = 90, H = items.length * row + 10;
    const max = Math.max(1, ...items.map((i) => Math.abs(i.value)));
    const val = (v) => (unit === 'R$' ? short(v) : `${String(v).replace('.', ',')}${unit === '%' ? '%' : ` ${unit}`}`);
    return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="max-width:none" role="img" aria-label="Gráfico de barras do relatório">${items.map((it, i) => {
      const w = Math.max(1, (Math.abs(it.value) / max) * (W - L - R)); const yy = 5 + i * row;
      return `<g><title>${esc(`${it.label}: ${unit === 'R$' ? brl(it.value) : val(it.value)}`)}</title><text x="${L - 6}" y="${yy + 14}" text-anchor="end" class="cx-ax">${esc(String(it.label).slice(0, 34))}</text>
        <rect x="${L}" y="${yy + 3}" width="${w.toFixed(1)}" height="${row - 8}" rx="2" class="${it.value < 0 ? 'cx-out' : 'cx-in'}"/><text x="${(L + w + 6).toFixed(1)}" y="${yy + 14}" class="cx-ax">${esc(val(it.value))}</text></g>`;
    }).join('')}</svg>`;
  }

  // ======================================================== EVENTOS
  $('#orcDlg').addEventListener('click', (ev) => {
    const t = ev.target;
    const o = t.closest('[data-orc-open]'); if (o) return openBudget(o.dataset.orcOpen);
    const c = t.closest('[data-orc-cmp]'); if (c) { pane('orcCmp'); return renderCmp(c.dataset.orcCmp); }
    const d = t.closest('[data-orc-drill]'); if (d) return showDrill(d);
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
    if (a === 'add-linha') {
      const cat = $('#orcAddCat').value; const cc = $('#orcAddCc').value;
      if ($(`#orcGrid tr.orc-row[data-cat="${cat}"][data-cc="${cc}"]`)) return alert('Essa categoria (com esse centro de custo) já está na tabela: altere os meses nela.');
      const annual = cents($('#orcAddVal').value); if (Number.isNaN(annual)) return alert('Valor inválido');
      const base = Math.floor(annual / 12); const values = Array.from({ length: 12 }, (_, i) => base + (i === 11 ? annual - base * 12 : 0));
      const c = ox.meta.categories.find((x) => x.id === Number(cat)); const ccr = ox.meta.cost_centers.find((x) => x.id === Number(cc));
      $('#orcGrid').querySelector('td[colspan]')?.closest('tr')?.remove();
      $('#orcGrid').insertAdjacentHTML('beforeend', rowHtml({ category_id: c.id, category: c.label, kind: c.kind, cost_center_id: ccr?.id || null, cost_center: ccr?.label || '', values }, true));
      $('#orcAddVal').value = '';
      return;
    }
    if (a === 'salvar') {
      const rows = gridRows(); if (!rows.length) return alert('Adicione ao menos uma linha.');
      return act(() => api(`/api/orcamento/versoes/${b.id}/linhas`, { method: 'PUT', body: { rows } }), 'Linhas salvas', (r) => { ox.cur = r; renderBudget(); });
    }
    if (a === 'aprovar') {
      if ($$('#orcGrid input[data-m]').length && !confirm('Salve as linhas antes, se mudou algo. Continuar para a aprovação?')) return;
      if (!confirm(`APROVAR ${b.title}?\n\nReceitas: ${brl(b.receitas_cents)}\nDespesas: ${brl(b.despesas_cents)}\nResultado: ${brl(b.resultado_cents)}\n\nA versão aprovada fica travada (para mudar, cria-se uma revisão) e substitui a aprovada anterior deste ano/empresa.`)) return;
      return act(() => api(`/api/orcamento/versoes/${b.id}/aprovar`, { method: 'POST', body: { confirm_total_cents: b.total_cents } }), 'Orçamento aprovado', (r) => { ox.cur = r; renderBudget(); });
    }
    if (a === 'revisar') {
      if (!confirm('Criar uma nova versão (rascunho) copiando esta? A versão aprovada continua valendo até a revisão ser aprovada.')) return;
      return act(() => api(`/api/orcamento/versoes/${b.id}/revisar`, { method: 'POST', body: {} }), 'Revisão criada', (r) => { ox.cur = r; renderBudget(); });
    }
    if (a === 'descartar') {
      const reason = prompt('Descartar este rascunho? Ele fica guardado. Motivo:'); if (!reason) return;
      return act(() => api(`/api/orcamento/versoes/${b.id}/descartar`, { method: 'POST', body: { reason } }), 'Rascunho descartado', (r) => { ox.cur = r; renderBudget(); });
    }
    if (a === 'importar') {
      const f = $('#orcImpFile').files[0]; if (!f) return alert('Escolha a planilha (.xlsx ou .csv)');
      const send = (dry) => { const fd = new FormData(); fd.append('file', f); if (dry) fd.append('dry', '1'); return api(`/api/orcamento/versoes/${b.id}/importar`, { method: 'POST', body: fd }); };
      return act(() => send(true), null, async (r) => {
        if (r.errors.length) { $('#orcImpOut').innerHTML = `<p class="orc-over">Corrija a planilha:</p><ul>${r.errors.slice(0, 30).map((x) => `<li>Linha ${x.line}: ${esc(x.error)}</li>`).join('')}</ul>`; return; }
        if (!confirm(`${r.rows} linha(s), total ${brl(r.total_cents)}. Importar para este rascunho?`)) return;
        await act(() => send(false), 'Planilha importada', (x) => { ox.cur = x.budget; renderBudget(); });
      });
    }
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
