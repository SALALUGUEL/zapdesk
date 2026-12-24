// Frota › 🆘 Assistência 24h: chamados de pane, acidente, chaveiro, pneu e bateria a partir da solicitação do site,
// do pedido do WhatsApp ou abertos pela equipe; prazo-alvo da 1ª resposta (SLA), plantonista, despacho de prestador
// (guincho, chaveiro, borracharia), carro reserva (entrega na Logística), encaminhamento para OS/sinistro, modelos de
// mensagem ao cliente (enviados só por uma pessoa) e linha do tempo. Usa os utilitários globais de app.js:
// $, $$, api, esc, toast, frPane, state. Documentação: docs/MANUTENCAO.md (seção "Assistência 24h")
(() => {
  // 134: diálogos do padrão SAL (public/ds.js) no lugar de alert/confirm/prompt do navegador
  const dsSure = (texto) => dsConfirm({ titulo: 'Confirmar', texto, confirmar: 'Confirmar' });
  const TITULO_DLG = 'Informe'; // título dos diálogos deste módulo (dsPrompt/dsConfirm direto, 148)
  const dsFail = (m) => dsToast(String(m ?? ''), 'danger');
  const dsWarn = (m) => dsToast(String(m ?? ''), 'warn');
  const as = { meta: null, cur: null, filter: 'abertos', q: '', providers: [] };
  const el = () => $('#frAss');
  const fail = (err) => dsFail(err.message);
  const opt = (obj, cur, empty) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + Object.entries(obj).map(([k, v]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const listOpt = (list, cur, label = (x) => x.name || x.label) => list.map((x) => `<option value="${x.id}"${String(x.id) === String(cur ?? '') ? ' selected' : ''}>${esc(label(x))}</option>`).join('');
  const brl = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const money2 = (c) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));
  const brT = (ts) => (ts ? new Date(ts * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
  const form = (f) => Object.fromEntries(new FormData(f).entries());
  const SLA_CLASS = { no_prazo: 'fr-al-info', vencendo: 'fr-al-soon', estourado: 'fr-al-late', cumprido: '', fora_do_prazo: 'fr-al-soon', sem_prazo: '' };
  const ST_CLASS = { aberto: 'fr-al-late', em_atendimento: 'fr-al-soon', prestador_a_caminho: 'fr-al-soon', resolvido_local: 'fr-al-info', rebocado: 'fr-al-info', substituido: 'fr-al-info', encerrado: '', cancelado: '' };
  const slaTxt = (s) => {
    if (!s) return '';
    const left = s.minutes_left;
    const extra = left == null ? '' : left < 0 ? ` há ${-left} min` : ` · faltam ${left} min`;
    return `<span class="fr-al ${SLA_CLASS[s.state] || ''}">⏱️ ${esc(s.label)}${extra}</span>`;
  };
  const badge = (c) => `<span class="fr-al ${ST_CLASS[c.status] || ''}">${esc(c.status_label)}</span>`;
  const card = (inner) => `<div class="fr-box" style="border:1px solid var(--line,#ddd);border-radius:10px;padding:10px;margin:8px 0">${inner}</div>`;

  async function ensure(force = false) { if (!as.meta || force) as.meta = await api('/api/assistencia/meta'); return as.meta; }
  async function onPane() {
    try { await ensure(true); } catch (err) { el().innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    as.cur = null;
    renderList();
  }
  window.assOnPane = onPane;

  // ======================================================== lista
  function renderList() {
    const m = as.meta;
    el().innerHTML = `
      <div class="pt-cards" id="assCards"></div>
      <div id="assPend"></div>
      <div class="rep-filters">
        <label>Situação <select id="assSt"><option value="abertos">Em aberto</option><option value="ativos">Aguardando ação (aberto, em atendimento, prestador a caminho)</option>${opt(m.status, '')}<option value="">Todos</option></select></label>
        <label>Procurar <input type="search" id="assQ" placeholder="Placa, nº, cliente ou local" value="${esc(as.q)}" /></label>
        <label class="bc-radio"><input type="checkbox" id="assMine" /> Só os meus (plantão)</label>
        ${m.can_act ? '<button type="button" class="btn primary" data-as="novo">➕ Novo chamado</button>' : ''}
      </div>
      <div id="assNew"></div>
      <div class="table-wrap"><table class="table com-table" id="assTable"></table></div>
      <p class="muted small-note">Prazo-alvo da 1ª resposta: <b>${m.sla_minutes} min</b> a partir do pedido do cliente (padrão ${m.default_sla_minutes} min, o mesmo das solicitações do site).
        ${m.can_settings ? '<button type="button" class="link" data-as="prazo">alterar</button>' : ''}
        Fluxo: <b>aberto</b> → <b>em atendimento</b> → <b>prestador a caminho</b> → <b>resolvido no local</b> / <b>carro rebocado</b> / <b>carro substituído</b> → <b>encerrado</b>.
        A equipe é avisada no navegador/celular (chamado novo, plantão e prazo estourado). O cliente <b>nunca</b> recebe mensagem automática: use os modelos de texto no chamado.</p>`;
    $('#assSt').value = as.filter;
    $('#assSt').addEventListener('change', () => { as.filter = $('#assSt').value; loadList(); });
    $('#assMine').addEventListener('change', loadList);
    let t; $('#assQ').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { as.q = $('#assQ').value; loadList(); }, 300); });
    loadList(); loadPending();
  }
  async function cards() {
    const s = await api('/api/assistencia/resumo');
    const c = (n, label, alert) => `<div class="pt-card ${alert && n ? 'pt-card-late' : ''}" style="cursor:default"><b>${n}</b><span>${label}</span></div>`;
    $('#assCards').innerHTML = c(s.sem_resposta, 'Sem 1ª resposta', true) + c(s.estourados, 'Prazo estourado', true) + c(s.vencendo, 'Vencendo', true)
      + c(s.a_caminho, 'Prestador a caminho') + c(s.abertos, 'Em aberto') + c(s.solicitacoes_sem_chamado, 'Pedidos sem chamado', true);
    setBadge(s);
  }
  function setBadge(s) {
    const n = (s.sem_resposta || 0) + (s.solicitacoes_sem_chamado || 0);
    const b = $('#assCount'); if (b) { b.textContent = n; b.classList.toggle('hidden', !n); b.title = `${s.sem_resposta} sem 1ª resposta · ${s.estourados} com prazo estourado · ${s.solicitacoes_sem_chamado} pedido(s) sem chamado`; }
  }
  async function loadList() {
    const q = new URLSearchParams({ status: as.filter, q: as.q, mine: $('#assMine')?.checked ? '1' : '' });
    try {
      const [r221] = await Promise.all([api(`/api/assistencia/chamados?${q}`), cards()]); const { list } = r221;
      window.avisoTeto?.('#assTable', r221, 'chamados', 'Os em aberto vêm primeiro, pelo prazo. Para achar os demais, escolha a situação ou procure pela placa, cliente ou local — a procura olha todos.'); // 221 (P-219a)
      $('#assTable').innerHTML = list.length ? `<tr><th>Chamado</th><th>Prazo</th><th>Situação</th><th>Tipo</th><th>Carro</th><th>Local</th><th>Plantonista</th><th>Pedido</th></tr>${list.map((c) => `
        <tr class="fr-row" data-as-id="${c.id}"><td><b>${esc(c.code)}</b><br><small class="muted">${esc(c.source_label)}</small></td><td>${slaTxt(c.sla)}</td><td>${badge(c)}</td>
        <td>${esc(c.kind_label.split(' (')[0])}</td><td>${c.plate ? `<b>${esc(c.plate)}</b> <small class="muted">${esc(c.vehicle_label || '')}</small>` : '<small class="muted">a confirmar</small>'}<br><small>${esc(c.customer_name || '')}</small></td>
        <td><small>${esc((c.location || '').slice(0, 80))}</small>${c.map_url ? ` <a href="${esc(c.map_url)}" target="_blank" rel="noopener noreferrer">🗺️</a>` : ''}</td>
        <td>${esc(c.assigned_name || '—')}</td><td><small>${brT(c.opened_at)}</small></td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhum chamado com esse filtro.</td></tr>';
    } catch (err) { $('#assTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }
  async function loadPending() {
    try {
      const p = await api('/api/assistencia/pendentes');
      const rows = [...p.site, ...p.whatsapp];
      if (!rows.length) { $('#assPend').innerHTML = ''; return; }
      const act = as.meta.can_act;
      $('#assPend').innerHTML = card(`<b>📥 Pedidos de assistência ainda sem chamado</b> <small class="muted">(o prazo já conta desde o pedido)</small>
        ${window.avisoTetoHtml?.({ ...p, list: rows }, 'pedidos', 'Os mais antigos vêm primeiro. Abra o chamado dos que aparecem para os seguintes entrarem na lista.') || ''}
        <div class="table-wrap"><table class="table com-table"><tr><th>Origem</th><th>Cliente</th><th>Carro</th><th>Problema</th><th>Local</th><th>Pedido</th><th></th></tr>${rows.map((r) => `
          <tr><td>${r.origin === 'site' ? `🌐 ${esc(r.protocol)}` : `💬 ${esc(r.protocol || 'WhatsApp')}`}</td><td>${esc(r.name || '—')}<br><small class="muted">${esc(fmtTel(r.phone))}</small></td>
          <td>${esc(r.plate || '—')}</td><td>${esc(r.problem || '—')}${r.can_drive ? `<br><small class="muted">anda? ${esc(r.can_drive)}</small>` : ''}</td><td><small>${esc((r.location || '').slice(0, 100))}</small></td>
          <td><small>${brT(r.created_at)}</small><br><span class="fr-al ${r.late ? 'fr-al-late' : 'fr-al-soon'}">até ${brT(r.due_at)}</span></td>
          <td>${act ? `<button type="button" class="btn small primary" data-as="abrir-${r.origin}" data-id="${r.id}" data-me="1">🙋 Abrir e assumir</button> <button type="button" class="btn small" data-as="abrir-${r.origin}" data-id="${r.id}">Abrir chamado</button>` : ''}</td></tr>`).join('')}</table></div>`);
    } catch (err) { $('#assPend').innerHTML = ''; }
  }

  // ======================================================== novo chamado
  function formNew() {
    const m = as.meta;
    $('#assNew').innerHTML = card(`<form id="assNewForm" class="pt-new fr-form">
      <b>➕ Novo chamado de assistência</b>
      <div class="rep-filters">
        <label>Placa <input name="plate" placeholder="ABC1D23" maxlength="8" style="text-transform:uppercase" /></label>
        <label>… ou telefone do cliente <input name="customer_phone" placeholder="DDD + número" /></label>
        <button type="button" class="btn small" data-as="sugerir">🔎 Achar pelo contrato ativo</button>
        <span id="assSug" class="muted"></span>
      </div>
      <div class="rep-filters">
        <label>Tipo <select name="kind" required>${opt(m.kinds, 'pane')}</select></label>
        <label>O carro anda? <select name="can_drive"><option value="">Não informado</option><option value="1">Sim</option><option value="0">Não</option></select></label>
        <label>Cliente <input name="customer_name" /></label>
        <label>Hora do pedido <input type="datetime-local" name="opened_at" title="vazio = agora" /></label>
      </div>
      <div id="assCli"></div>
      <label>Onde o carro está* <textarea name="location" rows="2" placeholder="Endereço, rodovia e km ou ponto de referência"></textarea></label>
      <label>Link do mapa <input name="map_url" placeholder="https://maps.app.goo.gl/…" /></label>
      <label>O que aconteceu <textarea name="description" rows="2"></textarea></label>
      <label class="bc-radio"><input type="checkbox" name="assign_me" value="1" checked /> Eu assumo o plantão deste chamado</label>
      <div class="row"><button class="btn primary">Abrir chamado</button> <button type="button" class="btn" data-as="cancelar-novo">Cancelar</button></div>
    </form>`);
    // 203 (P-200g): campo opcional com busca de cliente do cadastro (public/frente-203.js); sem vínculo o chamado abre igual
    const f = $('#assNewForm');
    as.cli = window.f203Cliente?.($('#assCli'), { rotulo: 'Cliente do cadastro', dica: 'Liga o chamado ao cadastro do cliente. Sem o vínculo o chamado abre do mesmo jeito (é socorro).',
      aoMudar: (c) => { if (c && !f.elements.customer_name.value) f.elements.customer_name.value = c.name; } }) || null;
  }
  async function suggest(f) {
    const q = new URLSearchParams({ plate: f.elements.plate.value, phone: f.elements.customer_phone.value });
    try {
      const r = await api(`/api/assistencia/sugestao?${q}`);
      // 203 (P-200g): cadastro do cliente achado pelo carro/contrato ou pelo telefone — já vem escolhido (dá para retirar)
      if (r.customer && as.cli && !as.cli.valor()) as.cli.definir(r.customer, r.customer.por === 'telefone' ? 'achado pelo telefone' : 'cliente que está com o carro');
      if (!r.vehicle) { $('#assSug').textContent = r.not_found ? 'Carro não encontrado na Frota.' : 'Nenhuma saída em aberto para este cliente.'; return; }
      f.elements.plate.value = r.vehicle.plate;
      if (r.use?.customer_name && !f.elements.customer_name.value) f.elements.customer_name.value = r.use.customer_name;
      if (r.use?.phone && !f.elements.customer_phone.value) f.elements.customer_phone.value = r.use.phone;
      $('#assSug').innerHTML = `✅ <b>${esc(r.vehicle.plate)}</b> ${esc(r.vehicle.label)}${r.use ? ` · com ${esc(r.use.customer_name || 'cliente')} desde ${esc(r.use.start_date.split('-').reverse().join('/'))}` : ' · sem saída em aberto'}${r.contract ? ` · contrato ${esc(r.contract.number)}` : r.use?.contract_ref ? ` · contrato ${esc(r.use.contract_ref)}` : ''}`;
    } catch (err) { $('#assSug').textContent = err.message; }
  }

  // ======================================================== detalhe
  async function openCall(id) {
    try { as.cur = await api(`/api/assistencia/chamados/${id}`); } catch (err) { return fail(err); }
    renderDetail();
  }
  window.assOpen = async (id) => { try { await ensure(); } catch (err) { return dsFail(err.message); } if (!$('#frotaDlg').open) $('#frotaDlg').showModal(); if (typeof frPane === 'function') frPane('frAss'); return openCall(id); };
  function renderDetail() {
    const c = as.cur; const m = as.meta;
    const act = c.can_act && c.open;
    const next = c.next_status.map((s) => `<button type="button" class="btn small" data-as="mover" data-st="${s}">→ ${esc(m.status[s])}</button>`).join(' ');
    const disp = c.dispatches.map((d) => `<tr><td><b>${esc(d.service_label)}</b><br>${esc(d.provider_name)} <a href="tel:${esc(d.provider_phone || '')}">${esc(fmtTel(d.provider_phone))}</a></td>
      <td><span class="fr-al ${d.status === 'acionado' ? 'fr-al-soon' : d.status === 'cancelado' ? '' : 'fr-al-info'}">${esc(d.status_label)}</span>${d.cancel_reason ? `<br><small class="muted">${esc(d.cancel_reason)}</small>` : ''}</td>
      <td><small>acionado ${brT(d.called_at)}${d.eta_at ? `<br>previsão ${brT(d.eta_at)}` : ''}${d.arrived_at ? `<br>chegou ${brT(d.arrived_at)} (${d.minutes_to_arrive} min)` : ''}${d.finished_at ? `<br>concluído ${brT(d.finished_at)}` : ''}</small></td>
      <td>${brl(d.cost_cents)}</td>
      <td>${c.can_act && ['acionado', 'chegou'].includes(d.status) ? `${d.status === 'acionado' ? `<button type="button" class="btn small" data-as="d-chegou" data-did="${d.id}">📍 Chegou</button> ` : ''}<button type="button" class="btn small" data-as="d-concluido" data-did="${d.id}">✅ Concluído</button> <button type="button" class="link" data-as="d-cancelar" data-did="${d.id}">cancelar</button>` : ''}
        ${c.can_act ? ` <button type="button" class="link" data-as="d-custo" data-did="${d.id}" data-cost="${money2(d.cost_cents)}">custo</button>` : ''}</td></tr>`).join('');
    const tl = c.timeline.map((e) => `<li${e.future ? ' class="muted"' : ''}><small>${brT(e.at)}${e.user_name ? ` · ${esc(e.user_name)}` : ''}</small> — ${esc(e.body)}</li>`).join('');
    el().innerHTML = `
      <p><button type="button" class="link" data-as="voltar">← Voltar à lista</button></p>
      <h3 style="margin:4px 0">🆘 ${esc(c.code)} · ${esc(c.kind_label)}</h3>
      <p>${badge(c)} ${slaTxt(c.sla)} <small class="muted">prazo da 1ª resposta: ${brT(c.due_at)} (${c.sla_minutes} min)${c.first_response_at ? ` · respondido ${brT(c.first_response_at)}` : ''}</small></p>
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:8px">
        <div>🚗 ${c.plate ? `<b>${esc(c.plate)}</b> ${esc(c.vehicle_label || '')}` : '<b>carro a confirmar</b>'}${c.contract_number ? `<br><small>contrato ${esc(c.contract_number)}</small>` : ''}${c.can_drive != null ? `<br><small>o carro ${c.can_drive ? 'anda' : '<b>não anda</b>'}</small>` : ''}</div>
        <div>👤 ${esc(c.customer_name || '—')}${c.customer_phone ? `<br><a href="tel:${esc(c.customer_phone)}">${esc(fmtTel(c.customer_phone))}</a>` : ''}<br><small class="muted">${esc(c.source_label)}${c.portal_request ? ` · ${esc(c.portal_request.protocol)}` : ''}</small>
          <br><small${c.customer ? '' : ' class="muted"'}>📇 ${c.customer ? `Cadastro: <b>${esc(c.customer.name)}</b>` : c.customer_outra_carteira ? 'Ligado ao cadastro de um cliente de outra carteira' : 'Sem vínculo com o cadastro do cliente'}</small></div>
        <div>📍 ${esc(c.location || '—')}${c.map_url ? `<br><a href="${esc(c.map_url)}" target="_blank" rel="noopener noreferrer">🗺️ Abrir o mapa</a>` : ''}</div>
        <div>🙋 Plantonista: <b>${esc(c.assigned_name || '—')}</b>${act ? `<br><select id="assPlant"><option value="">— ninguém —</option>${listOpt(m.staff, c.assigned_user_id)}</select> <button type="button" class="btn small" data-as="plantao">OK</button>${c.assigned_user_id !== m.me ? ' <button type="button" class="btn small" data-as="assumir">Assumir</button>' : ''}` : ''}</div>
      </div>
      ${c.description ? `<p class="muted">${esc(c.description)}</p>` : ''}
      ${act ? `<div class="row wrap" style="gap:6px;margin:6px 0">${next}
        ${m.outcomes.includes(c.status) ? '<button type="button" class="btn small primary" data-as="encerrar">🔒 Encerrar</button>' : ''}
        <button type="button" class="btn small" data-as="editar">✏️ Carro / local / cliente</button>
        <button type="button" class="link" data-as="cancelar">cancelar chamado</button></div>` : ''}
      ${c.cancel_reason ? `<p>Cancelado: ${esc(c.cancel_reason)}</p>` : ''}${c.close_note ? `<p>Encerramento: ${esc(c.close_note)}</p>` : ''}
      <div id="assAct"></div>
      <h4 class="dash-h">🛻 Prestadores ${c.dispatch_cost_cents ? `<small class="muted">(custo informado: ${brl(c.dispatch_cost_cents)} — só registro, nada vai para o Financeiro)</small>` : ''}</h4>
      ${disp ? `<div class="table-wrap"><table class="table com-table"><tr><th>Prestador</th><th>Situação</th><th>Horários</th><th>Custo</th><th></th></tr>${disp}</table></div>` : '<p class="muted">Nenhum prestador acionado.</p>'}
      ${act ? '<button type="button" class="btn small" data-as="despachar">➕ Despachar prestador</button>' : ''}
      <h4 class="dash-h">🔀 Carro reserva e encaminhamentos</h4>
      <div class="row wrap" style="gap:6px">
        ${c.logistics ? `<span>🚚 Carro reserva <b>${esc(c.replacement_vehicle?.plate || '')}</b>: entrega ${esc(c.logistics.date.split('-').reverse().join('/'))} ${esc(c.logistics.time || '')} (${esc(c.logistics.status)}) <button type="button" class="link" data-as="ver-log">ver na Logística</button></span>` : act && c.can_log ? '<button type="button" class="btn small" data-as="reserva">🚚 Carro reserva (entrega na Logística)</button>' : ''}
        ${c.work_order ? `<button type="button" class="btn small" data-as="ver-os" data-id="${c.work_order.id}">🔧 ${esc(c.work_order.code)}</button>` : c.can_act && c.can_os && c.vehicle_id ? '<button type="button" class="btn small" data-as="os">🔧 Abrir OS de manutenção</button>' : ''}
        ${c.claim ? `<button type="button" class="btn small" data-as="ver-sin" data-id="${c.claim.id}">🛡️ ${esc(c.claim.code)}</button>` : c.can_act && c.can_claim && c.vehicle_id ? '<button type="button" class="btn small" data-as="sinistro">🛡️ Registrar sinistro</button>' : ''}
      </div>
      ${c.can_act ? `<h4 class="dash-h">💬 Mensagem ao cliente <small class="muted">(nada é enviado sozinho)</small></h4>
      <div class="row wrap" style="gap:6px">${Object.entries(m.templates).map(([k, v]) => `<button type="button" class="btn small" data-as="modelo" data-key="${k}">${esc(v)}</button>`).join(' ')}</div>
      <div id="assMsg"></div>` : ''}
      <h4 class="dash-h">🕘 Linha do tempo</h4>
      <ul style="margin:4px 0 4px 18px">${tl}</ul>
      ${c.can_act ? '<form id="assNote" class="row wrap" style="gap:6px"><input name="text" placeholder="Anotação (ligação, combinado com o cliente…)" style="flex:1;min-width:220px" /><button class="btn small">Anotar</button></form>' : ''}`;
  }
  async function dispatchForm() {
    const m = as.meta;
    $('#assAct').innerHTML = card(`<form id="assDispForm" class="pt-new fr-form"><b>➕ Despachar prestador</b>
      <div class="rep-filters">
        <label>Serviço <select name="service" id="assSvc">${opt(m.services, as.cur.kind === 'pneu' ? 'borracharia' : as.cur.kind === 'chaveiro' ? 'chaveiro' : 'guincho')}</select></label>
        <label>Fornecedor cadastrado <select name="supplier_id" id="assSup"><option value="">— digitar abaixo —</option></select></label>
      </div>
      <div class="rep-filters">
        <label>… ou nome do prestador <input name="provider_name" /></label>
        <label>Telefone <input name="provider_phone" placeholder="vazio = o do cadastro" /></label>
        <label>Previsão de chegada (min) <input name="eta_minutes" type="number" min="1" max="1440" /></label>
        <label>Custo informado (R$) <input name="cost" inputmode="decimal" /></label>
        <label>Acionado em <input type="datetime-local" name="called_at" title="vazio = agora" /></label>
      </div>
      <label>Observação <input name="note" /></label>
      <div class="row"><button class="btn primary">Registrar despacho</button> <button type="button" class="btn" data-as="fechar-act">Cancelar</button></div></form>`);
    const load = async () => {
      try {
        const { list } = await api(`/api/assistencia/prestadores?service=${encodeURIComponent($('#assSvc').value)}`);
        $('#assSup').innerHTML = `<option value="">— digitar abaixo —</option>${list.map((s) => `<option value="${s.id}">${s.match ? '⭐ ' : ''}${esc(s.name)}${s.phone ? ` · ${esc(fmtTel(s.phone))}` : ' · sem telefone'}${s.status !== 'aprovado' ? ' (em análise)' : ''}</option>`).join('')}`;
      } catch { /* sem fornecedores */ }
    };
    $('#assSvc').addEventListener('change', load);
    load();
  }
  function reserveForm() {
    const m = as.meta; const c = as.cur;
    const cars = m.vehicles.filter((v) => v.status === 'disponivel' && v.id !== c.vehicle_id);
    $('#assAct').innerHTML = card(`<form id="assResForm" class="pt-new fr-form"><b>🚚 Carro reserva</b> <small class="muted">(cria a ENTREGA na aba 🚚 Entregas e retiradas)</small>
      <div class="rep-filters">
        <label>Carro reserva <select name="vehicle_id" required><option value="">—</option>${listOpt(cars, '', (v) => `${v.plate} ${v.label}`)}</select></label>
        <label>Data <input type="date" name="date" /></label>
        <label>Hora <input type="time" name="time" /></label>
        <label>Motorista (nome) <input name="driver_name" /></label>
      </div>
      <label>Local de entrega <input name="place" value="${esc(c.location || '')}" /></label>
      <label>Observação <input name="notes" /></label>
      ${cars.length ? '' : '<p class="muted">Nenhum carro disponível agora na Frota.</p>'}
      <div class="row"><button class="btn primary">Agendar entrega</button> <button type="button" class="btn" data-as="fechar-act">Cancelar</button></div></form>`);
  }
  function editForm() {
    const c = as.cur; const m = as.meta;
    $('#assAct').innerHTML = card(`<form id="assEditForm" class="pt-new fr-form"><b>✏️ Carro, local e cliente</b>
      <div class="rep-filters">
        <label>Placa <input name="plate" value="${esc(c.plate || '')}" maxlength="8" style="text-transform:uppercase" /></label>
        <label>Tipo <select name="kind">${opt(m.kinds, c.kind)}</select></label>
        <label>Telefone do cliente <input name="customer_phone" value="${esc(c.customer_phone || '')}" /></label>
      </div>
      <label>Onde o carro está <textarea name="location" rows="2">${esc(c.location || '')}</textarea></label>
      <label>Link do mapa <input name="map_url" value="${esc(c.map_url || '')}" /></label>
      ${c.customer_outra_carteira ? '<p class="muted">📇 Este chamado está ligado ao cadastro de um cliente de outra carteira: só a gerência troca o vínculo.</p>' : '<div id="assCliEd"></div>'}
      <div class="row"><button class="btn primary">Salvar</button> <button type="button" class="btn" data-as="fechar-act">Cancelar</button></div></form>`);
    // 203 (P-200g): ligar (ou desligar) o chamado ao cadastro do cliente
    window.f203Cliente?.($('#assCliEd'), { valor: c.customer?.id || null, nome: c.customer?.name || '', rotulo: 'Cliente do cadastro', dica: 'Liga o chamado ao cadastro do cliente (ou retire o vínculo).' });
  }
  async function messageBox(key) {
    let r;
    try { r = await api(`/api/assistencia/chamados/${as.cur.id}/mensagem/${key}`); } catch (err) { return fail(err); }
    $('#assMsg').innerHTML = card(`<b>${esc(r.label)}</b> <small class="muted">revise o texto antes de enviar</small>
      <textarea id="assMsgText" rows="4" style="width:100%">${esc(r.text)}</textarea>
      <div class="row wrap" style="gap:6px">
        <button type="button" class="btn small" data-as="msg-copiar">📋 Copiar</button>
        ${r.wa_link ? `<a class="btn small" id="assWa" href="${esc(r.wa_link)}" target="_blank" rel="noopener noreferrer">💬 Abrir no meu WhatsApp</a>` : '<small class="muted">sem telefone do cliente</small>'}
        <button type="button" class="btn small" data-as="msg-registrar">✅ Registrar que enviei</button>
        ${r.can_reply_portal ? '<button type="button" class="btn small primary" data-as="msg-portal">📨 Enviar pela solicitação do site</button>' : ''}
      </div>`);
    $('#assMsgText').addEventListener('input', () => { const a = $('#assWa'); if (a) a.href = a.href.replace(/text=.*$/, `text=${encodeURIComponent($('#assMsgText').value)}`); });
  }

  // ======================================================== eventos
  el()?.addEventListener('click', async (e) => {
    const row = e.target.closest('[data-as-id]');
    const b = e.target.closest('[data-as]');
    if (!b && row) { openCall(row.dataset.asId); return; }
    if (!b) return;
    const a = b.dataset.as; const c = as.cur;
    const post = (url, body = {}) => api(url, { method: 'POST', body });
    try {
      if (a === 'novo') return formNew();
      if (a === 'cancelar-novo') { $('#assNew').innerHTML = ''; return null; }
      if (a === 'sugerir') return suggest($('#assNewForm'));
      if (a === 'prazo') {
        const v = await dsPrompt({ titulo: TITULO_DLG, texto: 'Prazo-alvo da 1ª resposta, em minutos (5 a 1440):', rotulo: 'Minutos', valor: String(as.meta.sla_minutes), tipo: 'number', obrigatorio: false });
        if (v === null) return null;
        await api('/api/assistencia/config', { method: 'PUT', body: { sla_minutes: Number(v) } }); toast('Prazo-alvo salvo (vale para os próximos chamados)'); await ensure(true); return renderList();
      }
      if (a === 'abrir-site' || a === 'abrir-whatsapp') {
        const r = await post(`/api/assistencia/${a === 'abrir-site' ? 'solicitacao' : 'whatsapp'}/${b.dataset.id}`, { assign_me: b.dataset.me ? '1' : '' });
        toast(`Chamado ${r.code} aberto`); as.cur = r; return renderDetail();
      }
      if (a === 'voltar') { as.cur = null; return renderList(); }
      if (!c) return null;
      const base = `/api/assistencia/chamados/${c.id}`;
      let r = null;
      if (a === 'assumir') r = await post(`${base}/plantonista`, { user_id: as.meta.me });
      else if (a === 'plantao') r = await post(`${base}/plantonista`, { user_id: $('#assPlant').value });
      else if (a === 'mover') {
        const note = await dsPrompt({ titulo: TITULO_DLG, texto: `Mudar para "${as.meta.status[b.dataset.st]}". Observação (opcional):`, rotulo: 'Observação', obrigatorio: false });
        if (note === null) return null;
        r = await post(`${base}/situacao`, { status: b.dataset.st, note });
      } else if (a === 'encerrar') {
        const note = await dsPrompt({ titulo: TITULO_DLG, texto: 'Encerrar o chamado. Observação final (opcional):', rotulo: 'Observação', obrigatorio: false });
        if (note === null) return null;
        try { r = await post(`${base}/encerrar`, { note }); } catch (err) {
          if (err.message.includes('prestador sem conclusão') && await dsSure(`${err.message}\n\nEncerrar assim mesmo?`)) r = await post(`${base}/encerrar`, { note, force: '1' }); else throw err;
        }
      } else if (a === 'cancelar') {
        const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo do cancelamento:', rotulo: 'Motivo' });
        if (!reason) return null;
        r = await post(`${base}/cancelar`, { reason });
      } else if (a === 'editar') return editForm();
      else if (a === 'despachar') return dispatchForm();
      else if (a === 'reserva') return reserveForm();
      else if (a === 'fechar-act') { $('#assAct').innerHTML = ''; return null; }
      else if (a === 'd-chegou') r = await post(`${base}/prestadores/${b.dataset.did}`, { action: 'chegou' });
      else if (a === 'd-concluido') r = await post(`${base}/prestadores/${b.dataset.did}`, { action: 'concluido' });
      else if (a === 'd-cancelar') { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo (ex.: prestador não atendeu, demora):', rotulo: 'Motivo' }); if (!reason) return null; r = await post(`${base}/prestadores/${b.dataset.did}`, { action: 'cancelado', reason }); }
      else if (a === 'd-custo') { const v = await dsPrompt({ titulo: TITULO_DLG, texto: 'Custo informado pelo prestador (R$):', rotulo: 'Valor (R$)', valor: b.dataset.cost || '', tipo: 'text', obrigatorio: false }); if (v === null) return null; r = await post(`${base}/prestadores/${b.dataset.did}`, { cost: v }); }
      else if (a === 'os') {
        if (!await dsSure('Abrir uma OS de manutenção ligada a este chamado? O orçamento e a aprovação seguem o fluxo da aba 🔧 Ordens de serviço.')) return null;
        r = await post(`${base}/os`, {}); toast(`${r.opened_work_order.code} aberta`);
      } else if (a === 'sinistro') {
        if (!await dsSure('Registrar um sinistro ligado a este chamado? As decisões seguem o fluxo da aba 🛡️ Sinistros e seguros.')) return null;
        r = await post(`${base}/sinistro`, {}); toast(`${r.opened_claim.code} registrado`);
      } else if (a === 'ver-os') return window.osOpen?.(Number(b.dataset.id));
      else if (a === 'ver-sin') return window.sinOpen?.(Number(b.dataset.id));
      else if (a === 'ver-log') return window.logOpen?.();
      else if (a === 'modelo') return messageBox(b.dataset.key);
      else if (a === 'msg-copiar') { await navigator.clipboard?.writeText($('#assMsgText').value); toast('Texto copiado'); return null; }
      else if (a === 'msg-registrar') r = await post(`${base}/mensagem`, { text: $('#assMsgText').value, via: 'manual' });
      else if (a === 'msg-portal') {
        if (!await dsSure('Enviar esta mensagem ao cliente pela solicitação do site (aparece no acompanhamento e vai pelo WhatsApp, como em Solicitações)?')) return null;
        r = await post(`${base}/mensagem`, { text: $('#assMsgText').value, via: 'solicitacao' }); toast('Mensagem enviada');
      }
      if (r) { as.cur = r; renderDetail(); }
    } catch (err) { return fail(err); }
    return null;
  });
  el()?.addEventListener('submit', async (e) => {
    const f = e.target; e.preventDefault();
    try {
      if (f.id === 'assNewForm') {
        const r = await api('/api/assistencia/chamados', { method: 'POST', body: form(f) });
        toast(`Chamado ${r.code} aberto`); as.cur = r; return renderDetail();
      }
      const base = `/api/assistencia/chamados/${as.cur.id}`;
      let r = null;
      if (f.id === 'assDispForm') r = await api(`${base}/prestadores`, { method: 'POST', body: form(f) });
      else if (f.id === 'assResForm') { r = await api(`${base}/carro-reserva`, { method: 'POST', body: form(f) }); toast('Entrega do carro reserva agendada na Logística'); }
      else if (f.id === 'assEditForm') r = await api(base, { method: 'PUT', body: form(f) });
      else if (f.id === 'assNote') r = await api(`${base}/nota`, { method: 'POST', body: form(f) });
      if (r) { as.cur = r; renderDetail(); }
    } catch (err) { return fail(err); }
    return null;
  });

  // contador da aba (sem permissão, fica escondido)
  async function refreshBadge() {
    try { if (!state.me) return; setBadge(await api('/api/assistencia/resumo')); } catch { /* sem permissão */ }
  }
  setTimeout(refreshBadge, 5000); // 211 (P-206c): era 9000 ms — espera só para escalonar as consultas da abertura; encurtada
  setInterval(refreshBadge, 120000);
})();
