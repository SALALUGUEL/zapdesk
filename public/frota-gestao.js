// Frota › 🗓️ Preventiva, 📄 Documentos e chaves, 🏷️ Renovação e venda, e os blocos do detalhe do veículo
// (plano preventivo, documentos, chaves, custo total de propriedade e linha do tempo). Migração 087.
// Usa os utilitários globais de app.js: $, $$, api, esc, toast, frPane, openFrotaVehicle.
// Documentação: docs/FROTA.md › "Preventiva, documentos, chaves e linha do tempo" e "TCO, renovação e venda do carro".
(() => {
  // 134: diálogos do padrão SAL (public/ds.js) no lugar de alert/confirm/prompt do navegador
  const dsSure = (texto) => dsConfirm({ titulo: 'Confirmar', texto, confirmar: 'Confirmar' });
  const TITULO_DLG = 'Informe'; // título dos diálogos deste módulo (dsPrompt/dsConfirm direto, 148)
  const dsFail = (m) => dsToast(String(m ?? ''), 'danger');
  const dsWarn = (m) => dsToast(String(m ?? ''), 'warn');
  const g = { meta: null, vmeta: null, plans: null, editingPlan: null, disposal: null };
  const brl = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const km = (n) => (n == null ? '—' : `${Number(n).toLocaleString('pt-BR')} km`);
  const opt = (obj, cur) => Object.entries(obj).map(([k, v]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const card = (n, label, alert) => `<div class="pt-card ${alert && n ? 'pt-card-late' : ''}" style="cursor:default"><b>${n}</b><span>${label}</span></div>`;
  const lvl = { vencido: 'fr-al fr-al-late', proximo: 'fr-al fr-al-soon', ok: 'fr-al fr-al-info', sem_base: 'fr-al fr-al-info' };
  const reais = (c) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));
  const toCents = (s) => { const t = String(s || '').replace(/[R$\s]/g, ''); const n = t.includes(',') ? Number(t.replace(/\./g, '').replace(',', '.')) : Number(t); return Number.isFinite(n) ? Math.round(n * 100) : 0; };
  const form = (f) => Object.fromEntries(new FormData(f));
  const fail = (err) => dsFail(err.message);
  const vehLink = (id, plate) => `<button type="button" class="link" data-fg-veh="${id}">${esc(plate)}</button>`;

  async function meta() {
    if (!g.meta) g.meta = await api('/api/frota/gestao/meta');
    if (!g.vmeta) g.vmeta = await api('/api/frota/venda/meta');
    return g.meta;
  }

  // ===================================================================== aba 🗓️ Preventiva
  async function prevPane() {
    const el = $('#frPrev');
    try { await meta(); } catch (err) { el.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    el.innerHTML = `<div class="pt-cards" id="fgPrevCards"></div>
      <div class="rep-filters"><label>Próximos <select id="fgPrevDays"><option value="30">30 dias</option><option value="60" selected>60 dias</option><option value="90">90 dias</option><option value="180">6 meses</option></select></label>
        <label>Situação <select id="fgPrevLevel"><option value="">Todas</option>${opt(g.meta.pm_levels)}</select></label></div>
      <div id="fgPrevList"><p class="muted">Carregando…</p></div>
      <h4 class="dash-h">📋 Planos de manutenção por modelo</h4>
      ${g.meta.can_edit ? '<p><button type="button" class="btn primary" data-fg="plan-new">➕ Novo plano</button></p>' : ''}
      <div id="fgPlanForm"></div><div id="fgPlans"></div>
      <p class="muted small-note">Cadastre os itens do <b>manual do fabricante</b> de cada modelo (troca de óleo, filtros, correia, velas, fluido de freio, rodízio de pneus…) com o intervalo em km e/ou meses. O plano vale para os carros daquele modelo (marca + parte do nome do modelo e, se quiser, a categoria) ou para os carros escolhidos no detalhe do veículo. A <b>data prevista</b> usa o km médio do carro nos últimos 180 dias. Sem o último registro de um item, ele aparece como "sem registro anterior": registre o último feito para o sistema começar a contar.</p>`;
    $('#fgPrevDays').onchange = loadAgenda; $('#fgPrevLevel').onchange = loadAgenda;
    loadAgenda(); loadPlans();
  }
  window.fgPrevPane = prevPane;

  async function loadAgenda() {
    try {
      const a = await api(`/api/frota/preventiva/agenda?days=${$('#fgPrevDays').value}&level=${$('#fgPrevLevel').value}`);
      $('#fgPrevCards').innerHTML = card(a.summary.vencidos, 'Vencidos', true) + card(a.summary.chegando, 'Chegando', true) + card(a.summary.previstos, 'Previstos no período') + card(a.summary.sem_base, 'Itens sem registro anterior') + card(a.summary.sem_plano, 'Carros sem plano', true);
      $('#fgPrevList').innerHTML = a.list.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Carro</th><th>Item</th><th>Último</th><th>Vence</th><th>Previsto</th><th>Situação</th><th></th></tr>${a.list.map((i) => `
        <tr><td>${vehLink(i.vehicle_id, i.plate)}<br><small class="muted">${esc([i.brand, i.model].filter(Boolean).join(' '))} · ${km(i.km)}</small></td><td>${esc(i.name)}<br><small class="muted">${esc(i.plan)}</small></td>
        <td>${i.last ? `${brDate(i.last.date)}<br><small class="muted">${km(i.last.km)}</small>` : '—'}</td>
        <td>${i.due_km != null ? km(i.due_km) : ''}${i.due_date ? `<br><small>${brDate(i.due_date)}</small>` : ''}</td>
        <td>${brDate(i.predicted_date)}${i.scheduled ? `<br><small>📅 agendado ${brDate(i.scheduled.date)}</small>` : ''}</td>
        <td><span class="${lvl[i.level]}">${esc(i.level_label)}</span></td>
        <td>${g.meta.can_edit ? `<button type="button" class="link" data-fg-open-prev="${i.vehicle_id}">abrir carro</button>` : ''}</td></tr>`).join('')}</table></div>` : '<p class="muted">Nada vencendo nem previsto no período.</p>';
    } catch (err) { $('#fgPrevList').innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
  }

  async function loadPlans() {
    try {
      g.plans = await api('/api/frota/preventiva/planos');
      $('#fgPlans').innerHTML = (g.plans.list.length ? g.plans.list.map((p) => `<details class="fr-box"><summary><b>${esc(p.name)}</b> ${p.active ? '' : '<small class="muted">(inativo)</small>'} <small class="muted">${esc([p.brand, p.model, p.category].filter(Boolean).join(' · ') || 'só carros escolhidos')} · ${p.vehicles.length} carro(s)</small></summary>
          <table class="table com-table"><tr><th>Item</th><th>Tipo</th><th>A cada</th></tr>${p.items.filter((i) => i.active).map((i) => `<tr><td>${esc(i.name)}</td><td>${esc(i.kind_label)}</td><td>${[i.every_km ? km(i.every_km) : null, i.every_months ? `${i.every_months} meses` : null].filter(Boolean).join(' ou ')}</td></tr>`).join('')}</table>
          <p class="small-note">${p.vehicles.map((v) => `${vehLink(v.id, v.plate)}${v.explicit ? '*' : ''}`).join(' ') || '<span class="muted">Nenhum carro.</span>'}</p>
          ${g.meta.can_edit ? `<p><button type="button" class="btn" data-fg-plan-edit="${p.id}">✏️ Editar plano</button></p>` : ''}</details>`).join('') : '<p class="muted">Nenhum plano cadastrado.</p>')
        + (g.plans.sem_plano.length ? `<p class="small-note"><b>Carros sem plano (${g.plans.sem_plano.length}):</b> ${g.plans.sem_plano.map((v) => vehLink(v.id, v.plate)).join(' ')}</p>` : '');
    } catch (err) { $('#fgPlans').innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
  }

  const itemRow = (i = {}) => `<div class="rep-filters" data-fg-item="${i.id || ''}">
      <label>Item <input name="name" value="${esc(i.name || '')}" placeholder="Troca de óleo e filtro" /></label>
      <label>Tipo <select name="kind">${opt(g.meta.pm_kinds, i.kind || 'preventiva')}</select></label>
      <label>A cada (km) <input name="every_km" inputmode="numeric" value="${i.every_km ?? ''}" /></label>
      <label>ou (meses) <input name="every_months" inputmode="numeric" value="${i.every_months ?? ''}" /></label>
      <button type="button" class="link" data-fg="item-del">retirar</button></div>`;
  function planForm(p = null) {
    g.editingPlan = p;
    $('#fgPlanForm').innerHTML = `<form class="pt-new fr-form" data-fg-form="plan">
      <div class="rep-filters"><label>Nome do plano <input name="name" value="${esc(p?.name || '')}" placeholder="Fiat Argo 1.0" required /></label>
        <label>Marca <input name="brand" value="${esc(p?.brand || '')}" /></label><label>Modelo (parte do nome) <input name="model" value="${esc(p?.model || '')}" /></label>
        <label>Categoria <input name="category" value="${esc(p?.category || '')}" /></label>
        ${p ? `<label class="bc-radio"><input type="checkbox" name="active" ${p.active ? 'checked' : ''} /> Ativo</label>` : ''}</div>
      <div data-fg-items>${(p?.items.filter((i) => i.active) || [{}]).map(itemRow).join('')}</div>
      <p><button type="button" class="btn" data-fg="item-add">➕ Item</button> <button class="btn primary">Salvar plano</button> <button type="button" class="link" data-fg="plan-cancel">cancelar</button></p></form>`;
  }

  // ===================================================================== aba 📄 Documentos e chaves
  async function docsPane() {
    const el = $('#frDocs');
    try { await meta(); } catch (err) { el.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    el.innerHTML = '<div id="fgReviewList"></div><div id="fgPolCheck" class="f156"></div><div class="pt-cards" id="fgDocCards"></div><h4 class="dash-h">📄 Documentos vencendo (60 dias) ou vencidos</h4><div id="fgDocList"><p class="muted">Carregando…</p></div><h4 class="dash-h">🗝️ Chaves fora do quadro</h4><div id="fgKeyList"></div><p class="muted small-note">Os documentos e as chaves de cada carro ficam no detalhe do veículo. CRLV, IPVA e seguro lançados aqui atualizam os vencimentos do carro (o sistema não consulta o Detran nem a Sefaz: as datas são as do documento). Seguro, IPVA e licenciamento com valor são <b>custo do carro</b>: entram na Rentabilidade, no TCO e na Precificação rateados pela vigência (apólice anual ÷ 12 por mês; IPVA e licenciamento nos 12 meses do exercício).</p>';
    loadReviewList();
    loadPolicyCheck();
    try {
      const [d, k] = await Promise.all([api('/api/frota/documentos?days=60'), api('/api/frota/chaves')]);
      $('#fgDocCards').innerHTML = card(d.summary.vencidos, 'Documentos vencidos', true) + card(d.summary.vencendo, 'Vencendo em 60 dias') + card(d.summary.sem_data, 'Carros sem data de IPVA/CRLV/seguro', true)
        + card(k.summary.retiradas, 'Chaves retiradas') + card(k.summary.atrasadas, 'Chaves atrasadas', true) + card(k.summary.extraviadas, 'Chaves extraviadas', true);
      $('#fgDocList').innerHTML = (d.list.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Carro</th><th>Documento</th><th>Vencimento</th><th>Origem</th></tr>${d.list.map((x) => `
        <tr><td>${vehLink(x.vehicle_id, x.plate)}</td><td>${esc(x.kind_label)}${x.number ? ` <small class="muted">${esc(x.number)}</small>` : ''}</td><td><span class="fr-al ${x.days_left < 0 ? 'fr-al-late' : 'fr-al-soon'}">${brDate(x.due_date)} (${x.days_left < 0 ? `venceu há ${-x.days_left} dia(s)` : `${x.days_left} dia(s)`})</span></td><td>${x.source === 'cadastro' ? 'cadastro do carro' : x.has_file ? '📎 documento' : 'documento'}</td></tr>`).join('')}</table></div>` : '<p class="muted">Nada vencendo.</p>')
        + (d.missing.length ? `<details class="fr-box"><summary>Carros sem data (${d.missing.length})</summary><ul class="fr-links">${d.missing.map((x) => `<li>${vehLink(x.vehicle_id, x.plate)}: falta ${esc(x.faltando.join(', '))}</li>`).join('')}</ul></details>` : '');
      const out = k.list.filter((x) => x.status !== 'no_quadro');
      $('#fgKeyList').innerHTML = out.length ? `<table class="table com-table"><tr><th>Carro</th><th>Chave</th><th>Situação</th><th>Com quem</th><th>Volta</th></tr>${out.map((x) => `<tr><td>${vehLink(x.vehicle_id, x.plate)}</td><td>${esc(x.label)}${x.hook ? ` <small class="muted">gancho ${esc(x.hook)}</small>` : ''}</td><td>${esc(x.status_label)}</td><td>${esc(x.holder_name || '—')}</td><td>${x.late ? `<span class="fr-al fr-al-late">${brDate(x.expected_back)}</span>` : brDate(x.expected_back)}</td></tr>`).join('')}</table>` : '<p class="muted">Todas as chaves cadastradas estão no quadro.</p>';
    } catch (err) { $('#fgDocList').innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
  }

  // ===================================================================== aba 🏷️ Renovação e venda
  async function vendaPane() {
    const el = $('#frVenda');
    try { await meta(); } catch (err) { el.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const vm = g.vmeta;
    el.innerHTML = `<div id="fgDispDetail"></div>
      <h4 class="dash-h">🏷️ Desmobilização e venda em andamento</h4>
      ${vm.can_edit ? '<details class="fr-box"><summary>➕ Iniciar venda ou baixa de um carro</summary><form class="pt-new fr-form" data-fg-form="disp-new"><div class="rep-filters"><label>Carro <select name="vehicle_id" id="fgDispVeh"><option value="">Carregando…</option></select></label><label>Tipo <select name="reason">' + opt(vm.reasons, 'venda') + '</select></label><label>Preço pedido (R$) <input name="asking" inputmode="decimal" /></label></div><label>Por que sai da frota <input name="motive" placeholder="Idade, km, custo de manutenção, perda total…" /></label><p><button class="btn primary">Iniciar</button></p></form></details>' : ''}
      <div id="fgDispList"><p class="muted">Carregando…</p></div>
      ${vm.can_money ? '<h4 class="dash-h">♻️ Renovação da frota</h4><div id="fgRenewal"><p class="muted">Carregando…</p></div>' : ''}
      ${vm.can_sell ? `<details class="fr-box"><summary>⚙️ Política de renovação (opcional)</summary><form class="pt-new fr-form" data-fg-form="policy"><div class="rep-filters">
        <label>Idade máxima (meses) <input name="max_months" inputmode="numeric" value="${vm.policy.max_months ?? ''}" /></label>
        <label>Km máximo <input name="max_km" inputmode="numeric" value="${vm.policy.max_km ?? ''}" /></label>
        <label title="Marca o carro quando o custo de operação dos últimos 90 dias passa a média da vida dele nesta porcentagem">Custo recente acima da média (%) <input name="recent_over_avg_pct" inputmode="numeric" value="${vm.policy.recent_over_avg_pct ?? ''}" /></label></div>
        <p class="muted small-note">Vazio = critério não usado. A política é da empresa: o sistema não sugere números.</p><p><button class="btn primary">Salvar política</button></p></form></details><div id="fgSellers"></div>` : ''}`;
    if (vm.can_edit) api('/api/frota/veiculos').then(({ list }) => { const s = $('#fgDispVeh'); if (s) s.innerHTML = '<option value="">Escolha…</option>' + list.filter((v) => !['vendido', 'inativo'].includes(v.status)).map((v) => `<option value="${v.id}">${esc(v.plate)} · ${esc([v.brand, v.model, v.year].filter(Boolean).join(' '))}</option>`).join(''); }).catch(() => {});
    loadDisposals();
    if (vm.can_money) loadRenewal();
    if (vm.can_sell) loadSellers();
  }

  async function loadDisposals() {
    try {
      const { list } = await api('/api/frota/desmobilizacao?status=abertas');
      $('#fgDispList').innerHTML = list.length ? `<table class="table com-table"><tr><th>Carro</th><th>Tipo</th><th>Situação</th><th>Pedido</th><th>Melhor proposta</th></tr>${list.map((d) => `
        <tr class="fr-row" data-fg-disp="${d.id}"><td><b>${esc(d.plate)}</b> <small class="muted">${esc([d.brand, d.model, d.year].filter(Boolean).join(' '))}</small></td><td>${esc(d.reason_label)}</td><td>${esc(d.status_label)}${d.offers_open ? ` <small>(${d.offers_open} proposta(s))</small>` : ''}</td><td>${brl(d.asking_cents)}</td><td>${brl(d.best_offer_cents)}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhuma em andamento.</p>';
    } catch (err) { $('#fgDispList').innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
  }
  async function loadRenewal() {
    try {
      const r = await api('/api/frota/renovacao');
      $('#fgRenewal').innerHTML = `<div class="pt-cards">${card(r.summary?.candidatos || 0, 'Candidatos (pela política e prejuízo)', true)}${card(r.summary?.em_venda || 0, 'Já em venda')}${card(r.summary?.sem_compra || 0, 'Sem data de compra', true)}</div>`
        + (r.list.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Carro</th><th>Idade</th><th>Km</th><th>Custo/mês (vida)</th><th>Custo/mês (90 dias)</th><th>Resultado 6 meses</th><th>Motivos</th></tr>${r.list.map((v) => `
          <tr><td>${vehLink(v.id, v.plate)}<br><small class="muted">${esc([v.brand, v.model, v.year].filter(Boolean).join(' '))}</small></td><td>${v.age_months != null ? `${v.age_months} meses` : '—'}</td><td>${km(v.km)}</td><td>${brl(v.life_operating_month_cents)}</td><td>${brl(v.recent_operating_month_cents)}</td><td>${brl(v.result_180_cents)}</td>
          <td>${v.reasons.map((x) => `<span class="fr-al fr-al-soon">${esc(x)}</span>`).join(' ') || '<span class="muted">—</span>'}${v.disposal ? ' <small>🏷️ em venda</small>' : ''}</td></tr>`).join('')}</table></div>` : '<p class="muted">Sem carros ativos.</p>')
        + '<p class="muted small-note">Custo de operação = custos da 📈 Rentabilidade (manutenção, peças, fornecedores, multas não cobradas, custo fixo, combustível e pedágios). O detalhe de cada carro mostra o custo total de propriedade (com a depreciação, quando o valor de mercado é informado) e o mês de menor custo médio.</p>';
    } catch (err) { $('#fgRenewal').innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
  }
  async function loadSellers() {
    try {
      const users = await api('/api/users');
      $('#fgSellers').innerHTML = `<details class="fr-box"><summary>👤 Quem pode vender/baixar carro</summary><p class="muted small-note">Aceitar proposta, concluir venda ou baixa e mudar a política. Administrador sempre pode; o Lion nunca.</p><p>${users.filter((u) => u.active && u.role !== 'admin').map((u) => { const on = JSON.parse(u.permissions || '[]').includes('frota.vender'); return `<button type="button" class="dept-toggle ${on ? 'on' : ''}" data-fg-seller="${u.id}">${esc(u.name)} ${on ? '✅' : ''}</button>`; }).join(' ') || '<span class="muted">Sem outros usuários.</span>'}</p></details>`;
      g.users = users;
    } catch { $('#fgSellers').innerHTML = ''; }
  }

  async function openDisposal(id) {
    try { g.disposal = await api(`/api/frota/desmobilizacao/${id}`); } catch (err) { return fail(err); }
    renderDisposal();
  }
  function renderDisposal() {
    const d = g.disposal; const box = $('#fgDispDetail'); if (!box) return;
    const open = ['planejada', 'anunciada', 'proposta_aceita'].includes(d.status);
    const accepted = d.offers.find((o) => o.status === 'aceita');
    box.innerHTML = `<div class="fr-box" style="border:1px solid var(--line,#ccc);padding:8px;border-radius:8px">
      <p><button type="button" class="link" data-fg="disp-close">✕ fechar</button></p>
      <h3 style="margin:4px 0">🏷️ ${esc(d.plate)} · ${esc(d.reason_label)} <span class="fr-st">${esc(d.status_label)}</span></h3>
      <p class="small-note">${esc([d.vehicle.brand, d.vehicle.model, d.vehicle.version, d.vehicle.year].filter(Boolean).join(' '))} · ${km(d.vehicle.km)}${d.motive ? ` · ${esc(d.motive)}` : ''}${d.vehicle.market_cents ? ` · valor de mercado informado ${brl(d.vehicle.market_cents)} (${esc(d.vehicle.market_source || '')}, ${brDate(d.vehicle.market_date)})` : ''}</p>
      ${d.status === 'concluida' ? `<p>🏁 Concluída em ${brDate(d.done_date)} · ${brl(d.done_cents)}${d.buyer_name ? ` · ${esc(d.buyer_name)}` : ''}</p>` : ''}
      ${d.reason === 'venda' && d.can_edit && ['planejada', 'anunciada'].includes(d.status) ? `<details class="fr-box" ${d.status === 'planejada' ? 'open' : ''}><summary>📣 Anúncio</summary><form class="pt-new fr-form" data-fg-form="announce">
        <div class="rep-filters"><label>Preço pedido (R$) <input name="asking" inputmode="decimal" value="${reais(d.asking_cents)}" /></label><label>Onde foi anunciado <input name="channel" value="${esc(d.channel || '')}" placeholder="Site, OLX, Webmotors, lojistas…" /></label></div>
        <label>Texto <textarea name="listing_text" rows="5">${esc(d.listing_text || '')}</textarea></label>
        <p class="muted small-note">O texto é montado com os dados do carro; revise antes de publicar. O sistema não publica em portais.</p><p><button class="btn primary">${d.status === 'anunciada' ? 'Salvar anúncio' : 'Marcar como anunciado'}</button></p></form></details>` : (d.listing_text ? `<details class="fr-box"><summary>📣 Anúncio</summary><pre style="white-space:pre-wrap">${esc(d.listing_text)}</pre></details>` : '')}
      ${d.reason === 'venda' ? `<h4 class="dash-h">Propostas</h4>${d.offers.length ? `<table class="table com-table"><tr><th>Comprador</th><th>Valor</th><th>Validade</th><th>Situação</th><th></th></tr>${d.offers.map((o) => `
        <tr><td>${esc(o.buyer_name)}${o.buyer_phone ? `<br><small class="muted">${esc(fmtTel(o.buyer_phone))}</small>` : ''}${o.terms ? `<br><small class="muted">${esc(o.terms)}</small>` : ''}</td><td>${brl(o.amount_cents)}</td><td>${brDate(o.valid_until)}${o.expired ? ' <small class="pt-late">vencida</small>' : ''}</td><td>${esc(o.status_label)}${o.decided_by_name ? `<br><small class="muted">${esc(o.decided_by_name)}</small>` : ''}</td>
        <td>${o.status === 'aberta' && ['planejada', 'anunciada'].includes(d.status) ? `${d.can_sell ? `<button type="button" class="link" data-fg-offer="aceitar" data-id="${o.id}" data-cents="${o.amount_cents}">✅ aceitar</button> · ` : ''}${d.can_edit ? `<button type="button" class="link" data-fg-offer="recusar" data-id="${o.id}">recusar</button> · <button type="button" class="link" data-fg-offer="retirada" data-id="${o.id}">retirada</button>` : ''}` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhuma proposta.</p>'}
        ${d.can_edit && ['planejada', 'anunciada'].includes(d.status) ? `<details class="fr-box"><summary>➕ Registrar proposta</summary><form class="pt-new fr-form" data-fg-form="offer"><div class="rep-filters"><label>Comprador <input name="buyer_name" required /></label><label>CPF/CNPJ <input name="buyer_doc" inputmode="numeric" /></label><label>Telefone <input name="buyer_phone" /></label><label>Valor (R$) <input name="amount" inputmode="decimal" required /></label><label>Válida até <input type="date" name="valid_until" /></label></div><label>Condições <input name="terms" placeholder="À vista, troca, financiamento…" /></label><p><button class="btn primary">Registrar</button></p></form></details>` : ''}` : ''}
      ${open && d.can_sell ? `<details class="fr-box"><summary>🏁 Concluir ${d.reason === 'venda' ? 'a venda' : 'a baixa'}</summary><form class="pt-new fr-form" data-fg-form="complete"><div class="rep-filters">
        <label>Data <input type="date" name="date" value="${g.meta.today}" /></label>
        ${d.reason === 'venda' && !accepted ? '<label>Comprador <input name="buyer_name" /></label><label>CPF/CNPJ <input name="buyer_doc" inputmode="numeric" /></label>' : ''}
        <label>${d.reason === 'venda' ? 'Valor da venda' : 'Valor recebido (se houver)'} (R$) <input name="amount" inputmode="decimal" value="${reais(accepted?.amount_cents)}" /></label>
        <label>Km na entrega <input name="km" inputmode="numeric" placeholder="${d.vehicle.km ?? ''}" /></label></div>
        <label>Observação <input name="note" /></label>
        <p class="muted small-note">O carro passa a "${d.reason === 'venda' ? 'Vendido' : 'Inativo'}", as chaves ficam inativas e os agendamentos são cancelados. Nenhum lançamento financeiro, nota fiscal ou comunicação de venda ao Detran é feito pelo sistema.</p>
        <p><button class="btn primary">Concluir</button></p></form></details>` : ''}
      ${open && d.can_edit ? '<p><button type="button" class="link" data-fg="disp-cancel">Cancelar desmobilização</button></p>' : ''}
      <div data-lig-venda></div>
      <details class="fr-box"><summary>Histórico</summary><ul class="fr-links">${d.history.map((h) => `<li>${new Date(h.at * 1000).toLocaleString('pt-BR')} · ${esc(h.text)} <small class="muted">${esc(h.user_name || '')}</small></li>`).join('')}</ul></details></div>`;
    window.ligVendaBox?.(d, $('[data-lig-venda]', box)); // 107: conta a receber da venda no Financeiro (public/ligacoes.js)
    box.scrollIntoView({ block: 'start' });
  }
  const dispAct = async (fn) => { try { g.disposal = await fn(); toast('Salvo'); renderDisposal(); loadDisposals(); } catch (err) { fail(err); } };

  // ===================================================================== blocos no detalhe do veículo
  window.fgVehicleBox = async (v, el) => {
    if (!el) return;
    try { await meta(); } catch { return; }
    const ed = g.meta.can_edit;
    el.innerHTML = `<div data-fg-review></div><h4 class="dash-h">🗓️ Plano preventivo</h4><div data-fg-pm><p class="muted">Carregando…</p></div>
      <h4 class="dash-h">📄 Documentos do carro</h4><div data-fg-docs></div>
      ${ed ? `<details class="fr-box"><summary>➕ Lançar documento</summary><form class="pt-new fr-form" data-fg-form="doc" data-vid="${v.id}"><div class="rep-filters">
        <label>Tipo <select name="kind" data-fg-dockind>${opt(g.meta.doc_kinds, 'crlv')}</select></label><label>Número <input name="number" /></label><label>Emissão <input type="date" name="issued_date" /></label><label>Vencimento <input type="date" name="due_date" /></label><label>Valor (R$) <input name="amount" inputmode="decimal" /></label></div>
        <div class="rep-filters hidden" data-fg-vig><label>Início da vigência <input type="date" name="valid_from" /></label><label>Fim da vigência <input type="date" name="valid_to" /></label></div>
        <div class="rep-filters" data-fg-exer><label>Exercício (ano) <input name="exercise_year" inputmode="numeric" maxlength="4" placeholder="${esc(String(g.meta.today || '').slice(0, 4))}" /></label></div>
        <p class="muted small-note" data-fg-dochint></p>
        <div class="rep-filters"><label>Arquivo (PDF ou imagem, até 10 MB) <input type="file" name="file" accept="application/pdf,image/*" /></label><label>Observação <input name="notes" /></label></div>
        <div data-fg-docpay></div>
        <p class="muted small-note">O documento novo substitui o válido do mesmo tipo (o antigo fica no histórico).</p><p><button class="btn primary">Lançar</button></p></form></details>` : ''}
      <h4 class="dash-h">💰 Seguro e IPVA no custo do carro</h4><div data-fg-cost><p class="muted">Carregando…</p></div>
      <h4 class="dash-h">🗝️ Chaves</h4><div data-fg-keys></div>
      ${ed ? `<details class="fr-box"><summary>➕ Cadastrar chave</summary><form class="pt-new fr-form" data-fg-form="key" data-vid="${v.id}"><div class="rep-filters"><label>Chave <input name="label" placeholder="Principal, Reserva…" required /></label><label>Gancho <input name="hook" /></label><label>Local <input name="location" placeholder="Unidade / cofre" /></label></div><p><button class="btn primary">Cadastrar</button></p></form></details>` : ''}
      ${g.vmeta.can_money ? '<h4 class="dash-h">💰 Custo total de propriedade</h4><div data-fg-tco><p class="muted">Carregando…</p></div>' : ''}
      <h4 class="dash-h">🕓 Linha do tempo</h4><p><button type="button" class="btn" data-fg-tl="${v.id}">Ver tudo o que aconteceu com o carro</button></p><div data-fg-timeline></div>`;
    el.dataset.vid = v.id;
    el.style.minWidth = '0'; // 149: item da grade da aba (ds-tabpanel é grid): tabelas largas rolam dentro do .ds-table-wrap, sem alargar a ficha no celular
    loadVehPm(el, v.id); loadVehDocs(el, v.id); loadVehKeys(el, v.id); loadVehCost(el, v.id);
    const df = $('[data-fg-form="doc"]', el); if (df) docKindUi(df);
    if (g.vmeta.can_money) loadVehTco(el, v);
  };

  // ===================================================================== 149: seguro e IPVA no custo do carro
  const DOC_HINT = {
    seguro: 'Seguro é custo do carro: informe o valor da apólice e o início e o fim da vigência (ex.: apólice anual de R$ 3.600 = R$ 300 por mês na Rentabilidade, no TCO e na Precificação).',
    ipva: 'IPVA é custo do carro: informe o valor e o exercício (ano); o valor é rateado nos 12 meses do ano.',
    crlv: 'Licenciamento com valor vira custo do carro: informe o exercício (ano); sem valor, é só o documento.',
  };
  function docKindUi(f) {
    const k = f.kind.value;
    $('[data-fg-vig]', f).classList.toggle('hidden', k !== 'seguro');
    $('[data-fg-exer]', f).classList.toggle('hidden', !['ipva', 'crlv'].includes(k));
    $('[data-fg-dochint]', f).textContent = DOC_HINT[k] || '';
    const pay = $('[data-fg-docpay]', f);
    if (pay) pay.classList.toggle('hidden', !DOC_HINT[k]);
  }
  const payForm = (prefix = 'pay_') => `<div class="rep-filters"><label>CNPJ de quem recebe <input name="${prefix}doc" inputmode="numeric" autocomplete="off" /></label><label>Nome <input name="${prefix}name" /></label><label>Vencimento da conta <input type="date" name="${prefix}due_date" /></label></div>`;
  const stLabel = (e) => (e.status === 'pago' ? '✅ paga' : e.status === 'aberto' ? 'em aberto' : esc(e.status));

  async function loadVehCost(el, id) {
    const box = $('[data-fg-cost]', el); if (!box) return;
    // o aviso fica logo abaixo do topo da ficha (visível em qualquer aba); sem o topo, no começo do bloco
    const hero = el.closest('#frDetail')?.querySelector('.fr-hero');
    let rv = hero ? hero.parentElement.querySelector('[data-fg-review-top]') : null;
    if (hero && !rv) { hero.insertAdjacentHTML('afterend', '<div data-fg-review-top style="margin-top:var(--s3)"></div>'); rv = hero.parentElement.querySelector('[data-fg-review-top]'); }
    if (!rv) rv = $('[data-fg-review]', el);
    let c;
    try { c = await api(`/api/frota/veiculos/${id}/custo-documentos`); } catch (err) { box.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    el._fgCost = c;
    const pay = $('[data-fg-docpay]', el);
    if (pay && !pay.dataset.ready) {
      pay.dataset.ready = '1';
      pay.innerHTML = c.can_link ? `<label class="bc-radio"><input type="checkbox" name="gen_payable" value="1" /> Gerar a conta a pagar já ligada ao documento e à placa (nasce em aberto no 💰 Financeiro)</label>${payForm()}` : '';
    }
    if (rv) {
      rv.innerHTML = c.review.needed ? `<div class="ds-alert warn" role="status"><div><strong>${esc(c.review.text)}</strong>
        Custo fixo mensal de hoje: ${brl(c.review.fixed_monthly_cents)}. Ele passa a ser só parcela, rastreador e outros; se ainda tiver seguro ou IPVA dentro, corrija em <b>Editar dados do veículo</b> (o sistema não muda o valor sozinho).
        ${c.can_review ? `<p><button type="button" class="btn small" data-fg-review-ok="${id}">✅ Já revisei</button></p>` : ''}</div></div>` : '';
    }
    const docs = c.docs;
    const pols = c.policies || []; // 150: parte do carro nas apólices (divisão automática)
    const dups = c.policy_duplicates || [];
    const per = (d) => (d.from ? `${brDate(d.from)} a ${brDate(d.to)}` : '—');
    const polRows = pols.map((p) => `<tr class="${p.status === 'cancelada' ? 'inactive' : ''}"><td>${p.collective ? `Parte da apólice coletiva Nº ${esc(p.policy_number)}` : `Apólice Nº ${esc(p.policy_number)} (só este carro)`}<br><small class="muted">${esc(p.insurer_name)}${p.status === 'cancelada' ? ' · cancelada' : ''}</small></td>
        <td class="ds-num">${brl(p.cents)}<br><small class="muted">de ${brl(p.premium_cents)}</small></td>
        <td>${brDate(p.from)} a ${brDate(p.to)}<br><small class="muted">${p.days} dia(s) coberto(s) · ${esc(p.mode_label)}</small>${p.flag ? `<br>${dsBadge(p.flag, 'warn')}` : ''}</td>
        <td class="ds-num">${brl(p.monthly_cents)}</td>${c.can_see_fin ? '<td><span class="muted">pagamento pela apólice</span></td>' : ''}${c.can_link ? '<td class="ds-actions"></td>' : ''}</tr>`).join('');
    const polNote = (d) => (d.insurance_policy_id ? `<br>${dsBadge(`Ligado à apólice Nº ${d.insurance_policy_number || d.insurance_policy_id}: não entra no custo (a divisão automática substitui)`, 'info')}${c.can_link_policy ? ` <button type="button" class="link" data-fg-pol-unlink="${d.id}">desligar</button>` : ''}` : '');
    box.innerHTML = `${docs.length || pols.length ? `<div class="ds-table-wrap"><table class="ds-table"><thead><tr><th>Documento</th><th class="ds-num">Valor</th><th>Rateio</th><th class="ds-num">Por mês</th>${c.can_see_fin ? '<th>Pagamentos ligados</th>' : ''}${c.can_link ? '<th class="ds-actions"></th>' : ''}</tr></thead><tbody>${docs.map((d) => `
        <tr class="${d.status === 'ativo' && !d.insurance_policy_id ? '' : 'inactive'}"><td>${esc(d.group_label)}${d.number ? ` <small class="muted">${esc(d.number)}</small>` : ''}${d.status !== 'ativo' ? '<br><small class="muted">substituído (período anterior)</small>' : ''}${polNote(d)}</td>
        <td class="ds-num">${brl(d.amount_cents)}</td>
        <td>${per(d)}<br><small class="muted">${esc(d.basis_label)}</small>${d.flag ? `<br>${dsBadge(d.flag, 'warn')}` : ''}</td>
        <td class="ds-num">${brl(d.monthly_cents)}</td>
        ${c.can_see_fin ? `<td>${d.payments.length ? d.payments.map((e) => `<div>#${e.id} · ${brl(e.amount_cents)} · ${stLabel(e)}${c.can_link && e.source !== 'frota_doc' ? ` <button type="button" class="link" data-fg-unlink="${e.id}" data-doc="${d.id}">desligar</button>` : ''}</div>`).join('') : '<span class="muted">—</span>'}</td>` : ''}
        ${c.can_link ? `<td class="ds-actions">${d.status !== 'cancelado' ? `<details class="fr-box"><summary>➕ Conta a pagar</summary><form class="pt-new fr-form" data-fg-form="docpay" data-doc="${d.id}">${payForm('')}<div class="rep-filters"><label>Valor (R$) <input name="amount" inputmode="decimal" placeholder="${reais(d.amount_cents)}" /></label></div><p class="muted small-note">Vazio = valor do documento. Parcelas: lance uma conta por parcela.</p><p><button class="btn primary">Lançar no Financeiro</button></p></form></details>` : ''}</td>` : ''}</tr>`).join('')}${polRows}</tbody></table></div>
        <p class="small-note">Por mês agora: seguro ${brl(c.monthly_cents.seguro)} · IPVA e licenciamento ${brl(c.monthly_cents.impostos)}.</p>`
      : '<p class="muted">Nenhum seguro, IPVA ou licenciamento com valor lançado. Lance em "➕ Lançar documento" para entrar no custo do carro.</p>'}
      ${dups.length ? dups.map((x) => `<div class="ds-alert warn" role="status"><div><strong>${esc(x.text)}</strong> Documento de seguro${(docs.find((d) => d.id === x.doc_id) || {}).number ? ` nº ${esc(docs.find((d) => d.id === x.doc_id).number)}` : ''} · ${esc(x.reason_label)}. Enquanto não ligar, o carro conta o documento <b>e</b> a parte da apólice.
        ${c.can_link_policy ? `<p><button type="button" class="btn small" data-fg-pol-link="${x.doc_id}" data-policy="${x.policy_id}" data-num="${esc(x.policy_number)}">🔗 Ligar à apólice ${esc(x.policy_number)}</button></p>` : ''}</div></div>`).join('') : ''}
      ${c.suspects.length ? `<div class="ds-alert warn"><div><strong>Possível pagamento de seguro/IPVA sem ligação ao documento</strong> Estas contas a pagar com a placa ainda contam como "fornecedores" na Rentabilidade, além do documento. Se forem o pagamento do documento, ligue para não contar em dobro.
        <ul class="fr-links">${c.suspects.map((e) => `<li>#${e.id} · ${esc(e.description)} · ${brl(e.amount_cents)} · ${stLabel(e)}${c.can_link ? ` <button type="button" class="link" data-fg-link="${e.id}">ligar ao documento</button>` : ''}</li>`).join('')}</ul></div></div>` : ''}
      ${polPayBlock(c)}
      <p class="muted small-note">Regra: seguro e IPVA/licenciamento entram no custo pelos documentos do carro, rateados pela vigência. A conta a pagar ligada ao documento é o pagamento dele e não soma de novo. O custo fixo mensal do carro é só parcela, rastreador e outros. Apólice de 🛡️ Sinistros e seguros: o prêmio é dividido automaticamente entre os carros cobertos, dia a dia; documento de seguro ligado à apólice não soma.</p>`;
  }

  // 156: parcelas do prêmio com a placa deste carro — ligadas à apólice e possíveis (sugestão para a pessoa ligar)
  function polPayBlock(c) {
    const pp = c.policy_payments; if (!pp) return '';
    const linked = pp.linked || []; const sg = pp.suggestions || [];
    return `${sg.length ? sg.map((x) => `<div class="ds-alert warn f156" role="status"><div><strong>${esc(x.text)}</strong> Lançamento #${x.entry.id} · ${esc(x.entry.description)} · ${brl(x.entry.amount_cents)} · ${stLabel(x.entry)} · ${esc(x.reason_label)}. Enquanto não ligar, ele conta como "fornecedores" no custo do carro <b>além</b> da parte da apólice.
        ${pp.can_link ? `<p><button type="button" class="btn small" data-fg-pay-link="${x.entry.id}" data-policy="${x.policy_id}" data-num="${esc(x.policy_number)}">🔗 Ligar à apólice ${esc(x.policy_number)}</button></p>` : ''}</div></div>`).join('') : ''}
      ${linked.length ? `<p class="small-note f156">Parcelas do prêmio lançadas no Financeiro e ligadas à apólice (não entram como fornecedor): ${linked.map((e) => `#${e.id} · ${brl(e.amount_cents)} · apólice Nº ${esc(e.policy_number || e.policy_id)}${pp.can_link ? ` <button type="button" class="link" data-fg-pay-unlink="${e.id}">desligar</button>` : ''}`).join('; ')}</p>` : ''}`;
  }

  async function loadReviewList() {
    const box = $('#fgReviewList'); if (!box) return;
    try {
      const r = await api('/api/frota/custo-fixo/revisar');
      box.innerHTML = r.list.length ? `<div class="ds-alert warn" role="status"><div><strong>${esc(r.text)}</strong> ${r.list.length} carro(s) com custo fixo mensal e documento de seguro/IPVA com valor. Confira se o custo fixo ainda tem seguro ou IPVA dentro (para não contar em dobro) e confirme.</div></div>
        <div class="ds-table-wrap"><table class="ds-table"><thead><tr><th>Carro</th><th class="ds-num">Custo fixo mensal</th><th>Documentos com valor</th><th class="ds-num">Seguro + IPVA por mês</th><th class="ds-actions"></th></tr></thead><tbody>${r.list.map((x) => `
          <tr><td>${vehLink(x.vehicle_id, x.plate)}${x.model ? `<br><small class="muted">${esc(x.model)}</small>` : ''}</td><td class="ds-num">${brl(x.fixed_monthly_cents)}</td><td>${esc(x.docs.join(', '))}</td><td class="ds-num">${brl(x.docs_monthly_cents)}</td>
          <td class="ds-actions">${r.can_review ? `<button type="button" class="btn small" data-fg-review-ok="${x.vehicle_id}" data-from="lista">✅ Já revisei</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '';
    } catch (err) { box.innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
  }

  // 156: lista geral (todos os carros no escopo) — documentos de seguro duplicados com apólice (detecção da 150) e
  // parcelas do prêmio lançadas no Financeiro com a placa que parecem pagamento da apólice. A pessoa liga; nada é automático.
  async function loadPolicyCheck() {
    const box = $('#fgPolCheck'); if (!box) return;
    const [dup, pay] = await Promise.all([api('/api/frota/apolices/duplicados').catch((err) => ({ error: err.message })), api('/api/frota/apolices/pagamentos-sugeridos').catch(() => null)]);
    if (!$('#fgPolCheck')) return;
    g.polCheck = { dup, pay };
    const dupRows = dup.list || [];
    const payRows = pay?.list || [];
    box.innerHTML = `<h4 class="dash-h">🛡️ Seguro: documentos duplicados com apólice${dupRows.length ? ` <span class="ds-badge warn">${dup.docs}</span>` : ''}</h4>
      ${dup.error ? `<p class="muted">${esc(dup.error)}</p>` : dupRows.length ? `<div class="ds-alert warn" role="status"><div><strong>Documentos de seguro que parecem a parte do carro numa apólice coletiva</strong> Enquanto não forem ligados, cada carro conta o documento <b>e</b> a parte da apólice no custo.</div></div>
        <div class="ds-table-wrap"><table class="ds-table fr-mcards"><thead><tr><th>Carro</th><th>Documento de seguro</th><th>Apólice</th><th>Por quê</th>${dup.can_link ? '<th class="ds-actions"><span class="ds-sr">Ações</span></th>' : ''}</tr></thead><tbody>${dupRows.map((x) => `
          <tr><td data-l="Carro">${vehLink(x.vehicle_id, x.plate)}${x.model ? `<br><small class="muted">${esc(x.model)}</small>` : ''}</td>
          <td data-l="Documento">${x.doc_number ? `nº ${esc(x.doc_number)}` : 'sem número'} · ${brl(x.doc_amount_cents)}${x.doc_from ? `<br><small class="muted">${brDate(x.doc_from)} a ${brDate(x.doc_to)}</small>` : ''}</td>
          <td data-l="Apólice">Nº ${esc(x.policy_number)}<br><small class="muted">${esc(x.insurer_name || '')}</small></td>
          <td data-l="Por quê">${esc(x.reason_label)}</td>
          ${dup.can_link ? `<td class="ds-actions"><button type="button" class="btn small" data-fg-gpol-link="${x.doc_id}" data-policy="${x.policy_id}" data-num="${esc(x.policy_number)}" data-plate="${esc(x.plate || '')}">🔗 Ligar à apólice</button></td>` : ''}</tr>`).join('')}</tbody></table></div>`
        : '<p class="muted">Nenhum documento de seguro duplicado com apólice.</p>'}
      ${pay ? `<h4 class="dash-h">💰 Parcelas do prêmio lançadas no Financeiro com a placa${payRows.length ? ` <span class="ds-badge warn">${payRows.length}</span>` : ''}</h4>
        ${payRows.length ? `<div class="ds-alert warn" role="status"><div><strong>Contas a pagar com a placa que parecem parcela do prêmio de uma apólice</strong> Enquanto não forem ligadas, contam como "fornecedores" no custo do carro <b>além</b> da parte dele na apólice (${brl(pay.total_cents)} no total).</div></div>
        <div class="ds-table-wrap"><table class="ds-table fr-mcards"><thead><tr><th>Carro</th><th>Lançamento</th><th class="ds-num">Valor</th><th>Apólice provável</th>${pay.can_link ? '<th class="ds-actions"><span class="ds-sr">Ações</span></th>' : ''}</tr></thead><tbody>${payRows.map((x) => `
          <tr><td data-l="Carro">${vehLink(x.vehicle_id, x.plate)}</td>
          <td data-l="Lançamento">#${x.entry.id} · ${esc(x.entry.description)}<br><small class="muted">${esc(x.entry.name || '')}${x.entry.due_date ? ` · vence ${brDate(x.entry.due_date)}` : ''} · ${stLabel(x.entry)}</small></td>
          <td data-l="Valor" class="ds-num">${brl(x.entry.amount_cents)}</td>
          <td data-l="Apólice">Nº ${esc(x.policy_number)}<br><small class="muted">${esc(x.reason_label)}${x.others.length ? ` · também: ${x.others.map((o) => `Nº ${esc(o.policy_number)}`).join(', ')}` : ''}</small></td>
          ${pay.can_link ? `<td class="ds-actions"><button type="button" class="btn small" data-fg-gpay-link="${x.entry.id}">🔗 Ligar à apólice</button></td>` : ''}</tr>`).join('')}</tbody></table></div>`
        : '<p class="muted">Nenhuma conta a pagar com placa parecendo parcela de apólice.</p>'}` : ''}
      <p class="muted small-note">O sistema só aponta: ligar é decisão de uma pessoa (documento: "Frota: editar"; parcela: "Frota: editar" e "Financeiro: editar"), fica registrado e pode ser desfeito com motivo. Nenhum valor é alterado.</p>`;
  }

  async function loadVehPm(el, id) {
    const box = $('[data-fg-pm]', el); if (!box) return;
    try {
      const r = await api(`/api/frota/veiculos/${id}/preventiva`);
      const ed = g.meta.can_edit;
      box.innerHTML = `${ed ? `<p class="small-note">Plano: <select data-fg-setplan="${id}"><option value="">${r.plan && !r.plan.explicit ? `Pelo modelo (${esc(r.plan.name)})` : 'Pelo modelo'}</option>${r.plans.map((p) => `<option value="${p.id}" ${r.plan?.explicit && r.plan.id === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>${r.km_per_day ? ` · média ${Math.round(r.km_per_day)} km/dia` : ''}</p>` : `<p class="small-note">Plano: ${esc(r.plan?.name || '—')}</p>`}
        ${r.items.length ? `<table class="table com-table"><tr>${ed ? '<th></th>' : ''}<th>Item</th><th>Último</th><th>Vence</th><th>Previsto</th><th>Situação</th>${ed ? '<th></th>' : ''}</tr>${r.items.map((i) => `
          <tr>${ed ? `<td><input type="checkbox" data-fg-pick="${i.item_id}" /></td>` : ''}<td>${esc(i.name)}</td><td>${i.last ? `${brDate(i.last.date)} · ${km(i.last.km)}` : '—'}</td><td>${[i.due_km != null ? km(i.due_km) : null, i.due_date ? brDate(i.due_date) : null].filter(Boolean).join(' ou ') || '—'}</td>
          <td>${brDate(i.predicted_date)}${i.scheduled ? `<br><small>📅 ${brDate(i.scheduled.date)}</small>` : ''}</td><td><span class="${lvl[i.level]}">${esc(g.meta.pm_levels[i.level])}</span></td>
          ${ed ? `<td>${i.scheduled ? '' : `<button type="button" class="link" data-fg-sched="${i.item_id}">agendar</button>`}</td>` : ''}</tr>`).join('')}</table>
          ${ed ? `<details class="fr-box"><summary>✅ Registrar os itens marcados como feitos</summary><form class="pt-new fr-form" data-fg-form="pm-done" data-vid="${id}"><div class="rep-filters">
            <label>Data <input type="date" name="date" value="${g.meta.today}" /></label><label>Km <input name="km" inputmode="numeric" /></label><label>Valor total (R$) <input name="cost" inputmode="decimal" /></label><label>Oficina <input name="supplier_name" /></label></div>
            <p class="muted small-note">Sem custo duplicado: o valor vai no primeiro item marcado. Para registrar um serviço antigo (só para o sistema começar a contar), deixe o valor vazio.</p><p><button class="btn primary">Registrar</button></p></form></details>` : ''}`
        : `<p class="muted">${r.plan ? 'O plano não tem itens.' : 'Sem plano para este modelo. Cadastre em 🗓️ Preventiva ou escolha um plano acima.'}</p>`}`;
    } catch (err) { box.innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
  }
  async function loadVehDocs(el, id) {
    const box = $('[data-fg-docs]', el); if (!box) return;
    try {
      const { list } = await api(`/api/frota/veiculos/${id}/documentos`);
      box.innerHTML = list.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Documento</th><th>Número</th><th>Valor / vigência</th><th>Vencimento</th><th>Situação</th><th></th></tr>${list.map((d) => `
        <tr class="${d.status === 'ativo' ? '' : 'inactive'}"><td>${esc(d.kind_label)}</td><td>${esc(d.number || '—')}</td>
        <td>${d.amount_cents != null ? brl(d.amount_cents) : '—'}${d.cost_from && d.amount_cents ? `<br><small class="muted">${d.exercise_year ? `exercício ${d.exercise_year}` : `${brDate(d.cost_from)} a ${brDate(d.cost_to)}`}${d.monthly_cents ? ` · ${brl(d.monthly_cents)}/mês` : ''}</small>` : ''}</td><td>${d.due_date ? `<span class="${d.status === 'ativo' && d.days_left < 0 ? 'fr-al fr-al-late' : d.status === 'ativo' && d.days_left <= 30 ? 'fr-al fr-al-soon' : ''}">${brDate(d.due_date)}</span>` : '—'}</td><td>${esc(d.status_label)}${d.cancel_reason ? `<br><small class="muted">${esc(d.cancel_reason)}</small>` : ''}</td>
        <td>${d.has_file ? `<a href="/api/frota/documentos/${d.id}/arquivo?view=1" target="_blank" rel="noopener">📎 ver</a>` : ''}${g.meta.can_edit && d.status === 'ativo' ? ` <button type="button" class="link" data-fg-doc-cancel="${d.id}">cancelar</button>` : ''}</td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhum documento lançado.</p>';
    } catch (err) { box.innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
  }
  async function loadVehKeys(el, id) {
    const box = $('[data-fg-keys]', el); if (!box) return;
    try {
      const { list, moves } = await api(`/api/frota/veiculos/${id}/chaves`);
      const ed = g.meta.can_edit;
      box.innerHTML = (list.length ? `<table class="table com-table"><tr><th>Chave</th><th>Situação</th><th>Com quem / onde</th><th></th></tr>${list.map((k) => `
        <tr class="${k.status === 'inativa' ? 'inactive' : ''}"><td>${esc(k.label)}${k.hook ? ` <small class="muted">gancho ${esc(k.hook)}</small>` : ''}</td><td>${k.late ? `<span class="fr-al fr-al-late">${esc(k.status_label)} (atrasada)</span>` : esc(k.status_label)}</td>
        <td>${k.status === 'retirada' ? `${esc(k.holder_name || '—')}${k.expected_back ? ` · volta ${brDate(k.expected_back)}` : ''}` : esc(k.location || '—')}</td>
        <td>${ed && k.status !== 'inativa' ? (k.status === 'no_quadro' ? `<button type="button" class="link" data-fg-key="retirada" data-id="${k.id}">retirar</button> · <button type="button" class="link" data-fg-key="extravio" data-id="${k.id}">extraviada</button> · <button type="button" class="link" data-fg-key="inativada" data-id="${k.id}">inativar</button>` : `<button type="button" class="link" data-fg-key="devolucao" data-id="${k.id}">devolver</button>`) : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhuma chave cadastrada.</p>')
        + (moves.length ? `<details class="fr-box"><summary>Movimentações</summary><ul class="fr-links">${moves.map((m) => `<li>${new Date(m.at * 1000).toLocaleString('pt-BR')} · ${esc(m.label)}: ${esc(m.action_label)}${m.holder_name ? ` (${esc(m.holder_name)})` : ''}${m.note ? ` — ${esc(m.note)}` : ''} <small class="muted">${esc(m.user_name || '')}</small></li>`).join('')}</ul></details>` : '');
    } catch (err) { box.innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
  }
  async function loadVehTco(el, v) {
    const box = $('[data-fg-tco]', el); if (!box) return;
    try {
      const t = await api(`/api/frota/veiculos/${v.id}/tco`);
      const e = t.economic_life || {};
      const info = (l, x) => `<div><small class="muted">${l}</small><br>${x}</div>`;
      box.innerHTML = `<div class="fr-info">
          ${info('Período', `${brDate(t.from)} a ${brDate(t.to)} (${t.months} meses)`)}${info('Compra', brl(t.purchase_cents))}
          ${info(t.residual_source === 'venda' ? 'Venda' : 'Valor de mercado informado', t.residual_cents != null ? `${brl(t.residual_cents)}${t.residual_source === 'mercado' ? `<br><small class="muted">${esc(t.market_source || '')} · ${brDate(t.market_date)}</small>` : ''}` : '—')}
          ${info('Depreciação', brl(t.depreciation_cents))}${info('Custos de operação', brl(t.operating_cents))}${info('<b>Custo total (TCO)</b>', `<b>${brl(t.tco_cents)}</b>`)}
          ${info('TCO por mês', brl(t.tco_month_cents))}${info('TCO por km', t.tco_km_cents != null ? `${brl(t.tco_km_cents)} <small class="muted">(${km(t.km_driven)} em locação)</small>` : '—')}
          ${info('Receita na vida', brl(t.revenue_cents))}${info('Resultado na vida', brl(t.result_cents))}</div>
        ${t.missing.length ? `<p class="small-note">Falta: ${esc(t.missing.join(', '))}.</p>` : ''}
        ${e.best_month ? `<p class="small-note">📉 Menor custo médio de operação: mês ${e.best_month.index} de vida (${esc(e.best_month.month)}), ${brl(e.best_month.avg_operating_cents)}/mês. Últimos 3 meses: ${brl(e.recent_month_cents)}/mês × média da vida ${brl(e.lifetime_avg_month_cents)}/mês${e.past_best ? ' — <b>já está acima: passou do ponto de menor custo médio</b>' : ''}.</p><p class="muted small-note">${esc(e.note)}</p>` : '<p class="muted small-note">A análise do ponto de renovação aparece a partir de 6 meses de dados.</p>'}
        ${g.meta.can_edit ? `<details class="fr-box"><summary>✏️ Informar valor de mercado</summary><form class="pt-new fr-form" data-fg-form="market" data-vid="${v.id}"><div class="rep-filters"><label>Valor (R$) <input name="value" inputmode="decimal" required /></label><label>Fonte <input name="source" placeholder="Tabela FIPE de dez/2026, avaliação…" required /></label><label>Data <input type="date" name="date" value="${g.meta.today}" /></label></div><p><button class="btn primary">Salvar</button></p></form></details>` : ''}
        ${g.vmeta.can_edit && !['vendido', 'inativo'].includes(v.status) ? `<p><button type="button" class="btn" data-fg-sell="${v.id}">🏷️ Iniciar venda ou baixa</button></p>` : ''}
        <div data-fg-compra></div>`;
      loadVehCompra(el, v);
    } catch (err) { box.innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
  }
  // 122: conta a pagar da compra do carro (origem própria, fora dos custos de operação) e reclassificação dos lançamentos antigos
  async function loadVehCompra(el, v) {
    const box = $('[data-fg-compra]', el); if (!box) return;
    try {
      const c = await api(`/api/frota/veiculos/${v.id}/conta-compra`);
      const st = (e) => (e.status === 'pago' ? '✅ paga' : e.status === 'aberto' ? 'em aberto' : esc(e.status));
      box.innerHTML = `<h4 class="dash-h">🧾 Conta a pagar da compra</h4>
        <p class="muted small-note">Fica fora dos custos de operação (a depreciação já é esse custo).</p>
        ${c.entries.length ? `<ul class="fr-links">${c.entries.map((e) => `<li>#${e.id} · ${esc(e.description)} · ${brl(e.amount_cents)}${e.due_date ? ` · venc. ${brDate(e.due_date)}` : ''} · ${st(e)}${e.reclassificado ? ` · <small class="muted">reclassificado</small>${c.can_reclassify ? ` <button type="button" class="link" data-fg-unreclass="${e.id}" data-vid="${v.id}">desfazer reclassificação</button>` : ''}` : ''}</li>`).join('')}</ul>` : '<p class="muted">Nenhuma conta a pagar da compra lançada.</p>'}
        ${c.can_create && !c.entries.some((e) => e.source_ref === `veiculo:${v.id}`) && c.purchase_cents ? `<details class="fr-box"><summary>➕ Lançar a conta a pagar da compra (${brl(c.purchase_cents)})</summary><form class="pt-new fr-form" data-fg-form="compra" data-vid="${v.id}" data-cents="${c.purchase_cents}"><div class="rep-filters">
          <label>CNPJ/CPF de quem vendeu <input name="doc" inputmode="numeric" required /></label><label>Nome <input name="name" /></label><label>Nº da nota/contrato <input name="ref" /></label><label>Vencimento <input type="date" name="due_date" /></label></div>
          <p class="muted small-note">O valor é o de compra do cadastro. A conta nasce em aberto: dê baixa no Financeiro só depois de pagar.</p><p><button class="btn primary">Lançar</button></p></form></details>` : ''}
        ${c.can_reclassify && c.candidatos.length ? `<details class="fr-box"><summary>↪️ Lançamentos antigos com esta placa que contam como operação (${c.candidatos.length})</summary><p class="muted small-note">Se algum deles é a compra do carro, reclassifique (com motivo): ele sai dos custos de operação. Fica no registro de auditoria.</p>
          <ul class="fr-links">${c.candidatos.map((e) => `<li>#${e.id} · ${esc(e.description)} · ${esc(e.name || '')} · ${brl(e.amount_cents)} · ${st(e)} <button type="button" class="link" data-fg-reclass="${e.id}" data-vid="${v.id}">é a compra do carro</button></li>`).join('')}</ul></details>` : ''}`;
    } catch (err) { box.innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
  }
  async function loadTimeline(el, id, kinds = '') {
    const box = $('[data-fg-timeline]', el); if (!box) return;
    try {
      const t = await api(`/api/frota/veiculos/${id}/linha-do-tempo?kinds=${encodeURIComponent(kinds)}&limit=500`);
      const det = (d) => (d ? Object.entries(d).filter(([, x]) => x != null && x !== '').map(([k, x]) => (k.endsWith('_cents') ? `${k.replace('_cents', '')}: ${brl(x)}` : k === 'km' ? km(x) : `${k}: ${x}`)).join(' · ') : '');
      box.innerHTML = `<p class="small-note">Filtrar: <button type="button" class="link" data-fg-tlk="">tudo (${Object.values(t.counts).reduce((a, b) => a + b, 0)})</button> ${Object.entries(t.counts).map(([k, n]) => `· <button type="button" class="link" data-fg-tlk="${k}">${esc(t.kinds[k])} (${n})</button>`).join(' ')}</p>
        <ul class="fr-links">${t.list.map((e) => `<li><b>${brDate(e.date)}</b> ${esc(e.kind_label)} — ${esc(e.title)} <small class="muted">${esc(det(e.detail))}</small></li>`).join('') || '<li class="muted">Nada registrado.</li>'}</ul>${t.total > t.list.length ? `<p class="muted small-note">Mostrando ${t.list.length} de ${t.total}.</p>` : ''}`;
    } catch (err) { box.innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
  }
  const vehEl = (node) => node.closest('[data-fr-gestao]');
  const reloadVeh = (el) => { const id = Number(el.dataset.vid); loadVehPm(el, id); loadVehDocs(el, id); loadVehKeys(el, id); loadVehCost(el, id); if (typeof refreshFrotaBadge === 'function') refreshFrotaBadge(); };

  // ===================================================================== eventos
  document.addEventListener('click', async (e) => {
    const t = e.target;
    if (!t.closest('#frotaDlg')) return;
    const veh = t.closest('[data-fg-veh],[data-fg-open-prev]');
    if (veh) return openFrotaVehicle(Number(veh.dataset.fgVeh || veh.dataset.fgOpenPrev));
    const b = t.closest('[data-fg]');
    if (b?.dataset.fg === 'plan-new') return planForm();
    if (b?.dataset.fg === 'plan-cancel') { $('#fgPlanForm').innerHTML = ''; return; }
    if (b?.dataset.fg === 'item-add') { $('[data-fg-items]').insertAdjacentHTML('beforeend', itemRow()); return; }
    if (b?.dataset.fg === 'item-del') { b.closest('[data-fg-item]').remove(); return; }
    if (b?.dataset.fg === 'disp-close') { $('#fgDispDetail').innerHTML = ''; return; }
    if (b?.dataset.fg === 'disp-cancel') {
      const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo do cancelamento:', rotulo: 'Motivo' }); if (!reason) return;
      return dispAct(() => api(`/api/frota/desmobilizacao/${g.disposal.id}/cancelar`, { method: 'POST', body: { reason } }));
    }
    const pe = t.closest('[data-fg-plan-edit]');
    if (pe) { planForm(g.plans.list.find((p) => p.id === Number(pe.dataset.fgPlanEdit))); $('#fgPlanForm').scrollIntoView(); return; }
    const dr = t.closest('[data-fg-disp]');
    if (dr) return openDisposal(Number(dr.dataset.fgDisp));
    const of = t.closest('[data-fg-offer]');
    if (of) {
      const act = of.dataset.fgOffer; const body = {};
      if (act === 'aceitar') { if (!await dsSure(`Aceitar a proposta de ${brl(Number(of.dataset.cents))}? Os outros compradores não podem mais ser aceitos.`)) return; body.confirm_cents = Number(of.dataset.cents); }
      else body.note = await dsPrompt({ titulo: TITULO_DLG, texto: 'Observação (opcional):', rotulo: 'Observação', obrigatorio: false }) || '';
      return dispAct(() => api(`/api/frota/desmobilizacao/${g.disposal.id}/propostas/${of.dataset.id}/${act}`, { method: 'POST', body }));
    }
    const sl = t.closest('[data-fg-seller]');
    if (sl) {
      const u = g.users.find((x) => x.id === Number(sl.dataset.fgSeller)); const cur = JSON.parse(u.permissions || '[]'); const on = cur.includes('frota.vender');
      if (!on && !await dsSure(`Permitir que ${u.name} aceite propostas e conclua a venda ou baixa de carros?`)) return;
      try { await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: on ? cur.filter((p) => p !== 'frota.vender') : [...cur, 'frota.vender'] } }); loadSellers(); } catch (err) { fail(err); }
      return;
    }
    const ro = t.closest('[data-fg-review-ok]'); // 149: "Já revisei" o custo fixo mensal
    if (ro) {
      if (!await dsSure('Confirmar que o custo fixo mensal deste carro já não tem seguro nem IPVA (ficou só parcela, rastreador e outros)? O aviso some e a confirmação fica registrada.')) return;
      try { await dsBusy(ro, api(`/api/frota/veiculos/${ro.dataset.fgReviewOk}/custo-fixo/revisado`, { method: 'POST', body: {} })); toast('Revisão registrada'); } catch (err) { return fail(err); }
      if (ro.dataset.from === 'lista') return loadReviewList();
      const ve = vehEl(ro) || $('#frDetail [data-fr-gestao]'); if (ve) loadVehCost(ve, Number(ve.dataset.vid));
      return;
    }
    const gl = t.closest('[data-fg-gpol-link]'); // 156: lista geral — documento de seguro → apólice (rota da 150)
    if (gl) {
      if (!await dsSure(`Ligar o documento de seguro do carro ${gl.dataset.plate} à apólice ${gl.dataset.num}? Ele deixa de entrar no custo do carro (a parte do carro na apólice, dividida automaticamente, substitui). Nenhum valor é apagado nem alterado.`)) return;
      try { await dsBusy(gl, api(`/api/frota/documentos/${gl.dataset.fgGpolLink}/apolice`, { method: 'POST', body: { policy_id: Number(gl.dataset.policy) } })); toast('Documento ligado à apólice'); } catch (err) { return fail(err); }
      return loadPolicyCheck();
    }
    const gp = t.closest('[data-fg-gpay-link]'); // 156: lista geral — parcela do prêmio → apólice
    if (gp) {
      const x = (g.polCheck?.pay?.list || []).find((y) => y.entry.id === Number(gp.dataset.fgGpayLink)); if (!x) return;
      const opts = [{ policy_id: x.policy_id, policy_number: x.policy_number, reason_label: x.reason_label }, ...x.others];
      const pid = opts.length === 1 ? (await dsSure(`Ligar o lançamento #${x.entry.id} (${x.plate}, ${brl(x.entry.amount_cents)}) à apólice ${x.policy_number} como parcela do prêmio? Ele deixa de contar como fornecedor no custo do carro (a parte do carro na apólice já é o custo do seguro). Nenhum valor é alterado.`) ? x.policy_id : null)
        : Number(await dsEscolher({ titulo: TITULO_DLG, texto: `Ligar o lançamento #${x.entry.id} (${x.plate}) a qual apólice?`, confirmar: 'Ligar', valor: String(x.policy_id), opcoes: opts.map((o) => ({ valor: String(o.policy_id), rotulo: `Apólice Nº ${o.policy_number}`, dica: o.reason_label })) })) || null;
      if (!pid) return;
      try { await dsBusy(gp, api(`/api/frota/lancamentos/${x.entry.id}/apolice`, { method: 'POST', body: { policy_id: pid } })); toast('Parcela ligada à apólice'); } catch (err) { return fail(err); }
      return loadPolicyCheck();
    }
    const el = vehEl(t); if (!el) return;
    const pk = t.closest('[data-fg-pay-link]'); // 156: ficha — parcela do prêmio → apólice
    if (pk) {
      if (!await dsSure(`Ligar o lançamento #${pk.dataset.fgPayLink} à apólice ${pk.dataset.num} como parcela do prêmio? Ele deixa de contar como fornecedor no custo do carro (a parte do carro na apólice já é o custo do seguro). Nenhum valor é alterado.`)) return;
      try { await dsBusy(pk, api(`/api/frota/lancamentos/${pk.dataset.fgPayLink}/apolice`, { method: 'POST', body: { policy_id: Number(pk.dataset.policy) } })); toast('Parcela ligada à apólice'); loadVehCost(el, Number(el.dataset.vid)); } catch (err) { fail(err); }
      return;
    }
    const pu2 = t.closest('[data-fg-pay-unlink]');
    if (pu2) {
      const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo para desligar a parcela da apólice (ela volta a contar como fornecedor no custo do carro):', rotulo: 'Motivo' });
      if (!reason) return;
      try { await api(`/api/frota/lancamentos/${pu2.dataset.fgPayUnlink}/apolice/desligar`, { method: 'POST', body: { reason } }); toast('Parcela desligada da apólice'); loadVehCost(el, Number(el.dataset.vid)); } catch (err) { fail(err); }
      return;
    }
    const lk = t.closest('[data-fg-link]'); // 149: ligar lançamento ao documento
    if (lk) {
      const docs = (el._fgCost?.docs || []).filter((d) => d.status !== 'cancelado');
      if (!docs.length) return dsWarn('Nenhum documento de seguro/IPVA para ligar');
      const docId = docs.length === 1 ? (await dsSure(`Ligar o lançamento #${lk.dataset.fgLink} ao documento ${docs[0].group_label}${docs[0].number ? ` nº ${docs[0].number}` : ''}? Ele passa a ser o pagamento do documento e deixa de somar como fornecedor.`) ? docs[0].id : null)
        : await dsEscolher({ titulo: TITULO_DLG, texto: `Ligar o lançamento #${lk.dataset.fgLink} a qual documento?`, confirmar: 'Ligar', valor: String((el._fgCost?.suspects || []).find((x) => x.id === Number(lk.dataset.fgLink))?.suggested_doc_id || ''), opcoes: docs.map((d) => ({ valor: String(d.id), rotulo: `${d.group_label}${d.number ? ` nº ${d.number}` : ''} · ${brl(d.amount_cents)}`, dica: d.from ? `${brDate(d.from)} a ${brDate(d.to)}` : '' })) });
      if (!docId) return;
      try { await api(`/api/frota/documentos/${docId}/lancamentos`, { method: 'POST', body: { entry_id: Number(lk.dataset.fgLink) } }); toast('Lançamento ligado ao documento'); loadVehCost(el, Number(el.dataset.vid)); } catch (err) { fail(err); }
      return;
    }
    const pl = t.closest('[data-fg-pol-link]'); // 150: documento de seguro → apólice coletiva
    if (pl) {
      if (!await dsSure(`Ligar este documento de seguro à apólice ${pl.dataset.num}? Ele deixa de entrar no custo do carro (a parte do carro na apólice, dividida automaticamente, substitui). Nenhum valor é apagado nem alterado.`)) return;
      try { await dsBusy(pl, api(`/api/frota/documentos/${pl.dataset.fgPolLink}/apolice`, { method: 'POST', body: { policy_id: Number(pl.dataset.policy) } })); toast('Documento ligado à apólice'); loadVehCost(el, Number(el.dataset.vid)); } catch (err) { fail(err); }
      return;
    }
    const pu = t.closest('[data-fg-pol-unlink]');
    if (pu) {
      const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo para desligar o documento da apólice (ele volta a entrar no custo do carro, junto com a parte da apólice):', rotulo: 'Motivo' });
      if (!reason) return;
      try { await api(`/api/frota/documentos/${pu.dataset.fgPolUnlink}/apolice/desligar`, { method: 'POST', body: { reason } }); toast('Documento desligado da apólice'); loadVehCost(el, Number(el.dataset.vid)); } catch (err) { fail(err); }
      return;
    }
    const ul = t.closest('[data-fg-unlink]');
    if (ul) {
      const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo para desligar o lançamento do documento (ele volta a contar como pagamento a fornecedor com a placa):', rotulo: 'Motivo' });
      if (!reason) return;
      try { await api(`/api/frota/documentos/${ul.dataset.doc}/lancamentos/${ul.dataset.fgUnlink}/desligar`, { method: 'POST', body: { reason } }); toast('Lançamento desligado'); loadVehCost(el, Number(el.dataset.vid)); } catch (err) { fail(err); }
      return;
    }
    const sc = t.closest('[data-fg-sched]');
    if (sc) {
      const date = await dsPrompt({ titulo: TITULO_DLG, texto: 'Agendar para (dd/mm/aaaa):', rotulo: 'Data', valor: brDate(g.meta.today), tipo: 'text', placeholder: 'DD/MM/AAAA' }); if (!date) return;
      const iso = date.split('/').reverse().join('-');
      try { await api(`/api/frota/veiculos/${el.dataset.vid}/preventiva/agendar`, { method: 'POST', body: { item_id: Number(sc.dataset.fgSched), date: iso } }); toast('Agendado (aparece na 📅 Agenda)'); reloadVeh(el); } catch (err) { fail(err); }
      return;
    }
    const dc = t.closest('[data-fg-doc-cancel]');
    if (dc) {
      const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo do cancelamento do documento:', rotulo: 'Motivo' }); if (!reason) return;
      try { await api(`/api/frota/documentos/${dc.dataset.fgDocCancel}/cancelar`, { method: 'POST', body: { reason } }); reloadVeh(el); } catch (err) { fail(err); }
      return;
    }
    const k = t.closest('[data-fg-key]');
    if (k) {
      const act = k.dataset.fgKey; const body = {};
      if (act === 'retirada') { body.holder_name = await dsPrompt({ titulo: TITULO_DLG, texto: 'Com quem a chave vai ficar?', rotulo: 'Nome', tipo: 'text' }); if (!body.holder_name) return; const back = await dsPrompt({ titulo: TITULO_DLG, texto: 'Devolução prevista (dd/mm/aaaa, opcional):', rotulo: 'Data', tipo: 'text', placeholder: 'DD/MM/AAAA', obrigatorio: false }) || ''; if (back) body.expected_back = back.split('/').reverse().join('-'); }
      if (act === 'extravio' || act === 'inativada') { body.note = await dsPrompt({ titulo: TITULO_DLG, texto: act === 'extravio' ? 'O que aconteceu com a chave?' : 'Por que inativar?', rotulo: 'Motivo' }); if (!body.note) return; }
      try { await api(`/api/frota/chaves/${k.dataset.id}/${act}`, { method: 'POST', body }); reloadVeh(el); } catch (err) { fail(err); }
      return;
    }
    const tl = t.closest('[data-fg-tl]');
    if (tl) return loadTimeline(el, Number(tl.dataset.fgTl));
    const tk = t.closest('[data-fg-tlk]');
    if (tk) return loadTimeline(el, Number(el.dataset.vid), tk.dataset.fgTlk);
    const rc = t.closest('[data-fg-reclass]'); // 122
    if (rc) {
      const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo da reclassificação (este lançamento é a compra do carro):', rotulo: 'Motivo' });
      if (!reason) return;
      try { await api(`/api/frota/veiculos/${rc.dataset.vid}/conta-compra/reclassificar/${rc.dataset.fgReclass}`, { method: 'POST', body: { reason } }); toast('Reclassificado como compra do carro'); loadVehCompra(vehEl(rc), { id: Number(rc.dataset.vid) }); } catch (err) { dsFail(err.message); }
      return;
    }
    const urc = t.closest('[data-fg-unreclass]'); // 124
    if (urc) {
      const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo para desfazer a reclassificação (o lançamento volta à origem anterior e a contar como operação):', rotulo: 'Motivo' });
      if (!reason) return;
      try { await api(`/api/frota/veiculos/${urc.dataset.vid}/conta-compra/desfazer-reclassificacao/${urc.dataset.fgUnreclass}`, { method: 'POST', body: { reason } }); toast('Reclassificação desfeita'); loadVehCompra(vehEl(urc), { id: Number(urc.dataset.vid) }); } catch (err) { dsFail(err.message); }
      return;
    }
    const sell = t.closest('[data-fg-sell]');
    if (sell) {
      const reason = await dsEscolher({ titulo: TITULO_DLG, texto: 'Tipo de baixa do veículo:', valor: 'venda', confirmar: 'Iniciar baixa', opcoes: [
        { valor: 'venda', rotulo: 'Venda' }, { valor: 'perda_total', rotulo: 'Perda total' }, { valor: 'furto_roubo', rotulo: 'Furto ou roubo' },
        { valor: 'devolucao', rotulo: 'Devolução' }, { valor: 'sucata', rotulo: 'Sucata' }] });
      if (!reason) return;
      try { const d = await api('/api/frota/desmobilizacao', { method: 'POST', body: { vehicle_id: Number(sell.dataset.fgSell), reason } }); toast('Desmobilização iniciada'); frPane('frVenda'); await vendaPane(); openDisposal(d.id); } catch (err) { fail(err); }
    }
  });
  document.addEventListener('change', async (e) => {
    const dk = e.target.closest('[data-fg-dockind]'); // 149: campos de vigência/exercício conforme o tipo
    if (dk) return docKindUi(dk.form);
    const s = e.target.closest('[data-fg-setplan]'); if (!s) return;
    const el = vehEl(s);
    try { await api(`/api/frota/veiculos/${s.dataset.fgSetplan}/preventiva/plano`, { method: 'PUT', body: { plan_id: s.value || null } }); toast('Plano do carro salvo'); if (el) reloadVeh(el); } catch (err) { fail(err); }
  });
  document.addEventListener('submit', async (e) => {
    const f = e.target.closest('[data-fg-form]'); if (!f || !f.closest('#frotaDlg')) return;
    e.preventDefault();
    const kind = f.dataset.fgForm; const el = vehEl(f);
    try {
      if (kind === 'plan') {
        const body = { ...form(f), active: f.active ? f.active.checked : true, items: $$('[data-fg-item]', f).map((r) => ({ id: Number(r.dataset.fgItem) || null, name: $('[name=name]', r).value, kind: $('[name=kind]', r).value, every_km: $('[name=every_km]', r).value, every_months: $('[name=every_months]', r).value })) };
        await api(g.editingPlan ? `/api/frota/preventiva/planos/${g.editingPlan.id}` : '/api/frota/preventiva/planos', { method: g.editingPlan ? 'PUT' : 'POST', body });
        toast('Plano salvo'); $('#fgPlanForm').innerHTML = ''; loadPlans(); loadAgenda(); return;
      }
      if (kind === 'pm-done') {
        const ids = $$('[data-fg-pick]', el).filter((c) => c.checked).map((c) => Number(c.dataset.fgPick));
        if (!ids.length) return dsWarn('Marque os itens feitos na tabela');
        const body = { ...form(f), item_ids: ids };
        await api(`/api/frota/veiculos/${f.dataset.vid}/preventiva/feito`, { method: 'POST', body }); toast('Registrado'); return reloadVeh(el);
      }
      if (kind === 'doc') {
        const fd = new FormData(f);
        const gen = fd.get('gen_payable') === '1' && ['seguro', 'ipva', 'crlv'].includes(fd.get('kind'));
        const pay = { doc: fd.get('pay_doc'), name: fd.get('pay_name'), due_date: fd.get('pay_due_date') };
        if (gen && !String(pay.doc || '').trim()) return dsWarn('Para gerar a conta a pagar, informe o CNPJ de quem recebe');
        for (const k of ['gen_payable', 'pay_doc', 'pay_name', 'pay_due_date']) fd.delete(k);
        const r = await api(`/api/frota/veiculos/${f.dataset.vid}/documentos`, { method: 'POST', body: fd });
        toast('Documento lançado');
        if (gen && r.created_id) {
          try { await api(`/api/frota/documentos/${r.created_id}/conta-pagar`, { method: 'POST', body: pay }); toast('Conta a pagar lançada no Financeiro (em aberto), ligada ao documento'); } catch (err) { dsFail(`Documento lançado, mas a conta a pagar não: ${err.message}`); }
        }
        f.reset(); docKindUi(f); return reloadVeh(el);
      }
      if (kind === 'docpay') { // 149
        const r = await api(`/api/frota/documentos/${f.dataset.doc}/conta-pagar`, { method: 'POST', body: form(f) });
        toast('Conta a pagar lançada no Financeiro (em aberto), ligada ao documento'); if (r.warning) dsWarn(r.warning);
        return loadVehCost(el, Number(el.dataset.vid));
      }
      if (kind === 'key') { await api(`/api/frota/veiculos/${f.dataset.vid}/chaves`, { method: 'POST', body: form(f) }); toast('Chave cadastrada'); f.reset(); return reloadVeh(el); }
      if (kind === 'compra') { await api(`/api/frota/veiculos/${f.dataset.vid}/conta-compra`, { method: 'POST', body: { ...form(f), confirm_cents: Number(f.dataset.cents) } }); toast('Conta a pagar lançada no Financeiro'); return loadVehCompra(el, { id: Number(f.dataset.vid) }); } // 122
      if (kind === 'market') { await api(`/api/frota/veiculos/${f.dataset.vid}/valor-mercado`, { method: 'PUT', body: form(f) }); toast('Valor de mercado salvo'); return loadVehTco(el, { id: Number(f.dataset.vid), status: '' }); }
      if (kind === 'policy') { g.vmeta.policy = await api('/api/frota/renovacao/politica', { method: 'PUT', body: form(f) }); toast('Política salva'); return loadRenewal(); }
      if (kind === 'disp-new') { const d = await api('/api/frota/desmobilizacao', { method: 'POST', body: form(f) }); toast('Desmobilização iniciada'); f.reset(); loadDisposals(); g.disposal = d; return renderDisposal(); }
      if (kind === 'announce') return dispAct(() => api(`/api/frota/desmobilizacao/${g.disposal.id}/anuncio`, { method: 'PUT', body: form(f) }));
      if (kind === 'offer') return dispAct(() => api(`/api/frota/desmobilizacao/${g.disposal.id}/propostas`, { method: 'POST', body: form(f) }));
      if (kind === 'complete') {
        const body = form(f); const c = toCents(body.amount);
        if (!await dsSure(`Concluir ${g.disposal.reason === 'venda' ? 'a venda' : 'a baixa'} de ${g.disposal.plate}${c ? ` por ${brl(c)}` : ''}? O carro sai da frota.`)) return;
        return dispAct(() => api(`/api/frota/desmobilizacao/${g.disposal.id}/concluir`, { method: 'POST', body: { ...body, confirm_cents: c } }));
      }
    } catch (err) { fail(err); }
  });
  // as abas novas (o app.js troca o painel; aqui carregamos o conteúdo)
  $('#frotaTabs')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-fpane]'); if (!b) return;
    ({ frPrev: prevPane, frDocs: docsPane, frVenda: vendaPane })[b.dataset.fpane]?.();
  });
})();

// ===================================================================== aba 📊 Disponibilidade (134)
// Quadro da frota por situação e por unidade, montado com a mesma lista da aba 🚗 Veículos (GET /api/frota/veiculos,
// que já respeita o escopo de unidade do funcionário). Nada novo no servidor; só leitura.
(() => {
  const ORDEM = ['disponivel', 'reservado', 'locado', 'manutencao', 'sinistrado', 'uso_interno'];
  const BADGE = { disponivel: 'ok', reservado: 'info', locado: 'info', manutencao: 'warn', sinistrado: 'danger', uso_interno: 'muted' };
  const d = { list: [], unit: '', cat: '' };
  const hoje = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10); // Cuiabá (UTC−4)
  const brDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');
  const unitOf = (v) => v.unit_name || v.unit || 'Sem unidade';
  const pct = (n, t) => (t ? Math.round((n / t) * 100) : 0);

  function ensurePane() {
    if ($('#frDisp')) return;
    const after = $('#frotaTabs [data-fpane="frList"]'); if (!after) return;
    after.insertAdjacentHTML('afterend', '<button data-fpane="frDisp">📊 Disponibilidade</button>');
    $('#frList').insertAdjacentHTML('afterend', '<div id="frDisp" class="fr-pane com-pane hidden"></div>');
  }
  ensurePane();

  async function load() {
    const el = $('#frDisp'); if (!el) return;
    el.innerHTML = '<div class="ds-kpis">' + '<div class="ds-skeleton" style="height:64px"></div>'.repeat(4) + '</div>';
    try {
      const { list } = await api('/api/frota/veiculos');
      d.list = list; render();
    } catch (err) { dsError(el, err, load); }
  }

  function render() {
    const el = $('#frDisp');
    const status = fr.meta?.status || {};
    const ativos = d.list.filter((v) => !['vendido', 'inativo'].includes(v.status));
    const units = [...new Set(ativos.map(unitOf))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const cats = [...new Set(ativos.map((v) => v.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    if (d.unit && !units.includes(d.unit)) d.unit = '';
    if (d.cat && !cats.includes(d.cat)) d.cat = '';
    const vis = ativos.filter((v) => (!d.unit || unitOf(v) === d.unit) && (!d.cat || v.category === d.cat));
    const by = (s, arr = vis) => arr.filter((v) => v.status === s);
    const t = hoje();
    const voltamHoje = vis.filter((v) => v.with?.end_date === t && v.status === 'locado').length;
    const atrasados = vis.filter((v) => v.with?.end_date && v.with.end_date < t && v.status === 'locado').length;
    const fora = d.list.length - ativos.length;
    if (!ativos.length) return dsEmpty(el, { icone: '🚗', titulo: 'Nenhum carro ativo na frota', texto: 'Cadastre veículos na aba 🚗 Veículos para ver o quadro de disponibilidade.' });
    const kpi = (label, n, cls, extra = '') => `<div class="ds-kpi fr-kpi fr-kpi-${cls}"><span class="ds-kpi-label">${label}</span><strong class="ds-kpi-value ds-num">${n}</strong>${extra}</div>`;
    const sel = (id, label, all, opts, cur) => `<label class="ds-filter">${label}<select id="${id}"><option value="">${all}</option>${opts.map((o) => `<option ${o === cur ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`;
    const cols = ORDEM.filter((s) => s in status && (by(s, ativos).length || ['disponivel', 'locado', 'manutencao', 'reservado'].includes(s)));
    el.innerHTML = `
      <div class="ds-page-head"><div><h3 class="ds-h2">📊 Disponibilidade da frota</h3><p class="muted fr-sub">Situação de cada carro agora${d.unit ? ` · ${esc(d.unit)}` : ' · todas as unidades'}${d.cat ? ` · ${esc(d.cat)}` : ''}</p></div>
        <div class="ds-toolbar">${sel('frDispUnit', 'Unidade', 'Todas as unidades', units, d.unit)}${cats.length ? sel('frDispCat', 'Categoria', 'Todas', cats, d.cat) : ''}<button type="button" class="btn" data-disp-reload title="Atualizar">↻ Atualizar</button></div></div>
      <div class="ds-kpis">
        ${kpi('Disponíveis agora', by('disponivel').length, 'disponivel', `<span class="ds-kpi-delta">${pct(by('disponivel').length, vis.length)}% da frota ativa</span>`)}
        ${kpi('Locados', by('locado').length, 'locado', `<span class="ds-kpi-delta">${pct(by('locado').length, vis.length)}% ocupação agora</span>`)}
        ${kpi('Reservados', by('reservado').length, 'reservado')}
        ${kpi('Em manutenção', by('manutencao').length, 'manutencao')}
        ${by('sinistrado').length ? kpi('Sinistrados', by('sinistrado').length, 'sinistrado') : ''}
        ${kpi('Voltam hoje', voltamHoje, 'total', atrasados ? `<span class="ds-kpi-delta down">${atrasados} devolução(ões) atrasada(s)</span>` : '<span class="ds-kpi-delta muted">nenhuma atrasada</span>')}
      </div>
      <section class="ds-section"><h4 class="ds-section-title">Por unidade</h4>
        <div class="ds-table-wrap"><table class="ds-table fr-disp-mat"><thead><tr><th>Unidade</th>${cols.map((s) => `<th class="ds-num">${esc(status[s])}</th>`).join('')}<th class="ds-num">Total</th><th>Distribuição</th></tr></thead><tbody>
        ${units.filter((u) => !d.unit || u === d.unit).map((u) => { const arr = vis.filter((v) => unitOf(v) === u); if (!arr.length) return ''; return `<tr><td><b>${esc(u)}</b></td>${cols.map((s) => `<td class="ds-num">${by(s, arr).length || '<span class="muted">0</span>'}</td>`).join('')}<td class="ds-num"><b>${arr.length}</b></td>
          <td><div class="fr-bar" role="img" aria-label="${cols.map((s) => `${status[s]}: ${by(s, arr).length}`).join(', ')}">${cols.map((s) => { const n = by(s, arr).length; return n ? `<span class="fr-bar-${s}" style="flex:${n}" title="${esc(status[s])}: ${n}"></span>` : ''; }).join('')}</div></td></tr>`; }).join('')}
        </tbody></table></div>
        <p class="fr-legend">${cols.map((s) => `<span><i class="fr-dot fr-bar-${s}"></i>${esc(status[s])}</span>`).join('')}</p>
      </section>
      <section class="ds-section"><h4 class="ds-section-title">Quadro por situação</h4>
        <div class="fr-board">${cols.map((s) => { const arr = by(s).sort((a, b) => (a.with?.end_date || '').localeCompare(b.with?.end_date || '') || a.plate.localeCompare(b.plate)); return `
          <div class="fr-col"><div class="fr-col-head"><span class="ds-badge ${BADGE[s] || 'muted'}">${esc(status[s])}</span><b class="ds-num">${arr.length}</b></div>
            ${arr.length ? arr.map((v) => `<button type="button" class="fr-chip" data-disp-veh="${v.id}">
              <span class="fr-chip-top"><b class="fr-plate">${esc(v.plate)}</b>${v.with?.end_date && v.with.end_date < t && s === 'locado' ? ' <span class="ds-badge danger">atrasado</span>' : ''}</span>
              <span>${esc([v.brand, v.model].filter(Boolean).join(' ') || '—')}</span>
              <small class="muted">📍 ${esc(unitOf(v))}${v.with ? ` · ${esc(v.with.customer_name || '')}${v.with.end_date ? ` · volta ${brDate(v.with.end_date)}` : ''}` : ''}</small></button>`).join('') : '<p class="muted fr-col-empty">Nenhum</p>'}</div>`; }).join('')}
        </div>
        ${fora ? `<p class="muted small-note">${fora} carro(s) vendido(s) ou inativo(s) não entram no quadro (veja na aba 🚗 Veículos, filtro Situação).</p>` : ''}
      </section>`;
    $('#frDispUnit').onchange = (e) => { d.unit = e.target.value; render(); };
    if ($('#frDispCat')) $('#frDispCat').onchange = (e) => { d.cat = e.target.value; render(); };
  }

  document.addEventListener('click', (e) => {
    const t = e.target;
    if (t.closest('#frotaTabs [data-fpane="frDisp"]')) return void load();
    if (!t.closest('#frDisp')) return;
    if (t.closest('[data-disp-reload]')) return void load();
    const v = t.closest('[data-disp-veh]'); if (v) openFrotaVehicle(Number(v.dataset.dispVeh));
  });
  window.frDispLoad = load;
})();
