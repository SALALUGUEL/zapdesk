// Financeiro › Contas e caixa, Conciliação, Fluxo de caixa e Categorias (Missão M08).
// Abas dentro do 💰 Financeiro (#finDlg). Usa os utilitários globais de app.js: $, $$, api, esc, toast, finPane.
// Documentação: docs/CAIXA.md
(() => {
  const cx = { meta: null, accounts: [], cats: [], movs: [], lines: [], flow: null };
  const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const short = (c) => { const v = c / 100; const a = Math.abs(v); return a >= 1e6 ? `${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi` : a >= 1e3 ? `${(v / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : v.toLocaleString('pt-BR', { maximumFractionDigits: 0 }); };
  const fail = (err) => alert(err.message);
  const canEdit = () => !!cx.meta?.can_edit;
  const sign = (c) => `<span class="${c < 0 ? 'cx-neg' : 'cx-pos'}">${brl(c)}</span>`;
  const accOpts = (cur, empty) => (empty ? `<option value="">${esc(empty)}</option>` : '') + cx.accounts.map((a) => `<option value="${a.id}"${Number(cur) === a.id ? ' selected' : ''}>${esc(a.name)}</option>`).join('');
  const catOpts = (cur, kind) => `<option value="">— sem categoria —</option>${['receita', 'despesa'].filter((k) => !kind || k === kind).map((k) => `<optgroup label="${k === 'receita' ? 'Receitas' : 'Despesas'}">${cx.cats.filter((c) => c.kind === k).map((c) => `<option value="${c.id}"${Number(cur) === c.id ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}</optgroup>`).join('')}`;
  // Unidade da conta (072): quem é restrito às suas unidades só escolhe entre as dele (com uma só, ela vem marcada).
  const unitField = (cur) => {
    const us = cx.meta?.units || [];
    if (!us.length && !cx.meta?.restricted) return '';
    return `<label>Unidade <select name="unit_id">${cx.meta.restricted ? '' : '<option value="">— sem unidade —</option>'}${us.map((u) => `<option value="${u.id}"${Number(cur) === u.id ? ' selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>`;
  };
  const entOpts = (cur, empty) => `<option value="">${esc(empty)}</option>${(cx.meta?.entities || []).map((e) => `<option value="${e.id}"${Number(cur) === e.id ? ' selected' : ''}>${esc(e.fantasia || e.razao)}</option>`).join('')}`;

  async function ensure() {
    if (!cx.meta) cx.meta = await api('/api/caixa/meta');
    const [a, c] = await Promise.all([api('/api/caixa/contas'), api('/api/caixa/categorias')]);
    cx.accounts = a.list; cx.cats = c.list;
  }
  async function onPane(id) {
    if (!['cxContas', 'cxConc', 'cxFluxo', 'cxCats'].includes(id)) return;
    try { await ensure(); } catch (err) { $(`#${id}`).innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    if (id === 'cxContas') renderContas();
    if (id === 'cxConc') renderConc();
    if (id === 'cxFluxo') renderFluxo();
    if (id === 'cxCats') renderCats();
  }
  window.cxOnPane = onPane;

  // =================================================================== 🏦 Contas e caixa
  function renderContas() {
    const el = $('#cxContas');
    const total = cx.accounts.reduce((s, a) => s + a.balance_cents, 0);
    const pend = cx.accounts.reduce((s, a) => s + a.extrato_pendente, 0);
    el.innerHTML = `
      <div class="pt-cards">
        <div class="pt-card ${total < 0 ? 'fr-card-alert' : ''}" style="cursor:default"><b>${brl(total)}</b><span>Saldo hoje (${cx.accounts.length} conta(s) ativa(s))</span></div>
        <div class="pt-card ${pend ? 'fr-card-alert' : ''}" style="cursor:default"><b>${pend}</b><span>Linhas de extrato a conciliar</span></div>
      </div>
      ${canEdit() ? `<div class="row wrap" style="gap:6px;margin-bottom:8px"><button type="button" class="btn primary" data-cx="nova-conta">➕ Nova conta</button>
        <button type="button" class="btn" data-cx="nova-mov" ${cx.accounts.length ? '' : 'disabled'}>➕ Entrada/saída</button>
        <button type="button" class="btn" data-cx="transf" ${cx.accounts.length > 1 ? '' : 'disabled'}>🔁 Transferência</button></div>` : ''}
      <div id="cxForm"></div>
      <div class="table-wrap"><table class="table com-table" id="cxAccTable">
        <tr><th>Conta</th><th>Tipo</th><th>CNPJ</th><th>Banco · agência · conta</th><th>Saldo hoje</th><th></th></tr>
        ${cx.accounts.map((a) => `<tr data-acc="${a.id}"><td><b>${esc(a.name)}</b>${a.extrato_pendente ? `<br><small class="muted">🔄 ${a.extrato_pendente} no extrato a conciliar</small>` : ''}</td><td>${esc(a.type_label)}${a.unit_name ? `<br><small class="muted">📍 ${esc(a.unit_name)}</small>` : ''}</td><td>${esc(a.entity_name || '—')}</td>
          <td>${esc([a.bank, a.agency, a.number].filter(Boolean).join(' · ') || '—')}</td><td>${sign(a.balance_cents)}${a.balance_all_cents !== a.balance_cents ? `<br><small class="muted">com futuras: ${brl(a.balance_all_cents)}</small>` : ''}</td>
          <td class="row"><button class="btn small" data-cx="ver" title="Ver movimentações">📜</button>${canEdit() ? ' <button class="btn small" data-cx="edit-conta" title="Editar conta">✏️</button>' : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nenhuma conta cadastrada. Cadastre as contas bancárias, o caixa da loja e as aplicações com o saldo inicial.</td></tr>'}
      </table></div>
      <h4 style="margin:14px 0 6px">Movimentações</h4>
      <div class="rep-filters">
        <label>Conta <select id="cxMovAcc">${accOpts('', 'Todas')}</select></label>
        <label>De <input type="date" id="cxMovFrom" /></label>
        <label>Até <input type="date" id="cxMovTo" /></label>
        <label>Categoria <select id="cxMovCat">${catOpts('')}</select></label>
        <label>Procurar <input type="search" id="cxMovQ" placeholder="Descrição ou centro de custo" /></label>
      </div>
      <div id="cxMovTotals" class="muted"></div>
      <div class="table-wrap"><table class="table com-table" id="cxMovTable"></table></div>
      <p class="muted small-note">Nada é apagado: <b>↩️ Estornar</b> lança a movimentação inversa e as duas ficam registradas. Valor, data e conta não se editam (estorne e lance de novo). Integração automática com o banco (extrato direto, Pix/boleto) depende da contratação do banco/gateway e ainda não existe: importe o extrato em 🔄 Conciliação.</p>`;
    $('#cxMovCat').options[0].textContent = 'Todas';
    for (const id of ['cxMovAcc', 'cxMovFrom', 'cxMovTo', 'cxMovCat']) $(`#${id}`).addEventListener('change', loadMovs);
    let t; $('#cxMovQ').addEventListener('input', () => { clearTimeout(t); t = setTimeout(loadMovs, 300); });
    loadMovs();
  }
  async function loadMovs() {
    const q = new URLSearchParams({ account_id: $('#cxMovAcc').value, from: $('#cxMovFrom').value, to: $('#cxMovTo').value, category_id: $('#cxMovCat').value, q: $('#cxMovQ').value });
    try {
      const r = await api(`/api/caixa/movimentacoes?${q}`);
      cx.movs = r.list;
      $('#cxMovTotals').textContent = `${r.list.length} movimentação(ões) · entradas ${brl(r.entradas_cents)} · saídas ${brl(r.saidas_cents)}`;
      $('#cxMovTable').innerHTML = r.list.length ? `<tr><th>Data</th><th>Conta</th><th>Descrição</th><th>Categoria</th><th>Valor</th><th></th></tr>${r.list.map((m) => `
        <tr data-mov="${m.id}" class="${m.estornado ? 'inactive' : ''}"><td>${brDate(m.date)}</td><td>${esc(m.account_name)}</td>
        <td>${esc(m.description)}<br><small class="muted">${esc(m.kind_label)}${m.cost_center ? ` · 🎯 ${esc(m.cost_center)}` : ''}${m.reconciled ? ' · ✔️ conciliada' : ''}${m.estornado ? ` · ↩️ estornada${m.reversal_reason ? `: ${esc(m.reversal_reason)}` : ''}` : ''}</small></td>
        <td>${esc(m.category_label || '—')}</td><td>${sign(m.amount_cents)}</td>
        <td class="row">${canEdit() && m.can_reverse ? '<button class="btn small" data-cx="estornar">↩️ Estornar</button>' : ''}${canEdit() && m.kind !== 'estorno' ? ' <button class="btn small" data-cx="edit-mov" title="Descrição, categoria e centro de custo">✏️</button>' : ''}</td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhuma movimentação com esse filtro.</td></tr>';
    } catch (err) { $('#cxMovTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }
  async function reloadContas() { await ensure(); renderContas(); }

  function formAccount(a0) {
    const a = a0 || { type: 'conta_corrente', opening_date: cx.meta.today };
    const f = $('#cxForm');
    f.innerHTML = `<form class="pt-new" id="cxAccForm" novalidate><h4 style="margin:0 0 8px">${a0 ? '✏️ Editar conta' : '➕ Nova conta'}</h4><div class="lc-grid">
      <label>Nome <input name="name" required maxlength="80" value="${esc(a.name || '')}" placeholder="Ex.: Banco X — movimento" /></label>
      <label>Tipo <select name="type">${Object.entries(cx.meta.account_types).map(([k, v]) => `<option value="${k}"${a.type === k ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
      <label>CNPJ do grupo <select name="entity_id">${entOpts(a.entity_id, '— não informado —')}</select></label>
      ${unitField(a.unit_id)}
      <label>Banco <input name="bank" maxlength="60" value="${esc(a.bank || '')}" /></label>
      <label>Agência <input name="agency" maxlength="60" value="${esc(a.agency || '')}" /></label>
      <label>Conta <input name="number" maxlength="60" value="${esc(a.number || '')}" /></label>
      <label>Saldo inicial (R$) <input name="opening_balance" inputmode="decimal" value="${a0 ? (a.opening_balance_cents / 100).toFixed(2).replace('.', ',') : '0,00'}" /></label>
      <label>Data do saldo inicial <input type="date" name="opening_date" value="${esc(a.opening_date || '')}" /></label>
      ${a0 ? `<label class="check"><input type="checkbox" name="active" ${a.active ? 'checked' : ''} /> Ativa</label>` : ''}
      <label class="lc-wide">Observações <input name="notes" maxlength="500" value="${esc(a.notes || '')}" /></label>
      </div><div class="pt-new-actions"><button class="btn primary">Salvar</button> <button type="button" class="btn" data-cx="fechar">Cancelar</button> <span class="muted" data-cx-msg></span></div></form>`;
    $('#cxAccForm').onsubmit = async (e) => {
      e.preventDefault();
      const b = Object.fromEntries(new FormData(e.target));
      if (a0) b.active = e.target.active.checked;
      try { await api(a0 ? `/api/caixa/contas/${a0.id}` : '/api/caixa/contas', { method: a0 ? 'PUT' : 'POST', body: b }); toast('Conta salva'); reloadContas(); }
      catch (err) { $('[data-cx-msg]', f).textContent = err.message; }
    };
    f.scrollIntoView({ block: 'nearest' });
  }
  function formMovement() {
    const f = $('#cxForm');
    f.innerHTML = `<form class="pt-new" id="cxMovForm" novalidate><h4 style="margin:0 0 8px">➕ Entrada ou saída</h4><div class="lc-grid">
      <label>Conta <select name="account_id">${accOpts($('#cxMovAcc')?.value)}</select></label>
      <label>Tipo <select name="direction"><option value="saida">Saída (−)</option><option value="entrada">Entrada (+)</option></select></label>
      <label>Valor (R$) <input name="amount" inputmode="decimal" required placeholder="0,00" /></label>
      <label>Data <input type="date" name="date" value="${cx.meta.today}" /></label>
      <label class="lc-wide">Descrição <input name="description" required maxlength="200" placeholder="Ex.: Abastecimento, tarifa, venda de carro" /></label>
      <label>Categoria <select name="category_id">${catOpts('', 'despesa')}</select></label>
      <label>Centro de custo <input name="cost_center" maxlength="80" placeholder="Placa, unidade, setor…" /></label>
      </div><div class="pt-new-actions"><button class="btn primary">Lançar</button> <button type="button" class="btn" data-cx="fechar">Cancelar</button> <span class="muted" data-cx-msg></span></div></form>`;
    const form = $('#cxMovForm');
    form.direction.onchange = () => { form.category_id.innerHTML = catOpts('', form.direction.value === 'entrada' ? 'receita' : 'despesa'); };
    form.onsubmit = async (e) => {
      e.preventDefault();
      try { await api('/api/caixa/movimentacoes', { method: 'POST', body: Object.fromEntries(new FormData(form)) }); toast('Movimentação lançada'); reloadContas(); }
      catch (err) { $('[data-cx-msg]', f).textContent = err.message; }
    };
  }
  function formTransfer() {
    const f = $('#cxForm');
    f.innerHTML = `<form class="pt-new" id="cxTrForm" novalidate><h4 style="margin:0 0 8px">🔁 Transferência entre contas</h4><div class="lc-grid">
      <label>De <select name="from_account_id">${accOpts(cx.accounts[0]?.id)}</select></label>
      <label>Para <select name="to_account_id">${accOpts(cx.accounts[1]?.id)}</select></label>
      <label>Valor (R$) <input name="amount" inputmode="decimal" required placeholder="0,00" /></label>
      <label>Data <input type="date" name="date" value="${cx.meta.today}" /></label>
      <label class="lc-wide">Descrição <input name="description" maxlength="160" placeholder="Transferência entre contas" /></label>
      </div><div class="pt-new-actions"><button class="btn primary">Transferir</button> <button type="button" class="btn" data-cx="fechar">Cancelar</button> <span class="muted" data-cx-msg></span></div></form>`;
    $('#cxTrForm').onsubmit = async (e) => {
      e.preventDefault();
      try { await api('/api/caixa/transferencias', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); toast('Transferência registrada'); reloadContas(); }
      catch (err) { $('[data-cx-msg]', f).textContent = err.message; }
    };
  }
  function formEditMov(m) {
    const f = $('#cxForm');
    f.innerHTML = `<form class="pt-new" id="cxEdMov" novalidate><h4 style="margin:0 0 8px">✏️ ${esc(brDate(m.date))} · ${brl(m.amount_cents)}</h4><div class="lc-grid">
      <label class="lc-wide">Descrição <input name="description" maxlength="200" value="${esc(m.description)}" /></label>
      <label>Categoria <select name="category_id">${catOpts(m.category_id)}</select></label>
      <label>Centro de custo <input name="cost_center" maxlength="80" value="${esc(m.cost_center || '')}" /></label>
      </div><div class="pt-new-actions"><button class="btn primary">Salvar</button> <button type="button" class="btn" data-cx="fechar">Cancelar</button> <span class="muted" data-cx-msg></span></div></form>`;
    $('#cxEdMov').onsubmit = async (e) => {
      e.preventDefault();
      try { await api(`/api/caixa/movimentacoes/${m.id}`, { method: 'PUT', body: Object.fromEntries(new FormData(e.target)) }); toast('Salvo'); f.innerHTML = ''; loadMovs(); }
      catch (err) { $('[data-cx-msg]', f).textContent = err.message; }
    };
    f.scrollIntoView({ block: 'nearest' });
  }
  $('#cxContas').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-cx]'); if (!b) return;
    const act = b.dataset.cx;
    const acc = cx.accounts.find((a) => a.id === Number(b.closest('[data-acc]')?.dataset.acc));
    const mov = cx.movs.find((m) => m.id === Number(b.closest('[data-mov]')?.dataset.mov));
    try {
      if (act === 'fechar') $('#cxForm').innerHTML = '';
      if (act === 'nova-conta') formAccount(null);
      if (act === 'edit-conta') formAccount(acc);
      if (act === 'nova-mov') formMovement();
      if (act === 'transf') formTransfer();
      if (act === 'ver') { $('#cxMovAcc').value = acc.id; loadMovs(); $('#cxMovTable').scrollIntoView({ block: 'nearest' }); }
      if (act === 'edit-mov') formEditMov(mov);
      if (act === 'estornar') {
        const reason = prompt(`Estornar "${mov.description}" (${brl(mov.amount_cents)})?${mov.transfer_group ? '\nAs duas pernas da transferência serão estornadas.' : ''}${mov.fin_entry_id ? '\nA cobrança/pagamento ligada volta a ficar em aberto.' : ''}\n\nMotivo do estorno:`);
        if (!reason) return;
        await api(`/api/caixa/movimentacoes/${mov.id}/estornar`, { method: 'POST', body: { reason } });
        toast('Estorno lançado'); reloadContas();
      }
    } catch (err) { fail(err); }
  });

  // =================================================================== 🔄 Conciliação
  function renderConc() {
    const el = $('#cxConc');
    if (!cx.accounts.length) { el.innerHTML = '<p class="muted">Cadastre primeiro a conta em 🏦 Contas e caixa.</p>'; return; }
    el.innerHTML = `
      <div class="rep-filters">
        <label>Conta <select id="cxConcAcc">${accOpts(cx.concAcc || '', 'Todas')}</select></label>
        <label>Situação <select id="cxConcSt"><option value="pendente">Pendentes</option><option value="conciliado">Conciliadas</option><option value="ignorado">Ignoradas</option><option value="">Todas</option></select></label>
      </div>
      ${canEdit() ? `<form id="cxImpForm" class="pt-new"><p style="margin:0 0 6px">Importe o extrato baixado do internet banking: <b>OFX</b> (recomendado) ou planilha <b>CSV/XLSX</b> com as colunas <b>Data</b>, <b>Descrição/Histórico</b> e <b>Valor</b> (ou Crédito e Débito). Importar de novo o mesmo extrato não duplica.</p>
        <div class="lc-grid"><label>Conta do extrato <select name="account">${accOpts(cx.concAcc || cx.accounts[0].id)}</select></label>
        <label class="lc-wide">Arquivo <input type="file" name="file" accept=".ofx,.csv,.xlsx,.txt" required /></label></div>
        <div class="pt-new-actions"><button type="button" class="btn" id="cxImpCheck">🔎 Conferir</button> <button class="btn primary">📥 Importar extrato</button> <span class="muted" id="cxImpMsg"></span></div></form>` : ''}
      <div id="cxConcCounts" class="muted" style="margin:8px 0"></div>
      <div class="table-wrap"><table class="table com-table" id="cxConcTable"></table></div>
      <p class="muted small-note">Sugestões: mesmo valor e data a até ${cx.meta.match_days} dias, contra movimentações ainda não conciliadas e contra cobranças/pagamentos em aberto do Financeiro (pelo vencimento). Confirmar uma cobrança dá a baixa com a data do extrato e lança a entrada na conta. Nada é conciliado sozinho: sempre uma pessoa confirma.</p>`;
    $('#cxConcAcc').onchange = () => { cx.concAcc = $('#cxConcAcc').value; loadLines(); };
    $('#cxConcSt').onchange = loadLines;
    if (canEdit()) {
      const imp = async (dry) => {
        const form = $('#cxImpForm'); const fd = new FormData(form);
        if (!fd.get('file')?.size) { $('#cxImpMsg').textContent = 'Escolha o arquivo do extrato.'; return; }
        const acc = fd.get('account'); fd.delete('account');
        if (dry) fd.set('dry_run', '1');
        $('#cxImpMsg').textContent = dry ? 'Conferindo…' : 'Importando…';
        try {
          const r = await api(`/api/caixa/contas/${acc}/extrato`, { method: 'POST', body: fd });
          $('#cxImpMsg').innerHTML = `${dry ? '🔎 Conferência (nada gravado):' : '✅ Importado:'} ${r.lidas} linha(s) (${esc(r.formato.toUpperCase())}) · <b>${r.novas}</b> nova(s) · ${r.repetidas} já importada(s)${r.ignoradas.length ? ` · ${r.ignoradas.length} ignorada(s): ${esc(r.ignoradas.slice(0, 5).join('; '))}` : ''}`;
          if (!dry) { cx.concAcc = acc; $('#cxConcAcc').value = acc; loadLines(); }
        } catch (err) { $('#cxImpMsg').textContent = err.message; }
      };
      $('#cxImpCheck').onclick = () => imp(true);
      $('#cxImpForm').onsubmit = (e) => { e.preventDefault(); imp(false); };
    }
    loadLines();
  }
  async function loadLines() {
    const q = new URLSearchParams({ account_id: $('#cxConcAcc').value, status: $('#cxConcSt').value });
    try {
      const r = await api(`/api/caixa/extrato?${q}`);
      cx.lines = r.list;
      $('#cxConcCounts').textContent = `Pendentes: ${r.counts.pendente} · conciliadas: ${r.counts.conciliado} · ignoradas: ${r.counts.ignorado}`;
      const ed = canEdit();
      $('#cxConcTable').innerHTML = r.list.length ? `<tr><th>Data</th><th>Conta</th><th>Extrato</th><th>Valor</th><th>Conciliar</th></tr>${r.list.map((l) => `
        <tr data-line="${l.id}"><td>${brDate(l.date)}</td><td>${esc(l.account_name)}</td><td>${esc(l.description || '')}<br><small class="muted">${esc(l.status_label)}</small></td><td>${sign(l.amount_cents)}</td>
        <td>${l.status === 'pendente' ? `${l.suggestions.map((s) => `<div class="cx-sug">${s.type === 'movimento' ? '📒 Movimentação' : (s.audience === 'cliente' ? '👤 Cobrança' : '🏭 Pagamento')}: ${esc(s.description)} · ${brDate(s.date)}${s.days ? ` (${s.days} dia(s) de diferença)` : ''}
              ${ed ? ` <button class="btn small primary" data-cx-line="ok" data-type="${s.type}" data-id="${s.id}">✅ Confirmar</button>` : ''}</div>`).join('') || '<small class="muted">Sem sugestão automática.</small>'}
            ${ed ? `<div class="row wrap" style="gap:4px;margin-top:4px"><select data-cx-cat aria-label="Categoria">${catOpts('', l.amount_cents > 0 ? 'receita' : 'despesa')}</select>
              <button class="btn small" data-cx-line="novo" title="Lança a movimentação a partir desta linha (ex.: tarifa)">➕ Lançar</button>
              <button class="btn small" data-cx-line="ignorar">🚫 Ignorar</button></div>` : ''}`
          : `${l.movement_id ? `<small class="muted">movimentação nº ${l.movement_id}</small>` : ''} ${ed ? '<button class="btn small" data-cx-line="desfazer">↩️ Desfazer</button>' : ''}`}</td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhuma linha de extrato com esse filtro.</td></tr>';
    } catch (err) { $('#cxConcTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }
  $('#cxConc').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-cx-line]'); if (!b) return;
    const tr = b.closest('[data-line]'); const id = tr.dataset.line;
    try {
      b.disabled = true;
      if (b.dataset.cxLine === 'ok') await api(`/api/caixa/extrato/${id}/conciliar`, { method: 'POST', body: b.dataset.type === 'movimento' ? { movement_id: b.dataset.id } : { fin_entry_id: b.dataset.id } });
      if (b.dataset.cxLine === 'novo') await api(`/api/caixa/extrato/${id}/conciliar`, { method: 'POST', body: { create: { category_id: $('[data-cx-cat]', tr).value } } });
      if (b.dataset.cxLine === 'ignorar') { if (!confirm('Ignorar esta linha do extrato (não entra no caixa)?')) return; await api(`/api/caixa/extrato/${id}/ignorar`, { method: 'POST', body: {} }); }
      if (b.dataset.cxLine === 'desfazer') { if (!confirm('Voltar esta linha para pendente? A movimentação lançada continua (estorne em Contas e caixa, se for o caso).')) return; await api(`/api/caixa/extrato/${id}/desfazer`, { method: 'POST', body: {} }); }
      toast('Feito'); await ensure(); loadLines();
      if (typeof refreshFinBadge === 'function') refreshFinBadge();
    } catch (err) { fail(err); } finally { b.disabled = false; }
  });

  // =================================================================== 📈 Fluxo de caixa
  function renderFluxo() {
    const el = $('#cxFluxo');
    const f = cx.flowF || { dias: 30, granularidade: '', account_id: '', entity_id: '', incluir_vencidos: false, passado: 0 };
    el.innerHTML = `
      <div class="rep-filters">
        <label>Próximos <select id="cxFlDias">${cx.meta.horizons.map((d) => `<option value="${d}"${Number(f.dias) === d ? ' selected' : ''}>${d} dias</option>`).join('')}</select></label>
        <label>Agrupar <select id="cxFlGran"><option value="">Automático</option>${Object.entries(cx.meta.granularities).map(([k, v]) => `<option value="${k}"${f.granularidade === k ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
        <label>Conta <select id="cxFlAcc">${accOpts(f.account_id, 'Todas as ativas')}</select></label>
        ${(cx.meta.entities || []).length > 1 ? `<label>CNPJ <select id="cxFlEnt">${entOpts(f.entity_id, 'Todos')}</select></label>` : ''}
        <label>Realizado <select id="cxFlPast"><option value="0">Não mostrar</option><option value="30"${Number(f.passado) === 30 ? ' selected' : ''}>Últimos 30 dias</option><option value="90"${Number(f.passado) === 90 ? ' selected' : ''}>Últimos 90 dias</option></select></label>
        <label class="check"><input type="checkbox" id="cxFlOver" ${f.incluir_vencidos ? 'checked' : ''} /> Contar os vencidos como se entrassem/saíssem hoje</label>
      </div>
      <div class="pt-cards" id="cxFlCards"></div>
      <div id="cxFlAlert"></div>
      <div id="cxFlChart" class="cx-chart"></div>
      <details><summary>Ver a tabela do gráfico</summary><div class="table-wrap"><table class="table com-table" id="cxFlTable"></table></div></details>
      <div class="cx-two"><div><h4>⏰ Vencidos (fora da projeção${f.incluir_vencidos ? ' — somados hoje' : ''})</h4><div class="table-wrap"><table class="table com-table" id="cxFlOverT"></table></div></div>
        <div><h4>📅 Próximos vencimentos</h4><div class="table-wrap"><table class="table com-table" id="cxFlNextT"></table></div></div></div>
      <p class="muted small-note">Projeção = saldo de hoje das contas + cobranças de clientes a receber − pagamentos a fornecedores, em aberto no 💰 Lançamentos, pela data de vencimento, + movimentações já lançadas com data futura. Cobranças e pagamentos ainda não têm conta própria: com uma conta escolhida, todos entram; com um CNPJ escolhido, entram os de faturas daquele CNPJ e os sem fatura.</p>`;
    const read = () => {
      cx.flowF = { dias: $('#cxFlDias').value, granularidade: $('#cxFlGran').value, account_id: $('#cxFlAcc').value, entity_id: $('#cxFlEnt')?.value || '', incluir_vencidos: $('#cxFlOver').checked, passado: $('#cxFlPast').value };
      loadFlow();
    };
    for (const id of ['cxFlDias', 'cxFlGran', 'cxFlAcc', 'cxFlEnt', 'cxFlPast', 'cxFlOver']) $(`#${id}`)?.addEventListener('change', read);
    cx.flowF = f;
    loadFlow();
  }
  async function loadFlow() {
    const f = cx.flowF;
    const q = new URLSearchParams({ dias: f.dias, granularidade: f.granularidade, account_id: f.account_id, entity_id: f.entity_id, incluir_vencidos: f.incluir_vencidos ? '1' : '0', passado: f.passado });
    try {
      const p = await api(`/api/caixa/fluxo?${q}`);
      cx.flow = p;
      const r = p.resumo;
      const card = (v, l, alert) => `<div class="pt-card ${alert ? 'fr-card-alert' : ''}" style="cursor:default"><b>${v}</b><span>${l}</span></div>`;
      const sign = (c) => brl(c); // nos cartões, o negativo fica vermelho pelo alerta do cartão
      $('#cxFlCards').innerHTML = card(sign(r.saldo_atual_cents), 'Saldo atual', r.saldo_atual_cents < 0)
        + card(brl(r.a_receber_cents), `A receber em ${p.dias} dias (${r.a_receber})`)
        + card(brl(r.a_pagar_cents), `A pagar em ${p.dias} dias (${r.a_pagar})`)
        + card(sign(r.saldo_final_cents), `Saldo projetado em ${brDate(p.ate)}`, r.saldo_final_cents < 0)
        + card(sign(r.menor_saldo_cents), `Menor saldo projetado (${brDate(r.menor_saldo_data)})`, r.menor_saldo_cents < 0)
        + card(`${brl(r.vencidos_receber_cents)} / ${brl(r.vencidos_pagar_cents)}`, `Vencidos: a receber (${r.vencidos_receber}) / a pagar (${r.vencidos_pagar})`, r.vencidos_receber + r.vencidos_pagar > 0);
      $('#cxFlAlert').innerHTML = r.negativo ? `<p class="cx-alert" role="alert">⚠️ <b>Atenção:</b> o saldo projetado fica negativo em <b>${brDate(r.negativo.data)}</b> (${brl(r.negativo.saldo_cents)}). Antecipe recebimentos, negocie pagamentos ou transfira de outra conta.</p>` : '';
      $('#cxFlChart').innerHTML = chartSvg(p);
      $('#cxFlTable').innerHTML = `<tr><th>Período</th><th>Tipo</th><th>Entradas</th><th>Saídas</th><th>Saldo no fim</th></tr>${p.series.map((s) => `<tr><td>${esc(s.label)}</td><td>${s.realizado ? 'Realizado' : 'Projetado'}</td><td>${brl(s.entradas_cents)}</td><td>${brl(s.saidas_cents)}</td><td>${sign(s.saldo_final_cents)}</td></tr>`).join('')}`;
      const rowE = (e, over) => `<tr><td>${e.audience === 'cliente' ? '👤 receber' : '🏭 pagar'}</td><td>${esc(e.description)}${e.name ? `<br><small class="muted">${esc(e.name)}</small>` : ''}</td><td>${brDate(e.due_date)}${over && e.dias != null ? `<br><small class="muted">há ${e.dias} dia(s)</small>` : over ? '<br><small class="muted">sem vencimento</small>' : ''}</td><td>${e.audience === 'cliente' ? sign(e.amount_cents) : sign(-e.amount_cents)}</td></tr>`;
      $('#cxFlOverT').innerHTML = p.vencidos.map((e) => rowE(e, true)).join('') || '<tr><td class="muted">Nada vencido. 👍</td></tr>';
      $('#cxFlNextT').innerHTML = p.proximos.slice(0, 50).map((e) => rowE(e, false)).join('') || '<tr><td class="muted">Nenhum vencimento no período.</td></tr>';
    } catch (err) { $('#cxFlChart').innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
  }

  /** Gráfico em SVG puro: barras de entradas e saídas por período e a linha do saldo no fim de cada período (mesmo eixo, em R$). */
  function chartSvg(p) {
    const s = p.series;
    if (!s.length) return '';
    const W = Math.max(640, s.length * 34 + 110), H = 300, L = 70, R = 36, T = 28, B = 46;
    const vals = s.flatMap((x) => [x.entradas_cents, -x.saidas_cents, x.saldo_final_cents]).concat([0, p.resumo.saldo_atual_cents]);
    let max = Math.max(...vals), min = Math.min(...vals);
    if (max === min) { max += 100; min -= 100; }
    const pad = (max - min) * 0.08; max += pad; min -= (min < 0 ? pad : 0);
    const y = (v) => T + ((max - v) / (max - min)) * (H - T - B);
    const step = (W - L - R) / s.length; const bw = Math.max(3, Math.min(14, step / 2 - 3));
    const x0 = (i) => L + i * step + step / 2;
    const ticks = 5; const grid = [];
    for (let k = 0; k <= ticks; k++) { const v = min + ((max - min) * k) / ticks; grid.push(`<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="cx-grid"/><text x="${L - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" class="cx-ax">${esc(short(v))}</text>`); }
    const labEvery = Math.ceil(s.length / 16);
    const bars = s.map((d, i) => {
      const cx0 = x0(i); const tip = `${d.label} (${d.realizado ? 'realizado' : 'projetado'}): entradas ${brl(d.entradas_cents)}, saídas ${brl(d.saidas_cents)}, saldo ${brl(d.saldo_final_cents)}`;
      const inH = Math.abs(y(0) - y(d.entradas_cents)); const outH = Math.abs(y(-d.saidas_cents) - y(0));
      return `<g class="cx-bar${d.realizado ? ' cx-real' : ''}"><title>${esc(tip)}</title><rect x="${(cx0 - step / 2).toFixed(1)}" y="${T}" width="${step.toFixed(1)}" height="${H - T - B}" fill="transparent"/>
        ${d.entradas_cents ? `<rect class="cx-in" x="${(cx0 - bw - 1).toFixed(1)}" y="${y(d.entradas_cents).toFixed(1)}" width="${bw}" height="${Math.max(1, inH).toFixed(1)}" rx="2"/>` : ''}
        ${d.saidas_cents ? `<rect class="cx-out" x="${(cx0 + 1).toFixed(1)}" y="${y(0).toFixed(1)}" width="${bw}" height="${Math.max(1, outH).toFixed(1)}" rx="2"/>` : ''}
        ${i % labEvery === 0 ? `<text x="${cx0.toFixed(1)}" y="${H - B + 16}" text-anchor="middle" class="cx-ax">${esc(d.label)}</text>` : ''}</g>`;
    }).join('');
    const pts = s.map((d, i) => `${x0(i).toFixed(1)},${y(d.saldo_final_cents).toFixed(1)}`).join(' ');
    // rótulos do saldo: primeiro, último, menor e (com poucos períodos) todos
    const minI = s.reduce((m, d, i) => (d.saldo_final_cents < s[m].saldo_final_cents ? i : m), 0);
    const show = new Set(s.length <= 12 ? s.map((_, i) => i) : [0, s.length - 1, minI]);
    const dots = s.map((d, i) => `<circle cx="${x0(i).toFixed(1)}" cy="${y(d.saldo_final_cents).toFixed(1)}" r="${show.has(i) ? 4 : 2.5}" class="${d.saldo_final_cents < 0 ? 'cx-dot-neg' : 'cx-dot'}"><title>${esc(`${d.label}: saldo ${brl(d.saldo_final_cents)}`)}</title></circle>
      ${show.has(i) ? `<text x="${x0(i).toFixed(1)}" y="${(y(d.saldo_final_cents) - 9).toFixed(1)}" text-anchor="middle" class="cx-val">${d.saldo_final_cents < 0 ? '⚠ ' : ''}${esc(short(d.saldo_final_cents))}</text>` : ''}`).join('');
    const firstProj = s.findIndex((d) => !d.realizado);
    const sep = firstProj > 0 ? `<line x1="${(L + firstProj * step).toFixed(1)}" x2="${(L + firstProj * step).toFixed(1)}" y1="${T}" y2="${H - B}" class="cx-today"/><text x="${(L + firstProj * step + 4).toFixed(1)}" y="${T + 10}" class="cx-ax">hoje</text>` : '';
    return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="max-width:none" role="img" aria-label="Fluxo de caixa: entradas, saídas e saldo por período. Saldo atual ${esc(brl(p.resumo.saldo_atual_cents))}, saldo projetado no fim ${esc(brl(p.resumo.saldo_final_cents))}, menor saldo ${esc(brl(p.resumo.menor_saldo_cents))} em ${esc(brDate(p.resumo.menor_saldo_data))}.">
      <g class="cx-legend" transform="translate(${L},12)"><rect width="10" height="10" rx="2" class="cx-in"/><text x="14" y="9" class="cx-ax">Entradas</text>
        <rect x="80" width="10" height="10" rx="2" class="cx-out"/><text x="94" y="9" class="cx-ax">Saídas</text>
        <line x1="150" x2="168" y1="5" y2="5" class="cx-line"/><text x="172" y="9" class="cx-ax">Saldo no fim do período</text>${p.passado ? '<text x="330" y="9" class="cx-ax">(barras claras = realizado)</text>' : ''}</g>
      ${grid.join('')}<line x1="${L}" x2="${W - R}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" class="cx-zero"/>${sep}${bars}
      <polyline points="${pts}" class="cx-line" fill="none"/>${dots}</svg>`;
  }

  // =================================================================== 🏷️ Categorias
  async function renderCats() {
    const el = $('#cxCats');
    let all;
    try { all = (await api('/api/caixa/categorias?todas=1')).list; } catch (err) { el.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const parents = (k) => all.filter((c) => c.kind === k && !c.parent_id);
    el.innerHTML = `<p class="muted">Plano de categorias gerencial (receitas e despesas). Usado nas movimentações do caixa e, depois, na contabilidade e no orçado × realizado. Categoria em uso não se apaga: desative.</p>
      ${canEdit() ? `<form id="cxCatForm" class="pt-new"><div class="lc-grid">
        <label>Tipo <select name="kind"><option value="despesa">Despesa</option><option value="receita">Receita</option></select></label>
        <label>Nome <input name="name" maxlength="80" required /></label>
        <label>Dentro de <select name="parent_id"><option value="">— categoria principal —</option>${parents('despesa').map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>
        </div><div class="pt-new-actions"><button class="btn primary">➕ Adicionar</button> <span class="muted" id="cxCatMsg"></span></div></form>` : ''}
      <div class="table-wrap"><table class="table com-table" id="cxCatTable"><tr><th>Tipo</th><th>Categoria</th><th>Situação</th><th></th></tr>
        ${all.map((c) => `<tr data-cat="${c.id}" class="${c.active ? '' : 'inactive'}"><td>${esc(c.kind_label)}</td><td>${c.parent_id ? '&nbsp;&nbsp;↳ ' : ''}${esc(c.parent_id ? c.name : c.name)}${c.parent_id ? `<small class="muted"> (${esc(c.label.split(' › ')[0])})</small>` : ''}</td><td>${c.active ? 'Ativa' : 'Inativa'}</td>
          <td class="row">${canEdit() ? `<button class="btn small" data-cat-act="ren">✏️ Renomear</button> <button class="btn small" data-cat-act="tog">${c.active ? 'Desativar' : 'Reativar'}</button>` : ''}</td></tr>`).join('')}</table></div>`;
    const form = $('#cxCatForm');
    if (form) {
      form.kind.onchange = () => { form.parent_id.innerHTML = `<option value="">— categoria principal —</option>${parents(form.kind.value).map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}`; };
      form.onsubmit = async (e) => {
        e.preventDefault();
        try { await api('/api/caixa/categorias', { method: 'POST', body: Object.fromEntries(new FormData(form)) }); toast('Categoria criada'); await ensure(); renderCats(); }
        catch (err) { $('#cxCatMsg').textContent = err.message; }
      };
    }
    $('#cxCatTable').onclick = async (e) => {
      const b = e.target.closest('[data-cat-act]'); if (!b) return;
      const c = all.find((x) => x.id === Number(b.closest('[data-cat]').dataset.cat));
      try {
        if (b.dataset.catAct === 'ren') { const name = prompt('Novo nome da categoria:', c.name); if (!name) return; await api(`/api/caixa/categorias/${c.id}`, { method: 'PUT', body: { name } }); }
        else await api(`/api/caixa/categorias/${c.id}`, { method: 'PUT', body: { active: !c.active } });
        await ensure(); renderCats();
      } catch (err) { fail(err); }
    };
  }

  // =================================================================== baixa com conta (usada em 📒 Lançamentos)
  /** Pergunta a data e, se houver contas, a conta e a categoria. Resolve null se cancelar. */
  window.cxBaixaDialog = async (x) => {
    try { await ensure(); } catch { cx.accounts = []; }
    return new Promise((resolve) => {
      const d = document.createElement('dialog');
      d.className = 'dlg'; d.id = 'cxBaixaDlg';
      const verb = x.audience === 'cliente' ? 'recebimento' : 'pagamento';
      d.innerHTML = `<form method="dialog" class="pt-new" style="min-width:300px"><h4 style="margin:0 0 8px">✅ Baixa: ${esc(x.description)} · ${brl(x.saldo_cents ?? x.amount_cents)}${x.received_cents ? ` <small class="muted">(saldo; já recebido ${brl(x.received_cents)} por recibo da fatura)</small>` : ''}</h4><div class="lc-grid">
        <label>Data do ${verb} <input type="date" name="paid_at" value="${cx.meta?.today || new Date().toISOString().slice(0, 10)}" required /></label>
        ${cx.accounts.length ? `<label>Conta (entra no caixa) <select name="account_id"><option value="">— só dar baixa, sem conta —</option>${accOpts(cx.accounts[0].id)}</select></label>
        <label>Categoria <select name="category_id">${catOpts('', x.audience === 'cliente' ? 'receita' : 'despesa')}</select></label>` : ''}
        </div><div class="pt-new-actions"><button class="btn primary" value="ok">Confirmar</button> <button class="btn" value="cancel" formnovalidate>Cancelar</button></div></form>`;
      document.body.appendChild(d);
      d.addEventListener('close', () => {
        const form = $('form', d);
        const out = d.returnValue === 'ok' ? { paid_at: form.paid_at.value, account_id: form.account_id?.value || '', category_id: form.category_id?.value || '' } : null;
        d.remove(); resolve(out);
      });
      d.showModal();
    });
  };
})();
