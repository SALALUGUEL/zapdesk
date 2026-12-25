// Frota › 🛞 Pneus, 📢 Recall, 🔰 Garantias e 📋 Checklist (migração 101), mais os blocos do detalhe do veículo
// (pneus por posição e rodízio, recalls, garantias), o bloco de garantia na OS e a conferência do checklist
// enviado pelo motorista no portal. Usa os utilitários globais de app.js: $, $$, api, esc, toast, frPane,
// openFrotaVehicle, openVistoria. Documentação: docs/FROTA.md › "Pneus", "Recall", docs/VISTORIA.md › "Checklist
// configurável" e docs/MANUTENCAO.md › "Garantia".
(() => {
  // 134: diálogos do padrão SAL (public/ds.js) no lugar de alert/confirm/prompt do navegador
  const dsSure = (texto) => dsConfirm({ titulo: 'Confirmar', texto, confirmar: 'Confirmar' });
  const TITULO_DLG = 'Informe'; // título dos diálogos deste módulo (dsPrompt/dsConfirm direto, 148)
  const dsFail = (m) => dsToast(String(m ?? ''), 'danger');
  const dsWarn = (m) => dsToast(String(m ?? ''), 'warn');
  const g = { pm: null, tire: null, recall: null, ck: null };
  const brl = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const brlKm = (c) => (c == null ? '—' : `${(Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 4 })}/km`);
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const km = (n) => (n == null ? '—' : `${Number(n).toLocaleString('pt-BR')} km`);
  const mmF = (n) => (n == null ? '—' : `${String(n).replace('.', ',')} mm`);
  const opt = (obj, cur) => Object.entries(obj).map(([k, v]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const card = (n, label, alert) => `<div class="pt-card ${alert && n ? 'pt-card-late' : ''}" style="cursor:default"><b>${n}</b><span>${label}</span></div>`;
  const lvl = { vencido: 'fr-al fr-al-late', proximo: 'fr-al fr-al-soon', ok: 'fr-al fr-al-info' };
  const form = (f) => Object.fromEntries(new FormData(f));
  const fail = (err) => dsFail(err.message);
  const vehLink = (id, plate) => `<button type="button" class="link" data-fc-veh="${id}">${esc(plate)}</button>`;
  const today = () => new Date(Date.now() - 4 * 3600000).toISOString().slice(0, 10);
  let plates = null;
  async function plateList() {
    if (!plates) plates = (await api('/api/frota/veiculos')).list.filter((v) => !['vendido', 'inativo'].includes(v.status));
    return plates;
  }
  const plateOpts = (list, cur) => `<option value="">Escolha o carro…</option>${list.map((v) => `<option value="${v.id}"${v.id === cur ? ' selected' : ''}>${esc(v.plate)} · ${esc([v.brand, v.model].filter(Boolean).join(' '))}</option>`).join('')}`;
  async function pmeta() { if (!g.pm) g.pm = await api('/api/frota/pneus-meta'); return g.pm; }

  // ===================================================================== aba 🛞 Pneus
  async function pneusPane() {
    const el = $('#frPneus');
    try { await pmeta(); } catch (err) { el.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const ed = g.pm.can_edit;
    el.innerHTML = `<div class="pt-cards" id="fcTireCards"></div>
      <div class="rep-filters"><label>Procurar <input type="search" id="fcTireQ" placeholder="Identificação, marca, medida ou placa" /></label>
        <label>Situação <select id="fcTireSt"><option value="">Todas</option>${opt(g.pm.status)}</select></label>
        ${ed ? '<button type="button" class="btn primary" data-fc="tire-new">➕ Cadastrar pneu</button>' : ''}</div>
      <div id="fcTireForm"></div><div id="fcTireList"><p class="muted">Carregando…</p></div><div id="fcTireDetail"></div>
      <h4 class="dash-h">💰 Custo por km por marca e modelo</h4><div id="fcTireCost"></div>
      <p class="muted small-note">Limite de troca padrão: <b>1,6 mm</b> de sulco (Resolução CONTRAN nº 913/2022, art. 4º). Cada pneu pode ter um limite maior. O km do pneu soma as montagens; o custo por km soma compra, recapagens e consertos. A previsão de km restante usa o desgaste medido.</p>`;
    let t; $('#fcTireQ').oninput = () => { clearTimeout(t); t = setTimeout(loadTires, 300); };
    $('#fcTireSt').onchange = loadTires;
    loadTires(); loadCost();
  }
  async function loadTires() {
    try {
      const r = await api(`/api/frota/pneus?status=${$('#fcTireSt').value}&q=${encodeURIComponent($('#fcTireQ').value)}`);
      $('#fcTireCards').innerHTML = card(r.summary.montados, 'Montados') + card(r.summary.estoque, 'No estoque') + card(r.summary.recapagem, 'Na recapagem') + card(r.summary.no_limite, 'No limite de troca', true) + card(r.summary.chegando, 'Chegando ao limite', true);
      $('#fcTireList').innerHTML = r.list.length ? `${window.avisoTetoHtml?.(r, 'pneus', 'Os montados vêm primeiro, pela placa. Para achar os demais, escolha a situação ou procure pelo código, marca, medida ou placa — a procura olha todos. Os números do alto contam só os que aparecem.') || ''}<div class="table-wrap"><table class="table com-table"><tr><th>Pneu</th><th>Situação</th><th>Carro / posição</th><th>Km</th><th>Sulco</th><th>Custo/km</th></tr>${r.list.map((x) => `
        <tr class="fr-row" data-fc-tire="${x.id}"><td><b>${esc(x.code)}</b><br><small class="muted">${esc([x.brand, x.model, x.size].filter(Boolean).join(' · '))}${x.life ? ` · ${x.life}ª recapagem` : ''}</small></td>
        <td>${esc(x.status_label)}</td><td>${x.plate ? `${esc(x.plate)}<br><small class="muted">${esc(x.position_label || '')}</small>` : '—'}</td><td>${km(x.km)}</td>
        <td><span class="${lvl[x.level]}">${mmF(x.last_tread_mm)}</span>${x.km_left != null ? `<br><small class="muted">~${km(x.km_left)} até o limite</small>` : ''}</td><td>${brlKm(x.cost_per_km_cents)}</td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhum pneu.</p>';
    } catch (err) { $('#fcTireList').innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
  }
  async function loadCost() {
    try {
      const r = await api('/api/frota/pneus-custo');
      $('#fcTireCost').innerHTML = r.list.length ? `<table class="table com-table"><tr><th>Marca · modelo · medida</th><th>Pneus</th><th>Km médio</th><th>Recapagens</th><th>Custo/km</th></tr>${r.list.map((x) => `<tr><td>${esc(x.key)}</td><td>${x.tires}</td><td>${km(x.avg_km)}</td><td>${x.recaps}</td><td><b>${brlKm(x.cost_per_km_cents)}</b></td></tr>`).join('')}</table>` : '<p class="muted">Sem pneus com km rodado e custo ainda.</p>';
    } catch (err) { $('#fcTireCost').innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
  }
  async function tireForm(x = null) {
    const list = await plateList();
    $('#fcTireForm').innerHTML = `<form class="pt-new fr-form" data-fc-form="tire" data-id="${x?.id || ''}"><strong>${x ? `✏️ Editar ${esc(x.code)}` : '➕ Novo pneu'}</strong>
      <div class="rep-filters"><label>Identificação (nº de fogo) <input name="code" value="${esc(x?.code || '')}" required /></label><label>Marca <input name="brand" value="${esc(x?.brand || '')}" /></label>
        <label>Modelo <input name="model" value="${esc(x?.model || '')}" /></label><label>Medida <input name="size" value="${esc(x?.size || '')}" placeholder="175/70 R14" /></label><label>DOT <input name="dot" value="${esc(x?.dot || '')}" placeholder="2524" /></label></div>
      <div class="rep-filters"><label>Compra <input type="date" name="purchase_date" value="${x?.purchase_date || ''}" /></label><label>Valor (R$) <input name="purchase" inputmode="decimal" value="${x?.purchase_cents != null ? (x.purchase_cents / 100).toFixed(2).replace('.', ',') : ''}" /></label>
        <label>Fornecedor <input name="supplier_name" value="${esc(x?.supplier_name || '')}" /></label><label>Sulco novo (mm) <input name="tread_new_mm" inputmode="decimal" value="${x?.tread_new_mm ?? ''}" /></label>
        <label>Limite de troca (mm) <input name="tread_min_mm" inputmode="decimal" value="${x?.tread_min_mm ?? '1,6'}" /></label><label>Vida útil esperada (km) <input name="expected_km" inputmode="numeric" value="${x?.expected_km ?? ''}" /></label></div>
      ${x ? '' : `<div class="rep-filters"><label>Montar agora no carro <select name="vehicle_id">${plateOpts(list)}</select></label><label>Posição <select name="position"><option value=""></option>${opt(g.pm.positions)}</select></label><label>Km do carro <input name="km" inputmode="numeric" /></label></div>`}
      <p><button class="btn primary">Salvar</button> <button type="button" class="link" data-fc="close-form">fechar</button></p></form>`;
  }
  async function openTire(id) {
    try { g.tire = await api(`/api/frota/pneus/${id}`); } catch (err) { return fail(err); }
    const x = g.tire; const ed = x.can_edit; const list = ed && x.status === 'estoque' ? await plateList() : [];
    const act = (a, label, fields) => `<details class="fr-box"><summary>${label}</summary><form class="pt-new rep-filters" data-fc-form="tire-act" data-act="${a}">${fields}<button class="btn primary">Confirmar</button></form></details>`;
    const kmF = '<label>Km do carro <input name="km" inputmode="numeric" /></label>';
    const dateF = `<label>Data <input type="date" name="date" value="${today()}" /></label>`;
    $('#fcTireDetail').innerHTML = `<div class="fr-box"><h4 class="dash-h">🛞 ${esc(x.code)} <small class="muted">${esc([x.brand, x.model, x.size].filter(Boolean).join(' · '))}</small> <button type="button" class="link" data-fc="tire-close">fechar</button></h4>
      <div class="fr-info"><div><small class="muted">Situação</small><br>${esc(x.status_label)}${x.plate ? ` · ${esc(x.plate)} ${esc(x.position_label || '')}` : ''}</div><div><small class="muted">Km rodados</small><br>${km(x.km)}${x.expected_km ? ` de ${km(x.expected_km)}` : ''}</div>
        <div><small class="muted">Sulco</small><br><span class="${lvl[x.level]}">${mmF(x.last_tread_mm)}</span> (limite ${mmF(x.tread_min_mm)})</div><div><small class="muted">Desgaste</small><br>${x.wear_um_per_1000km != null ? `${(x.wear_um_per_1000km / 1000).toLocaleString('pt-BR')} mm / 1.000 km` : '—'}${x.km_left != null ? `<br><small>~${km(x.km_left)} até o limite</small>` : ''}</div>
        <div><small class="muted">Custo total</small><br>${brl(x.total_cost_cents)}<br><small>${brlKm(x.cost_per_km_cents)}</small></div><div><small class="muted">Vida</small><br>${x.life ? `${x.life}ª recapagem` : 'Original'}</div></div>
      ${ed && x.status !== 'descartado' ? `${act('medir', '📏 Medir sulco', `<label>Sulco (mm) <input name="tread_mm" inputmode="decimal" required /></label>${x.status === 'montado' ? kmF : ''}${dateF}`)}
        ${x.status === 'estoque' ? act('montar', '🔧 Montar no carro', `<label>Carro <select name="vehicle_id" required>${plateOpts(list)}</select></label><label>Posição <select name="position" required>${opt(g.pm.positions)}</select></label>${kmF}${dateF}`) : ''}
        ${x.status === 'montado' ? act('desmontar', '↩️ Desmontar', `<label>Destino <select name="dest"><option value="estoque">Estoque</option><option value="recapagem">Recapagem</option><option value="descarte">Descarte</option></select></label>${kmF}<label>Sulco (mm) <input name="tread_mm" inputmode="decimal" /></label><label>Motivo / recapadora <input name="reason" /></label>${dateF}`) : ''}
        ${x.status === 'estoque' ? act('recapagem', '♻️ Enviar para recapagem', `<label>Recapadora <input name="supplier_name" /></label>${dateF}`) : ''}
        ${x.status === 'recapagem' ? act('recapagem-retorno', '♻️ Voltou da recapagem', `<label>Custo (R$) <input name="cost" inputmode="decimal" required /></label><label>Sulco novo (mm) <input name="tread_mm" inputmode="decimal" required /></label><label>Recapadora <input name="supplier_name" /></label>${dateF}`) : ''}
        ${act('conserto', '🩹 Conserto', `<label>O que foi feito <input name="note" required /></label><label>Custo (R$) <input name="cost" inputmode="decimal" required /></label>${dateF}`)}
        ${x.status !== 'montado' ? act('descartar', '🗑️ Descartar', `<label>Motivo <input name="reason" required /></label>${dateF}`) : ''}
        <p><button type="button" class="btn" data-fc="tire-edit">✏️ Editar cadastro</button></p>` : ''}
      ${x.discard_reason ? `<p class="fr-al fr-al-late">Descartado: ${esc(x.discard_reason)}</p>` : ''}
      <h4 class="dash-h">Histórico</h4><table class="table com-table"><tr><th>Data</th><th>O quê</th><th>Carro / posição</th><th>Km do pneu</th><th>Sulco</th><th>Custo</th></tr>${x.moves.map((m) => `<tr><td>${brDate(m.date)}</td><td>${esc(m.action_label)}${m.note ? `<br><small class="muted">${esc(m.note)}</small>` : ''}</td>
        <td>${m.plate ? esc(m.plate) : ''} ${m.from_position_label ? `${esc(m.from_position_label)} → ` : ''}${esc(m.position_label || '')}</td><td>${km(m.tire_km)}</td><td>${mmF(m.tread_mm)}</td><td>${m.cost_cents != null ? brl(m.cost_cents) : ''}</td></tr>`).join('')}</table></div>`;
    $('#fcTireDetail').scrollIntoView({ block: 'nearest' });
  }

  // ===================================================================== aba 📢 Recall
  async function recallPane() {
    const el = $('#frRecall');
    el.innerHTML = '<p class="muted">Carregando…</p>';
    let r; try { r = await api('/api/frota/recalls'); } catch (err) { el.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    g.recallMeta = r;
    el.innerHTML = `<div class="pt-cards">${card(r.summary.ativas, 'Campanhas ativas')}${card(r.summary.carros_pendentes, 'Carros com recall pendente', true)}</div>
      ${r.pending.length ? `<h4 class="dash-h">⚠️ Carros pendentes</h4><table class="table com-table"><tr><th>Carro</th><th>Campanha</th><th>Situação</th></tr>${r.pending.map((x) => `<tr><td>${vehLink(x.vehicle_id, x.plate)}</td><td><button type="button" class="link" data-fc-recall="${x.recall_id}">${esc(x.title)}</button></td><td>${esc(x.status_label)}${x.scheduled_date ? ` ${brDate(x.scheduled_date)}` : ''}</td></tr>`).join('')}</table>` : ''}
      <h4 class="dash-h">Campanhas</h4>${r.can_edit ? '<p><button type="button" class="btn primary" data-fc="recall-new">➕ Cadastrar campanha</button></p>' : ''}
      <div id="fcRecallForm"></div>
      ${r.list.length ? `<table class="table com-table"><tr><th>Campanha</th><th>Modelo</th><th>Situação</th><th>Carros</th></tr>${r.list.map((x) => `<tr class="fr-row" data-fc-recall="${x.id}"><td><b>${esc(x.title)}</b>${x.campaign_code ? `<br><small class="muted">${esc(x.campaign_code)}</small>` : ''}</td><td>${esc([x.brand, x.model, x.year_from || x.year_to ? `${x.year_from || '…'}–${x.year_to || '…'}` : ''].filter(Boolean).join(' '))}</td><td>${esc(x.status_label)}</td><td>${x.total} (${x.pendentes} pendente(s), ${x.feitos} feito(s))</td></tr>`).join('')}</table>` : '<p class="muted">Nenhuma campanha cadastrada.</p>'}
      <div id="fcRecallDetail"></div>
      <p class="muted small-note">Cadastro manual: copie os dados do aviso oficial do fabricante. Com a lista de chassis (ou o começo deles), só entram os carros da lista; sem a lista, vale marca + modelo + ano. Nenhuma consulta automática é feita.</p>`;
  }
  function recallForm(x = null) {
    $('#fcRecallForm').innerHTML = `<form class="pt-new fr-form" data-fc-form="recall" data-id="${x?.id || ''}"><strong>${x ? '✏️ Editar campanha' : '➕ Nova campanha de recall'}</strong>
      <div class="rep-filters"><label>Título <input name="title" value="${esc(x?.title || '')}" required /></label><label>Código da campanha <input name="campaign_code" value="${esc(x?.campaign_code || '')}" /></label><label>Início <input type="date" name="start_date" value="${x?.start_date || ''}" /></label>
        ${x ? `<label>Situação <select name="status">${opt(g.recallMeta.recall_status, x.status)}</select></label>` : ''}</div>
      <div class="rep-filters"><label>Fabricante (marca) <input name="brand" value="${esc(x?.brand || '')}" required /></label><label>Modelo (parte do nome) <input name="model" value="${esc(x?.model || '')}" /></label><label>Ano de <input name="year_from" inputmode="numeric" value="${x?.year_from ?? ''}" /></label><label>até <input name="year_to" inputmode="numeric" value="${x?.year_to ?? ''}" /></label></div>
      <label>Chassis afetados (um por linha; pode ser só o começo) <textarea name="chassis_list" rows="3">${esc(x?.chassis_list || '')}</textarea></label>
      <div class="rep-filters"><label>Defeito <input name="defect" value="${esc(x?.defect || '')}" /></label><label>Risco <input name="risk" value="${esc(x?.risk || '')}" /></label><label>Solução <input name="remedy" value="${esc(x?.remedy || '')}" /></label><label>Fonte (link do aviso) <input name="source" value="${esc(x?.source || '')}" /></label></div>
      <p><button class="btn primary">Salvar</button> <button type="button" class="link" data-fc="close-recall-form">fechar</button></p></form>`;
  }
  async function openRecall(id) {
    try { g.recall = await api(`/api/frota/recalls/${id}`); } catch (err) { return fail(err); }
    const x = g.recall; const ed = x.can_edit; const list = ed ? await plateList() : [];
    const box = $('#fcRecallDetail') || $('#frRecall');
    box.innerHTML = `<div class="fr-box"><h4 class="dash-h">📢 ${esc(x.title)} <button type="button" class="link" data-fc="recall-close">fechar</button></h4>
      <p class="small-note">${esc([x.brand, x.model].filter(Boolean).join(' '))}${x.year_from || x.year_to ? ` · anos ${x.year_from || '…'}–${x.year_to || '…'}` : ''}${x.chassis_count ? ` · ${x.chassis_count} chassi(s)/faixa(s)` : ''} · ${esc(x.status_label)}${x.source ? ` · fonte: ${/^https?:/i.test(x.source) ? `<a href="${esc(x.source)}" target="_blank" rel="noopener">aviso</a>` : esc(x.source)}` : ''}</p>
      ${x.defect ? `<p class="small-note"><b>Defeito:</b> ${esc(x.defect)}${x.risk ? ` · <b>Risco:</b> ${esc(x.risk)}` : ''}${x.remedy ? ` · <b>Solução:</b> ${esc(x.remedy)}` : ''}</p>` : ''}
      <table class="table com-table"><tr><th>Carro</th><th>Situação</th><th>Detalhes</th>${ed ? '<th></th>' : ''}</tr>${x.cars.map((c) => `<tr><td>${vehLink(c.vehicle_id, c.plate)}<br><small class="muted">${esc([c.brand, c.model, c.year].filter(Boolean).join(' '))}${c.matched_by === 'manual' ? ' · incluído à mão' : ''}</small></td><td>${esc(c.status_label)}</td>
        <td><small>${[c.scheduled_date && c.status === 'agendado' ? `agendado ${brDate(c.scheduled_date)}` : null, c.done_date ? `feito ${brDate(c.done_date)}` : null, c.done_km != null ? km(c.done_km) : null, c.dealer, c.protocol ? `protocolo ${c.protocol}` : null, c.note].filter(Boolean).map(esc).join(' · ')}</small></td>
        ${ed ? `<td><details><summary class="link">mudar</summary><form class="rep-filters" data-fc-form="recall-car" data-id="${c.id}"><label>Situação <select name="status">${opt(g.recallMeta.car_status, c.status)}</select></label><label>Agendado <input type="date" name="scheduled_date" value="${c.scheduled_date || ''}" /></label><label>Feito em <input type="date" name="done_date" value="${c.done_date || ''}" /></label><label>Km <input name="done_km" inputmode="numeric" /></label><label>Concessionária <input name="dealer" value="${esc(c.dealer || '')}" /></label><label>Protocolo <input name="protocol" value="${esc(c.protocol || '')}" /></label><label>Observação <input name="note" /></label><button class="btn primary">Salvar</button></form></details></td>` : ''}</tr>`).join('') || `<tr><td colspan="4" class="muted">Nenhum carro da frota se encaixa.</td></tr>`}</table>
      ${ed ? `<p class="row wrap" style="gap:6px">${x.status === 'ativa' ? '<button type="button" class="btn" data-fc="recall-sync">🔎 Procurar carros de novo</button>' : ''}<button type="button" class="btn" data-fc="recall-edit">✏️ Editar campanha</button>
        <select data-fc-recall-add>${plateOpts(list)}</select><button type="button" class="btn" data-fc="recall-add">➕ Incluir carro</button></p>` : ''}</div>`;
    box.scrollIntoView({ block: 'nearest' });
  }

  // ===================================================================== aba 🔰 Garantias
  async function garantiaPane() {
    const el = $('#frGarantia');
    el.innerHTML = `<div class="rep-filters"><label>Mostrar <select id="fcWarSt"><option value="vigentes">Vigentes</option><option value="vencidas">Vencidas</option><option value="canceladas">Canceladas</option><option value="todas">Todas</option></select></label></div><div id="fcWarBody"><p class="muted">Carregando…</p></div>`;
    $('#fcWarSt').onchange = loadWar; loadWar();
  }
  async function loadWar() {
    let r; try { r = await api(`/api/frota/garantias?status=${$('#fcWarSt').value}`); } catch (err) { $('#fcWarBody').innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    $('#fcWarBody').innerHTML = `<div class="pt-cards">${card(r.summary.vigentes, 'Garantias vigentes')}${card(r.alerts_total ?? r.alerts.length, 'Defeitos que voltaram (decidir)', true)}${card(r.claims_open.length, 'Acionadas aguardando a oficina', true)}</div>
      ${r.alerts.length ? `<h4 class="dash-h">⚠️ Defeito que voltou dentro da garantia</h4><table class="table com-table"><tr><th>OS nova</th><th>Garantia</th><th>Por quê</th>${r.can_edit ? '<th></th>' : ''}</tr>${r.alerts.map((a) => `<tr><td><button type="button" class="link" data-fc-os="${a.work_order_id}">${esc(a.os_code)}</button> · ${vehLink(a.vehicle_id, a.plate)}<br><small class="muted">${esc(a.problem)}</small></td>
        <td>${esc(a.warranty.description)}<br><small class="muted">${esc(a.warranty.os_code || '')} · ${esc(a.warranty.supplier_name || '')} · ${esc(a.warranty.validity_label)}</small></td><td><small>${esc(a.reason)}</small></td>
        ${r.can_edit ? `<td><button type="button" class="link" data-fc-claim="acionar" data-w="${a.warranty.id}" data-os="${a.work_order_id}">acionar garantia</button> · <button type="button" class="link" data-fc-claim="descartar" data-w="${a.warranty.id}" data-os="${a.work_order_id}">não é o mesmo defeito</button></td>` : ''}</tr>`).join('')}</table>${r.alerts_cortada ? `<p class="muted small-note" data-fc-alertas-corte>Mostrando ${r.alerts.length} de ${r.alerts_total} defeitos que voltaram. Decida os desta lista para os demais aparecerem.</p>` : ''}` : ''}
      ${r.claims_open.length ? `<h4 class="dash-h">Acionadas, aguardando a oficina</h4><table class="table com-table"><tr><th>OS</th><th>Garantia</th><th>Oficina</th>${r.can_edit ? '<th></th>' : ''}</tr>${r.claims_open.map((c) => `<tr><td><button type="button" class="link" data-fc-os="${c.work_order_id}">${esc(c.os_code)}</button> · ${esc(c.plate)}</td><td>${esc(c.description)}</td><td>${esc(c.supplier_name || '—')}</td>
        ${r.can_edit ? `<td><button type="button" class="link" data-fc-decide="aceita" data-id="${c.id}">aceita</button> · <button type="button" class="link" data-fc-decide="recusada" data-id="${c.id}">recusada</button></td>` : ''}</tr>`).join('')}</table>` : ''}
      <h4 class="dash-h">Garantias</h4>${window.avisoTetoHtml?.(r, 'garantias', 'Aparecem as de início mais recente. As demais estão na ficha de cada carro. O número de vigentes do alto conta só as que entraram nesta lista.') || ''}${r.list.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Carro</th><th>Peça / serviço</th><th>OS</th><th>Validade</th><th>Acionamentos</th></tr>${r.list.map((x) => `<tr><td>${vehLink(x.vehicle_id, x.plate)}</td><td>${esc(x.description)}<br><small class="muted">${esc(x.kind_label)} · ${esc(x.category_label)}${x.supplier_name ? ` · ${esc(x.supplier_name)}` : ''}</small></td>
        <td>${x.work_order_id ? `<button type="button" class="link" data-fc-os="${x.work_order_id}">${esc(x.os_code)}</button>` : '—'}</td><td>${esc(x.validity_label)}</td><td><small>${x.claims.map((c) => `${esc(c.os_code)}: ${esc(c.status_label)}`).join('<br>') || '—'}</small></td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhuma.</p>'}
      <p class="muted small-note">A garantia é registrada na OS concluída (🔧 Ordens de serviço › abrir a OS › 🔰 Garantia), com o prazo que a oficina ou o fabricante deu. Quando o mesmo carro tem outra OS em aberto dentro da validade e o problema bate (mesmo sistema ou mesma peça), o alerta aparece aqui, na OS e nas pendências do carro.</p>`;
  }
  async function claimAct(wid, osId, action, after) {
    const note = action === 'descartar' ? await dsPrompt({ titulo: TITULO_DLG, texto: 'Por que não é o mesmo defeito?', rotulo: 'Motivo', obrigatorio: false }) : await dsPrompt({ titulo: TITULO_DLG, texto: 'Observação do acionamento (opcional):', rotulo: 'Observação', obrigatorio: false });
    if (note === null || (action === 'descartar' && !note)) return;
    try { await api(`/api/frota/garantias/${wid}/acionamento`, { method: 'POST', body: { work_order_id: osId, action, note } }); toast('Salvo'); after(); window.refreshFrotaBadge?.(); } catch (err) { fail(err); }
  }
  async function decideAct(id, result, after) {
    const note = await dsPrompt({ titulo: TITULO_DLG, texto: result === 'recusada' ? 'Motivo da recusa da oficina:' : 'Observação (opcional):', rotulo: 'Motivo', obrigatorio: false });
    if (note === null || (result === 'recusada' && !note)) return;
    try { await api(`/api/frota/garantias-acionamentos/${id}/resposta`, { method: 'POST', body: { result, note } }); toast('Salvo'); after(); } catch (err) { fail(err); }
  }

  // bloco 🔰 na OS (public/manutencao.js chama window.garantiaOsBox)
  window.garantiaOsBox = async (w, el) => {
    if (!el) return;
    let r; try { r = await api(`/api/frota/garantias-os/${w.id}`); } catch { el.innerHTML = ''; return; }
    const redo = () => window.garantiaOsBox(w, el);
    el.innerHTML = `${r.hits.length ? `<div class="vi-cmp vi-cmp-bad"><b>🔰 Pode estar na garantia:</b><ul>${r.hits.map((h) => `<li>${esc(h.warranty.description)} (${esc(h.warranty.os_code || 'sem OS')}${h.warranty.supplier_name ? `, ${esc(h.warranty.supplier_name)}` : ''}, ${esc(h.warranty.validity_label)}) — <small>${esc(h.reason)}</small>
        ${h.claim ? ` · <b>${esc(h.claim.status_label)}</b>${h.claim.status === 'acionada' && r.can_edit ? ` <button type="button" class="link" data-fc-decide="aceita" data-id="${h.claim.id}">aceita</button> · <button type="button" class="link" data-fc-decide="recusada" data-id="${h.claim.id}">recusada</button>` : ''}`
          : r.can_edit ? ` <button type="button" class="link" data-fc-claim="acionar" data-w="${h.warranty.id}" data-os="${w.id}">acionar garantia</button> · <button type="button" class="link" data-fc-claim="descartar" data-w="${h.warranty.id}" data-os="${w.id}">não é o mesmo defeito</button>` : ''}</li>`).join('')}</ul>${r.hits_cortada ? `<p class="muted small-note">Mostrando ${r.hits.length} de ${r.hits_total} garantias que batem com esta OS.</p>` : ''}</div>` : ''}
      ${r.registered.length || r.status === 'concluida' ? `<h4 class="dash-h">🔰 Garantia desta OS</h4>${r.registered.length ? `<table class="table com-table"><tr><th>Peça / serviço</th><th>Prazo</th><th>Validade</th></tr>${r.registered.map((x) => `<tr><td>${esc(x.description)}<br><small class="muted">${esc(x.category_label)}</small></td><td>${[x.months ? `${x.months} meses` : null, x.km_limit ? km(x.km_limit) : null].filter(Boolean).join(' ou ')}</td><td>${esc(x.validity_label)}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhuma garantia registrada.</p>'}` : ''}
      ${r.status === 'concluida' && r.can_edit ? `<details class="fr-box"><summary>➕ Registrar garantia</summary><form class="pt-new" data-fc-form="warranty"><div class="rep-filters">
        <label>Item da OS <select name="item_id"><option value="">— digitar —</option>${r.items.map((i) => `<option value="${i.id}">${esc(i.description)}</option>`).join('')}</select></label><label>ou descrição <input name="description" /></label>
        <label>Sistema <select name="category">${opt(r.categories, 'outro')}</select></label><label>Meses <input name="months" inputmode="numeric" /></label><label>Km <input name="km_limit" inputmode="numeric" /></label></div>
        <label>Palavras que identificam o defeito (opcional) <input name="keywords" placeholder="ex.: chiado, vibração" /></label>
        <p class="muted small-note">Prazo dado pela oficina/fabricante. Começa na conclusão da OS (data e km). Vale o que vencer primeiro.</p><p><button class="btn primary">Registrar</button></p></form></details>` : ''}`;
    el.onclick = (e) => {
      const c = e.target.closest('[data-fc-claim]'); if (c) return claimAct(c.dataset.w, Number(c.dataset.os), c.dataset.fcClaim, redo);
      const d = e.target.closest('[data-fc-decide]'); if (d) return decideAct(d.dataset.id, d.dataset.fcDecide, redo);
      return undefined;
    };
    el.onsubmit = async (e) => {
      e.preventDefault();
      try { await api('/api/frota/garantias', { method: 'POST', body: { ...form(e.target), work_order_id: w.id } }); toast('🔰 Garantia registrada'); redo(); } catch (err) { fail(err); }
    };
  };

  // ===================================================================== aba 📋 Checklist
  async function checklistPane() {
    const el = $('#frChecklist');
    el.innerHTML = '<p class="muted">Carregando…</p>';
    let ck; let pend;
    try { [ck, pend] = await Promise.all([api('/api/frota/checklist'), api('/api/frota/checklist/pendentes')]); } catch (err) { el.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    g.ck = ck;
    el.innerHTML = `<h4 class="dash-h">📲 Checklists de retirada enviados pelos motoristas (aguardando conferência)</h4>
      ${pend.list.length ? `<table class="table com-table"><tr><th>Quando</th><th>Carro</th><th>Motorista</th><th>Km / combustível</th><th>Checklist</th><th></th></tr>${pend.list.map((x) => `<tr><td>${dsDateTime(x.created_at * 1000)}</td><td>${vehLink(x.vehicle_id, x.plate)}<br><small class="muted">${esc(x.car)}</small></td>
        <td>${esc(x.driver_name || '—')}${x.client ? `<br><small class="muted">${esc(x.client)}</small>` : ''}</td><td>${km(x.km)} · ${esc(x.fuel_label || '—')}</td><td>${x.problems ? `<span class="fr-al fr-al-soon">${x.problems} observação(ões)</span>` : 'Tudo OK'} · ${x.photos} foto(s)</td>
        <td><button type="button" class="btn" data-fc-insp="${x.id}">Conferir</button></td></tr>`).join('')}</table>` : '<p class="muted">Nenhum checklist aguardando.</p>'}
      <p class="muted small-note">O motorista autorizado marca o checklist e tira as fotos pelo celular (site › Minha conta › 🪪 Motorista). Isso grava uma vistoria de saída "aguardando conferência": não muda o km do carro nem fecha nada. Ao conferir, o km passa a valer; "com divergência" registra o que não bateu.</p>
      <h4 class="dash-h">📋 Checklist de vistoria da empresa</h4>
      ${ck.custom ? '' : '<p class="muted small-note">A empresa usa o checklist padrão. Ao salvar, ele vira o modelo inicial (as vistorias já feitas continuam iguais).</p>'}
      <form data-fc-form="checklist"><table class="table com-table" id="fcCkTable"><tr><th>Item</th><th>Ativo</th><th>Obrigatório</th><th>Motorista vê</th><th></th></tr>${ck.items.map(ckRow).join('')}</table>
      ${ck.can_config ? '<p class="row wrap" style="gap:6px"><button type="button" class="btn" data-fc="ck-add">➕ Item</button> <button class="btn primary">💾 Salvar checklist</button></p>' : '<p class="muted small-note">Só quem tem a permissão "configurar o checklist de vistoria" altera.</p>'}</form>
      <p class="muted small-note">Item retirado fica inativo (não aparece em vistoria nova; as antigas continuam com ele). Cada vistoria guarda o nome do item no momento.</p>`;
    if (!ck.can_config) $$('#fcCkTable input').forEach((i) => { i.disabled = true; });
    window.vi184Checklist?.(el); // 184: texto da assinatura e rascunhos de cobrança de avaria (public/vistoria-184.js)
  }
  const ckRow = (i = {}) => `<tr data-k="${esc(i.k || '')}"><td><input name="label" value="${esc(i.label || '')}" maxlength="120" /></td><td><input type="checkbox" name="active" ${i.active !== false ? 'checked' : ''} /></td>
    <td><input type="checkbox" name="required" ${i.required ? 'checked' : ''} /></td><td><input type="checkbox" name="for_driver" ${i.for_driver !== false ? 'checked' : ''} /></td><td><button type="button" class="link" data-fc="ck-up">↑</button> <button type="button" class="link" data-fc="ck-down">↓</button></td></tr>`;

  // conferência na tela da vistoria (app.js chama window.fcVistoriaReview)
  window.fcVistoriaReview = (x, el, ed, done) => {
    if (!el || x.source !== 'motorista') return;
    el.innerHTML = `<p class="fr-al ${x.review_status === 'pendente' ? 'fr-al-soon' : x.review_status === 'divergente' ? 'fr-al-late' : 'fr-al-info'}">📲 Enviada pelo motorista ${esc(x.customer_name || '')} no portal · ${esc(x.review_label || '')}${x.reviewed_by_name ? ` por ${esc(x.reviewed_by_name)}` : ''}${x.review_note ? `: ${esc(x.review_note)}` : ''}</p>
      ${ed && x.review_status === 'pendente' ? '<p class="fr-actions"><button type="button" class="btn primary" data-fc-rev="conferida">✅ Conferida (km passa a valer)</button> <button type="button" class="btn" data-fc-rev="divergente">⚠️ Com divergência</button></p>' : ''}`;
    el.onclick = async (e) => {
      const b = e.target.closest('[data-fc-rev]'); if (!b) return;
      const result = b.dataset.fcRev; let note = '';
      if (result === 'divergente') { note = await dsPrompt({ titulo: TITULO_DLG, texto: 'O que divergiu (vai ficar registrado)?', rotulo: 'O que divergiu' }) || ''; if (!note) return; }
      try { done(await api(`/api/frota/vistorias/${x.id}/conferir`, { method: 'POST', body: { result, note } })); toast('Vistoria conferida'); window.refreshFrotaBadge?.(); } catch (err) { fail(err); }
    };
  };

  // ===================================================================== blocos no detalhe do veículo
  window.fcVehicleBox = async (v, el) => {
    if (!el) return;
    try { await pmeta(); } catch { return; }
    el.innerHTML = `<h4 class="dash-h">🛞 Pneus</h4><div data-fc-vtires><p class="muted">Carregando…</p></div><h4 class="dash-h">📢 Recall</h4><div data-fc-vrecall></div><div data-fc-vwar></div>`;
    el.dataset.vid = v.id;
    loadVehTires(el, v.id);
    api(`/api/frota/veiculos/${v.id}/recalls`).then((r) => {
      $('[data-fc-vrecall]', el).innerHTML = r.list.length ? `<table class="table com-table"><tr><th>Campanha</th><th>Situação</th></tr>${r.list.map((x) => `<tr><td><button type="button" class="link" data-fc-recall-open="${x.recall_id}">${esc(x.title)}</button>${x.campaign_code ? ` <small class="muted">${esc(x.campaign_code)}</small>` : ''}</td><td>${esc(x.status_label)}${x.done_date ? ` ${brDate(x.done_date)}` : x.scheduled_date && x.status === 'agendado' ? ` ${brDate(x.scheduled_date)}` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhum recall para este carro.</p>';
    }).catch(() => {});
    api(`/api/frota/garantias?status=vigentes&vehicle_id=${v.id}`).then((r) => {
      $('[data-fc-vwar]', el).innerHTML = `<h4 class="dash-h">🔰 Garantias vigentes</h4>${r.list.length ? `<table class="table com-table"><tr><th>Peça / serviço</th><th>OS</th><th>Validade</th></tr>${r.list.map((x) => `<tr><td>${esc(x.description)}</td><td>${esc(x.os_code || '—')}</td><td>${esc(x.validity_label)}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhuma garantia vigente.</p>'}`;
    }).catch(() => {}); // sem manutencao.ver: não mostra
  };
  async function loadVehTires(el, id) {
    const box = $('[data-fc-vtires]', el);
    try {
      const r = await api(`/api/frota/veiculos/${id}/pneus`);
      const mounted = r.slots.filter((s) => s.tire);
      box.innerHTML = `<table class="table com-table"><tr><th>Posição</th><th>Pneu</th><th>Km</th><th>Sulco</th></tr>${r.slots.filter((s) => s.tire || !['tei', 'tdi'].includes(s.position)).map((s) => `<tr><td>${esc(s.label)}</td>
        <td>${s.tire ? `<button type="button" class="link" data-fc-tire-open="${s.tire.id}">${esc(s.tire.code)}</button> <small class="muted">${esc([s.tire.brand, s.tire.size].filter(Boolean).join(' '))}</small>` : '<span class="muted">vazio</span>'}</td>
        <td>${s.tire ? km(s.tire.km) : ''}</td><td>${s.tire ? `<span class="${lvl[s.tire.level]}">${mmF(s.tire.last_tread_mm)}</span>` : ''}</td></tr>`).join('')}</table>
        ${r.can_edit && mounted.length > 1 ? `<details class="fr-box"><summary>🔄 Rodízio</summary><form class="pt-new" data-fc-form="rotate" data-vid="${id}"><div class="rep-filters">${mounted.map((s) => `<label>${esc(s.tire.code)} (${esc(s.label)}) → <select name="t${s.tire.id}">${opt(g.pm.positions, s.position)}</select></label>`).join('')}</div>
          <div class="rep-filters"><label>Km do carro <input name="km" inputmode="numeric" placeholder="${r.vehicle.km ?? ''}" /></label><label>Data <input type="date" name="date" value="${today()}" /></label></div><p><button class="btn primary">Registrar rodízio</button></p></form></details>` : ''}
        <p class="muted small-note">Cadastre, monte e meça os pneus na aba 🛞 Pneus.</p>`;
    } catch (err) { box.innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
  }

  // ===================================================================== eventos
  const goTab = (pane, fn) => { frPane(pane); return fn(); };
  document.addEventListener('click', async (e) => {
    const t = e.target;
    const veh = t.closest('[data-fc-veh]'); if (veh) return openFrotaVehicle(Number(veh.dataset.fcVeh));
    const os = t.closest('[data-fc-os]'); if (os) { if (window.osOpen) return window.osOpen(Number(os.dataset.fcOs)); frPane('frOS'); window.osOnPane?.(); return undefined; }
    const tr = t.closest('[data-fc-tire]'); if (tr && $('#frPneus').contains(tr)) return openTire(tr.dataset.fcTire);
    const to = t.closest('[data-fc-tire-open]'); if (to) { await goTab('frPneus', pneusPane); return openTire(to.dataset.fcTireOpen); }
    const ro = t.closest('[data-fc-recall-open]'); if (ro) { await goTab('frRecall', recallPane); return openRecall(ro.dataset.fcRecallOpen); }
    const rr = t.closest('[data-fc-recall]'); if (rr && $('#frRecall').contains(rr)) return openRecall(rr.dataset.fcRecall);
    const ins = t.closest('[data-fc-insp]'); if (ins) return openVistoria(Number(ins.dataset.fcInsp));
    const cl = t.closest('[data-fc-claim]'); if (cl && $('#frGarantia').contains(cl)) return claimAct(cl.dataset.w, Number(cl.dataset.os), cl.dataset.fcClaim, loadWar);
    const dc = t.closest('[data-fc-decide]'); if (dc && $('#frGarantia').contains(dc)) return decideAct(dc.dataset.id, dc.dataset.fcDecide, loadWar);
    const b = t.closest('[data-fc]'); if (!b) return undefined;
    const a = b.dataset.fc;
    try {
      if (a === 'tire-new') return tireForm();
      if (a === 'tire-edit') return tireForm(g.tire);
      if (a === 'close-form') { $('#fcTireForm').innerHTML = ''; return undefined; }
      if (a === 'tire-close') { $('#fcTireDetail').innerHTML = ''; return undefined; }
      if (a === 'recall-new') return recallForm();
      if (a === 'recall-edit') { recallForm(g.recall); $('#fcRecallForm').scrollIntoView({ block: 'nearest' }); return undefined; }
      if (a === 'close-recall-form') { $('#fcRecallForm').innerHTML = ''; return undefined; }
      if (a === 'recall-close') { $('#fcRecallDetail').innerHTML = ''; return undefined; }
      if (a === 'recall-sync') { const r = await api(`/api/frota/recalls/${g.recall.id}/procurar`, { method: 'POST' }); toast(r.added ? `${r.added} carro(s) incluído(s)` : 'Nenhum carro novo'); return openRecall(g.recall.id); }
      if (a === 'recall-add') { const vid = $('[data-fc-recall-add]').value; if (!vid) return dsWarn('Escolha o carro'); await api(`/api/frota/recalls/${g.recall.id}/carros`, { method: 'POST', body: { vehicle_id: Number(vid) } }); toast('Carro incluído'); return openRecall(g.recall.id); }
      if (a === 'ck-add') { $('#fcCkTable tbody').insertAdjacentHTML('beforeend', ckRow({})); return undefined; }
      if (a === 'ck-up' || a === 'ck-down') { const row = b.closest('tr'); const sib = a === 'ck-up' ? row.previousElementSibling : row.nextElementSibling; if (sib && sib.dataset.k !== undefined) { if (a === 'ck-up') sib.before(row); else sib.after(row); } return undefined; }
    } catch (err) { fail(err); }
    return undefined;
  });
  document.addEventListener('submit', async (e) => {
    const f = e.target.closest('[data-fc-form]'); if (!f) return;
    e.preventDefault();
    const kind = f.dataset.fcForm; const body = form(f);
    try {
      if (kind === 'tire') {
        const x = f.dataset.id ? await api(`/api/frota/pneus/${f.dataset.id}`, { method: 'PUT', body }) : await api('/api/frota/pneus', { method: 'POST', body });
        toast('🛞 Pneu salvo'); $('#fcTireForm').innerHTML = ''; plates = null; loadTires(); loadCost(); return openTire(x.id);
      }
      if (kind === 'tire-act') { await api(`/api/frota/pneus/${g.tire.id}/${f.dataset.act}`, { method: 'POST', body }); toast('Salvo'); loadTires(); loadCost(); window.refreshFrotaBadge?.(); return openTire(g.tire.id); }
      if (kind === 'rotate') {
        const moves = Object.entries(body).filter(([k]) => /^t\d+$/.test(k)).map(([k, position]) => ({ tire_id: Number(k.slice(1)), position }));
        await api(`/api/frota/veiculos/${f.dataset.vid}/pneus/rodizio`, { method: 'POST', body: { moves, km: body.km, date: body.date } });
        toast('🔄 Rodízio registrado'); return loadVehTires(f.closest('[data-fr-cuidados]') || document, f.dataset.vid);
      }
      if (kind === 'recall') {
        const x = f.dataset.id ? await api(`/api/frota/recalls/${f.dataset.id}`, { method: 'PUT', body }) : await api('/api/frota/recalls', { method: 'POST', body });
        toast(`📢 Campanha salva${x.added ? ` · ${x.added} carro(s) incluído(s)` : ''}`); await recallPane(); return openRecall(x.id);
      }
      if (kind === 'recall-car') { await api(`/api/frota/recall-carros/${f.dataset.id}`, { method: 'PUT', body }); toast('Salvo'); window.refreshFrotaBadge?.(); return openRecall(g.recall.id); }
      if (kind === 'checklist') {
        const items = $$('#fcCkTable tr[data-k]').map((tr) => ({ k: tr.dataset.k || undefined, label: $('[name=label]', tr).value, active: $('[name=active]', tr).checked, required: $('[name=required]', tr).checked, for_driver: $('[name=for_driver]', tr).checked })).filter((i) => i.label.trim() || i.k);
        await api('/api/frota/checklist', { method: 'PUT', body: { items } });
        try { vi.meta = null; } catch { /* a tela da vistoria relê o checklist */ }
        toast('📋 Checklist salvo'); return checklistPane();
      }
    } catch (err) { fail(err); }
    return undefined;
  });
  // as abas novas (o app.js troca o painel; aqui carregamos o conteúdo)
  $('#frotaTabs')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-fpane]'); if (!b) return;
    ({ frPneus: pneusPane, frRecall: recallPane, frGarantia: garantiaPane, frChecklist: checklistPane })[b.dataset.fpane]?.();
  });
})();
