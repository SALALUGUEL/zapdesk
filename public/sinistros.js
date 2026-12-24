// Frota › 🛡️ Sinistros e seguros (Missão M10): apólices (por veículo ou de frota) com alerta de vencimento,
// sinistros com andamento, terceiros, valores, decisões humanas com dinheiro, carro "Sinistrado", OS do conserto,
// anexos cifrados e histórico. Também mostra sinistros e apólices no detalhe do veículo.
// Usa os utilitários globais de app.js: $, $$, api, esc, toast, frPane. Documentação: docs/SINISTROS.md
(() => {
  // 134: diálogos do padrão SAL (public/ds.js) no lugar de alert/confirm/prompt do navegador
  const dsSure = (texto) => dsConfirm({ titulo: 'Confirmar', texto, confirmar: 'Confirmar' });
  const TITULO_DLG = 'Informe'; // título dos diálogos deste módulo (dsPrompt/dsConfirm direto, 148)
  const dsFail = (m) => dsToast(String(m ?? ''), 'danger');
  const dsWarn = (m) => dsToast(String(m ?? ''), 'warn');
  const sn = { meta: null, cur: null, curPol: null, tab: 'sin' };
  const brl = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const brDT = (ts) => new Date(ts * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
  const money2 = (c) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));
  const opt = (obj, cur) => Object.entries(obj).map(([k, v]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const ST_CLASS = { aberto: 'fr-al-info', em_analise: 'fr-al-soon', aguardando_seguradora: 'fr-al-soon', aprovado: 'fr-al-info', indenizado: '', negado: 'fr-al-late', encerrado: '', cancelado: '' };
  const VG_CLASS = { futura: 'fr-al-info', vigente: '', vencendo: 'fr-al-soon', vencida: 'fr-al-late', cancelada: '' };
  const badge = (c) => `<span class="fr-al ${ST_CLASS[c.status] || ''}">${esc(c.status_label)}</span>`;
  const vbadge = (p) => `<span class="fr-al ${VG_CLASS[p.vigencia] || ''}">${esc(p.vigencia_label)}</span>`;
  const el = () => $('#frSin');
  const vehOpt = (cur) => sn.meta.vehicles.map((v) => `<option value="${v.id}"${Number(cur) === v.id ? ' selected' : ''}>${esc(v.plate)} · ${esc([v.brand, v.model, v.year].filter(Boolean).join(' '))}</option>`).join('');

  async function ensure(force = false) {
    if (!sn.meta || force) sn.meta = await api('/api/sinistros/meta');
    return sn.meta;
  }
  function show() { if (typeof frPane === 'function') frPane('frSin'); }
  const openDlg = () => { if (!$('#frotaDlg').open) $('#frotaDlg').showModal(); };

  // ======================================================== lista
  async function onPane() {
    try { await ensure(true); } catch (err) { el().innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    renderList();
  }
  window.sinOnPane = onPane;

  function renderList() {
    const m = sn.meta;
    el().innerHTML = `
      <div class="pt-cards" id="snCards"></div>
      <div class="row wrap" style="gap:6px;margin:6px 0">
        <button type="button" class="btn ${sn.tab === 'sin' ? 'primary' : ''}" data-sn="tab-sin">🚨 Sinistros</button>
        <button type="button" class="btn ${sn.tab === 'apo' ? 'primary' : ''}" data-sn="tab-apo">📄 Apólices de seguro</button>
      </div>
      <div id="snBody"></div>
      <p class="muted small-note">Sem integração com seguradoras: tudo é lançado à mão. <b>Decisões com dinheiro</b> (aprovação/negativa e indenização da seguradora, cobrar o cliente) só por quem tem a permissão <b>Decide sinistros</b>; o Lion nunca decide. Nenhum valor é pago ou cobrado sozinho: no máximo fica uma conta <b>em aberto</b> no 💰 Financeiro.</p>`;
    if (sn.tab === 'sin') {
      $('#snBody').innerHTML = `<div class="rep-filters">
          <label>Situação <select id="snStatus"><option value="abertos">Em aberto</option>${opt(m.status, '')}<option value="">Todos</option></select></label>
          <label>Procurar <input type="search" id="snQ" placeholder="Placa, nº SIN, cliente, B.O." /></label>
          ${m.can_edit ? '<button type="button" class="btn primary" data-sn="novo">➕ Registrar sinistro</button>' : ''}
        </div>
        <div class="table-wrap"><table class="table com-table" id="snTable"></table></div>`;
      $('#snStatus').addEventListener('change', loadClaims);
      let t; $('#snQ').addEventListener('input', () => { clearTimeout(t); t = setTimeout(loadClaims, 300); });
      loadClaims();
    } else {
      $('#snBody').innerHTML = `<h4 class="dash-h">⚠️ Vencendo em ${m.warn_days} dias ou vencidas sem renovação</h4><div id="snExp"><p class="muted">Carregando…</p></div>
        <div class="rep-filters">
          <label>Vigência <select id="apVig"><option value="ativas">Ativas (não vencidas)</option><option value="vencendo">Vencendo em ${m.warn_days} dias</option><option value="vencidas">Vencidas</option><option value="canceladas">Canceladas</option><option value="">Todas</option></select></label>
          <label>Procurar <input type="search" id="apQ" placeholder="Nº, seguradora, corretor ou placa" /></label>
          ${m.can_edit ? '<button type="button" class="btn primary" data-sn="nova-apolice">➕ Nova apólice</button>' : ''}
        </div>
        <div class="table-wrap"><table class="table com-table" id="apTable"></table></div>`;
      $('#apVig').addEventListener('change', loadPolicies);
      let t; $('#apQ').addEventListener('input', () => { clearTimeout(t); t = setTimeout(loadPolicies, 300); });
      loadPolicies(); loadExpiring();
    }
    cards();
    show();
  }
  async function cards() {
    try {
      const s = await api('/api/sinistros/resumo');
      const c = (n, label, alert) => `<div class="pt-card ${alert && n ? 'pt-card-late' : ''}" style="cursor:default"><b>${n}</b><span>${label}</span></div>`;
      $('#snCards').innerHTML = c(s.sinistros_abertos, 'Sinistros em aberto') + c(s.aguardando_seguradora, 'Aguardando seguradora') + c(s.carros_imobilizados, 'Carros sinistrados', true)
        + c(s.apolices_vigentes, 'Apólices vigentes') + c(s.apolices_vencendo, `Vencendo em ${sn.meta.warn_days} dias`, true) + c(s.apolices_vencidas, 'Vencidas sem renovação', true)
        + `<div class="pt-card" style="cursor:default"><b>${brl(s.indenizado_mes_cents)}</b><span>Indenizado no mês</span></div>`;
      const n = s.apolices_vencendo + s.apolices_vencidas + s.aguardando_seguradora;
      const cnt = $('#sinCount'); if (cnt) { cnt.textContent = n; cnt.classList.toggle('hidden', !n); }
    } catch { /* segue */ }
  }
  async function loadClaims() {
    const q = new URLSearchParams({ status: $('#snStatus').value, q: $('#snQ').value });
    try {
      const r = await api(`/api/sinistros/sinistros?${q}`); const { list } = r;
      window.avisoTeto?.('#snTable', r, 'sinistros', 'Os em aberto vêm primeiro. Para achar os demais, escolha a situação ou procure pela placa, número, cliente ou boletim — a procura olha todos.'); // 221 (P-219a)
      $('#snTable').innerHTML = list.length ? `<tr><th>Nº</th><th>Veículo</th><th>Tipo</th><th>Data</th><th>Cliente / condutor</th><th>Situação</th><th>Valores</th></tr>${list.map((c) => `
        <tr class="fr-row" data-sn-id="${c.id}"><td><b>${esc(c.code)}</b></td><td><b>${esc(c.plate)}</b> <small class="muted">${esc(c.vehicle_label)}</small>${c.vehicle_blocked ? '<br><span class="fr-st fr-st-sinistrado">Sinistrado</span>' : ''}</td>
        <td>${esc(c.kind_label)}</td><td>${brDate(c.occurred_date)}</td><td>${esc(c.customer_name || c.driver_name || '—')}</td><td>${badge(c)}</td>
        <td><small>${c.estimated_cents != null ? `estimado ${brl(c.estimated_cents)}` : ''}${c.indemnity_cents != null ? `<br>indenizado ${brl(c.indemnity_cents)}` : ''}${c.charged_cents != null ? `<br>cobrado ${brl(c.charged_cents)}` : ''}</small></td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhum sinistro com esse filtro.</td></tr>';
    } catch (err) { $('#snTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }
  const polRow = (p) => `<tr class="fr-row" data-ap-id="${p.id}"><td><b>${esc(p.policy_number)}</b><br><small class="muted">${esc(p.scope_label)}</small></td><td>${esc(p.insurer_name)}${p.broker_name ? `<br><small class="muted">corretor ${esc(p.broker_name)}</small>` : ''}</td>
    <td>${esc(p.plates || '—')}</td><td>${brDate(p.start_date)} a ${brDate(p.end_date)}<br>${vbadge(p)}${p.uncovered ? `<br><small class="muted">sem seguro: ${esc(p.uncovered.join(', '))}</small>` : ''}</td><td>${brl(p.franchise_cents)}</td><td>${brl(p.premium_cents)}</td></tr>`;
  const polHead = '<tr><th>Apólice</th><th>Seguradora</th><th>Veículos</th><th>Vigência</th><th>Franquia</th><th>Prêmio</th></tr>';
  async function loadPolicies() {
    const q = new URLSearchParams({ vigencia: $('#apVig').value, q: $('#apQ').value });
    try {
      const r = await api(`/api/sinistros/apolices?${q}`); const { list } = r;
      window.avisoTeto?.('#apTable', r, 'apólices', 'Aparecem as de vencimento mais próximo. Para achar as demais, escolha a vigência ou procure pelo número, seguradora ou placa — a procura olha todas.'); // 221 (P-219a)
      $('#apTable').innerHTML = list.length ? polHead + list.map(polRow).join('') : '<tr><td class="muted">Nenhuma apólice com esse filtro.</td></tr>';
    } catch (err) { $('#apTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }
  async function loadExpiring() {
    try {
      const { list } = await api('/api/sinistros/vencendo');
      $('#snExp').innerHTML = list.length ? `<div class="table-wrap"><table class="table com-table">${polHead}${list.map(polRow).join('')}</table></div>` : '<p class="muted">✅ Nenhuma apólice vencendo ou vencida sem renovação.</p>';
    } catch (err) { $('#snExp').textContent = err.message; }
  }

  // ======================================================== sinistro: novo / editar
  function thirdRow(t = {}) {
    return `<tr data-sn-third><td><input name="name" maxlength="160" value="${esc(t.name || '')}" placeholder="Nome" /></td><td><input name="doc" maxlength="18" value="${esc(t.doc || '')}" placeholder="CPF/CNPJ" style="width:120px" /></td>
      <td><input name="phone" maxlength="20" value="${esc(t.phone || '')}" placeholder="Telefone" style="width:110px" /></td><td><input name="plate" maxlength="8" value="${esc(t.plate || '')}" placeholder="Placa" style="width:80px" /></td>
      <td><input name="vehicle" maxlength="120" value="${esc(t.vehicle || '')}" placeholder="Veículo" /></td><td><input name="insurer" maxlength="120" value="${esc(t.insurer || '')}" placeholder="Seguradora dele" /></td>
      <td><input name="notes" maxlength="500" value="${esc(t.notes || '')}" placeholder="Obs." /></td><td><button type="button" class="btn small" data-sn="tirar-terceiro">✕</button></td></tr>`;
  }
  const thirdsOf = (f) => $$('[data-sn-third]', f).map((tr) => Object.fromEntries(['name', 'doc', 'phone', 'plate', 'vehicle', 'insurer', 'notes'].map((k) => [k, $(`[name=${k}]`, tr).value])))
    .filter((t) => Object.values(t).some((v) => v.trim()));
  function claimFields(c = {}) {
    const m = sn.meta;
    return `<div class="rep-filters">
        <label>Tipo * <select name="kind">${opt(m.kinds, c.kind || 'colisao')}</select></label>
        <label>Data * <input type="date" name="occurred_date" value="${c.occurred_date || m.today}" max="${m.today}" /></label>
        <label>Hora <input type="time" name="occurred_time" value="${esc(c.occurred_time || '')}" /></label>
        <label>Local <input name="place" maxlength="300" value="${esc(c.place || '')}" placeholder="Rua, cidade" /></label>
      </div>
      <label>O que aconteceu * <textarea name="description" rows="3" maxlength="3000">${esc(c.description || '')}</textarea></label>
      <div class="rep-filters">
        <label>Nº do B.O. <input name="police_report" maxlength="60" value="${esc(c.police_report || '')}" /></label>
        <label>Nº do sinistro na seguradora <input name="insurer_claim_number" maxlength="60" value="${esc(c.insurer_claim_number || '')}" /></label>
        <label>Condutor <input name="driver_name" maxlength="160" value="${esc(c.driver_name || '')}" /></label>
        <label>CPF do condutor <input name="driver_doc" maxlength="14" inputmode="numeric" value="${esc(c.driver_doc || '')}" /></label>
      </div>
      <div class="rep-filters">
        <label>Cliente <input name="customer_name" maxlength="160" value="${esc(c.customer_name || '')}" /></label>
        <label>CPF/CNPJ do cliente (liga ao CRM) <input name="customer_doc" maxlength="18" inputmode="numeric" value="${esc(c.customer?.doc || '')}" /></label>
        <label>Nº do contrato (se houver) <input name="contract_number" maxlength="40" value="${esc(c.contract?.number || '')}" /></label>
        <label>Apólice acionada <select name="policy_id"><option value="">— nenhuma —</option>${c.policy_id ? `<option value="${c.policy_id}" selected>${esc(c.policy_number || '')}</option>` : ''}</select></label>
      </div>
      <div class="rep-filters">
        <label>Franquia (R$) <input name="franchise" inputmode="decimal" value="${money2(c.franchise_cents)}" /></label>
        <label>Valor estimado do dano (R$) <input name="estimated" inputmode="decimal" value="${money2(c.estimated_cents)}" /></label>
      </div>
      <p class="small-note" data-sn-sug></p>
      <h4 class="dash-h">Terceiros envolvidos</h4>
      <div class="table-wrap"><table class="table com-table" data-sn-thirds>${(c.third_parties || []).map(thirdRow).join('')}</table></div>
      <p><button type="button" class="btn small" data-sn="mais-terceiro">➕ Terceiro</button></p>`;
  }
  async function fillSuggest(f, vehicleId, cur = {}) {
    const box = $('[data-sn-sug]', f);
    if (!vehicleId) { box.textContent = ''; return; }
    try {
      const s = await api(`/api/sinistros/sugestao?vehicle_id=${vehicleId}&date=${f.occurred_date.value}`);
      const sel = f.policy_id;
      const want = cur.policy_id !== undefined ? cur.policy_id : s.policy?.id;
      sel.innerHTML = `<option value="">— nenhuma —</option>${s.policies.map((p) => `<option value="${p.id}"${p.id === want ? ' selected' : ''}>${esc(p.policy_number)} · ${esc(p.insurer_name)} (até ${brDate(p.end_date)})${p.status === 'cancelada' ? ' — cancelada' : ''}</option>`).join('')}`;
      const parts = [];
      if (s.use) parts.push(`🔑 Na data o carro estava com <b>${esc(s.use.customer_name || '—')}</b> (saída ${brDate(s.use.start_date)}${s.use.contract_ref ? ` · ${esc(s.use.contract_ref)}` : ''}).`);
      if (s.contracts?.length) parts.push(`Contratos do cliente: ${s.contracts.map((k) => esc(k.number)).join(', ')}.`);
      if (s.policy) parts.push(`🛡️ Apólice vigente: ${esc(s.policy.policy_number)} (${esc(s.policy.insurer_name)}), franquia ${brl(s.policy.franchise_cents)}.`);
      else parts.push('Nenhuma apólice vigente para este carro na data.');
      box.innerHTML = parts.join(' ');
      if (!cur.id) {
        if (s.use && !f.customer_name.value) f.customer_name.value = s.use.customer_name || '';
        if (s.use?.doc && !f.customer_doc.value) f.customer_doc.value = s.use.doc;
        if (s.policy && !f.franchise.value && s.policy.franchise_cents != null) f.franchise.value = money2(s.policy.franchise_cents);
        if (s.contracts?.length === 1 && !f.contract_number.value) f.contract_number.value = s.contracts[0].number;
      }
    } catch (err) { box.textContent = err.message; }
  }
  function formClaim(pre = {}) {
    el().innerHTML = `<form class="pt-new" id="snNewForm" novalidate>
      <p><button type="button" class="link" data-sn="lista">← Voltar</button></p>
      <h3 style="margin:4px 0">🚨 Registrar sinistro</h3>
      <div class="rep-filters"><label>Veículo * <select name="vehicle_id"><option value="">— escolha —</option>${vehOpt(pre.vehicle_id)}</select></label>
        <label class="check"><input type="checkbox" name="vehicle_blocked" value="1" /> Carro parado (fica "Sinistrado" na Frota; roubo/furto sempre fica)</label></div>
      ${claimFields({})}
      <p class="pt-new-actions"><button class="btn primary">Registrar</button> <span class="muted" data-sn-msg></span></p>
    </form>`;
    const f = $('#snNewForm');
    const sug = () => fillSuggest(f, f.vehicle_id.value);
    f.vehicle_id.onchange = sug; f.occurred_date.onchange = sug;
    if (pre.vehicle_id) sug();
    f.onsubmit = async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(f)); body.third_parties = thirdsOf(f); body.vehicle_blocked = f.vehicle_blocked.checked ? '1' : '0';
      try { const c = await api('/api/sinistros/sinistros', { method: 'POST', body }); toast(`${c.code} registrado`); renderClaim(c); window.refreshFrotaBadge?.(); }
      catch (err) { $('[data-sn-msg]', f).textContent = err.message; }
    };
    show();
  }

  // ======================================================== sinistro: detalhe
  async function openClaim(id) { try { await ensure(); renderClaim(await api(`/api/sinistros/sinistros/${id}`)); } catch (err) { dsFail(err.message); } }
  window.sinOpen = async (id) => { try { await ensure(); } catch (err) { return dsFail(err.message); } openDlg(); return openClaim(id); };
  window.sinNew = async (pre = {}) => { try { await ensure(true); } catch (err) { return dsFail(err.message); } openDlg(); formClaim(pre); };

  function renderClaim(c) {
    sn.cur = c;
    const m = sn.meta; const ed = c.can_edit && c.open;
    const info = (l, x) => `<div><small class="muted">${l}</small><br>${x ?? '—'}</div>`;
    el().innerHTML = `
      <p><button type="button" class="link" data-sn="lista">← Voltar aos sinistros</button></p>
      <h3 style="margin:4px 0">🚨 ${esc(c.code)} · ${esc(c.plate)} <small class="muted">${esc(c.vehicle_label)}</small> ${badge(c)} ${c.vehicle_blocked ? '<span class="fr-st fr-st-sinistrado">Carro sinistrado</span>' : ''}</h3>
      <div class="fr-info">
        ${info('Tipo', esc(c.kind_label))}${info('Data', `${brDate(c.occurred_date)}${c.occurred_time ? ` ${esc(c.occurred_time)}` : ''}`)}${info('Local', esc(c.place || '—'))}
        ${info('B.O.', esc(c.police_report || '—'))}${info('Nº na seguradora', esc(c.insurer_claim_number || '—'))}
        ${info('Condutor', `${esc(c.driver_name || '—')}${c.driver_doc ? `<br><small class="muted">${esc(c.driver_doc)}</small>` : ''}`)}
        ${info('Cliente', `${esc(c.customer_name || '—')}${c.customer ? '<br><small class="muted">no CRM</small>' : ''}`)}
        ${info('Saída da Frota', c.use ? `${esc(c.use.customer_name || '—')}<br><small class="muted">${brDate(c.use.start_date)}${c.use.returned_at ? ` → ${brDate(c.use.returned_at)}` : ' (em aberto)'}</small>` : '—')}
        ${info('Contrato / reserva', `${c.contract ? esc(c.contract.number) : '—'}${c.reservation ? `<br><small class="muted">reserva ${esc(c.reservation.code)}</small>` : ''}`)}
        ${info('Apólice', c.policy_id ? `<button type="button" class="link" data-ap-open="${c.policy_id}">${esc(c.policy_number)}</button><br><small class="muted">${esc(c.insurer_name || '')}</small>` : '—')}
        ${info('Franquia', brl(c.franchise_cents))}${info('Estimado', brl(c.estimated_cents))}
        ${info('Aprovado pela seguradora', c.insurer_approved_cents != null ? brl(c.insurer_approved_cents) : '—')}
        ${info('Indenizado', c.indemnity_cents != null ? `${brl(c.indemnity_cents)}<br><small class="muted">${brDate(c.indemnity_date)}</small>` : '—')}
        ${info('Cobrado do cliente', c.charged_cents != null ? `${brl(c.charged_cents)}<br><small class="muted">por ${esc(c.charged_by_name || '?')} em ${brDT(c.charged_at)}</small>` : '—')}
        ${info('Decisão registrada por', c.decided_at ? `${esc(c.decided_by_name || '?')}<br><small class="muted">${brDT(c.decided_at)}</small>` : '—')}
        ${info('OS do conserto', c.work_order ? `<button type="button" class="link" data-sn-os="${c.work_order.id}">${esc(c.work_order.code)}</button><br><small class="muted">${esc(c.work_order.status)}</small>` : '—')}
        ${info('Registrado por', `${esc(c.created_by_name || '—')}<br><small class="muted">${brDT(c.created_at)}</small>`)}
      </div>
      <p class="small-note" style="white-space:pre-wrap"><b>O que aconteceu:</b> ${esc(c.description)}</p>
      ${c.decision_note ? `<p class="small-note"><b>Decisão / seguradora:</b> ${esc(c.decision_note)}</p>` : ''}
      ${c.cancel_reason ? `<p class="fr-al fr-al-late">Cancelado: ${esc(c.cancel_reason)}</p>` : ''}
      ${c.close_note ? `<p class="small-note"><b>Encerramento:</b> ${esc(c.close_note)}</p>` : ''}
      ${c.charge_fin_entry ? `<p class="small-note">💰 Conta a receber no Financeiro: ${brl(c.charge_fin_entry.amount_cents)} · ${c.charge_fin_entry.status === 'pago' ? `recebida em ${brDate(c.charge_fin_entry.paid_at)}` : c.charge_fin_entry.status === 'cancelado' ? 'cancelada' : `em aberto${c.charge_fin_entry.due_date ? `, vence ${brDate(c.charge_fin_entry.due_date)}` : ''}`}</p>` : ''}

      <h4 class="dash-h">Terceiros envolvidos</h4>
      ${c.third_parties.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Nome</th><th>Documento</th><th>Telefone</th><th>Placa / veículo</th><th>Seguradora</th><th>Obs.</th></tr>${c.third_parties.map((t) => `<tr><td>${esc(t.name || '—')}</td><td>${esc(t.doc || '')}</td><td>${esc(fmtTel(t.phone))}</td><td>${esc([t.plate, t.vehicle].filter(Boolean).join(' · '))}</td><td>${esc(t.insurer || '')}</td><td>${esc(t.notes || '')}</td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhum terceiro informado.</p>'}

      ${ed ? `<details class="fr-box"><summary>✏️ Editar dados do sinistro</summary><form class="pt-new" data-sn-form="editar">${claimFields(c)}<p><button class="btn primary">Salvar</button></p></form></details>` : ''}

      <div class="row wrap" style="gap:6px;margin:10px 0">
        ${ed ? c.next_status.map((s) => `<button type="button" class="btn ${s === 'encerrado' ? '' : 'primary'}" data-sn-move="${s}">${s === 'encerrado' ? '🏁 Encerrar' : `➡️ ${esc(m.status[s])}`}</button>`).join('') : ''}
        ${ed && !c.vehicle_blocked ? '<button type="button" class="btn" data-sn="imobilizar">🚧 Carro parado (Sinistrado)</button>' : ''}
        ${ed && c.vehicle_blocked ? '<button type="button" class="btn" data-sn="liberar">✅ Liberar carro na Frota</button>' : ''}
        ${ed && c.can_os && (!c.work_order || c.work_order.status === 'cancelada') ? '<button type="button" class="btn" data-sn="os">🔧 Abrir OS de sinistro</button>' : ''}
        ${ed ? '<button type="button" class="btn" data-sn="cancelar">🚫 Cancelar</button>' : ''}
      </div>

      ${c.decisions.length && c.can_decide ? `<form class="pt-new" data-sn-form="decisao"><strong>⚖️ Decisão da seguradora</strong> <small class="muted">(decisão humana; fica registrado quem e quando)</small>
        <div class="rep-filters"><label>Decisão <select name="decision">${c.decisions.map((d) => `<option value="${d}">${esc(m.status[d])}</option>`).join('')}</select></label>
          <label>Valor (R$) <input name="amount" inputmode="decimal" value="${money2(c.status === 'aprovado' ? c.insurer_approved_cents : c.estimated_cents)}" /></label>
          <label>Data <input type="date" name="date" value="${m.today}" /></label></div>
        <label>Observação / motivo (obrigatório se negado) <input name="note" maxlength="500" /></label>
        <p><button class="btn primary">Registrar decisão</button></p></form>` : c.decisions.length ? '<p class="muted small-note">Decisões com dinheiro (aprovação, negativa, indenização) ficam para quem tem a permissão "Decide sinistros".</p>' : ''}

      ${c.can_decide && c.status !== 'cancelado' ? `<details class="fr-box"><summary>🧾 Cobrar o cliente (franquia / avaria)</summary><form class="pt-new" data-sn-form="cobrar">
        <div class="rep-filters"><label>Valor (R$) <input name="amount" inputmode="decimal" value="${money2(c.charged_cents ?? c.franchise_cents)}" /></label>
          <label>Observação <input name="note" maxlength="500" /></label></div>
        ${m.can_fin ? `<div class="rep-filters"><label class="check"><input type="checkbox" name="lancamento" value="1" /> Lançar conta a receber no 💰 Financeiro (fica em aberto e oculta na Minha conta)</label>
          <label>CPF/CNPJ <input name="doc" maxlength="18" value="${esc(c.customer?.doc || c.driver_doc || '')}" /></label><label>Vencimento <input type="date" name="due_date" /></label></div>` : '<p class="muted small-note">O lançamento no Financeiro só pode ser feito por quem tem acesso ao financeiro.</p>'}
        <p><button class="btn primary">Registrar cobrança</button> <small class="muted">Nada é enviado ao cliente nem cobrado automaticamente.</small></p></form></details>` : ''}

      <h4 class="dash-h">📎 Anexos <small class="muted">(fotos, B.O., laudos, orçamentos)</small></h4>
      <div>${c.files.map((f) => `<a href="/api/sinistros/sinistros/${c.id}/anexos/${f.id}?view=1" target="_blank" rel="noopener">📎 ${esc(f.name)}</a> <small class="muted">${esc(f.kind_label)} · ${esc(f.user_name || '')} · ${brDT(f.at)}</small>`).join('<br>') || '<span class="muted">Nenhum anexo.</span>'}</div>
      ${c.can_edit ? `<form class="rep-filters" data-sn-form="anexo"><label>Tipo <select name="kind">${opt(m.file_kinds, 'foto')}</select></label>
        <label>Arquivo <input type="file" name="file" accept="application/pdf,image/jpeg,image/png,image/webp" required /></label><button class="btn">Enviar</button></form>` : ''}

      <h4 class="dash-h">Histórico</h4>
      <ul class="fr-links">${c.history.map((h) => `<li><small class="muted">${brDT(h.at)} · ${esc(h.user_name || 'sistema')}</small><br>${esc(h.body)}</li>`).join('')}</ul>`;
    const f = $('[data-sn-form="editar"]', el());
    if (f) fillSuggest(f, c.vehicle_id, c);
    show();
  }

  // ======================================================== apólices
  function formPolicy(p = {}, preVehicle = null) {
    const m = sn.meta; const isNew = !p.id;
    const sel = new Set((p.vehicles || []).map((v) => v.id).concat(preVehicle ? [Number(preVehicle)] : []));
    el().innerHTML = `<form class="pt-new" id="apForm" novalidate>
      <p><button type="button" class="link" data-sn="${isNew ? 'lista' : 'voltar-apolice'}">← Voltar</button></p>
      <h3 style="margin:4px 0">${isNew ? '➕ Nova apólice' : `✏️ Apólice ${esc(p.policy_number)}`}</h3>
      <div class="rep-filters">
        <label>Abrangência <select name="scope">${opt(m.scopes, p.scope || 'veiculo')}</select></label>
        <label>Nº da apólice * <input name="policy_number" maxlength="60" value="${esc(p.policy_number || '')}" /></label>
        <label>Seguradora * <input name="insurer_name" maxlength="160" value="${esc(p.insurer_name || '')}" /></label>
        <label>CNPJ da seguradora <input name="insurer_doc" maxlength="18" value="${esc(p.insurer_doc || '')}" placeholder="para a conta a pagar" /></label>
      </div>
      <div class="rep-filters">
        <label>Corretor <input name="broker_name" maxlength="160" value="${esc(p.broker_name || '')}" /></label>
        <label>CNPJ/CPF do corretor <input name="broker_doc" maxlength="18" value="${esc(p.broker_doc || '')}" /></label>
        <label>Início da vigência * <input type="date" name="start_date" value="${p.start_date || ''}" /></label>
        <label>Fim da vigência * <input type="date" name="end_date" value="${p.end_date || ''}" /></label>
      </div>
      <div class="rep-filters">
        <label>Franquia (R$) <input name="franchise" inputmode="decimal" value="${money2(p.franchise_cents)}" /></label>
        <label>Prêmio total (R$) <input name="premium" inputmode="decimal" value="${money2(p.premium_cents)}" /></label>
        <label>Parcelas <input name="installments" inputmode="numeric" value="${p.installments ?? ''}" style="width:70px" /></label>
      </div>
      <label>Coberturas (uma por linha) <textarea name="coverages" rows="3" maxlength="4000" placeholder="Ex.: Colisão, incêndio e roubo — 100% FIPE&#10;Danos materiais a terceiros — R$ 100.000">${esc(p.coverages || '')}</textarea></label>
      <label>Veículos cobertos *</label>
      <div class="fr-box" style="max-height:180px;overflow:auto" data-ap-vehicles>${m.vehicles.map((v) => `<label class="check"><input type="checkbox" name="vehicle_ids" value="${v.id}"${sel.has(v.id) ? ' checked' : ''} /> ${esc(v.plate)} <small class="muted">${esc([v.brand, v.model, v.year].filter(Boolean).join(' '))}</small></label>`).join(' ') || '<span class="muted">Nenhum veículo na frota.</span>'}</div>
      <label>Observações <textarea name="notes" rows="2" maxlength="2000">${esc(p.notes || '')}</textarea></label>
      <p class="pt-new-actions"><button class="btn primary">${isNew ? 'Cadastrar' : 'Salvar'}</button> <span class="muted" data-sn-msg></span></p>
    </form>`;
    const f = $('#apForm');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(f));
      body.vehicle_ids = $$('[name=vehicle_ids]', f).filter((x) => x.checked).map((x) => Number(x.value));
      try {
        const x = await api(isNew ? '/api/sinistros/apolices' : `/api/sinistros/apolices/${p.id}`, { method: isNew ? 'POST' : 'PUT', body });
        toast(isNew ? 'Apólice cadastrada' : 'Apólice salva'); renderPolicy(x);
      } catch (err) { $('[data-sn-msg]', f).textContent = err.message; }
    };
    show();
  }
  async function openPolicy(id) { try { await ensure(); renderPolicy(await api(`/api/sinistros/apolices/${id}`)); } catch (err) { dsFail(err.message); } }
  window.sinNewPolicy = async (vehicleId) => { try { await ensure(true); } catch (err) { return dsFail(err.message); } openDlg(); formPolicy({}, vehicleId); };

  function renderPolicy(p) {
    sn.curPol = p;
    const m = sn.meta; const ed = p.can_edit && p.status === 'ativa';
    const info = (l, x) => `<div><small class="muted">${l}</small><br>${x ?? '—'}</div>`;
    el().innerHTML = `
      <p><button type="button" class="link" data-sn="lista-apolices">← Voltar às apólices</button></p>
      <h3 style="margin:4px 0">📄 Apólice ${esc(p.policy_number)} <small class="muted">${esc(p.insurer_name)}</small> ${vbadge(p)}</h3>
      <div class="fr-info">
        ${info('Abrangência', esc(p.scope_label))}${info('Seguradora', `${esc(p.insurer_name)}${p.insurer_doc ? `<br><small class="muted">${esc(p.insurer_doc)}</small>` : ''}`)}
        ${info('Corretor', `${esc(p.broker_name || '—')}${p.broker_doc ? `<br><small class="muted">${esc(p.broker_doc)}</small>` : ''}`)}
        ${info('Vigência', `${brDate(p.start_date)} a ${brDate(p.end_date)}${p.vigencia !== 'cancelada' ? `<br><small class="muted">${p.days_left >= 0 ? `faltam ${p.days_left} dia(s)` : `venceu há ${-p.days_left} dia(s)`}</small>` : ''}`)}
        ${info('Franquia', brl(p.franchise_cents))}${info('Prêmio', `${brl(p.premium_cents)}${p.installments ? `<br><small class="muted">${p.installments} parcela(s)</small>` : ''}`)}
        ${info('Cadastrada por', `${esc(p.created_by_name || '—')}<br><small class="muted">${brDT(p.created_at)}</small>`)}
      </div>
      ${p.coverages ? `<p class="small-note" style="white-space:pre-wrap"><b>Coberturas:</b>\n${esc(p.coverages)}</p>` : ''}
      ${p.notes ? `<p class="small-note" style="white-space:pre-wrap"><b>Observações:</b> ${esc(p.notes)}</p>` : ''}
      ${p.cancel_reason ? `<p class="fr-al fr-al-late">Cancelada: ${esc(p.cancel_reason)}</p>` : ''}
      <p class="small-note"><b>Veículos cobertos:</b> ${p.vehicles.map((v) => `${esc(v.plate)} <small class="muted">${esc([v.brand, v.model].filter(Boolean).join(' '))}</small>`).join(', ') || '—'}</p>
      ${p.fin_entry ? `<p class="small-note">💰 Conta a pagar no Financeiro: ${brl(p.fin_entry.amount_cents)} · ${p.fin_entry.status === 'pago' ? `paga em ${brDate(p.fin_entry.paid_at)}` : p.fin_entry.status === 'cancelado' ? 'cancelada' : `em aberto${p.fin_entry.due_date ? `, vence ${brDate(p.fin_entry.due_date)}` : ''}`}</p>` : ''}
      <div class="row wrap" style="gap:6px;margin:10px 0">
        ${ed ? '<button type="button" class="btn primary" data-sn="editar-apolice">✏️ Editar</button> <button type="button" class="btn" data-sn="cancelar-apolice">🚫 Cancelar apólice</button>' : ''}
      </div>
      ${ed && p.can_fin && !p.fin_entry ? `<details class="fr-box"><summary>💰 Lançar conta a pagar do prêmio no Financeiro</summary><form class="pt-new rep-filters" data-sn-form="conta-pagar">
        <label>Pagar a <select name="payee"><option value="seguradora">Seguradora</option><option value="corretor">Corretor</option></select></label>
        <label>Valor (R$) <input name="amount" inputmode="decimal" value="${money2(p.premium_cents)}" /></label>
        <label>Vencimento <input type="date" name="due_date" /></label>
        <button class="btn primary">Lançar (fica em aberto)</button><small class="muted">Uma conta por apólice; demais parcelas, lance no Financeiro. É o pagamento da apólice: não entra no custo do carro. O custo de cada carro é a parte dele na divisão automática do prêmio (quadro abaixo).</small></form></details>` : ''}
      <h4 class="dash-h">🧮 Divisão do prêmio por carro</h4><div data-sn-divisao><p class="muted">Carregando…</p></div>
      <h4 class="dash-h">Sinistros com esta apólice</h4>
      ${p.claims.length ? `<ul class="fr-links">${p.claims.map((c) => `<li><button type="button" class="link" data-sn-open="${c.id}">🚨 ${esc(c.code)}</button> ${esc(c.plate)} · ${esc(c.kind_label)} · ${brDate(c.occurred_date)} <small class="muted">${esc(c.status_label)}</small></li>`).join('')}</ul>` : '<p class="muted">Nenhum.</p>'}
      <h4 class="dash-h">📎 Anexos <small class="muted">(PDF da apólice, boletos)</small></h4>
      <div>${p.files.map((f) => `<a href="/api/sinistros/apolices/${p.id}/anexos/${f.id}?view=1" target="_blank" rel="noopener">📎 ${esc(f.name)}</a> <small class="muted">${esc(f.kind_label)} · ${esc(f.user_name || '')} · ${brDT(f.at)}</small>`).join('<br>') || '<span class="muted">Nenhum anexo.</span>'}</div>
      ${p.can_edit ? `<form class="rep-filters" data-sn-form="anexo-apolice"><label>Tipo <select name="kind">${opt(m.file_kinds, 'apolice')}</select></label>
        <label>Arquivo <input type="file" name="file" accept="application/pdf,image/jpeg,image/png,image/webp" required /></label><button class="btn">Enviar</button></form>` : ''}
      <h4 class="dash-h">Histórico</h4>
      <ul class="fr-links">${p.history.map((h) => `<li><small class="muted">${brDT(h.at)} · ${esc(h.user_name || 'sistema')}</small><br>${esc(h.body)}</li>`).join('')}</ul>`;
    show();
    loadDivision(p);
  }

  // 150: divisão automática do prêmio entre os carros (mesma conta da Rentabilidade, TCO, BI e Precificação)
  async function loadDivision(p) {
    const box = $('[data-sn-divisao]', el()); if (!box) return;
    let d;
    try { d = await api(`/api/frota/apolices/${p.id}/divisao`); } catch (err) { box.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    if (sn.curPol?.id !== p.id) return;
    const sum = d.rows.reduce((s, r) => s + r.cents, 0);
    box.innerHTML = `${d.premium_cents ? '' : '<p class="muted">Sem prêmio informado na apólice: nada a dividir. Informe o prêmio em ✏️ Editar.</p>'}
      ${d.flag ? `<div class="ds-alert warn" role="status"><div>${esc(d.flag)}</div></div>` : ''}
      ${d.rows.length ? `<div class="ds-table-wrap"><table class="ds-table"><thead><tr><th>Carro</th><th>Coberto</th><th class="ds-num">Dias cobertos</th><th class="ds-num">Valor no período</th><th class="ds-num">Valor mensal</th></tr></thead><tbody>${d.rows.map((r) => `
        <tr><td><b>${esc(r.plate || '—')}</b>${r.model ? `<br><small class="muted">${esc(r.model)}</small>` : ''}</td><td>${r.covered_from ? `${brDate(r.covered_from)} a ${brDate(r.covered_to)}` : '—'}</td>
        <td class="ds-num">${r.days}</td><td class="ds-num">${brl(r.cents)}</td><td class="ds-num">${brl(r.monthly_cents)}</td></tr>`).join('')}</tbody>
        <tfoot><tr><td><b>Total</b></td><td>${brDate(d.from)} a ${brDate(d.to)}</td><td></td><td class="ds-num"><b>${brl(sum)}</b></td><td></td></tr></tfoot></table></div>` : '<p class="muted">Nenhum carro coberto no período.</p>'}
      ${d.unassigned_cents ? `<p class="small-note">Sem carro coberto (não entra em nenhum carro): ${brl(d.unassigned_cents)}</p>` : ''}
      ${d.hidden_vehicles ? `<p class="small-note muted">${d.hidden_vehicles} carro(s) de outras unidades não aparecem para você (a divisão é entre todos os carros da apólice).</p>` : ''}
      <p class="small-note">${esc(d.mode_label)}. ${esc(d.rule)}</p>
      ${d.duplicates.length ? `<div class="ds-alert warn" role="status"><div><strong>Documentos de seguro que parecem a parte do carro nesta apólice</strong> Enquanto não forem ligados, o carro conta o documento <b>e</b> a parte da apólice.
        <ul class="fr-links">${d.duplicates.map((x) => `<li>${esc(x.plate || '')} · documento${x.doc_number ? ` nº ${esc(x.doc_number)}` : ''} · ${brl(x.doc_amount_cents)} · ${esc(x.reason_label)}${d.can_link ? ` <button type="button" class="btn small" data-sn-pol-link="${x.doc_id}">🔗 Ligar à apólice</button>` : ''}</li>`).join('')}</ul></div></div>` : ''}
      ${d.linked_docs.length ? `<p class="small-note">Documentos ligados a esta apólice (não entram no custo): ${d.linked_docs.map((x) => `${esc(x.plate)}${x.number ? ` nº ${esc(x.number)}` : ''}`).join(', ')}</p>` : ''}
      ${payBlock(d)}
      <p><a class="btn small" href="/api/frota/apolices/${p.id}/divisao.csv" download>⬇️ Exportar CSV</a></p>`;
  }

  // 156: parcelas do prêmio lançadas à mão no Financeiro com a placa — pagas pela apólice (ligadas) e possíveis (para a pessoa ligar)
  function payBlock(d) {
    const pg = d.payments; const sg = d.payment_suggestions || [];
    if (!pg) return '';
    const st = (e) => (e.status === 'pago' ? 'paga' : e.status === 'aberto' ? `em aberto${e.due_date ? `, vence ${brDate(e.due_date)}` : ''}` : esc(e.status));
    return `<div class="f156"><h4 class="dash-h">💰 Pagamentos do prêmio no Financeiro</h4>
      <div class="ds-table-wrap"><table class="ds-table"><thead><tr><th>Lançamento</th><th>Placa</th><th class="ds-num">Valor</th><th>Situação</th>${d.can_link_payment ? '<th class="ds-actions"><span class="ds-sr">Ações</span></th>' : ''}</tr></thead><tbody>
        ${pg.generated ? `<tr><td>#${pg.generated.id} · ${esc(pg.generated.description)}<br><small class="muted">gerada pela apólice</small></td><td>—</td><td class="ds-num">${brl(pg.generated.amount_cents)}</td><td>${st(pg.generated)}</td>${d.can_link_payment ? '<td></td>' : ''}</tr>` : ''}
        ${pg.linked.map((e) => `<tr><td>#${e.id} · ${esc(e.description)}<br><small class="muted">lançada no Financeiro, ligada à apólice</small></td><td>${esc(e.plate || '—')}</td><td class="ds-num">${brl(e.amount_cents)}</td><td>${st(e)}</td>${d.can_link_payment ? `<td class="ds-actions"><button type="button" class="btn small ghost" data-sn-pay-unlink="${e.id}">Desligar</button></td>` : ''}</tr>`).join('')}
        ${!pg.generated && !pg.linked.length ? `<tr><td colspan="${d.can_link_payment ? 5 : 4}" class="muted">Nenhum pagamento ligado a esta apólice.</td></tr>` : ''}
      </tbody><tfoot><tr><td colspan="2"><b>Total pago pela apólice</b></td><td class="ds-num"><b>${brl(pg.total_cents)}</b><br><small class="muted">prêmio ${brl(pg.premium_cents)}</small></td><td colspan="${d.can_link_payment ? 2 : 1}"></td></tr></tfoot></table></div>
      ${pg.flag ? `<div class="ds-alert warn" role="status"><div>${esc(pg.flag)} Diferença: ${brl(pg.over_cents)}.</div></div>` : ''}
      ${sg.length ? `<div class="ds-alert warn" role="status"><div><strong>Possíveis parcelas do prêmio lançadas no Financeiro com a placa</strong> Enquanto não forem ligadas, contam como "fornecedores" no custo do carro <b>além</b> da parte dele na apólice.
        <ul class="fr-links">${sg.map((x) => `<li>#${x.entry.id} · ${esc(x.plate)} · ${esc(x.entry.description)} · ${brl(x.entry.amount_cents)}${x.entry.due_date ? ` · vence ${brDate(x.entry.due_date)}` : ''} · <small>${esc(x.reason_label)}</small>${d.can_link_payment ? ` <button type="button" class="btn small" data-sn-pay-link="${x.entry.id}" data-plate="${esc(x.plate)}">🔗 Ligar à apólice</button>` : ''}</li>`).join('')}</ul></div></div>` : ''}
      <p class="small-note muted">Parcela ligada à apólice é pagamento dela: não entra como fornecedor no custo do carro (o custo do carro é a parte dele na divisão acima). Ligar e desligar exige "Financeiro: editar" e "Frota: editar"; nada é ligado sozinho.</p></div>`;
  }

  // ======================================================== eventos
  const act = async (fn, msg) => { try { const c = await fn(); if (msg) toast(msg); renderClaim(c); window.refreshFrotaBadge?.(); return c; } catch (err) { dsFail(err.message); return null; } };
  const actP = async (fn, msg) => { try { const p = await fn(); if (msg) toast(msg); renderPolicy(p); } catch (err) { dsFail(err.message); } };
  document.addEventListener('click', async (e) => {
    const root = el(); if (!root || !root.contains(e.target)) return;
    const t = e.target;
    const row = t.closest('[data-sn-id]'); if (row) return openClaim(Number(row.dataset.snId));
    const so = t.closest('[data-sn-open]'); if (so) return openClaim(Number(so.dataset.snOpen));
    const ap = t.closest('[data-ap-id]') || t.closest('[data-ap-open]'); if (ap) return openPolicy(Number(ap.dataset.apId || ap.dataset.apOpen));
    const os = t.closest('[data-sn-os]'); if (os) return window.osOpen?.(Number(os.dataset.snOs));
    const mv = t.closest('[data-sn-move]');
    if (mv) {
      const c = sn.cur; const to = mv.dataset.snMove;
      const note = await dsPrompt({ titulo: TITULO_DLG, texto: to === 'encerrado' ? `Encerrar o ${c.code}? Observação (opcional):` : `Mudar para "${sn.meta.status[to]}". Observação (opcional):`, rotulo: 'Observação', obrigatorio: false });
      if (note === null) return;
      const liberar = to === 'encerrado' && c.vehicle_blocked ? await dsSure('Liberar o carro na Frota (sai de "Sinistrado")? Cancelar = continua sinistrado (ex.: perda total).') : false;
      return act(() => api(`/api/sinistros/sinistros/${c.id}/situacao`, { method: 'POST', body: { status: to, note, liberar_carro: liberar ? '1' : '0' } }), 'Situação atualizada');
    }
    const pl = t.closest('[data-sn-pol-link]'); // 150: ligar documento de seguro do carro à apólice
    if (pl) {
      const p = sn.curPol;
      if (!await dsSure(`Ligar este documento de seguro à apólice ${p.policy_number}? Ele deixa de entrar no custo do carro (a divisão automática substitui). Nenhum valor é apagado nem alterado.`)) return;
      try { await api(`/api/frota/documentos/${pl.dataset.snPolLink}/apolice`, { method: 'POST', body: { policy_id: p.id } }); toast('Documento ligado à apólice'); loadDivision(p); } catch (err) { dsFail(err.message); }
      return;
    }
    const pk = t.closest('[data-sn-pay-link]'); // 156: parcela do prêmio lançada no Financeiro → apólice
    if (pk) {
      const p = sn.curPol;
      if (!await dsSure(`Ligar o lançamento #${pk.dataset.snPayLink} (placa ${pk.dataset.plate}) à apólice ${p.policy_number} como parcela do prêmio? Ele deixa de contar como fornecedor no custo do carro (a parte do carro na apólice já é o custo do seguro). Nenhum valor é alterado.`)) return;
      try { await dsBusy(pk, api(`/api/frota/lancamentos/${pk.dataset.snPayLink}/apolice`, { method: 'POST', body: { policy_id: p.id } })); toast('Parcela ligada à apólice'); loadDivision(p); } catch (err) { dsFail(err.message); }
      return;
    }
    const pu = t.closest('[data-sn-pay-unlink]');
    if (pu) {
      const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo para desligar a parcela da apólice (ela volta a contar como fornecedor no custo do carro):', rotulo: 'Motivo' });
      if (!reason) return;
      try { await api(`/api/frota/lancamentos/${pu.dataset.snPayUnlink}/apolice/desligar`, { method: 'POST', body: { reason } }); toast('Parcela desligada da apólice'); loadDivision(sn.curPol); } catch (err) { dsFail(err.message); }
      return;
    }
    const b = t.closest('[data-sn]'); if (!b) return;
    const a = b.dataset.sn; const c = sn.cur;
    if (a === 'tab-sin' || a === 'tab-apo') { sn.tab = a === 'tab-sin' ? 'sin' : 'apo'; return renderList(); }
    if (a === 'lista') return onPane();
    if (a === 'lista-apolices') { sn.tab = 'apo'; return onPane(); }
    if (a === 'novo') return formClaim({});
    if (a === 'nova-apolice') return formPolicy({});
    if (a === 'editar-apolice') return formPolicy(sn.curPol);
    if (a === 'voltar-apolice') return renderPolicy(sn.curPol);
    if (a === 'mais-terceiro') { const tb = $('[data-sn-thirds]', b.closest('form')); tb.insertAdjacentHTML('beforeend', thirdRow({})); return; }
    if (a === 'tirar-terceiro') { b.closest('[data-sn-third]').remove(); return; }
    if (a === 'imobilizar') return act(() => api(`/api/sinistros/sinistros/${c.id}/imobilizar`, { method: 'POST' }), 'Carro marcado como sinistrado');
    if (a === 'liberar') return act(() => api(`/api/sinistros/sinistros/${c.id}/liberar-carro`, { method: 'POST' }), 'Carro liberado');
    if (a === 'cancelar') { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: `Cancelar o ${c.code}? Diga o motivo (nada é apagado):`, rotulo: 'Motivo' }); if (!reason) return; return act(() => api(`/api/sinistros/sinistros/${c.id}/cancelar`, { method: 'POST', body: { reason } }), 'Sinistro cancelado'); }
    if (a === 'os') {
      if (!await dsSure(`Abrir uma OS de manutenção (tipo sinistro) para ${c.plate}? Ela segue o fluxo normal de orçamento e aprovação.`)) return;
      const x = await act(() => api(`/api/sinistros/sinistros/${c.id}/os`, { method: 'POST', body: {} }), 'OS aberta');
      if (x?.opened_work_order && await dsSure(`${x.opened_work_order.code} aberta. Ir para a OS agora?`)) window.osOpen?.(x.opened_work_order.id);
      return;
    }
    if (a === 'cancelar-apolice') { const p = sn.curPol; const reason = await dsPrompt({ titulo: TITULO_DLG, texto: `Cancelar a apólice ${p.policy_number}? Diga o motivo (nada é apagado):`, rotulo: 'Motivo' }); if (!reason) return; return actP(() => api(`/api/sinistros/apolices/${p.id}/cancelar`, { method: 'POST', body: { reason } }), 'Apólice cancelada'); }
  });
  document.addEventListener('submit', async (e) => {
    const f = e.target.closest('[data-sn-form]'); if (!f || !el()?.contains(f)) return;
    e.preventDefault();
    const c = sn.cur; const kind = f.dataset.snForm;
    if (kind === 'editar') {
      const body = Object.fromEntries(new FormData(f)); body.third_parties = thirdsOf(f);
      return act(() => api(`/api/sinistros/sinistros/${c.id}`, { method: 'PUT', body }), 'Sinistro salvo');
    }
    if (kind === 'decisao') {
      const body = Object.fromEntries(new FormData(f));
      const label = sn.meta.status[body.decision];
      if (!await dsSure(`Registrar "${label}"${body.decision !== 'negado' ? ` com R$ ${body.amount}` : ''} no ${c.code}? Fica registrado que você decidiu.`)) return;
      return act(() => api(`/api/sinistros/sinistros/${c.id}/decisao`, { method: 'POST', body }), 'Decisão registrada');
    }
    if (kind === 'cobrar') {
      const body = Object.fromEntries(new FormData(f)); body.lancamento = f.lancamento?.checked ? '1' : '0';
      if (!await dsSure(`Registrar cobrança de R$ ${body.amount} do cliente no ${c.code}?${body.lancamento === '1' ? ' Será lançada uma conta a receber EM ABERTO no Financeiro (nada é enviado ao cliente).' : ''}`)) return;
      return act(() => api(`/api/sinistros/sinistros/${c.id}/cobrar`, { method: 'POST', body }), 'Cobrança registrada');
    }
    if (kind === 'anexo') return act(() => api(`/api/sinistros/sinistros/${c.id}/anexos`, { method: 'POST', body: new FormData(f) }), 'Anexo enviado');
    const p = sn.curPol;
    if (kind === 'anexo-apolice') return actP(() => api(`/api/sinistros/apolices/${p.id}/anexos`, { method: 'POST', body: new FormData(f) }), 'Anexo enviado');
    if (kind === 'conta-pagar') {
      const body = Object.fromEntries(new FormData(f));
      if (!await dsSure(`Lançar conta a pagar de R$ ${body.amount} no Financeiro? Fica EM ABERTO até alguém dar baixa.`)) return;
      return actP(() => api(`/api/sinistros/apolices/${p.id}/conta-pagar`, { method: 'POST', body }), 'Conta a pagar lançada');
    }
  });

  // ======================================================== no detalhe do veículo (Frota)
  window.sinVehicleBox = async (v, box) => {
    if (!box) return;
    try {
      await ensure();
      const [{ list }, { list: pols }] = await Promise.all([api(`/api/sinistros/sinistros?status=&vehicle_id=${v.id}`), api(`/api/sinistros/apolices?vigencia=&vehicle_id=${v.id}`)]);
      const ed = sn.meta.can_edit && v.status !== 'vendido';
      box.innerHTML = `<h4 class="dash-h">🛡️ Seguro e sinistros</h4>
        ${pols.length ? `<ul class="fr-links">${pols.map((p) => `<li><button type="button" class="link" data-snv-ap="${p.id}">📄 ${esc(p.policy_number)}</button> ${esc(p.insurer_name)} · ${brDate(p.start_date)} a ${brDate(p.end_date)} ${vbadge(p)}</li>`).join('')}</ul>` : '<p class="muted">Nenhuma apólice cadastrada para este carro.</p>'}
        ${list.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Nº</th><th>Tipo</th><th>Data</th><th>Situação</th><th>Valores</th></tr>${list.map((c) => `
          <tr class="fr-row" data-snv-open="${c.id}"><td><b>${esc(c.code)}</b></td><td>${esc(c.kind_label)}</td><td>${brDate(c.occurred_date)}</td><td>${badge(c)}</td>
          <td><small>${c.estimated_cents != null ? `estimado ${brl(c.estimated_cents)}` : ''}${c.indemnity_cents != null ? ` · indenizado ${brl(c.indemnity_cents)}` : ''}</small></td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhum sinistro para este carro.</p>'}
        ${ed ? `<p><button type="button" class="btn" data-snv-new="${v.id}">🚨 Registrar sinistro</button> <button type="button" class="btn" data-snv-newap="${v.id}">📄 Nova apólice</button></p>` : ''}`;
      box.onclick = (e) => {
        const o = e.target.closest('[data-snv-open]'); if (o) return openClaim(Number(o.dataset.snvOpen));
        const p = e.target.closest('[data-snv-ap]'); if (p) return openPolicy(Number(p.dataset.snvAp));
        const n = e.target.closest('[data-snv-new]'); if (n) return formClaim({ vehicle_id: Number(n.dataset.snvNew) });
        const np = e.target.closest('[data-snv-newap]'); if (np) return formPolicy({}, Number(np.dataset.snvNewap));
      };
    } catch { box.innerHTML = ''; }
  };
})();
