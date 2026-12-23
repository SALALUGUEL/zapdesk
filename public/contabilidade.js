// 📒 Contabilidade gerencial (Missão M15): plano de contas (sugerido só por clique; importar/exportar CSV),
// lançamentos em partidas dobradas (rascunho → lançado; estorno, nunca apagar), geração assistida de RASCUNHOS a
// partir de faturas, Financeiro e caixa com de-para configurável (uma pessoa revisa e lança), balancete, DRE,
// razão, fechamento do mês por CNPJ (com depreciação dos veículos, provisões e encerramento do resultado como
// rascunhos) e exportação genérica ao contador. Não substitui o contador nem transmite nada.
// Botão "📒 Contabilidade" na barra lateral (só para quem tem permissão). Usa os utilitários globais de app.js:
// $, $$, api, esc, toast, state. Documentação: docs/CONTABILIDADE.md
(() => {
  const cx = { meta: null, accounts: [], cur: null, lastGen: null, fm: null };
  const brl = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const money2 = (c) => (c ? (c / 100).toFixed(2).replace('.', ',') : '');
  const dc = (c) => (c ? `${brl(Math.abs(c))} ${c > 0 ? 'D' : 'C'}` : '—');
  const opt = (obj, cur, empty) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + Object.entries(obj).map(([k, v]) => `<option value="${k}"${String(k) === String(cur ?? '') ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const ents = (cur, empty = 'Todas as empresas do grupo') => `${empty ? `<option value="">${esc(empty)}</option>` : ''}${cx.meta.entities.map((e) => `<option value="${e.id}"${Number(cur) === e.id ? ' selected' : ''}>${esc(e.label)}</option>`).join('')}`;
  const accOpts = (cur, empty = '— escolha a conta —') => `<option value="">${esc(empty)}</option>${cx.accounts.filter((a) => a.analytic && (a.active || a.id === Number(cur))).map((a) => `<option value="${a.id}"${a.id === Number(cur) ? ' selected' : ''}>${esc(a.code)} ${esc(a.name)}</option>`).join('')}`;
  const ST = { rascunho: 'fr-al-soon', lancado: 'fr-al-info', descartado: '', fechado: 'fr-al-info', reaberto: 'fr-al-soon' };
  const tag = (k, label) => `<span class="fr-al ${ST[k] || ''}">${esc(label)}</span>`;
  const fail = (err) => dsToast(err.message, 'danger');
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
    try { await Promise.all([loadMeta(), loadAccounts()]); } catch (err) { return fail(err); }
    if (!$('#ctbDlg').open) $('#ctbDlg').showModal();
    go(tab || (cx.meta.has_plan ? 'ctbLanc' : 'ctbPlano'));
  }
  function go(tab) {
    pane(tab);
    ({ ctbLanc: renderEntries, ctbGerar: renderGen, ctbPlano: renderPlan, ctbBal: renderBal, ctbDre: renderDre, ctbFech: renderClose })[tab]?.();
  }
  const noPlan = () => (cx.meta.has_plan ? '' : `<div class="ds-card fin-card"><b>Ainda não há plano de contas.</b> Cadastre as contas na aba 🗂️ Plano de contas, importe o plano do contador (CSV) ou carregue o <b>plano sugerido</b> para locadora (revise com o contador). <button type="button" class="btn small" data-ctb-go="ctbPlano">🗂️ Abrir o plano de contas</button></div>`);

  // ======================================================== LANÇAMENTOS
  function renderEntries() {
    const m = cx.meta; cx.cur = null;
    el('ctbLanc').innerHTML = `${noPlan()}
      <div class="ds-toolbar">
        <label>Empresa <select id="ctbLE">${ents('')}</select></label>
        <label>De <input type="date" id="ctbLF" value="${firstOfMonth()}" /></label>
        <label>Até <input type="date" id="ctbLT" value="" /></label>
        <label>Situação <select id="ctbLS"><option value="abertos">Rascunhos e lançados</option>${opt(m.status, '')}</select></label>
        <label>Origem <select id="ctbLO">${opt(m.origins, '', 'Todas')}</select></label>
        <label>Procurar <input type="search" id="ctbLQ" placeholder="histórico, documento, número" /></label>
        ${m.can_post ? '<button type="button" class="btn primary" data-ctb="novo">➕ Novo lançamento</button> <button type="button" class="btn" data-ctb="lote">✅ Lançar selecionados</button>' : ''}
      </div>
      <div class="ds-table-wrap"><table class="ds-table" id="ctbLTable"></table></div>${NOTE}`;
    let tmr; $('#ctbLQ').oninput = () => { clearTimeout(tmr); tmr = setTimeout(loadEntries, 300); };
    ['#ctbLE', '#ctbLF', '#ctbLT', '#ctbLS', '#ctbLO'].forEach((s) => { $(s).onchange = loadEntries; });
    loadEntries();
  }
  async function loadEntries() {
    try {
      const resp219 = await api(`/api/contabil/lancamentos?${qs({ entity_id: $('#ctbLE').value, from: $('#ctbLF').value, to: $('#ctbLT').value, status: $('#ctbLS').value, origin: $('#ctbLO').value, q: $('#ctbLQ').value })}`); const { list } = resp219;
      window.avisoTeto?.('#ctbLTable', resp219, 'lançamentos', 'Aparecem os de data mais recente. Para achar os demais, diminua o período, escolha a empresa, a situação ou a origem, ou procure pelo histórico, documento ou número — a procura olha todos.'); // 219 (P-215a)
      $('#ctbLTable').innerHTML = list.length ? `<tr><th>${cx.meta.can_post ? '<input type="checkbox" id="ctbAll" title="Selecionar todos os rascunhos" />' : ''}</th><th>Lançamento</th><th>Data</th><th>Empresa</th><th>Histórico</th><th>Partidas</th><th>Origem</th><th class="ds-num">Valor</th><th>Situação</th></tr>${list.map((e) => `
        <tr class="fr-row" data-ctb-entry="${e.id}"><td>${cx.meta.can_post && e.status === 'rascunho' ? `<input type="checkbox" data-ctb-sel="${e.id}" />` : ''}</td>
        <td><b>${esc(e.code)}</b>${e.doc_ref ? `<br><small class="muted">${esc(e.doc_ref)}</small>` : ''}</td><td>${brDate(e.date)}${e.closed ? ' 🔒' : ''}</td>
        <td><small>${esc(e.entity_name || '')}</small></td><td>${esc(e.history)}${e.reversed_at ? ' <small class="muted">(estornado)</small>' : ''}</td>
        <td><small>${e.lines.map((l) => `${l.debit_cents ? 'D' : 'C'} ${esc(l.account_code)} ${esc(l.account_name)}`).join('<br>')}</small></td>
        <td><small>${esc(e.origin_label)}</small></td><td class="ds-num">${brl(e.total_cents)}</td><td>${tag(e.status, e.status_label)}</td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhum lançamento no filtro.</td></tr>';
      const all = $('#ctbAll'); if (all) all.onchange = () => $$('[data-ctb-sel]').forEach((c) => { c.checked = all.checked; });
    } catch (err) { finRowError($('#ctbLTable'), err); }
  }
  async function openEntry(id) {
    try { cx.cur = await api(`/api/contabil/lancamentos/${id}`); renderEntry(); } catch (err) { fail(err); }
  }
  function renderEntry() {
    const e = cx.cur; const m = cx.meta;
    const deb = e.lines.reduce((s, l) => s + l.debit_cents, 0); const cre = e.lines.reduce((s, l) => s + l.credit_cents, 0);
    el('ctbLanc').innerHTML = `<p><button type="button" class="link" data-ctb="lista">← Voltar</button></p>
      <h3 style="margin:4px 0">${esc(e.code)} ${tag(e.status, e.status_label)} ${e.closed ? '<span class="fr-al">🔒 mês fechado</span>' : ''}</h3>
      <div class="ds-toolbar"><div><small class="muted">Data</small><br>${brDate(e.date)}</div><div><small class="muted">Empresa</small><br>${esc(e.entity_name || '')}</div>
        <div><small class="muted">Origem</small><br>${esc(e.origin_label)}${e.source_label ? `<br><small>${esc(e.source_label)}</small>` : ''}</div><div><small class="muted">Documento</small><br>${esc(e.doc_ref || '—')}</div></div>
      <p><b>Histórico:</b> ${esc(e.history)}</p>
      <div class="ds-table-wrap"><table class="ds-table"><tr><th>Conta</th><th class="ds-num">Débito</th><th class="ds-num">Crédito</th><th>Observação</th></tr>
        ${e.lines.map((l) => `<tr><td>${esc(l.account_code)} ${esc(l.account_name)}</td><td class="ds-num">${l.debit_cents ? brl(l.debit_cents) : ''}</td><td class="ds-num">${l.credit_cents ? brl(l.credit_cents) : ''}</td><td><small>${esc(l.memo || '')}</small></td></tr>`).join('')}
        <tr><td><b>Totais</b></td><td class="ds-num"><b>${brl(deb)}</b></td><td class="ds-num"><b>${brl(cre)}</b></td><td>${deb === cre ? '✅ fecha' : '⚠️ não fecha'}</td></tr></table></div>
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
    el('ctbLanc').innerHTML = `<form class="ds-card fin-card" id="ctbEntryForm" novalidate>
      <p><button type="button" class="link" data-ctb="${e ? 'voltar-detalhe' : 'lista'}">← Voltar</button></p>
      <h3 style="margin:4px 0">${e ? `✏️ Rascunho ${esc(e.code)}` : '➕ Novo lançamento'}</h3>
      <div class="ds-toolbar">
        <label>Empresa (CNPJ) * <select name="entity_id">${ents(e?.entity_id ?? cx.meta.entities[0]?.id, '')}</select></label>
        <label>Data * <input type="date" name="date" value="${esc(e?.date || cx.meta.today)}" required /></label>
        <label style="flex:1">Histórico * <input name="history" maxlength="300" value="${esc(e?.history || '')}" placeholder="ex.: Aporte de capital dos sócios" required /></label>
        <label>Documento <input name="doc_ref" maxlength="80" value="${esc(e?.doc_ref || '')}" placeholder="NF, recibo, contrato" /></label>
      </div>
      <div class="ds-table-wrap"><table class="ds-table" id="ctbLines"><tr><th>Conta (analítica)</th><th class="ds-num">Débito</th><th class="ds-num">Crédito</th><th>Observação</th><th></th></tr>${lines.map(lineRow).join('')}</table></div>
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
      <div class="ds-toolbar">
        <label>De <input type="date" id="ctbGF" value="${firstOfMonth()}" /></label>
        <label>Até <input type="date" id="ctbGT" value="${m.today}" /></label>
        <label>Empresa <select id="ctbGE">${ents('')}</select></label>
        <button type="button" class="btn" data-ctb="previa">🔎 Prévia</button>
        ${m.can_post ? '<button type="button" class="btn primary" data-ctb="gerar">⚙️ Gerar rascunhos</button>' : ''}
      </div>
      <div id="ctbGenOut"></div>
      <h3>🔁 De-para (de onde vem → qual conta)</h3>
      <p class="muted">Cada origem precisa de uma conta. Sem regra, o item fica pendente (não é gerado). O plano sugerido preenche as regras vazias; ajuste com o contador.</p>
      <div id="ctbMap"></div>
      <h3>🧾 Retenções dos serviços tomados (Fiscal › Retenções)</h3>
      <div id="ctbRet"></div>`;
    loadMap();
    renderRet(); // 110
  }

  // ======================================================== RETENÇÕES DOS SERVIÇOS TOMADOS (110)
  async function renderRet(period) {
    const box = el('ctbRet'); if (!box) return;
    const per = period || cx.meta.today.slice(0, 7);
    let c; let pv;
    try { [c, pv] = await Promise.all([api('/api/contabil/retencoes/contas'), api(`/api/contabil/retencoes/previa?period=${per}`)]); }
    catch (err) { dsError(box, err); return; }
    const can = c.can_post;
    const modeSel = (p) => `<select data-ctr-mode="${p.note_id}"><option value="">— como o pagamento foi lançado? —</option>${Object.entries(pv.modes).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select>`;
    const rowsOf = (list, extra) => list.map((p) => `<tr><td>${brDate(p.date)}</td><td>NFS ${esc(p.number)} · ${esc(p.supplier_name)}<br><small class="muted">${esc(p.entity_name)}</small></td><td class="ds-num">${brl(p.gross_cents)}</td><td class="ds-num">${brl(p.withheld_cents)}</td><td>${extra(p)}</td></tr>`).join('');
    box.innerHTML = `<p class="muted small-note">${esc(pv.aviso)}</p>
      <div class="ds-toolbar"><label>Mês <input type="month" id="ctrPer" value="${per}" /></label>
        ${can ? '<button type="button" class="btn primary" id="ctrGen">⚙️ Gerar rascunhos das retenções</button>' : ''}</div>
      ${pv.proposals.length ? `<h4>A gerar (${pv.proposals.length})</h4><div class="ds-table-wrap"><table class="ds-table"><tr><th>Emissão</th><th>Nota</th><th>Bruto</th><th class="ds-num">Retido</th><th>Partidas</th></tr>${rowsOf(pv.proposals, (p) => `<small>${esc(pv.modes[p.mode])}${p.auto_mode ? '' : ' (escolhido)'}<br>${p.lines.map((l) => `${l.debit_cents ? 'D' : 'C'} ${esc(l.account_code || '')} ${esc(l.account_name || '')} ${brl(l.debit_cents || l.credit_cents)}`).join('<br>')}</small>`)}</table></div>` : ''}
      ${pv.pending.length ? `<h4>⏸️ Pendentes (${pv.pending.length})</h4><div class="ds-table-wrap"><table class="ds-table"><tr><th>Emissão</th><th>Nota</th><th>Bruto</th><th class="ds-num">Retido</th><th>Motivo</th></tr>${rowsOf(pv.pending, (p) => `${esc(p.reason)}${can && /modo/.test(p.reason) ? `<br>${modeSel(p)}` : ''}`)}</table></div>` : ''}
      ${pv.generated.length ? `<h4>✅ Já geradas (${pv.generated.length})</h4><div class="ds-table-wrap"><table class="ds-table"><tr><th>Emissão</th><th>Nota</th><th>Bruto</th><th class="ds-num">Retido</th><th>Lançamento</th></tr>${rowsOf(pv.generated, (p) => `<button type="button" class="link" data-ctb-entry-open="${p.entry_id}">${esc(p.entry_code)}</button> ${esc(p.entry_status)}`)}</table></div>` : ''}
      ${pv.divergences.length ? `<h4>⚠️ Divergências (${pv.divergences.length})</h4><div class="ds-table-wrap"><table class="ds-table"><tr><th>Emissão</th><th>Nota</th><th>Bruto</th><th class="ds-num">Retido</th><th>O que fazer</th></tr>${rowsOf(pv.divergences, (p) => `${esc(p.reason)} · <button type="button" class="link" data-ctb-entry-open="${p.entry_id}">${esc(p.entry_code)}</button>: ${esc(p.action)}`)}</table></div>` : ''}
      ${!pv.proposals.length && !pv.pending.length && !pv.generated.length && !pv.divergences.length ? '<p class="muted">Nenhuma nota com retenção neste mês.</p>' : ''}
      <details class="fr-box"><summary>Contas das retenções</summary><div class="ds-table-wrap"><table class="ds-table">
        <tr><td>Fornecedores a pagar (vem do de-para "fornecedores")</td><td>${esc(c.fornecedores?.account_label || 'sem regra no de-para')}</td></tr>
        ${c.list.map((r) => `<tr><td>${esc(r.label)}</td><td>${can ? `<select data-ctr-acc="${esc(r.key)}">${accOpts(r.account_id, 'sem conta')}</select>` : esc(r.account_label || 'sem conta')}</td></tr>`).join('')}</table></div></details>`;
    $('#ctrPer').onchange = (e) => renderRet(e.target.value);
    $$('[data-ctr-acc]', box).forEach((s) => { s.onchange = async () => { try { await api('/api/contabil/retencoes/contas', { method: 'PUT', body: { key: s.dataset.ctrAcc, account_id: s.value } }); dsToast('Conta salva'); renderRet(per); } catch (err) { fail(err); renderRet(per); } }; });
    const g = $('#ctrGen');
    if (g) g.onclick = async () => {
      const modes = Object.fromEntries($$('[data-ctr-mode]', box).filter((x) => x.value).map((x) => [x.dataset.ctrMode, x.value]));
      if (!(await dsConfirm({ titulo: 'Gerar rascunhos das retenções', texto: 'Nada é lançado: revise e lance na aba 📝 Lançamentos.', confirmar: 'Gerar rascunhos' }))) return;
      try { const r = await api('/api/contabil/retencoes/gerar', { method: 'POST', body: { period: per, modes } }); dsToast(`${r.created} rascunho(s) criado(s)`); refreshBadge(); renderRet(per); } catch (err) { fail(err); }
    };
  }
  async function loadMap() {
    try {
      const mp = await api('/api/contabil/de-para');
      const block = (title, rows) => (rows.length ? `<h4 style="margin:10px 0 4px">${esc(title)}</h4><div class="ds-table-wrap"><table class="ds-table">${rows.map((r) => `<tr><td>${esc(r.label)}</td><td>${cx.meta.can_post ? `<select data-ctb-map="${esc(r.key)}">${accOpts(r.account_id, '— sem regra —')}</select>` : esc(r.account_label || '— sem regra —')}</td></tr>`).join('')}</table></div>` : '');
      el('ctbMap').innerHTML = block('Regras gerais', mp.fixed) + block('Cobranças e pagamentos do Financeiro, por origem', mp.fin) + block('Contas bancárias e caixa', mp.banks) + block('Categorias do caixa (movimentações sem cobrança)', mp.categories);
    } catch (err) { el('ctbMap').innerHTML = `<p>${esc(err.message)}</p>`; }
  }
  async function runGen(dry) {
    try {
      const r = await api('/api/contabil/gerar', { method: 'POST', body: { from: $('#ctbGF').value, to: $('#ctbGT').value, entity_id: $('#ctbGE').value, dry: dry ? '1' : '' } });
      cx.lastGen = r;
      const lines = (p) => p.lines ? p.lines.map((l) => `${l.debit_cents ? 'D' : 'C'} ${esc(l.account_code)} ${esc(l.account_name)}`).join('<br>') : '';
      el('ctbGenOut').innerHTML = `<div class="ds-card fin-card">
        ${dry ? `<b>Prévia:</b> ${r.proposals.length} rascunho(s) seriam criados.` : `<b>✅ ${r.created} rascunho(s) criado(s).</b> Revise e lance na aba 📝 Lançamentos.`}
        ${r.already_accounted ? ` ${r.already_accounted} origem(ns) já estavam contabilizadas.` : ''}
        ${r.proposals.length ? `<div class="ds-table-wrap"><table class="ds-table"><tr><th>Data</th><th>Origem</th><th>Histórico</th><th>Partidas</th><th class="ds-num">Valor</th></tr>${r.proposals.map((p) => `<tr><td>${brDate(p.date)}</td><td><small>${esc(p.source_label)}</small></td><td>${esc(p.history)}</td><td><small>${lines(p)}</small></td><td class="ds-num">${brl(p.amount)}</td></tr>`).join('')}</table></div>` : ''}
        ${r.pending.length ? `<h4>⏸️ Pendentes (${r.pending.length})</h4><div class="ds-table-wrap"><table class="ds-table"><tr><th>Data</th><th>Origem</th><th>Histórico</th><th class="ds-num">Valor</th><th>Motivo</th></tr>${r.pending.map((p) => `<tr><td>${brDate(p.date)}</td><td><small>${esc(p.source_label)}</small></td><td>${esc(p.history)}</td><td class="ds-num">${brl(p.amount)}</td><td>${esc(p.reason)}</td></tr>`).join('')}</table></div>` : ''}
        ${r.divergences.length ? `<h4>⚠️ Divergências (${r.divergences.length})</h4><div class="ds-table-wrap"><table class="ds-table"><tr><th>Lançamento</th><th>Data</th><th>Histórico</th><th>O que aconteceu</th><th>O que fazer</th></tr>${r.divergences.map((d) => `<tr class="fr-row" data-ctb-entry-open="${d.id}"><td>${esc(d.code)} ${tag(d.status, d.status_label)}</td><td>${brDate(d.date)}</td><td>${esc(d.history)}</td><td>${esc(d.reason)}</td><td>${esc(d.action)}</td></tr>`).join('')}</table></div>` : ''}
      </div>`;
      if (!dry) refreshBadge();
    } catch (err) { fail(err); }
  }

  // ======================================================== PLANO DE CONTAS
  function renderPlan() {
    const m = cx.meta;
    el('ctbPlano').innerHTML = `
      <div class="ds-toolbar">
        <label><input type="checkbox" id="ctbPAll" /> mostrar inativas</label>
        ${m.can_post ? '<button type="button" class="btn" data-ctb="sugerido">📥 Carregar plano sugerido (locadora)</button> <button type="button" class="btn" data-ctb="nova-conta">➕ Nova conta</button> <label class="btn">📂 Importar CSV<input type="file" id="ctbPImp" accept=".csv,text/csv" hidden /></label>' : ''}
        <a class="btn" href="/api/contabil/contas/exportar.csv">⬇️ Exportar CSV</a>
      </div>
      <p class="muted small-note">O <b>plano sugerido</b> é uma SUGESTÃO para locadora de veículos: só entra quando alguém clica, não mexe em contas que já existem e deve ser revisado com o contador (o plano oficial depende dele). CSV: colunas ${esc(m.plan_columns.join(';'))}.</p>
      <div id="ctbPForm"></div>
      <div class="ds-table-wrap"><table class="ds-table" id="ctbPTable"></table></div>`;
    $('#ctbPAll').onchange = drawPlan;
    const imp = $('#ctbPImp');
    if (imp) imp.onchange = async () => {
      const f = imp.files[0]; if (!f) return;
      const csv = await f.text(); imp.value = '';
      try {
        const d = await api('/api/contabil/contas/importar', { method: 'POST', body: { csv, dry: '1' } });
        const errs = d.errors.map((e) => `linha ${e.line} (${e.code}): ${e.error}`).join('\n');
        if (!(await dsConfirm({ titulo: 'Conferência do arquivo do plano de contas', texto: `${d.created} conta(s) nova(s), ${d.updated} alterada(s), ${d.unchanged} sem mudança, ${d.errors.length} com erro.${errs ? ` ${errs.slice(0, 1500)}` : ''} Importar agora? Nada é apagado.`, confirmar: 'Importar' }))) return;
        const r = await api('/api/contabil/contas/importar', { method: 'POST', body: { csv } });
        dsToast(`${r.created} criada(s), ${r.updated} alterada(s)`); await reloadPlan();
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
    el('ctbPForm').innerHTML = `<form class="ds-card fin-card" id="ctbAccForm" novalidate>
      <h4 style="margin:0 0 6px">${a ? `✏️ Conta ${esc(a.code)}` : '➕ Nova conta'}</h4>
      <div class="ds-toolbar">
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
  const filters = (pre) => `<div class="ds-toolbar">
      <label>Empresa <select id="${pre}E">${ents(cx.meta.entities[0]?.id)}</select></label>
      <label>De <input type="date" id="${pre}F" value="${firstOfMonth()}" /></label>
      <label>Até <input type="date" id="${pre}T" value="${cx.meta.today}" /></label>
      ${(cx.meta.units || []).length ? `<label>Unidade <select id="${pre}U"><option value="">Todas (sem filtro)</option>${cx.meta.units.map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select></label>` : ''}
      ${pre === 'ctbB' ? '<label><input type="checkbox" id="ctbBAll" /> todas as contas</label>' : ''}
      <span id="${pre}X"></span></div>`;
  const fval = (pre) => ({ entity_id: $(`#${pre}E`).value, from: $(`#${pre}F`).value, to: $(`#${pre}T`).value, unit_id: $(`#${pre}U`)?.value || '' });
  const unitNote = (r) => (r.unit_note ? `<p class="muted small-note">🏬 ${esc(r.unit.name)}: ${esc(r.unit_note)}</p>` : '');
  const exportBtns = (kind, params) => `<a class="btn small" target="_blank" rel="noopener" href="/api/contabil/relatorios/${kind}.html?${qs(params)}">🖨️ Imprimir</a> <a class="btn small" href="/api/contabil/relatorios/${kind}.csv?${qs(params)}">⬇️ CSV</a> <a class="btn small" href="/api/contabil/relatorios/${kind}.xlsx?${qs(params)}">⬇️ Excel</a>`;
  function renderBal() {
    el('ctbBal').innerHTML = `${noPlan()}${filters('ctbB')}<div id="ctbBOut"></div><div id="ctbROut"></div>${NOTE}`;
    ['#ctbBE', '#ctbBF', '#ctbBT', '#ctbBAll', '#ctbBU'].forEach((s) => { if ($(s)) $(s).onchange = loadBal; });
    loadBal();
  }
  async function loadBal() {
    const p = { ...fval('ctbB'), todas: $('#ctbBAll').checked ? '1' : '' };
    try {
      const r = await api(`/api/contabil/balancete?${qs(p)}`);
      $('#ctbBX').innerHTML = exportBtns('balancete', p);
      el('ctbROut').innerHTML = '';
      el('ctbBOut').innerHTML = unitNote(r) + (r.rows.length ? `<p class="muted">Clique numa conta para ver o razão.</p><div class="ds-table-wrap"><table class="ds-table"><tr><th>Código</th><th>Conta</th><th class="ds-num">Saldo anterior</th><th class="ds-num">Débitos</th><th class="ds-num">Créditos</th><th class="ds-num">Saldo atual</th></tr>${r.rows.map((x) => `
        <tr class="fr-row" data-ctb-razao="${x.id}"><td>${x.analytic ? esc(x.code) : `<b>${esc(x.code)}</b>`}</td><td style="padding-left:${(x.level - 1) * 14 + 6}px">${x.analytic ? esc(x.name) : `<b>${esc(x.name)}</b>`}</td>
        <td class="ds-num">${dc(x.saldo_anterior_cents)}</td><td class="ds-num">${brl(x.debitos_cents)}</td><td class="ds-num">${brl(x.creditos_cents)}</td><td class="ds-num">${dc(x.saldo_atual_cents)}</td></tr>`).join('')}
        <tr><td></td><td><b>Totais (contas analíticas)</b></td><td></td><td class="ds-num"><b>${brl(r.totals.debitos_cents)}</b></td><td class="ds-num"><b>${brl(r.totals.creditos_cents)}</b></td><td>${r.totals.ok ? '✅ débitos = créditos' : '⚠️ não fecha'}</td></tr></table></div>`
        : '<p class="muted">Nenhum lançamento lançado no período.</p>');
    } catch (err) { el('ctbBOut').innerHTML = `<p>${esc(err.message)}</p>`; }
  }
  async function loadRazao(accountId) {
    const p = { ...fval('ctbB'), account_id: accountId };
    try {
      const r = await api(`/api/contabil/razao?${qs(p)}`);
      el('ctbROut').innerHTML = `<h3>📖 Razão — ${esc(r.account.code)} ${esc(r.account.name)} ${exportBtns('razao', p)}</h3>
        <div class="ds-table-wrap"><table class="ds-table"><tr><th>Data</th><th>Lançamento</th><th>Conta</th><th>Histórico</th><th class="ds-num">Débito</th><th class="ds-num">Crédito</th><th class="ds-num">Saldo</th></tr>
        <tr><td></td><td></td><td></td><td><i>Saldo anterior</i></td><td></td><td></td><td class="ds-num">${dc(r.saldo_anterior_cents)}</td></tr>
        ${r.lines.map((l) => `<tr class="fr-row" data-ctb-entry-open="${l.entry_id}"><td>${brDate(l.date)}</td><td>${esc(l.code)}</td><td><small>${esc(l.account_code)}</small></td><td>${esc(l.history)}</td><td class="ds-num">${l.debit_cents ? brl(l.debit_cents) : ''}</td><td class="ds-num">${l.credit_cents ? brl(l.credit_cents) : ''}</td><td class="ds-num">${dc(l.saldo_cents)}</td></tr>`).join('')}
        <tr><td></td><td></td><td></td><td><b>Totais / saldo final</b></td><td class="ds-num"><b>${brl(r.debitos_cents)}</b></td><td class="ds-num"><b>${brl(r.creditos_cents)}</b></td><td><b>${dc(r.saldo_final_cents)}</b></td></tr></table></div>`;
      el('ctbROut').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) { fail(err); }
  }
  function renderDre() {
    el('ctbDre').innerHTML = `${noPlan()}${filters('ctbD')}<div id="ctbDOut"></div>${NOTE}`;
    ['#ctbDE', '#ctbDF', '#ctbDT', '#ctbDU'].forEach((s) => { if ($(s)) $(s).onchange = loadDre; });
    loadDre();
  }
  async function loadDre() {
    const p = fval('ctbD');
    try {
      const r = await api(`/api/contabil/dre?${qs(p)}`);
      $('#ctbDX').innerHTML = exportBtns('dre', p);
      const grp = (g) => `<tr><td colspan="2"><b>${esc(g.label)}</b></td><td class="ds-num"><b>${brl(g.total_cents)}</b></td></tr>${g.contas.map((c) => `<tr><td><small>${esc(c.code)}</small></td><td style="padding-left:20px">${esc(c.name)}</td><td class="ds-num">${brl(c.valor_cents)}</td></tr>`).join('')}`;
      el('ctbDOut').innerHTML = `${unitNote(r)}<div class="ds-table-wrap"><table class="ds-table"><tr><th>Código</th><th>Descrição</th><th class="ds-num">Valor</th></tr>
        ${grp(r.groups[0])}${grp(r.groups[1])}<tr><td></td><td><b>= Resultado bruto</b></td><td class="ds-num"><b>${brl(r.resultado_bruto_cents)}</b></td></tr>
        ${grp(r.groups[2])}<tr><td></td><td><b>= Resultado do período</b></td><td class="ds-num"><b class="${r.resultado_cents < 0 ? 'error' : ''}">${brl(r.resultado_cents)}</b></td></tr></table></div>`;
    } catch (err) { el('ctbDOut').innerHTML = `<p>${esc(err.message)}</p>`; }
  }

  // ======================================================== FECHAMENTO + EXPORTAÇÃO AO CONTADOR
  function renderClose() {
    const m = cx.meta;
    const prev = (() => { const [y, mo] = m.today.split('-').map(Number); const d = new Date(Date.UTC(y, mo - 2, 1)); return d.toISOString().slice(0, 7); })();
    el('ctbFech').innerHTML = `
      <div class="ds-toolbar">
        <label>Empresa (CNPJ) <select id="ctbFE">${ents(m.entities[0]?.id, '')}</select></label>
        <label>Mês <input type="month" id="ctbFM" value="${prev}" /></label>
        ${m.can_close ? '<button type="button" class="btn primary" data-ctb="fechar">🔒 Fechar o mês</button>' : ''}
      </div>
      <h3>🗓️ Fechamento do mês</h3>
      <p class="muted small-note">Depreciação, provisões e encerramento do resultado viram <b>rascunhos</b>: uma pessoa revisa e lança na aba 📝 Lançamentos. Percentuais, vida útil, residual e contas são os informados pela empresa (nada vem pré-preenchido) — conferir com o contador.</p>
      <div id="ctbFMOut"></div>
      <h3>🔒 Bloqueio do mês</h3>
      <p class="muted small-note">Mês fechado não aceita lançar, estornar nem gerar rascunho com data nele. Antes de fechar, lance ou descarte os rascunhos do mês. Reabrir: só o administrador, com motivo (fica registrado).</p>
      <div id="ctbFOut"></div>
      <h3>📦 Lote mensal ao escritório de contabilidade</h3>
      <p>Um <b>.zip</b> por CNPJ e mês com os lançamentos <b>lançados</b> (CSV e Excel), o plano de contas, o balancete, a DRE, as retenções das notas de serviços tomados (se houver) e um LEIA-ME com os totais e o código de conferência (SHA-256) de cada arquivo. O lote fica registrado: dá para baixar igual de novo e marcar quando foi enviado. Layout genérico (docs/CONTABILIDADE.md); o layout do sistema do escritório ainda precisa ser confirmado com o contador. <b>O sistema não envia nada</b>: você baixa e envia.</p>
      <div id="ctbLoteOut"></div>
      <details><summary>📤 Arquivos avulsos (qualquer período)</summary>
      <p>Lançamentos <b>lançados</b> do período (uma linha por partida: data, lançamento, CNPJ, conta, código do contador, débito, crédito, histórico, documento, origem) e o plano de contas.</p>
      <div class="ds-toolbar">
        <label>De <input type="date" id="ctbXF" value="${prev}-01" /></label>
        <label>Até <input type="date" id="ctbXT" value="" /></label>
        <span id="ctbXL"></span>
      </div></details>${NOTE}`;
    const links = () => {
      const p = { entity_id: $('#ctbFE').value, from: $('#ctbXF').value, to: $('#ctbXT').value };
      $('#ctbXL').innerHTML = `<a class="btn" href="/api/contabil/exportar/lancamentos.csv?${qs(p)}">⬇️ Lançamentos (CSV)</a> <a class="btn" href="/api/contabil/exportar/lancamentos.xlsx?${qs(p)}">⬇️ Lançamentos (Excel)</a> <a class="btn" href="/api/contabil/contas/exportar.csv">⬇️ Plano de contas (CSV)</a>`;
    };
    $('#ctbFE').onchange = () => { loadClose(); links(); loadFechamento(); loadLotes(); };
    ['#ctbXF', '#ctbXT'].forEach((s) => { $(s).onchange = links; });
    $('#ctbFM').onchange = () => { const v = $('#ctbFM').value; if (v) { $('#ctbXF').value = `${v}-01`; const [y, mo] = v.split('-').map(Number); $('#ctbXT').value = new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); links(); loadLotes(); } };
    links(); loadClose(); loadFechamento(); loadLotes();
  }
  async function loadClose() {
    try {
      const r = await api(`/api/contabil/periodos?${qs({ entity_id: $('#ctbFE').value })}`);
      const brP = (p) => p.split('-').reverse().join('/');
      el('ctbFOut').innerHTML = `<p><b>Último mês fechado:</b> ${r.last_closed ? brP(r.last_closed) : 'nenhum'}</p>
        ${r.pending?.length ? `<p>⚠️ Rascunhos esperando revisão: ${r.pending.map((p) => `${brP(p.period)} (${p.n})`).join(', ')}</p>` : ''}
        ${r.periods.length ? `<div class="ds-table-wrap"><table class="ds-table"><tr><th>Mês</th><th>Situação</th><th>Fechado por</th><th>Reaberto</th><th></th></tr>${r.periods.map((p) => `<tr><td>${brP(p.period)}</td><td>${tag(p.status, p.status === 'fechado' ? '🔒 Fechado' : 'Reaberto')}</td>
          <td><small>${esc(p.closed_by_name || '')} ${p.closed_at ? dsDateTime(p.closed_at * 1000) : ''}</small></td><td><small>${p.reopened_at ? `${esc(p.reopened_by_name || '')}: ${esc(p.reopen_reason || '')}` : ''}</small></td>
          <td>${p.status === 'fechado' && cx.meta.is_admin ? `<button type="button" class="btn small" data-ctb-reabrir="${p.period}">🔓 Reabrir</button>` : p.status !== 'fechado' && cx.meta.can_close ? `<button type="button" class="btn small" data-ctb-fechar="${p.period}">🔒 Fechar</button>` : ''}</td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhum mês fechado ainda para este CNPJ.</p>'}
        ${r.log.length ? `<details><summary>Histórico (${r.log.length})</summary><ul>${r.log.map((l) => `<li>${dsDateTime(l.at * 1000)} — ${brP(l.period)} ${l.action} por ${esc(l.user_name || '')}${l.reason ? `: ${esc(l.reason)}` : ''}</li>`).join('')}</ul></details>` : ''}`;
    } catch (err) { el('ctbFOut').innerHTML = `<p>${esc(err.message)}</p>`; }
  }

  // ======================================================== FECHAMENTO DO MÊS (depreciação, provisões, encerramento)
  const fmEnt = () => $('#ctbFE')?.value || '';
  const fmMonth = () => $('#ctbFM')?.value || cx.meta.today.slice(0, 7);
  const brM = (p) => (p ? p.split('-').reverse().join('/') : '—');
  const linesTxt = (ls) => (ls || []).map((l) => `${l.debit_cents ? 'D' : 'C'} ${esc(l.account_label || '')} ${brl(l.debit_cents || l.credit_cents)}`).join('<br>');
  async function loadFechamento() {
    const box = el('ctbFMOut'); if (!box) return;
    try {
      const r = await api(`/api/contabil/fechamento?${qs({ entity_id: fmEnt() })}`);
      cx.fm = r;
      if (!r.entity) { box.innerHTML = '<p class="muted">Cadastre a empresa do grupo (CNPJ) em Ajustes › 🏢 Empresas e unidades.</p>'; return; }
      const s = r.settings; const P = r.can_post;
      const encTag = (mo) => `<span class="fr-al ${mo.encerramento === 'encerrado' ? 'fr-al-info' : mo.encerramento === 'aberto' ? '' : 'fr-al-soon'}">${esc(mo.encerramento_label)}</span>`;
      const models = r.models.length ? `<div class="ds-table-wrap"><table class="ds-table"><tr><th>Modelo</th><th>Tipo</th><th>Débito / Crédito</th><th>% ou valor</th><th>Reverte no mês seguinte?</th><th>Falta</th><th></th></tr>${r.models.map((m) => `
        <tr class="${m.active ? '' : 'inactive'}"><td><b>${esc(m.name)}</b>${m.unit_name ? `<br><small>🏬 ${esc(m.unit_name)}</small>` : ''}${m.legal_ref ? `<br><small class="muted">${esc(m.legal_ref)} — conferir com o contador</small>` : ''}</td><td><small>${esc(m.kind_label)}</small></td>
        <td><small>D ${esc(m.debit_label || '—')}<br>C ${esc(m.credit_label || '—')}</small></td>
        <td class="ds-num">${m.kind === 'valor_fixo' ? brl(m.amount_cents) : m.rate_pct != null ? `${esc(m.rate_pct)}%` : '—'}${m.kind === 'recebiveis_vencidos' ? `<br><small>vencidos há mais de ${m.overdue_days ?? '—'} dia(s)</small>` : ''}</td>
        <td>${m.reverse_next ? 'Sim' : 'Não'}</td><td><small>${m.missing.length ? `⚠️ ${esc(m.missing.join(', '))}` : '✅'}</small></td>
        <td>${P ? `<button type="button" class="btn small" data-cfm-model="${m.id}">✏️</button>` : ''}</td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhum modelo de provisão para este CNPJ.</p>';
      const folhaInputs = r.models.filter((m) => m.active && m.kind === 'folha').map((m) => `<label>Folha de ${esc(fmMonth().split('-').reverse().join('/'))} — ${esc(m.name)} <input data-cfm-base="${m.id}" inputmode="decimal" placeholder="R$ 0,00" style="width:120px" /></label>`).join('');
      box.innerHTML = `
        <div class="ds-table-wrap"><table class="ds-table"><tr><th>Mês</th><th>Depreciação (veículos)</th><th>Provisões</th><th>Encerramento</th><th>Bloqueio</th><th>Rascunhos</th></tr>
        ${r.months.map((mo) => `<tr><td>${brM(mo.period)}</td><td>${mo.veiculos_depreciados ? `${mo.veiculos_depreciados} carro(s)` : '—'}</td><td>${mo.provisoes_modelos ? `${mo.provisoes_geradas}/${mo.provisoes_modelos}` : '—'}</td>
          <td>${encTag(mo)}</td><td>${mo.bloqueado ? '🔒 Encerrado/fechado' : mo.reaberto ? 'Reaberto' : 'Aberto'}</td><td>${mo.rascunhos || ''}</td></tr>`).join('')}</table></div>

        <h4>🚗 Depreciação</h4>
        <p>Bens não veiculares (móveis, equipamentos, informática): no módulo <button type="button" class="btn small" data-cfm="patrimonio">🏷️ Patrimônio › Depreciação</button>, que gera o rascunho mensal por CNPJ.</p>
        ${r.vehicles.ready ? `<p>Veículos da frota: ${r.vehicles.com_dados} de ${r.vehicles.total} com valor e data de compra (Frota › carro › Rentabilidade)${r.vehicles.com_venda ? ` · ${r.vehicles.com_venda} vendido(s)/baixado(s) com data: a depreciação para na data da venda (o mês da venda é proporcional aos dias)` : ''}${r.vehicles.vendidos_sem_data ? ` · ⚠️ ${r.vehicles.vendidos_sem_data} marcado(s) como vendido sem a data da venda (registre em Frota › carro › Venda/baixa)` : ''}. O CNPJ do carro vem da unidade dele (senão, o CNPJ padrão).</p>
        <form id="ctbVeicForm" class="ds-toolbar" novalidate>
          <label>Despesa/custo de depreciação <select name="veic_expense_account_id" ${P ? '' : 'disabled'}>${accOpts(s.veic_expense_account_id, '— escolha —')}</select></label>
          <label>Depreciação acumulada <select name="veic_accum_account_id" ${P ? '' : 'disabled'}>${accOpts(s.veic_accum_account_id, '— escolha —')}</select></label>
          <label>Vida útil (meses) <input name="veic_life_months" inputmode="numeric" style="width:80px" value="${s.veic_life_months ?? ''}" placeholder="informe" ${P ? '' : 'disabled'} /></label>
          <label title="Método linear: 20% ao ano = 60 meses. Se preencher a taxa, a vida útil é calculada por ela.">ou taxa anual (%) <input name="veic_rate_pct" inputmode="decimal" style="width:70px" value="" placeholder="${esc(s.veic_rate_pct ?? 'informe')}" ${P ? '' : 'disabled'} /></label>
          <label>Residual (% da compra) <input name="veic_residual_pct" inputmode="decimal" style="width:80px" value="${esc(s.veic_residual_pct ?? '')}" placeholder="informe" ${P ? '' : 'disabled'} /></label>
          <label>Começa <select name="veic_start" ${P ? '' : 'disabled'}>${opt(r.vehicle_start, s.veic_start, '— escolha —')}</select></label>
          ${P ? '<button class="btn small">💾 Salvar ajustes</button> <button type="button" class="btn small" data-cfm="veic-previa">🔎 Prévia do mês</button>' : ''}
        </form>
        <p class="muted small-note">Vida útil, residual e início: a empresa informa e confere com o contador. Nenhum prazo ou taxa fiscal vem pré-preenchido.</p>
        <div id="ctbVeicOut"></div>
        <h4>🏷️ Baixa dos carros vendidos/baixados</h4>
        <p class="muted small-note">Com a data e o valor da venda registrados na Frota, o sistema propõe o rascunho da baixa: tira o custo do carro do imobilizado e a depreciação acumulada até a venda; a diferença vai para o custo dos veículos vendidos (o valor da venda entra como receita pelo Financeiro/caixa) <b>ou</b> para ganho/perda de capital — o modo é escolha da empresa com o contador. Gere antes a depreciação do mês da venda.</p>
        <form id="ctbBaixaForm" class="ds-toolbar" novalidate>
          <label>Imobilizado — veículos <select name="veic_asset_account_id" ${P ? '' : 'disabled'}>${accOpts(s.veic_asset_account_id, '— escolha —')}</select></label>
          <label>Modo da baixa <select name="veic_baixa_modo" ${P ? '' : 'disabled'}>${opt(r.disposal_modes || {}, s.veic_baixa_modo, '— escolha —')}</select></label>
          <label>Custo dos veículos vendidos (modo custo) <select name="veic_cost_sold_account_id" ${P ? '' : 'disabled'}>${accOpts(s.veic_cost_sold_account_id, '— escolha —')}</select></label>
          <label>Contrapartida da venda (modo ganho/perda) <select name="veic_sale_account_id" ${P ? '' : 'disabled'}>${accOpts(s.veic_sale_account_id, '— escolha —')}</select></label>
          <label>Ganho na venda <select name="veic_gain_account_id" ${P ? '' : 'disabled'}>${accOpts(s.veic_gain_account_id, '— escolha —')}</select></label>
          <label>Perda na venda/baixa <select name="veic_loss_account_id" ${P ? '' : 'disabled'}>${accOpts(s.veic_loss_account_id, '— escolha —')}</select></label>
          ${P ? '<button class="btn small">💾 Salvar</button> <button type="button" class="btn small" data-cfm="baixa-previa">🔎 Prévia das baixas</button>' : ''}
        </form>
        <div id="ctbBaixaOut"></div>` : '<p class="muted">A frota ainda não tem valor e data de compra dos carros; a depreciação dos veículos fica para depois.</p>'}

        <h4>🧮 Provisões do mês</h4>
        ${models}
        ${P ? '<p class="row"><button type="button" class="btn small" data-cfm="novo-modelo">➕ Novo modelo de provisão</button></p>' : ''}
        <div id="ctbModelForm"></div>
        ${P && r.models.some((m) => m.active) ? `<div class="ds-toolbar">${folhaInputs}<button type="button" class="btn" data-cfm="prov-previa">🔎 Gerar provisões do mês (prévia)</button></div>` : ''}
        <div id="ctbProvOut"></div>

        <h4>📕 Encerramento do resultado</h4>
        <form id="ctbEncForm" class="ds-toolbar" novalidate>
          <label>De <input type="month" name="from" value="${fmMonth()}" /></label>
          <label>Até <input type="month" name="to" value="${fmMonth()}" /></label>
          <label>Conta de apuração / lucros ou prejuízos <select name="account_id" ${P ? '' : 'disabled'}>${accOpts(s.apuracao_account_id, '— escolha —')}</select></label>
          <label><input type="checkbox" name="bloquear" value="1" /> bloquear os meses quando o encerramento for lançado</label>
          <label title="115: um rascunho por unidade (e um para os lançamentos sem unidade); a soma é igual ao encerramento único do CNPJ"><input type="checkbox" name="por_unidade" value="1" /> dividir por unidade</label>
          ${P ? '<button type="button" class="btn" data-cfm="enc-previa">🔎 Prévia</button>' : ''}
        </form>
        <p class="muted small-note">Apura receitas, custos e despesas (DRE) e propõe o lançamento que zera as contas de resultado contra a conta escolhida. Para um mês, use De = Até; para o exercício, de janeiro a dezembro. A DRE continua mostrando o resultado apurado depois do encerramento. Reabrir mês bloqueado: só o administrador, com motivo.</p>
        <div id="ctbEncOut"></div>
        ${r.closings.length ? `<details><summary>Encerramentos gerados (${r.closings.length})</summary><div class="ds-table-wrap"><table class="ds-table"><tr><th>Período</th><th>Lançamento</th><th class="ds-num">Resultado</th><th>Situação</th><th>Bloqueio</th></tr>${r.closings.map((c) => `
          <tr><td>${brM(c.from)}${c.from === c.to ? '' : ` a ${brM(c.to)}`}${c.por_unidade ? `<br><small>🏬 ${esc(c.unit_name || '')}</small>` : ''}</td><td><button type="button" class="link" data-ctb-entry-open="${c.entry_id}">${esc(c.code)}</button></td><td class="ds-num">${brl(c.result_cents)}</td><td>${esc(c.status_label || '')}</td>
          <td>${c.locked_at ? '🔒 bloqueado' : c.status === 'lancado' && r.can_close ? `<button type="button" class="btn small" data-cfm-lock="${c.id}">🔒 Bloquear meses</button>` : c.lock_on_post ? '<small>ao lançar</small>' : ''}</td></tr>`).join('')}</table></div></details>` : ''}`;
    } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; }
  }
  function modelForm(m = null) {
    const r = cx.fm;
    el('ctbModelForm').innerHTML = `<form class="ds-card fin-card" id="ctbModelEdit" novalidate data-id="${m?.id || ''}">
      <h4 style="margin:0 0 6px">${m ? `✏️ ${esc(m.name)}` : '➕ Novo modelo de provisão'}</h4>
      <div class="ds-toolbar">
        <label style="flex:1">Nome * <input name="name" maxlength="120" value="${esc(m?.name || '')}" placeholder="ex.: Provisão de férias e 13º" required /></label>
        <label>Tipo * <select name="kind">${opt(r.provision_kinds, m?.kind, m ? null : '— escolha —')}</select></label>
        <label>Débito <select name="debit_account_id">${accOpts(m?.debit_account_id, '— escolha —')}</select></label>
        <label>Crédito <select name="credit_account_id">${accOpts(m?.credit_account_id, '— escolha —')}</select></label>
        <label>Percentual (%) <input name="rate_pct" inputmode="decimal" style="width:90px" value="${esc(m?.rate_pct ?? '')}" placeholder="informe" /></label>
        <label>Valor mensal (fixo) <input name="amount" inputmode="decimal" style="width:110px" value="${m?.amount_cents ? money2(m.amount_cents) : ''}" placeholder="R$ 0,00" /></label>
        <label>Vencidos há mais de (dias) <input name="overdue_days" inputmode="numeric" style="width:80px" value="${m?.overdue_days ?? ''}" placeholder="informe" /></label>
        <label><input type="checkbox" name="reverse_next" value="1"${m?.reverse_next ? ' checked' : ''} /> reverter no mês seguinte</label>
        ${(cx.meta.units || []).length ? `<label title="Opcional (115): o rascunho leva a unidade; em recebíveis vencidos, a base é só a da unidade">Unidade <select name="unit_id"><option value="">CNPJ inteiro (sem unidade)</option>${cx.meta.units.map((u) => `<option value="${u.id}"${m?.unit_id === u.id ? ' selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>` : ''}
        <label style="flex:1">Referência (lei/norma, se houver) <input name="legal_ref" maxlength="300" value="${esc(m?.legal_ref || '')}" placeholder="conferir com o contador" /></label>
        ${m ? `<label>Situação <select name="active"><option value="1"${m.active ? ' selected' : ''}>Ativo</option><option value="0"${m.active ? '' : ' selected'}>Inativo</option></select></label>` : ''}
      </div>
      <p class="row"><button class="btn primary">💾 Salvar</button> <button type="button" class="btn" data-cfm="fecha-modelo">Cancelar</button></p>
      <p class="muted small-note">Nada vem preenchido: percentual, valor, dias e contas são decisão da empresa com o contador. O CNPJ é o escolhido acima.</p></form>`;
  }
  const provTable = (r) => `<div class="ds-table-wrap"><table class="ds-table"><tr><th>Modelo</th><th>Tipo</th><th class="ds-num">Base</th><th class="ds-num">Valor</th><th>Partidas</th><th>Situação</th></tr>${r.items.map((it) => `
    <tr><td>${esc(it.model_name)}</td><td><small>${it.type === 'reversao' ? 'Reversão do mês anterior' : 'Provisão do mês'}</small></td>
    <td class="ds-num">${it.base_cents != null ? brl(it.base_cents) : '—'}${it.rate_pct ? ` × ${esc(it.rate_pct)}%` : ''}${it.base_detail ? `<br><small class="muted">${esc(it.base_detail)}</small>` : ''}</td>
    <td class="ds-num">${it.amount_cents ? brl(it.amount_cents) : '—'}</td><td><small>${linesTxt(it.lines)}</small></td>
    <td>${{ novo: '🆕 será gerado', criado: `✅ ${esc(it.entry_code || '')}`, ja_gerado: '✔️ já gerado', pendente: `⏸️ ${esc(it.reason || '')}`, zero: esc(it.reason || '') }[it.status] || esc(it.status)}</td></tr>`).join('')}</table></div>`;
  async function provRun(dry) {
    const bases = Object.fromEntries($$('[data-cfm-base]').map((i) => [i.dataset.cfmBase, i.value]).filter(([, v]) => v));
    try {
      const r = await api('/api/contabil/fechamento/provisoes/gerar', { method: 'POST', body: { entity_id: fmEnt(), period: fmMonth(), bases, dry: dry ? '1' : '' } });
      const novos = r.items.filter((i) => i.status === 'novo').length;
      el('ctbProvOut').innerHTML = `<div class="ds-card fin-card"><b>${dry ? `Prévia de ${brM(r.period)}: ${novos} rascunho(s) seriam criados.` : `✅ ${r.created} rascunho(s) criado(s). Revise e lance na aba 📝 Lançamentos.`}</b>
        ${r.items.length ? provTable(r) : '<p class="muted">Nenhum modelo ativo para este CNPJ.</p>'}
        ${dry && novos ? '<p class="row"><button type="button" class="btn primary" data-cfm="prov-gerar">✅ Confirmar e gerar os rascunhos</button></p>' : ''}
        <p class="muted small-note">${esc(r.note)}</p></div>`;
      if (!dry) { refreshBadge(); loadFechamentoKeep('ctbProvOut'); }
    } catch (err) { fail(err); }
  }
  async function veicRun(dry) {
    try {
      const r = await api('/api/contabil/fechamento/depreciacao-veiculos/gerar', { method: 'POST', body: { entity_id: fmEnt(), period: fmMonth(), dry: dry ? '1' : '' } });
      el('ctbVeicOut').innerHTML = `<div class="ds-card fin-card">
        ${r.missing.length ? `<p>⚠️ Falta nos ajustes: ${esc(r.missing.join(', '))}.</p>` : `<b>${dry ? `Prévia de ${brM(r.period)}: ${r.groups.length} rascunho(s) (um por CNPJ e unidade do carro).` : `✅ ${r.created} rascunho(s) criado(s).`}</b>`}
        ${r.already ? ` ${r.already} carro(s) já tinham depreciação deste mês.` : ''}
        ${r.groups.length ? `<div class="ds-table-wrap"><table class="ds-table"><tr><th>CNPJ / unidade</th><th>Carros</th><th class="ds-num">Total</th><th>Partidas</th></tr>${r.groups.map((g) => `<tr><td><small>${esc(g.entity_name || '')}${g.unit_name ? `<br>🏬 ${esc(g.unit_name)}` : ''}</small></td><td><small>${g.items.map((i) => `${esc(i.plate)} ${brl(i.amount_cents)}`).join('<br>')}</small></td><td class="ds-num">${brl(g.total_cents)}</td><td><small>${linesTxt(g.lines)}</small></td></tr>`).join('')}</table></div>` : ''}
        ${r.pending.length ? `<details><summary>⏸️ Pendentes (${r.pending.length})</summary><ul>${r.pending.map((p) => `<li>${esc(p.plate)}${p.amount_cents ? ` (${brl(p.amount_cents)})` : ''}: ${esc(p.reason)}</li>`).join('')}</ul></details>` : ''}
        ${dry && r.groups.length && !r.missing.length ? '<p class="row"><button type="button" class="btn primary" data-cfm="veic-gerar">✅ Confirmar e gerar os rascunhos</button></p>' : ''}
        <p class="muted small-note">${esc(r.note)}</p></div>`;
      if (!dry) { refreshBadge(); loadFechamentoKeep('ctbVeicOut'); }
    } catch (err) { fail(err); }
  }
  async function baixaRun(dry) {
    try {
      const r = await api('/api/contabil/fechamento/baixa-veiculos/gerar', { method: 'POST', body: { entity_id: fmEnt(), dry: dry ? '1' : '' } });
      const it = (x) => `<tr><td><b>${esc(x.plate)}</b><br><small>${esc(x.description || '')}</small></td><td>${brDate(x.sale_date)}<br><small>${x.sale_cents == null ? 'sem valor' : brl(x.sale_cents)}</small></td>
        <td><small>custo ${brl(x.cost_cents)}<br>depreciação ${brl(x.accum_cents)}<br>valor contábil ${brl(x.book_cents)}</small></td><td><b>${x.result_cents >= 0 ? 'ganho' : 'perda'} ${brl(Math.abs(x.result_cents))}</b></td>
        <td><small>${linesTxt(x.lines)}</small>${x.warnings?.length ? `<br><small>⚠️ ${x.warnings.map(esc).join('<br>⚠️ ')}</small>` : ''}</td></tr>`;
      el('ctbBaixaOut').innerHTML = `<div class="ds-card fin-card">
        ${r.missing.length ? `<p>⚠️ Falta nos ajustes: ${esc(r.missing.join(', '))}.</p>` : `<b>${dry ? `Prévia: ${r.items.length} baixa(s) a gerar (um rascunho por carro, na data da venda).` : `✅ ${r.created} rascunho(s) criado(s). Revise e lance na aba 📝 Lançamentos.`}</b>`}
        ${r.already ? ` ${r.already} carro(s) já têm a baixa gerada.` : ''}
        ${r.items.length ? `<div class="ds-table-wrap"><table class="ds-table"><tr><th>Carro</th><th>Venda</th><th class="ds-num">Valores</th><th class="ds-num">Resultado</th><th>Partidas</th></tr>${r.items.map(it).join('')}</table></div>` : ''}
        ${r.divergences.length ? `<p><b>⚠️ Divergências</b></p><ul>${r.divergences.map((d) => `<li>${esc(d.plate)} — ${esc(d.reason)} (<button type="button" class="link" data-ctb-entry-open="${d.entry_id}">${esc(d.code)}</button>): ${esc(d.action)}</li>`).join('')}</ul>` : ''}
        ${r.pending.length ? `<details><summary>⏸️ Pendentes (${r.pending.length})</summary><ul>${r.pending.map((p) => `<li>${esc(p.plate)}: ${esc(p.reason)}</li>`).join('')}</ul></details>` : ''}
        ${dry && r.items.length && !r.missing.length ? '<p class="row"><button type="button" class="btn primary" data-cfm="baixa-gerar">✅ Confirmar e gerar os rascunhos</button></p>' : ''}
        <p class="muted small-note">${esc(r.note)}</p></div>`;
      if (!dry) { refreshBadge(); loadFechamentoKeep('ctbBaixaOut'); }
    } catch (err) { fail(err); }
  }
  // ======================================================== LOTE MENSAL AO ESCRITÓRIO
  async function loadLotes() {
    const box = el('ctbLoteOut'); if (!box) return;
    const period = fmMonth(); const ent = fmEnt();
    if (!ent) { box.innerHTML = '<p class="muted">Escolha o CNPJ.</p>'; return; }
    try {
      const [m, c] = await Promise.all([api('/api/contabil/lotes/meta'), api(`/api/contabil/lotes/conferir?${qs({ entity_id: ent, period })}`)]);
      cx.lotes = { meta: m, check: c };
      const S = m.can_send;
      const fmt = (u) => (u ? dsDateTime(u * 1000) : '');
      box.innerHTML = `
        <form id="ctbOfficeForm" class="ds-toolbar" novalidate>
          <label>Escritório de contabilidade <input name="office" maxlength="120" value="${esc(m.office || '')}" placeholder="ex.: Agilize" ${S ? '' : 'disabled'} /></label>
          ${S ? '<button class="btn small">💾 Salvar</button>' : ''}
        </form>
        <p><b>${esc(c.entity.name)} · ${brM(period)}</b> — ${c.readiness.lancados} lançamento(s) lançado(s)${c.readiness.fechado ? ' · 🔒 mês fechado' : ''}</p>
        ${c.warnings.length ? `<ul>${c.warnings.map((w) => `<li>⚠️ ${esc(w)}</li>`).join('')}</ul><p class="muted small-note">Com avisos, o lote sai marcado <b>PROVISÓRIO</b>. O ideal é resolver e fechar o mês antes.</p>` : '<p>✅ Mês pronto para enviar.</p>'}
        ${S ? '<p class="row"><button type="button" class="btn primary" data-ctb-lote="gerar">📦 Gerar o lote do mês</button></p>' : ''}
        ${c.batches.length ? `<div class="ds-table-wrap"><table class="ds-table"><tr><th>Versão</th><th>Gerado</th><th>Partidas</th><th>Débitos = créditos</th><th>Situação</th><th></th></tr>${c.batches.map((b) => `
          <tr class="${b.status === 'substituido' ? 'inactive' : ''}"><td><b>v${b.version}</b>${b.provisional ? ' <small>(provisório)</small>' : ''}${b.reason ? `<br><small class="muted">${esc(b.reason)}</small>` : ''}</td>
          <td><small>${fmt(b.created_at)}<br>${esc(b.created_by_name || '')}</small></td><td>${b.lines}</td><td class="ds-num">${brl(b.debit_cents)}${b.debit_cents === b.credit_cents ? ' ✅' : ' ⚠️'}</td>
          <td>${esc(b.status_label)}${b.status === 'enviado' ? `<br><small>${brDate(b.sent_date)} · ${esc(b.sent_via_label || '')} · ${esc(b.sent_by_name || '')}${b.sent_note ? ` — ${esc(b.sent_note)}` : ''}</small>` : ''}</td>
          <td><a class="btn small" href="/api/contabil/lotes/${b.id}/arquivo.zip">⬇️ Baixar</a>${S && b.status === 'gerado' ? ` <button type="button" class="btn small" data-ctb-lote-enviado="${b.id}">📨 Marcar enviado</button>` : ''}</td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhum lote gerado para este mês.</p>'}
        <p class="muted small-note">${esc(c.note)}</p>`;
    } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; }
  }
  async function gerarLote(extra = {}) {
    const body = { entity_id: fmEnt(), period: fmMonth(), ...extra };
    try {
      const r = await api('/api/contabil/lotes', { method: 'POST', body });
      dsToast(r.unchanged ? `Nada mudou desde a versão ${r.batch.version}: é o mesmo lote` : `Lote v${r.batch.version} gerado${r.batch.provisional ? ' (provisório)' : ''}`);
      loadLotes();
    } catch (err) {
      if (err.data?.code === 'MOTIVO_NOVA_VERSAO' || /explique por que/.test(err.message)) {
        const motivo = await dsPrompt({ titulo: 'Nova versão do lote', texto: err.message, rotulo: 'Motivo', confirmar: 'Gerar nova versão' }); if (!motivo) return;
        return gerarLote({ ...extra, motivo });
      }
      fail(err);
    }
  }
  $('#ctbDlg').addEventListener('click', async (ev) => {
    const g = ev.target.closest('[data-ctb-lote]'); if (g) return gerarLote();
    const e = ev.target.closest('[data-ctb-lote-enviado]'); if (!e) return;
    const ch = cx.lotes.meta.channels;
    const f = await window.finFormDlg({ titulo: 'Registrar o envio do lote ao contador', confirmar: 'Registrar envio', corpo: `
      <label class="ds-field"><span>Por onde foi enviado</span><select name="via">${Object.entries(ch).map(([k, v]) => `<option value="${esc(k)}"${k === 'email' ? ' selected' : ''}>${esc(typeof v === 'string' ? v : k)}</option>`).join('')}</select></label>
      <label class="ds-field"><span>Observação (opcional)</span><input name="note" maxlength="300" placeholder="ex.: para quem, número do protocolo" /></label>` });
    if (!f) return;
    const via = f.via; const note = f.note || '';
    act(() => api(`/api/contabil/lotes/${e.dataset.ctbLoteEnviado}/enviado`, { method: 'POST', body: { via: via.trim().toLowerCase(), note } }), 'Envio registrado', loadLotes);
  });
  const encBody = (dry) => { const f = $('#ctbEncForm'); return { entity_id: fmEnt(), from: f.from.value, to: f.to.value, account_id: f.account_id.value, bloquear: f.bloquear.checked ? '1' : '', por_unidade: f.por_unidade?.checked ? '1' : '', dry: dry ? '1' : '' }; };
  async function encRun(dry) {
    try {
      const r = await api('/api/contabil/fechamento/encerramento/gerar', { method: 'POST', body: encBody(dry) });
      const st = { novo: '🆕 será gerado', recalcular: '♻️ o rascunho existente será recalculado', rascunho_existente: `✔️ o rascunho ${esc(r.draft?.code || '')} já está certo`, encerrado: '✔️ resultado já zerado (encerrado)', sem_resultado: 'Sem receitas, custos ou despesas lançados no período', pendente: '⏸️ pendente' }[r.status] || esc(r.status);
      el('ctbEncOut').innerHTML = `<div class="ds-card fin-card">
        <p><b>${esc(r.entity.name)} · ${brM(r.from)}${r.from === r.to ? '' : ` a ${brM(r.to)}`}</b> — receitas ${brl(r.dre.receitas_cents)} · custos ${brl(r.dre.custos_cents)} · despesas ${brl(r.dre.despesas_cents)} · <b>resultado ${brl(r.dre.resultado_cents)}</b></p>
        <p>${r.por_unidade && (r.created || r.updated) ? `✅ Rascunhos por unidade: ${r.groups.map((g) => `${esc(g.unit_name)} ${esc(g.entry_code || g.draft?.code || '')}`).join(' · ')}. Revise e lance na aba 📝 Lançamentos.` : r.created ? `✅ Rascunho ${esc(r.entry_code)} criado. Revise e lance na aba 📝 Lançamentos.` : r.updated ? `♻️ Rascunho ${esc(r.entry_code)} recalculado.` : st}</p>
        ${r.por_unidade && r.groups?.length ? `<div class="ds-table-wrap"><table class="ds-table"><tr><th>Unidade</th><th class="ds-num">Resultado a zerar</th><th>Situação</th></tr>${r.groups.map((g) => `<tr><td>${esc(g.unit_name)}</td><td class="ds-num">${brl(g.result_cents)}</td><td><small>${{ novo: '🆕 será gerado', recalcular: '♻️ será recalculado', rascunho_existente: `✔️ ${esc(g.draft?.code || '')} já está certo` }[g.status] || esc(g.status)}</small></td></tr>`).join('')}</table></div><p class="muted small-note">Partidas abaixo: a soma de todas as unidades (igual ao encerramento único do CNPJ).</p>` : ''}
        ${r.warnings.length ? `<ul>${r.warnings.map((w) => `<li>⚠️ ${esc(w)}</li>`).join('')}</ul>` : ''}
        ${r.lines.length ? `<div class="ds-table-wrap"><table class="ds-table"><tr><th>Conta</th><th class="ds-num">Débito</th><th class="ds-num">Crédito</th></tr>${r.lines.map((l) => `<tr><td>${esc(l.account_label)}</td><td class="ds-num">${l.debit_cents ? brl(l.debit_cents) : ''}</td><td class="ds-num">${l.credit_cents ? brl(l.credit_cents) : ''}</td></tr>`).join('')}</table></div><p>A zerar: ${r.result_cents >= 0 ? 'lucro' : 'prejuízo'} de <b>${brl(Math.abs(r.result_cents))}</b> (data ${brDate(r.date)}).</p>` : ''}
        ${dry && ['novo', 'recalcular'].includes(r.status) ? '<p class="row"><button type="button" class="btn primary" data-cfm="enc-gerar">✅ Confirmar e gerar o rascunho</button></p>' : ''}</div>`;
      if (!dry) { refreshBadge(); loadFechamentoKeep('ctbEncOut'); }
    } catch (err) { fail(err); }
  }
  /** Recarrega o quadro mantendo o resultado mostrado numa das caixas. */
  async function loadFechamentoKeep(id) { const keep = el(id)?.innerHTML || ''; await loadFechamento(); if (el(id)) el(id).innerHTML = keep; }
  $('#ctbDlg').addEventListener('click', async (ev) => {
    const t = ev.target;
    const md = t.closest('[data-cfm-model]'); if (md) return modelForm(cx.fm.models.find((m) => m.id === Number(md.dataset.cfmModel)));
    const lk = t.closest('[data-cfm-lock]'); if (lk) {
      if (!(await dsConfirm({ titulo: 'Bloquear os meses do encerramento', texto: 'Depois, só o administrador reabre, com motivo.', confirmar: 'Bloquear meses', perigo: true }))) return;
      return act(() => api(`/api/contabil/fechamento/encerramento/${lk.dataset.cfmLock}/bloquear`, { method: 'POST', body: {} }), null, (r) => { dsToast(`${r.locked.length} mês(es) bloqueado(s)`); if (r.skipped.length) dsConfirm({ titulo: 'Meses que ficaram de fora', texto: r.skipped.map((x) => `${brM(x.period)}: ${x.reason}`).join('; '), confirmar: 'Entendi' }); loadClose(); loadFechamento(); });
    }
    const b = t.closest('[data-cfm]'); if (!b) return;
    const a = b.dataset.cfm;
    if (a === 'patrimonio') return window.openPatrimonio ? window.openPatrimonio('patDep') : dsToast('Sem acesso ao módulo Patrimônio.', 'warn');
    if (a === 'novo-modelo') return modelForm();
    if (a === 'fecha-modelo') { el('ctbModelForm').innerHTML = ''; return; }
    if (a === 'prov-previa') return provRun(true);
    if (a === 'prov-gerar') { if (!(await dsConfirm({ titulo: 'Gerar rascunhos das provisões', texto: 'Nada é lançado: você revisa depois.', confirmar: 'Gerar rascunhos' }))) return; return provRun(false); }
    if (a === 'veic-previa') return veicRun(true);
    if (a === 'veic-gerar') { if (!(await dsConfirm({ titulo: 'Gerar rascunhos da depreciação dos veículos', texto: 'Nada é lançado: você revisa depois.', confirmar: 'Gerar rascunhos' }))) return; return veicRun(false); }
    if (a === 'baixa-previa') return baixaRun(true);
    if (a === 'baixa-gerar') { if (!(await dsConfirm({ titulo: 'Gerar rascunhos da baixa dos carros vendidos', texto: 'Nada é lançado: você revisa depois.', confirmar: 'Gerar rascunhos' }))) return; return baixaRun(false); }
    if (a === 'enc-previa') return encRun(true);
    if (a === 'enc-gerar') { if (!(await dsConfirm({ titulo: 'Gerar rascunho do encerramento do resultado', texto: 'Nada é lançado: você revisa depois.', confirmar: 'Gerar rascunhos' }))) return; return encRun(false); }
  });
  $('#ctbDlg').addEventListener('submit', (ev) => {
    const f = ev.target;
    if (f.id === 'ctbVeicForm' || f.id === 'ctbBaixaForm') {
      ev.preventDefault();
      const body = Object.fromEntries(new FormData(f));
      if (body.veic_rate_pct) delete body.veic_life_months; else delete body.veic_rate_pct;
      return act(() => api('/api/contabil/fechamento/ajustes', { method: 'PUT', body }), 'Ajustes salvos', loadFechamento);
    }
    if (f.id === 'ctbOfficeForm') {
      ev.preventDefault();
      return act(() => api('/api/contabil/lotes/escritorio', { method: 'PUT', body: Object.fromEntries(new FormData(f)) }), 'Escritório salvo', loadLotes);
    }
    if (f.id === 'ctbModelEdit') {
      ev.preventDefault();
      const body = { ...Object.fromEntries(new FormData(f)), entity_id: fmEnt(), reverse_next: f.reverse_next.checked ? '1' : '' };
      const id = f.dataset.id;
      if (id) delete body.entity_id;
      return act(() => (id ? api(`/api/contabil/fechamento/provisoes/modelos/${id}`, { method: 'PUT', body }) : api('/api/contabil/fechamento/provisoes/modelos', { method: 'POST', body })), 'Modelo salvo', loadFechamento);
    }
    return null;
  });
  $('#ctbDlg').addEventListener('change', (ev) => {
    const s = ev.target.closest('#ctbEncForm [name=account_id]'); if (!s || !cx.meta.can_post) return;
    act(() => api('/api/contabil/fechamento/ajustes', { method: 'PUT', body: { apuracao_account_id: s.value } }), 'Conta de apuração salva');
  });

  // ======================================================== AÇÕES
  const act = async (fn, msg, after) => { try { const r = await fn(); if (msg) dsToast(msg); refreshBadge(); if (after) await after(r); } catch (err) { fail(err); } };
  $('#ctbDlg').addEventListener('click', async (ev) => {
    const t = ev.target;
    const g = t.closest('[data-ctb-go]'); if (g) return go(g.dataset.ctbGo);
    const eo = t.closest('[data-ctb-entry-open]'); if (eo && !t.closest('a,input')) { pane('ctbLanc'); return openEntry(Number(eo.dataset.ctbEntryOpen)); }
    const er = t.closest('[data-ctb-entry]'); if (er && !t.closest('a,button,input')) return openEntry(Number(er.dataset.ctbEntry));
    const rz = t.closest('[data-ctb-razao]'); if (rz) return loadRazao(rz.dataset.ctbRazao);
    const ea = t.closest('[data-ctb-edacc]'); if (ea) return accForm(cx.accounts.find((a) => a.id === Number(ea.dataset.ctbEdacc)));
    const ro = t.closest('[data-ctb-reabrir]'); if (ro) {
      const reason = await dsPrompt({ titulo: `Reabrir ${ro.dataset.ctbReabrir.split('-').reverse().join('/')}`, texto: 'O motivo fica registrado.', rotulo: 'Motivo da reabertura', confirmar: 'Reabrir mês', perigo: true }); if (!reason) return;
      return act(() => api('/api/contabil/periodos/reabrir', { method: 'POST', body: { entity_id: $('#ctbFE').value, period: ro.dataset.ctbReabrir, reason } }), 'Mês reaberto', () => { loadClose(); loadFechamento(); });
    }
    const fc = t.closest('[data-ctb-fechar]'); if (fc) return act(() => api('/api/contabil/periodos/fechar', { method: 'POST', body: { entity_id: $('#ctbFE').value, period: fc.dataset.ctbFechar } }), 'Mês fechado', () => { loadClose(); loadFechamento(); });
    const b = t.closest('[data-ctb]'); if (!b) return;
    const a = b.dataset.ctb; const e = cx.cur;
    if (a === 'lista') return renderEntries();
    if (a === 'novo') return cx.meta.has_plan ? entryForm() : dsToast('Cadastre o plano de contas antes (aba 🗂️ Plano de contas).', 'warn');
    if (a === 'editar') return entryForm(e);
    if (a === 'voltar-detalhe') return renderEntry();
    if (a === 'mais-linha') { $('#ctbLines').insertAdjacentHTML('beforeend', lineRow()); return totals(); }
    if (a === 'tira-linha') { b.closest('tr').remove(); return totals(); }
    if (a === 'lancar') return act(() => api(`/api/contabil/lancamentos/${e.id}/lancar`, { method: 'POST', body: {} }), 'Lançado', (r) => { cx.cur = r; renderEntry(); });
    if (a === 'descartar') { const reason = await dsPrompt({ titulo: 'Descartar o rascunho', texto: 'Ele fica guardado.', rotulo: 'Motivo', confirmar: 'Descartar', perigo: true }); if (!reason) return; return act(() => api(`/api/contabil/lancamentos/${e.id}/descartar`, { method: 'POST', body: { reason } }), 'Rascunho descartado', (r) => { cx.cur = r; renderEntry(); }); }
    if (a === 'restaurar') return act(() => api(`/api/contabil/lancamentos/${e.id}/restaurar`, { method: 'POST', body: {} }), 'Voltou a rascunho', (r) => { cx.cur = r; renderEntry(); });
    if (a === 'estornar') {
      const f = await window.finFormDlg({ titulo: 'Estornar o lançamento', texto: 'Cria o lançamento inverso; os dois ficam registrados.', confirmar: 'Estornar', corpo: `
        <label class="ds-field"><span>Motivo</span><textarea name="reason" rows="2" required></textarea></label>
        <label class="ds-field"><span>Data do estorno</span><input type="date" name="date" value="${cx.meta.today < e.date ? e.date : cx.meta.today}" /><small class="ds-hint">Precisa estar em mês aberto.</small></label>` });
      if (!f) return;
      const reason = f.reason; const date = f.date;
      return act(() => api(`/api/contabil/lancamentos/${e.id}/estornar`, { method: 'POST', body: { reason, date } }), 'Estorno lançado', (r) => { cx.cur = r; renderEntry(); });
    }
    if (a === 'lote') {
      const ids = $$('[data-ctb-sel]:checked').map((c) => Number(c.dataset.ctbSel));
      if (!ids.length) return dsToast('Marque os rascunhos que quer lançar.', 'warn');
      if (!(await dsConfirm({ titulo: `Lançar ${ids.length} rascunho(s)`, texto: 'Depois de lançado, só se corrige com estorno.', confirmar: 'Lançar' }))) return;
      return act(() => api('/api/contabil/lancamentos/lancar-lote', { method: 'POST', body: { ids } }), null, (r) => { dsToast(`${r.posted} lançado(s)`); if (r.errors.length) dsConfirm({ titulo: 'Rascunhos não lançados', texto: r.errors.map((x) => `#${x.id}: ${x.error}`).join('; '), confirmar: 'Entendi' }); loadEntries(); });
    }
    if (a === 'previa') return runGen(true);
    if (a === 'gerar') { if (!(await dsConfirm({ titulo: 'Gerar rascunhos do período', texto: 'Nada é lançado: você revisa depois.', confirmar: 'Gerar rascunhos' }))) return; return runGen(false); }
    if (a === 'sugerido') {
      if (!(await dsConfirm({ titulo: 'Carregar o plano sugerido para locadora', texto: 'É uma sugestão para revisar com o contador (não é o plano oficial). Contas que já existem não são alteradas; também preenche as regras vazias do de-para.', confirmar: 'Carregar plano sugerido' }))) return;
      return act(() => api('/api/contabil/contas/sugerido', { method: 'POST', body: {} }), null, async (r) => { dsToast(`${r.created} conta(s) criada(s), ${r.mapped} regra(s) de de-para`); await reloadPlan(); });
    }
    if (a === 'nova-conta') return accForm();
    if (a === 'fecha-conta') { el('ctbPForm').innerHTML = ''; return; }
    if (a === 'fechar') {
      const period = $('#ctbFM').value; if (!period) return dsToast('Escolha o mês', 'warn');
      if (!(await dsConfirm({ titulo: `Fechar ${period.split('-').reverse().join('/')} para este CNPJ`, texto: 'Depois, só o administrador reabre (com motivo).', confirmar: 'Fechar mês', perigo: true }))) return;
      return act(() => api('/api/contabil/periodos/fechar', { method: 'POST', body: { entity_id: $('#ctbFE').value, period } }), 'Mês fechado', () => { loadClose(); loadFechamento(); });
    }
  });
  $('#ctbDlg').addEventListener('change', (ev) => {
    const s = ev.target.closest('[data-ctb-map]'); if (!s) return;
    act(() => api('/api/contabil/de-para', { method: 'PUT', body: { key: s.dataset.ctbMap, account_id: s.value } }), 'Regra salva');
  });
  $('#ctbDlg').addEventListener('submit', async (ev) => {
    const f = ev.target; ev.preventDefault();
    if (f.id === 'ctbEntryForm') {
      const post = ev.submitter?.dataset.ctbSave === 'lancar';
      const body = { ...Object.fromEntries(new FormData(f)), lines: formLines(), lancar: post ? '1' : '' };
      if (post && !(await dsConfirm({ titulo: 'Lançar agora', texto: 'Depois de lançado, só se corrige com estorno.', confirmar: 'Lançar' }))) return;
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
  // padrão visual (docs/UX-PADRAO.md; window.finUx em public/caixa.js)
  document.addEventListener('DOMContentLoaded', () => window.finUx?.({
    dlg: 'ctbDlg', attr: 'ctbpane',
    info: {
      ctbLanc: ['Lançamentos contábeis', 'Partidas dobradas por CNPJ: rascunhos para revisar, lançados e estornos. Depois de lançado, só se corrige com estorno.'],
      ctbGerar: ['Gerar do Financeiro', 'Rascunhos contábeis a partir das movimentações do caixa, das faturas e das retenções, pelo de-para.'],
      ctbPlano: ['Plano de contas', 'Contas contábeis do grupo e as regras de de-para (sugestão para revisar com o contador).'],
      ctbBal: ['Balancete', 'Saldos anteriores, débitos, créditos e saldos atuais por conta, no período.'],
      ctbDre: ['DRE', 'Demonstração do resultado do período, gerencial.'],
      ctbFech: ['Fechamento do mês', 'Provisões, depreciação, encerramento do resultado, lote para o contador e bloqueio dos meses.'],
    },
  }));
})();
