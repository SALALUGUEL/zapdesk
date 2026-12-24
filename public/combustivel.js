// Frota › ⛽ Combustível e pedágio e 🚚 Entregas e retiradas (Missão M12).
// Abastecimentos com consumo (km/l entre tanques cheios) e alertas, pedágios com "repassar ao cliente"
// (conta a receber só por pessoa, em aberto), importação CSV/XLSX sem duplicar, agenda de entregas e
// retiradas com motorista e situação, e o bloco "Combustível" no detalhe do veículo.
// Usa os utilitários globais de app.js: $, $$, api, esc, toast, frPane. Documentação: docs/COMBUSTIVEL-LOGISTICA.md
(() => {
  // 134: diálogos do padrão SAL (public/ds.js) no lugar de alert/confirm/prompt do navegador
  const dsSure = (texto) => dsConfirm({ titulo: 'Confirmar', texto, confirmar: 'Confirmar' });
  const TITULO_DLG = 'Informe'; // título dos diálogos deste módulo (dsPrompt/dsConfirm direto, 148)
  const dsFail = (m) => dsToast(String(m ?? ''), 'danger');
  const dsWarn = (m) => dsToast(String(m ?? ''), 'warn');
  const cl = { meta: null, tab: 'fuel', preVehicle: null, lastImport: null, restricted: null };
  const lg = { meta: null, pre: null };
  const brl = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const liters = (m) => (m == null ? '—' : `${(m / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} L`);
  const km = (n) => (n == null ? '—' : `${Number(n).toLocaleString('pt-BR')} km`);
  const opt = (obj, cur) => Object.entries(obj).map(([k, v]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const listOpt = (list, cur, label = (x) => x.name) => list.map((x) => `<option value="${x.id}"${Number(cur) === x.id ? ' selected' : ''}>${esc(label(x))}</option>`).join('');
  const vehLabel = (v) => `${v.plate} · ${[v.brand, v.model, v.year].filter(Boolean).join(' ')}`;
  const card = (n, label, alert) => `<div class="pt-card ${alert && n ? 'pt-card-late' : ''}" style="cursor:default"><b>${n}</b><span>${label}</span></div>`;
  const alertsHtml = (list) => (list || []).map((a) => `<span class="fr-al ${a.level === 'vencido' ? 'fr-al-late' : 'fr-al-soon'}" title="${esc(a.text)}">${esc(a.text)}</span>`).join(' ');
  const monthStart = () => `${(cl.meta?.today || new Date().toISOString().slice(0, 10)).slice(0, 8)}01`;
  const openDlg = () => { if (!$('#frotaDlg').open) $('#frotaDlg').showModal(); };
  const el = () => $('#frComb');

  async function ensure(force = false) {
    if (!cl.meta || force) cl.meta = await api('/api/combustivel/meta');
    // M07: restrito às suas unidades não importa arquivo (o servidor recusa com 403): a aba some para ele
    if (cl.restricted == null) cl.restricted = await api('/api/empresas/escopo').then((x) => !!x.restricted).catch(() => false);
    return cl.meta;
  }

  // ===================================================================== ⛽ Combustível e pedágio
  async function onPane() {
    try { await ensure(true); } catch (err) { el().innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    render();
  }
  window.clOnPane = onPane;

  function render() {
    const m = cl.meta;
    const canImport = m.can_edit && !cl.restricted;
    if (cl.tab === 'imp' && !canImport) cl.tab = 'fuel';
    el().innerHTML = `
      <div class="pt-cards" id="clCards"></div>
      <div class="row wrap" style="gap:6px;margin:6px 0">
        <button type="button" class="btn ${cl.tab === 'fuel' ? 'primary' : ''}" data-cl="tab-fuel">⛽ Abastecimentos</button>
        <button type="button" class="btn ${cl.tab === 'toll' ? 'primary' : ''}" data-cl="tab-toll">🛣️ Pedágios</button>
        ${canImport ? `<button type="button" class="btn ${cl.tab === 'imp' ? 'primary' : ''}" data-cl="tab-imp">📤 Importar arquivo</button>` : ''}
      </div>
      <div id="clBody"></div>
      <p class="muted small-note">Sem integração com as operadoras de cartão de combustível e de tag de pedágio (Sem Parar, ConectCar, Veloe, Ticket Log...): lance à mão${canImport ? ' ou importe o arquivo exportado por elas (CSV/XLSX)' : ''}. Nada é apagado: lançamento errado é <b>cancelado</b> com motivo. Pedágio de carro com cliente fica <b>"repassar ao cliente"</b>; a conta a receber só nasce quando uma pessoa lança (em aberto, oculta na Minha conta), nunca é cobrada sozinha.</p>`;
    if (cl.tab === 'fuel') renderFuel();
    else if (cl.tab === 'toll') renderToll();
    else renderImport();
    cards();
    if (typeof frPane === 'function') frPane('frComb');
  }
  async function cards() {
    try {
      const s = await api('/api/combustivel/resumo');
      $('#clCards').innerHTML = card(brl(s.combustivel_mes_cents), 'Combustível no mês (empresa)') + card(liters(s.litros_mes_milli), 'Litros no mês')
        + card(brl(s.pedagios_mes_cents), `Pedágios no mês (${s.pedagios_mes})`) + card(s.pedagios_repassar, `A repassar (${brl(s.pedagios_repassar_cents)})`, true)
        + card(s.anomalias, 'Alertas de consumo/km/tanque no mês', true);
    } catch { /* segue */ }
  }

  // ---- abastecimentos
  function whoFields(m, prefix = 'who') {
    return `<label>Quem abasteceu <select name="${prefix}_kind" data-cl-who><option value="">—</option>${opt(m.who, '')}</select></label>
      <label class="hidden" data-who-emp>Colaborador <select name="${prefix}_employee_id"><option value="">—</option>${listOpt(m.employees)}</select></label>
      <label class="hidden" data-who-user>Usuário <select name="${prefix}_user_id"><option value="">—</option>${listOpt(m.users)}</select></label>
      <label class="hidden" data-who-name>Nome <input name="${prefix}_name" /></label>`;
  }
  const bindWho = (form, prefix = 'who') => {
    const sel = form.querySelector(`[name="${prefix}_kind"]`);
    const upd = () => {
      form.querySelector('[data-who-emp]').classList.toggle('hidden', sel.value !== 'colaborador');
      form.querySelector('[data-who-user]').classList.toggle('hidden', sel.value !== 'usuario');
      form.querySelector('[data-who-name]').classList.toggle('hidden', !['cliente', 'outro'].includes(sel.value));
    };
    sel.addEventListener('change', upd); upd();
  };
  function renderFuel() {
    const m = cl.meta;
    $('#clBody').innerHTML = `
      ${m.can_edit ? `<details class="fr-box" ${cl.preVehicle ? 'open' : ''}><summary>➕ Lançar abastecimento</summary><form class="pt-new fr-form" id="clFuelForm">
        <div class="rep-filters">
          <label>Veículo <select name="vehicle_id" required><option value="">—</option>${listOpt(m.vehicles, cl.preVehicle, vehLabel)}</select></label>
          <label>Data <input type="date" name="date" value="${m.today}" required /></label>
          <label>Hora <input type="time" name="time" /></label>
          <label>Km no painel <input name="km" inputmode="numeric" /></label>
          <label>Litros <input name="liters" inputmode="decimal" placeholder="42,5" required /></label>
          <label>Valor (R$) <input name="amount" inputmode="decimal" placeholder="250,00" required /></label>
          <label class="bc-radio"><input type="checkbox" name="full_tank" value="1" checked /> Tanque cheio</label>
        </div>
        <div class="rep-filters">
          <label>Combustível <select name="fuel">${opt(m.fuels, 'gasolina')}</select></label>
          <label>Posto <input name="station" /></label>
          <label>Pagamento <select name="payment"><option value="">—</option>${opt(m.payments, '')}</select></label>
          <label>Cartão (final/nome) <input name="card" /></label>
          ${whoFields(m)}
        </div>
        <label>Observação <input name="notes" /></label>
        <p class="muted small-note">O consumo (km/l) é calculado entre dois abastecimentos de <b>tanque cheio</b> com km. O km do carro só sobe. "Pago pelo cliente" entra só no consumo, não no custo do carro.</p>
        <p><button class="btn primary">Lançar</button> <span class="muted" data-cl-msg></span></p></form></details>` : ''}
      <div class="rep-filters">
        <label>De <input type="date" id="clFrom" value="${monthStart()}" /></label><label>Até <input type="date" id="clTo" value="${m.today}" /></label>
        <label>Procurar <input type="search" id="clQ" placeholder="Placa, posto ou quem abasteceu" /></label>
        <label class="bc-radio"><input type="checkbox" id="clAlert" /> Só com alerta</label>
      </div>
      <div id="clFuelTot"></div>
      <div class="table-wrap"><table class="table com-table" id="clFuelTable"></table></div>`;
    const f = $('#clFuelForm');
    if (f) {
      bindWho(f);
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const body = Object.fromEntries(new FormData(f));
        body.full_tank = f.full_tank.checked ? '1' : '0';
        try { const r = await api('/api/combustivel/abastecimentos', { method: 'POST', body }); toast(`Abastecimento lançado${r.last_kml ? ` · ${r.last_kml.toLocaleString('pt-BR')} km/l` : ''}`); cl.preVehicle = Number(body.vehicle_id); renderFuel(); cards(); } catch (err) {
          if (err.data?.code === 'DUPLICADO' && await dsSure(`${err.message}.\nLançar mesmo assim?`)) { try { await api('/api/combustivel/abastecimentos', { method: 'POST', body: { ...body, allow_duplicate: '1' } }); toast('Abastecimento lançado'); renderFuel(); cards(); } catch (e2) { $('[data-cl-msg]', f).textContent = e2.message; } return; }
          $('[data-cl-msg]', f).textContent = err.message;
        }
      });
    }
    for (const id of ['clFrom', 'clTo', 'clAlert']) $(`#${id}`).addEventListener('change', loadFuel);
    let t; $('#clQ').addEventListener('input', () => { clearTimeout(t); t = setTimeout(loadFuel, 300); });
    loadFuel();
  }
  async function loadFuel() {
    try {
      const q = new URLSearchParams({ de: $('#clFrom').value, ate: $('#clTo').value, q: $('#clQ').value, alert: $('#clAlert').checked ? 'sim' : '' });
      const d = await api(`/api/combustivel/abastecimentos?${q}`);
      window.avisoTeto?.('#clFuelTable', d, 'abastecimentos', 'Aparecem os mais recentes do período; os totais acima somam todos os do filtro, não só os que aparecem. Para ver os demais, diminua o período ou procure pela placa, posto ou motorista — a procura olha todos.'); // 219 (P-215a)
      $('#clFuelTot').innerHTML = `<p class="muted small-note">${d.totals.fills} abastecimento(s) · ${liters(d.totals.liters_milli)} · custo da empresa ${brl(d.totals.cost_cents)}${d.totals.alerts ? ` · ⚠️ ${d.totals.alerts} alerta(s)` : ''}</p>`;
      $('#clFuelTable').innerHTML = d.list.length ? `<tr><th>Data</th><th>Placa</th><th>Km</th><th>Litros</th><th>Valor</th><th>R$/L</th><th>Consumo</th><th>Quem / posto</th><th></th></tr>${d.list.map((r) => `
        <tr class="${r.status === 'cancelado' ? 'muted' : ''}"><td>${brDate(r.date)}${r.time ? ` <small>${esc(r.time)}</small>` : ''}</td><td><b>${esc(r.plate)}</b></td><td>${km(r.km)}</td>
        <td>${liters(r.liters_milli)}${r.full_tank ? ' <small title="Tanque cheio">⛽</small>' : ''}<br><small class="muted">${esc(r.fuel_label)}</small></td><td>${brl(r.amount_cents)}${r.paid_by === 'cliente' ? '<br><small class="muted">pago pelo cliente</small>' : ''}</td>
        <td>${brl(r.unit_price_cents)}</td><td>${r.kml != null ? `<b>${r.kml.toLocaleString('pt-BR')} km/l</b><br><small class="muted">${km(r.segment_km)}</small>` : '—'}</td>
        <td>${esc(r.who_name || '—')}${r.station ? `<br><small class="muted">${esc(r.station)}</small>` : ''}${r.source === 'importacao' ? ' <small title="Importado de arquivo">📤</small>' : ''}${r.alerts.length ? `<br>${alertsHtml(r.alerts)}` : ''}</td>
        <td>${r.status === 'cancelado' ? `<small>cancelado: ${esc(r.cancel_reason || '')}</small>` : cl.meta.can_edit ? `<button type="button" class="link" data-cl-fcancel="${r.id}">cancelar</button>` : ''}</td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhum abastecimento no período.</td></tr>';
    } catch (err) { $('#clFuelTable').innerHTML = `<tr><td class="pt-late">${esc(err.message)}</td></tr>`; }
  }

  // ---- pedágios
  function renderToll() {
    const m = cl.meta;
    $('#clBody').innerHTML = `
      ${m.can_edit ? `<details class="fr-box"><summary>➕ Lançar pedágio</summary><form class="pt-new fr-form" id="clTollForm">
        <div class="rep-filters">
          <label>Veículo <select name="vehicle_id" required><option value="">—</option>${listOpt(m.vehicles, cl.preVehicle, vehLabel)}</select></label>
          <label>Data <input type="date" name="date" value="${m.today}" required /></label>
          <label>Hora <input type="time" name="time" /></label>
          <label>Praça <input name="plaza" placeholder="Praça / rodovia" /></label>
          <label>Valor (R$) <input name="amount" inputmode="decimal" required /></label>
          <label>Operadora da tag <input name="provider" placeholder="ex.: nome da operadora" /></label>
          <label>Nº da tag <input name="tag" /></label>
        </div>
        <p class="muted small-note">O sistema procura com quem o carro estava na data (saídas da Frota). Se era locação de cliente, o pedágio fica "repassar ao cliente".</p>
        <p><button class="btn primary">Lançar</button> <span class="muted" data-cl-msg></span></p></form></details>` : ''}
      <div class="rep-filters">
        <label>Mostrar <select id="clCharge"><option value="">Todos do período</option><option value="repassar">A repassar (qualquer data)</option><option value="empresa">Custo da empresa</option><option value="repassado">Repassados</option></select></label>
        <label>De <input type="date" id="clFrom" value="${monthStart()}" /></label><label>Até <input type="date" id="clTo" value="${m.today}" /></label>
        <label>Procurar <input type="search" id="clQ" placeholder="Placa, praça ou cliente" /></label>
        ${m.can_charge ? '<button type="button" class="btn" data-cl="charge">🧾 Conta a receber dos marcados</button>' : ''}
      </div>
      <div id="clTollTot"></div>
      <div class="table-wrap"><table class="table com-table" id="clTollTable"></table></div>`;
    const f = $('#clTollForm');
    if (f) f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(f));
      try { const t = await api('/api/combustivel/pedagios', { method: 'POST', body }); toast(t.charge === 'repassar' ? `Pedágio lançado · repassar a ${t.customer_name || 'cliente'}` : 'Pedágio lançado'); renderToll(); cards(); } catch (err) { $('[data-cl-msg]', f).textContent = err.message; }
    });
    for (const id of ['clFrom', 'clTo', 'clCharge']) $(`#${id}`).addEventListener('change', loadToll);
    let t; $('#clQ').addEventListener('input', () => { clearTimeout(t); t = setTimeout(loadToll, 300); });
    loadToll();
  }
  async function loadToll() {
    try {
      const q = new URLSearchParams({ de: $('#clFrom').value, ate: $('#clTo').value, q: $('#clQ').value, charge: $('#clCharge').value });
      const d = await api(`/api/combustivel/pedagios?${q}`);
      window.avisoTeto?.('#clTollTable', d, 'pedágios', 'Aparecem os mais recentes; os totais acima somam todos os do filtro, não só os que aparecem. Para ver os demais, diminua o período, escolha o destino ou procure pela placa, praça ou cliente — a procura olha todos.'); // 219 (P-215a)
      const ed = cl.meta.can_edit;
      $('#clTollTot').innerHTML = `<p class="muted small-note">${d.totals.tolls} pedágio(s) · ${brl(d.totals.cost_cents)} · a repassar: ${d.totals.to_charge} (${brl(d.totals.to_charge_cents)})</p>`;
      $('#clTollTable').innerHTML = d.list.length ? `<tr><th></th><th>Data</th><th>Placa</th><th>Praça</th><th>Valor</th><th>Com quem estava</th><th>Destino</th><th></th></tr>${d.list.map((x) => `
        <tr class="${x.status === 'cancelado' ? 'muted' : ''}"><td>${x.status === 'ativo' && x.charge === 'repassar' && cl.meta.can_charge ? `<input type="checkbox" data-cl-pick="${x.id}" />` : ''}</td>
        <td>${brDate(x.date)}${x.time ? ` <small>${esc(x.time)}</small>` : ''}</td><td><b>${esc(x.plate)}</b></td><td>${esc(x.plaza || '—')}${x.provider ? `<br><small class="muted">${esc(x.provider)}${x.tag ? ` · tag ${esc(x.tag)}` : ''}</small>` : ''}</td>
        <td>${brl(x.amount_cents)}</td><td>${esc(x.customer_name || '—')}</td>
        <td><span class="fr-al ${x.charge === 'repassar' ? 'fr-al-soon' : x.charge === 'repassado' ? 'fr-al-info' : ''}">${esc(x.charge_label)}</span>${x.fin_entry_id ? ` <small class="muted">conta nº ${x.fin_entry_id}</small>` : ''}</td>
        <td>${x.status === 'cancelado' ? `<small>cancelado: ${esc(x.cancel_reason || '')}</small>` : ed ? `${x.charge === 'repassar' ? `<button type="button" class="link" data-cl-dest="empresa" data-id="${x.id}">custo da empresa</button>` : x.charge === 'empresa' ? `<button type="button" class="link" data-cl-dest="repassar" data-id="${x.id}">repassar</button>` : ''} · <button type="button" class="link" data-cl-tcancel="${x.id}">cancelar</button>` : ''}</td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhum pedágio.</td></tr>';
    } catch (err) { $('#clTollTable').innerHTML = `<tr><td class="pt-late">${esc(err.message)}</td></tr>`; }
  }

  // ---- importação
  function renderImport() {
    const m = cl.meta;
    $('#clBody').innerHTML = `
      <p class="muted small-note">Envie o arquivo exportado do cartão de combustível ou da operadora da tag (CSV ou XLSX). As colunas são reconhecidas pelo título. <b>Combustível:</b> Placa, Data (pode vir com a hora), Litros e Valor (obrigatórias); Hora, Km/Hodômetro, Combustível/Produto, Posto/Estabelecimento, Cartão, Motorista, Tanque cheio. <b>Pedágio:</b> Placa, Data e Valor (obrigatórias); Hora, Praça, Operadora, Tag. A placa precisa estar cadastrada na Frota. Linha repetida (placa + data/hora + valor) é pulada; linha com erro aparece no relatório.</p>
      <form id="clImpForm" class="rep-filters">
        <label>Tipo <select name="kind"><option value="combustivel">⛽ Abastecimentos</option><option value="pedagio">🛣️ Pedágios</option></select></label>
        <label>Arquivo <input type="file" name="file" accept=".csv,.xlsx,.txt" required /></label>
        <label class="bc-radio" title="Quando o arquivo não tem a coluna 'Tanque cheio'"><input type="checkbox" name="full_tank_default" value="1" /> Considerar tanque cheio quando o arquivo não diz</label>
        <button class="btn" type="submit" value="1">🔍 Conferir antes</button>
        <button class="btn primary" type="submit" value="0">📤 Importar</button>
      </form>
      <div id="clImpRes"></div>
      <h4 class="dash-h">Últimas importações</h4><div id="clImpHist"><p class="muted">Carregando…</p></div>`;
    $('#clImpForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const dry = e.submitter?.value === '1';
      fd.set('dry_run', dry ? '1' : '0');
      fd.set('full_tank_default', e.target.full_tank_default.checked ? '1' : '0');
      $('#clImpRes').innerHTML = '<p class="muted">Lendo o arquivo…</p>';
      try {
        const r = await api('/api/combustivel/importar', { method: 'POST', body: fd });
        $('#clImpRes').innerHTML = `<div class="pt-cards">${card(r.lidas, 'Linhas lidas')}${card(r.novas, dry ? 'Seriam lançadas' : 'Lançadas')}${card(r.duplicadas, 'Repetidas (puladas)')}${card(r.erros.length, 'Com erro', true)}</div>
          <p class="muted small-note">Colunas reconhecidas: ${esc(r.colunas.join(', '))}.</p>
          ${r.previa.length ? `<details ${dry ? 'open' : ''}><summary>Prévia (${r.previa.length})</summary><div class="table-wrap"><table class="table com-table"><tr><th>Linha</th><th>Placa</th><th>Data</th><th>Valor</th>${r.kind === 'combustivel' ? '<th>Litros</th><th>Km</th><th>Posto</th><th>Cheio</th>' : '<th>Praça</th>'}</tr>${r.previa.map((p) => `<tr><td>${p.linha}</td><td>${esc(p.placa)}</td><td>${brDate(p.date)} ${esc(p.time || '')}</td><td>${brl(p.amount_cents)}</td>${r.kind === 'combustivel' ? `<td>${liters(p.liters_milli)}</td><td>${km(p.km)}</td><td>${esc(p.station || '')}</td><td>${p.full_tank ? 'sim' : 'não'}</td>` : `<td>${esc(p.plaza || '')}</td>`}</tr>`).join('')}</table></div></details>` : ''}
          ${r.erros.length ? `<h4 class="dash-h">Linhas com erro</h4><div class="table-wrap"><table class="table com-table"><tr><th>Linha</th><th>Placa</th><th>Motivo</th></tr>${r.erros.map((x) => `<tr><td>${x.linha}</td><td>${esc(x.placa)}</td><td>${esc(x.erro)}</td></tr>`).join('')}</table></div>` : ''}
          ${dry ? '<p>Se estiver certo, clique em <b>📤 Importar</b>.</p>' : '<p>✅ Importação concluída.</p>'}`;
        if (!dry) { cards(); loadImports(); }
      } catch (err) { $('#clImpRes').innerHTML = `<p class="pt-late">${esc(err.message)}</p>`; }
    });
    loadImports();
  }
  async function loadImports() {
    try {
      const { list } = await api('/api/combustivel/importacoes');
      $('#clImpHist').innerHTML = list.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Quando</th><th>Tipo</th><th>Arquivo</th><th>Lidas</th><th>Lançadas</th><th>Repetidas</th><th>Erros</th><th>Por</th></tr>${list.map((i) => `<tr><td>${dsDateTime(i.created_at * 1000)}</td><td>${i.kind === 'combustivel' ? '⛽' : '🛣️'}</td><td>${esc(i.file_name || '')}</td><td>${i.rows_read}</td><td>${i.created}</td><td>${i.duplicates}</td><td>${i.errors}</td><td>${esc(i.created_by_name || '')}</td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhuma importação ainda.</p>';
    } catch { $('#clImpHist').innerHTML = ''; }
  }

  // ---- ações
  $('#frComb')?.addEventListener('click', async (e) => {
    const t = e.target;
    const a = t.closest('[data-cl]')?.dataset.cl;
    if (a?.startsWith('tab-')) { cl.tab = a.slice(4); return render(); }
    if (a === 'charge') {
      const ids = $$('[data-cl-pick]:checked').map((x) => Number(x.dataset.clPick));
      if (!ids.length) return dsWarn('Marque os pedágios (do mesmo cliente e da mesma placa) que vão para a conta a receber.');
      const doc = await dsPrompt({ titulo: TITULO_DLG, texto: 'CPF/CNPJ do cliente (deixe em branco para usar o da saída da Frota):', rotulo: 'CPF/CNPJ', tipo: 'text', obrigatorio: false });
      if (doc === null) return;
      const due = await dsPrompt({ titulo: TITULO_DLG, texto: 'Vencimento (opcional):', rotulo: 'Data', tipo: 'date', obrigatorio: false });
      if (due === null) return;
      if (!await dsSure(`Lançar UMA conta a receber em aberto com ${ids.length} pedágio(s)? Ela fica oculta na Minha conta e não é cobrada sozinha.`)) return;
      try { const r = await api('/api/combustivel/pedagios/repassar', { method: 'POST', body: { ids, doc: doc || undefined, due_date: due || '' } }); toast(`Conta a receber nº ${r.fin_entry.id} lançada (${brl(r.fin_entry.amount_cents)})`); loadToll(); cards(); } catch (err) { dsFail(err.message); }
      return;
    }
    const fc = t.closest('[data-cl-fcancel]');
    if (fc) { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo do cancelamento (o lançamento não é apagado):', rotulo: 'Motivo' }); if (!reason) return; try { await api(`/api/combustivel/abastecimentos/${fc.dataset.clFcancel}/cancelar`, { method: 'POST', body: { reason } }); toast('Cancelado'); loadFuel(); cards(); } catch (err) { dsFail(err.message); } return; }
    const tc = t.closest('[data-cl-tcancel]');
    if (tc) { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo do cancelamento (o lançamento não é apagado):', rotulo: 'Motivo' }); if (!reason) return; try { await api(`/api/combustivel/pedagios/${tc.dataset.clTcancel}/cancelar`, { method: 'POST', body: { reason } }); toast('Cancelado'); loadToll(); cards(); } catch (err) { dsFail(err.message); } return; }
    const ds = t.closest('[data-cl-dest]');
    if (ds) { try { await api(`/api/combustivel/pedagios/${ds.dataset.id}/destino`, { method: 'PUT', body: { charge: ds.dataset.clDest } }); toast('Destino alterado'); loadToll(); cards(); } catch (err) { dsFail(err.message); } }
  });

  /** Bloco "⛽ Combustível" no detalhe do veículo (app.js chama). */
  window.clVehicleBox = async (v, box) => {
    if (!box) return;
    try {
      const d = await api(`/api/combustivel/veiculos/${v.id}`);
      const act = d.list.filter((r) => r.status === 'ativo').slice(0, 5);
      box.innerHTML = `<h4 class="dash-h">⛽ Combustível e pedágio</h4>
        <div class="fr-info">
          <div><small class="muted">Consumo médio</small><br>${d.avg_kml != null ? `<b>${d.avg_kml.toLocaleString('pt-BR')} km/l</b> <small class="muted">(${d.segments} medição(ões))</small>` : '—'}</div>
          <div><small class="muted">Último consumo</small><br>${d.last_kml != null ? `${d.last_kml.toLocaleString('pt-BR')} km/l` : '—'}</div>
          <div><small class="muted">No mês</small><br>${liters(d.month.liters_milli)} · ${brl(d.month.cost_cents)}</div>
          <div><small class="muted">Tanque</small><br>${d.vehicle.tank_liters ? `${d.vehicle.tank_liters} L` : '— <small class="muted">(Editar dados)</small>'}</div>
          ${d.alerts ? `<div><small class="muted">Alertas</small><br><span class="fr-al fr-al-soon">${d.alerts}</span></div>` : ''}
          ${d.tolls_to_charge ? `<div><small class="muted">Pedágios a repassar</small><br><span class="fr-al fr-al-soon">${d.tolls_to_charge}</span></div>` : ''}
        </div>
        ${act.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Data</th><th>Km</th><th>Litros</th><th>Valor</th><th>Consumo</th><th>Alertas</th></tr>${act.map((r) => `<tr><td>${brDate(r.date)}</td><td>${km(r.km)}</td><td>${liters(r.liters_milli)}${r.full_tank ? ' ⛽' : ''}</td><td>${brl(r.amount_cents)}</td><td>${r.kml != null ? `${r.kml.toLocaleString('pt-BR')} km/l` : '—'}</td><td>${alertsHtml(r.alerts) || '—'}</td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhum abastecimento lançado.</p>'}
        <p><button type="button" class="btn" data-clv-fuel="${v.id}">⛽ Abastecimentos deste carro</button></p>`;
      box.onclick = (e) => { const b = e.target.closest('[data-clv-fuel]'); if (b) { cl.preVehicle = Number(b.dataset.clvFuel); cl.tab = 'fuel'; onPane().then(() => { $('#clQ').value = v.plate; loadFuel(); }); } };
    } catch { box.innerHTML = ''; }
  };

  // ===================================================================== 🚚 Entregas e retiradas
  const lel = () => $('#frLog');
  const ST = { agendada: 'fr-al-info', em_rota: 'fr-al-soon', concluida: '', cancelada: '' };
  async function lgEnsure(force = false) { if (!lg.meta || force) lg.meta = await api('/api/logistica/meta'); return lg.meta; }
  async function logPane() {
    try { await lgEnsure(true); } catch (err) { lel().innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    renderLog();
  }
  window.logOnPane = logPane;

  function driverFields(m, pre = {}) {
    return `<label>Motorista <select name="driver_kind" data-lg-drv><option value="">—</option>${opt(m.driver, pre.driver_kind || '')}</select></label>
      <label class="hidden" data-drv-emp>Colaborador <select name="driver_employee_id"><option value="">—</option>${listOpt(m.employees, pre.driver_employee_id)}</select></label>
      <label class="hidden" data-drv-user>Usuário <select name="driver_user_id"><option value="">—</option>${listOpt(m.users, pre.driver_user_id)}</select></label>
      <label class="hidden" data-drv-name>Nome <input name="driver_name" value="${esc(pre.driver_kind === 'outro' ? pre.driver_name || '' : '')}" /></label>`;
  }
  function renderLog() {
    const m = lg.meta; const p = lg.pre || {};
    lel().innerHTML = `
      <div class="pt-cards" id="lgCards"></div>
      ${m.can_manage ? `<details class="fr-box" ${lg.pre ? 'open' : ''}><summary>➕ Agendar entrega ou retirada</summary><form class="pt-new fr-form" id="lgForm">
        <div class="rep-filters">
          <label>Tipo <select name="kind">${opt(m.kinds, p.kind || 'entrega')}</select></label>
          <label>Data <input type="date" name="date" value="${p.date || m.today}" required /></label>
          <label>Hora <input type="time" name="time" value="${esc(p.time || '')}" /></label>
          <label>Veículo <select name="vehicle_id"><option value="">—</option>${listOpt(m.vehicles, p.vehicle_id, vehLabel)}</select></label>
        </div>
        <div class="rep-filters">
          <label style="flex:2">Local / endereço <input name="place" value="${esc(p.place || '')}" /></label>
          <label>Cliente <input name="customer_name" value="${esc(p.customer_name || '')}" /></label>
          <label>Telefone <input name="customer_phone" inputmode="tel" value="${esc(p.customer_phone || '')}" /></label>
          <label>Contrato nº <input name="contract_number" value="${esc(p.contract_number || '')}" /></label>
          <input type="hidden" name="reservation_id" value="${esc(p.reservation_id || '')}" />
        </div>
        <div class="rep-filters">${driverFields(m)}<label class="bc-radio"><input type="checkbox" name="create_task" value="1" /> Criar tarefa para o motorista (usuário)</label></div>
        <label>Observação <input name="notes" value="${esc(p.notes || '')}" /></label>
        ${p.reservation_code ? `<p class="muted small-note">Do pedido ${esc(p.reservation_code)}${p.unit_name ? ` · unidade ${esc(p.unit_name)}` : ''}${p.map_url ? ` · <a href="${esc(p.map_url)}" target="_blank" rel="noopener noreferrer">ver no mapa</a>` : ''}. ${p.place ? 'Local, horário e observação vieram do pedido: confira antes de agendar.' : 'O pedido ainda não tem o local: preencha (ou informe no pedido, 🦁 Comercial › Pedidos › 📍 Local de entrega e retirada).'} A tarefa fica ligada ao pedido.</p>` : ''}
        <p><button class="btn primary">Agendar</button> <span class="muted" data-lg-msg></span></p></form></details>` : ''}
      <div class="rep-filters">
        <label>A partir de <input type="date" id="lgFrom" value="${m.today}" /></label>
        <label>Mostrar <select id="lgDays"><option value="1">Só o dia</option><option value="7" selected>7 dias</option><option value="14">14 dias</option><option value="30">30 dias</option></select></label>
        <label>Situação <select id="lgStatus"><option value="">Todas</option><option value="abertas">Em aberto</option>${opt(m.status, '')}</select></label>
        <label class="bc-radio"><input type="checkbox" id="lgMine" /> Só as minhas (motorista)</label>
      </div>
      <div id="lgList"></div>
      <h4 class="dash-h">💡 Sugestões sem agendamento</h4>
      <p class="muted small-note">Reservas aprovadas/confirmadas (início = entrega, fim = retirada) e saídas da Frota com devolução prevista no período, com o endereço, o horário combinado e a unidade informados no pedido. Pedido com retirada/devolução "na loja" não aparece. Nada é agendado sozinho: clique em Agendar para aceitar.</p>
      <div id="lgSug"><p class="muted">Carregando…</p></div>`;
    const f = $('#lgForm');
    if (f) {
      const sel = f.querySelector('[data-lg-drv]');
      const upd = () => { f.querySelector('[data-drv-emp]').classList.toggle('hidden', sel.value !== 'colaborador'); f.querySelector('[data-drv-user]').classList.toggle('hidden', sel.value !== 'usuario'); f.querySelector('[data-drv-name]').classList.toggle('hidden', sel.value !== 'outro'); };
      sel.addEventListener('change', upd); upd();
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const body = Object.fromEntries(new FormData(f));
        body.create_task = f.create_task.checked ? '1' : '0';
        if (!body.reservation_id) delete body.reservation_id;
        try { await api('/api/logistica/tarefas', { method: 'POST', body }); toast('Agendado'); lg.pre = null; renderLog(); } catch (err) { $('[data-lg-msg]', f).textContent = err.message; }
      });
    }
    for (const id of ['lgFrom', 'lgDays', 'lgStatus', 'lgMine']) $(`#${id}`).addEventListener('change', () => { loadLog(); loadSug(); });
    loadLog(); loadSug(); lgCards();
    if (typeof frPane === 'function') frPane('frLog');
  }
  async function lgCards() {
    try {
      const s = await api('/api/logistica/resumo');
      $('#lgCards').innerHTML = card(s.entregas_hoje, 'Entregas hoje') + card(s.retiradas_hoje, 'Retiradas hoje') + card(s.concluidas_hoje, 'Concluídas hoje') + card(s.em_rota, 'Em rota') + card(s.atrasadas, 'Atrasadas', true);
      const cnt = $('#logCount'); if (cnt) { const n = s.entregas_hoje + s.retiradas_hoje - s.concluidas_hoje + s.atrasadas; cnt.textContent = n; cnt.classList.toggle('hidden', n <= 0); }
    } catch { /* segue */ }
  }
  async function loadLog() {
    const m = lg.meta;
    try {
      const q = new URLSearchParams({ from: $('#lgFrom').value, days: $('#lgDays').value, status: $('#lgStatus').value, driver: $('#lgMine').checked ? String(m.me) : '' });
      const d = await api(`/api/logistica/agenda?${q}`);
      const days = Object.keys(d.by_day).sort((a, b) => (a === 'atrasadas' ? -1 : b === 'atrasadas' ? 1 : a.localeCompare(b)));
      $('#lgList').innerHTML = days.length ? days.map((day) => `<h4 class="dash-h">${day === 'atrasadas' ? '⚠️ Atrasadas' : `📅 ${brDate(day)}${day === m.today ? ' (hoje)' : ''}`}</h4>
        <div class="table-wrap"><table class="table com-table"><tr><th>Hora</th><th>Tipo</th><th>Veículo</th><th>Cliente / local</th><th>Motorista</th><th>Situação</th><th></th></tr>${d.by_day[day].map((r) => row(r)).join('')}</table></div>`).join('')
        : '<p class="muted">Nada agendado no período.</p>';
    } catch (err) { $('#lgList').innerHTML = `<p class="pt-late">${esc(err.message)}</p>`; }
  }
  function row(r) {
    const m = lg.meta;
    const mine = r.driver_user_id && r.driver_user_id === m.me;
    const canMove = m.can_manage || mine;
    const open = ['agendada', 'em_rota'].includes(r.status);
    return `<tr data-lg-row="${r.id}"><td>${r.late ? `${brDate(r.date)} ` : ''}${esc(r.time || '—')}</td><td>${r.kind === 'entrega' ? '📦' : '↩️'} ${esc(r.kind_label)}</td>
      <td>${r.plate ? `<b>${esc(r.plate)}</b>` : '—'}</td>
      <td>${esc(r.customer_name || '—')}${r.customer_phone ? ` <small class="muted">${esc(fmtTel(r.customer_phone))}</small>` : ''}${r.place ? `<br><small>📍 ${esc(r.place)}</small>` : ''}${r.contract_number ? `<br><small class="muted">contrato ${esc(r.contract_number)}</small>` : r.reservation_code ? `<br><small class="muted">reserva ${esc(r.reservation_code)}</small>` : ''}</td>
      <td>${esc(r.driver_name || '—')}${r.task_id ? ' <small title="Tem tarefa">📋</small>' : ''}</td>
      <td><span class="fr-al ${ST[r.status] || ''}">${esc(r.status_label)}</span>${r.late ? ' <span class="fr-al fr-al-late">atrasada</span>' : ''}${r.status === 'concluida' ? `<br><small class="muted">${r.km != null ? km(r.km) : ''}${r.fuel_label ? ` · ${esc(r.fuel_label)}` : ''}</small>` : ''}${r.inspection_id ? `<br><button type="button" class="link" data-lg-insp="${r.inspection_id}">📸 vistoria</button>` : ''}${r.status === 'cancelada' ? `<br><small class="muted">${esc(r.cancel_reason || '')}</small>` : ''}</td>
      <td>${open && canMove ? `${r.status === 'agendada' ? `<button type="button" class="btn small" data-lg-go="${r.id}">🚚 Saiu</button> ` : ''}<details class="fr-box" style="display:inline-block"><summary>✅ Concluir</summary><form data-lg-done="${r.id}" class="rep-filters">
          <label>Km <input name="km" inputmode="numeric" /></label><label>Combustível <select name="fuel"><option value="">—</option>${m.fuel.map((l, i) => `<option value="${i}">${esc(l)}</option>`).join('')}</select></label>
          <label>Obs. <input name="notes" /></label><button class="btn primary small">Concluir</button></form></details>` : ''}
        ${open && m.can_manage ? ` <button type="button" class="link" data-lg-cancel="${r.id}">cancelar</button>${r.driver_user_id && !r.task_id ? ` · <button type="button" class="link" data-lg-task="${r.id}">📋 tarefa</button>` : ''}` : ''}</td></tr>`;
  }
  async function loadSug() {
    try {
      const d = await api(`/api/logistica/sugestoes?${new URLSearchParams({ from: $('#lgFrom').value, days: $('#lgDays').value })}`);
      lg.sug = d.list;
      $('#lgSug').innerHTML = d.list.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Data</th><th>Tipo</th><th>Origem</th><th>Cliente</th><th></th></tr>${d.list.map((s, i) => `<tr><td>${brDate(s.date)} ${esc(s.time || '')}</td><td>${esc(s.kind_label)}</td>
        <td>${s.source === 'reserva' ? `Reserva ${esc(s.reservation_code)}${s.contract_number ? ` · contrato ${esc(s.contract_number)}` : ''}` : `Frota ${esc(s.plate)}${s.contract_number ? ` · ${esc(s.contract_number)}` : ''}${s.reservation_code ? ` · pedido ${esc(s.reservation_code)}` : ''}`}</td><td>${esc(s.customer_name || '—')}${s.place ? `<br><small>📍 ${esc(s.place)}</small>` : ''}${s.unit_name ? `<br><small class="muted">unidade ${esc(s.unit_name)}</small>` : ''}</td>
        <td>${lg.meta.can_manage ? `<button type="button" class="btn small" data-lg-sug="${i}">Agendar</button>` : ''}</td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhuma sugestão no período.</p>';
    } catch (err) { $('#lgSug').innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
  }
  $('#frLog')?.addEventListener('click', async (e) => {
    const t = e.target;
    const go = t.closest('[data-lg-go]');
    if (go) { try { await api(`/api/logistica/tarefas/${go.dataset.lgGo}/situacao`, { method: 'POST', body: { status: 'em_rota' } }); toast('Em rota'); loadLog(); lgCards(); } catch (err) { dsFail(err.message); } return; }
    const c = t.closest('[data-lg-cancel]');
    if (c) { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo do cancelamento:', rotulo: 'Motivo' }); if (!reason) return; try { await api(`/api/logistica/tarefas/${c.dataset.lgCancel}/situacao`, { method: 'POST', body: { status: 'cancelada', reason } }); toast('Cancelada'); loadLog(); loadSug(); lgCards(); } catch (err) { dsFail(err.message); } return; }
    const tk = t.closest('[data-lg-task]');
    if (tk) { try { await api(`/api/logistica/tarefas/${tk.dataset.lgTask}/tarefa`, { method: 'POST' }); toast('Tarefa criada para o motorista'); loadLog(); } catch (err) { dsFail(err.message); } return; }
    const sg = t.closest('[data-lg-sug]');
    if (sg) { lg.pre = { ...lg.sug[Number(sg.dataset.lgSug)] }; return renderLog(); }
    const ins = t.closest('[data-lg-insp]');
    if (ins && typeof openVistoria === 'function') openVistoria(Number(ins.dataset.lgInsp));
  });
  $('#frLog')?.addEventListener('submit', async (e) => {
    const f = e.target.closest('[data-lg-done]'); if (!f) return;
    e.preventDefault();
    const body = Object.fromEntries(new FormData(f));
    try { await api(`/api/logistica/tarefas/${f.dataset.lgDone}/situacao`, { method: 'POST', body: { ...body, status: 'concluida' } }); toast('Concluída'); loadLog(); lgCards(); } catch (err) { dsFail(err.message); }
  });
  window.logOpen = async () => { try { await lgEnsure(); } catch (err) { return dsFail(err.message); } openDlg(); logPane(); };
})();
