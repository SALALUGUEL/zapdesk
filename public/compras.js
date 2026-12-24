// 📦 Compras e estoque (Missão M11): itens com saldo por local e custo médio, movimentações (entrada, saída,
// devolução, ajuste, transferência), alerta de estoque mínimo e compras (requisição → cotações → aprovação
// humana → pedido de compra → recebimento). Também a caixa "Peças do estoque" no detalhe da OS (manutencao.js).
// Botão "📦 Compras" na barra lateral (só para quem tem alguma permissão de estoque/compras).
// Usa os utilitários globais de app.js: $, $$, api, esc, toast, state. Documentação: docs/COMPRAS-ESTOQUE.md
(() => {
  // 134: diálogos do padrão SAL (public/ds.js) no lugar de alert/confirm/prompt do navegador
  const dsSure = (texto) => dsConfirm({ titulo: 'Confirmar', texto, confirmar: 'Confirmar' });
  const TITULO_DLG = 'Informe'; // título dos diálogos deste módulo (dsPrompt/dsConfirm direto, 148)
  const dsFail = (m) => dsToast(String(m ?? ''), 'danger');
  const dsWarn = (m) => dsToast(String(m ?? ''), 'warn');
  const ce = { meta: null, item: null, cur: null, pre: null };
  const brl = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const brDT = (ts) => new Date(ts * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
  const qt = (n) => String(Math.round(Number(n || 0) * 1000) / 1000).replace('.', ',');
  const money2 = (c) => (c == null || c === 0 ? '' : (c / 100).toFixed(2).replace('.', ','));
  const opt = (obj, cur) => Object.entries(obj).map(([k, v]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const locOpts = (cur, empty) => (empty ? `<option value="">${esc(empty)}</option>` : '') + ce.meta.locations.map((l) => `<option value="${l.id}"${Number(cur) === l.id ? ' selected' : ''}>${esc(l.name)}</option>`).join('');
  const stars = (v) => (v == null ? '<span class="muted">sem avaliação</span>' : `<b>${String(v.toFixed ? v.toFixed(1) : v).replace('.', ',')}</b> ${'★'.repeat(Math.round(v))}${'☆'.repeat(5 - Math.round(v))}`);
  // 115: campos de lote/validade/séries do item rastreado na tela de recebimento do pedido de compra (opcionais)
  const recvTrack = (i) => [i.track_lot ? `<input name="rl_${i.id}" maxlength="40" placeholder="lote" style="width:100px" />` : '', i.track_expiry ? `<input type="date" name="re_${i.id}" title="validade" />` : '',
    i.track_serial ? `<textarea name="rs_${i.id}" rows="1" placeholder="nº de série (um por unidade, vírgula ou linha)" style="min-width:180px"></textarea>` : ''].filter(Boolean).join(' ') || '<span class="muted">—</span>';
  const CRIT = { prazo: 'Prazo', qualidade: 'Qualidade', preco: 'Preço', atendimento: 'Atendimento' };
  const gradeSel = (name) => `<label>${CRIT[name]} <select name="${name}" required><option value="">—</option>${[5, 4, 3, 2, 1].map((n) => `<option value="${n}">${n} ${'★'.repeat(n)}</option>`).join('')}</select></label>`;
  /** Bloco de avaliação (pedido de compra ou OS): a avaliação válida, as anuladas e o formulário. */
  const ratingBlock = (r, ratings, canRate, kind) => `<h4 class="dash-h">⭐ Avaliação do fornecedor</h4>
      ${r ? `<p>Média ${stars(r.media)} · prazo ${r.prazo} · qualidade ${r.qualidade} · preço ${r.preco} · atendimento ${r.atendimento}${r.comment ? `<br><small>${esc(r.comment)}</small>` : ''}<br><small class="muted">por ${esc(r.user_name || '?')} em ${brDT(r.created_at)}</small>
        <button type="button" class="btn small" data-ce-anular-aval="${r.id}" data-kind="${kind}">Anular</button></p>` : ''}
      ${(ratings || []).filter((x) => x.voided).map((x) => `<p class="muted"><small>Anulada: média ${String(x.media).replace('.', ',')} por ${esc(x.user_name || '?')} — ${esc(x.void_reason || '')}</small></p>`).join('')}
      ${!r && canRate ? `<form class="rep-filters" data-ce-form="avaliar" data-kind="${kind}">${['prazo', 'qualidade', 'preco', 'atendimento'].map(gradeSel).join('')}
        <label style="flex:1">Comentário <input name="comment" maxlength="1000" /></label><button class="btn">⭐ Avaliar</button></form>
        <p class="muted small-note">Notas de 1 (ruim) a 5 (ótimo). A média entra na ficha do fornecedor. Avaliação não se apaga: se errar, anule com motivo e avalie de novo.</p>` : ''}
      ${!r && !canRate ? '<p class="muted">Sem avaliação.</p>' : ''}`;
  const supOpts = () => `<option value="">— outro / não cadastrado —</option>${ce.meta.suppliers.map((s) => `<option value="${s.id}">${esc(s.name)}${s.status !== 'aprovado' ? ' (em análise)' : ''}</option>`).join('')}`;
  const itemOpts = (cur, empty = '— item fora do estoque —') => `<option value="">${esc(empty)}</option>${ce.meta.items.map((i) => `<option value="${i.id}"${Number(cur) === i.id ? ' selected' : ''}>${esc(i.code)} — ${esc(i.description)}</option>`).join('')}`;
  const ST_CLASS = { aberta: 'fr-al-info', aguardando_aprovacao: 'fr-al-soon', aprovada: 'fr-al-soon', pedido: 'fr-al-info', parcial: 'fr-al-soon', recebida: '', encerrada: '', cancelada: '' };
  const badge = (p) => `<span class="fr-al ${ST_CLASS[p.status] || ''}">${esc(p.status_label)}</span>`;
  const info = (l, x) => `<div><small class="muted">${l}</small><br>${x ?? '—'}</div>`;
  const fail = (err) => dsFail(err.message);
  const el = (id) => $(`#${id}`);

  function pane(id) {
    $$('#ceTabs button').forEach((b) => b.classList.toggle('active', b.dataset.cepane === id));
    $$('#ceDlg .ce-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
    $('#ceDlg').scrollTop = 0;
  }
  async function loadMeta() {
    ce.meta = await api('/api/compras/meta');
    $$('#ceDlg .ce-stock-only').forEach((b) => b.classList.toggle('hidden', !ce.meta.can_view_stock));
    return ce.meta;
  }
  async function open(tab) {
    try { await loadMeta(); } catch (err) { return dsFail(err.message); }
    if (!$('#ceDlg').open) $('#ceDlg').showModal();
    go(tab || (ce.meta.can_view_stock ? 'ceItens' : 'cePed'));
  }
  function go(tab) {
    pane(tab);
    if (tab === 'ceItens') renderItems();
    if (tab === 'ceMov') renderMovs();
    if (tab === 'cePed') renderPurchases();
    if (tab === 'ceAlert') renderAlerts();
    if (tab === 'ceInv') window.supplyUi?.renderCounts();
    if (tab === 'ceRep') window.supplyUi?.renderReplenish();
    if (tab === 'ceAdv') window.stockAdvUi?.render(); // 110
  }

  // ======================================================== resumo
  async function cards(target) {
    const s = await api('/api/compras/resumo');
    const c = (n, label, tab, alertOn) => `<button type="button" class="pt-card ${alertOn && n ? 'pt-card-late' : ''}" data-ce-go="${tab}"><b>${n}</b><span>${label}</span></button>`;
    target.innerHTML = (ce.meta.can_view_stock ? c(s.itens, `Itens · ${brl(s.valor_estoque_cents)} em estoque`, 'ceItens') + c(s.abaixo_minimo, 'Abaixo do mínimo', 'ceAlert', true) : '')
      + c(s.requisicoes_abertas, 'Requisições em cotação', 'cePed') + c(s.aguardando_aprovacao, `Aguardando aprovação (${brl(s.aguardando_aprovacao_cents)})`, 'cePed', true)
      + c(s.aprovadas, 'Aprovadas (emitir pedido)', 'cePed') + c(s.pedidos_a_receber, `Pedidos a receber (${brl(s.pedidos_a_receber_cents)})`, 'cePed');
    setCounts(s);
    return s;
  }
  function setCounts(s) {
    const a = $('#ceAprCount'); a.textContent = s.aguardando_aprovacao; a.classList.toggle('hidden', !s.aguardando_aprovacao);
    const m = $('#ceAlertCount'); m.textContent = s.abaixo_minimo; m.classList.toggle('hidden', !s.abaixo_minimo);
    const n = (ce.meta?.can_approve ? s.aguardando_aprovacao : 0) + (ce.meta?.can_view_stock ? s.abaixo_minimo : 0);
    $('#ceBadge').textContent = n; $('#ceBadge').classList.toggle('hidden', !n);
  }

  // ======================================================== itens
  function renderItems() {
    const m = ce.meta;
    el('ceItens').innerHTML = `
      <div class="pt-cards" id="ceCards"></div>
      <div class="rep-filters">
        <label>Procurar <input type="search" id="ceQ" placeholder="Código ou descrição" /></label>
        <label>Categoria <select id="ceCat"><option value="">Todas</option>${opt(m.categories, '')}</select></label>
        <label>Local <select id="ceLoc">${locOpts('', 'Todos')}</select></label>
        <label class="check"><input type="checkbox" id="ceArq" /> arquivados</label>
        ${m.can_move ? '<button type="button" class="btn primary" data-ce="novo-item">➕ Novo item</button> <button type="button" class="btn" data-ce="locais">🏬 Locais de estoque</button>' : ''}
      </div>
      ${m.locations.length ? '' : `<p class="fr-al fr-al-soon">Nenhum local de estoque cadastrado. ${m.can_move ? 'Cadastre em 🏬 Locais de estoque (ex.: almoxarifado da matriz) antes de lançar entradas.' : 'Peça a quem cuida do estoque para cadastrar.'}</p>`}
      <div class="table-wrap"><table class="table com-table" id="ceTable"></table></div>
      <p class="muted small-note">O saldo é a soma de todos os locais. O <b>custo médio</b> é ponderado: cada entrada recalcula (saldo × custo atual + quantidade × custo da entrada) ÷ novo saldo. Nada é apagado: erro de lançamento se corrige com devolução ou ajuste de inventário.</p>`;
    $('#ceQ').oninput = debounce(loadItems);
    ['#ceCat', '#ceLoc', '#ceArq'].forEach((s) => { $(s).onchange = loadItems; });
    loadItems();
  }
  let tmr; const debounce = (fn) => () => { clearTimeout(tmr); tmr = setTimeout(fn, 300); };
  async function loadItems() {
    const q = new URLSearchParams({ q: $('#ceQ').value, category: $('#ceCat').value, location_id: $('#ceLoc').value, arquivados: $('#ceArq').checked ? '1' : '' });
    try {
      const [resp219] = await Promise.all([api(`/api/compras/itens?${q}`), cards($('#ceCards'))]); const { list } = resp219;
      window.avisoTeto?.('#ceTable', resp219, 'itens', 'Aparecem em ordem alfabética. Para achar os demais, escolha a categoria ou o local, ou procure pelo código ou pela descrição — a procura olha todos.'); // 219 (P-215a)
      $('#ceTable').innerHTML = list.length ? `<tr><th>Código</th><th>Descrição</th><th>Categoria</th><th>Saldo</th><th>Mínimo</th><th>Custo médio</th><th>Valor</th><th>Local padrão</th></tr>${list.map((i) => `
        <tr class="fr-row${i.archived_at ? ' inactive' : ''}" data-ce-item="${i.id}"><td><b>${esc(i.code)}</b></td><td>${esc(i.description)}</td><td>${esc(i.category_label)}</td>
        <td>${qt(i.qty)} ${esc(i.unit)}${i.below_min ? ' <span class="fr-al fr-al-late">abaixo do mínimo</span>' : ''}</td><td>${i.min ? `${qt(i.min)} ${esc(i.unit)}` : '—'}</td>
        <td>${brl(i.avg_cost_cents)}</td><td>${brl(i.value_cents)}</td><td>${esc(i.location_name || '—')}</td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhum item com esse filtro.</td></tr>';
    } catch (err) { $('#ceTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }

  function itemForm(i = {}) {
    const m = ce.meta;
    el('ceItens').innerHTML = `<form class="pt-new" id="ceItemForm" novalidate>
      <p><button type="button" class="link" data-ce="itens">← Voltar aos itens</button></p>
      <h3 style="margin:4px 0">${i.id ? `✏️ ${esc(i.code)}` : '➕ Novo item de estoque'}</h3>
      <div class="rep-filters">
        <label>Código * <input name="code" maxlength="40" required value="${esc(i.code || '')}" placeholder="ex.: OLEO-5W30" /></label>
        <label style="flex:1">Descrição * <input name="description" maxlength="200" required value="${esc(i.description || '')}" placeholder="ex.: Óleo 5W30 sintético" /></label>
        <label>Categoria <select name="category">${opt(m.categories, i.category || 'peca')}</select></label>
        <label>Unidade <select name="unit">${opt(m.units, i.unit || 'un')}</select></label>
        <label>Estoque mínimo <input name="min" inputmode="decimal" style="width:90px" value="${i.min ? qt(i.min) : ''}" placeholder="0" /></label>
        <label>Local padrão <select name="location_id">${locOpts(i.location_id, '—')}</select></label>
        <label title="Dias entre pedir e receber; usado na sugestão de reposição">Prazo de reposição (dias) <input name="lead_days" inputmode="numeric" style="width:70px" value="${i.lead_days ?? ''}" /></label>
      </div>
      <label>Observação <input name="notes" maxlength="1000" value="${esc(i.notes || '')}" /></label>
      <div class="rep-filters" title="Opcional (110). Desligado, o item se movimenta como sempre.">
        <label class="check"><input type="checkbox" name="track_lot" ${i.track_lot ? 'checked' : ''} /> controla lote</label>
        <label class="check"><input type="checkbox" name="track_expiry" ${i.track_expiry ? 'checked' : ''} /> controla validade</label>
        <label class="check"><input type="checkbox" name="track_serial" ${i.track_serial ? 'checked' : ''} /> controla número de série (uma por unidade)</label>
        <label>Código de barras <input name="barcode" maxlength="48" value="${esc(i.barcode || '')}" placeholder="vazio = o código do item" /></label>
      </div>
      <p class="pt-new-actions"><button class="btn primary">Salvar</button> <span class="muted" data-ce-msg></span></p>
    </form>`;
    $('#ceItemForm').onsubmit = async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target));
      for (const k of ['track_lot', 'track_expiry', 'track_serial']) body[k] = e.target[k].checked ? '1' : '0'; // 110
      try {
        const x = await api(i.id ? `/api/compras/itens/${i.id}` : '/api/compras/itens', { method: i.id ? 'PUT' : 'POST', body });
        toast(i.id ? 'Item salvo' : `Item ${x.code} cadastrado`); await loadMeta(); renderItem(x);
      } catch (err) { $('[data-ce-msg]', e.target).textContent = err.message; }
    };
  }

  async function openItem(id) { try { renderItem(await api(`/api/compras/itens/${id}`)); } catch (err) { fail(err); } }
  function renderItem(i) {
    ce.item = i;
    const m = ce.meta;
    const mv = i.can_move && !i.archived_at && m.locations.length;
    // 110: lote/validade/série (só aparecem para item rastreado)
    const trIn = (req) => `${i.track_lot ? `<label>Lote${req ? ' *' : ''} <input name="lot" maxlength="40" style="width:110px" ${req ? 'required' : ''} /></label>` : ''}${i.track_expiry ? `<label>Validade${req ? ' *' : ''} <input type="date" name="expiry" ${req ? 'required' : ''} /></label>` : ''}${i.track_serial ? `<label style="flex:1">Nº de série${req ? ' *' : ''} (um por unidade, separados por vírgula ou linha) <textarea name="serials" rows="2"></textarea></label>` : ''}`;
    const trOut = () => `${i.track_lot ? '<label>Lote <input name="lot" maxlength="40" style="width:110px" list="ceLotList" placeholder="o que vence antes" /></label>' : ''}${i.track_serial ? '<label style="flex:1">Nº de série que saem <textarea name="serials" rows="2"></textarea></label>' : ''}${i.track_lot && i.can_adjust ? '<label class="check"><input type="checkbox" name="allow_expired" value="1" /> autorizar lote vencido</label>' : ''}`;
    el('ceItens').innerHTML = `
      <p><button type="button" class="link" data-ce="itens">← Voltar aos itens</button></p>
      <h3 style="margin:4px 0">📦 ${esc(i.code)} · ${esc(i.description)} ${i.archived_at ? '<span class="fr-al">arquivado</span>' : ''}${i.below_min ? ' <span class="fr-al fr-al-late">abaixo do mínimo</span>' : ''}</h3>
      <div class="fr-info">${info('Categoria', esc(i.category_label))}${info('Saldo total', `<b>${qt(i.qty)} ${esc(i.unit)}</b>`)}${info('Estoque mínimo', i.min ? `${qt(i.min)} ${esc(i.unit)}` : '—')}
        ${info('Custo médio', brl(i.avg_cost_cents))}${info('Valor em estoque', brl(i.value_cents))}${info('Local padrão', esc(i.location_name || '—'))}</div>
      ${i.notes ? `<p class="small-note">${esc(i.notes)}</p>` : ''}
      <h4 class="dash-h">Saldo por local</h4>
      ${i.balances.length ? `<table class="table com-table"><tr><th>Local</th><th>Saldo</th></tr>${i.balances.map((b) => `<tr><td>${esc(b.location_name)}${b.archived_at ? ' <small class="muted">(desativado)</small>' : ''}</td><td>${qt(b.qty)} ${esc(i.unit)}${b.qty < 0 ? ' <span class="fr-al fr-al-late">negativo</span>' : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Sem saldo em nenhum local.</p>'}
      <div class="row wrap" style="gap:6px;margin:10px 0">
        ${i.can_move ? '<button type="button" class="btn" data-ce="editar-item">✏️ Editar</button>' : ''}
        ${i.can_move ? `<button type="button" class="btn" data-ce="${i.archived_at ? 'reativar-item' : 'arquivar-item'}">${i.archived_at ? '♻️ Reativar' : '🗄️ Arquivar'}</button>` : ''}
        ${m.can_request && !i.archived_at ? '<button type="button" class="btn" data-ce="req-item">🛒 Pedir compra deste item</button>' : ''}
      </div>
      ${mv ? `
      <details class="fr-box"><summary>⬇️ Entrada (compra sem pedido, sobra)</summary><form class="pt-new rep-filters" data-ce-form="entrada">
        <label>Local <select name="location_id">${locOpts(i.location_id)}</select></label>
        <label>Quantidade * <input name="qty" inputmode="decimal" style="width:80px" required /></label>
        <label>Custo unitário (R$) * <input name="unit_cost" inputmode="decimal" style="width:100px" required /></label>
        <label>Data <input type="date" name="date" value="${m.today}" /></label>
        <label>Fornecedor <select name="supplier_id">${supOpts()}</select></label>
        <label>Nº da nota <input name="doc_ref" maxlength="60" style="width:110px" /></label>
        ${trIn(true)}
        <label style="flex:1">Observação <input name="reason" maxlength="500" /></label>
        <button class="btn primary">Lançar entrada</button></form></details>
      <details class="fr-box"><summary>⬆️ Saída (consumo, uso num carro ou numa OS)</summary><form class="pt-new rep-filters" data-ce-form="saida">
        <label>Local <select name="location_id">${locOpts(i.location_id)}</select></label>
        <label>Quantidade * <input name="qty" inputmode="decimal" style="width:80px" required /></label>
        ${m.can_os && m.work_orders.length ? `<label>Ordem de serviço <select name="work_order_id"><option value="">—</option>${m.work_orders.map((w) => `<option value="${w.id}">${esc(w.code)} · ${esc(w.plate)}</option>`).join('')}</select></label>` : ''}
        <label>Veículo <select name="vehicle_id"><option value="">—</option>${m.vehicles.map((v) => `<option value="${v.id}">${esc(v.plate)} · ${esc([v.brand, v.model].filter(Boolean).join(' '))}</option>`).join('')}</select></label>
        <label>Data <input type="date" name="date" value="${m.today}" /></label>
        <label style="flex:1">Destino / motivo <input name="reason" maxlength="500" placeholder="ex.: limpeza da loja" /></label>
        ${trOut()}
        ${i.can_adjust ? '<label class="check"><input type="checkbox" name="allow_negative" value="1" /> autorizar saldo negativo</label><label>Motivo do negativo <input name="negative_reason" maxlength="300" /></label>' : ''}
        <button class="btn primary">Lançar saída</button></form>
        <p class="muted small-note">Peça usada num carro (ou numa OS, que já diz o carro) entra na 📈 Rentabilidade do carro pelo custo médio. A conta da compra não conta de novo.</p></details>
      ${m.locations.length > 1 ? `<details class="fr-box"><summary>🔁 Transferência entre locais</summary><form class="pt-new rep-filters" data-ce-form="transferencia">
        <label>De <select name="from_location_id">${locOpts(i.location_id)}</select></label>
        <label>Para <select name="to_location_id">${locOpts('')}</select></label>
        <label>Quantidade * <input name="qty" inputmode="decimal" style="width:80px" required /></label>
        ${trOut()}
        <label>Data <input type="date" name="date" value="${m.today}" /></label>
        <label style="flex:1">Observação <input name="reason" maxlength="500" /></label>
        <button class="btn primary">Transferir</button></form></details>` : ''}` : ''}
      ${i.can_adjust && m.locations.length ? `<details class="fr-box"><summary>🧮 Ajuste de inventário</summary><form class="pt-new rep-filters" data-ce-form="ajuste">
        <label>Local <select name="location_id">${locOpts(i.location_id)}</select></label>
        <label>Contagem real * <input name="counted" inputmode="decimal" style="width:90px" required /></label>
        ${i.avg_cost_cents ? '' : '<label>Custo unitário da sobra (R$) <input name="unit_cost" inputmode="decimal" style="width:100px" /></label>'}
        <label>Data <input type="date" name="date" value="${m.today}" /></label>
        <label style="flex:1">Motivo * <input name="reason" maxlength="300" required placeholder="ex.: inventário de dezembro, avaria, perda" /></label>
        ${trIn(false)}
        <button class="btn primary">Ajustar</button></form></details>` : ''}
      <div class="row wrap" style="gap:6px;margin:6px 0"><a class="btn" href="/api/compras/etiquetas?ids=${i.id}" target="_blank" rel="noopener">🏷️ Etiqueta (código de barras)</a> <a class="btn" href="/api/compras/etiquetas?ids=${i.id}&tipo=qr" target="_blank" rel="noopener">🔳 Etiqueta QR</a></div>
      <div id="ceAdvItem"></div>
      <h4 class="dash-h">Movimentações recentes</h4>
      ${movTable(i.movements, { item: false, giveBack: i.can_move })}`;
    window.stockAdvUi?.itemBox(i, $('#ceAdvItem')); // 110: lotes, séries e custo por local
  }

  function movTable(list, { item = true, giveBack = false } = {}) {
    if (!list.length) return '<p class="muted">Nenhuma movimentação.</p>';
    return `<div class="table-wrap"><table class="table com-table"><tr><th>Data</th>${item ? '<th>Item</th>' : ''}<th>Tipo</th><th>Local</th><th>Qtd</th><th>Custo</th><th>Saldo depois</th><th>Detalhe</th><th>Quem</th>${giveBack ? '<th></th>' : ''}</tr>
      ${list.map((x) => `<tr><td>${brDate(x.date)}</td>${item ? `<td><a href="#" data-ce-item-link="${x.item_id}">${esc(x.code)}</a> <small class="muted">${esc(x.description)}</small></td>` : ''}
        <td>${esc(x.kind_label)}</td><td>${esc(x.location_name)}</td><td>${x.qty > 0 ? '+' : ''}${qt(x.qty)} ${esc(x.unit)}</td><td>${brl(Math.abs(x.total_cents))}<br><small class="muted">${brl(x.unit_cost_cents)}/${esc(x.unit)}</small></td>
        <td>${qt(x.balance_after_milli / 1000)}${x.negative_ok_by ? `<br><span class="fr-al fr-al-late">negativo autorizado por ${esc(x.negative_ok_name || '?')}: ${esc(x.negative_reason || '')}</span>` : ''}</td>
        <td><small>${[x.wo_code ? `🔧 ${esc(x.wo_code)}` : '', x.plate ? `🚗 ${esc(x.plate)}` : '', x.po_code ? `🛒 ${esc(x.po_code)}` : '', x.doc_ref ? `NF ${esc(x.doc_ref)}` : '', x.supplier_name ? esc(x.supplier_name) : '', x.lot ? `🏷️ lote ${esc(x.lot)}${x.expiry ? ` (val. ${brDate(x.expiry)})` : ''}` : '', esc(x.reason || '')].filter(Boolean).join(' · ')}${x.kind === 'saida' && x.returned_milli ? `<br>devolvido ${qt(x.returned_milli / 1000)}` : ''}</small></td>
        <td><small>${esc(x.user_name || '')}</small></td>
        ${giveBack ? `<td>${x.kind === 'saida' && -x.qty_milli > x.returned_milli ? `<button type="button" class="btn small" data-ce-devolver="${x.id}" data-left="${(-x.qty_milli - x.returned_milli) / 1000}">↩️ Devolver</button>` : ''}</td>` : ''}</tr>`).join('')}</table></div>`;
  }

  async function renderLocations() {
    const m = ce.meta;
    try {
      const { list } = await api('/api/compras/locais?todos=1');
      el('ceItens').innerHTML = `<p><button type="button" class="link" data-ce="itens">← Voltar aos itens</button></p>
        <h3 style="margin:4px 0">🏬 Locais de estoque</h3>
        <form class="pt-new rep-filters" data-ce-form="local"><label style="flex:1">Nome * <input name="name" maxlength="100" required placeholder="ex.: Almoxarifado da matriz" /></label>
          <label>Unidade da empresa <select name="unit_id">${m.restricted ? '' : '<option value="">—</option>'}${m.units_company.map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select></label>
          <button class="btn primary">➕ Cadastrar local</button></form>
        ${list.length ? `<table class="table com-table"><tr><th>Local</th><th>Unidade</th><th>Itens com saldo</th><th></th></tr>${list.map((l) => `<tr class="${l.archived_at ? 'inactive' : ''}"><td>${esc(l.name)}</td><td>${esc(l.unit_name || '—')}</td><td>${l.items}</td>
          <td><button type="button" class="btn small" data-ce-loc="${l.id}" data-on="${l.archived_at ? 0 : 1}">${l.archived_at ? '♻️ Reativar' : '🗄️ Desativar'}</button></td></tr>`).join('')}</table>` : '<p class="muted">Nenhum local cadastrado.</p>'}
        <p class="muted small-note">Local desativado não some do histórico. Só dá para desativar um local sem saldo (transfira os itens antes).</p>`;
    } catch (err) { fail(err); }
  }

  // ======================================================== movimentações
  function renderMovs() {
    el('ceMov').innerHTML = `<div class="rep-filters">
        <label>Tipo <select id="ceMovKind"><option value="">Todos</option>${opt(ce.meta.mov_kinds, '')}</select></label>
        <label>Local <select id="ceMovLoc">${locOpts('', 'Todos')}</select></label>
        <label>De <input type="date" id="ceMovFrom" /></label><label>Até <input type="date" id="ceMovTo" /></label>
      </div><div id="ceMovList"><p class="muted">Carregando…</p></div>`;
    ['#ceMovKind', '#ceMovLoc', '#ceMovFrom', '#ceMovTo'].forEach((s) => { $(s).onchange = loadMovs; });
    loadMovs();
  }
  async function loadMovs() {
    const q = new URLSearchParams({ kind: $('#ceMovKind').value, location_id: $('#ceMovLoc').value, from: $('#ceMovFrom').value, to: $('#ceMovTo').value });
    try { const resp219 = await api(`/api/compras/movimentos?${q}`); const { list } = resp219; $('#ceMovList').innerHTML = movTable(list, { giveBack: ce.meta.can_move }); window.avisoTeto?.('#ceMovList', resp219, 'movimentações', 'Aparecem as mais recentes. Para ver as demais, escolha o tipo, o local ou o período.'); // 219 (P-215a)
    }
    catch (err) { $('#ceMovList').innerHTML = `<p>${esc(err.message)}</p>`; }
  }

  // ======================================================== alertas
  async function renderAlerts() {
    try {
      const { list } = await api('/api/compras/alertas');
      el('ceAlert').innerHTML = `<h4 class="dash-h">⚠️ Itens abaixo do estoque mínimo</h4>${list.length ? `<table class="table com-table"><tr><th>Item</th><th>Saldo</th><th>Mínimo</th><th>Falta</th><th></th></tr>${list.map((i) => `
        <tr><td><a href="#" data-ce-item-link="${i.id}"><b>${esc(i.code)}</b></a> ${esc(i.description)}</td><td>${qt(i.qty)} ${esc(i.unit)}</td><td>${qt(i.min)} ${esc(i.unit)}</td><td>${qt(i.min - i.qty)}</td>
        <td>${i.open_purchase ? '<small class="muted">já tem compra em andamento</small>' : ce.meta.can_request ? `<button type="button" class="btn small" data-ce-req="${i.id}" data-qty="${Math.max(0, i.min - i.qty)}">🛒 Pedir compra</button>` : ''}</td></tr>`).join('')}</table>`
        : '<p class="muted">✅ Nenhum item abaixo do mínimo (o mínimo é definido em cada item).</p>'}`;
      cards(document.createElement('div')).catch(() => {});
    } catch (err) { el('ceAlert').innerHTML = `<p>${esc(err.message)}</p>`; }
  }

  // ======================================================== compras
  function renderPurchases() {
    const m = ce.meta;
    el('cePed').innerHTML = `
      <div class="pt-cards" id="cePCards"></div>
      <div class="rep-filters">
        <label>Situação <select id="cePStatus"><option value="abertas">Em andamento</option>${opt(m.status, '')}<option value="">Todas</option></select></label>
        <label>Procurar <input type="search" id="cePQ" placeholder="Nº RQ/PC, fornecedor ou descrição" /></label>
        ${m.can_request ? '<button type="button" class="btn primary" data-ce="nova-req">➕ Nova requisição</button>' : ''}
        <button type="button" class="btn" data-ce="fornecedores">⭐ Avaliação de fornecedores</button>
        <button type="button" class="btn" data-sx="divergencias">⚠️ Divergências no recebimento</button>
      </div>
      ${m.can_options ? `<details class="small-note"><summary>⚙️ Opções de compras</summary><div id="ceOpts"><p class="muted">Carregando…</p></div></details>` : ''}
      <div class="table-wrap"><table class="table com-table" id="cePTable"></table></div>
      <p class="muted small-note">Fluxo: <b>requisição</b> → <b>cotações</b> com fornecedores (3 é o recomendado, não obrigatório) → escolha da cotação → <b>aprovação</b> (só quem tem "Aprova compras"; o Lion nunca aprova) → <b>pedido de compra</b> (PC) → <b>recebimento</b> total ou parcial, que dá entrada no estoque. A conta a pagar, se gerada, fica <b>em aberto</b> no 💰 Financeiro até alguém dar baixa.</p>`;
    if (m.can_options) renderOptions();
    $('#cePStatus').onchange = loadPurchases;
    $('#cePQ').oninput = debounce(loadPurchases);
    loadPurchases();
  }
  // 125: opções da empresa (desligadas por padrão; quem tem "Aprova compras" muda)
  async function renderOptions() {
    const host = el('ceOpts'); if (!host) return;
    try {
      const r = await api('/api/compras/opcoes');
      host.innerHTML = Object.entries(r.opcoes).map(([k, o]) => `<label class="check"><input type="checkbox" data-ce-opt="${k}" ${o.on ? 'checked' : ''} ${o.can_change ? '' : 'disabled'} /> ${esc(o.label)}</label>`).join('<br>')
        + '<p class="muted">Desligada, a justificativa continua opcional. A mudança fica na auditoria.</p>';
      // 200 (P-199d): e-mail do setor de compras (antes só por chamada técnica). Quem vê este bloco já tem a permissão que o servidor exige.
      try {
        const em = await api('/api/decisoes-172/compras-email');
        host.insertAdjacentHTML('beforeend', `<form id="ceEmailSetor" novalidate style="margin-top:12px;max-width:640px">
          <label for="ceEmailSetorIn" style="display:block;margin-bottom:4px"><b>E-mail do setor de compras</b></label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <input type="email" id="ceEmailSetorIn" name="email" inputmode="email" autocomplete="off" maxlength="160" placeholder="compras@suaempresa.com.br" value="${esc(em.compras_email_setor || '')}" style="flex:1;min-width:220px" />
            <button type="submit" class="btn primary">💾 Salvar e-mail</button>
          </div>
          <p class="muted">O pedido de compra enviado ao fornecedor sai como "${esc(em.remetente || 'Compras')}", e a resposta e a cópia vão para este endereço. ${em.compras_email_setor ? '' : '<b>Ainda não cadastrado:</b> sem ele, a resposta e a cópia vão para o e-mail de envio do sistema. '}Deixe em branco para apagar. A mudança fica na auditoria.</p>
        </form>`);
        const f = el('ceEmailSetor');
        f.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const email = f.email.value.trim();
          if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { dsToast('E-mail inválido. Confira o endereço (ex.: compras@suaempresa.com.br).', 'warn'); f.email.focus(); return; }
          try { const r = await api('/api/decisoes-172/compras-email', { method: 'POST', body: { email } }); toast(r.compras_email_setor ? 'E-mail do setor de compras salvo' : 'E-mail do setor de compras apagado'); renderOptions(); } catch (err) { fail(err); }
        });
      } catch { /* sem permissão para o e-mail: o bloco não aparece */ }
      host.querySelectorAll('[data-ce-opt]').forEach((c) => c.addEventListener('change', async () => {
        try { await api('/api/compras/opcoes', { method: 'PUT', body: { key: c.dataset.ceOpt, on: c.checked } }); toast('Opção salva'); await loadMeta(); } catch (err) { c.checked = !c.checked; fail(err); }
      }));
    } catch (err) { host.innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
  }
  async function loadPurchases() {
    const q = new URLSearchParams({ status: $('#cePStatus').value, q: $('#cePQ').value });
    try {
      const [resp219] = await Promise.all([api(`/api/compras/pedidos?${q}`), cards($('#cePCards'))]); const { list } = resp219;
      window.avisoTeto?.('#cePTable', resp219, 'compras', 'As que aguardam aprovação vêm primeiro, depois as de número mais alto. Para achar as demais, escolha a situação ou procure pelo título, fornecedor ou número — a procura olha todas.'); // 219 (P-215a)
      $('#cePTable').innerHTML = list.length ? `<tr><th>Requisição</th><th>Pedido</th><th>O quê</th><th>Fornecedor</th><th>Total</th><th>Cotações</th><th>Situação</th><th>Aberta</th></tr>${list.map((p) => `
        <tr class="fr-row" data-ce-p="${p.id}"><td><b>${esc(p.code)}</b></td><td>${esc(p.po_code || '—')}</td><td>${esc(p.title)}</td><td>${esc(p.supplier_name || '—')}</td>
        <td>${brl(p.approved_total_cents ?? p.total_cents)}</td><td>${p.quotes}</td><td>${badge(p)}</td><td><small>${brDT(p.created_at)}<br>${esc(p.created_by_name || '')}</small></td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhuma compra com esse filtro.</td></tr>';
    } catch (err) { $('#cePTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }

  // ======================================================== avaliação de fornecedores
  async function renderSuppliers() {
    el('cePed').innerHTML = `<p><button type="button" class="link" data-ce="pedidos">← Voltar às compras</button></p>
      <h3 style="margin:4px 0">⭐ Avaliação de fornecedores</h3>
      <div class="rep-filters"><label>Procurar <input type="search" id="ceSupQ" placeholder="Nome ou CNPJ" /></label></div>
      <div class="table-wrap"><table class="table com-table" id="ceSupTable"></table></div><div id="ceSupDetail"></div>
      <p class="muted small-note">Notas de 1 a 5 dadas ao receber pedidos de compra e ao concluir OS de manutenção (oficina). A média só conta as avaliações válidas (as anuladas ficam no histórico).</p>`;
    const load = async () => {
      try {
        const r222 = await api(`/api/compras/fornecedores?q=${encodeURIComponent($('#ceSupQ').value)}`); const { list } = r222; // 222 (P-221a)
        $('#ceSupTable').innerHTML = list.length ? `<tr><th>Fornecedor</th><th>Média</th><th>Prazo</th><th>Qualidade</th><th>Preço</th><th>Atendimento</th><th>Avaliações</th></tr>${list.map((x) => `
          <tr class="fr-row" data-ce-sup="${esc(x.key)}"><td><b>${esc(x.name)}</b>${x.doc ? `<br><small class="muted">${esc(x.doc)}</small>` : ''}${x.registered ? '' : ' <small class="muted">(sem cadastro)</small>'}${x.status === 'bloqueado' ? ' <small class="muted">(bloqueado)</small>' : ''}</td>
          <td>${stars(x.media)}</td><td>${x.prazo ?? '—'}</td><td>${x.qualidade ?? '—'}</td><td>${x.preco ?? '—'}</td><td>${x.atendimento ?? '—'}</td><td>${x.avaliacoes}</td></tr>`).join('')}` : '<tr><td class="muted">Nenhum fornecedor.</td></tr>';
        window.avisoTeto?.('#ceSupTable', r222, 'fornecedores', 'Foram lidos os primeiros cadastrados em ordem alfabética. Para achar os demais, procure pelo nome ou pelo CNPJ — a procura olha todos.'); // 222 (P-221a)
      } catch (err) { $('#ceSupTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
    };
    $('#ceSupQ').oninput = debounce(load);
    load();
  }
  async function openSupplier(key) {
    const box = $('#ceSupDetail'); if (!box) return;
    try {
      const d = await api(`/api/compras/fornecedores/avaliacoes?key=${encodeURIComponent(key)}`);
      const s = d.summary;
      box.innerHTML = `<h4 class="dash-h">${esc(d.name || '')}${d.doc ? ` <small class="muted">${esc(d.doc)}</small>` : ''}</h4>
        <p>Média ${stars(s.media)}${s.avaliacoes ? ` · prazo ${s.prazo} · qualidade ${s.qualidade} · preço ${s.preco} · atendimento ${s.atendimento} · ${s.avaliacoes} avaliação(ões)` : ''}</p>
        ${d.history.length ? `<table class="table com-table"><tr><th>Quando</th><th>Origem</th><th>Média</th><th>Prazo</th><th>Qual.</th><th>Preço</th><th>Atend.</th><th>Comentário</th><th>Quem</th></tr>${d.history.map((h) => `<tr class="${h.voided ? 'inactive' : ''}">
          <td><small>${brDT(h.created_at)}</small></td><td>${esc(h.source_code || '')}<br><small class="muted">${esc(h.source_label)}</small></td><td>${String(h.media).replace('.', ',')}</td><td>${h.prazo}</td><td>${h.qualidade}</td><td>${h.preco}</td><td>${h.atendimento}</td>
          <td><small>${esc(h.comment || '')}${h.voided ? `<br>anulada: ${esc(h.void_reason || '')}` : ''}</small></td><td><small>${esc(h.user_name || '')}</small></td></tr>`).join('')}</table>` : '<p class="muted">Nenhuma avaliação ainda.</p>'}`;
      box.scrollIntoView({ block: 'start' });
    } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; }
  }

  function lineRow(l = {}) {
    return `<tr data-ce-line><td><select name="item_id" style="max-width:260px">${itemOpts(l.item_id)}</select></td>
      <td><input name="description" maxlength="200" value="${esc(l.item_id ? '' : l.description || '')}" placeholder="se for fora do estoque" /></td>
      <td><input name="qty" inputmode="decimal" style="width:70px" value="${l.qty != null ? qt(l.qty) : '1'}" /></td>
      <td><input name="unit" inputmode="decimal" style="width:90px" value="${money2(l.unit_cents)}" placeholder="estimado" /></td>
      <td><button type="button" class="btn small" data-ce="tirar-linha">✕</button></td></tr>`;
  }
  const readLines = (root) => $$('[data-ce-line]', root).map((tr) => ({ item_id: $('[name=item_id]', tr).value, description: $('[name=description]', tr).value, qty: $('[name=qty]', tr).value, unit: $('[name=unit]', tr).value }))
    .filter((l) => l.item_id || l.description.trim());

  // 144: requisição (pedido) de compra no padrão .ds-form/.ds-field (public/form-campos.js)
  function reqForm(pre = {}) {
    const m = ce.meta;
    const F = dsFormCampo; const S = dsFormSecao;
    pane('cePed');
    el('cePed').innerHTML = `<form class="pt-new fc-form" id="ceReqForm" novalidate>
      <div class="fc-topo"><button type="button" class="link" data-ce="pedidos">← Voltar</button>
      <h3 class="ds-h2">➕ Nova requisição de compra</h3><p class="ds-hint">Os campos com * são obrigatórios. Depois vêm as cotações, a aprovação e o pedido de compra.</p></div>
      <div class="ds-form">
        ${S('O que comprar')}
        ${F('O que precisa e por quê', `<input name="title" maxlength="200" required value="${esc(pre.title || '')}" placeholder="ex.: Reposição de óleo para as revisões de janeiro" />`, { obrigatorio: true, cheio: true, chave: 'precisa|comprar|titulo' })}
        ${F('Preciso até', '<input type="date" name="needed_by" />', { chave: 'preciso até|data' })}
        ${F('Receber em', `<select name="location_id">${locOpts('', '—')}</select>`, { chave: 'local' })}
        ${m.units_company.length || m.restricted ? F('Unidade', `<select name="unit_id"${m.restricted ? ' required' : ''}>${m.restricted ? '' : '<option value="">— a do local de entrega —</option>'}${m.units_company.map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select>`, { obrigatorio: !!m.restricted, chave: 'unidade' }) : ''}
        ${S('Itens', 'Escolha um item do estoque ou descreva o que é de fora. O valor unitário é estimado: o preço vem das cotações.')}
        <div class="ds-full ds-field" data-fc-chave="item|itens|quantidade|qtd"><div class="ds-table-wrap"><table class="ds-table" id="ceReqLines"><thead><tr><th>Item do estoque</th><th>Descrição (fora do estoque)</th><th class="ds-num">Qtd</th><th class="ds-num">Valor unit. (R$)</th><th><span class="ds-sr">Tirar</span></th></tr></thead><tbody>
          ${(pre.lines?.length ? pre.lines : [{}]).map(lineRow).join('')}</tbody></table></div><span class="ds-field-error"></span></div>
        <div class="ds-full"><button type="button" class="btn" data-ce="mais-linha">➕ Item</button></div>
        ${F('Observação', '<textarea name="notes" rows="2" maxlength="2000"></textarea>', { cheio: true })}
        <div class="ds-form-actions"><span data-ce-msg></span><button type="button" class="btn" data-ce="pedidos">Cancelar</button><button class="btn primary">Abrir requisição</button></div>
      </div></form>`;
    dsFormLigar($('#ceReqForm'), $('#ceReqForm [data-ce-msg]'));
    $('#ceReqForm').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target;
      if (!dsFormValidar(f)) return;
      const body = { title: f.title.value, needed_by: f.needed_by.value, location_id: f.location_id.value, notes: f.notes.value, items: readLines(f) };
      if (f.unit_id?.value) body.unit_id = f.unit_id.value; // 072: vazio = a unidade do local de entrega
      try { const p = await api('/api/compras/pedidos', { method: 'POST', body }); toast(`${p.code} aberta`); renderPurchase(p); }
      catch (err) { dsFormErroServidor(f, err, $('[data-ce-msg]', f)); }
    };
  }

  async function openPurchase(id) { try { pane('cePed'); renderPurchase(await api(`/api/compras/pedidos/${id}`)); } catch (err) { fail(err); } }
  function renderPurchase(p) {
    const FC = dsFormCampo; const FC_S = dsFormSecao; // 147
    ce.cur = p;
    const m = ce.meta;
    const editable = p.can_edit && ['aberta', 'aguardando_aprovacao'].includes(p.status);
    const quoting = p.can_buy && ['aberta', 'aguardando_aprovacao'].includes(p.status);
    const receiving = p.can_receive && ['pedido', 'parcial'].includes(p.status);
    el('cePed').innerHTML = `
      <p><button type="button" class="link" data-ce="pedidos">← Voltar às compras</button></p>
      <h3 style="margin:4px 0">🛒 ${esc(p.code)}${p.po_code ? ` · ${esc(p.po_code)}` : ''} · ${esc(p.title)} ${badge(p)}</h3>
      <div class="fr-info">
        ${info('Fornecedor', `${esc(p.supplier_name || '—')}${p.supplier_doc ? `<br><small class="muted">${esc(p.supplier_doc)}</small>` : ''}${p.supplier_rating ? `<br><small>${stars(p.supplier_rating.media)} ${p.supplier_rating.avaliacoes ? `(${p.supplier_rating.avaliacoes})` : ''}</small>` : ''}`)}${info('Total', brl(p.total_cents))}
        ${info('Aprovado', p.approved_at ? `${brl(p.approved_total_cents)}<br><small class="muted">por ${esc(p.approved_by_name || '?')} em ${brDT(p.approved_at)}</small>` : '—')}
        ${info('Preciso até', brDate(p.needed_by))}${info('Receber em', esc(p.location_name || '—'))}${p.unit_name ? info('Unidade', `📍 ${esc(p.unit_name)}`) : ''}${info('Pedido', p.po_code ? `${esc(p.po_code)} em ${brDate(p.po_date)}${p.expected_date ? `<br><small class="muted">entrega prevista ${brDate(p.expected_date)}</small>` : ''}` : '—')}
        ${info('Aberta por', `${esc(p.created_by_name || '—')}<br><small class="muted">${brDT(p.created_at)}</small>`)}
      </div>
      ${p.notes ? `<p class="small-note">${esc(p.notes)}</p>` : ''}
      ${p.reject_reason && p.status === 'aberta' ? `<p class="fr-al fr-al-late">Reprovada: ${esc(p.reject_reason)}</p>` : ''}
      ${p.cancel_reason ? `<p class="fr-al fr-al-late">${p.status === 'encerrada' ? 'Encerrada' : 'Cancelada'}: ${esc(p.cancel_reason)}</p>` : ''}

      <h4 class="dash-h">Itens</h4>
      ${editable ? `<form data-ce-form="linhas"><div class="table-wrap"><table class="table com-table" id="cePLines"><tr><th>Item do estoque</th><th>Descrição (fora do estoque)</th><th>Qtd</th><th>Valor unit. (R$)</th><th></th></tr>
        ${p.items.map(lineRow).join('')}</table></div>
        <p class="row wrap" style="gap:6px"><button type="button" class="btn" data-ce="mais-linha-p">➕ Item</button> <button class="btn primary">💾 Salvar itens</button>
        <small class="muted">Mudar os itens desmarca a cotação escolhida.</small></p></form>`
        : `<div class="table-wrap"><table class="table com-table"><tr><th>Item</th><th>Qtd</th><th>Valor unit.</th><th>Total</th><th>Recebido</th></tr>
        ${p.items.map((i) => `<tr><td>${esc(i.description)}${i.item_id ? '' : ' <small class="muted">(fora do estoque)</small>'}</td><td>${qt(i.qty)} ${esc(i.unit)}</td><td>${brl(i.unit_cents)}</td><td>${brl(i.total_cents)}</td><td>${qt(i.received)}${i.pending > 0 && ['pedido', 'parcial'].includes(p.status) ? ` <small class="muted">(falta ${qt(i.pending)})</small>` : ''}</td></tr>`).join('')}
        <tr><td colspan="3" style="text-align:right"><b>Total</b></td><td><b>${brl(p.total_cents)}</b></td><td></td></tr></table></div>`}

      <h4 class="dash-h">Cotações <small class="muted">(${p.quotes.length}${p.quotes.length < 3 ? ' · 3 é o recomendado' : ''})</small></h4>
      ${p.quotes.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Fornecedor</th>${p.items.map((i) => `<th>${esc(i.description.slice(0, 30))}</th>`).join('')}<th>Total</th><th>Entrega</th><th>Pagamento</th><th></th></tr>
        ${p.quotes.map((q) => `<tr${q.chosen ? ' style="background:rgba(46,160,67,.12)"' : ''}><td>${q.chosen ? '✅ ' : ''}<b>${esc(q.supplier_name)}</b>${q.supplier_doc ? `<br><small class="muted">${esc(q.supplier_doc)}</small>` : ''}</td>
          ${p.items.map((i) => `<td>${q.prices[i.id] != null ? brl(q.prices[i.id]) : '<small class="muted">—</small>'}</td>`).join('')}
          <td><b>${brl(q.total_cents)}</b></td><td>${q.delivery_days != null ? `${q.delivery_days} dia(s)` : '—'}</td><td><small>${esc(q.payment_terms || '—')}${q.valid_until ? `<br>válida até ${brDate(q.valid_until)}` : ''}</small></td>
          <td>${quoting ? `${q.chosen ? '' : `<button type="button" class="btn small" data-ce-escolher="${q.id}">Escolher</button>`} <button type="button" class="btn small" data-ce-retirar="${q.id}">✕</button>` : ''}</td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhuma cotação lançada.</p>'}
      ${quoting && p.items.length ? `<details class="fr-box"><summary>➕ Lançar cotação de um fornecedor</summary><form class="pt-new" data-ce-form="cotacao">
        <div class="rep-filters"><label>Fornecedor cadastrado <select name="supplier_id">${supOpts()}</select></label>
          <label data-ce-free>Nome <input name="supplier_name" maxlength="160" /></label><label data-ce-free>CNPJ <input name="supplier_doc" inputmode="numeric" maxlength="18" placeholder="para a conta a pagar" /></label></div>
        <div class="rep-filters">${p.items.map((i) => `<label>${esc(i.description.slice(0, 40))} (${qt(i.qty)} ${esc(i.unit)}) · R$/un * <input name="price_${i.id}" inputmode="decimal" style="width:100px" required /></label>`).join('')}</div>
        <div class="rep-filters"><label>Entrega (dias) <input name="delivery_days" inputmode="numeric" style="width:70px" /></label>
          <label>Pagamento <input name="payment_terms" maxlength="120" placeholder="ex.: 28 dias boleto" /></label>
          <label>Válida até <input type="date" name="valid_until" /></label>
          <label style="flex:1">Observação <input name="notes" maxlength="1000" /></label></div>
        <p><button class="btn primary">Salvar cotação</button> <small class="muted">O PDF da proposta pode ser anexado abaixo, ligado à cotação.</small></p></form></details>` : ''}
      ${p.can_buy && editable && !p.quotes.length ? `<details class="fr-box"><summary>Sem cotação: informar o fornecedor direto</summary><form class="pt-new rep-filters" data-ce-form="fornecedor">
        <label>Fornecedor cadastrado <select name="supplier_id">${supOpts()}</select></label>
        <label data-ce-free>Nome <input name="supplier_name" maxlength="160" value="${esc(p.supplier_id ? '' : p.supplier_name || '')}" /></label><label data-ce-free>CNPJ <input name="supplier_doc" inputmode="numeric" maxlength="18" value="${esc(p.supplier_id ? '' : p.supplier_doc || '')}" /></label>
        <button class="btn">Salvar fornecedor</button><small class="muted">Os valores ficam os dos itens.</small></form></details>` : ''}

      <div class="row wrap" style="gap:6px;margin:10px 0">
        ${p.can_edit && p.status === 'aberta' ? '<button type="button" class="btn primary" data-ce="enviar">📨 Enviar para aprovação</button>' : ''}
        ${p.status === 'aguardando_aprovacao' && p.can_approve ? `<button type="button" class="btn primary" data-ce="aprovar">✅ Aprovar compra (${brl(p.total_cents)})</button> <button type="button" class="btn" data-ce="reprovar">❌ Reprovar</button>` : ''}
        ${p.status === 'aguardando_aprovacao' && !p.can_approve ? '<span class="muted">Aguardando quem tem a permissão "Aprova compras".</span>' : ''}
        ${p.open && (p.can_buy || (p.can_edit && p.status === 'aberta')) ? `<button type="button" class="btn" data-ce="cancelar">${p.status === 'parcial' ? '⏹️ Encerrar com saldo' : '🚫 Cancelar'}</button>` : ''}
      </div>
      ${p.can_buy && p.status === 'aprovada' ? `<form class="pt-new fc-form" data-ce-form="emitir" novalidate><!-- 147: padrão .ds-form/.ds-field -->
        <div class="ds-form">${FC_S('📄 Emitir pedido de compra', 'O pedido ganha número e pode ser impresso para enviar ao fornecedor.')}
        ${FC('Data do pedido', `<input type="date" name="po_date" required value="${m.today}" />`, { obrigatorio: true, chave: 'data do pedido' })}
        ${FC('Entrega prevista', '<input type="date" name="expected_date" />', { chave: 'previsao de entrega|entrega' })}
        <div class="ds-form-actions"><span data-ce-msg></span><button type="reset" class="btn">Cancelar</button><button class="btn primary">Emitir pedido</button></div></div></form>` : ''}
      ${receiving ? `<form class="pt-new fc-form" data-ce-form="receber" novalidate><!-- 147: padrão .ds-form/.ds-field -->
        <div class="ds-form">${FC_S('📦 Receber mercadoria', 'Informe quanto chegou de cada item; o que faltar continua pendente no pedido.')}
        <div class="table-wrap ds-table-wrap ds-full"><table class="table com-table ds-table"><tr><th>Item</th><th>Falta</th><th>Recebido agora</th>${p.items.some((i) => i.pending > 0 && (i.track_lot || i.track_expiry || i.track_serial)) ? '<th>Lote / validade / nº de série</th>' : ''}</tr>
        ${p.items.filter((i) => i.pending > 0).map((i) => `<tr><td>${esc(i.description)}</td><td>${qt(i.pending)} ${esc(i.unit)}</td><td><input name="rq_${i.id}" inputmode="decimal" style="width:80px" value="${qt(i.pending)}" aria-label="Recebido agora de ${esc(i.description)}" /></td>${p.items.some((x) => x.pending > 0 && (x.track_lot || x.track_expiry || x.track_serial)) ? `<td>${recvTrack(i)}</td>` : ''}</tr>`).join('')}</table></div>
        ${p.items.some((i) => i.pending > 0 && (i.track_lot || i.track_expiry || i.track_serial)) ? '<p class="muted small-note ds-full">Lote, validade e nº de série são opcionais no recebimento: o que entrar sem eles fica no saldo "sem lote"/"sem série" do local, para acertar depois. Séries: uma por unidade recebida.</p>' : ''}
        ${FC_S('Entrada no estoque e nota')}
        ${FC('Local de estoque', `<select name="location_id">${locOpts(p.location_id, '—')}</select>`, { chave: 'local de estoque|local' })}
        ${FC('Data', `<input type="date" name="date" required value="${m.today}" />`, { obrigatorio: true, chave: 'data do recebimento' })}
        ${FC('Nº da nota', '<input name="invoice_number" maxlength="60" />', { chave: 'nota' })}
        ${FC('Ler o XML da NF-e (opcional)', '<input type="file" name="xml" accept=".xml,text/xml,application/xml" data-ce-xml />', { dica: 'Preenche o nº e a data da nota.', chave: 'xml' })}
        <div data-ce-xmlinfo class="small-note ds-full"></div>
        ${p.can_fin ? `${FC_S('Financeiro')}<label class="fc-check"><input type="checkbox" name="conta_pagar" value="1" /> Lançar conta a pagar no 💰 Financeiro (fica em aberto)</label>
          ${FC('Vencimento', '<input type="date" name="due_date" />', { chave: 'vencimento' })}`
          : '<p class="muted small-note ds-full">A conta a pagar só pode ser lançada por quem tem acesso ao financeiro.</p>'}
        ${FC('Observação', '<input name="notes" maxlength="1000" />', { cheio: true })}
        <div class="ds-form-actions"><span data-ce-msg></span><button type="reset" class="btn">Cancelar</button><button class="btn primary">Registrar recebimento</button></div></div></form>` : ''}

      ${p.receipts.length ? `<h4 class="dash-h">Recebimentos</h4><ul class="fr-links">${p.receipts.map((r) => `<li>${brDate(r.date)} · ${brl(r.total_cents)}${r.invoice_number ? ` · NF ${esc(r.invoice_number)}` : ''}${r.location_name ? ` · ${esc(r.location_name)}` : ''} · ${esc(r.user_name || '')}
        <br><small class="muted">${r.lines.map((l) => `${qt(l.qty_milli / 1000)} × ${esc(l.description)}${l.lot ? ` (🏷️ lote ${esc(l.lot)}${l.expiry ? `, val. ${brDate(l.expiry)}` : ''})` : ''}`).join(' · ')}</small>
        ${r.fin_entry_id ? `<br><small>💰 Conta a pagar: ${brl(r.fin_amount_cents)} · ${r.fin_status === 'pago' ? 'paga' : r.fin_status === 'cancelado' ? 'cancelada' : `em aberto${r.fin_due_date ? `, vence ${brDate(r.fin_due_date)}` : ''}`}</small>` : ''}</li>`).join('')}</ul>` : ''}

      ${p.receipts.length ? ratingBlock(p.rating, p.ratings, p.can_rate, 'compra') : ''}

      <div id="ceDivBox"></div>
      <p class="row wrap" style="gap:6px">${p.quotes.length ? `<a class="btn" href="/api/compras/pedidos/${p.id}/mapa.html" target="_blank" rel="noopener">📊 Mapa comparativo</a>` : ''}
        ${p.po_code ? `<a class="btn" href="/api/compras/pedidos/${p.id}/impressao" target="_blank" rel="noopener">🖨️ Pedido de compra (imprimir/PDF)</a>` : ''}
        ${p.po_code && ['pedido', 'parcial'].includes(p.status) ? `<button class="btn" type="button" data-ce-enviar-forn="${p.id}">📧 Enviar ao fornecedor</button>` : ''}</p>
      ${p.choice_reason && p.quote_id ? `<p class="small-note">Justificativa da escolha: ${esc(p.choice_reason)}</p>` : ''}
      <h4 class="dash-h">📎 Anexos <small class="muted">(propostas, notas fiscais, XML)</small></h4>
      <div>${p.files.map((f) => `<a href="/api/compras/pedidos/${p.id}/anexos/${f.id}?view=1" target="_blank" rel="noopener">📎 ${esc(f.name)}</a> <small class="muted">${esc(f.kind_label)}${f.quote_id ? ` · cotação de ${esc(p.quotes.find((q) => q.id === f.quote_id)?.supplier_name || '(retirada)')}` : ''} · ${esc(f.user_name || '')} · ${brDT(f.at)}</small>`).join('<br>') || '<span class="muted">Nenhum anexo.</span>'}</div>
      ${p.can_buy || p.can_receive || p.can_edit ? `<form class="rep-filters" data-ce-form="anexo"><label>Tipo <select name="kind">${opt(m.file_kinds, 'cotacao')}</select></label>
        ${p.quotes.length ? `<label>Cotação <select name="quote_id"><option value="">—</option>${p.quotes.map((q) => `<option value="${q.id}">${esc(q.supplier_name)}</option>`).join('')}</select></label>` : ''}
        <label>Arquivo <input type="file" name="file" accept="application/pdf,image/jpeg,image/png,image/webp,.xml,text/xml" required /></label><button class="btn">Enviar</button></form>` : ''}

      <h4 class="dash-h">Histórico</h4>
      <ul class="fr-links">${p.history.map((h) => `<li><small class="muted">${brDT(h.at)} · ${esc(h.user_name || 'sistema')}</small><br>${esc(h.body)}</li>`).join('')}</ul>`;
    $$('[data-ce-form="cotacao"], [data-ce-form="fornecedor"]', el('cePed')).forEach(bindSupplier);
    $$('form[data-ce-form="emitir"], form[data-ce-form="receber"]', el('cePed')).forEach((f) => dsFormLigar(f, $('[data-ce-msg]', f))); // 147
    window.supplyUi?.divBox(p);
    window.ligCompraBox?.(p, el('cePed')); // 107: OS de origem e pneus recebidos → aba Pneus (public/ligacoes.js)
  }
  function bindSupplier(f) {
    const sync = () => $$('[data-ce-free]', f).forEach((x) => x.classList.toggle('hidden', !!f.supplier_id.value));
    f.supplier_id.addEventListener('change', sync); sync();
  }

  // ======================================================== ações
  // 147: relancar = true devolve o erro a quem chamou (formulário .ds-form mostra embaixo do campo)
  const actP = async (fn, msg, relancar = false) => { try { const p = await fn(); if (p?.alcada && !p.alcada.concluida) { toast(`✍️ ${p.alcada.mensagem}`); window.refreshAlcadasBadge?.(); } else if (msg) toast(msg); renderPurchase(p); refreshBadge(); } catch (err) { if (relancar) throw err; fail(err); } };
  const actI = async (fn, msg) => { try { await fn(); if (msg) toast(msg); await loadMeta(); openItem(ce.item.id); refreshBadge(); } catch (err) { fail(err); } };

  $('#ceDlg').addEventListener('click', async (e) => {
    const t = e.target;
    const g = t.closest('[data-ce-go]'); if (g) return go(g.dataset.ceGo);
    const it = t.closest('[data-ce-item]'); if (it) return openItem(Number(it.dataset.ceItem));
    const il = t.closest('[data-ce-item-link]'); if (il) { e.preventDefault(); pane('ceItens'); return openItem(Number(il.dataset.ceItemLink)); }
    const pr = t.closest('[data-ce-p]'); if (pr) return openPurchase(Number(pr.dataset.ceP));
    const sp = t.closest('[data-ce-sup]'); if (sp) return openSupplier(sp.dataset.ceSup);
    const ef = t.closest('[data-ce-enviar-forn]'); // 172 (P-68): remetente "Compras — SAL"
    if (ef) { const to = await dsPrompt({ titulo: TITULO_DLG, texto: 'E-mail do fornecedor (deixe em branco para usar o do cadastro):', rotulo: 'E-mail', tipo: 'email', obrigatorio: false, confirmar: 'Enviar' }); if (to === null || to === undefined) return; try { const r = await api(`/api/decisoes-172/compras/${ef.dataset.ceEnviarForn}/enviar-fornecedor`, { method: 'POST', body: to ? { to } : {} }); toast(`📧 Pedido enviado para ${r.enviado_para}`); } catch (err) { fail(err); } return; }
    const av = t.closest('[data-ce-anular-aval]');
    if (av && av.dataset.kind === 'compra') { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Anular esta avaliação? Ela fica guardada e deixa de contar na média. Motivo:', rotulo: 'Motivo' }); if (!reason) return; return actP(async () => { await api(`/api/compras/avaliacoes/${av.dataset.ceAnularAval}/anular`, { method: 'POST', body: { reason } }); return api(`/api/compras/pedidos/${ce.cur.id}`); }, 'Avaliação anulada'); }
    const rq = t.closest('[data-ce-req]'); if (rq) { const i = ce.meta.items.find((x) => x.id === Number(rq.dataset.ceReq)); return reqForm({ title: `Reposição de ${i?.description || 'item'}`, lines: [{ item_id: i?.id, qty: Number(rq.dataset.qty) || 1 }] }); }
    const dv = t.closest('[data-ce-devolver]');
    if (dv) {
      const qty = await dsPrompt({ titulo: TITULO_DLG, texto: `Quantidade devolvida ao estoque (máximo ${qt(dv.dataset.left)}):`, rotulo: 'Quantidade', valor: qt(dv.dataset.left), tipo: 'text' }); if (!qty) return;
      const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo da devolução (ex.: peça não usada, lançada errado):', rotulo: 'Motivo' }); if (!reason) return;
      const serials = ce.item?.track_serial && !$('#ceItens').classList.contains('hidden') ? await dsPrompt({ titulo: TITULO_DLG, texto: 'Números de série que voltam (separados por vírgula; vazio se a saída não levou série):', rotulo: 'Resposta', obrigatorio: false }) : undefined; // 110
      if (serials === null) return;
      return (async () => { try { await api('/api/compras/movimentos/devolucao', { method: 'POST', body: { movement_id: dv.dataset.ceDevolver, qty, reason, ...(serials ? { serials } : {}) } }); toast('Devolvido ao estoque'); await loadMeta(); if (ce.item && !$('#ceItens').classList.contains('hidden')) openItem(ce.item.id); else loadMovs(); } catch (err) { fail(err); } })();
    }
    const lc = t.closest('[data-ce-loc]');
    if (lc) return (async () => { try { await api(`/api/compras/locais/${lc.dataset.ceLoc}/${lc.dataset.on === '1' ? 'desativar' : 'reativar'}`, { method: 'POST' }); await loadMeta(); renderLocations(); } catch (err) { fail(err); } })();
    const es = t.closest('[data-ce-escolher]');
    if (es) {
      const q = ce.cur.quotes.find((x) => x.id === Number(es.dataset.ceEscolher));
      const full = ce.cur.quotes.filter((x) => ce.cur.items.every((it) => x.prices[it.id] != null));
      const min = full.length ? Math.min(...full.map((x) => x.total_cents)) : null;
      let reason = '';
      if (q && min != null && q.total_cents > min) {
        const must = !!ce.meta.justificativa_obrigatoria; // 125: opção da empresa
        reason = await dsPrompt({ titulo: TITULO_DLG, texto: `Esta cotação (${brl(q.total_cents)}) não é a de menor total (${brl(min)}). Justifique a escolha (prazo, qualidade, garantia…)${must ? ` — OBRIGATÓRIO, mínimo ${ce.meta.min_justificativa} letras` : ''}:`, rotulo: 'Justificativa', obrigatorio: false }); if (reason === null) return;
      }
      else if (ce.cur.quotes.length < 3) { reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Menos de 3 cotações. Justificativa (opcional):', rotulo: 'Justificativa', obrigatorio: false }); if (reason === null) return; }
      return actP(() => api(`/api/compras/pedidos/${ce.cur.id}/cotacoes/${es.dataset.ceEscolher}/escolher`, { method: 'POST', body: { reason } }), 'Cotação escolhida');
    }
    const rt = t.closest('[data-ce-retirar]');
    if (rt) { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Retirar esta cotação? Motivo (opcional; nada é apagado):', rotulo: 'Motivo', obrigatorio: false }); if (reason === null) return; return actP(() => api(`/api/compras/pedidos/${ce.cur.id}/cotacoes/${rt.dataset.ceRetirar}/retirar`, { method: 'POST', body: { reason } }), 'Cotação retirada'); }
    const b = t.closest('[data-ce]'); if (!b) return;
    const a = b.dataset.ce; const p = ce.cur; const i = ce.item;
    if (a === 'itens') return renderItems();
    if (a === 'novo-item') return itemForm({});
    if (a === 'editar-item') return itemForm(i);
    if (a === 'locais') return renderLocations();
    if (a === 'arquivar-item') { if (!await dsSure(`Arquivar ${i.code}? O histórico continua.`)) return; return actI(() => api(`/api/compras/itens/${i.id}/arquivar`, { method: 'POST' }), 'Item arquivado'); }
    if (a === 'reativar-item') return actI(() => api(`/api/compras/itens/${i.id}/reativar`, { method: 'POST' }), 'Item reativado');
    if (a === 'req-item') return reqForm({ title: `Compra de ${i.description}`, lines: [{ item_id: i.id, qty: Math.max(1, (i.min || 0) - (i.qty || 0)) }] });
    if (a === 'pedidos') return renderPurchases();
    if (a === 'fornecedores') return renderSuppliers();
    if (a === 'nova-req') return reqForm({});
    if (a === 'mais-linha') { ($('#ceReqLines tbody') || $('#ceReqLines')).insertAdjacentHTML('beforeend', lineRow({})); return; }
    if (a === 'mais-linha-p') { $('#cePLines').insertAdjacentHTML('beforeend', lineRow({})); return; }
    if (a === 'tirar-linha') { b.closest('[data-ce-line]').remove(); return; }
    if (a === 'enviar') return actP(() => api(`/api/compras/pedidos/${p.id}/enviar`, { method: 'POST' }), 'Enviada para aprovação');
    if (a === 'aprovar') {
      if (!await dsSure(`Aprovar a compra ${p.code} de ${brl(p.total_cents)} com ${p.supplier_name}? Fica registrado que você aprovou.`)) return;
      return actP(() => api(`/api/compras/pedidos/${p.id}/aprovar`, { method: 'POST', body: { rev: p.rev, total_cents: p.total_cents } }), 'Compra aprovada');
    }
    if (a === 'reprovar') { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo da reprovação (vai para o histórico):', rotulo: 'Motivo' }); if (!reason) return; return actP(() => api(`/api/compras/pedidos/${p.id}/reprovar`, { method: 'POST', body: { reason } }), 'Reprovada'); }
    if (a === 'cancelar') { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: `${p.status === 'parcial' ? 'Encerrar com saldo a receber' : 'Cancelar'} a ${p.code}? Diga o motivo (nada é apagado):`, rotulo: 'Motivo' }); if (!reason) return; return actP(() => api(`/api/compras/pedidos/${p.id}/cancelar`, { method: 'POST', body: { reason } }), 'Feito'); }
  });

  $('#ceDlg').addEventListener('change', async (e) => {
    const x = e.target.closest('[data-ce-xml]'); if (!x || !x.files[0]) return;
    const f = x.closest('form'); const box = $('[data-ce-xmlinfo]', f);
    const fd = new FormData(); fd.append('file', x.files[0]);
    try {
      const n = await api('/api/compras/nfe-xml', { method: 'POST', body: fd });
      if (n.numero && !f.invoice_number.value) f.invoice_number.value = n.numero;
      if (n.data) f.date.value = n.data;
      box.innerHTML = `📄 NF-e ${esc(n.numero || '?')}${n.serie ? `/${esc(n.serie)}` : ''} de ${esc(n.emitente_nome || '?')} (${esc(n.emitente_cnpj || '')}) · total ${brl(n.total_cents)}${ce.cur?.supplier_doc && n.emitente_cnpj && n.emitente_cnpj !== ce.cur.supplier_doc ? ' <span class="fr-al fr-al-late">CNPJ diferente do fornecedor do pedido</span>' : ''}
        <br><small class="muted">${(n.itens || []).map((it) => `${qt(it.qty)} ${esc(it.unit || '')} ${esc(it.description || '')} a ${brl(it.unit_cents)}`).join(' · ')}</small><br><small class="muted">Confira as quantidades acima. O XML não é gravado aqui: anexe-o abaixo se quiser guardar.</small>`;
    } catch (err) { box.textContent = err.message; }
  });

  $('#ceDlg').addEventListener('submit', async (e) => {
    const f = e.target.closest('[data-ce-form]'); if (!f) return;
    e.preventDefault();
    const k = f.dataset.ceForm; const p = ce.cur; const i = ce.item;
    const body = Object.fromEntries(new FormData(f));
    if (k === 'local') return (async () => { try { await api('/api/compras/locais', { method: 'POST', body }); toast('Local cadastrado'); await loadMeta(); renderLocations(); } catch (err) { fail(err); } })();
    if (['entrada', 'saida', 'ajuste'].includes(k)) {
      body.item_id = i.id;
      if (k === 'saida') body.allow_negative = f.allow_negative?.checked ? '1' : '';
      return actI(() => api(`/api/compras/movimentos/${k}`, { method: 'POST', body }), { entrada: 'Entrada lançada', saida: 'Saída lançada', ajuste: 'Inventário ajustado' }[k]);
    }
    if (k === 'transferencia') { body.item_id = i.id; return actI(() => api('/api/compras/movimentos/transferencia', { method: 'POST', body }), 'Transferido'); }
    if (k === 'linhas') return actP(() => api(`/api/compras/pedidos/${p.id}/itens`, { method: 'PUT', body: { items: readLines(f) } }), 'Itens salvos');
    if (k === 'cotacao') {
      const prices = Object.fromEntries(p.items.map((it) => [it.id, f[`price_${it.id}`].value]));
      const sup = f.supplier_id.value ? { supplier_id: f.supplier_id.value } : { supplier_name: f.supplier_name.value, supplier_doc: f.supplier_doc.value };
      return actP(() => api(`/api/compras/pedidos/${p.id}/cotacoes`, { method: 'POST', body: { ...sup, prices, delivery_days: f.delivery_days.value, payment_terms: f.payment_terms.value, valid_until: f.valid_until.value, notes: f.notes.value } }), 'Cotação lançada');
    }
    if (k === 'fornecedor') {
      const sup = f.supplier_id.value ? { supplier_id: f.supplier_id.value } : { supplier_id: '', supplier_name: f.supplier_name.value, supplier_doc: f.supplier_doc.value };
      return actP(() => api(`/api/compras/pedidos/${p.id}`, { method: 'PUT', body: sup }), 'Fornecedor salvo');
    }
    // 147: emitir/receber no padrão .ds-form — confere antes e liga o erro do servidor ao campo
    const actPF = async (fn, msg) => { try { await actP(async () => fn(), msg, true); } catch (err) { dsFormErroServidor(f, err, $('[data-ce-msg]', f)); } };
    if ((k === 'emitir' || k === 'receber') && !dsFormValidar(f)) return;
    if (k === 'emitir') return actPF(() => api(`/api/compras/pedidos/${p.id}/emitir`, { method: 'POST', body }), 'Pedido de compra emitido');
    if (k === 'receber') {
      // 115: lote/validade/séries do item rastreado (opcionais; a API valida a quantidade de séries)
      const trk = (it) => Object.fromEntries([['lot', `rl_${it.id}`], ['expiry', `re_${it.id}`], ['serials', `rs_${it.id}`]].filter(([, n]) => f[n] && f[n].value.trim()).map(([k, n]) => [k, f[n].value.trim()]));
      const lines = p.items.filter((it) => it.pending > 0).map((it) => ({ purchase_item_id: it.id, qty: f[`rq_${it.id}`].value, ...trk(it) }));
      const payload = { lines, location_id: f.location_id.value, date: f.date.value, invoice_number: f.invoice_number.value, notes: f.notes.value, conta_pagar: f.conta_pagar?.checked ? '1' : '0', due_date: f.due_date?.value || '' };
      if (!await dsSure(`Registrar o recebimento?${payload.conta_pagar === '1' ? ' Será lançada uma conta a pagar EM ABERTO no Financeiro.' : ''}`)) return;
      return actPF(() => api(`/api/compras/pedidos/${p.id}/receber`, { method: 'POST', body: payload }), 'Recebimento registrado');
    }
    if (k === 'avaliar' && f.dataset.kind === 'compra') return actP(() => api(`/api/compras/pedidos/${p.id}/avaliacao`, { method: 'POST', body }), 'Fornecedor avaliado');
    if (k === 'anexo') return actP(() => api(`/api/compras/pedidos/${p.id}/anexos`, { method: 'POST', body: new FormData(f) }), 'Anexo enviado');
  });

  // ======================================================== peças do estoque na OS (Frota › Ordens de serviço)
  window.estoqueOsBox = async (w, box) => {
    if (!box) return;
    try {
      const d = await api(`/api/compras/os/${w.id}/pecas`);
      const locs = d.locations;
      box.innerHTML = `<h4 class="dash-h">📦 Peças do estoque${d.list.length ? ` <small class="muted">${brl(d.total_cents)} (custo médio)</small>` : ''}</h4>
        ${d.list.length ? `<table class="table com-table"><tr><th>Data</th><th>Item</th><th>Qtd</th><th>Custo</th><th></th></tr>${d.list.map((x) => `<tr><td>${brDate(x.date)}</td><td>${esc(x.code)} <small class="muted">${esc(x.description)}</small></td>
          <td>${x.kind === 'devolucao' ? 'devolvido ' : ''}${qt(Math.abs(x.qty))} ${esc(x.unit)}</td><td>${x.kind === 'devolucao' ? '−' : ''}${brl(Math.abs(x.total_cents))}</td>
          <td>${d.can_use && x.kind === 'saida' && -x.qty_milli > x.returned_milli ? `<button type="button" class="btn small" data-os-dev="${x.id}" data-left="${(-x.qty_milli - x.returned_milli) / 1000}">↩️ Devolver</button>` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhuma peça do estoque lançada nesta OS.</p>'}
        ${d.can_use && d.items.length ? `<form class="rep-filters" data-os-stock><label>Peça do estoque <select name="item_id">${d.items.map((it) => `<option value="${it.id}" data-loc="${it.location_id || ''}">${esc(it.code)} — ${esc(it.description)} (saldo ${qt(it.qty)} ${esc(it.unit)})</option>`).join('')}</select></label>
          <label>Qtd <input name="qty" inputmode="decimal" style="width:70px" value="1" /></label>
          <label>Local <select name="location_id">${locs.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select></label>
          <button class="btn">📦 Usar peça do estoque</button></form>` : d.can_use ? '<p class="muted small-note">Nenhum item com saldo no estoque (📦 Compras).</p>' : ''}
        <p class="muted small-note">A peça do estoque entra na 📈 Rentabilidade do carro pelo custo médio, separada do custo final da oficina (não some nem conta duas vezes). Não inclua no orçamento da oficina as peças que saem do estoque.</p>`;
      const f = $('[data-os-stock]', box);
      if (f) {
        const syncLoc = () => { const l = f.item_id.selectedOptions[0]?.dataset.loc; if (l) f.location_id.value = l; };
        f.item_id.onchange = syncLoc; syncLoc();
        f.onsubmit = async (e) => {
          e.preventDefault();
          try { await api(`/api/compras/os/${w.id}/pecas`, { method: 'POST', body: Object.fromEntries(new FormData(f)) }); toast('Peça lançada na OS'); window.osOpen?.(w.id); }
          catch (err) { fail(err); }
        };
      }
      box.onclick = async (e) => {
        const b = e.target.closest('[data-os-dev]'); if (!b) return;
        const qty = await dsPrompt({ titulo: TITULO_DLG, texto: `Quantidade devolvida ao estoque (máximo ${qt(b.dataset.left)}):`, rotulo: 'Quantidade', valor: qt(b.dataset.left), tipo: 'text' }); if (!qty) return;
        const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo (ex.: peça não usada):', rotulo: 'Motivo' }); if (!reason) return;
        try { await api('/api/compras/movimentos/devolucao', { method: 'POST', body: { movement_id: b.dataset.osDev, qty, reason } }); toast('Devolvido ao estoque'); window.osOpen?.(w.id); } catch (err) { fail(err); }
      };
    } catch { box.innerHTML = ''; }
  };

  // ======================================================== avaliação da oficina na OS concluída (Frota › Ordens de serviço)
  window.avaliacaoOsBox = async (w, box) => {
    if (!box) return;
    try {
      const d = await api(`/api/compras/os/${w.id}/avaliacao`);
      if (d.status !== 'concluida' && !d.history.length) { box.innerHTML = ''; return; }
      box.innerHTML = `${ratingBlock(d.rating, d.history, d.can_rate, 'os')}${d.summary ? `<p class="muted small-note">Média geral da oficina: ${stars(d.summary.media)} ${d.summary.avaliacoes ? `(${d.summary.avaliacoes} avaliação(ões))` : ''}</p>` : ''}`;
      const f = $('[data-ce-form="avaliar"]', box);
      if (f) {
        f.removeAttribute('data-ce-form');
        f.onsubmit = async (e) => {
          e.preventDefault();
          try { await api(`/api/compras/os/${w.id}/avaliacao`, { method: 'POST', body: Object.fromEntries(new FormData(f)) }); toast('Oficina avaliada'); window.avaliacaoOsBox(w, box); } catch (err) { fail(err); }
        };
      }
      box.onclick = async (e) => {
        const b = e.target.closest('[data-ce-anular-aval]'); if (!b) return;
        const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Anular esta avaliação? Ela fica guardada e deixa de contar na média. Motivo:', rotulo: 'Motivo' }); if (!reason) return;
        try { await api(`/api/compras/avaliacoes/${b.dataset.ceAnularAval}/anular`, { method: 'POST', body: { reason } }); toast('Avaliação anulada'); window.avaliacaoOsBox(w, box); } catch (err) { fail(err); }
      };
    } catch { box.innerHTML = ''; }
  };

  async function refreshBadge() {
    try {
      if (!state.me) return;
      if (!ce.meta) ce.meta = await api('/api/compras/meta');
      const s = await api('/api/compras/resumo');
      $('#btnCompras').classList.remove('hidden');
      setCounts(s);
    } catch { $('#btnCompras').classList.add('hidden'); } // sem permissão: esconde o botão
  }
  $('#btnCompras').onclick = () => open();
  $('#ceTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-cepane]'); if (b) go(b.dataset.cepane); });
  setTimeout(refreshBadge, 4500);
  setInterval(refreshBadge, 600000);
  window.openCompras = open;
  window.comprasCtx = { ce, brl, brDate, brDT, qt, opt, locOpts, el, fail, openPurchase, loadMeta, refreshBadge, info };
})();
