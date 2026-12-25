// 📣 Marketing: campanhas (canal, período, investido informado, código, link com UTM para copiar), cupons de desconto
// (% ou valor, validade, limite de usos, categorias; uso registrado e desconto SÓ SUGERIDO — a equipe aplica onde
// couber), origem dos leads (automática pelo endereço da página do site, pelo código na 1ª mensagem do WhatsApp ou
// marcada pela equipe) e relatório de leads, reservas, contratos e receita por origem/campanha.
// Aparece com "Marketing: ver"; alterar exige "Marketing: gerenciar" (marcar origem: também "CRM: editar").
// Usa os utilitários globais de app.js: $, $$, api, esc, toast, state. Documentação: docs/MARKETING.md
(() => {
  const mk = { meta: null, per: { from: '', to: '' }, orig: { channel: '', campaign_id: '', method: '' }, mark: null };
  const el = (id) => $(`#${id}`);
  const fail = (err) => dsToast(err.message, 'danger');
  const qs = (o) => new URLSearchParams(Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null))).toString();
  const opt = (obj, cur, empty) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + Object.entries(obj).map(([k, v]) => `<option value="${k}"${String(k) === String(cur ?? '') ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const optList = (list, cur, empty, label = (x) => x.label || x.name) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + list.map((x) => `<option value="${x.id}"${String(x.id) === String(cur ?? '') ? ' selected' : ''}>${esc(label(x))}</option>`).join('');
  const brDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');
  const dt = (ts) => (ts ? new Date(Number(ts) * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const brl = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const dec = (c) => (c == null ? '' : (Number(c) / 100).toFixed(2).replace('.', ','));
  const COLORS = { ok: ['#2e7d32', '#e8f5e9'], warn: ['#b8860b', '#fff8e1'], bad: ['#b42318', '#fdecea'], info: ['#3b5bdb', '#edf2ff'], off: ['#6b7280', '#f3f4f6'] };
  const tag = (kind, label) => { const [c, bg] = COLORS[kind] || COLORS.off; return `<span class="fr-al" style="background:${bg};color:${c};font-weight:600">${esc(label)}</span>`; };
  const ST_KIND = { valido: 'ok', futuro: 'info', vencido: 'off', esgotado: 'warn', inativo: 'off' };
  const USE_KIND = { sugerido: 'warn', aplicado: 'ok', cancelado: 'off' };
  const form = (f) => Object.fromEntries(new FormData(f).entries());
  const card = (inner) => `<div class="int-card" style="border:1px solid var(--line,#ddd);border-radius:10px;padding:12px;margin:10px 0">${inner}</div>`;
  const grid = 'class="grid" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px"';
  const manage = () => !!mk.meta?.can_manage;
  const periodBar = (id) => `<label>De <input type="date" id="${id}De" value="${esc(mk.per.from)}" /></label> <label>Até <input type="date" id="${id}Ate" value="${esc(mk.per.to)}" /></label>`;
  const bindPeriod = (id, fn) => { el(`${id}De`).onchange = () => { mk.per.from = el(`${id}De`).value; fn(); }; el(`${id}Ate`).onchange = () => { mk.per.to = el(`${id}Ate`).value; fn(); }; };

  function pane(id) {
    $$('#mktTabs button').forEach((b) => b.classList.toggle('active', b.dataset.mktpane === id));
    $$('#mktDlg .mkt-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
    $('#mktDlg').scrollTop = 0;
  }
  async function loadMeta() {
    mk.meta = await api('/api/marketing/meta');
    if (!mk.per.to) { mk.per.to = mk.meta.today; const d = new Date(`${mk.meta.today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - 29); mk.per.from = d.toISOString().slice(0, 10); }
  }
  async function open(tab) {
    try { await loadMeta(); } catch (err) { return dsToast(err.message, 'danger'); }
    if (!$('#mktDlg').open) $('#mktDlg').showModal();
    go(tab || 'mktCamp');
  }
  function go(tab) { pane(tab); ({ mktCamp: renderCamp, mktCup: renderCup, mktOrig: renderOrig, mktRel: renderRel })[tab]?.(); }

  // ======================================================== CAMPANHAS
  async function renderCamp() {
    const box = el('mktCamp');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    let camps; let rep;
    try { [camps, rep] = await Promise.all([api('/api/marketing/campanhas?all=1'), api(`/api/marketing/relatorio?${qs(mk.per)}`)]); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const ind = new Map(rep.campaigns.map((c) => [c.id, c]));
    const rows = camps.list.map((c) => {
      const x = ind.get(c.id) || {};
      return `<tr><td><b>${esc(c.name)}</b>${c.code ? `<br><small class="muted">código ${esc(c.code)}</small>` : ''}${c.active ? '' : ` ${tag('off', 'arquivada')}`}</td>
        <td><small>${esc(c.channel_label)}</small></td><td><small>${c.starts_at || c.ends_at ? `${brDate(c.starts_at)} a ${brDate(c.ends_at)}` : 'sem período'}</small></td>
        <td>${brl(c.budget_cents)}</td><td>${x.leads ?? 0}</td><td>${x.conversoes ?? 0}</td><td><b>${brl(x.cpl_cents)}</b></td>
        <td><button type="button" class="btn small" data-mk="copiar" data-link="${esc(c.link)}" title="${esc(c.link)}">🔗 Copiar link</button>
        ${manage() ? ` <button type="button" class="btn small" data-mk="editar-camp" data-id="${c.id}">Editar</button>` : ''}</td></tr>`;
    }).join('');
    box.innerHTML = `<p class="muted small-note">O orçamento investido é o valor <b>informado</b> pela equipe. Leads, conversões e custo por lead (investido ÷ leads) são calculados no período escolhido com o que foi registrado na origem dos leads; sem leads aparece "—". O link com UTM leva o <code>?cupom=</code> do cupom ligado à campanha (o formulário de reserva do site já preenche o campo).</p>
      <div class="row wrap" style="gap:6px;margin:6px 0">${periodBar('mkC')} ${manage() ? '<button type="button" class="btn primary" data-mk="nova-camp">➕ Nova campanha</button>' : ''}</div>
      <div id="mkCampForm"></div>
      <div class="table-wrap"><table class="table com-table"><tr><th>Campanha</th><th>Canal</th><th>Período</th><th>Investido</th><th>Leads</th><th>Conversões</th><th>Custo por lead</th><th></th></tr>
      ${rows || '<tr><td colspan="8" class="muted">Nenhuma campanha cadastrada.</td></tr>'}</table></div>`;
    bindPeriod('mkC', renderCamp);
  }
  function campForm(c = null) {
    const m = mk.meta;
    el('mkCampForm').innerHTML = card(`<form id="mkCampF" data-id="${c?.id || ''}" ${grid}>
      <b style="grid-column:1/-1">${c ? `Editar ${esc(c.name)}` : 'Nova campanha'}</b>
      <label>Nome*<input name="name" required value="${esc(c?.name || '')}" placeholder="Ex.: Natal 2026" /></label>
      <label>Canal*<select name="channel" required>${opt(m.channels, c?.channel || '', '— escolha —')}</select></label>
      <label>Início<input name="starts_at" type="date" value="${esc(c?.starts_at || '')}" /></label>
      <label>Fim<input name="ends_at" type="date" value="${esc(c?.ends_at || '')}" /></label>
      <label>Orçamento investido (R$)<input name="budget" inputmode="decimal" value="${dec(c?.budget_cents)}" placeholder="valor informado" /></label>
      <label>Código da campanha<input name="code" value="${esc(c?.code || '')}" placeholder="Ex.: NATAL (vale na 1ª mensagem do WhatsApp)" /></label>
      <label style="grid-column:1/-1">Página de destino<input name="landing_url" value="${esc(c?.landing_url || '')}" placeholder="${esc(m.default_landing)}" /></label>
      <label>utm_source<input name="utm_source" value="${esc(c?.utm_source || '')}" placeholder="vazio = pelo canal" /></label>
      <label>utm_medium<input name="utm_medium" value="${esc(c?.utm_medium || '')}" placeholder="vazio = pelo canal" /></label>
      <label>utm_campaign<input name="utm_campaign" value="${esc(c?.utm_campaign || '')}" placeholder="vazio = pelo código ou nome" /></label>
      <label style="grid-column:1/-1">Observação<textarea name="notes" rows="2">${esc(c?.notes || '')}</textarea></label>
      ${c ? `<label><input type="checkbox" name="active" value="1"${c.active ? ' checked' : ''} /> Ativa (desmarque para arquivar; nada é apagado)</label>
      <p class="muted small-note" style="grid-column:1/-1">Link atual: <code>${esc(c.link)}</code>${c.whatsapp_text ? `<br>Texto para o WhatsApp do anúncio: <b>${esc(c.whatsapp_text)}</b>` : ''}</p>` : ''}
      <div style="grid-column:1/-1" class="row"><button class="btn primary">Salvar</button> <button type="button" class="btn" data-mk="cancelar" data-box="mkCampForm">Cancelar</button></div>
    </form>`);
    el('mkCampForm').scrollIntoView({ block: 'nearest' });
  }

  // ======================================================== CUPONS
  async function renderCup() {
    const box = el('mktCup');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    let r; let uses;
    try { [r, uses] = await Promise.all([api('/api/marketing/cupons?all=1'), api('/api/marketing/usos')]); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const rows = r.list.map((c) => `<tr><td><b>${esc(c.code)}</b>${c.campaign_name ? `<br><small class="muted">${esc(c.campaign_name)}</small>` : ''}</td>
      <td>${esc(c.discount_label)}</td><td><small>${c.valid_from || c.valid_until ? `${brDate(c.valid_from)} a ${brDate(c.valid_until)}` : 'sem prazo'}</small></td>
      <td>${c.uses}${c.max_uses != null ? ` / ${c.max_uses}` : ' <small class="muted">(sem limite)</small>'}</td>
      <td><small>${c.categories.length ? esc(c.categories.join(', ')) : 'todas'}</small></td><td>${tag(ST_KIND[c.state], c.state_label)}</td>
      <td>${manage() ? `<button type="button" class="btn small" data-mk="editar-cup" data-id="${c.id}">Editar</button>` : ''}</td></tr>`).join('');
    const urows = uses.list.map((x) => `<tr><td><small>${dt(x.created_at)}${x.user_name ? ` · ${esc(x.user_name)}` : ''}</small></td><td><b>${esc(x.coupon_code)}</b></td>
      <td><small>${esc(x.reservation_code || '—')}${x.customer_name ? ` · ${esc(x.customer_name)}` : ''}</small></td>
      <td><small>sobre ${brl(x.base_cents)}</small><br><b>${brl(x.discount_cents)}</b></td><td>${tag(USE_KIND[x.status], x.status_label)}${x.note ? `<br><small class="muted">${esc(x.note)}</small>` : ''}</td>
      <td>${manage() && x.status === 'sugerido' ? `<button type="button" class="btn small" data-mk="uso-aplicado" data-id="${x.id}">✅ Apliquei</button> <button type="button" class="link" data-mk="uso-cancelar" data-id="${x.id}">cancelar</button>` : ''}</td></tr>`).join('');
    box.innerHTML = `<p class="muted small-note">⚠️ O sistema <b>não aplica</b> o desconto no preço: a cotação vem da Tabela de preços e mudar o valor de reserva, contrato ou fatura é decisão da equipe. Confira o cupom, registre o uso no pedido e o desconto aparece como <b>sugestão</b>; depois de lançar o desconto onde couber, marque "Apliquei". Nenhum cupom vem pronto.</p>
      <div class="row wrap" style="gap:6px;margin:6px 0">${manage() ? '<button type="button" class="btn primary" data-mk="novo-cup">➕ Novo cupom</button>' : ''}</div>
      <div id="mkCupForm"></div>
      <div class="table-wrap"><table class="table com-table"><tr><th>Código</th><th>Desconto</th><th>Validade</th><th>Usos</th><th>Categorias</th><th>Situação</th><th></th></tr>
      ${rows || '<tr><td colspan="7" class="muted">Nenhum cupom cadastrado.</td></tr>'}</table></div>
      ${card(`<b>Conferir cupom</b>
        <form id="mkValF" class="row wrap" style="gap:6px;margin-top:6px">
          <input name="code" placeholder="Código" required style="max-width:140px" />
          <input name="reservation_code" placeholder="Pedido (ex.: R-0001)" style="max-width:160px" />
          <select name="category_id">${optList(mk.meta.categories, '', 'Categoria (sem pedido)')}</select>
          <input name="base" inputmode="decimal" placeholder="Valor base R$ (sem pedido)" style="max-width:170px" />
          <button class="btn">Conferir</button>
        </form><div id="mkValOut"></div>`)}
      <h4>Usos registrados</h4>
      ${window.avisoTetoHtml?.(uses, 'usos de cupom', 'Aparecem os mais recentes.') || ''}
      <div class="table-wrap"><table class="table com-table"><tr><th>Quando</th><th>Cupom</th><th>Pedido / cliente</th><th>Desconto sugerido</th><th>Situação</th><th></th></tr>
      ${urows || '<tr><td colspan="6" class="muted">Nenhum uso registrado.</td></tr>'}</table></div>`;
  }
  function cupForm(c = null) {
    const m = mk.meta;
    const cats = new Set((c?.category_ids || []).map(Number));
    el('mkCupForm').innerHTML = card(`<form id="mkCupF" data-id="${c?.id || ''}" ${grid}>
      <b style="grid-column:1/-1">${c ? `Editar cupom ${esc(c.code)}` : 'Novo cupom'}</b>
      <label>Código*<input name="code" required value="${esc(c?.code || '')}" placeholder="Ex.: NATAL10"${c?.uses ? ' readonly title="Cupom já usado: o código não muda"' : ''} /></label>
      <label>Campanha<select name="campaign_id">${optList(m.campaigns, c?.campaign_id, '— nenhuma —', (x) => `${x.name}${x.active ? '' : ' (arquivada)'}`)}</select></label>
      <label>Tipo*<select name="kind" required>${opt(m.coupon_kinds, c?.kind || 'pct')}</select></label>
      <label>Desconto* (% ou R$)<input name="value" required inputmode="decimal" value="${c ? (c.kind === 'pct' ? String(c.pct).replace('.', ',') : dec(c.value_cents)) : ''}" /></label>
      <label>Válido de<input name="valid_from" type="date" value="${esc(c?.valid_from || '')}" /></label>
      <label>Válido até<input name="valid_until" type="date" value="${esc(c?.valid_until || '')}" /></label>
      <label>Limite de usos<input name="max_uses" type="number" min="1" value="${esc(c?.max_uses ?? '')}" placeholder="vazio = sem limite" /></label>
      <fieldset style="grid-column:1/-1;border:1px solid var(--line,#ddd);border-radius:8px"><legend>Categorias de carro (nenhuma marcada = todas)</legend>
        ${m.categories.map((x) => `<label style="display:inline-block;margin-right:10px"><input type="checkbox" name="cat" value="${x.id}"${cats.has(x.id) ? ' checked' : ''} /> ${esc(x.name)}</label>`).join('') || '<small class="muted">Nenhuma categoria na Tabela de preços.</small>'}</fieldset>
      <label style="grid-column:1/-1">Observação<textarea name="notes" rows="2">${esc(c?.notes || '')}</textarea></label>
      ${c ? `<label><input type="checkbox" name="active" value="1"${c.active ? ' checked' : ''} /> Ativo</label>` : ''}
      <div style="grid-column:1/-1" class="row"><button class="btn primary">Salvar</button> <button type="button" class="btn" data-mk="cancelar" data-box="mkCupForm">Cancelar</button></div>
    </form>`);
    el('mkCupForm').scrollIntoView({ block: 'nearest' });
  }

  // ======================================================== ORIGEM DOS LEADS
  async function renderOrig() {
    const box = el('mktOrig');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { r = await api(`/api/marketing/origens?${qs({ ...mk.per, ...mk.orig })}`); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const m = mk.meta;
    const rows = r.list.map((o) => `<tr><td><small>${dt(o.first_at)}</small></td><td><small>${esc(o.subject_label)}</small><br>${esc(o.label)}</td>
      <td><b>${esc(o.channel_label)}</b>${o.campaign_name ? `<br><small>📣 ${esc(o.campaign_name)}</small>` : ''}${o.coupon_code ? `<br><small>🎟️ ${esc(o.coupon_code)}</small>` : ''}${o.detail ? `<br><small class="muted">${esc(o.detail)}</small>` : ''}</td>
      <td>${tag(o.method === 'manual' ? 'info' : 'off', o.method_label)}<br><small class="muted">${esc(o.evidence || '')}${o.utm_source ? ` · utm_source=${esc(o.utm_source)}` : ''}${o.utm_campaign ? ` · utm_campaign=${esc(o.utm_campaign)}` : ''}</small></td>
      <td>${m.can_mark ? `<button type="button" class="btn small" data-mk="marcar" data-type="${o.subject_type}" data-id="${esc(o.subject_id)}" data-label="${esc(o.label)}">Corrigir</button>` : ''}</td></tr>`).join('');
    const pend = r.pending_reservations.map((p) => `<li>${esc(p.code)} · ${esc(p.customer_name)} · ${brl(p.total_cents)} <small class="muted">${dt(p.created_at)}</small>
      ${m.can_mark ? ` <button type="button" class="btn small" data-mk="marcar" data-type="reserva" data-id="${p.id}" data-label="${esc(`${p.code} · ${p.customer_name}`)}">marcar origem</button>` : ''}</li>`).join('');
    box.innerHTML = `<p class="muted small-note">Automática: chat do site e formulários do site (utm_*, <code>?cupom=</code>, gclid/fbclid ou o site de onde o visitante veio, lidos do endereço da página), 1ª mensagem do WhatsApp com o código de uma campanha/cupom cadastrado ("CUPOM NATAL") ou o texto do site ("Vim pelo site"); pedido de reserva herda da conversa ou do cliente. A primeira origem vale; a marcada pela equipe substitui a automática.</p>
      <div class="row wrap" style="gap:6px;margin:6px 0">${periodBar('mkO')}
        <select id="mkOCh">${opt(m.channels, mk.orig.channel, 'Todos os canais')}</select>
        <select id="mkOCa" style="max-width:190px">${optList(m.campaigns, mk.orig.campaign_id, 'Todas as campanhas')}</select>
        <span style="display:inline-flex;gap:6px;max-width:100%"><select id="mkOMe" style="min-width:0">${opt(m.methods, mk.orig.method, 'Automática e manual')}</select>
        ${m.can_mark ? '<button type="button" class="btn primary" style="white-space:nowrap" data-mk="buscar">🧭 Marcar origem</button>' : ''}</span></div>
      <div id="mkMark"></div>
      ${pend ? card(`<b>Pedidos de reserva do período sem origem (${r.pending_reservations.length})</b>${r.pending_corte?.cortada ? `<p class="ds-hint aviso-teto"><span class="ds-badge warn">Lista cortada</span> Foram olhados os <b>${Number(r.pending_corte.olhados).toLocaleString('pt-BR')}</b> pedidos mais recentes de <b>${Number(r.pending_corte.pedidos_no_periodo).toLocaleString('pt-BR')}</b> do período. Para olhar os demais, diminua o período.</p>` : ''}<ul style="margin:6px 0 0 18px">${pend}</ul>`) : r.pending_corte?.cortada ? `<p class="ds-hint aviso-teto"><span class="ds-badge warn">Lista cortada</span> Pedidos sem origem: foram olhados os <b>${Number(r.pending_corte.olhados).toLocaleString('pt-BR')}</b> pedidos mais recentes de <b>${Number(r.pending_corte.pedidos_no_periodo).toLocaleString('pt-BR')}</b> do período. Para olhar os demais, diminua o período.</p>` : ''}
      ${window.avisoTetoHtml?.(r, 'origens', 'Aparecem as mais recentes do período. Para ver as demais, diminua o período ou escolha o canal, a campanha ou a forma de registro.') || ''}
      <div class="table-wrap"><table class="table com-table"><tr><th>Chegou em</th><th>Lead</th><th>Origem</th><th>Como foi registrada</th><th></th></tr>
      ${rows || '<tr><td colspan="5" class="muted">Nenhuma origem registrada no período.</td></tr>'}</table></div>
      <p class="muted">${r.list.length} registro(s)</p>`;
    bindPeriod('mkO', renderOrig);
    el('mkOCh').onchange = () => { mk.orig.channel = el('mkOCh').value; renderOrig(); };
    el('mkOCa').onchange = () => { mk.orig.campaign_id = el('mkOCa').value; renderOrig(); };
    el('mkOMe').onchange = () => { mk.orig.method = el('mkOMe').value; renderOrig(); };
    if (mk.mark) markForm(mk.mark);
  }
  function searchForm() {
    el('mkMark').innerHTML = card(`<b>Marcar origem</b> <small class="muted">— busque o cliente, o pedido, a solicitação ou a conversa</small>
      <form id="mkSearchF" class="row wrap" style="gap:6px;margin-top:6px"><input name="q" placeholder="Nome, telefone, código do pedido ou protocolo" required style="max-width:320px" /> <button class="btn">Buscar</button> <button type="button" class="btn" data-mk="cancelar" data-box="mkMark">Cancelar</button></form>
      <div id="mkSearchOut"></div>`);
  }
  function markForm(s) {
    mk.mark = s;
    const m = mk.meta;
    el('mkMark').innerHTML = card(`<form id="mkMarkF" ${grid}>
      <b style="grid-column:1/-1">Origem de: ${esc(m.subjects[s.type] || s.type)} · ${esc(s.label)}</b>
      <label>Canal*<select name="channel" required>${opt(m.channels, '', '— escolha —')}</select></label>
      <label>Campanha<select name="campaign_id">${optList(m.campaigns.filter((c) => c.active), '', '— nenhuma —')}</select></label>
      <label>Cupom<select name="coupon_id">${optList(m.coupons.filter((c) => c.active), '', '— nenhum —', (c) => c.code)}</select></label>
      <label>Detalhe<input name="detail" placeholder="Quem indicou, qual parceiro, observação" /></label>
      <div style="grid-column:1/-1" class="row"><button class="btn primary">Salvar origem</button> <button type="button" class="btn" data-mk="cancelar" data-box="mkMark">Cancelar</button></div>
    </form>`);
    el('mkMark').scrollIntoView({ block: 'nearest' });
  }

  // ======================================================== RELATÓRIO
  async function renderRel() {
    const box = el('mktRel');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { r = await api(`/api/marketing/relatorio?${qs(mk.per)}`); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const line = (x, extra = '') => `<td>${x.leads}</td><td>${x.pedidos}</td><td>${x.confirmadas}</td><td>${x.contratos}</td><td>${x.conversoes}</td><td>${brl(x.valor_confirmadas_cents)}</td><td>${brl(x.faturado_cents)}</td><td>${brl(x.recebido_cents)}</td>${extra}`;
    const head = '<th>Leads</th><th>Pedidos</th><th>Confirmadas</th><th>Contratos</th><th>Conversões</th><th>Valor confirmadas</th><th>Faturado</th><th>Recebido</th>';
    const ch = r.channels.map((x) => `<tr><td><b>${esc(x.label)}</b></td>${line(x)}</tr>`).join('');
    const cp = r.campaigns.map((x) => `<tr><td><b>${esc(x.name)}</b><br><small class="muted">${esc(x.channel_label)}</small></td>${line(x, `<td>${brl(x.investido_cents)}</td><td><b>${brl(x.cpl_cents)}</b></td><td>${brl(x.custo_conversao_cents)}</td>`)}</tr>`).join('');
    const cu = r.coupons.map((x) => `<tr><td><b>${esc(x.code)}</b></td><td>${x.usos}</td><td>${x.aplicados || 0}</td><td>${brl(x.desconto_aplicado_cents)}</td></tr>`).join('');
    box.innerHTML = `<div class="row wrap" style="gap:6px;margin:6px 0">${periodBar('mkR')} <a class="btn" href="/api/marketing/relatorio.csv?${qs(mk.per)}" target="_blank" rel="noopener">⬇️ CSV</a></div>
      <h4>Por origem</h4>
      <div class="table-wrap"><table class="table com-table"><tr><th>Origem</th>${head}</tr>${ch || `<tr><td colspan="9" class="muted">Nada no período.</td></tr>`}
      <tr><td><b>Total</b></td>${line(r.total)}</tr></table></div>
      <h4>Por campanha</h4>
      <div class="table-wrap"><table class="table com-table"><tr><th>Campanha</th>${head}<th>Investido</th><th>Custo por lead</th><th>Custo por conversão</th></tr>${cp || '<tr><td colspan="12" class="muted">Nenhuma campanha.</td></tr>'}</table></div>
      <h4>Cupons usados no período</h4>
      <div class="table-wrap"><table class="table com-table"><tr><th>Cupom</th><th>Usos</th><th>Aplicados pela equipe</th><th>Desconto aplicado (sugerido)</th></tr>${cu || '<tr><td colspan="4" class="muted">Nenhum uso.</td></tr>'}</table></div>
      ${r.faturamento ? '' : '<p class="muted">Faturamento ainda sem dados: a receita aparece quando houver faturas ligadas a pedidos, contratos ou clientes.</p>'}
      <ul class="muted small-note">${r.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`;
    bindPeriod('mkR', renderRel);
  }

  // ======================================================== EVENTOS
  $$('#mktTabs button').forEach((b) => { b.onclick = () => go(b.dataset.mktpane); });
  $('#mktDlg').addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-mk]');
    if (!b) return null;
    const a = b.dataset.mk;
    try {
      if (a === 'cancelar') { el(b.dataset.box).innerHTML = ''; if (b.dataset.box === 'mkMark') mk.mark = null; return null; }
      if (a === 'copiar') {
        try { await navigator.clipboard.writeText(b.dataset.link); toast('Link copiado'); } catch { (await cxPrompt({ titulo: 'Marketing', rotulo: 'Copie o link:', valor: b.dataset.link })); }
        return null;
      }
      if (a === 'nova-camp') return campForm();
      if (a === 'editar-camp') { const r = await api('/api/marketing/campanhas?all=1'); return campForm(r.list.find((c) => c.id === Number(b.dataset.id))); }
      if (a === 'novo-cup') return cupForm();
      if (a === 'editar-cup') { const r = await api('/api/marketing/cupons?all=1'); return cupForm(r.list.find((c) => c.id === Number(b.dataset.id))); }
      if (a === 'uso-aplicado') {
        if (!(await dsConfirm({ titulo: 'Marketing', texto: 'Confirma que o desconto já foi lançado onde cabe (proposta, fatura)? O sistema não muda nenhum preço.' }))) return null;
        const r = await api(`/api/marketing/usos/${b.dataset.id}/decidir`, { method: 'POST', body: { status: 'aplicado' } }); // 098: aprovação pela alçada
        toast(r.status === 'aplicado' ? 'Desconto aprovado: uso marcado como aplicado' : (r.alcada?.mensagem || 'Aprovação registrada; falta outra etapa da alçada')); refreshBadge(); return renderCup();
      }
      if (a === 'uso-cancelar') {
        const note = (await cxPrompt({ titulo: 'Marketing', rotulo: 'Motivo do cancelamento (libera o limite de usos):' }));
        if (!note) return null;
        await api(`/api/marketing/usos/${b.dataset.id}/decidir`, { method: 'POST', body: { status: 'cancelado', note } }); toast('Uso cancelado'); refreshBadge(); return renderCup();
      }
      if (a === 'buscar') { mk.mark = null; return searchForm(); }
      if (a === 'marcar') return markForm({ type: b.dataset.type, id: b.dataset.id, label: b.dataset.label });
    } catch (err) { return fail(err); }
    return null;
  });
  $('#mktDlg').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    try {
      if (f.id === 'mkCampF') {
        const id = f.dataset.id;
        const body = form(f);
        if (id) body.active = f.elements.active?.checked ? 1 : 0;
        await api(id ? `/api/marketing/campanhas/${id}` : '/api/marketing/campanhas', { method: id ? 'PUT' : 'POST', body });
        toast('Campanha salva'); await loadMeta(); return renderCamp();
      }
      if (f.id === 'mkCupF') {
        const id = f.dataset.id;
        const body = form(f);
        delete body.cat;
        body.category_ids = [...f.querySelectorAll('input[name="cat"]:checked')].map((x) => Number(x.value));
        if (id) body.active = f.elements.active?.checked ? 1 : 0;
        await api(id ? `/api/marketing/cupons/${id}` : '/api/marketing/cupons', { method: id ? 'PUT' : 'POST', body });
        toast('Cupom salvo'); await loadMeta(); refreshBadge(); return renderCup();
      }
      if (f.id === 'mkValF') {
        const v = form(f);
        let reservation_id = '';
        if (v.reservation_code) {
          const list = await api(`/api/lion/reservations?q=${encodeURIComponent(v.reservation_code)}`).catch(() => null);
          const hit = (list?.list || []).find((x) => String(x.code).toUpperCase() === v.reservation_code.trim().toUpperCase());
          if (!hit) return dsToast('Pedido de reserva não encontrado (use o código exato, ex.: R-0001)', 'warn');
          reservation_id = hit.id;
        }
        const body = { code: v.code, reservation_id, category_id: v.category_id, base: v.base };
        const r = await api('/api/marketing/cupons/validar', { method: 'POST', body });
        el('mkValOut').innerHTML = `<p>${r.ok ? tag('ok', `Cupom ${r.code} válido`) : tag('bad', `Cupom ${r.code || v.code} não vale`)} ${r.reasons.map(esc).join(' · ')}</p>
          ${r.discount_cents != null ? `<p>Desconto <b>sugerido</b>: <b>${brl(r.discount_cents)}</b> sobre ${brl(r.base_cents)} <small class="muted">(${esc(r.note)})</small></p>` : ''}
          ${r.ok && manage() && (r.reservation || reservation_id) ? `<button type="button" class="btn small" id="mkUseBtn">📝 Registrar uso no pedido ${esc(r.reservation?.code || '')}</button>` : ''}`;
        const ub = $('#mkUseBtn');
        if (ub) ub.onclick = async () => {
          try {
            await api('/api/marketing/usos', { method: 'POST', body });
            toast('Uso registrado (desconto sugerido)'); refreshBadge(); renderCup();
          } catch (err) { fail(err); }
        };
        return null;
      }
      if (f.id === 'mkSearchF') {
        const r = await api(`/api/marketing/origens/buscar?${qs({ q: form(f).q })}`);
        el('mkSearchOut').innerHTML = r.list.length ? `<ul style="margin:6px 0 0 18px">${r.list.map((x) => `<li><small class="muted">${esc(x.subject_label)}</small> ${esc(x.label)} ${x.channel_label ? tag('info', x.channel_label) : tag('off', 'sem origem')}
          <button type="button" class="link" data-mk="marcar" data-type="${x.subject_type}" data-id="${esc(x.subject_id)}" data-label="${esc(x.label)}">marcar</button></li>`).join('')}</ul>` : '<p class="muted">Nada encontrado.</p>';
        return null;
      }
      if (f.id === 'mkMarkF') {
        await api('/api/marketing/origens', { method: 'POST', body: { ...form(f), subject_type: mk.mark.type, subject_id: mk.mark.id } });
        toast('Origem registrada'); mk.mark = null; return renderOrig();
      }
    } catch (err) { return fail(err); }
    return null;
  });

  async function refreshBadge() {
    try {
      if (!state.me) return;
      const s = await api('/api/marketing/resumo');
      $('#btnMkt').classList.remove('hidden');
      const n = s.usos_sugeridos || 0;
      const c = $('#mktBadge'); c.textContent = n; c.classList.toggle('hidden', !n);
      c.title = `${n} desconto(s) de cupom sugerido(s) aguardando a equipe · ${s.campanhas_ativas} campanha(s) no ar · ${s.leads_30d} lead(s) com origem em 30 dias`;
    } catch { $('#btnMkt').classList.add('hidden'); } // sem permissão: esconde o botão
  }
  $('#btnMkt').onclick = () => open();
  setTimeout(refreshBadge, 4500); // 211 (P-206c): era 7000 ms — espera só para escalonar as consultas da abertura; encurtada
  setInterval(refreshBadge, 600000);
  window.openMarketing = open;
  // 114: marcar/corrigir a origem (canal, campanha, cupom, detalhe e UTM) fora da tela do Marketing — no cartão do pedido
  // e na ficha 360º. Quem pode: "Marketing: gerenciar" ou "CRM: editar" (o servidor confere e audita antes → depois).
  let optsP = null;
  window.mktOriginCanMark = () => { optsP = optsP || api('/api/marketing/origens/opcoes').catch(() => null); return optsP; };
  window.mktOriginForm = async (host, { subject_type, subject_id, tela, onSaved }) => {
    const o = await window.mktOriginCanMark();
    if (!o) { dsToast('Sem permissão para marcar a origem (precisa de "Marketing: gerenciar" ou "CRM: editar").', 'warn'); return; }
    let cur = null;
    try { cur = (await api(`/api/marketing/origens/propria?${qs({ subject_type, subject_id })}`)).origem; } catch (err) { return fail(err); }
    const wrap = document.createElement('form');
    wrap.className = 'mkt-orig-form';
    wrap.style.cssText = 'border:1px dashed var(--line,#ccc);border-radius:8px;padding:8px;margin:6px 0';
    const v = (k) => esc(cur?.[k] ?? '');
    wrap.innerHTML = `<small class="muted">${cur ? `Corrigir a origem ${subject_type === 'reserva' ? 'deste pedido' : 'deste cliente'} (hoje: ${esc(cur.channel_label)} · ${esc(cur.method_label)})` : `Marcar a origem ${subject_type === 'reserva' ? 'deste pedido' : 'deste cliente'}`}. Fica registrado quem mudou e o antes → depois.</small>
      <div ${grid}>
        <label>Canal * <select name="channel" required>${opt(o.channels, cur?.channel, 'Escolha…')}</select></label>
        <label>Campanha <select name="campaign_id">${optList(o.campaigns, cur?.campaign_id, '—', (x) => x.name)}</select></label>
        <label>Cupom <select name="coupon_id">${optList(o.coupons, cur?.coupon_id, '—', (x) => x.code)}</select></label>
        <label>Detalhe <input name="detail" maxlength="300" value="${v('detail')}" placeholder="quem indicou, qual parceiro…" /></label>
        <label>utm_source <input name="utm_source" maxlength="120" value="${v('utm_source')}" /></label>
        <label>utm_medium <input name="utm_medium" maxlength="120" value="${v('utm_medium')}" /></label>
        <label>utm_campaign <input name="utm_campaign" maxlength="120" value="${v('utm_campaign')}" /></label>
      </div>
      <div class="row" style="gap:6px;margin-top:6px"><button class="btn small primary" type="submit">💾 Salvar origem</button> <button class="btn small" type="button" data-mkt-orig-cancel>Cancelar</button></div>`;
    host.querySelector('.mkt-orig-form')?.remove();
    host.append(wrap);
    wrap.querySelector('[data-mkt-orig-cancel]').onclick = () => wrap.remove();
    wrap.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/api/marketing/origens', { method: 'POST', body: { ...form(wrap), subject_type, subject_id, tela } });
        toast('Origem salva'); wrap.remove(); onSaved?.();
      } catch (err) { fail(err); }
    };
  };

  // 114: 🎁 benefício do Marketing (cupom ou indicação aprovados) na cobrança avulsa do Financeiro (sem fatura).
  window.mktBenefitDialog = async (x) => {
    let r;
    try { r = await api(`/api/marketing/beneficios/cobranca/${x.id}`); } catch (err) { fail(err); return false; }
    if (r.lancado) {
      if (!(await dsConfirm({ titulo: 'Marketing', texto: `${r.lancado.label}\n\nDesfazer o benefício? A cobrança volta a ${brl(r.lancado.original_cents)} e o benefício fica disponível de novo.` }))) return false;
      try { await api(`/api/marketing/beneficios/cobranca/${x.id}/desfazer`, { method: 'POST', body: {} }); toast('Benefício desfeito'); return true; } catch (err) { fail(err); return false; }
    }
    if (r.bloqueio) { dsToast(r.bloqueio, 'warn'); return false; }
    const ok = r.list.filter((b) => b.disponivel);
    if (!ok.length) { dsToast(`${r.customer?.name || 'Este cliente'} não tem benefício aprovado e disponível (cupom aplicado com valor ou indicação com benefício aprovado em 📣 Marketing).`, 'warn'); return false; }
    const n = await cxEscolher({ titulo: 'Lançar benefício', texto: `Cobrança: ${r.entry.description} · ${brl(r.entry.amount_cents)}. O valor da cobrança diminui; nunca acima do aprovado.`, rotulo: `Benefício aprovado de ${r.customer.name}`, opcoes: ok.map((b, i) => ({ value: String(i + 1), label: b.label })), valor: '1', confirmar: 'Lançar' });
    if (n === null) return false;
    const b = ok[Number(n) - 1];
    if (!b) { dsToast('Número inválido', 'warn'); return false; }
    try {
      const d = await api(`/api/marketing/beneficios/cobranca/${x.id}`, { method: 'POST', body: { ref: b.ref } });
      toast(`Benefício lançado: cobrança agora em ${brl(d.entry.amount_cents)}`); return true;
    } catch (err) { fail(err); return false; }
  };

  // 109: cartão "🎯 Origem e cupom" no detalhe do pedido de reserva (🦁 Comercial › Pedidos). 114: marcar/corrigir a origem.
  window.mktResvBox = async (d) => {
    const box = $('#cdMkt');
    if (!box || !d?.id) return;
    let r;
    try { r = await api(`/api/marketing/pedidos/${d.id}/marketing`); } catch { box.remove(); return; }
    if (!box.isConnected) return;
    const HER = { pedido: 'do pedido', conversa: 'da conversa', cliente: 'do cliente' };
    const o = r.origem;
    const utm = o ? [o.utm_source, o.utm_medium, o.utm_campaign].filter(Boolean).join(' / ') : '';
    box.innerHTML = `<b>🎯 Origem e cupom</b> <span class="muted small-note">(📣 Marketing)</span>
      <p style="margin:4px 0">${o ? `Chegou por <b>${esc(o.channel_label)}</b>${o.campaign_name ? ` · campanha <b>${esc(o.campaign_name)}</b>` : ''}${o.coupon_code ? ` · cupom <b>${esc(o.coupon_code)}</b>` : ''}${o.detail ? ` · ${esc(o.detail)}` : ''}
        <br><small class="muted">Origem ${esc(HER[o.herdada_de] || '')} · ${esc(o.method_label || '')}${utm ? ` · utm ${esc(utm)}` : ''}${o.evidence ? ` · ${esc(o.evidence)}` : ''}</small>` : '<span class="muted">Origem não registrada.</span>'}</p>
      ${r.cupons.length ? `<ul class="com-hist">${r.cupons.map((c) => `<li>🎟️ <b>${esc(c.coupon_code)}</b> — ${esc(c.status_label)}${c.discount_cents != null ? ` · desconto ${brl(c.discount_cents)}` : ''}</li>`).join('')}</ul>` : '<small class="muted">Nenhum cupom registrado neste pedido.</small>'}
      ${r.pode_marcar ? `<div><button type="button" class="btn small" data-mkt-orig-edit>✏️ ${o ? 'Corrigir origem' : 'Marcar origem'}</button></div>` : ''}`;
    const bt = box.querySelector('[data-mkt-orig-edit]');
    if (bt) bt.onclick = () => window.mktOriginForm(box, { subject_type: 'reserva', subject_id: String(d.id), tela: 'pedido', onSaved: () => window.mktResvBox(d) });
  };
})();
