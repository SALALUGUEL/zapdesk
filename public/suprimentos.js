// SAL SUPPLY + SAL STOCK (094), dentro de 📦 Compras e estoque: abas 📋 Inventário (contagem com aprovação) e
// 🔄 Reposição (sugestão pelo consumo), bloco ⚠️ Divergências no detalhe do pedido e lista geral de divergências.
// Usa os utilitários globais de app.js ($, $$, api, esc, toast) e o contexto de public/compras.js (window.comprasCtx).
// API em src/suprimentos.js. Documentação: docs/COMPRAS-ESTOQUE.md
(() => {
  // 134: diálogos do padrão SAL (public/ds.js) no lugar de alert/confirm/prompt do navegador
  const dsSure = (texto) => dsConfirm({ titulo: 'Confirmar', texto, confirmar: 'Confirmar' });
  const TITULO_DLG = 'Informe'; // título dos diálogos deste módulo (dsPrompt/dsConfirm direto, 148)
  const dsFail = (m) => dsToast(String(m ?? ''), 'danger');
  const dsWarn = (m) => dsToast(String(m ?? ''), 'warn');
  const X = () => window.comprasCtx;
  const sx = { meta: null, inv: null, rep: null };
  const loadMeta = async () => { if (!sx.meta) sx.meta = await api('/api/compras/suprimentos/meta'); return sx.meta; };
  const optObj = (obj, cur = '') => Object.entries(obj).map(([k, v]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const ST = { contando: 'fr-al-info', aguardando_aprovacao: 'fr-al-soon', aprovado: '', cancelado: '' };
  const fail = (err) => dsFail(err.message);

  // ======================================================== 📋 inventário
  async function renderCounts() {
    const { ce, el, opt, locOpts } = X();
    el('ceInv').innerHTML = `<div class="rep-filters">
        <label>Situação <select id="sxInvSt"><option value="abertos">Em andamento</option><option value="aprovado">Aprovados</option><option value="cancelado">Cancelados</option><option value="">Todos</option></select></label>
      </div>
      ${ce.meta.can_move ? `<details class="fr-box"><summary>➕ Abrir inventário de um local</summary><form class="pt-new rep-filters" data-sx-form="novo-inv">
        <label>Local * <select name="location_id" required>${locOpts('', '—')}</select></label>
        <label>Só a categoria <select name="category"><option value="">Todas</option>${opt(ce.meta.categories, '')}</select></label>
        <label class="check"><input type="checkbox" name="blind" value="1" /> contagem às cegas (quem conta não vê o saldo do sistema)</label>
        <label style="flex:1">Observação <input name="notes" maxlength="1000" /></label><button class="btn primary">Abrir inventário</button></form></details>` : ''}
      <div class="table-wrap"><table class="table com-table" id="sxInvTable"></table></div><div id="sxInvDetail"></div>
      <p class="muted small-note">Conte o local, lance a contagem e envie para aprovação. O estoque <b>só muda quando uma pessoa com "Ajusta estoque" aprova</b> (alçada "Ajuste de inventário", se houver regra; quem contou/enviou não aprova o próprio). Se houver movimentação depois do envio, a aprovação é recusada: reprove (volta para contagem) e envie de novo.</p>`;
    $('#sxInvSt').onchange = loadCounts;
    loadCounts();
  }
  async function loadCounts() {
    try {
      const r = await api(`/api/compras/inventarios?status=${encodeURIComponent($('#sxInvSt').value)}`); const { list } = r;
      window.avisoTeto?.('#sxInvTable', r, 'inventários', 'Os que aguardam aprovação e os em contagem vêm primeiro. Para ver os demais, escolha a situação.'); // 221 (P-219a)
      const { brl, brDT } = X();
      $('#sxInvTable').innerHTML = list.length ? `<tr><th>Inventário</th><th>Local</th><th>Contados</th><th>Sobras</th><th>Faltas</th><th>Situação</th><th>Aberto</th></tr>${list.map((c) => `
        <tr class="fr-row" data-sx-inv="${c.id}"><td><b>${esc(c.code)}</b>${c.blind ? ' <small class="muted">às cegas</small>' : ''}</td><td>${esc(c.location_name)}</td><td>${c.counted}/${c.lines}</td>
        <td>${c.status === 'contando' ? '—' : brl(c.gain_cents)}</td><td>${c.status === 'contando' ? '—' : brl(c.loss_cents)}</td><td><span class="fr-al ${ST[c.status] || ''}">${esc(c.status_label)}</span></td>
        <td><small>${brDT(c.created_at)}<br>${esc(c.created_by_name || '')}</small></td></tr>`).join('')}` : '<tr><td class="muted">Nenhum inventário.</td></tr>';
    } catch (err) { $('#sxInvTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }
  async function openCount(id) {
    try { renderCount(await api(`/api/compras/inventarios/${id}`)); } catch (err) { fail(err); }
  }
  function renderCount(c) {
    sx.inv = c;
    const { brl, brDT, qt, ce } = X();
    const box = $('#sxInvDetail'); if (!box) return;
    const sys = !c.hidden_system;
    const meta = ce.meta;
    const inList = new Set(c.lines.map((l) => l.item_id));
    box.innerHTML = `<h3 style="margin:10px 0 4px">📋 ${esc(c.code)} · ${esc(c.location_name)} <span class="fr-al ${ST[c.status] || ''}">${esc(c.status_label)}</span></h3>
      <p class="small-note">Aberto por ${esc(c.created_by_name || '?')} em ${brDT(c.created_at)}${c.category_label ? ` · só ${esc(c.category_label)}` : ''}${c.blind ? ' · às cegas' : ''}${c.submitted_at ? ` · enviado por ${esc(c.submitted_by_name || '?')} em ${brDT(c.submitted_at)}` : ''}${c.approved_at ? ` · aprovado por ${esc(c.approved_by_name || '?')} em ${brDT(c.approved_at)}` : ''}</p>
      ${c.reject_reason && c.status === 'contando' ? `<p class="fr-al fr-al-late">Reprovado: ${esc(c.reject_reason)}</p>` : ''}
      ${c.cancel_reason ? `<p class="fr-al fr-al-late">Cancelado: ${esc(c.cancel_reason)}</p>` : ''}
      ${c.status !== 'contando' ? `<p>Sobras ${brl(c.gain_cents)} · faltas ${brl(c.loss_cents)} <small class="muted">(custo médio no envio)</small></p>` : ''}
      ${c.alcada?.regra ? `<p class="small-note">✍️ Alçada: ${c.alcada.etapas} etapa(s)${c.alcada.aprovacoes.length ? ` · já aprovaram: ${c.alcada.aprovacoes.map((a) => esc(a.user_name || '')).join(', ')}` : ''}${c.alcada.faltam.length ? ` · falta: ${c.alcada.faltam.map((f) => esc(f.level_name)).join(', ')}` : ''}</p>` : ''}
      <form data-sx-form="contagem"><div class="table-wrap"><table class="table com-table"><tr><th>Código</th><th>Item</th>${sys ? '<th>Sistema</th>' : ''}<th>Contado</th>${sys && c.status !== 'contando' ? '<th>Diferença</th><th>Valor</th>' : ''}<th>Observação</th></tr>
      ${c.lines.map((l) => `<tr><td><b>${esc(l.code)}</b></td><td>${esc(l.description)} <small class="muted">${esc(l.unit)}</small></td>${sys ? `<td>${qt(l.system)}</td>` : ''}
        <td>${c.can_count ? `<input name="c_${l.item_id}" inputmode="decimal" style="width:80px" value="${l.counted == null ? '' : qt(l.counted)}" />` : l.counted == null ? '—' : qt(l.counted)}</td>
        ${sys && c.status !== 'contando' ? `<td>${l.diff ? `<b>${l.diff > 0 ? '+' : ''}${qt(l.diff)}</b>` : '0'}</td><td>${l.diff_cents ? brl(l.diff_cents) : '—'}</td>` : ''}
        <td>${c.can_count ? `<input name="n_${l.item_id}" maxlength="300" value="${esc(l.note || '')}" />` : esc(l.note || '')}</td></tr>`).join('')}</table></div>
      ${c.can_count ? `<p class="row wrap" style="gap:6px"><button class="btn primary">💾 Salvar contagem</button> <button type="button" class="btn" data-sx="enviar-inv">📨 Enviar para aprovação</button>
        <small class="muted">${c.pending} item(ns) sem contagem (contou zero? informe 0).</small></p>` : ''}</form>
      ${c.can_count ? `<form class="rep-filters" data-sx-form="item-inv"><label>Achou item fora da lista? <select name="item_id">${meta.items.filter((i) => !inList.has(i.id)).map((i) => `<option value="${i.id}">${esc(i.code)} — ${esc(i.description)}</option>`).join('')}</select></label><button class="btn">➕ Incluir</button></form>` : ''}
      <p class="row wrap" style="gap:6px;margin:10px 0">
        <a class="btn" href="/api/compras/inventarios/${c.id}/folha" target="_blank" rel="noopener">🖨️ Folha de contagem</a>
        ${c.can_approve ? `<button type="button" class="btn primary" data-sx="aprovar-inv">✅ Aprovar e lançar os ajustes</button> <button type="button" class="btn" data-sx="reprovar-inv">❌ Reprovar (recontar)</button>` : ''}
        ${c.status === 'aguardando_aprovacao' && !c.can_approve ? '<span class="muted">Aguardando quem tem "Ajusta estoque".</span>' : ''}
        ${c.can_cancel ? '<button type="button" class="btn" data-sx="cancelar-inv">🚫 Cancelar inventário</button>' : ''}</p>`;
    box.scrollIntoView({ block: 'start' });
  }

  // ======================================================== 🔄 reposição
  async function renderReplenish() {
    const { el, locOpts } = X();
    el('ceRep').innerHTML = `<div class="rep-filters">
        <label>Consumo dos últimos <select id="sxRepDias">${[30, 60, 90, 180].map((d) => `<option value="${d}"${d === 90 ? ' selected' : ''}>${d} dias</option>`).join('')}</select></label>
        <label>Comprar para cobrir <select id="sxRepCob">${[15, 30, 45, 60, 90].map((d) => `<option value="${d}"${d === 30 ? ' selected' : ''}>${d} dias</option>`).join('')}</select></label>
        <label>Receber em <select id="sxRepLoc">${locOpts('', '—')}</select></label>
      </div><div id="sxRepBody"></div>
      <p class="muted small-note"><b>Como calcula:</b> consumo diário = (saídas − devoluções) do período ÷ dias; <b>ponto de pedido</b> = estoque mínimo + consumo diário × prazo de reposição do item; sugere quando saldo + o que já está em compra ≤ ponto de pedido, a quantidade para chegar ao ponto de pedido + consumo × dias de cobertura (arredondada para cima). É só sugestão: confira e gere a requisição, que segue cotação e aprovação normais. O prazo de reposição fica no cadastro do item.</p>`;
    $('#sxRepDias').onchange = loadReplenish; $('#sxRepCob').onchange = loadReplenish;
    loadReplenish();
  }
  async function loadReplenish() {
    const { brl, qt } = X();
    try {
      const r = sx.rep = await api(`/api/compras/reposicao?dias=${$('#sxRepDias').value}&cobertura=${$('#sxRepCob').value}`);
      $('#sxRepBody').innerHTML = r.list.length ? `<form data-sx-form="reposicao"><div class="table-wrap"><table class="table com-table"><tr><th></th><th>Item</th><th>Saldo</th><th>Em compra</th><th>Mínimo</th><th>Consumo/mês</th><th>Prazo</th><th>Ponto de pedido</th><th>Comprar</th><th>Estimado</th><th>Último fornecedor</th></tr>
        ${r.list.map((i) => `<tr><td><input type="checkbox" name="on_${i.id}" checked /></td><td><b>${esc(i.code)}</b> ${esc(i.description)}</td><td>${qt(i.qty)} ${esc(i.unit)}</td><td>${qt(i.in_purchase)}</td><td>${qt(i.min)}</td>
          <td>${qt(i.monthly)}</td><td>${i.lead_days != null ? `${i.lead_days} d` : '<small class="muted">—</small>'}</td><td>${qt(i.reorder)}</td>
          <td><input name="q_${i.id}" inputmode="decimal" style="width:80px" value="${qt(i.suggested)}" /></td><td>${brl(i.estimated_cents)}</td><td><small>${esc(i.last_supplier || '—')}</small></td></tr>`).join('')}</table></div>
        <p>Total estimado (custo médio): <b>${brl(r.total_estimado_cents)}</b></p>
        ${r.can_request ? '<p><button class="btn primary">🛒 Gerar requisição com os marcados</button></p>' : '<p class="muted small-note">Gerar a requisição exige a permissão "Pede compras".</p>'}</form>`
        : `<p class="muted">✅ Nada a repor com esses parâmetros (desde ${esc(X().brDate(r.desde))}).</p>`;
    } catch (err) { $('#sxRepBody').innerHTML = `<p>${esc(err.message)}</p>`; }
  }

  // ======================================================== ⚠️ divergências
  async function divBox(p) {
    const box = $('#ceDivBox'); if (!box) return;
    if (!['pedido', 'parcial', 'recebida', 'encerrada'].includes(p.status)) { box.innerHTML = ''; return; }
    try {
      const [m, d] = await Promise.all([loadMeta(), api(`/api/compras/pedidos/${p.id}/divergencias`)]);
      const { brl, brDT, qt } = X();
      box.innerHTML = `<h4 class="dash-h">⚠️ Divergências no recebimento ${d.list.filter((x) => x.status === 'aberta').length ? `<span class="com-pend">${d.list.filter((x) => x.status === 'aberta').length}</span>` : ''}</h4>
        ${d.list.length ? `<ul class="fr-links">${d.list.map((x) => `<li><b>${esc(x.kind_label)}</b>${x.item_description ? ` · ${esc(x.item_description)}` : ''}${x.qty != null ? ` · ${qt(x.qty)}` : ''}${x.amount_cents != null ? ` · ${brl(x.amount_cents)}` : ''} — ${esc(x.description)}
          <br><small class="muted">${esc(x.created_by_name || '')} · ${brDT(x.created_at)}</small>
          ${x.status === 'resolvida' ? `<br><small>✅ ${esc(x.resolution_label)}${x.resolution_note ? ` — ${esc(x.resolution_note)}` : ''} · ${esc(x.resolved_by_name || '')} ${brDT(x.resolved_at)}</small>`
            : d.can_resolve ? `<br><form class="rep-filters" data-sx-form="resolver" data-id="${x.id}"><select name="resolution" required><option value="">Como foi resolvida…</option>${optObj(m.div_resolutions)}</select><input name="note" maxlength="1000" placeholder="detalhe" /><button class="btn small">Resolver</button></form>` : ' <span class="fr-al fr-al-soon">aberta</span>'}</li>`).join('')}</ul>` : '<p class="muted">Nenhuma divergência registrada.</p>'}
        ${d.can_add ? `<details class="fr-box"><summary>➕ Registrar divergência (falta, avaria, item errado, preço…)</summary><form class="pt-new rep-filters" data-sx-form="divergencia">
          <label>Tipo * <select name="kind" required>${optObj(m.div_kinds)}</select></label>
          <label>Item <select name="purchase_item_id"><option value="">—</option>${p.items.map((i) => `<option value="${i.id}">${esc(i.description)}</option>`).join('')}</select></label>
          ${p.receipts.length ? `<label>Recebimento <select name="receipt_id"><option value="">—</option>${p.receipts.map((r) => `<option value="${r.id}">${X().brDate(r.date)}${r.invoice_number ? ` · NF ${esc(r.invoice_number)}` : ''}</option>`).join('')}</select></label>` : ''}
          <label>Qtd <input name="qty" inputmode="decimal" style="width:70px" /></label><label>Valor (R$) <input name="amount" inputmode="decimal" style="width:90px" /></label>
          <label style="flex:1">Descrição * <input name="description" maxlength="1000" required placeholder="ex.: vieram 8 de 10; galão amassado" /></label>
          <button class="btn">Registrar</button></form>
          <p class="muted small-note">A divergência não mexe no estoque nem no Financeiro: receba só o que chegou; devolução física é saída do estoque; abatimento se ajusta na conta a pagar.</p></details>` : ''}`;
    } catch { box.innerHTML = ''; }
  }
  async function renderDivergences(status = 'aberta') {
    const { el, brl, brDT, qt } = X();
    el('cePed').innerHTML = `<p><button type="button" class="link" data-ce="pedidos">← Voltar às compras</button></p><h3 style="margin:4px 0">⚠️ Divergências no recebimento</h3>
      <div class="rep-filters"><label>Situação <select id="sxDivSt"><option value="aberta">Abertas</option><option value="resolvida">Resolvidas</option><option value="">Todas</option></select></label></div><div id="sxDivBody"></div>`;
    $('#sxDivSt').value = status;
    $('#sxDivSt').onchange = () => renderDivergences($('#sxDivSt').value);
    try {
      const d = await api(`/api/compras/divergencias?status=${encodeURIComponent(status)}`);
      $('#sxDivBody').innerHTML = `${window.avisoTetoHtml?.(d, 'divergências', 'As abertas vêm primeiro, das mais recentes para as mais antigas. Para ver as demais, escolha a situação. O quadro por fornecedor conta todas.') || ''}${d.list.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Pedido</th><th>Fornecedor</th><th>Tipo</th><th>Item</th><th>Qtd / valor</th><th>Descrição</th><th>Situação</th><th>Quando</th></tr>${d.list.map((x) => `
        <tr class="fr-row" data-ce-p="${x.purchase_id}"><td><b>${esc(x.po_code || x.code)}</b></td><td>${esc(x.supplier_name || '—')}</td><td>${esc(x.kind_label)}</td><td>${esc(x.item_description || '—')}</td>
        <td>${x.qty != null ? qt(x.qty) : ''}${x.amount_cents != null ? ` ${brl(x.amount_cents)}` : ''}</td><td><small>${esc(x.description)}</small></td>
        <td>${x.status === 'resolvida' ? `✅ ${esc(x.resolution_label)}` : '<span class="fr-al fr-al-soon">aberta</span>'}</td><td><small>${brDT(x.created_at)}</small></td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhuma divergência.</p>'}
        ${d.por_fornecedor.length ? `<h4 class="dash-h">Por fornecedor</h4><table class="table com-table"><tr><th>Fornecedor</th><th>Divergências</th><th>Abertas</th></tr>${d.por_fornecedor.map((f) => `<tr><td>${esc(f.supplier_name || '—')}${f.supplier_doc ? ` <small class="muted">${esc(f.supplier_doc)}</small>` : ''}</td><td>${f.total}</td><td>${f.abertas}</td></tr>`).join('')}</table>` : ''}`;
    } catch (err) { $('#sxDivBody').innerHTML = `<p>${esc(err.message)}</p>`; }
  }

  // ======================================================== eventos
  const dlg = $('#ceDlg');
  if (!dlg) return;
  dlg.addEventListener('click', async (e) => {
    const t = e.target;
    const iv = t.closest('[data-sx-inv]'); if (iv) return openCount(Number(iv.dataset.sxInv));
    const b = t.closest('[data-sx]'); if (!b) return;
    const a = b.dataset.sx; const c = sx.inv;
    const act = async (fn, msg) => { try { const r = await fn(); if (r?.alcada_resultado && !r.alcada_resultado.concluida) toast(`✍️ ${r.alcada_resultado.mensagem}`); else if (msg) toast(msg); renderCount(r); loadCounts(); window.refreshAlcadasBadge?.(); } catch (err) { fail(err); } };
    if (a === 'divergencias') return renderDivergences();
    if (a === 'enviar-inv') {
      if (!await dsSure('Enviar para aprovação? A contagem não muda mais (salve antes).')) return;
      return act(() => api(`/api/compras/inventarios/${c.id}/enviar`, { method: 'POST' }), 'Enviado para aprovação');
    }
    if (a === 'aprovar-inv') {
      if (!await dsSure(`Aprovar ${c.code}? Serão lançados os ajustes no estoque (sobras ${X().brl(c.gain_cents)}, faltas ${X().brl(c.loss_cents)}).`)) return;
      return act(() => api(`/api/compras/inventarios/${c.id}/aprovar`, { method: 'POST', body: { rev: c.rev } }), 'Inventário aprovado: ajustes lançados');
    }
    if (a === 'reprovar-inv') { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo (ex.: recontar o item X):', rotulo: 'Motivo' }); if (!reason) return; return act(() => api(`/api/compras/inventarios/${c.id}/reprovar`, { method: 'POST', body: { reason } }), 'Voltou para contagem'); }
    if (a === 'cancelar-inv') { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Cancelar o inventário? Motivo:', rotulo: 'Motivo' }); if (!reason) return; return act(() => api(`/api/compras/inventarios/${c.id}/cancelar`, { method: 'POST', body: { reason } }), 'Inventário cancelado'); }
  });
  dlg.addEventListener('submit', (e) => {
    const f = e.target.closest('[data-sx-form]'); if (!f) return;
    e.preventDefault();
    const k = f.dataset.sxForm; const c = sx.inv;
    const body = Object.fromEntries(new FormData(f));
    if (k === 'novo-inv') return (async () => { try { const r = await api('/api/compras/inventarios', { method: 'POST', body: { ...body, blind: f.blind.checked ? '1' : '' } }); toast(`${r.code} aberto`); await loadCounts(); renderCount(r); } catch (err) { fail(err); } })();
    if (k === 'contagem') {
      const lines = c.lines.map((l) => ({ item_id: l.item_id, counted: f[`c_${l.item_id}`]?.value ?? '', note: f[`n_${l.item_id}`]?.value ?? '' }));
      return (async () => { try { renderCount(await api(`/api/compras/inventarios/${c.id}/contagem`, { method: 'PUT', body: { lines } })); toast('Contagem salva'); loadCounts(); } catch (err) { fail(err); } })();
    }
    if (k === 'item-inv') return (async () => { try { renderCount(await api(`/api/compras/inventarios/${c.id}/itens`, { method: 'POST', body })); } catch (err) { fail(err); } })();
    if (k === 'reposicao') {
      const items = sx.rep.list.filter((i) => f[`on_${i.id}`]?.checked).map((i) => ({ item_id: i.id, qty: f[`q_${i.id}`].value }));
      if (!items.length) return dsWarn('Marque ao menos um item');
      return (async () => {
        try { const p = await api('/api/compras/reposicao/requisicao', { method: 'POST', body: { items, location_id: $('#sxRepLoc').value } }); toast(`${p.code} aberta: cote com os fornecedores`); X().openPurchase(p.id); } catch (err) { fail(err); }
      })();
    }
    const p = X().ce.cur;
    if (k === 'divergencia') return (async () => { try { await api(`/api/compras/pedidos/${p.id}/divergencias`, { method: 'POST', body }); toast('Divergência registrada'); X().openPurchase(p.id); } catch (err) { fail(err); } })();
    if (k === 'resolver') return (async () => { try { await api(`/api/compras/divergencias/${f.dataset.id}/resolver`, { method: 'POST', body }); toast('Divergência resolvida'); X().openPurchase(p.id); } catch (err) { fail(err); } })();
  });
  window.supplyUi = { renderCounts, renderReplenish, divBox, renderDivergences };
})();
