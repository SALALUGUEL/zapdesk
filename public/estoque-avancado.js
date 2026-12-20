// SAL STOCK rodada 2 (110), dentro de 📦 Compras e estoque: aba 🏷️ Estoque avançado — curva ABC e agenda de
// inventário cíclico (abre o inventário da 094; nada é ajustado sozinho), alerta de validade, rastreio de série,
// etiquetas (Code128/QR) e a opção de custo médio por local (desligada por padrão). Também o bloco de lotes/séries/custo
// por local no detalhe do item. Usa os utilitários globais de app.js ($, $$, api, esc, toast) e window.comprasCtx.
// API em src/estoque-avancado.js. Documentação: docs/COMPRAS-ESTOQUE.md
(() => {
  // 134: diálogos do padrão SAL (public/ds.js) no lugar de alert/confirm/prompt do navegador
  const dsSure = (texto) => dsConfirm({ titulo: 'Confirmar', texto, confirmar: 'Confirmar' });
  const dsAsk = (texto, padrao = '') => { const p = dsPrompt({ titulo: 'Informe', texto, rotulo: 'Resposta', obrigatorio: false }); const v = document.querySelector('dialog[open] [data-v]'); if (v && padrao) v.value = padrao; return p; };
  const dsFail = (m) => dsToast(String(m ?? ''), 'danger');
  const dsWarn = (m) => dsToast(String(m ?? ''), 'warn');
  const X = () => window.comprasCtx;
  const st = { sub: 'abc', meta: null };
  const fail = (err) => dsFail(err.message);
  const CLS = { A: 'fr-al-late', B: 'fr-al-soon', C: '' };
  const SUBS = [['abc', '🔁 Curva ABC e agenda'], ['validade', '⏳ Validade'], ['series', '🔢 Séries'], ['etiquetas', '🏷️ Etiquetas'], ['custo', '💲 Custo por local']];

  async function render() {
    const box = $('#ceAdv'); if (!box) return;
    try { st.meta = await api('/api/compras/estoque-avancado/meta'); } catch (err) { box.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
    const v = st.meta.validade;
    box.innerHTML = `<nav class="tabs" id="eaSubs">${SUBS.map(([k, l]) => `<button type="button" data-ea-sub="${k}" class="${st.sub === k ? 'active' : ''}">${l}${k === 'validade' && (v.vencidos + v.a_vencer) ? ` <span class="com-pend">${v.vencidos + v.a_vencer}</span>` : ''}</button>`).join('')}</nav><div id="eaBody"></div>`;
    sub(st.sub);
  }
  function sub(k) {
    st.sub = k;
    $$('#eaSubs [data-ea-sub]').forEach((b) => b.classList.toggle('active', b.dataset.eaSub === k));
    ({ abc: renderAbc, validade: renderValidade, series: renderSeries, etiquetas: renderEtiquetas, custo: renderCusto }[k] || renderAbc)($('#eaBody'));
  }

  // ------------------------------------------------------------------ curva ABC e agenda
  async function renderAbc(body) {
    const { brl, qt } = X();
    let c; let ag;
    try { [c, ag] = await Promise.all([api('/api/compras/abc'), api('/api/compras/abc/agenda')]); } catch (err) { body.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
    const s = c.settings;
    const fq = (k) => (s[`freq_${k.toLowerCase()}_days`] ? `a cada ${s[`freq_${k.toLowerCase()}_days`]} dias` : '<span class="muted">sem frequência</span>');
    body.innerHTML = `
      <div class="pt-cards">${['A', 'B', 'C'].map((k) => `<div class="pt-card"><b>${c.resumo[k].itens}</b><span>Classe ${k} · ${brl(c.resumo[k].valor_cents)} consumidos · ${fq(k)}</span></div>`).join('')}</div>
      <p class="small-note">Valor de consumo (saídas − devoluções) desde ${esc(c.desde.split('-').reverse().join('/'))} (${s.window_days} dias). A = até ${s.pct_a}% do valor acumulado, B = até ${s.pct_b}%, C = o resto e os sem consumo.</p>
      ${ag.aviso ? `<p class="fr-al fr-al-soon">${esc(ag.aviso)}</p>` : ''}
      ${st.meta.can_adjust ? `<details class="fr-box"><summary>⚙️ Configurar curva e frequências</summary><form class="pt-new rep-filters" id="eaCfg">
        <label>Janela (dias) <input name="window_days" inputmode="numeric" style="width:70px" value="${s.window_days}" /></label>
        <label>Limite A (%) <input name="pct_a" inputmode="numeric" style="width:60px" value="${s.pct_a}" /></label>
        <label>Limite B (%) <input name="pct_b" inputmode="numeric" style="width:60px" value="${s.pct_b}" /></label>
        <label>Contar A a cada (dias) <input name="freq_a_days" inputmode="numeric" style="width:70px" value="${s.freq_a_days ?? ''}" /></label>
        <label>B a cada <input name="freq_b_days" inputmode="numeric" style="width:70px" value="${s.freq_b_days ?? ''}" /></label>
        <label>C a cada <input name="freq_c_days" inputmode="numeric" style="width:70px" value="${s.freq_c_days ?? ''}" /></label>
        <label>Alerta de validade (dias) <input name="expiry_alert_days" inputmode="numeric" style="width:60px" value="${s.expiry_alert_days}" /></label>
        <button class="btn primary">Salvar</button></form><p class="muted small-note">Frequência vazia = a classe não entra na agenda. A empresa define os números (não há valor pronto).</p></details>` : ''}
      <h4 class="dash-h">🗓️ Agenda de contagens (${ag.total} item(ns) a contar)</h4>
      ${ag.locations.map((l) => `<div class="fr-box"><b>${esc(l.location_name)}</b> · A ${l.por_classe.A} · B ${l.por_classe.B} · C ${l.por_classe.C}${l.open_count ? ` · <span class="fr-al fr-al-info">inventário ${esc(l.open_count)} em andamento</span>` : ''}
        ${l.items.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Classe</th><th>Item</th><th>Saldo</th><th>Última contagem</th><th>Atraso</th></tr>${l.items.map((i) => `<tr><td><span class="fr-al ${CLS[i.class]}">${i.class}</span></td><td><b>${esc(i.code)}</b> ${esc(i.description)}</td><td>${qt(i.qty)} ${esc(i.unit)}</td><td>${i.last_count ? esc(i.last_count.split('-').reverse().join('/')) : 'nunca'}</td><td>${i.overdue_days != null ? `${i.overdue_days} dia(s)` : '—'}</td></tr>`).join('')}</table></div>
          ${ag.can_open && !l.open_count ? `<p class="row wrap" style="gap:6px">${['A', 'B', 'C'].filter((k) => l.por_classe[k]).map((k) => `<button type="button" class="btn small" data-ea-abrir="${l.location_id}" data-cls="${k}">📋 Abrir inventário da classe ${k}</button>`).join('')} <button type="button" class="btn small primary" data-ea-abrir="${l.location_id}" data-cls="">📋 Abrir com todos</button> <label class="check"><input type="checkbox" data-ea-cego="${l.location_id}" /> às cegas</label></p>` : ''}`
          : '<p class="muted">Nada a contar agora.</p>'}</div>`).join('') || '<p class="muted">Nenhum local de estoque.</p>'}
      <p class="muted small-note">Abrir cria o inventário (aba 📋 Inventário) só com esses itens. <b>Nada é ajustado aqui:</b> o estoque só muda quando uma pessoa com "Ajusta estoque" aprova o inventário.</p>
      <h4 class="dash-h">📊 Curva ABC</h4>
      <div class="table-wrap"><table class="table com-table"><tr><th>Classe</th><th>Item</th><th>Consumo</th><th>Valor</th><th>Participação</th><th>Acumulado</th></tr>
      ${c.list.map((i) => `<tr><td><span class="fr-al ${CLS[i.class]}">${i.class}</span></td><td><b>${esc(i.code)}</b> ${esc(i.description)}</td><td>${qt(i.qty)} ${esc(i.unit)}</td><td>${brl(i.value_cents)}</td><td>${String(i.share_pct).replace('.', ',')}%</td><td>${String(i.cum_pct).replace('.', ',')}%</td></tr>`).join('')}</table></div>`;
    const f = $('#eaCfg');
    if (f) f.onsubmit = async (e) => { e.preventDefault(); try { await api('/api/compras/abc/config', { method: 'PUT', body: Object.fromEntries(new FormData(f)) }); toast('Configuração salva'); renderAbc(body); } catch (err) { fail(err); } };
    body.onclick = async (e) => {
      const b = e.target.closest('[data-ea-abrir]'); if (!b) return;
      const loc = b.dataset.eaAbrir; const blind = $(`[data-ea-cego="${loc}"]`)?.checked;
      if (!await dsSure(`Abrir o inventário ${b.dataset.cls ? `da classe ${b.dataset.cls}` : 'com todos os itens da agenda'} deste local?`)) return;
      try { const inv = await api('/api/compras/abc/agenda/inventario', { method: 'POST', body: { location_id: loc, abc_class: b.dataset.cls, blind } }); toast(`Inventário ${inv.code} aberto`); window.openCompras?.('ceInv'); } catch (err) { fail(err); }
    };
  }

  // ------------------------------------------------------------------ validade
  async function renderValidade(body, dias = '') {
    const { brl, qt } = X();
    let r;
    try { r = await api(`/api/compras/validade${dias !== '' ? `?dias=${encodeURIComponent(dias)}` : ''}`); } catch (err) { body.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
    body.innerHTML = `<div class="rep-filters"><label>Vencendo em até (dias) <input id="eaDias" inputmode="numeric" style="width:70px" value="${r.dias}" /></label></div>
      <p>${r.vencidos} lote(s) vencido(s) · ${r.a_vencer} a vencer · ${brl(r.valor_cents)}</p>
      ${r.list.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Validade</th><th>Item</th><th>Lote</th><th>Local</th><th>Saldo</th><th>Valor</th></tr>${r.list.map((l) => `<tr><td><span class="fr-al ${l.expired ? 'fr-al-late' : 'fr-al-soon'}">${esc(l.expiry.split('-').reverse().join('/'))}${l.expired ? ' · vencido' : ` · ${l.days_left} dia(s)`}</span></td>
        <td><b>${esc(l.code)}</b> ${esc(l.description)}</td><td>${esc(l.lot)}</td><td>${esc(l.location_name)}</td><td>${qt(l.qty)} ${esc(l.unit)}</td><td>${brl(l.value_cents)}</td></tr>`).join('')}</table></div>` : '<p class="muted">✅ Nenhum lote vencido ou a vencer nesse prazo.</p>'}
      <p class="muted small-note">Saída de lote vencido só com autorização de quem tem "Ajusta estoque" (fica na auditoria). Na saída, use primeiro o lote que vence antes.</p>`;
    $('#eaDias').onchange = (e) => renderValidade(body, e.target.value);
  }

  // ------------------------------------------------------------------ séries
  function renderSeries(body) {
    body.innerHTML = `<form class="rep-filters" id="eaSerQ"><label>Número de série <input name="q" maxlength="60" placeholder="ex.: ABC123" /></label><button class="btn primary">🔎 Rastrear</button></form><div id="eaSerList"></div>`;
    $('#eaSerQ').onsubmit = async (e) => {
      e.preventDefault();
      const { brDate } = X();
      try {
        const r = await api(`/api/compras/series?q=${encodeURIComponent(e.target.q.value)}`);
        $('#eaSerList').innerHTML = r.list.length ? r.list.map((s) => `<div class="fr-box"><b>${esc(s.serial)}</b> · ${esc(s.code)} ${esc(s.description)} · <span class="fr-al">${esc(s.status_label)}</span>${s.plate ? ` · 🚗 ${esc(s.plate)}` : ''}${s.wo_code ? ` · 🔧 ${esc(s.wo_code)}` : ''}${s.location_name ? ` · ${esc(s.location_name)}` : ''}
          <table class="table com-table"><tr><th>Data</th><th>Movimento</th><th>Local</th><th>Destino</th><th>Quem</th></tr>${s.history.map((h) => `<tr><td>${brDate(h.date)}</td><td>${esc(h.kind)}${h.lot ? ` · lote ${esc(h.lot)}` : ''}</td><td>${esc(h.location_name)}</td><td>${[h.plate ? `🚗 ${esc(h.plate)}` : '', h.wo_code ? `🔧 ${esc(h.wo_code)}` : '', esc(h.reason || '')].filter(Boolean).join(' · ')}</td><td><small>${esc(h.user_name || '')}</small></td></tr>`).join('')}</table></div>`).join('') : '<p class="muted">Nenhuma série encontrada.</p>';
      } catch (err) { $('#eaSerList').innerHTML = `<p class="error">${esc(err.message)}</p>`; }
    };
  }

  // ------------------------------------------------------------------ etiquetas
  async function renderEtiquetas(body) {
    let items = [];
    try { ({ list: items } = await api('/api/compras/itens')); } catch (err) { body.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
    body.innerHTML = `<form class="pt-new" id="eaLab"><div class="rep-filters">
        <label>Tipo <select name="tipo"><option value="barras">Código de barras (Code128)</option><option value="qr">QR</option></select></label>
        <label>Cópias de cada <input name="copias" inputmode="numeric" style="width:60px" value="1" /></label>
        <label>Lote (opcional) <input name="lote" maxlength="40" style="width:100px" /></label>
        <label>Validade (opcional) <input type="date" name="validade" /></label>
        <button class="btn primary">🖨️ Gerar etiquetas</button></div>
      <div class="table-wrap" style="max-height:320px;overflow:auto"><table class="table com-table"><tr><th></th><th>Código</th><th>Descrição</th><th>Código de barras</th></tr>
      ${items.map((i) => `<tr><td><input type="checkbox" name="id" value="${i.id}" /></td><td><b>${esc(i.code)}</b></td><td>${esc(i.description)}</td><td>${esc(i.barcode || i.code)}</td></tr>`).join('')}</table></div></form>
      <p class="muted small-note">O código de barras é gerado no próprio sistema (Code128). Sem código de barras próprio no item, vale o código do item.</p>`;
    $('#eaLab').onsubmit = (e) => {
      e.preventDefault();
      const f = e.target; const ids = $$('input[name="id"]:checked', f).map((x) => x.value);
      if (!ids.length) return dsWarn('Escolha ao menos um item');
      const q = new URLSearchParams({ ids: ids.join(','), tipo: f.tipo.value, copias: f.copias.value, lote: f.lote.value, validade: f.validade.value });
      window.open(`/api/compras/etiquetas?${q}`, '_blank', 'noopener');
    };
  }

  // ------------------------------------------------------------------ custo por local
  async function renderCusto(body) {
    let o;
    try { o = await api('/api/compras/opcoes-estoque'); } catch (err) { body.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
    body.innerHTML = `<p>Custo médio por local: <b>${o.custo_por_local ? 'LIGADO' : 'desligado'}</b> ${o.can_change ? `<button type="button" class="btn small${o.custo_por_local ? ' danger' : ' primary'}" id="eaLc">${o.custo_por_local ? 'Desligar' : 'Ligar'}</button>` : '<small class="muted">(só quem tem "Ajusta estoque" muda)</small>'}</p>
      <p class="muted small-note">Desligado (padrão): cada item tem um custo médio só, como sempre. Ligado: cada local tem o seu custo médio — a entrada recalcula o do local, a saída e o ajuste usam o do local e a transferência leva o custo da origem. Ao ligar, cada local começa com o custo médio atual do item. Decisão da empresa (fica na auditoria).</p>`;
    const b = $('#eaLc');
    if (b) b.onclick = async () => {
      if (!await dsSure(`${o.custo_por_local ? 'Desligar' : 'LIGAR'} o custo médio por local?`)) return;
      try { await api('/api/compras/opcoes-estoque/custo-por-local', { method: 'PUT', body: { on: !o.custo_por_local } }); toast('Opção salva'); renderCusto(body); } catch (err) { fail(err); }
    };
  }

  // ------------------------------------------------------------------ bloco no detalhe do item
  async function itemBox(i, box) {
    if (!box) return;
    const { brl, qt } = X();
    try {
      const tracked = i.track_lot || i.track_expiry || i.track_serial;
      const [lots, costs] = await Promise.all([tracked ? api(`/api/compras/itens/${i.id}/lotes`) : null, api(`/api/compras/itens/${i.id}/custos-locais`)]);
      let h = '';
      if (lots) {
        h += `<h4 class="dash-h">🏷️ Rastreio: ${[i.track_lot ? 'lote' : '', i.track_expiry ? 'validade' : '', i.track_serial ? 'nº de série' : ''].filter(Boolean).join(', ')}</h4>`;
        if (i.track_lot) h += lots.lots.length ? `<table class="table com-table"><tr><th>Lote</th><th>Validade</th><th>Local</th><th>Saldo</th></tr>${lots.lots.map((l) => `<tr><td><b>${esc(l.lot)}</b></td><td>${l.expiry ? `<span class="fr-al ${l.expired ? 'fr-al-late' : l.days_left <= 30 ? 'fr-al-soon' : ''}">${esc(l.expiry.split('-').reverse().join('/'))}</span>` : '—'}</td><td>${esc(l.location_name)}</td><td>${qt(l.qty)} ${esc(i.unit)}</td></tr>`).join('')}</table>
          <datalist id="ceLotList">${lots.lots.map((l) => `<option value="${esc(l.lot)}">${esc(l.location_name)} · ${qt(l.qty)}${l.expiry ? ` · val. ${esc(l.expiry.split('-').reverse().join('/'))}` : ''}</option>`).join('')}</datalist>` : '<p class="muted">Nenhum lote com saldo.</p>';
        if (lots.sem_lote.length) h += `<p class="fr-al fr-al-soon">Saldo sem lote: ${lots.sem_lote.map((x) => `${esc(x.location_name)} ${qt(x.qty)}`).join(' · ')} (entrou sem informar o lote; sai sem escolher lote)</p>`;
        if (i.track_serial) h += `<p><b>Séries no estoque:</b> ${lots.serials.length ? lots.serials.map((x) => `${esc(x.serial)} <small class="muted">(${esc(x.location_name || '')})</small>`).join(', ') : '<span class="muted">nenhuma</span>'}</p>`;
        if (lots.sem_serie.length) h += `<p class="fr-al fr-al-soon">Saldo sem série: ${lots.sem_serie.map((x) => `${esc(x.location_name)} ${qt(x.qty)}`).join(' · ')}</p>`;
      }
      if (costs?.on && costs.list.length) h += `<h4 class="dash-h">💲 Custo médio por local</h4><table class="table com-table"><tr><th>Local</th><th>Saldo</th><th>Custo médio</th><th>Valor</th></tr>${costs.list.map((l) => `<tr><td>${esc(l.location_name)}</td><td>${qt(l.qty)}</td><td>${brl(l.avg_cost_cents)}</td><td>${brl(l.value_cents)}</td></tr>`).join('')}</table>`;
      box.innerHTML = h;
    } catch (err) { box.innerHTML = `<p class="error">${esc(err.message)}</p>`; }
  }

  document.addEventListener('click', (e) => { const b = e.target.closest('[data-ea-sub]'); if (b) sub(b.dataset.eaSub); });
  window.stockAdvUi = { render, itemBox };
})();
