// Financeiro › Cenários, Regras de conciliação, Rateio e Cartões corporativos (SAL FINANCE rodada 2, migração 103).
// Abas acrescentadas dentro do 💰 Financeiro (#finDlg). Usa os utilitários globais de app.js: $, api, esc, toast.
// Documentação: docs/FIN-GESTAO.md
(() => {
  const tabs = document.getElementById('finTabs');
  const dlg = document.getElementById('finDlg');
  if (!tabs || !dlg) return;
  const fg = { meta: null, cats: [], accounts: [], horizonte: '13s' };
  const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const short = (c) => { const v = c / 100; const a = Math.abs(v); return a >= 1e6 ? `${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi` : a >= 1e3 ? `${(v / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : v.toLocaleString('pt-BR', { maximumFractionDigits: 0 }); };
  const sign = (c) => `<span class="${c < 0 ? 'cx-neg' : 'cx-pos'}">${brl(c)}</span>`;
  const fail = (err) => dsToast(err.message, 'danger');
  const PANES = { fgCen: '🎯 Cenários', fgReg: '🤖 Regras de conciliação', fgRat: '✂️ Rateio', fgCart: '💳 Cartões corporativos' };
  for (const [id, label] of Object.entries(PANES)) {
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.fpane = id; b.textContent = label;
    tabs.appendChild(b);
    const p = document.createElement('div');
    p.id = id; p.className = 'fin-pane com-pane hidden';
    dlg.appendChild(p);
  }
  const catOpts = (cur) => `<option value="">— sem categoria —</option>${fg.cats.map((c) => `<option value="${c.id}"${Number(cur) === c.id ? ' selected' : ''}>${esc(`${c.kind === 'receita' ? '＋' : '－'} ${c.label}`)}</option>`).join('')}`;
  const ccOpts = (cur, empty = '— sem centro —') => `<option value="">${esc(empty)}</option>${(fg.meta?.cost_centers || []).map((c) => `<option value="${esc(c.code)}"${cur === c.code ? ' selected' : ''}>${esc(`${c.code} — ${c.name}`)}</option>`).join('')}`;
  const accOpts = (cur, empty) => `${empty ? `<option value="">${esc(empty)}</option>` : ''}${fg.accounts.map((a) => `<option value="${a.id}"${Number(cur) === a.id ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}`;

  async function onPane(id) {
    if (!PANES[id]) return;
    try {
      if (!fg.meta) fg.meta = await api('/api/financas/meta');
      const [c, a] = await Promise.all([api('/api/caixa/categorias'), api('/api/caixa/contas')]);
      fg.cats = c.list; fg.accounts = a.list;
    } catch (err) { dsError($(`#${id}`), err); return; }
    ({ fgCen: renderCen, fgReg: renderReg, fgRat: renderRat, fgCart: renderCart })[id]();
  }
  const prev = window.cxOnPane;
  window.cxOnPane = (id) => (PANES[id] ? onPane(id) : prev?.(id));

  // =================================================================== 🎯 Cenários
  function chart(f) {
    const W = 760, H = 220, P = 34;
    const all = f.cenarios.flatMap((c) => c.series.map((s) => s.saldo_final_cents)).concat([f.saldo_atual_cents, 0]);
    const max = Math.max(...all), min = Math.min(...all), span = max - min || 1;
    const n = f.cenarios[0].series.length;
    const x = (i) => P + (i * (W - 2 * P)) / Math.max(1, n);
    const y = (v) => H - P - ((v - min) / span) * (H - 2 * P);
    const colors = { base: '#2563eb', otimista: '#16a34a', pessimista: '#dc2626' };
    const lines = f.cenarios.map((c) => `<polyline fill="none" stroke="${colors[c.key]}" stroke-width="2.5" points="${[f.saldo_atual_cents, ...c.series.map((s) => s.saldo_final_cents)].map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}"><title>${esc(c.label)}</title></polyline>`).join('');
    return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;max-width:${W}px" role="img" aria-label="Saldo projetado por cenário">
      <line x1="${P}" x2="${W - P}" y1="${y(0)}" y2="${y(0)}" stroke="#999" stroke-dasharray="4 4" />${lines}
      <text x="2" y="${y(max) + 4}" font-size="10" fill="currentColor">${esc(short(max))}</text><text x="2" y="${y(min) + 4}" font-size="10" fill="currentColor">${esc(short(min))}</text>
      ${f.cenarios[0].series.map((s, i) => (i % Math.ceil(n / 7) === 0 ? `<text x="${x(i + 1)}" y="${H - 8}" font-size="10" text-anchor="middle" fill="currentColor">${esc(s.label)}</text>` : '')).join('')}
    </svg><p class="small-note">${f.cenarios.map((c) => `<span style="color:${colors[c.key]}">━</span> ${esc(c.label)}`).join(' &nbsp; ')}</p>`;
  }
  async function renderCen() {
    const el = $('#fgCen');
    el.innerHTML = '<p class="muted">Carregando…</p>';
    let prem, f;
    try { [prem, f] = await Promise.all([api('/api/financas/cenarios'), api(`/api/financas/cenarios/fluxo?horizonte=${fg.horizonte}`)]); } catch (err) { dsError(el, err); return; }
    const can = fg.meta.can_edit && !fg.meta.restricted;
    const inp = (s, k, step = '0.01') => `<input type="number" step="${step}" name="${s.key}.${k}" value="${s[k] ?? 0}" ${can ? '' : 'disabled'} style="width:90px" />`;
    el.innerHTML = `
      <p class="muted small-note">Mesma base do <b>📈 Fluxo de caixa</b> (saldo das contas, cobranças e pagamentos em aberto, movimentações futuras), com premissas por cenário. Nada vem pré-preenchido: as premissas são da empresa. Pagamentos vencidos entram no primeiro dia.</p>
      <div class="ds-toolbar"><label>Horizonte <select id="fgHz"><option value="13s">13 semanas (semanal)</option><option value="12m">12 meses (mensal)</option></select></label>
        <button type="button" class="btn" id="fgHist">📊 Sugerir o cenário base pelo histórico</button></div>
      <div id="fgHistOut"></div>
      <form id="fgPrem"><div class="ds-table-wrap"><table class="ds-table">
        <tr><th>Cenário</th><th>Inadimplência (% dos a vencer)</th><th>Atraso médio (dias)</th><th>Recuperação dos vencidos (%)</th><th>Ajuste dos pagamentos (%)</th><th>De onde vieram</th></tr>
        ${prem.list.map((s) => `<tr><td><b>${esc(s.label)}</b>${s.configurado ? '' : '<br><small class="muted">não configurado</small>'}</td><td>${inp(s, 'inad_pct')}</td><td>${inp(s, 'atraso_dias', '1')}</td><td>${inp(s, 'recup_pct')}</td><td>${inp(s, 'ajuste_pagar_pct')}</td>
          <td><input name="${s.key}.fonte" value="${esc(s.fonte || '')}" ${can ? '' : 'disabled'} placeholder="ex.: média 2026" /></td></tr>`).join('')}
      </table></div>${can ? '<div class="ds-form-actions"><button type="button" class="btn" id="fgSim">🔎 Simular sem gravar</button> <button class="btn primary">💾 Gravar premissas</button></div>' : ''}</form>
      <div id="fgOut"></div>`;
    $('#fgHz').value = fg.horizonte;
    $('#fgHz').onchange = () => { fg.horizonte = $('#fgHz').value; renderCen(); };
    const read = () => prem.list.map((s) => Object.fromEntries([['key', s.key], ...['inad_pct', 'atraso_dias', 'recup_pct', 'ajuste_pagar_pct', 'fonte'].map((k) => [k, $(`#fgPrem [name="${s.key}.${k}"]`).value])]));
    $('#fgPrem').onsubmit = async (e) => { e.preventDefault(); try { await api('/api/financas/cenarios', { method: 'PUT', body: { cenarios: read() } }); dsToast('Premissas gravadas'); renderCen(); } catch (err) { fail(err); } };
    $('#fgSim')?.addEventListener('click', async () => { try { out(await api(`/api/financas/cenarios/simular?horizonte=${fg.horizonte}`, { method: 'POST', body: { cenarios: read() } }), true); } catch (err) { fail(err); } });
    $('#fgHist').onclick = async () => {
      try {
        const h = await api('/api/financas/cenarios/historico');
        $('#fgHistOut').innerHTML = `<div class="ds-card fin-card"><p>${esc(h.nota)}</p><p class="muted">Cobranças vencidas de ${brDate(h.periodo.de)} a ${brDate(h.periodo.ate)}: ${h.cobrancas} (${brl(h.valor_cents)}), ainda em aberto ${brl(h.em_aberto_cents)}.
          ${h.inad_pct != null ? `Inadimplência observada: <b>${String(h.inad_pct).replace('.', ',')}%</b>.` : ''} ${h.atraso_dias != null ? `Atraso médio das pagas: <b>${h.atraso_dias} dia(s)</b>.` : ''}</p>
          ${h.suficiente && can ? '<button type="button" class="btn small" id="fgHistUse">Usar no cenário base (depois grave)</button>' : ''}</div>`;
        $('#fgHistUse')?.addEventListener('click', () => { $('#fgPrem [name="base.inad_pct"]').value = h.inad_pct ?? 0; $('#fgPrem [name="base.atraso_dias"]').value = h.atraso_dias ?? 0; $('#fgPrem [name="base.fonte"]').value = `Histórico ${brDate(h.periodo.de)}–${brDate(h.periodo.ate)}`; });
      } catch (err) { fail(err); }
    };
    function out(x, sim = false) {
      $('#fgOut').innerHTML = `${sim ? '<p class="muted"><b>Simulação</b> (nada foi gravado).</p>' : ''}
        <div class="ds-kpis">${x.cenarios.map((c) => `<div class="ds-kpi ${c.resumo.negativo ? 'fin-kpi-alert' : ''}"><span class="ds-kpi-label">${esc(c.label)}: saldo em ${brDate(x.ate)}</span><strong class="ds-kpi-value ds-num">${brl(c.resumo.saldo_final_cents)}</strong><span class="ds-kpi-delta">
          menor ${brl(c.resumo.menor_saldo_cents)} em ${brDate(c.resumo.menor_saldo_data)}${c.resumo.negativo ? `<br>⚠️ negativo em ${brDate(c.resumo.negativo.data)}` : ''}</span></div>`).join('')}</div>
        ${chart(x)}
        <div class="ds-table-wrap"><table class="ds-table"><tr><th>Período</th>${x.cenarios.map((c) => `<th>${esc(c.label)}: entradas</th><th>saídas</th><th>saldo</th>`).join('')}</tr>
          ${x.cenarios[0].series.map((s, i) => `<tr><td>${esc(s.label)}</td>${x.cenarios.map((c) => `<td class="ds-num">${brl(c.series[i].entradas_cents)}</td><td class="ds-num">${brl(c.series[i].saidas_cents)}</td><td class="ds-num">${sign(c.series[i].saldo_final_cents)}</td>`).join('')}</tr>`).join('')}
        </table></div>
        <p class="muted small-note">${x.cenarios.map((c) => `${esc(c.label)}: perda por inadimplência ${brl(c.resumo.perda_inadimplencia_cents)}, vencidos não recuperados ${brl(c.resumo.vencidos_nao_recuperados_cents)}, fora do horizonte ${brl(c.resumo.fora_do_horizonte_cents)}`).join(' · ')}</p>
        <p class="muted small-note">${x.notas.map(esc).join(' ')}</p>`;
    }
    out(f);
  }

  // =================================================================== 🤖 Regras de conciliação
  async function renderReg() {
    const el = $('#fgReg');
    el.innerHTML = '<p class="muted">Carregando…</p>';
    let rules, sug;
    try { [rules, sug] = await Promise.all([api('/api/financas/regras?todas=1'), api('/api/financas/regras/sugestoes')]); } catch (err) { dsError(el, err); return; }
    const can = fg.meta.can_edit;
    const manage = can && !fg.meta.restricted;
    el.innerHTML = `
      <p class="muted small-note">"Se o texto do extrato contém…" → categoria, centro de custo, contraparte e descrição. A regra só <b>sugere</b>: cada linha é confirmada por uma pessoa (uma a uma ou marcando as linhas). A tolerância de valor vale contra cobranças/pagamentos em aberto da contraparte — a baixa registra o valor do extrato.</p>
      ${manage ? '<button type="button" class="btn primary" id="fgRegNew">➕ Nova regra</button>' : ''}
      <div id="fgRegForm"></div>
      <div class="ds-table-wrap"><table class="ds-table"><tr><th>Regra</th><th>Texto</th><th>Sentido / conta / valor</th><th>Sugere</th><th>Tolerância</th><th>Usos</th><th></th></tr>
        ${rules.list.map((r) => `<tr class="${r.active ? '' : 'muted'}"><td><b>${esc(r.name)}</b>${r.active ? '' : ' <small>(inativa)</small>'}</td><td><code>${esc(r.pattern)}</code></td>
          <td>${esc(r.direction_label)}${r.account_name ? `<br><small>${esc(r.account_name)}</small>` : ''}${r.min_cents != null || r.max_cents != null ? `<br><small>${r.min_cents != null ? brl(r.min_cents) : '…'} a ${r.max_cents != null ? brl(r.max_cents) : '…'}</small>` : ''}</td>
          <td>${[r.category_label, r.cost_center, r.counterparty_name || r.counterparty_doc, r.description].filter(Boolean).map(esc).join('<br>')}</td>
          <td>${r.valor_tol_cents ? `±${brl(r.valor_tol_cents)}` : '—'} · ${r.dias_tol ? `±${r.dias_tol} d` : '—'}</td><td>${r.hits}</td>
          <td>${manage ? `<button class="btn small" data-rule="${r.id}">✏️</button> <button class="btn small" data-rtoggle="${r.id}" data-on="${r.active ? 0 : 1}">${r.active ? '⏸' : '▶'}</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nenhuma regra.</td></tr>'}
      </table></div>
      <h4 style="margin:14px 0 6px">Linhas do extrato a conciliar com sugestão das regras (${sug.com_sugestao} de ${sug.list.length})</h4>
      ${can ? '<div class="row" style="gap:6px;margin-bottom:6px"><button type="button" class="btn" id="fgLote">✅ Confirmar as marcadas</button></div>' : ''}
      <div class="ds-table-wrap"><table class="ds-table"><tr><th></th><th>Data</th><th>Conta</th><th>Extrato</th><th class="ds-num">Valor</th><th>Sugestões das regras</th></tr>
        ${sug.list.filter((l) => l.regras.length).map((l) => `<tr><td>${can && l.regras.some((s) => s.type === 'regra') ? `<input type="checkbox" data-lote="${l.id}" data-rule="${l.regras.find((s) => s.type === 'regra').rule_id}" />` : ''}</td>
          <td>${brDate(l.date)}</td><td>${esc(l.account_name)}</td><td>${esc(l.description || '')}</td><td class="ds-num">${sign(l.amount_cents)}</td>
          <td>${l.regras.map((s) => `<div style="margin-bottom:4px"><small class="muted">${esc(s.rule_name)}:</small> ${s.type === 'regra' ? `lançar como <b>${esc(s.category_label || 'sem categoria')}</b>${s.cost_center ? ` · ${esc(s.cost_center)}` : ''}`
            : s.type === 'lancamento' ? `baixar <b>${esc(s.description)}</b> (${brl(s.amount_cents)}, venc. ${brDate(s.date)}${s.diferenca_cents ? `, diferença ${brl(s.diferenca_cents)}` : ''})` : `conciliar com <b>${esc(s.description)}</b> (${brDate(s.date)})`}
            ${can ? ` <button class="btn small" data-apply="${l.id}" data-r="${s.rule_id}" data-t="${s.type}" data-i="${s.id || ''}">Confirmar</button>` : ''}</div>`).join('')}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nenhuma linha pendente bate com as regras.</td></tr>'}
      </table></div>`;
    $('#fgRegNew')?.addEventListener('click', () => ruleForm());
    el.querySelectorAll('[data-rule]').forEach((b) => b.tagName === 'BUTTON' && b.addEventListener('click', () => ruleForm(rules.list.find((r) => r.id === Number(b.dataset.rule)))));
    el.querySelectorAll('[data-rtoggle]').forEach((b) => b.addEventListener('click', async () => { try { await api(`/api/financas/regras/${b.dataset.rtoggle}`, { method: 'PUT', body: { active: b.dataset.on } }); renderReg(); } catch (err) { fail(err); } }));
    el.querySelectorAll('[data-apply]').forEach((b) => b.addEventListener('click', async () => {
      try { await api(`/api/financas/regras/aplicar/${b.dataset.apply}`, { method: 'POST', body: { rule_id: Number(b.dataset.r), type: b.dataset.t, id: b.dataset.i ? Number(b.dataset.i) : undefined } }); dsToast('Linha conciliada'); renderReg(); } catch (err) { fail(err); }
    }));
    $('#fgLote')?.addEventListener('click', async () => {
      const items = [...el.querySelectorAll('[data-lote]:checked')].map((c) => ({ line_id: Number(c.dataset.lote), rule_id: Number(c.dataset.rule) }));
      if (!items.length) return dsToast('Marque as linhas que quer confirmar', 'warn');
      if (!(await dsConfirm({ titulo: 'Confirmar em lote', texto: `Confirmar ${items.length} linha(s) com a classificação sugerida pela regra?`, confirmar: 'Confirmar linhas' }))) return;
      try { const r = await api('/api/financas/regras/aplicar-lote', { method: 'POST', body: { items } }); dsToast(`${r.ok} conciliada(s)${r.falhas ? `, ${r.falhas} com erro` : ''}`); renderReg(); } catch (err) { fail(err); }
    });
  }
  function ruleForm(r = null) {
    const x = r || { direction: 'ambos', priority: 100 };
    $('#fgRegForm').innerHTML = `<form class="ds-card fin-card" id="fgRuleF"><h4>${r ? 'Editar regra' : 'Nova regra'}</h4><div class="ds-form">
      <label>Nome <input name="name" value="${esc(x.name || '')}" /></label>
      <label>O texto do extrato contém * <input name="pattern" value="${esc(x.pattern || '')}" required placeholder="ex.: TARIFA, PIX RECEBIDO FULANO" /></label>
      <label>Sentido <select name="direction">${Object.entries(fg.meta.directions).map(([k, v]) => `<option value="${k}"${x.direction === k ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
      <label>Só na conta <select name="account_id">${accOpts(x.account_id, 'Qualquer conta')}</select></label>
      <label>Valor de <input name="min" value="${x.min_cents != null ? (x.min_cents / 100).toFixed(2).replace('.', ',') : ''}" /></label>
      <label>até <input name="max" value="${x.max_cents != null ? (x.max_cents / 100).toFixed(2).replace('.', ',') : ''}" /></label>
      <label>Categoria <select name="category_id">${catOpts(x.category_id)}</select></label>
      <label>Centro de custo <select name="cost_center">${ccOpts(x.cost_center)}</select></label>
      <label>Contraparte: CPF/CNPJ <input name="counterparty_doc" value="${esc(x.counterparty_doc || '')}" /></label>
      <label>ou nome <input name="counterparty_name" value="${esc(x.counterparty_name || '')}" /></label>
      <label class="ds-full">Descrição do lançamento <input name="description" value="${esc(x.description || '')}" placeholder="vazio = a do extrato" /></label>
      <label>Tolerância de valor (R$) <input name="valor_tol" value="${x.valor_tol_cents ? (x.valor_tol_cents / 100).toFixed(2).replace('.', ',') : ''}" /></label>
      <label>Tolerância de data (dias) <input type="number" min="0" max="30" name="dias_tol" value="${x.dias_tol || 0}" /></label>
      <label>Prioridade <input type="number" min="1" max="999" name="priority" value="${x.priority || 100}" /></label>
    </div><div class="ds-form-actions"><button class="btn primary">Salvar</button> <button type="button" class="btn" id="fgRuleX">Cancelar</button></div></form>`;
    $('#fgRuleX').onclick = () => { $('#fgRegForm').innerHTML = ''; };
    $('#fgRuleF').onsubmit = async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target));
      try { await api(r ? `/api/financas/regras/${r.id}` : '/api/financas/regras', { method: r ? 'PUT' : 'POST', body }); dsToast('Regra salva'); renderReg(); } catch (err) { fail(err); }
    };
  }

  // =================================================================== ✂️ Rateio
  async function renderRat() {
    const el = $('#fgRat');
    const f = fg.ratF || { situacao: '' };
    el.innerHTML = '<p class="muted">Carregando…</p>';
    let d;
    try { d = await api(`/api/financas/rateio?${new URLSearchParams({ situacao: f.situacao || '', from: f.from || '', to: f.to || '', account_id: f.account_id || '', q: f.q || '' })}`); } catch (err) { dsError(el, err); return; }
    el.innerHTML = `
      <p class="muted small-note">Divida uma entrada/saída entre vários <b>centros de custo</b> (cadastrados em 📊 Orçamento e BI), por percentual ou por valor — a soma é conferida. O Orçado × realizado e os relatórios usam as partes no lugar do valor inteiro (nada conta em dobro); o estorno anula parte por parte.</p>
      <div class="ds-toolbar"><label>De <input type="date" id="fgRatFrom" value="${d.from}" /></label><label>Até <input type="date" id="fgRatTo" value="${d.to}" /></label>
        <label>Conta <select id="fgRatAcc">${accOpts(f.account_id, 'Todas')}</select></label>
        <label>Situação <select id="fgRatSit"><option value="">Todas</option><option value="sem">Sem rateio</option><option value="rateadas">Rateadas</option></select></label>
        <label>Procurar <input type="search" id="fgRatQ" value="${esc(f.q || '')}" /></label></div>
      <div id="fgRatForm"></div>
      <div class="ds-table-wrap"><table class="ds-table"><tr><th>Data</th><th>Conta</th><th>Descrição</th><th>Categoria</th><th class="ds-num">Valor</th><th>Centro de custo / rateio</th><th></th></tr>
        ${d.list.map((m) => `<tr><td>${brDate(m.date)}</td><td>${esc(m.account_name)}</td><td>${esc(m.description)}${m.estornado ? ' <small class="muted">(estornada)</small>' : ''}</td><td>${esc(m.category_label || '—')}</td><td class="ds-num">${sign(m.amount_cents)}</td>
          <td>${m.rateado ? `✂️ ${esc(m.rateio)}${m.rateio_origem !== 'manual' ? ` <small class="muted">(${m.rateio_origem === 'cartao' ? 'fatura do cartão' : 'despesa da equipe'})</small>` : ''}` : esc(m.cost_center || '—')}</td>
          <td>${fg.meta.can_edit && !m.estornado && (!m.rateado || m.rateio_origem === 'manual') ? `<button class="btn small" data-split="${m.id}">✂️</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nenhuma movimentação no período.</td></tr>'}
      </table></div>`;
    $('#fgRatSit').value = f.situacao || '';
    const upd = () => { fg.ratF = { from: $('#fgRatFrom').value, to: $('#fgRatTo').value, account_id: $('#fgRatAcc').value, situacao: $('#fgRatSit').value, q: $('#fgRatQ').value }; renderRat(); };
    for (const s of ['#fgRatFrom', '#fgRatTo', '#fgRatAcc', '#fgRatSit', '#fgRatQ']) $(s).onchange = upd;
    el.querySelectorAll('[data-split]').forEach((b) => b.addEventListener('click', () => splitForm(Number(b.dataset.split))));
  }
  async function splitForm(id) {
    let s;
    try { s = await api(`/api/financas/rateio/${id}`); } catch (err) { return fail(err); }
    const m = s.movement;
    const parts = s.parts.length ? s.parts : [{}, {}];
    const mode = s.parts[0]?.mode || 'pct';
    const row = (p = {}, i = 0) => `<div class="row" data-part style="gap:6px;margin-bottom:4px"><select name="cc">${ccOpts(p.cost_center, '— centro de custo —')}</select>
      <select name="cat">${catOpts(p.category_id)}</select><input name="v" style="width:110px" value="${mode === 'pct' ? (p.pct_bp != null ? String(p.pct_bp / 100).replace('.', ',') : '') : (p.amount_cents ? (Math.abs(p.amount_cents) / 100).toFixed(2).replace('.', ',') : '')}" placeholder="${mode === 'pct' ? '%' : 'R$'}" />
      <button type="button" class="btn small" data-del="${i}">✖</button></div>`;
    $('#fgRatForm').innerHTML = `<form class="ds-card fin-card" id="fgSplitF"><h4>✂️ Rateio: ${esc(m.description)} — ${brl(m.amount_cents)}</h4>
      <label>Por <select name="mode"><option value="pct">Percentual</option><option value="valor">Valor (R$)</option></select></label>
      <p class="muted small-note">Categoria vazia = a da movimentação. ${s.versoes_anteriores ? `Rateios anteriores guardados: ${s.versoes_anteriores}.` : ''}</p>
      <div id="fgParts">${parts.map(row).join('')}</div><p id="fgSum" class="muted"></p>
      <div class="ds-form-actions"><button type="button" class="btn" id="fgAddPart">➕ Parte</button> <button class="btn primary">💾 Salvar rateio</button>
        ${s.parts.length ? '<button type="button" class="btn" id="fgDelSplit">Remover rateio</button>' : ''} <button type="button" class="btn" id="fgSplitX">Fechar</button></div></form>`;
    const form = $('#fgSplitF');
    form.mode.value = mode;
    const total = () => { const vals = [...form.querySelectorAll('[data-part] [name="v"]')].map((i) => Number(String(i.value).replace(/\./g, '').replace(',', '.')) || 0); const t = vals.reduce((a, b) => a + b, 0);
      $('#fgSum').textContent = form.mode.value === 'pct' ? `Soma: ${t.toLocaleString('pt-BR')}% (precisa dar 100%)` : `Soma: ${brl(Math.round(t * 100))} de ${brl(Math.abs(m.amount_cents))}`; };
    form.addEventListener('input', total); total();
    form.mode.onchange = () => { form.querySelectorAll('[data-part] [name="v"]').forEach((i) => { i.value = ''; i.placeholder = form.mode.value === 'pct' ? '%' : 'R$'; }); total(); };
    $('#fgAddPart').onclick = () => { $('#fgParts').insertAdjacentHTML('beforeend', row({}, 99)); };
    $('#fgParts').addEventListener('click', (e) => { if (e.target.closest('[data-del]') && form.querySelectorAll('[data-part]').length > 2) { e.target.closest('[data-part]').remove(); total(); } });
    $('#fgSplitX').onclick = () => { $('#fgRatForm').innerHTML = ''; };
    $('#fgDelSplit')?.addEventListener('click', async () => { const reason = await dsPrompt({ titulo: 'Remover o rateio', rotulo: 'Motivo para remover o rateio', confirmar: 'Remover', perigo: true }); if (reason == null) return; try { await api(`/api/financas/rateio/${id}/remover`, { method: 'POST', body: { reason } }); dsToast('Rateio removido'); renderRat(); } catch (err) { fail(err); } });
    form.onsubmit = async (e) => {
      e.preventDefault();
      const md = form.mode.value;
      const ps = [...form.querySelectorAll('[data-part]')].map((d) => ({ cost_center: d.querySelector('[name="cc"]').value, category_id: d.querySelector('[name="cat"]').value, [md === 'pct' ? 'pct' : 'amount']: d.querySelector('[name="v"]').value }));
      try { await api(`/api/financas/rateio/${id}`, { method: 'PUT', body: { mode: md, parts: ps } }); dsToast('Rateio salvo'); renderRat(); } catch (err) { fail(err); }
    };
  }

  // =================================================================== 💳 Cartões corporativos
  async function renderCart() {
    const el = $('#fgCart');
    el.innerHTML = '<p class="muted">Carregando…</p>';
    let c, dm;
    try { [c, dm] = await Promise.all([api('/api/financas/cartoes?todos=1'), api('/api/financas/despesas/meta')]); } catch (err) { dsError(el, err); return; }
    fg.dm = dm;
    el.innerHTML = `
      <p class="muted small-note">Cadastro com limite e portador (só os 4 últimos dígitos). As despesas da fatura são lançadas (ou importadas do OFX/CSV do banco) com comprovante e <b>conferidas por outra pessoa</b>; o fechamento gera a <b>conta a pagar</b> no 📒 Lançamentos e a baixa com conta bancária já sai rateada por categoria/centro de custo. O portador lança e anexa pelo botão 🧾 Despesas.</p>
      ${dm.can_manage_cards ? '<button type="button" class="btn primary" id="fgCardNew">➕ Novo cartão</button>' : ''}
      <div id="fgCardForm"></div>
      <div class="ds-table-wrap"><table class="ds-table"><tr><th>Cartão</th><th>Portador</th><th class="ds-num">Limite</th><th class="ds-num">Usado</th><th>Fecha / vence</th><th>A conferir</th><th></th></tr>
        ${c.list.map((k) => `<tr class="${k.active ? '' : 'muted'}"><td><b>${esc(k.name)}</b>${k.last4 ? ` <small>•••• ${esc(k.last4)}</small>` : ''}${k.brand ? `<br><small>${esc(k.brand)}</small>` : ''}</td><td>${esc(k.holder || '—')}</td>
          <td class="ds-num">${brl(k.limit_cents)}</td><td>${k.acima_do_limite ? `<b class="cx-neg">${brl(k.usado_cents)}</b>` : brl(k.usado_cents)}</td><td>dia ${k.closing_day} / dia ${k.due_day}</td><td>${k.a_conferir || ''}</td>
          <td class="row"><button class="btn small" data-faturas="${k.id}">🧾 Faturas</button>${dm.can_manage_cards ? ` <button class="btn small" data-cedit="${k.id}">✏️</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nenhum cartão cadastrado.</td></tr>'}
      </table></div><div id="fgInv"></div>`;
    $('#fgCardNew')?.addEventListener('click', () => cardForm());
    el.querySelectorAll('[data-cedit]').forEach((b) => b.addEventListener('click', () => cardForm(c.list.find((k) => k.id === Number(b.dataset.cedit)))));
    el.querySelectorAll('[data-faturas]').forEach((b) => b.addEventListener('click', () => window.salCardInvoices('#fgInv', Number(b.dataset.faturas), dm, renderCart)));
  }
  function cardForm(k = null) {
    const x = k || {};
    $('#fgCardForm').innerHTML = `<form class="ds-card fin-card" id="fgCardF"><h4>${k ? 'Editar cartão' : 'Novo cartão'}</h4><div class="ds-form">
      <label>Nome * <input name="name" value="${esc(x.name || '')}" required /></label><label>Bandeira <input name="brand" value="${esc(x.brand || '')}" /></label>
      <label>4 últimos dígitos <input name="last4" maxlength="4" inputmode="numeric" value="${esc(x.last4 || '')}" /></label>
      <label>Portador <select name="holder_user_id"><option value="">—</option>${fg.dm.users.map((u) => `<option value="${u.id}"${x.holder_user_id === u.id ? ' selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>
      <label>Limite (R$) <input name="limit" value="${x.limit_cents ? (x.limit_cents / 100).toFixed(2).replace('.', ',') : ''}" /></label>
      <label>Dia do fechamento * <input type="number" min="1" max="31" name="closing_day" value="${x.closing_day || ''}" required /></label>
      <label>Dia do vencimento * <input type="number" min="1" max="31" name="due_day" value="${x.due_day || ''}" required /></label>
      <label>CNPJ do emissor <input name="issuer_doc" value="${esc(x.issuer_doc || '')}" /></label><label>Nome do emissor <input name="issuer_name" value="${esc(x.issuer_name || '')}" /></label>
      <label>Categoria padrão <select name="category_id">${catOpts(x.category_id)}</select></label><label>Centro de custo padrão <select name="cost_center">${ccOpts(x.cost_center)}</select></label>
      ${k ? `<label>Situação <select name="active"><option value="1"${x.active ? ' selected' : ''}>Ativo</option><option value="0"${x.active ? '' : ' selected'}>Inativo</option></select></label>` : ''}
    </div><div class="ds-form-actions"><button class="btn primary">Salvar</button> <button type="button" class="btn" id="fgCardX">Cancelar</button></div></form>`;
    $('#fgCardX').onclick = () => { $('#fgCardForm').innerHTML = ''; };
    $('#fgCardF').onsubmit = async (e) => { e.preventDefault(); try { await api(k ? `/api/financas/cartoes/${k.id}` : '/api/financas/cartoes', { method: k ? 'PUT' : 'POST', body: Object.fromEntries(new FormData(e.target)) }); dsToast('Cartão salvo'); renderCart(); } catch (err) { fail(err); } };
  }
})();
