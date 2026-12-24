// 🧾 Despesas da equipe (SAL FINANCE rodada 2, migração 103): pedir adiantamento ou reembolso com comprovante,
// aprovar (alçada), pagar, prestar contas e os cartões corporativos do portador. Botão #btnDesp no rail.
// Usa os utilitários globais de app.js: $, api, esc, toast. Documentação: docs/FIN-GESTAO.md
(() => {
  const btn = document.getElementById('btnDesp');
  if (!btn) return;
  const dp = { meta: null, tab: 'dpMinhas' };
  const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const fail = (err) => dsToast(err.message, 'danger');

  const dlg = document.createElement('dialog');
  dlg.id = 'despDlg'; dlg.className = 'dlg com-dlg';
  dlg.innerHTML = `<header class="dlg-head"><strong>🧾 Despesas da equipe</strong><button class="icon" data-close>✕</button></header>
    <nav class="tabs" id="despTabs"><button data-dp="dpMinhas" class="active">🙋 Minhas solicitações</button><button data-dp="dpAprovar" class="hidden">✅ Para aprovar <span id="dpAprCount" class="com-pend hidden"></span></button>
      <button data-dp="dpTodas" class="hidden">💸 Todas / pagar <span id="dpPagCount" class="com-pend hidden"></span></button><button data-dp="dpCartoes">💳 Meus cartões</button></nav>
    <div id="dpMinhas" class="dp-pane com-pane"></div><div id="dpAprovar" class="dp-pane com-pane hidden"></div><div id="dpTodas" class="dp-pane com-pane hidden"></div><div id="dpCartoes" class="dp-pane com-pane hidden"></div>`;
  document.body.appendChild(dlg);
  dlg.querySelector('[data-close]').onclick = () => dlg.close();
  // padrão visual (docs/UX-PADRAO.md; window.finUx em public/caixa.js)
  document.addEventListener('DOMContentLoaded', () => window.finUx?.({
    dlg: 'despDlg', attr: 'dp',
    info: {
      dpMinhas: ['Minhas solicitações', 'Peça reembolso (com o comprovante de cada gasto) ou adiantamento (antes de gastar, com prestação de contas depois).'],
      dpAprovar: ['Para aprovar', 'Pedidos e prestações de contas aguardando a sua aprovação. Quem pediu nunca aprova o próprio.'],
      dpTodas: ['Todas / pagar', 'Todas as solicitações da equipe; pague as aprovadas e registre as devoluções.'],
      dpCartoes: ['Meus cartões', 'Cartões corporativos: lance as compras com o comprovante; o financeiro confere e fecha a fatura.'],
    },
  }));

  // botão aparece para quem está logado (todo funcionário pode pedir reembolso); fetch direto para não abrir o login
  async function refresh() {
    try {
      const r = await fetch('/api/financas/despesas/resumo');
      if (!r.ok) { btn.classList.add('hidden'); return; }
      const s = await r.json();
      btn.classList.remove('hidden');
      const b = document.getElementById('despBadge'); b.textContent = s.total; b.classList.toggle('hidden', !s.total);
    } catch { /* offline */ }
  }
  setTimeout(refresh, 1500); setInterval(refresh, 120000);

  btn.onclick = async () => {
    try { dp.meta = await api('/api/financas/despesas/meta'); } catch (err) { return fail(err); }
    dlg.querySelector('[data-dp="dpAprovar"]').classList.toggle('hidden', !dp.meta.can_approve);
    dlg.querySelector('[data-dp="dpTodas"]').classList.toggle('hidden', !dp.meta.sees_all);
    if (!dlg.open) dlg.showModal();
    pane(dp.tab);
  };
  dlg.querySelector('#despTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-dp]'); if (b) pane(b.dataset.dp); });
  function pane(id) {
    dp.tab = id;
    dlg.querySelectorAll('#despTabs button').forEach((b) => b.classList.toggle('active', b.dataset.dp === id));
    dlg.querySelectorAll('.dp-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
    ({ dpMinhas: () => renderList('dpMinhas', ''), dpAprovar: renderAprovar, dpTodas: () => renderList('dpTodas', '1'), dpCartoes: renderCartoes })[id]();
    refresh();
  }
  const catOpts = (cur) => `<option value="">— categoria —</option>${dp.meta.categories.map((c) => `<option value="${c.id}"${Number(cur) === c.id ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}`;
  const ccOpts = (cur) => `<option value="">— centro de custo —</option>${dp.meta.cost_centers.map((c) => `<option value="${esc(c.code)}"${cur === c.code ? ' selected' : ''}>${esc(`${c.code} — ${c.name}`)}</option>`).join('')}`;
  const accOpts = () => dp.meta.accounts.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join('');

  // =================================================================== listas
  async function renderList(id, todas) {
    const el = $(`#${id}`);
    el.innerHTML = '<p class="muted">Carregando…</p>';
    let d;
    try { d = await api(`/api/financas/despesas?todas=${todas}`); } catch (err) { dsError(el, err); return; }
    if (id === 'dpTodas') { const n = d.list.filter((r) => r.pode?.pagar || r.pode?.devolucao).length; const b = $('#dpPagCount'); b.textContent = n; b.classList.toggle('hidden', !n); }
    // indicadores (só contagem da lista que veio do servidor; nenhuma regra nova)
    const soma = (st) => d.list.filter((r) => st.includes(r.status));
    const kpi = (rot, lst, alerta, sub) => `<div class="ds-kpi${alerta && lst.length ? ' fin-kpi-alert' : ''}"><span class="ds-kpi-label">${rot}</span><strong class="ds-kpi-value ds-num">${lst.length}</strong><span class="ds-kpi-delta">${sub(lst)}</span></div>`;
    const tot = (lst) => brl(lst.reduce((t, r) => t + (r.amount_cents || 0), 0));
    const kpis = `<div class="ds-kpis">${kpi('Em rascunho', soma(['rascunho']), false, (l) => (l.length ? 'falta enviar' : 'nada pendente'))}
      ${kpi('Aguardando aprovação', soma(['solicitado', 'prestacao']), false, tot)}
      ${kpi('A pagar pela empresa', soma(['aprovado', 'complementar']), id === 'dpTodas', tot)}
      ${kpi('A devolver', soma(['devolver']), true, (l) => brl(l.reduce((t, r) => t + (r.saldo_cents || 0), 0)))}</div>`;
    el.innerHTML = `${kpis}
      ${id === 'dpMinhas' ? `<p class="muted small-note"><b>Reembolso</b>: inclua cada gasto com a foto/PDF do comprovante e envie. <b>Adiantamento</b>: peça o valor antes de gastar; depois do pagamento, preste contas com os comprovantes — o saldo é devolvido ou complementado. Uma pessoa aprova (nunca você mesmo) e o financeiro paga.</p>
        <div class="row" style="gap:6px;margin-bottom:8px"><button type="button" class="btn primary" data-new="reembolso">➕ Pedir reembolso</button><button type="button" class="btn" data-new="adiantamento">➕ Pedir adiantamento</button></div>` : ''}
      <div id="${id}Form"></div>
      ${window.avisoTetoHtml?.(d, 'pedidos', 'Aparecem os mais recentes. Os números do alto contam só os que aparecem.') || ''}
      <div class="ds-table-wrap"><table class="ds-table"><tr><th>Nº</th>${todas ? '<th>Pessoa</th>' : ''}<th>Tipo</th><th>Finalidade</th><th class="ds-num">Valor</th><th>Situação</th><th></th></tr>
        ${d.list.map((r) => `<tr><td><b>${esc(r.number)}</b></td>${todas ? `<td>${esc(r.user_name)}</td>` : ''}<td>${esc(r.kind_label)}</td><td>${esc(r.purpose)}</td>
          <td class="ds-num">${brl(r.amount_cents)}${r.prestacao_cents != null && r.kind === 'adiantamento' ? `<br><small class="muted">gasto ${brl(r.prestacao_cents)}</small>` : ''}</td>
          <td>${esc(r.status_label)}${r.saldo_cents ? `<br><small>${r.saldo_cents > 0 ? `devolver ${brl(r.saldo_cents)}` : `complementar ${brl(-r.saldo_cents)}`}</small>` : ''}${r.reason && ['reprovado', 'pago', 'cancelado'].includes(r.status) ? `<br><small class="muted">${esc(r.reason)}</small>` : ''}${r.pagamento_estornado ? '<br><small class="cx-neg">pagamento estornado no Caixa</small>' : ''}</td>
          <td><button class="btn small" data-open="${r.id}">Abrir</button></td></tr>`).join('') || `<tr><td colspan="${todas ? 7 : 6}" class="muted">Nenhuma solicitação.</td></tr>`}
      </table></div>`;
    el.querySelectorAll('[data-new]').forEach((b) => b.addEventListener('click', () => newForm(id, b.dataset.new)));
    el.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => detail(id, Number(b.dataset.open))));
  }
  function newForm(id, kind) {
    $(`#${id}Form`).innerHTML = `<form class="ds-card fin-card" id="dpNewF"><h4>${kind === 'reembolso' ? 'Pedir reembolso' : 'Pedir adiantamento'}</h4><div class="ds-form">
      <label class="ds-full">Finalidade * <input name="purpose" required placeholder="${kind === 'reembolso' ? 'ex.: Viagem a Rondonópolis — 12/12' : 'ex.: Viagem para buscar carro em Sinop'}" /></label>
      ${kind === 'adiantamento' ? '<label>Valor (R$) * <input name="amount" required /></label><label>Preciso até <input type="date" name="needed_at" /></label>' : ''}
      <label>Categoria <select name="category_id">${catOpts()}</select></label><label>Centro de custo <select name="cost_center">${ccOpts()}</select></label>
    </div><div class="ds-form-actions"><button class="btn primary">Criar</button> <button type="button" class="btn" id="dpNewX">Cancelar</button></div></form>`;
    $('#dpNewX').onclick = () => { $(`#${id}Form`).innerHTML = ''; };
    $('#dpNewF').onsubmit = async (e) => {
      e.preventDefault();
      try { const r = await api('/api/financas/despesas', { method: 'POST', body: { kind, ...Object.fromEntries(new FormData(e.target)) } }); dsToast('Solicitação criada'); await renderList(id, ''); detail(id, r.id); } catch (err) { fail(err); }
    };
  }

  // =================================================================== detalhe
  async function detail(id, rid) {
    let r;
    try { r = await api(`/api/financas/despesas/${rid}`); } catch (err) { return fail(err); }
    const box = $(`#${id}Form`);
    const itemRows = (list) => list.map((i) => `<tr><td>${brDate(i.date)}</td><td>${esc(i.description)}${i.supplier ? `<br><small>${esc(i.supplier)}</small>` : ''}</td><td>${esc(i.category_label || '—')}${i.cost_center ? `<br><small>${esc(i.cost_center)}</small>` : ''}</td><td class="ds-num">${brl(i.amount_cents)}</td>
      <td>${i.has_file ? `<a href="/api/financas/despesas/${r.id}/itens/${i.id}/comprovante" target="_blank" rel="noopener">📎 ver</a>` : '—'}</td><td>${r.pode.editar && ((r.kind === 'reembolso' && i.phase === 'reembolso') || (r.kind === 'adiantamento' && i.phase === 'prestacao')) ? `<button class="btn small" data-rmitem="${i.id}">✖</button>` : ''}</td></tr>`).join('');
    const al = r.alcada?.regra ? `<p class="muted small-note">Alçada: ${r.alcada.etapas} etapa(s). ${r.alcada.aprovacoes.map((a) => `✅ ${esc(a.level_name)} — ${esc(a.user_name)}`).join(' · ')} ${r.alcada.faltam.length ? `Falta: ${r.alcada.faltam.map((f) => esc(f.level_name)).join(' → ')}` : ''}</p>` : '';
    box.innerHTML = `<div class="ds-card fin-card"><h4>${esc(r.number)} · ${esc(r.kind_label)} · ${esc(r.user_name)} — ${esc(r.status_label)}</h4>
      <p>${esc(r.purpose)} · <b>${brl(r.amount_cents)}</b>${r.needed_at ? ` · até ${brDate(r.needed_at)}` : ''}${r.paid_at ? ` · pago em ${brDate(r.paid_at)}${r.account_name ? ` (${esc(r.account_name)})` : ''}` : ''}</p>${al}
      ${r.itens_solicitacao.length || r.kind === 'reembolso' ? `<h5>Gastos</h5><div class="ds-table-wrap"><table class="ds-table"><tr><th>Data</th><th>Descrição</th><th>Categoria</th><th class="ds-num">Valor</th><th>Comprovante</th><th></th></tr>${itemRows(r.itens_solicitacao) || '<tr><td colspan="6" class="muted">Nenhum gasto incluído.</td></tr>'}</table></div>` : ''}
      ${r.kind === 'adiantamento' && ['pago', 'prestacao', 'devolver', 'complementar', 'encerrado'].includes(r.status) ? `<h5>Prestação de contas ${r.prestacao_cents != null ? `— gasto ${brl(r.prestacao_cents)} de ${brl(r.amount_cents)}` : ''}</h5><div class="ds-table-wrap"><table class="ds-table"><tr><th>Data</th><th>Descrição</th><th>Categoria</th><th class="ds-num">Valor</th><th>Comprovante</th><th></th></tr>${itemRows(r.itens_prestacao) || '<tr><td colspan="6" class="muted">Nenhum gasto ainda.</td></tr>'}</table></div>` : ''}
      ${r.pode.editar ? `<form id="dpItemF" class="ds-form" style="margin-top:8px"><label>Data * <input type="date" name="date" required max="${dp.meta.today}" /></label><label class="ds-full">Descrição * <input name="description" required /></label>
        <label>Estabelecimento <input name="supplier" /></label><label>Valor (R$) * <input name="amount" required /></label><label>Categoria <select name="category_id">${catOpts(r.category_id)}</select></label><label>Centro de custo <select name="cost_center">${ccOpts(r.cost_center)}</select></label>
        <label class="ds-full">Comprovante (PDF ou foto) * <input type="file" name="file" accept="application/pdf,image/*" required /></label><div><button class="btn">➕ Incluir gasto</button></div></form>` : ''}
      <div class="ds-form-actions" style="margin-top:8px">
        ${r.pode.enviar ? `<button type="button" class="btn primary" data-act="enviar">📤 ${r.status === 'pago' ? 'Enviar prestação de contas' : 'Enviar para aprovação'}</button>` : ''}
        ${r.pode.cancelar ? '<button type="button" class="btn" data-act="cancelar">Cancelar pedido</button>' : ''}
        ${r.pode.aprovar ? '<button type="button" class="btn primary" data-act="aprovar">✅ Aprovar</button> <button type="button" class="btn" data-act="reprovar">✖ Reprovar / devolver</button>' : ''}
        ${r.pode.pagar ? `<label>Conta <select id="dpAcc">${accOpts()}</select></label><label>Data <input type="date" id="dpDate" value="${dp.meta.today}" /></label><button type="button" class="btn primary" data-act="pagar">💸 ${r.status === 'complementar' ? `Pagar complemento ${brl(-r.saldo_cents)}` : 'Registrar pagamento'}</button>` : ''}
        ${r.pode.devolucao ? `<label>Conta <select id="dpAcc">${accOpts()}</select></label><label>Data <input type="date" id="dpDate" value="${dp.meta.today}" /></label><button type="button" class="btn primary" data-act="devolucao">↩️ Registrar devolução de ${brl(r.saldo_cents)}</button>` : ''}
        <button type="button" class="btn" data-act="fechar">Fechar</button></div></div>`;
    const reload = async () => { await (id === 'dpAprovar' ? renderAprovar() : renderList(id, id === 'dpTodas' ? '1' : '')); detail(id, rid); };
    $('#dpItemF')?.addEventListener('submit', async (e) => { e.preventDefault(); try { await api(`/api/financas/despesas/${rid}/itens`, { method: 'POST', body: new FormData(e.target) }); dsToast('Gasto incluído'); reload(); } catch (err) { fail(err); } });
    box.querySelectorAll('[data-rmitem]').forEach((b) => b.addEventListener('click', async () => { if (!(await dsConfirm({ titulo: 'Tirar este gasto', texto: 'O gasto sai da solicitação.', confirmar: 'Tirar', perigo: true }))) return; try { await api(`/api/financas/despesas/${rid}/itens/${b.dataset.rmitem}/remover`, { method: 'POST', body: {} }); reload(); } catch (err) { fail(err); } }));
    box.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', async () => {
      const a = b.dataset.act;
      if (a === 'fechar') { box.innerHTML = ''; return; }
      try {
        let body = {};
        if (a === 'cancelar' || a === 'reprovar') { const reason = await dsPrompt(a === 'cancelar' ? { titulo: 'Cancelar o pedido', rotulo: 'Motivo (opcional)', obrigatorio: false, confirmar: 'Cancelar pedido', perigo: true } : { titulo: 'Reprovar / devolver', texto: 'A prestação de contas volta para a pessoa corrigir.', rotulo: 'Motivo', confirmar: 'Reprovar', perigo: true }); if (reason == null) return; body = { reason }; }
        if (a === 'aprovar') { const c = await dsPrompt({ titulo: 'Aprovar', rotulo: 'Comentário (opcional)', obrigatorio: false, confirmar: 'Aprovar' }); if (c == null) return; body = { comentario: c }; }
        if (a === 'pagar' || a === 'devolucao') { body = { account_id: $('#dpAcc').value, date: $('#dpDate').value }; if (!(await dsConfirm({ titulo: a === 'pagar' ? 'Registrar pagamento' : 'Registrar devolução', texto: 'A movimentação será lançada na conta escolhida.', confirmar: 'Confirmar' }))) return; }
        const res = await api(`/api/financas/despesas/${rid}/${a}`, { method: 'POST', body });
        dsToast(res.alcada_resultado?.mensagem || 'Feito');
        reload();
      } catch (err) { fail(err); }
    }));
  }

  async function renderAprovar() {
    const el = $('#dpAprovar');
    el.innerHTML = '<p class="muted">Carregando…</p>';
    let d;
    try { d = await api('/api/financas/despesas/aprovar'); } catch (err) { dsError(el, err); return; }
    const b = $('#dpAprCount'); b.textContent = d.list.length; b.classList.toggle('hidden', !d.list.length);
    el.innerHTML = `<p class="muted small-note">Pedidos e prestações de contas aguardando. Com regra de alçada (🏛️ Diretoria › Alçadas, tipo "Despesa da equipe"), a aprovação segue as etapas da faixa de valor. Quem pediu nunca aprova o próprio.</p><div id="dpAprovarForm"></div>
      <div class="ds-table-wrap"><table class="ds-table"><tr><th>Nº</th><th>Pessoa</th><th>O quê</th><th class="ds-num">Valor</th><th>Alçada</th><th></th></tr>
      ${d.list.map((r) => `<tr><td><b>${esc(r.number)}</b></td><td>${esc(r.user_name)}</td><td>${r.status === 'prestacao' ? 'Prestação de contas' : esc(r.kind_label)}: ${esc(r.purpose)}</td><td class="ds-num">${brl(r.status === 'prestacao' ? r.prestacao_cents : r.amount_cents)}</td>
        <td>${r.alcada?.regra ? `${r.alcada.aprovacoes.length}/${r.alcada.etapas}` : 'sem regra'}</td><td><button class="btn small" data-open="${r.id}">Abrir</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nada aguardando.</td></tr>'}</table></div>`;
    el.querySelectorAll('[data-open]').forEach((x) => x.addEventListener('click', () => detail('dpAprovar', Number(x.dataset.open))));
  }

  // =================================================================== cartões (portador e financeiro)
  async function renderCartoes() {
    const el = $('#dpCartoes');
    el.innerHTML = '<p class="muted">Carregando…</p>';
    let c;
    try { c = await api('/api/financas/cartoes'); } catch (err) { dsError(el, err); return; }
    el.innerHTML = `<p class="muted small-note">${c.meus ? 'Os cartões corporativos em seu nome: lance as compras e anexe os comprovantes; o financeiro confere e fecha a fatura.' : 'Todos os cartões (gestão completa em 💰 Financeiro › 💳 Cartões corporativos).'}</p>
      <div class="ds-table-wrap"><table class="ds-table"><tr><th>Cartão</th><th class="ds-num">Limite</th><th class="ds-num">Usado</th><th>A conferir</th><th></th></tr>
      ${c.list.map((k) => `<tr><td><b>${esc(k.name)}</b>${k.last4 ? ` •••• ${esc(k.last4)}` : ''}</td><td class="ds-num">${brl(k.limit_cents)}</td><td class="ds-num">${brl(k.usado_cents)}</td><td>${k.a_conferir || ''}</td><td><button class="btn small" data-faturas="${k.id}">🧾 Faturas</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nenhum cartão em seu nome.</td></tr>'}
      </table></div><div id="dpInv"></div>`;
    el.querySelectorAll('[data-faturas]').forEach((b) => b.addEventListener('click', () => window.salCardInvoices('#dpInv', Number(b.dataset.faturas), dp.meta, renderCartoes)));
  }

  /** Faturas de um cartão (usado aqui e em Financeiro › Cartões). meta = /api/financas/despesas/meta. */
  window.salCardInvoices = async function salCardInvoices(target, cardId, meta, onBack, openInv = null) {
    const el = $(target);
    let d;
    try { d = await api(`/api/financas/cartoes/${cardId}/faturas`); } catch (err) { return fail(err); }
    const k = d.card;
    const cOpts = (cur) => `<option value="">— categoria —</option>${meta.categories.map((c) => `<option value="${c.id}"${Number(cur) === c.id ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}`;
    const ccO = (cur) => `<option value="">— centro —</option>${meta.cost_centers.map((c) => `<option value="${esc(c.code)}"${cur === c.code ? ' selected' : ''}>${esc(c.code)}</option>`).join('')}`;
    el.innerHTML = `<div class="ds-card fin-card"><h4>💳 ${esc(k.name)}${k.last4 ? ` •••• ${esc(k.last4)}` : ''} — limite ${brl(k.limit_cents)}, usado ${brl(k.usado_cents)}${k.acima_do_limite ? ' <b class="cx-neg">(acima do limite)</b>' : ''}</h4>
      <form id="ciNew" class="ds-form"><label>Data * <input type="date" name="date" required /></label><label class="ds-full">Descrição * <input name="description" required /></label><label>Estabelecimento <input name="merchant" /></label>
        <label>Valor (R$; negativo = estorno) * <input name="amount" required /></label><label>Parcela <input name="installment" placeholder="ex.: 2/6" /></label><label>Categoria <select name="category_id">${cOpts(k.category_id)}</select></label><label>Centro <select name="cost_center">${ccO(k.cost_center)}</select></label>
        <label class="ds-full">Comprovante <input type="file" name="file" accept="application/pdf,image/*" /></label><div><button class="btn">➕ Lançar despesa</button></div></form>
      ${meta.can_manage_cards ? `<form id="ciImp" class="ds-toolbar"><label>Importar fatura (OFX/CSV/XLSX) <input type="file" name="file" required /></label><label>Compras no arquivo vêm <select name="sinal"><option value="negativo">negativas (OFX)</option><option value="positivo">positivas</option></select></label>
        <button class="btn" name="dry" value="1">🔎 Conferir</button> <button class="btn">📥 Importar</button> <span class="muted" id="ciImpMsg"></span></form>` : ''}
      <div class="ds-table-wrap"><table class="ds-table"><tr><th>Fatura</th><th>Fecha</th><th>Vence</th><th>Soma</th><th>A conferir</th><th>Situação</th><th></th></tr>
        ${d.list.map((i) => `<tr><td><b>${esc(i.ref_month.split('-').reverse().join('/'))}</b></td><td>${brDate(i.closing_date)}</td><td>${brDate(i.due_date)}</td><td class="ds-num">${brl(i.soma_cents)}</td><td>${i.a_conferir || ''}${i.sem_comprovante ? `<br><small class="muted">${i.sem_comprovante} sem comprovante</small>` : ''}</td>
          <td>${esc(i.status_label)}${i.conta_a_pagar ? `<br><small>conta a pagar: ${i.conta_a_pagar.status}</small>` : ''}</td><td><button class="btn small" data-inv="${i.id}">Abrir</button></td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nenhuma fatura ainda.</td></tr>'}
      </table></div><div id="ciDet"></div><button type="button" class="btn" id="ciBack">Fechar</button></div>`;
    $('#ciBack').onclick = () => { el.innerHTML = ''; onBack?.(); };
    $('#ciNew').onsubmit = async (e) => { e.preventDefault(); const fd = new FormData(e.target); if (!fd.get('file')?.size) fd.delete('file');
      try { const r = await api(`/api/financas/cartoes/${cardId}/despesas`, { method: 'POST', body: fd }); if (r.aviso) dsToast(r.aviso, 'warn'); dsToast('Despesa lançada'); again(r.invoice.id); } catch (err) { fail(err); } };
    const imp = $('#ciImp');
    if (imp) imp.onsubmit = async (e) => { e.preventDefault(); const fd = new FormData(imp); if (e.submitter?.value === '1') fd.append('dry_run', '1');
      try { const r = await api(`/api/financas/cartoes/${cardId}/importar`, { method: 'POST', body: fd }); $('#ciImpMsg').textContent = `${r.dry_run ? 'Conferência: ' : ''}${r.novas} nova(s), ${r.repetidas} repetida(s)${r.em_fatura_fechada ? `, ${r.em_fatura_fechada} em fatura fechada (ignoradas)` : ''}.`; if (!r.dry_run) salCardInvoices(target, cardId, meta, onBack); } catch (err) { fail(err); } };
    el.querySelectorAll('[data-inv]').forEach((b) => b.addEventListener('click', () => invDetail(Number(b.dataset.inv))));
    if (openInv) invDetail(openInv);
    const again = (invId) => salCardInvoices(target, cardId, meta, onBack, invId); // recarrega a lista (soma, a conferir, situação) e reabre a fatura

    async function invDetail(invId) {
      let x;
      try { x = await api(`/api/financas/faturas/${invId}`); } catch (err) { return fail(err); }
      const i = x.invoice; const open = i.status === 'aberta';
      $('#ciDet').innerHTML = `<h5>Fatura ${esc(i.ref_month.split('-').reverse().join('/'))} — ${esc(i.status_label)} — soma ${brl(i.soma_cents)}</h5>
        <div class="ds-table-wrap"><table class="ds-table"><tr><th>Data</th><th>Descrição</th><th class="ds-num">Valor</th><th>Categoria / centro</th><th>Comprovante</th><th>Conferência</th><th></th></tr>
        ${x.list.map((e) => `<tr><td>${brDate(e.date)}</td><td>${esc(e.description)}${e.merchant ? `<br><small>${esc(e.merchant)}</small>` : ''}${e.installment ? ` <small>(${esc(e.installment)})</small>` : ''}</td><td class="ds-num">${brl(e.amount_cents)}</td>
          <td>${open ? `<select data-ecat="${e.id}">${cOpts(e.category_id)}</select><select data-ecc="${e.id}">${ccO(e.cost_center)}</select>` : `${esc(e.category_label || '—')} ${esc(e.cost_center || '')}`}</td>
          <td>${e.has_file ? `<a href="/api/financas/cartoes/despesas/${e.id}/comprovante" target="_blank" rel="noopener">📎</a>` : '—'}${open ? ` <label class="btn small" style="cursor:pointer">📤<input type="file" data-efile="${e.id}" accept="application/pdf,image/*" hidden /></label>` : ''}</td>
          <td>${esc(e.status_label)}${e.checked_name ? `<br><small>${esc(e.checked_name)}</small>` : ''}${e.check_note ? `<br><small class="muted">${esc(e.check_note)}</small>` : ''}</td>
          <td>${open && x.pode_conferir ? `<button class="btn small" data-chk="${e.id}" data-s="conferida">✅</button> <button class="btn small" data-chk="${e.id}" data-s="contestada">⚠️</button>${e.status !== 'pendente' ? ` <button class="btn small" data-chk="${e.id}" data-s="pendente">↺</button>` : ''} <button class="btn small" data-erm="${e.id}">🗑</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Sem despesas.</td></tr>'}
        </table></div>
        ${meta.can_manage_cards ? (open ? `<button type="button" class="btn primary" id="ciClose" ${i.a_conferir ? 'disabled title="Há despesas a conferir"' : ''}>🔒 Fechar fatura e gerar a conta a pagar</button>` : (i.conta_a_pagar?.status !== 'pago' ? '<button type="button" class="btn" id="ciReopen">Reabrir fatura</button>' : '')) : ''}`;
      const det = $('#ciDet');
      const put = async (id, body) => { try { await api(`/api/financas/cartoes/despesas/${id}`, { method: 'PUT', body }); again(invId); } catch (err) { fail(err); } };
      det.querySelectorAll('[data-ecat]').forEach((s) => { s.onchange = () => put(s.dataset.ecat, { category_id: s.value }); });
      det.querySelectorAll('[data-ecc]').forEach((s) => { s.onchange = () => put(s.dataset.ecc, { cost_center: s.value }); });
      det.querySelectorAll('[data-efile]').forEach((f) => { f.onchange = () => { const fd = new FormData(); fd.append('file', f.files[0]); put(f.dataset.efile, fd); }; });
      det.querySelectorAll('[data-chk]').forEach((b) => b.addEventListener('click', async () => {
        let note = '';
        if (b.dataset.s !== 'pendente') { note = await dsPrompt(b.dataset.s === 'contestada' ? { titulo: 'Contestar a despesa', rotulo: 'Motivo da contestação com o emissor', confirmar: 'Contestar' } : { titulo: 'Conferir a despesa', rotulo: 'Observação (obrigatória se não houver comprovante)', obrigatorio: false, confirmar: 'Marcar conferida' }); if (note == null) return; }
        try { await api(`/api/financas/cartoes/despesas/${b.dataset.chk}/conferir`, { method: 'POST', body: { status: b.dataset.s, note } }); again(invId); } catch (err) { fail(err); }
      }));
      det.querySelectorAll('[data-erm]').forEach((b) => b.addEventListener('click', async () => { const reason = await dsPrompt({ titulo: 'Tirar a despesa', rotulo: 'Motivo (ex.: duplicada)', confirmar: 'Tirar', perigo: true }); if (!reason) return; try { await api(`/api/financas/cartoes/despesas/${b.dataset.erm}/remover`, { method: 'POST', body: { reason } }); again(invId); } catch (err) { fail(err); } }));
      $('#ciClose')?.addEventListener('click', async () => { const f = await window.finFormDlg({ titulo: '🔒 Fechar a fatura', texto: 'Gera a conta a pagar no Financeiro.', confirmar: 'Fechar fatura', corpo: `<label class="ds-field"><span>Vencimento da fatura</span><input type="date" name="due" value="${esc(i.due_date || '')}" required /></label>` }); const due = f?.due; if (!due) return; try { await api(`/api/financas/faturas/${invId}/fechar`, { method: 'POST', body: { due_date: due } }); dsToast('Fatura fechada: conta a pagar gerada no Financeiro'); again(invId); } catch (err) { fail(err); } });
      $('#ciReopen')?.addEventListener('click', async () => { const reason = await dsPrompt({ titulo: 'Reabrir a fatura', texto: 'A conta a pagar em aberto será cancelada.', rotulo: 'Motivo da reabertura', confirmar: 'Reabrir', perigo: true }); if (!reason) return; try { await api(`/api/financas/faturas/${invId}/reabrir`, { method: 'POST', body: { reason } }); again(invId); } catch (err) { fail(err); } });
    }
  };
})();
