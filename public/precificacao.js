// 💡 Precificação inteligente (Missão M18): aba do 🦁 Comercial. Custo por categoria (Frota/rentabilidade +
// depreciação informada), ponto de equilíbrio, ocupação (30/90 dias, mês a mês, futura), regras por categoria
// (margem alvo, piso, teto, faixas de ocupação, sazonalidade, antecedência, duração), sugestão com explicação,
// impacto estimado, aceite/rejeição por uma PESSOA com "Aprova preços" e histórico. O sistema só sugere: o preço
// publicado só muda no aceite. Usa os utilitários globais de app.js: $, $$, api, esc, toast.
// Documentação: docs/PRECIFICACAO.md
(() => {
  const px = { data: null, tab: 'cats', cat: null, date: '' };
  const brl = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const pct = (v) => (v == null ? '—' : `${(Math.round(v * 1000) / 10).toString().replace('.', ',')}%`);
  const sp = (v) => (v == null || v === '' ? '' : `${v > 0 ? '+' : ''}${String(v).replace('.', ',')}%`);
  const money2 = (c) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const dt = (s) => (s ? new Date(s * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const num = (v) => { const s = String(v ?? '').trim().replace(',', '.'); return s === '' ? null : Number(s); };
  const cents = (v) => { const s = String(v ?? '').replace(/[R$\s]/g, ''); if (!s) return null; const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s); return Number.isFinite(n) ? Math.round(n * 100) : NaN; };
  const root = () => $('#comPricing');
  const fail = (err) => dsToast(err.message, 'danger');
  const qs = (o) => new URLSearchParams(Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null))).toString();
  const FLAG = { vencido: 'fr-al-late', proximo: 'fr-al-soon' };
  const flags = (list) => list.map((f) => `<span class="fr-al ${FLAG[f.level] || 'fr-al-info'}">${esc(f.text)}</span>`).join(' ');
  const ST = { pendente: 'fr-al-soon', aceita: 'fr-al-info', rejeitada: 'fr-al-late', ignorada: '', substituida: '' };

  async function open() {
    try { await load(); } catch (err) { root().innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
    render();
  }
  window.precificacaoOpen = open;
  async function load() { px.data = await api(`/api/precificacao/visao?${qs({ date: px.date })}`); return px.data; }

  function render() {
    const d = px.data;
    root().innerHTML = `
      <div class="com-subtabs" id="pxTabs">
        <button type="button" data-px="cats" class="${px.tab === 'cats' ? 'active' : ''}">Categorias</button>
        <button type="button" data-px="sug" class="${px.tab === 'sug' ? 'active' : ''}">Sugestões${d.totals.pendentes ? ` <span class="com-pend">${d.totals.pendentes}</span>` : ''}</button>
        <button type="button" data-px="seasons" class="${px.tab === 'seasons' ? 'active' : ''}">Temporadas e feriados</button>
        <button type="button" data-px="hist" class="${px.tab === 'hist' ? 'active' : ''}">Histórico de preços</button>
      </div>
      <p class="muted small-note">💡 O sistema <b>só sugere</b>. A diária publicada só muda quando uma pessoa com "Aprova preços" aceita a sugestão — e o aceite fica no histórico. Cotações e pedidos já enviados mantêm o preço deles. ${esc(d.market)}</p>
      <div id="pxBody"></div>`;
    $('#pxTabs').onclick = (e) => { const b = e.target.closest('[data-px]'); if (!b) return; px.tab = b.dataset.px; px.cat = null; render(); };
    ({ cats: renderCats, sug: renderSug, seasons: renderSeasons, hist: renderHist })[px.tab]();
  }

  // ======================================================== CATEGORIAS
  function renderCats() {
    if (px.cat) return renderDetail(px.cat);
    const d = px.data;
    $('#pxBody').innerHTML = `
      <div class="rep-filters">
        <label>Data de referência (sazonalidade) <input type="date" id="pxDate" value="${esc(d.date)}" /></label>
        <button type="button" class="btn primary" id="pxGen">🔄 Gerar sugestões</button>
      </div>
      <p class="muted">${d.totals.categorias} categoria(s) · <b>${d.totals.abaixo_piso}</b> com diária abaixo do piso · <b>${d.totals.pendentes}</b> sugestão(ões) pendente(s) · ${d.totals.sem_regras} sem regras</p>
      <div class="table-wrap"><table class="table com-table" id="pxCats">
        <tr><th>Categoria</th><th>Custo mensal/carro</th><th>Equilíbrio</th><th>Piso</th><th>Sugerida</th><th>Atual</th><th>Diferença</th><th>Ocupação 30d · 90d · futura</th><th>Impacto/mês (estim.)</th><th>Situação</th></tr>
        ${d.list.map((a) => `<tr class="fr-row" data-px-cat="${a.category.id}">
          <td><b>${esc(a.category.name)}</b>${a.rules.configured ? '' : '<br><small class="muted">sem regras</small>'}</td>
          <td>${brl(a.cost.monthly_per_vehicle_cents)}<br><small class="muted">${a.cost.source === 'frota' ? `${a.cost.vehicles} carro(s) da Frota` : a.cost.source === 'catalogo' ? 'Tabela de preços' : a.cost.source === 'regras' ? 'só depreciação' : 'sem custo'}</small></td>
          <td>${brl(a.price.break_even_cents)}</td><td>${brl(a.price.floor_cents)}</td>
          <td><b>${a.price.ok ? brl(a.price.daily_cents) : '—'}</b></td><td>${brl(a.current.daily_cents)}</td>
          <td>${a.diff_cents == null ? '—' : `${a.diff_cents > 0 ? '+' : ''}${brl(a.diff_cents)}`}</td>
          <td>${pct(a.occupancy.d30)} · ${pct(a.occupancy.d90)} · ${pct(a.occupancy.future)}</td>
          <td>${a.impact.month_cents == null ? '—' : brl(a.impact.month_cents)}</td>
          <td>${a.price.ok ? '' : `<small class="muted">${esc(a.price.reason)}</small><br>`}${flags(a.flags)}${a.pending ? ' <span class="fr-al fr-al-soon">sugestão pendente</span>' : ''}</td></tr>`).join('')}
      </table></div>
      <p class="muted small-note">Clique numa categoria para ver a explicação, editar as regras, simular e aceitar a sugestão. Os carros da 🚗 Frota entram na categoria pelo campo "categoria" do carro (código, nome ou apelidos nas regras).</p>`;
    $('#pxDate').onchange = async (e) => { px.date = e.target.value; try { await load(); render(); } catch (err) { fail(err); } };
    $('#pxGen').onclick = () => generate();
    $('#pxCats').onclick = (e) => { const tr = e.target.closest('[data-px-cat]'); if (tr) { px.cat = Number(tr.dataset.pxCat); renderDetail(px.cat); } };
  }

  async function generate(categoryId) {
    try {
      const r = await api('/api/precificacao/sugestoes/gerar', { method: 'POST', body: { date: px.date || undefined, category_id: categoryId || undefined } });
      toast(`${r.created.length} sugestão(ões) nova(s)${r.kept.length ? `, ${r.kept.length} já pendente(s)` : ''}${r.skipped.length ? `, ${r.skipped.length} sem sugestão` : ''}`);
      await load();
      if (categoryId) renderDetail(categoryId); else render();
    } catch (err) { fail(err); }
  }

  const bandRows = (list) => (list || []).map((b) => `<tr><td><input class="px-b-min" value="${b.min ?? ''}" style="width:70px" /></td><td><input class="px-b-max" value="${b.max ?? ''}" style="width:70px" /></td><td><input class="px-b-pct" value="${b.pct ?? ''}" style="width:70px" /></td><td><button type="button" class="btn small" data-px-del>✕</button></td></tr>`).join('');
  const leadRows = (list) => (list || []).map((b) => `<tr><td><input class="px-l-min" value="${b.min_days ?? ''}" style="width:70px" /></td><td><input class="px-l-max" value="${b.max_days ?? ''}" style="width:70px" /></td><td><input class="px-l-pct" value="${b.pct ?? ''}" style="width:70px" /></td><td><button type="button" class="btn small" data-px-del>✕</button></td></tr>`).join('');

  async function renderDetail(id) {
    let a;
    try { a = await api(`/api/precificacao/categorias/${id}?${qs({ date: px.date })}`); } catch (err) { return fail(err); }
    const d = px.data, r = a.rules, p = a.price, can = d.can_approve;
    const pend = a.suggestions.find((s) => s.status === 'pendente');
    $('#pxBody').innerHTML = `
      <p><button type="button" class="btn small" id="pxBack">← Categorias</button> <b style="font-size:1.1em">${esc(a.category.name)}</b> ${flags(a.flags)}</p>
      <div class="com-grid2">
        <fieldset class="bc-box"><legend>💸 Custo mensal por carro</legend>
          ${a.cost.parts.length ? `<table class="table">${a.cost.parts.map((x) => `<tr><td>${esc(x.label)}</td><td>${brl(x.cents)}</td></tr>`).join('')}<tr><td><b>Total por carro/mês</b></td><td><b>${brl(a.cost.monthly_per_vehicle_cents)}</b></td></tr></table>
          <small class="muted">${a.cost.source === 'frota' ? `Média de ${a.cost.vehicles} carro(s) da Frota nos últimos ${a.cost.window_days} dias (🚗 Rentabilidade), rateada por 30 dias.` : a.cost.source === 'catalogo' ? 'Nenhum carro da Frota nesta categoria: usado o "custo mensal" dos veículos da Tabela de preços.' : 'Só a depreciação informada nas regras.'}</small>`
          : '<p class="muted">Sem custo: nenhum carro da Frota nesta categoria (confira o campo "categoria" do carro ou os apelidos nas regras), nenhum custo mensal na Tabela de preços e nenhuma depreciação informada.</p>'}
        </fieldset>
        <fieldset class="bc-box"><legend>📈 Ocupação</legend>
          <p>30 dias: <b>${pct(a.occupancy.d30)}</b> · 90 dias: <b>${pct(a.occupancy.d90)}</b> · próximos 30 dias: <b>${pct(a.occupancy.future)}</b> <small class="muted">(${a.occupancy.future_detail.booked_days} diária(s) em pedidos confirmados/aprovados, ${a.occupancy.future_detail.capacity} carro(s))</small></p>
          <p class="muted">Usada nas faixas: ${esc(a.occupancy.basis_label)} = ${pct(a.occupancy.basis_value)} · ocupação esperada para o equilíbrio: ${pct(a.occupancy.expected)} ${a.occupancy.expected_source === 'regra' ? '(regra)' : a.occupancy.expected_source === 'real_90d' ? '(real dos últimos 90 dias)' : '(falta: informe nas regras)'}</p>
          <p class="muted">Mesmo mês do ano passado: ${a.occupancy.same_month_last_year ? `<b>${pct(a.occupancy.same_month_last_year.occupancy)}</b> (${esc(a.occupancy.same_month_last_year.month)})` : 'sem dados'}</p>
          ${dsChartSlot({ tipo: 'barras', formato: 'fracao', titulo: 'Ocupação mês a mês', altura: 160, rotuloCategoria: 'Mês', rotulos: a.occupancy.monthly.map((m) => m.month), series: [{ nome: 'Ocupação', cor: 2, valores: a.occupancy.monthly.map((m) => m.occupancy) }] })}
        </fieldset>
      </div>
      <fieldset class="bc-box"><legend>🧮 Como a sugestão foi calculada</legend>
        ${p.ok ? `<table class="table" id="pxSteps">
          <tr><td>Ponto de equilíbrio (custo ÷ dias locados esperados)</td><td>${brl(a.cost.monthly_per_vehicle_cents)} ÷ ${(30 * (a.occupancy.expected || 0)).toFixed(1).replace('.', ',')} dias</td><td><b>${brl(p.break_even_cents)}</b></td></tr>
          <tr><td>Margem alvo</td><td>${sp(r.target_margin_pct)}</td><td>${brl(p.base_cents)}</td></tr>
          <tr><td>Ajuste por ocupação</td><td>${p.occupancy_band ? `faixa ${p.occupancy_band.min ?? 0}%–${p.occupancy_band.max ?? 100}%: ${sp(p.occupancy_pct)}` : 'nenhuma faixa'}</td><td></td></tr>
          <tr><td>Sazonalidade em ${brDate(a.season.date)}</td><td>${a.season.hits.length ? a.season.hits.map((s) => `${esc(s.name)} ${sp(s.pct)}`).join(', ') : 'nenhuma'}</td><td></td></tr>
          <tr><td>Total de ajustes</td><td>${sp(p.adjust_pct) || '0%'}</td><td>${brl(p.raw_cents)}</td></tr>
          <tr><td>Piso (equilíbrio + margem mínima ${sp(r.min_margin_pct) || '0%'}) · teto</td><td>${brl(p.floor_cents)} · ${brl(p.ceiling_cents)}</td><td>${p.limited ? `limitado pelo ${p.limited}` : ''}</td></tr>
          <tr><td><b>Sugerida</b> (arredondada para cima em R$ 1)</td><td>diária · semanal (${sp(-r.weekly_discount_pct) || '0%'}) · mensal (${sp(-r.monthly_discount_pct) || '0%'})</td><td><b>${brl(p.daily_cents)}</b> · ${brl(p.weekly_cents)} · ${brl(p.monthly_cents)}</td></tr>
          <tr><td>Atual (Tabela de preços)</td><td>${a.current.models_with_own_daily ? `${a.current.models_with_own_daily} veículo(s) têm diária própria e não mudam` : ''}</td><td>${brl(a.current.daily_cents)}</td></tr>
          <tr><td>Impacto estimado na receita do mês</td><td><small class="muted">${esc(a.impact.note)} (${a.impact.rented_days_month ?? '—'} dias locados/mês)</small></td><td>${a.impact.month_cents == null ? '—' : brl(a.impact.month_cents)}</td></tr>
        </table>
        ${a.lead_table.length ? `<p class="muted">Por antecedência: ${a.lead_table.map((l) => `${l.min_days ?? 0}–${l.max_days ?? '∞'} dias ${sp(l.pct)} → ${brl(l.daily_cents)}`).join(' · ')}</p>` : ''}` : `<p class="muted">${esc(p.reason)}</p>`}
        <div class="bc-actions">
          <button type="button" class="btn" id="pxGenOne">🔄 Gerar sugestão desta categoria</button>
        </div>
        ${pend ? `<div class="com-card" id="pxPend"><p>Sugestão pendente #${pend.id} (calculada em ${dt(pend.created_at)} por ${esc(pend.created_by_name || '—')}): <b>${brl(pend.current_daily_cents)} → ${brl(pend.suggested_daily_cents)}</b> · semanal ${brl(pend.suggested_weekly_cents)} · mensal ${brl(pend.suggested_monthly_cents)}</p>
          ${can ? `<div class="bc-actions"><button type="button" class="btn primary" data-px-accept="${pend.id}" data-v="${pend.suggested_daily_cents}" data-old="${pend.current_daily_cents ?? ''}">✅ Aceitar e atualizar a Tabela de preços</button>
            <button type="button" class="btn" data-px-reject="${pend.id}">Rejeitar</button><button type="button" class="btn" data-px-ignore="${pend.id}">Ignorar</button></div>` : '<p class="muted">Só quem tem "Aprova preços" aceita ou rejeita.</p>'}</div>` : ''}
      </fieldset>
      <fieldset class="bc-box"><legend>🧪 Simular (não grava nada)</legend>
        <div class="rep-filters">
          <label>Retirada <input type="date" id="pxSimDate" value="${esc(a.season.date)}" /></label>
          <label>Antecedência (dias) <input type="number" id="pxSimLead" min="0" placeholder="automática" style="width:110px" /></label>
          <label>Diárias <input type="number" id="pxSimDays" min="1" max="365" value="1" style="width:80px" /></label>
          <button type="button" class="btn small" id="pxSim">Simular</button>
        </div><div id="pxSimOut"></div>
      </fieldset>
      ${can ? rulesForm(a) : `<fieldset class="bc-box"><legend>⚙️ Regras</legend><p class="muted">Margem alvo ${sp(r.target_margin_pct) || '—'} · mínima ${sp(r.min_margin_pct) || '0%'} · teto ${brl(r.ceiling_cents)}. Só quem tem "Aprova preços" altera.</p></fieldset>`}
      <fieldset class="bc-box"><legend>🕘 Histórico desta categoria</legend>${histTable(a.history)}
        ${a.suggestions.filter((s) => s.status !== 'pendente').length ? `<p class="muted">Sugestões decididas: ${a.suggestions.filter((s) => s.status !== 'pendente').slice(0, 10).map((s) => `#${s.id} <span class="fr-al ${ST[s.status] || ''}">${esc(s.status_label)}</span> ${brl(s.suggested_daily_cents)}${s.decision_reason ? ` (${esc(s.decision_reason)})` : ''}`).join(' · ')}</p>` : ''}
      </fieldset>`;
    $('#pxBack').onclick = () => { px.cat = null; renderCats(); };
    $('#pxGenOne').onclick = () => generate(id);
    $('#pxSim').onclick = () => simulate(id);
    bindDecision(() => renderDetail(id));
    if (can) bindRules(a);
  }

  function rulesForm(a) {
    const r = a.rules, d = px.data;
    return `<form class="bc-box" id="pxRules" autocomplete="off"><fieldset class="bc-box"><legend>⚙️ Regras da categoria</legend>
      <div class="com-grid2">
        <label>Margem alvo (%) <input name="target_margin_pct" value="${r.target_margin_pct ?? ''}" required /></label>
        <label>Margem mínima — piso (%) <input name="min_margin_pct" value="${r.min_margin_pct ?? 0}" /></label>
        <label>Teto da diária (R$) <input name="ceiling_cents" value="${money2(r.ceiling_cents)}" placeholder="sem teto" /></label>
        <label>Ocupação esperada (%) <input name="expected_occupancy_pct" value="${r.expected_occupancy_pct ?? ''}" placeholder="vazio = real dos últimos 90 dias" /></label>
        <label>Depreciação mensal por carro (R$) <input name="depreciation_monthly_cents" value="${money2(r.depreciation_monthly_cents)}" placeholder="informada pela empresa" /></label>
        <label>Janela do custo <select name="cost_window_days">${d.windows.map((w) => `<option value="${w}"${w === r.cost_window_days ? ' selected' : ''}>${w} dias</option>`).join('')}</select></label>
        <label>Ocupação das faixas <select name="occupancy_basis">${Object.entries(d.basis).map(([k, v]) => `<option value="${k}"${k === r.occupancy_basis ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
        <label>Desconto semanal (%) <input name="weekly_discount_pct" value="${r.weekly_discount_pct ?? 0}" /></label>
        <label>Desconto mensal (%) <input name="monthly_discount_pct" value="${r.monthly_discount_pct ?? 0}" /></label>
        <label>Apelidos na Frota <input name="fleet_aliases" value="${esc(r.fleet_aliases || '')}" placeholder="ex.: Hatch, Econômico" /></label>
      </div>
      <p><b>Faixas de ocupação</b> <small class="muted">(de % inclusive, até % exclusive; ajuste em %, negativo para baixar)</small></p>
      <table class="table" id="pxBands"><tr><th>De (%)</th><th>Até (%)</th><th>Ajuste (%)</th><th></th></tr>${bandRows(r.occ_bands)}</table>
      <button type="button" class="btn small" id="pxAddBand">➕ Faixa</button>
      <p><b>Antecedência</b> <small class="muted">(dias entre o pedido e a retirada; só no simulador e na tabela por antecedência)</small></p>
      <table class="table" id="pxLead"><tr><th>De (dias)</th><th>Até (dias)</th><th>Ajuste (%)</th><th></th></tr>${leadRows(r.lead_rules)}</table>
      <button type="button" class="btn small" id="pxAddLead">➕ Antecedência</button>
      <label class="bc-field">Observações <textarea name="notes" rows="2" maxlength="1000">${esc(r.notes || '')}</textarea></label>
      <div class="bc-actions"><button class="btn primary" id="pxSaveRules">💾 Salvar regras</button></div>
      <p class="muted small-note">Regras mudam só a SUGESTÃO. Nenhum preço publicado muda ao salvar.</p>
    </fieldset></form>`;
  }
  function bindRules(a) {
    const f = $('#pxRules');
    $('#pxAddBand').onclick = () => ($('#pxBands tbody') || $('#pxBands')).insertAdjacentHTML('beforeend', bandRows([{}]));
    $('#pxAddLead').onclick = () => ($('#pxLead tbody') || $('#pxLead')).insertAdjacentHTML('beforeend', leadRows([{}]));
    f.addEventListener('click', (e) => { const b = e.target.closest('[data-px-del]'); if (b) b.closest('tr').remove(); });
    f.onsubmit = async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(f));
      const body = {
        target_margin_pct: num(v.target_margin_pct), min_margin_pct: num(v.min_margin_pct) ?? 0, ceiling_cents: cents(v.ceiling_cents), expected_occupancy_pct: num(v.expected_occupancy_pct),
        depreciation_monthly_cents: cents(v.depreciation_monthly_cents), cost_window_days: Number(v.cost_window_days), occupancy_basis: v.occupancy_basis,
        weekly_discount_pct: num(v.weekly_discount_pct) ?? 0, monthly_discount_pct: num(v.monthly_discount_pct) ?? 0, fleet_aliases: v.fleet_aliases, notes: v.notes,
        occ_bands: $$('#pxBands tr').filter((tr) => tr.querySelector('.px-b-pct')).map((tr) => ({ min: num(tr.querySelector('.px-b-min').value), max: num(tr.querySelector('.px-b-max').value), pct: num(tr.querySelector('.px-b-pct').value) })),
        lead_rules: $$('#pxLead tr').filter((tr) => tr.querySelector('.px-l-pct')).map((tr) => ({ min_days: num(tr.querySelector('.px-l-min').value), max_days: num(tr.querySelector('.px-l-max').value), pct: num(tr.querySelector('.px-l-pct').value) })),
      };
      if ([body.ceiling_cents, body.depreciation_monthly_cents].some((x) => Number.isNaN(x))) return dsToast('Valor em reais inválido', 'warn');
      try { await api(`/api/precificacao/regras/${a.category.id}`, { method: 'PUT', body }); toast('Regras salvas (nenhum preço mudou)'); await load(); renderDetail(a.category.id); } catch (err) { fail(err); }
    };
  }

  async function simulate(id) {
    try {
      const r = await api('/api/precificacao/simular', { method: 'POST', body: { category_id: id, date: $('#pxSimDate').value, lead_days: $('#pxSimLead').value, days: $('#pxSimDays').value } });
      $('#pxSimOut').innerHTML = r.ok ? `<p>Em ${brDate(r.date)} com ${r.lead_days} dia(s) de antecedência: diária <b>${brl(r.price.daily_cents)}</b> (ajustes ${sp(r.price.adjust_pct) || '0%'}${r.price.limited ? `, limitada pelo ${r.price.limited}` : ''}) · ${r.days} diária(s) na faixa ${esc(r.period.tier)}: <b>${brl(r.period.total_cents)}</b> (${brl(r.period.per_day_cents)}/dia)</p><p class="muted small-note">${esc(r.note)}</p>` : `<p class="muted">${esc(r.reason)}</p>`;
    } catch (err) { fail(err); }
  }

  function bindDecision(after) {
    $('#pxBody').onclick = async (e) => {
      const acc = e.target.closest('[data-px-accept]'), rej = e.target.closest('[data-px-reject]'), ign = e.target.closest('[data-px-ignore]');
      try {
        if (acc) {
          const v = Number(acc.dataset.v);
          if (!(await dsConfirm({ titulo: 'Precificação', texto: `Aceitar a sugestão e mudar a DIÁRIA PUBLICADA da categoria de ${brl(acc.dataset.old ? Number(acc.dataset.old) : null)} para ${brl(v)}?\n\nCotações e pedidos já enviados mantêm o preço deles.` }))) return;
          const reason = (await cxPrompt({ titulo: 'Precificação', rotulo: 'Motivo (opcional, fica no histórico):', valor: '' })) ?? '';
          // 226: proposta de reajuste em lote só tem a diária — não há tarifa semanal/mensal a gravar
          const applyModels = acc.dataset.lote ? false : (await dsConfirm({ titulo: 'Precificação', texto: 'Gravar também as tarifas semanal e mensal de REFERÊNCIA nos veículos ativos desta categoria?\n\nConfirmar = sim · Cancelar = só a diária da categoria', confirmar: 'Sim, gravar também' }));
          const r = await api(`/api/precificacao/sugestoes/${acc.dataset.pxAccept}/aceitar`, { method: 'POST', body: { reason, expected_cents: v, apply_models: applyModels } });
          if (r.pendente && r.alcada) { toast(`✍️ ${r.alcada.mensagem}`); window.refreshAlcadasBadge?.(); } else toast(`Diária atualizada: ${brl(r.old_cents)} → ${brl(r.new_cents)}`);
        } else if (rej) {
          const reason = (await cxPrompt({ titulo: 'Precificação', rotulo: 'Motivo da rejeição:', valor: '' }));
          if (!reason) return;
          await api(`/api/precificacao/sugestoes/${rej.dataset.pxReject}/rejeitar`, { method: 'POST', body: { reason } });
          toast('Sugestão rejeitada (fica guardada)');
        } else if (ign) {
          await api(`/api/precificacao/sugestoes/${ign.dataset.pxIgnore}/rejeitar`, { method: 'POST', body: { ignore: true, reason: 'Ignorada' } });
          toast('Sugestão ignorada (fica guardada)');
        } else return;
        await load(); after();
      } catch (err) { fail(err); }
    };
  }

  // ======================================================== SUGESTÕES
  async function renderSug() {
    $('#pxBody').innerHTML = `<div class="rep-filters"><label>Situação <select id="pxSugSt"><option value="pendente">Pendentes</option><option value="">Todas</option><option value="aceita">Aceitas</option><option value="rejeitada">Rejeitadas</option><option value="ignorada">Ignoradas</option><option value="substituida">Substituídas</option></select></label><span id="pxLoteBtn"></span></div><div id="pxLote"></div><div id="pxSugList"></div>`;
    $('#pxSugSt').onchange = loadSug;
    bindDecision(loadSug);
    loadSug();
    lote226();
  }

  // ======================================================== 226: REAJUSTE DA TARIFA BASE EM LOTE (só cria propostas)
  async function lote226() {
    const btn = $('#pxLoteBtn'), box = $('#pxLote');
    if (!btn || !box) return;
    let m;
    try { m = await api('/api/precificacao/lote'); } catch { return; }
    if (!btn.isConnected) return; // a pessoa trocou de aba enquanto a resposta vinha
    const lotes = () => (m.list.length ? `<details class="px-lote-hist"><summary>Reajustes em lote já propostos (${m.list.length})</summary><div class="ds-table-wrap"><table class="ds-table"><thead><tr><th>Lote</th><th>Regra</th><th>Motivo</th><th>Quem · quando</th><th>Propostas</th></tr></thead><tbody>${m.list.map((l) => `<tr>
      <td>#${l.id}</td><td>${esc(l.regra)}</td><td>${esc(l.motivo)}</td><td>${esc(l.criado_por)}<br><small class="muted">${dt(l.criado_em)}</small></td>
      <td>${l.categorias} categoria(s): ${l.pendentes} pendente(s), ${l.aceitas} aceita(s), ${l.rejeitadas} rejeitada(s) ou ignorada(s)${l.substituidas ? `, ${l.substituidas} substituída(s)` : ''}</td></tr>`).join('')}</tbody></table></div></details>` : '');
    const fechado = () => { box.innerHTML = lotes(); };
    fechado();
    if (!m.pode_propor) return;
    btn.innerHTML = '<button type="button" class="btn" id="pxLoteOpen">📦 Reajuste em lote</button>';
    const opts = (o) => Object.entries(o).map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join('');
    $('#pxLoteOpen').onclick = () => {
      const cats = px.data.list.map((a) => a.category);
      box.innerHTML = `<form class="ds-card" id="pxLoteForm" autocomplete="off">
        <div class="ds-card-head"><b>📦 Reajuste da tarifa base em lote</b></div>
        <p class="muted small-note">Calcula a diária nova de várias categorias de uma vez e cria <b>uma proposta por categoria</b> nesta lista. <b>Nenhum preço muda agora</b>: cada proposta precisa ser aceita por uma pessoa com "Aprova preços". Só a diária da categoria entra; veículo com diária própria continua como está.</p>
        <div class="ds-form">
          <label class="ds-field"><span class="ds-req">Tipo</span><select name="sentido">${opts(m.sentidos)}</select></label>
          <label class="ds-field"><span class="ds-req">Em</span><select name="modo">${opts(m.modos)}</select></label>
          <label class="ds-field"><span class="ds-req">Quanto</span><input name="valor" required inputmode="decimal" maxlength="12" placeholder="ex.: 5 (para 5%) ou 10,00 (para R$ 10,00)" /></label>
          <label class="ds-field"><span>Arredondar a diária nova</span><select name="arredondar">${opts(m.arredondar)}</select></label>
          <label class="ds-field ds-full"><span class="ds-req">Motivo (fica no histórico)</span><input name="motivo" required minlength="5" maxlength="500" placeholder="ex.: reajuste anual da tabela" /></label>
          <fieldset class="ds-full px-lote-cats"><legend>Categorias</legend>${cats.map((c) => `<label class="px-lote-cat"><input type="checkbox" name="cat" value="${c.id}" checked /> ${esc(c.name)}</label>`).join('')}</fieldset>
          <div class="ds-form-actions"><button type="button" class="btn" id="pxLoteCancel">Fechar</button><button type="submit" class="btn primary">Ver prévia</button></div>
        </div>
        <div id="pxLotePrev"></div>
      </form>`;
      const form = $('#pxLoteForm');
      const corpo = () => ({ sentido: form.sentido.value, modo: form.modo.value, valor: form.valor.value, arredondar: Number(form.arredondar.value), motivo: form.motivo.value, category_ids: [...form.querySelectorAll('input[name="cat"]:checked')].map((i) => Number(i.value)) });
      $('#pxLoteCancel').onclick = fechado;
      form.oninput = () => { $('#pxLotePrev').innerHTML = ''; }; // mudou a regra: a prévia anterior não vale mais
      form.onsubmit = async (e) => {
        e.preventDefault();
        let p;
        try { p = await api('/api/precificacao/lote/previa', { method: 'POST', body: corpo() }); } catch (err) { return fail(err); }
        if (!form.isConnected) return;
        $('#pxLotePrev').innerHTML = `<p><b>Prévia — ${esc(p.regra.texto)}</b></p>
          ${p.linhas.length ? `<div class="ds-table-wrap"><table class="ds-table" id="pxLoteTable"><thead><tr><th>Categoria</th><th class="ds-num">Diária atual</th><th class="ds-num">Diária proposta</th><th class="ds-num">Diferença</th><th>Observação</th></tr></thead><tbody>${p.linhas.map((l) => `<tr>
            <td>${esc(l.category)}</td><td class="ds-num">${brl(l.current_cents)}</td><td class="ds-num"><b>${brl(l.new_cents)}</b></td><td class="ds-num">${l.diff_cents > 0 ? '+' : '−'}${brl(Math.abs(l.diff_cents))} (${sp(l.diff_pct)})</td>
            <td><small class="muted">${[l.models_with_own_daily ? `${l.models_with_own_daily} veículo(s) com diária própria não mudam` : '', l.pending_suggestion_id ? `a sugestão pendente #${l.pending_suggestion_id} será substituída` : ''].filter(Boolean).join(' · ')}</small></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Nenhuma categoria entra neste reajuste.</p>'}
          ${p.fora.length ? `<p class="muted small-note"><b>Ficam de fora:</b> ${p.fora.map((f) => `${esc(f.category)} (${esc(f.motivo)})`).join('; ')}.</p>` : ''}
          <p class="muted small-note">${esc(p.aviso)}</p>
          ${p.linhas.length ? '<div class="ds-form-actions"><button type="button" class="btn primary" id="pxLoteGo">Criar propostas</button></div>' : ''}`;
        const go = $('#pxLoteGo');
        if (go) go.onclick = async () => {
          if (!(await dsConfirm({ titulo: 'Reajuste em lote', texto: `Criar ${p.linhas.length} proposta(s) de preço (${p.regra.texto})?\n\nNenhum preço muda agora: cada proposta fica pendente até uma pessoa com "Aprova preços" aceitar.`, confirmar: 'Criar propostas' }))) return;
          go.disabled = true;
          try {
            const r = await api('/api/precificacao/lote/propor', { method: 'POST', body: { ...corpo(), conferido: p.linhas.map((l) => ({ category_id: l.category_id, current_cents: l.current_cents, new_cents: l.new_cents })) } });
            dsToast(r.mensagem);
            await load(); render();
          } catch (err) { go.disabled = false; fail(err); }
        };
      };
      form.valor.focus();
    };
  }
  async function loadSug() {
    try {
      const r221 = await api(`/api/precificacao/sugestoes?${qs({ status: $('#pxSugSt').value })}`); const { list } = r221; // 221 (P-219a)
      const can = px.data.can_approve;
      $('#pxSugList').innerHTML = list.length ? `${window.avisoTetoHtml?.(r221, 'sugestões de preço', 'Aparecem as mais recentes. Para ver as demais, escolha a situação.') || ''}<div class="table-wrap"><table class="table com-table"><tr><th>#</th><th>Categoria</th><th>Atual → sugerida</th><th>Semanal · mensal</th><th>Piso</th><th>Impacto/mês (estim.)</th><th>Situação</th><th></th></tr>${list.map((s) => `<tr>
        <td>${s.id}<br><small class="muted">${dt(s.created_at)}</small></td><td>${esc(s.category_name)}${s.batch_id ? `<br><span class="fr-al fr-al-info" title="${esc(s.breakdown?.lote?.motivo || '')}">reajuste em lote #${s.batch_id}</span><br><small class="muted">${esc(s.breakdown?.lote?.regra || '')}</small>` : ''}</td><td><b>${brl(s.current_daily_cents)} → ${brl(s.suggested_daily_cents)}</b></td>
        <td>${s.batch_id ? '<small class="muted">não muda</small>' : `${brl(s.suggested_weekly_cents)} · ${brl(s.suggested_monthly_cents)}`}</td><td>${brl(s.floor_cents)}</td><td>${s.impact_month_cents == null ? '—' : brl(s.impact_month_cents)}</td>
        <td><span class="fr-al ${ST[s.status] || ''}">${esc(s.status_label)}</span>${s.decided_by_name ? `<br><small class="muted">${esc(s.decided_by_name)} · ${dt(s.decided_at)}${s.decision_reason ? ` · ${esc(s.decision_reason)}` : ''}</small>` : ''}</td>
        <td>${s.status === 'pendente' && can ? `<button type="button" class="btn small primary" data-px-accept="${s.id}" data-v="${s.suggested_daily_cents}" data-old="${s.current_daily_cents ?? ''}"${s.batch_id ? ' data-lote="1"' : ''}>Aceitar</button> <button type="button" class="btn small" data-px-reject="${s.id}">Rejeitar</button> <button type="button" class="btn small" data-px-ignore="${s.id}">Ignorar</button>` : ''}</td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhuma sugestão.</p>';
    } catch (err) { fail(err); }
  }

  // ======================================================== TEMPORADAS
  function renderSeasons() {
    const d = px.data, can = d.can_approve;
    const catOpts = (cur) => `<option value="">Todas as categorias</option>${d.list.map((a) => `<option value="${a.category.id}"${Number(cur) === a.category.id ? ' selected' : ''}>${esc(a.category.name)}</option>`).join('')}`;
    $('#pxBody').innerHTML = `
      ${can ? `<form class="bc-box" id="pxSeasonForm" autocomplete="off"><div class="com-grid2">
        <label>Nome <input name="name" required maxlength="80" placeholder="ex.: Férias de julho" /></label>
        <label>Tipo <select name="kind">${Object.entries(d.season_kinds).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></label>
        <label>Início <input type="date" name="start_date" required /></label><label>Fim <input type="date" name="end_date" required /></label>
        <label>Ajuste (%) <input name="pct" required placeholder="ex.: 15 ou -10" /></label>
        <label>Categoria <select name="category_id">${catOpts('')}</select></label>
        <label><input type="checkbox" name="recurring" checked /> Repete todo ano (só dia e mês)</label>
      </div><div class="bc-actions"><button class="btn primary">➕ Adicionar</button></div></form>` : ''}
      <div class="table-wrap"><table class="table com-table" id="pxSeasons"><tr><th>Nome</th><th>Tipo</th><th>Período</th><th>Ajuste</th><th>Categoria</th><th>Situação</th><th></th></tr>
        ${d.seasons.map((s) => `<tr><td>${esc(s.name)}</td><td>${esc(s.kind_label)}</td><td>${s.recurring ? `${brDate(s.start_date).slice(0, 5)} → ${brDate(s.end_date).slice(0, 5)} (todo ano)` : `${brDate(s.start_date)} → ${brDate(s.end_date)}`}</td>
          <td>${sp(s.pct)}</td><td>${esc(s.category_name || 'Todas')}</td><td>${s.active ? 'Ativa' : '<span class="muted">Desativada</span>'}</td>
          <td>${can ? `<button type="button" class="btn small" data-px-season="${s.id}" data-on="${s.active ? 0 : 1}">${s.active ? 'Desativar' : 'Reativar'}</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nenhuma temporada, feriado ou data cadastrada. Nada é pré-carregado: a empresa cadastra as datas e os percentuais.</td></tr>'}
      </table></div>`;
    if (!can) return;
    $('#pxSeasonForm').onsubmit = async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(e.target));
      try { await api('/api/precificacao/temporadas', { method: 'POST', body: { ...v, pct: num(v.pct), recurring: !!v.recurring } }); toast('Temporada cadastrada'); await load(); render(); } catch (err) { fail(err); }
    };
    $('#pxSeasons').onclick = async (e) => {
      const b = e.target.closest('[data-px-season]'); if (!b) return;
      try { await api(`/api/precificacao/temporadas/${b.dataset.pxSeason}`, { method: 'PUT', body: { active: b.dataset.on === '1' } }); await load(); render(); } catch (err) { fail(err); }
    };
  }

  // ======================================================== HISTÓRICO
  const FIELD = { daily_cents: 'Diária', weekly_cents: 'Semanal (referência)', monthly_cents: 'Mensal (referência)' };
  const histTable = (list) => (list.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Quando</th><th>Categoria</th><th>Campo</th><th>Antes → depois</th><th>Origem</th><th>Quem</th><th>Motivo</th></tr>${list.map((h) => `<tr>
    <td>${dt(h.at)}</td><td>${esc(h.category_name)}${h.model_name ? `<br><small class="muted">${esc(h.model_name)}</small>` : ''}</td><td>${esc(FIELD[h.field] || h.field)}</td><td>${brl(h.old_cents)} → <b>${brl(h.new_cents)}</b></td>
    <td>${h.origin === 'sugestao' ? `sugestão #${h.suggestion_id}` : 'manual (Tabela de preços)'}</td><td>${esc(h.user_name || '—')}</td><td>${esc(h.reason || '')}</td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhuma mudança de preço registrada.</p>');
  async function renderHist() {
    try { const { list } = await api('/api/precificacao/historico'); $('#pxBody').innerHTML = histTable(list); } catch (err) { fail(err); }
  }
})();
