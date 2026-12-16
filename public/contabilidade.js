// 📒 Contabilidade gerencial (Missão M15): plano de contas (sugerido só por clique; importar/exportar CSV),
// lançamentos em partidas dobradas (rascunho → lançado; estorno, nunca apagar), geração assistida de RASCUNHOS a
// partir de faturas, Financeiro e caixa com de-para configurável (uma pessoa revisa e lança), balancete, DRE,
// razão, fechamento do mês por CNPJ e exportação genérica ao contador. Não substitui o contador nem transmite nada.
// Botão "📒 Contabilidade" na barra lateral (só para quem tem permissão). Usa os utilitários globais de app.js:
// $, $$, api, esc, toast, state. Documentação: docs/CONTABILIDADE.md
(() => {
  const cx = { meta: null, accounts: [], cur: null, lastGen: null };
  const brl = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const money2 = (c) => (c ? (c / 100).toFixed(2).replace('.', ',') : '');
  const dc = (c) => (c ? `${brl(Math.abs(c))} ${c > 0 ? 'D' : 'C'}` : '—');
  const opt = (obj, cur, empty) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + Object.entries(obj).map(([k, v]) => `<option value="${k}"${String(k) === String(cur ?? '') ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const ents = (cur, empty = 'Todas as empresas do grupo') => `${empty ? `<option value="">${esc(empty)}</option>` : ''}${cx.meta.entities.map((e) => `<option value="${e.id}"${Number(cur) === e.id ? ' selected' : ''}>${esc(e.label)}</option>`).join('')}`;
  const accOpts = (cur, empty = '— escolha a conta —') => `<option value="">${esc(empty)}</option>${cx.accounts.filter((a) => a.analytic && (a.active || a.id === Number(cur))).map((a) => `<option value="${a.id}"${a.id === Number(cur) ? ' selected' : ''}>${esc(a.code)} ${esc(a.name)}</option>`).join('')}`;
  const ST = { rascunho: 'fr-al-soon', lancado: 'fr-al-info', descartado: '', fechado: 'fr-al-info', reaberto: 'fr-al-soon' };
  const tag = (k, label) => `<span class="fr-al ${ST[k] || ''}">${esc(label)}</span>`;
  const fail = (err) => alert(err.message);
  const el = (id) => $(`#${id}`);
  const firstOfMonth = () => `${cx.meta.today.slice(0, 7)}-01`;
  const qs = (o) => new URLSearchParams(Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null))).toString();
  const NOTE = '<p class="muted small-note">Contabilidade <b>gerencial</b>: organiza os números e gera arquivos para o contador. Não substitui a escrituração do contador e não transmite nada (sem SPED, ECD ou ECF).</p>';

  function pane(id) {
    $$('#ctbTabs button').forEach((b) => b.classList.toggle('active', b.dataset.ctbpane === id));
    $$('#ctbDlg .ctb-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
    $('#ctbDlg').scrollTop = 0;
  }
  async function loadMeta() { cx.meta = await api('/api/contabil/meta'); return cx.meta; }
  async function loadAccounts() { cx.accounts = (await api('/api/contabil/contas?all=1')).list; return cx.accounts; }
  async function open(tab) {
    try { await Promise.all([loadMeta(), loadAccounts()]); } catch (err) { return alert(err.message); }
    if (!$('#ctbDlg').open) $('#ctbDlg').showModal();
    go(tab || (cx.meta.has_plan ? 'ctbLanc' : 'ctbPlano'));
  }
  function go(tab) {
    pane(tab);
    ({ ctbLanc: renderEntries, ctbGerar: renderGen, ctbPlano: renderPlan, ctbBal: renderBal, ctbDre: renderDre, ctbFech: renderClose })[tab]?.();
  }
  const noPlan = () => (cx.meta.has_plan ? '' : `<div class="pt-new"><b>Ainda não há plano de contas.</b> Cadastre as contas na aba 🗂️ Plano de contas, importe o plano do contador (CSV) ou carregue o <b>plano sugerido</b> para locadora (revise com o contador). <button type="button" class="btn small" data-ctb-go="ctbPlano">🗂️ Abrir o plano de contas</button></div>`);

  // ======================================================== LANÇAMENTOS
  function renderEntries() {
    const m = cx.meta; cx.cur = null;
    el('ctbLanc').innerHTML = `${noPlan()}
      <div class="rep-filters">
        <label>Empresa <select id="ctbLE">${ents('')}</select></label>
        <label>De <input type="date" id="ctbLF" value="${firstOfMonth()}" /></label>
        <label>Até <input type="date" id="ctbLT" value="" /></label>
        <label>Situação <select id="ctbLS"><option value="abertos">Rascunhos e lançados</option>${opt(m.status, '')}</select></label>
        <label>Origem <select id="ctbLO">${opt(m.origins, '', 'Todas')}</select></label>
        <label>Procurar <input type="search" id="ctbLQ" placeholder="histórico, documento, número" /></label>
        ${m.can_post ? '<button type="button" class="btn primary" data-ctb="novo">➕ Novo lançamento</button> <button type="button" class="btn" data-ctb="lote">✅ Lançar selecionados</button>' : ''}
      </div>
      <div class="table-wrap"><table class="table com-table" id="ctbLTable"></table></div>${NOTE}`;
    let tmr; $('#ctbLQ').oninput = () => { clearTimeout(tmr); tmr = setTimeout(loadEntries, 300); };
    ['#ctbLE', '#ctbLF', '#ctbLT', '#ctbLS', '#ctbLO'].forEach((s) => { $(s).onchange = loadEntries; });
    loadEntries();
  }
  async function loadEntries() {
    try {
      const { list } = await api(`/api/contabil/lancamentos?${qs({ entity_id: $('#ctbLE').value, from: $('#ctbLF').value, to: $('#ctbLT').value, status: $('#ctbLS').value, origin: $('#ctbLO').value, q: $('#ctbLQ').value })}`);
      $('#ctbLTable').innerHTML = list.length ? `<tr><th>${cx.meta.can_post ? '<input type="checkbox" id="ctbAll" title="Selecionar todos os rascunhos" />' : ''}</th><th>Lançamento</th><th>Data</th><th>Empresa</th><th>Histórico</th><th>Partidas</th><th>Origem</th><th>Valor</th><th>Situação</th></tr>${list.map((e) => `
        <tr class="fr-row" data-ctb-entry="${e.id}"><td>${cx.meta.can_post && e.status === 'rascunho' ? `<input type="checkbox" data-ctb-sel="${e.id}" />` : ''}</td>
        <td><b>${esc(e.code)}</b>${e.doc_ref ? `<br><small class="muted">${esc(e.doc_ref)}</small>` : ''}</td><td>${brDate(e.date)}${e.closed ? ' 🔒' : ''}</td>
        <td><small>${esc(e.entity_name || '')}</small></td><td>${esc(e.history)}${e.reversed_at ? ' <small class="muted">(estornado)</small>' : ''}</td>
        <td><small>${e.lines.map((l) => `${l.debit_cents ? 'D' : 'C'} ${esc(l.account_code)} ${esc(l.account_name)}`).join('<br>')}</small></td>
        <td><small>${esc(e.origin_label)}</small></td><td>${brl(e.total_cents)}</td><td>${tag(e.status, e.status_label)}</td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhum lançamento no filtro.</td></tr>';
      const all = $('#ctbAll'); if (all) all.onchange = () => $$('[data-ctb-sel]').forEach((c) => { c.checked = all.checked; });
    } catch (err) { $('#ctbLTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }
  async function openEntry(id) {
    try { cx.cur = await api(`/api/contabil/lancamentos/${id}`); renderEntry(); } catch (err) { fail(err); }
  }
  function renderEntry() {
    const e = cx.cur; const m = cx.meta;
    const deb = e.lines.reduce((s, l) => s + l.debit_cents, 0); const cre = e.lines.reduce((s, l) => s + l.credit_cents, 0);
    el('ctbLanc').innerHTML = `<p><button type="button" class="link" data-ctb="lista">← Voltar</button></p>
      <h3 style="margin:4px 0">${esc(e.code)} ${tag(e.status, e.status_label)} ${e.closed ? '<span class="fr-al">🔒 mês fechado</span>' : ''}</h3>
      <div class="rep-filters"><div><small class="muted">Data</small><br>${brDate(e.date)}</div><div><small class="muted">Empresa</small><br>${esc(e.entity_name || '')}</div>
        <div><small class="muted">Origem</small><br>${esc(e.origin_label)}${e.source_label ? `<br><small>${esc(e.source_label)}</small>` : ''}</div><div><small class="muted">Documento</small><br>${esc(e.doc_ref || '—')}</div></div>
      <p><b>Histórico:</b> ${esc(e.history)}</p>
      <div class="table-wrap"><table class="table com-table"><tr><th>Conta</th><th>Débito</th><th>Crédito</th><th>Observação</th></tr>
        ${e.lines.map((l) => `<tr><td>${esc(l.account_code)} ${esc(l.account_name)}</td><td>${l.debit_cents ? brl(l.debit_cents) : ''}</td><td>${l.credit_cents ? brl(l.credit_cents) : ''}</td><td><small>${esc(l.memo || '')}</small></td></tr>`).join('')}
        <tr><td><b>Totais</b></td><td><b>${brl(deb)}</b></td><td><b>${brl(cre)}</b></td><td>${deb === cre ? '✅ fecha' : '⚠️ não fecha'}</td></tr></table></div>
      ${e.reversal_of ? `<p class="muted">Este lançamento é o estorno de outro. <button type="button" class="link" data-ctb-entry-open="${e.reversal_of}">Abrir o original</button></p>` : ''}
      ${e.reversed_at ? `<p class="muted">Estornado: ${esc(e.reversal_reason || '')}. <button type="button" class="link" data-ctb-entry-open="${e.reversed_by_entry}">Abrir o estorno</button></p>` : ''}
      ${e.status === 'descartado' ? `<p class="muted">Descartado: ${esc(e.discard_reason || '')}</p>` : ''}
      ${m.can_post ? `<p class="row">
        ${e.status === 'rascunho' ? '<button type="button" class="btn primary" data-ctb="lancar">✅ Lançar</button> <button type="button" class="btn" data-ctb="editar">✏️ Editar</button> <button type="button" class="btn" data-ctb="descartar">🗑️ Descartar</button>' : ''}
        ${e.status === 'descartado' ? '<button type="button" class="btn" data-ctb="restaurar">↩️ Voltar a rascunho</button>' : ''}
        ${e.status === 'lancado' && !e.reversed_at && !e.reversal_of ? '<button type="button" class="btn" data-ctb="estornar">↩️ Estornar</button>' : ''}</p>` : ''}
      <p class="muted small-note">Lançado não se altera nem se apaga: para corrigir, estorne (cria o lançamento inverso) e lance de novo.</p>`;
  }
  const lineRow = (l = {}) => `<tr class="ctb-line"><td><select name="account_id">${accOpts(l.account_id)}</select></td>
    <td><input name="debit" inputmode="decimal" style="width:110px" value="${money2(l.debit_cents)}" placeholder="0,00" /></td>
    <td><input name="credit" inputmode="decimal" style="width:110px" value="${money2(l.credit_cents)}" placeholder="0,00" /></td>
    <td><input name="memo" maxlength="200" value="${esc(l.memo || '')}" /></td><td><button type="button" class="icon" data-ctb="tira-linha" title="Tirar a linha">✕</button></td></tr>`;
  function entryForm(e = null) {
    const lines = e ? e.lines : [{}, {}];
    el('ctbLanc').innerHTML = `<form class="pt-new" id="ctbEntryForm" novalidate>
      <p><button type="button" class="link" data-ctb="${e ? 'voltar-detalhe' : 'lista'}">← Voltar</button></p>
      <h3 style="margin:4px 0">${e ? `✏️ Rascunho ${esc(e.code)}` : '➕ Novo lançamento'}</h3>
      <div class="rep-filters">
        <label>Empresa (CNPJ) * <select name="entity_id">${ents(e?.entity_id ?? cx.meta.entities[0]?.id, '')}</select></label>
        <label>Data * <input type="date" name="date" value="${esc(e?.date || cx.meta.today)}" required /></label>
        <label style="flex:1">Histórico * <input name="history" maxlength="300" value="${esc(e?.history || '')}" placeholder="ex.: Aporte de capital dos sócios" required /></label>
        <label>Documento <input name="doc_ref" maxlength="80" value="${esc(e?.doc_ref || '')}" placeholder="NF, recibo, contrato" /></label>
      </div>
      <div class="table-wrap"><table class="table com-table" id="ctbLines"><tr><th>Conta (analítica)</th><th>Débito</th><th>Crédito</th><th>Observação</th><th></th></tr>${lines.map(lineRow).join('')}</table></div>
      <p class="row"><button type="button" class="btn small" data-ctb="mais-linha">➕ Linha</button> <span id="ctbTot" class="muted"></span></p>
      <p class="row"><button class="btn" data-ctb-save="rascunho">💾 Salvar rascunho</button> ${e ? '' : '<button class="btn primary" data-ctb-save="lancar">✅ Salvar e lançar</button>'}</p>
      <p class="muted small-note">Partidas dobradas: a soma dos débitos precisa ser igual à dos créditos. Cada linha tem débito OU crédito.</p></form>`;
    $('#ctbEntryForm').oninput = totals; totals();
  }
  const cents = (v) => { const s = String(v || '').replace(/[R$\s]/g, ''); if (!s) return 0; const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s); return Number.isFinite(n) ? Math.round(n * 100) : NaN; };
  function totals() {
    const rows = $$('#ctbLines .ctb-line');
    const d = rows.reduce((s, r) => s + cents($('[name=debit]', r).value), 0); const c = rows.reduce((s, r) => s + cents($('[name=credit]', r).value), 0);
    $('#ctbTot').innerHTML = `Débitos <b>${brl(d)}</b> · Créditos <b>${brl(c)}</b> · ${d === c && d > 0 ? '✅ fecha' : `⚠️ diferença ${brl(Math.abs(d - c))}`}`;
  }
  const formLines = () => $$('#ctbLines .ctb-line').map((r) => ({ account_id: $('[name=account_id]', r).value, debit: $('[name=debit]', r).value, credit: $('[name=credit]', r).value, memo: $('[name=memo]', r).value }));

  // ======================================================== GERAR DO FINANCEIRO + DE-PARA
  function renderGen() {
    const m = cx.meta;
    el('ctbGerar').innerHTML = `${noPlan()}
      <p>Cria <b>rascunhos</b> a partir das faturas emitidas, das cobranças e pagamentos do Financeiro, das baixas sem conta bancária e das movimentações de caixa do período que ainda não foram contabilizadas. A mesma origem nunca gera dois lançamentos. <b>Nada é lançado sozinho:</b> revise na aba 📝 Lançamentos e lance (um a um ou em lote).</p>
      <div class="rep-filters">
        <label>De <input type="date" id="ctbGF" value="${firstOfMonth()}" /></label>
        <label>Até <input type="date" id="ctbGT" value="${m.today}" /></label>
        <label>Empresa <select id="ctbGE">${ents('')}</select></label>
        <button type="button" class="btn" data-ctb="previa">🔎 Prévia</button>
        ${m.can_post ? '<button type="button" class="btn primary" data-ctb="gerar">⚙️ Gerar rascunhos</button>' : ''}
      </div>
      <div id="ctbGenOut"></div>
      <h3>🔁 De-para (de onde vem → qual conta)</h3>
      <p class="muted">Cada origem precisa de uma conta. Sem regra, o item fica pendente (não é gerado). O plano sugerido preenche as regras vazias; ajuste com o contador.</p>
      <div id="ctbMap"></div>`;
    loadMap();
  }
  async function loadMap() {
    try {
      const mp = await api('/api/contabil/de-para');
      const block = (title, rows) => (rows.length ? `<h4 style="margin:10px 0 4px">${esc(title)}</h4><div class="table-wrap"><table class="table com-table">${rows.map((r) => `<tr><td>${esc(r.label)}</td><td>${cx.meta.can_post ? `<select data-ctb-map="${esc(r.key)}">${accOpts(r.account_id, '— sem regra —')}</select>` : esc(r.account_label || '— sem regra —')}</td></tr>`).join('')}</table></div>` : '');
      el('ctbMap').innerHTML = block('Regras gerais', mp.fixed) + block('Cobranças e pagamentos do Financeiro, por origem', mp.fin) + block('Contas bancárias e caixa', mp.banks) + block('Categorias do caixa (movimentações sem cobrança)', mp.categories);
    } catch (err) { el('ctbMap').innerHTML = `<p>${esc(err.message)}</p>`; }
  }
  async function runGen(dry) {
    try {
      const r = await api('/api/contabil/gerar', { method: 'POST', body: { from: $('#ctbGF').value, to: $('#ctbGT').value, entity_id: $('#ctbGE').value, dry: dry ? '1' : '' } });
      cx.lastGen = r;
      const lines = (p) => p.lines ? p.lines.map((l) => `${l.debit_cents ? 'D' : 'C'} ${esc(l.account_code)} ${esc(l.account_name)}`).join('<br>') : '';
      el('ctbGenOut').innerHTML = `<div class="pt-new">
        ${dry ? `<b>Prévia:</b> ${r.proposals.length} rascunho(s) seriam criados.` : `<b>✅ ${r.created} rascunho(s) criado(s).</b> Revise e lance na aba 📝 Lançamentos.`}
        ${r.already_accounted ? ` ${r.already_accounted} origem(ns) já estavam contabilizadas.` : ''}
        ${r.proposals.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Data</th><th>Origem</th><th>Histórico</th><th>Partidas</th><th>Valor</th></tr>${r.proposals.map((p) => `<tr><td>${brDate(p.date)}</td><td><small>${esc(p.source_label)}</small></td><td>${esc(p.history)}</td><td><small>${lines(p)}</small></td><td>${brl(p.amount)}</td></tr>`).join('')}</table></div>` : ''}
        ${r.pending.length ? `<h4>⏸️ Pendentes (${r.pending.length})</h4><div class="table-wrap"><table class="table com-table"><tr><th>Data</th><th>Origem</th><th>Histórico</th><th>Valor</th><th>Motivo</th></tr>${r.pending.map((p) => `<tr><td>${brDate(p.date)}</td><td><small>${esc(p.source_label)}</small></td><td>${esc(p.history)}</td><td>${brl(p.amount)}</td><td>${esc(p.reason)}</td></tr>`).join('')}</table></div>` : ''}
        ${r.divergences.length ? `<h4>⚠️ Divergências (${r.divergences.length})</h4><div class="table-wrap"><table class="table com-table"><tr><th>Lançamento</th><th>Data</th><th>Histórico</th><th>O que aconteceu</th><th>O que fazer</th></tr>${r.divergences.map((d) => `<tr class="fr-row" data-ctb-entry-open="${d.id}"><td>${esc(d.code)} ${tag(d.status, d.status_label)}</td><td>${brDate(d.date)}</td><td>${esc(d.history)}</td><td>${esc(d.reason)}</td><td>${esc(d.action)}</td></tr>`).join('')}</table></div>` : ''}
      </div>`;
      if (!dry) refreshBadge();
    } catch (err) { fail(err); }
  }

  // ======================================================== PLANO DE CONTAS
  function renderPlan() {
    const m = cx.meta;
    el('ctbPlano').innerHTML = `
      <div class="rep-filters">
        <label><input type="checkbox" id="ctbPAll" /> mostrar inativas</label>
        ${m.can_post ? '<button type="button" class="btn" data-ctb="sugerido">📥 Carregar plano sugerido (locadora)</button> <button type="button" class="btn" data-ctb="nova-conta">➕ Nova conta</button> <label class="btn">📂 Importar CSV<input type="file" id="ctbPImp" accept=".csv,text/csv" hidden /></label>' : ''}
        <a class="btn" href="/api/contabil/contas/exportar.csv">⬇️ Exportar CSV</a>
      </div>
      <p class="muted small-note">O <b>plano sugerido</b> é uma SUGESTÃO para locadora de veículos: só entra quando alguém clica, não mexe em contas que já existem e deve ser revisado com o contador (o plano oficial depende dele). CSV: colunas ${esc(m.plan_columns.join(';'))}.</p>
      <div id="ctbPForm"></div>
      <div class="table-wrap"><table class="table com-table" id="ctbPTable"></table></div>`;
    $('#ctbPAll').onchange = drawPlan;
    const imp = $('#ctbPImp');
    if (imp) imp.onchange = async () => {
      const f = imp.files[0]; if (!f) return;
      const csv = await f.text(); imp.value = '';
      try {
        const d = await api('/api/contabil/contas/importar', { method: 'POST', body: { csv, dry: '1' } });
        const errs = d.errors.map((e) => `linha ${e.line} (${e.code}): ${e.error}`).join('\n');
        if (!confirm(`Conferência do arquivo:\n• ${d.created} conta(s) nova(s)\n• ${d.updated} alterada(s)\n• ${d.unchanged} sem mudança\n• ${d.errors.length} com erro${errs ? `\n\n${errs.slice(0, 1500)}` : ''}\n\nImportar agora? (nada é apagado)`)) return;
        const r = await api('/api/contabil/contas/importar', { method: 'POST', body: { csv } });
        toast(`${r.created} criada(s), ${r.updated} alterada(s)`); await reloadPlan();
      } catch (err) { fail(err); }
    };
    drawPlan();
  }
  async function reloadPlan() { await Promise.all([loadMeta(), loadAccounts()]); drawPlan(); }
  function drawPlan() {
    const all = $('#ctbPAll')?.checked;
    const rows = cx.accounts.filter((a) => all || a.active);
    $('#ctbPTable').innerHTML = rows.length ? `<tr><th>Código</th><th>Conta</th><th>Tipo</th><th>Natureza</th><th>Analítica?</th><th>Cód. do contador</th><th>Partidas</th><th></th></tr>${rows.map((a) => `
      <tr class="${a.active ? '' : 'inactive'}"><td>${a.analytic ? esc(a.code) : `<b>${esc(a.code)}</b>`}</td><td style="padding-left:${(a.level - 1) * 14 + 6}px">${a.analytic ? esc(a.name) : `<b>${esc(a.name)}</b>`}${a.suggested ? ' <small class="muted" title="Veio do plano sugerido">(sugerida)</small>' : ''}${a.active ? '' : ' <small>(inativa)</small>'}</td>
      <td><small>${esc(a.type_label)}</small></td><td><small>${esc(a.nature_label)}</small></td><td><small>${esc(a.kind_label)}</small></td><td><small>${esc(a.referential_code || '')}</small></td><td>${a.lines || ''}</td>
      <td>${cx.meta.can_post ? `<button type="button" class="btn small" data-ctb-edacc="${a.id}">✏️</button>` : ''}</td></tr>`).join('')}`
      : '<tr><td class="muted">Nenhuma conta. Carregue o plano sugerido, importe o CSV do contador ou cadastre em ➕ Nova conta.</td></tr>';
  }
  function accForm(a = null) {
    const m = cx.meta;
    el('ctbPForm').innerHTML = `<form class="pt-new" id="ctbAccForm" novalidate>
      <h4 style="margin:0 0 6px">${a ? `✏️ Conta ${esc(a.code)}` : '➕ Nova conta'}</h4>
      <div class="rep-filters">
        <label>Código * <input name="code" maxlength="40" value="${esc(a?.code || '')}" ${a ? 'disabled' : 'required placeholder="ex.: 1.1.1.04"'} style="width:110px" /></label>
        <label style="flex:1">Nome * <input name="name" maxlength="120" value="${esc(a?.name || '')}" required /></label>
        <label>Tipo <select name="type">${opt(m.types, a?.type, a ? null : '(igual à conta-mãe)')}</select></label>
        <label>Natureza <select name="nature">${opt(m.natures, a?.nature, a ? null : '(pelo tipo)')}</select></label>
        <label>Analítica? <select name="analytic"><option value="1"${!a || a.analytic ? ' selected' : ''}>Analítica (recebe lançamento)</option><option value="0"${a && !a.analytic ? ' selected' : ''}>Sintética (só soma)</option></select></label>
        <label>Código do contador <input name="referential_code" maxlength="40" value="${esc(a?.referential_code || '')}" style="width:110px" /></label>
        ${a ? `<label>Situação <select name="active"><option value="1"${a.active ? ' selected' : ''}>Ativa</option><option value="0"${a.active ? '' : ' selected'}>Inativa</option></select></label>` : ''}
      </div>
      <p class="row"><button class="btn primary">💾 Salvar</button> <button type="button" class="btn" data-ctb="fecha-conta">Cancelar</button></p>
      ${a ? '<p class="muted small-note">O código não muda. Conta que não serve mais: marque Inativa (o histórico fica).</p>' : ''}</form>`;
    $('#ctbAccForm').dataset.id = a?.id || '';
  }

  // ======================================================== BALANCETE / RAZÃO / DRE
  const filters = (pre) => `<div class="rep-filters">
      <label>Empresa <select id="${pre}E">${ents(cx.meta.entities[0]?.id)}</select></label>
      <label>De <input type="date" id="${pre}F" value="${firstOfMonth()}" /></label>
      <label>Até <input type="date" id="${pre}T" value="${cx.meta.today}" /></label>
      ${pre === 'ctbB' ? '<label><input type="checkbox" id="ctbBAll" /> todas as contas</label>' : ''}
      <span id="${pre}X"></span></div>`;
  const fval = (pre) => ({ entity_id: $(`#${pre}E`).value, from: $(`#${pre}F`).value, to: $(`#${pre}T`).value });
  const exportBtns = (kind, params) => `<a class="btn small" target="_blank" rel="noopener" href="/api/contabil/relatorios/${kind}.html?${qs(params)}">🖨️ Imprimir</a> <a class="btn small" href="/api/contabil/relatorios/${kind}.csv?${qs(params)}">⬇️ CSV</a> <a class="btn small" href="/api/contabil/relatorios/${kind}.xlsx?${qs(params)}">⬇️ Excel</a>`;
  function renderBal() {
    el('ctbBal').innerHTML = `${noPlan()}${filters('ctbB')}<div id="ctbBOut"></div><div id="ctbROut"></div>${NOTE}`;
    ['#ctbBE', '#ctbBF', '#ctbBT', '#ctbBAll'].forEach((s) => { $(s).onchange = loadBal; });
    loadBal();
  }
  async function loadBal() {
    const p = { ...fval('ctbB'), todas: $('#ctbBAll').checked ? '1' : '' };
    try {
      const r = await api(`/api/contabil/balancete?${qs(p)}`);
      $('#ctbBX').innerHTML = exportBtns('balancete', p);
      el('ctbROut').innerHTML = '';
      el('ctbBOut').innerHTML = r.rows.length ? `<p class="muted">Clique numa conta para ver o razão.</p><div class="table-wrap"><table class="table com-table"><tr><th>Código</th><th>Conta</th><th>Saldo anterior</th><th>Débitos</th><th>Créditos</th><th>Saldo atual</th></tr>${r.rows.map((x) => `
        <tr class="fr-row" data-ctb-razao="${x.id}"><td>${x.analytic ? esc(x.code) : `<b>${esc(x.code)}</b>`}</td><td style="padding-left:${(x.level - 1) * 14 + 6}px">${x.analytic ? esc(x.name) : `<b>${esc(x.name)}</b>`}</td>
        <td>${dc(x.saldo_anterior_cents)}</td><td>${brl(x.debitos_cents)}</td><td>${brl(x.creditos_cents)}</td><td>${dc(x.saldo_atual_cents)}</td></tr>`).join('')}
        <tr><td></td><td><b>Totais (contas analíticas)</b></td><td></td><td><b>${brl(r.totals.debitos_cents)}</b></td><td><b>${brl(r.totals.creditos_cents)}</b></td><td>${r.totals.ok ? '✅ débitos = créditos' : '⚠️ não fecha'}</td></tr></table></div>`
        : '<p class="muted">Nenhum lançamento lançado no período.</p>';
    } catch (err) { el('ctbBOut').innerHTML = `<p>${esc(err.message)}</p>`; }
  }
  async function loadRazao(accountId) {
    const p = { ...fval('ctbB'), account_id: accountId };
    try {
      const r = await api(`/api/contabil/razao?${qs(p)}`);
      el('ctbROut').innerHTML = `<h3>📖 Razão — ${esc(r.account.code)} ${esc(r.account.name)} ${exportBtns('razao', p)}</h3>
        <div class="table-wrap"><table class="table com-table"><tr><th>Data</th><th>Lançamento</th><th>Conta</th><th>Histórico</th><th>Débito</th><th>Crédito</th><th>Saldo</th></tr>
        <tr><td></td><td></td><td></td><td><i>Saldo anterior</i></td><td></td><td></td><td>${dc(r.saldo_anterior_cents)}</td></tr>
        ${r.lines.map((l) => `<tr class="fr-row" data-ctb-entry-open="${l.entry_id}"><td>${brDate(l.date)}</td><td>${esc(l.code)}</td><td><small>${esc(l.account_code)}</small></td><td>${esc(l.history)}</td><td>${l.debit_cents ? brl(l.debit_cents) : ''}</td><td>${l.credit_cents ? brl(l.credit_cents) : ''}</td><td>${dc(l.saldo_cents)}</td></tr>`).join('')}
        <tr><td></td><td></td><td></td><td><b>Totais / saldo final</b></td><td><b>${brl(r.debitos_cents)}</b></td><td><b>${brl(r.creditos_cents)}</b></td><td><b>${dc(r.saldo_final_cents)}</b></td></tr></table></div>`;
      el('ctbROut').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) { fail(err); }
  }
  function renderDre() {
    el('ctbDre').innerHTML = `${noPlan()}${filters('ctbD')}<div id="ctbDOut"></div>${NOTE}`;
    ['#ctbDE', '#ctbDF', '#ctbDT'].forEach((s) => { $(s).onchange = loadDre; });
    loadDre();
  }
  async function loadDre() {
    const p = fval('ctbD');
    try {
      const r = await api(`/api/contabil/dre?${qs(p)}`);
      $('#ctbDX').innerHTML = exportBtns('dre', p);
      const grp = (g) => `<tr><td colspan="2"><b>${esc(g.label)}</b></td><td><b>${brl(g.total_cents)}</b></td></tr>${g.contas.map((c) => `<tr><td><small>${esc(c.code)}</small></td><td style="padding-left:20px">${esc(c.name)}</td><td>${brl(c.valor_cents)}</td></tr>`).join('')}`;
      el('ctbDOut').innerHTML = `<div class="table-wrap"><table class="table com-table"><tr><th>Código</th><th>Descrição</th><th>Valor</th></tr>
        ${grp(r.groups[0])}${grp(r.groups[1])}<tr><td></td><td><b>= Resultado bruto</b></td><td><b>${brl(r.resultado_bruto_cents)}</b></td></tr>
        ${grp(r.groups[2])}<tr><td></td><td><b>= Resultado do período</b></td><td><b class="${r.resultado_cents < 0 ? 'error' : ''}">${brl(r.resultado_cents)}</b></td></tr></table></div>`;
    } catch (err) { el('ctbDOut').innerHTML = `<p>${esc(err.message)}</p>`; }
  }

  // ======================================================== FECHAMENTO + EXPORTAÇÃO AO CONTADOR
  function renderClose() {
    const m = cx.meta;
    const prev = (() => { const [y, mo] = m.today.split('-').map(Number); const d = new Date(Date.UTC(y, mo - 2, 1)); return d.toISOString().slice(0, 7); })();
    el('ctbFech').innerHTML = `
      <div class="rep-filters">
        <label>Empresa (CNPJ) <select id="ctbFE">${ents(m.entities[0]?.id, '')}</select></label>
        <label>Mês <input type="month" id="ctbFM" value="${prev}" /></label>
        ${m.can_close ? '<button type="button" class="btn primary" data-ctb="fechar">🔒 Fechar o mês</button>' : ''}
      </div>
      <p class="muted small-note">Mês fechado não aceita lançar, estornar nem gerar rascunho com data nele. Antes de fechar, lance ou descarte os rascunhos do mês. Reabrir: só o administrador, com motivo (fica registrado).</p>
      <div id="ctbFOut"></div>
      <h3>📤 Exportação ao contador</h3>
      <p>Lançamentos <b>lançados</b> do período (uma linha por partida: data, lançamento, CNPJ, conta, código do contador, débito, crédito, histórico, documento, origem) e o plano de contas. Layout genérico (docs/CONTABILIDADE.md); o layout do sistema do contador ainda precisa ser confirmado.</p>
      <div class="rep-filters">
        <label>De <input type="date" id="ctbXF" value="${prev}-01" /></label>
        <label>Até <input type="date" id="ctbXT" value="" /></label>
        <span id="ctbXL"></span>
      </div>${NOTE}`;
    const links = () => {
      const p = { entity_id: $('#ctbFE').value, from: $('#ctbXF').value, to: $('#ctbXT').value };
      $('#ctbXL').innerHTML = `<a class="btn" href="/api/contabil/exportar/lancamentos.csv?${qs(p)}">⬇️ Lançamentos (CSV)</a> <a class="btn" href="/api/contabil/exportar/lancamentos.xlsx?${qs(p)}">⬇️ Lançamentos (Excel)</a> <a class="btn" href="/api/contabil/contas/exportar.csv">⬇️ Plano de contas (CSV)</a>`;
    };
    $('#ctbFE').onchange = () => { loadClose(); links(); };
    ['#ctbXF', '#ctbXT'].forEach((s) => { $(s).onchange = links; });
    $('#ctbFM').onchange = () => { const v = $('#ctbFM').value; if (v) { $('#ctbXF').value = `${v}-01`; const [y, mo] = v.split('-').map(Number); $('#ctbXT').value = new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); links(); } };
    links(); loadClose();
  }
  async function loadClose() {
    try {
      const r = await api(`/api/contabil/periodos?${qs({ entity_id: $('#ctbFE').value })}`);
      const brP = (p) => p.split('-').reverse().join('/');
      el('ctbFOut').innerHTML = `<p><b>Último mês fechado:</b> ${r.last_closed ? brP(r.last_closed) : 'nenhum'}</p>
        ${r.pending?.length ? `<p>⚠️ Rascunhos esperando revisão: ${r.pending.map((p) => `${brP(p.period)} (${p.n})`).join(', ')}</p>` : ''}
        ${r.periods.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Mês</th><th>Situação</th><th>Fechado por</th><th>Reaberto</th><th></th></tr>${r.periods.map((p) => `<tr><td>${brP(p.period)}</td><td>${tag(p.status, p.status === 'fechado' ? '🔒 Fechado' : 'Reaberto')}</td>
          <td><small>${esc(p.closed_by_name || '')} ${p.closed_at ? new Date(p.closed_at * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba' }) : ''}</small></td><td><small>${p.reopened_at ? `${esc(p.reopened_by_name || '')}: ${esc(p.reopen_reason || '')}` : ''}</small></td>
          <td>${p.status === 'fechado' && cx.meta.is_admin ? `<button type="button" class="btn small" data-ctb-reabrir="${p.period}">🔓 Reabrir</button>` : p.status !== 'fechado' && cx.meta.can_close ? `<button type="button" class="btn small" data-ctb-fechar="${p.period}">🔒 Fechar</button>` : ''}</td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhum mês fechado ainda para este CNPJ.</p>'}
        ${r.log.length ? `<details><summary>Histórico (${r.log.length})</summary><ul>${r.log.map((l) => `<li>${new Date(l.at * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba' })} — ${brP(l.period)} ${l.action} por ${esc(l.user_name || '')}${l.reason ? `: ${esc(l.reason)}` : ''}</li>`).join('')}</ul></details>` : ''}`;
    } catch (err) { el('ctbFOut').innerHTML = `<p>${esc(err.message)}</p>`; }
  }

  // ======================================================== AÇÕES
  const act = async (fn, msg, after) => { try { const r = await fn(); if (msg) toast(msg); refreshBadge(); if (after) await after(r); } catch (err) { fail(err); } };
  $('#ctbDlg').addEventListener('click', (ev) => {
    const t = ev.target;
    const g = t.closest('[data-ctb-go]'); if (g) return go(g.dataset.ctbGo);
    const eo = t.closest('[data-ctb-entry-open]'); if (eo && !t.closest('a,input')) { pane('ctbLanc'); return openEntry(Number(eo.dataset.ctbEntryOpen)); }
    const er = t.closest('[data-ctb-entry]'); if (er && !t.closest('a,button,input')) return openEntry(Number(er.dataset.ctbEntry));
    const rz = t.closest('[data-ctb-razao]'); if (rz) return loadRazao(rz.dataset.ctbRazao);
    const ea = t.closest('[data-ctb-edacc]'); if (ea) return accForm(cx.accounts.find((a) => a.id === Number(ea.dataset.ctbEdacc)));
    const ro = t.closest('[data-ctb-reabrir]'); if (ro) {
      const reason = prompt(`Reabrir ${ro.dataset.ctbReabrir.split('-').reverse().join('/')}? Explique o motivo (fica registrado):`); if (!reason) return;
      return act(() => api('/api/contabil/periodos/reabrir', { method: 'POST', body: { entity_id: $('#ctbFE').value, period: ro.dataset.ctbReabrir, reason } }), 'Mês reaberto', loadClose);
    }
    const fc = t.closest('[data-ctb-fechar]'); if (fc) return act(() => api('/api/contabil/periodos/fechar', { method: 'POST', body: { entity_id: $('#ctbFE').value, period: fc.dataset.ctbFechar } }), 'Mês fechado', loadClose);
    const b = t.closest('[data-ctb]'); if (!b) return;
    const a = b.dataset.ctb; const e = cx.cur;
    if (a === 'lista') return renderEntries();
    if (a === 'novo') return cx.meta.has_plan ? entryForm() : alert('Cadastre o plano de contas antes (aba 🗂️ Plano de contas).');
    if (a === 'editar') return entryForm(e);
    if (a === 'voltar-detalhe') return renderEntry();
    if (a === 'mais-linha') { $('#ctbLines').insertAdjacentHTML('beforeend', lineRow()); return totals(); }
    if (a === 'tira-linha') { b.closest('tr').remove(); return totals(); }
    if (a === 'lancar') return act(() => api(`/api/contabil/lancamentos/${e.id}/lancar`, { method: 'POST', body: {} }), 'Lançado', (r) => { cx.cur = r; renderEntry(); });
    if (a === 'descartar') { const reason = prompt('Descartar este rascunho? Ele fica guardado. Motivo:'); if (!reason) return; return act(() => api(`/api/contabil/lancamentos/${e.id}/descartar`, { method: 'POST', body: { reason } }), 'Rascunho descartado', (r) => { cx.cur = r; renderEntry(); }); }
    if (a === 'restaurar') return act(() => api(`/api/contabil/lancamentos/${e.id}/restaurar`, { method: 'POST', body: {} }), 'Voltou a rascunho', (r) => { cx.cur = r; renderEntry(); });
    if (a === 'estornar') {
      const reason = prompt('Estornar: cria o lançamento inverso (os dois ficam). Motivo:'); if (!reason) return;
      const date = prompt('Data do estorno (AAAA-MM-DD; em mês aberto):', cx.meta.today < e.date ? e.date : cx.meta.today); if (date === null) return;
      return act(() => api(`/api/contabil/lancamentos/${e.id}/estornar`, { method: 'POST', body: { reason, date } }), 'Estorno lançado', (r) => { cx.cur = r; renderEntry(); });
    }
    if (a === 'lote') {
      const ids = $$('[data-ctb-sel]:checked').map((c) => Number(c.dataset.ctbSel));
      if (!ids.length) return alert('Marque os rascunhos que quer lançar.');
      if (!confirm(`Lançar ${ids.length} rascunho(s)? Depois de lançado, só se corrige com estorno.`)) return;
      return act(() => api('/api/contabil/lancamentos/lancar-lote', { method: 'POST', body: { ids } }), null, (r) => { toast(`${r.posted} lançado(s)`); if (r.errors.length) alert(`Não lançados:\n${r.errors.map((x) => `#${x.id}: ${x.error}`).join('\n')}`); loadEntries(); });
    }
    if (a === 'previa') return runGen(true);
    if (a === 'gerar') { if (!confirm('Gerar RASCUNHOS do período? Nada é lançado: você revisa depois.')) return; return runGen(false); }
    if (a === 'sugerido') {
      if (!confirm('Carregar o PLANO SUGERIDO para locadora de veículos?\n\nÉ uma sugestão para revisar com o contador (não é o plano oficial). Contas que já existem não são alteradas; também preenche as regras vazias do de-para.')) return;
      return act(() => api('/api/contabil/contas/sugerido', { method: 'POST', body: {} }), null, async (r) => { toast(`${r.created} conta(s) criada(s), ${r.mapped} regra(s) de de-para`); await reloadPlan(); });
    }
    if (a === 'nova-conta') return accForm();
    if (a === 'fecha-conta') { el('ctbPForm').innerHTML = ''; return; }
    if (a === 'fechar') {
      const period = $('#ctbFM').value; if (!period) return alert('Escolha o mês');
      if (!confirm(`Fechar ${period.split('-').reverse().join('/')} para este CNPJ? Depois, só o administrador reabre (com motivo).`)) return;
      return act(() => api('/api/contabil/periodos/fechar', { method: 'POST', body: { entity_id: $('#ctbFE').value, period } }), 'Mês fechado', loadClose);
    }
  });
  $('#ctbDlg').addEventListener('change', (ev) => {
    const s = ev.target.closest('[data-ctb-map]'); if (!s) return;
    act(() => api('/api/contabil/de-para', { method: 'PUT', body: { key: s.dataset.ctbMap, account_id: s.value } }), 'Regra salva');
  });
  $('#ctbDlg').addEventListener('submit', (ev) => {
    const f = ev.target; ev.preventDefault();
    if (f.id === 'ctbEntryForm') {
      const post = ev.submitter?.dataset.ctbSave === 'lancar';
      const body = { ...Object.fromEntries(new FormData(f)), lines: formLines(), lancar: post ? '1' : '' };
      if (post && !confirm('Lançar agora? Depois de lançado, só se corrige com estorno.')) return;
      const e = cx.cur && f.querySelector('[data-ctb="voltar-detalhe"]') ? cx.cur : null;
      return act(() => (e ? api(`/api/contabil/lancamentos/${e.id}`, { method: 'PUT', body }) : api('/api/contabil/lancamentos', { method: 'POST', body })), post ? 'Lançado' : 'Rascunho salvo', (r) => { cx.cur = r; renderEntry(); });
    }
    if (f.id === 'ctbAccForm') {
      const body = Object.fromEntries(new FormData(f));
      if (!body.type) delete body.type; if (!body.nature) delete body.nature;
      const id = f.dataset.id;
      return act(() => (id ? api(`/api/contabil/contas/${id}`, { method: 'PUT', body }) : api('/api/contabil/contas', { method: 'POST', body })), 'Conta salva', async () => { el('ctbPForm').innerHTML = ''; await reloadPlan(); });
    }
  });

  async function refreshBadge() {
    try {
      if (!state.me) return;
      const s = await api('/api/contabil/resumo');
      $('#btnCtb').classList.remove('hidden');
      for (const id of ['ctbBadge', 'ctbDraftCount']) { const c = $(`#${id}`); c.textContent = s.rascunhos; c.classList.toggle('hidden', !s.rascunhos); }
    } catch { $('#btnCtb').classList.add('hidden'); } // sem permissão: esconde o botão
  }
  $('#btnCtb').onclick = () => open();
  $('#ctbTabs').addEventListener('click', (ev) => { const b = ev.target.closest('[data-ctbpane]'); if (b) go(b.dataset.ctbpane); });
  setTimeout(refreshBadge, 5100);
  setInterval(refreshBadge, 600000);
  window.openContabilidade = open;
})();
