// CRM — Ficha 360º do cliente e Segmentos (lado da equipe).
// • Na ficha do cliente: seção "🔭 360º" com origem, conversas, reservas, contratos, faturas/recibos e saldo, multas,
//   solicitações do site, tarefas, avaliações e a linha do tempo única. Cada bloco só vem da API se a pessoa tiver a
//   permissão do módulo; os que faltam aparecem como "sem permissão".
// • Na ficha do cliente: bloco "📧 E-mails trocados" (só da caixa da própria pessoa; abrir/responder no módulo E-mail).
// • Aba "🎯 Segmentos" no CRM: filtros, contagem prévia, salvar, ver a lista, exportar CSV (com permissão) e usar como
//   público de um Disparo (o disparo continua sendo criado e confirmado na tela de Disparos, pelo administrador).
// Usa os utilitários globais de app.js: $, $$, api, esc, toast, money, fmtDT2, fmtDocJs, fmtPhoneJs, crmPane,
// openCrmDetail, openChat, openCom, openComDetail, openPortal.
// Documentação: docs/CRM.md
(() => {
  const brDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');
  const dDate = (s) => (s ? new Date(s * 1000).toLocaleDateString('pt-BR', { timeZone: 'America/Cuiaba' }) : '—');

  // estilo próprio (sem mexer no style.css)
  if (!document.getElementById('c360css')) {
    const st = document.createElement('style'); st.id = 'c360css';
    st.textContent = `.c360-chips{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}.c360-chips span{background:var(--panel2,rgba(127,127,127,.12));border-radius:999px;padding:3px 10px;font-size:13px}
      .c360-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:10px;margin:8px 0}.c360-card{border:1px solid var(--border,rgba(127,127,127,.25));border-radius:8px;padding:8px 10px}
      .c360-tl{max-height:360px;overflow:auto}#cdc360 .com-hist{margin:4px 0}`;
    document.head.appendChild(st);
  }

  // ===================================================================== FICHA 360º
  window.crm360Box = (d) => {
    const root = $('#crmDetail');
    if (!root || $('#cdc360', root)) return;
    const box = document.createElement('div');
    box.className = 'com-card';
    box.id = 'cdc360';
    box.innerHTML = '<b>🔭 Visão 360º</b> <small class="muted">conversas, reservas, contratos, financeiro, multas, solicitações, tarefas e linha do tempo</small> <button type="button" class="btn small" id="cdc360Open">Abrir</button>';
    const head = $('.com-d-head', root);
    (head?.nextElementSibling?.classList.contains('com-edit-banner') ? head.nextElementSibling : head)?.after(box);
    $('#cdc360Open', box).onclick = () => load360(d.id, box);
    emailBox(d, box);
    // 135: com a ficha em abas (public/comercial-ux.js) a visão 360º carrega sozinha e se reparte pelas abas
    if (window.cxFichaPainel?.('dados') && !d.anonymized_at) load360(d.id, box);
  };

  // ===================================================================== 📧 E-MAILS TROCADOS (caixa da própria pessoa)
  // Só as mensagens das caixas que a PESSOA LOGADA lê (a dela e as compartilhadas em que está na lista). Abrir e
  // responder levam ao módulo E-mail (public/email.js). Sem a permissão "E-mail" o bloco não aparece.
  const emDate = (s) => (s ? new Date(s * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
  async function emailBox(d, after) {
    const root = $('#crmDetail');
    if (!root || $('#cdcEmail', root) || !window.openEmail) return;
    let meta;
    try { meta = await api('/api/email/meta'); } catch { return; }
    if (!meta.can_use || $('#cdcEmail', root)) return;
    const box = document.createElement('div');
    box.className = 'com-card';
    box.id = 'cdcEmail';
    const painel = window.cxFichaPainel?.('atendimento'); // 135: ficha em abas
    if (painel) { painel.prepend(box); window.cxFichaContar?.(); } else after.after(box);
    const goEmail = (fn) => { $('#crmDlg')?.close(); fn(); };
    if (!meta.accounts.some((a) => a.active)) {
      box.innerHTML = '<b>📧 E-mails trocados</b> <small class="muted">Você ainda não ligou a sua caixa de e-mail.</small> <a href="#" id="cdcEmailCad">Cadastrar minha caixa</a>';
      $('#cdcEmailCad', box).onclick = (e) => { e.preventDefault(); goEmail(() => window.openEmail('emailAcc')); };
      return;
    }
    box.innerHTML = '<b>📧 E-mails trocados</b> <span class="muted">carregando…</span>';
    let r;
    try { r = await api(`/api/email/cliente/${d.id}`); } catch (err) { box.innerHTML = `<b>📧 E-mails trocados</b> <span class="error">${esc(err.message)}</span>`; return; }
    const to = d.email ? String(d.email).trim() : '';
    box.innerHTML = `<div class="row wrap" style="justify-content:space-between;gap:6px"><span><b>📧 E-mails trocados</b> <small class="muted">da sua caixa${meta.accounts.some((a) => a.shared) ? ' e das compartilhadas em que você está' : ''} com este cliente</small></span>
        ${to ? `<button type="button" class="btn small" id="cdcEmailNew">✏️ Escrever para ${esc(to)}</button>` : ''}</div>
      <ul class="com-hist c360-tl">${r.list.map((m) => `<li><small class="muted">${emDate(m.date)}</small> ${m.direction === 'entrada' ? '📥' : '📤'} <a href="#" data-em-open="${m.id}" data-em-acc="${m.account_id}">${esc(m.subject || '(sem assunto)')}</a>
        <small class="muted">${m.direction === 'entrada' ? `de ${esc(m.from_name || m.from_addr)}` : m.by_me ? 'enviada por você' : `enviada por ${esc(m.sent_by_name || 'outra pessoa')}`}${m.shared ? ` · 📮 ${esc(m.account_address)}` : ''}${m.seen ? '' : ' · <b>não lida</b>'}</small>
        <button type="button" class="btn small" data-em-rep="${m.id}">↩️ Responder</button></li>`).join('') || '<li class="muted">Nenhum e-mail com este cliente na sua caixa.</li>'}</ul>`;
    $('#cdcEmailNew', box)?.addEventListener('click', () => goEmail(() => window.openEmail('emailNew', { to, subject: '' })));
    $$('[data-em-open]', box).forEach((a) => a.onclick = (e) => { e.preventDefault(); goEmail(() => window.openEmailThread(a.dataset.emOpen, a.dataset.emAcc)); });
    $$('[data-em-rep]', box).forEach((b) => b.onclick = () => goEmail(() => window.emailReply(b.dataset.emRep)));
  }

  async function load360(id, box) {
    box.innerHTML = '<b>🔭 Visão 360º</b> <span class="muted">carregando…</span>';
    let r;
    try { r = await api(`/api/crm/customers/${id}/360`); } catch (err) { box.innerHTML = `<b>🔭 Visão 360º</b> <span class="error">${esc(err.message)}</span>`; return; }
    const list = (items, fn, empty = 'Nenhum') => `<ul class="com-hist">${items?.length ? items.map(fn).join('') : `<li class="muted">${empty}</li>`}</ul>`;
    const card = (title, body) => `<div class="c360-card"><b>${title}</b>${body}</div>`;
    const parts = [];
    const f = r.financeiro;
    // resumo no topo
    const chips = [];
    if (r.origem !== undefined) chips.push(`🎯 Origem: <b>${r.origem ? esc(r.origem.channel_label) + (r.origem.campaign_name ? ` · ${esc(r.origem.campaign_name)}` : '') + (r.origem.coupon_code ? ` · cupom ${esc(r.origem.coupon_code)}` : '') : 'não registrada'}</b>`);
    if (r.cupons?.length) chips.push(`🎟️ ${r.cupons.length} cupom(ns)`);
    if (r.reservas) chips.push(`🚗 ${r.reservas_total} reserva(s)`);
    if (r.contratos) chips.push(`📄 ${r.contratos_total} contrato(s)`);
    if (f) chips.push(`💰 Em aberto: <b>${money(f.saldo_aberto_cents)}</b>${f.vencido_cents ? ` <span class="bc-st st-cancel">${money(f.vencido_cents)} vencido</span>` : ''}`);
    if (r.multas) chips.push(`🚨 ${r.multas.length} multa(s)`);
    if (r.avaliacoes?.media != null) chips.push(`⭐ Nota média ${String(r.avaliacoes.media).replace('.', ',')}`);
    parts.push(`<div class="c360-chips">${chips.map((c) => `<span>${c}</span>`).join('')}</div>`);
    if (r.hidden.length) parts.push(`<p class="small-note muted">Sem permissão para ver: ${r.hidden.map((h) => esc(h.label)).join(', ')}.</p>`);

    const cards = [];
    if (r.conversas) cards.push(card('💬 Conversas', list(r.conversas, (c) => `<li><a href="#" data-c360-chat="${esc(c.id)}">${esc(c.name || c.id.split('@')[0])}</a> · ${c.canal === 'site' ? 'chat do site' : 'WhatsApp'} · ${c.messages} msg <small class="muted">última ${fmtDT2(c.last_at)}</small></li>`)));
    if (r.reservas) cards.push(card('🚗 Reservas', list(r.reservas, (x) => `<li><a href="#" data-c360-res="${x.id}">${esc(x.code)}</a> · ${money(x.total_cents)} · ${esc(x.status_label)}${x.category ? ` · ${esc(x.category)}` : ''} <small class="muted">${x.start_at ? `${dDate(x.start_at)} a ${dDate(x.end_at)}` : dDate(x.created_at)}</small></li>`)));
    if (r.contratos) cards.push(card('📄 Contratos', list(r.contratos, (k) => `<li><b>${esc(k.number)}</b> · ${money(k.total_cents)} · ${esc(k.status_label)} <small class="muted">${dDate(k.created_at)}</small></li>`)));
    if (f) {
      cards.push(card('🧾 Faturas e recibos', `${f.faturas ? list(f.faturas, (i) => `<li>Fatura nº <b>${esc(i.number)}</b> · ${money(i.total_cents)} · ${esc(i.status_label)}${i.saldo_cents ? ` · saldo ${money(i.saldo_cents)}` : ''}${i.vencida ? ' <span class="bc-st st-cancel">vencida</span>' : ''} <small class="muted">venc. ${brDate(i.due_date)}</small></li>`, 'Nenhuma fatura') : ''}
        ${f.recibos?.length ? list(f.recibos, (x) => `<li>Recibo nº ${esc(x.number)} · ${money(x.amount_cents)} · ${esc(x.status_label)} <small class="muted">${brDate(x.paid_at)}</small></li>`) : ''}
        ${f.cobrancas ? `<small class="muted">Cobranças do Financeiro (fora das faturas)</small>${list(f.cobrancas, (e) => `<li>${esc(e.description)} · ${money(e.amount_cents)} · ${esc(e.status)}${e.vencida ? ' <span class="bc-st st-cancel">vencida</span>' : ''} <small class="muted">venc. ${brDate(e.due_date)}</small></li>`)}` : ''}`));
    }
    if (r.origem !== undefined) { // 109: origem do lead (com utm e evidência) e cupons do cliente
      const o = r.origem; const utm = o ? [o.utm_source, o.utm_medium, o.utm_campaign].filter(Boolean).join(' / ') : '';
      cards.push(card('🎯 Origem e cupons', `${o ? `<p style="margin:4px 0">${esc(o.channel_label)}${o.campaign_name ? ` · campanha <b>${esc(o.campaign_name)}</b>` : ''}${o.coupon_code ? ` · cupom <b>${esc(o.coupon_code)}</b>` : ''}${o.detail ? ` · ${esc(o.detail)}` : ''}<br><small class="muted">${esc(o.method_label || '')}${utm ? ` · utm ${esc(utm)}` : ''}${o.evidence ? ` · ${esc(o.evidence)}` : ''}</small></p>` : '<p class="muted">Origem não registrada.</p>'}
        ${list(r.cupons || [], (c) => `<li>🎟️ <b>${esc(c.coupon_code)}</b> · ${esc(c.status_label)}${c.discount_cents != null ? ` · ${money(c.discount_cents)}` : ''}${c.reservation_code ? ` · pedido ${esc(c.reservation_code)}` : ''} <small class="muted">${dDate(c.created_at)}</small></li>`, 'Nenhum cupom')}
        <div data-c360-orig-host><button type="button" class="btn small hidden" data-c360-orig>✏️ ${o ? 'Corrigir origem' : 'Marcar origem'}</button></div>`)); // 114
    }
    if (r.multas) cards.push(card('🚨 Multas', list(r.multas, (m) => `<li><b>${esc(m.plate)}</b> · ${brDate(m.infraction_date)} · ${money(m.amount_cents)} · ${esc(m.status_label)} <small class="muted">${esc(m.charge_label)}</small></li>`, 'Nenhuma')));
    if (r.solicitacoes) cards.push(card('🌐 Solicitações do site', list(r.solicitacoes, (s) => `<li><a href="#" data-c360-sol="${s.id}">${esc(s.protocol || s.id)}</a> · ${esc(s.type_label)} · ${esc(s.status_label)} <small class="muted">${dDate(s.created_at)}</small></li>`, 'Nenhuma')));
    if (r.tarefas) cards.push(card('📋 Tarefas', list(r.tarefas, (t) => `<li>${esc(t.title)} · ${esc(t.status_label)}${t.due_date ? ` · prazo ${brDate(t.due_date)}` : ''} <small class="muted">${esc(t.assignee_name || '')}</small></li>`, 'Nenhuma')));
    if (r.avaliacoes) cards.push(card('⭐ Avaliações', list(r.avaliacoes.atendimento, (a) => `<li>Nota ${a.rating} <small class="muted">${dDate(a.at)}</small></li>`, 'Nenhuma avaliação do atendimento') + (r.avaliacoes.convites_google.length ? `<small class="muted">Convite para avaliar no Google enviado ${r.avaliacoes.convites_google.length}× (último ${dDate(r.avaliacoes.convites_google[0].at)})</small>` : '')));
    parts.push(card('🕒 Linha do tempo', `<ul class="com-hist c360-tl">${r.timeline.map((e) => `<li><small class="muted">${fmtDT2(e.at)}</small> ${e.icon} ${e.ref?.chat ? `<a href="#" data-c360-chat="${esc(e.ref.chat)}">${esc(e.title)}</a>` : e.ref?.reserva ? `<a href="#" data-c360-res="${e.ref.reserva}">${esc(e.title)}</a>` : e.ref?.email ? `<a href="#" data-c360-email="${e.ref.email}" data-c360-conta="${e.ref.conta}">${esc(e.title)}</a>` : esc(e.title)}</li>`).join('') || '<li class="muted">Nada ainda</li>'}</ul>`));
    const root = $('#crmDetail');
    let sc = box;
    if (window.cxFichaPainel?.('dados') && root?.contains(box)) {
      // 135: ficha em abas — cada bloco vai para a sua aba (public/comercial-ux.js decide pelo título) e os
      // números principais viram a faixa de indicadores do topo
      sc = root;
      $$('[data-c360-card]', root).forEach((e) => e.remove());
      const tmp = document.createElement('div');
      tmp.innerHTML = cards.join('') + parts.pop();
      if (r.reservas) $('[data-cx-card="reservas"]', root)?.remove(); // a lista da 360º é mais completa
      [...tmp.children].forEach((c) => { c.classList.add('com-card'); c.dataset.c360Card = '1'; root.appendChild(c); });
      const kp = $('.cx-kpis', root);
      if (kp) {
        const kpi = (rot, val, extra = '') => `<div class="ds-kpi"><span class="ds-kpi-label">${rot}</span><strong class="ds-kpi-value ds-num">${val}</strong>${extra}</div>`;
        kp.innerHTML = [
          r.reservas ? kpi('Reservas', r.reservas_total) : '',
          r.contratos ? kpi('Contratos', r.contratos_total) : '',
          f ? kpi('Em aberto', money(f.saldo_aberto_cents), f.vencido_cents ? `<span class="ds-kpi-delta down">${money(f.vencido_cents)} vencido</span>` : '<span class="ds-kpi-delta up">nada vencido</span>') : '',
          r.multas ? kpi('Multas', r.multas.length) : '',
          r.avaliacoes?.media != null ? kpi('Nota média', String(r.avaliacoes.media).replace('.', ',')) : '',
        ].join('');
      }
      box.innerHTML = `<div class="row wrap" style="justify-content:space-between"><b>🔭 Visão 360º</b> <button type="button" class="btn small" id="cdc360Reload">↻ Atualizar</button></div>${parts.join('')}`;
      window.cxFichaContar?.();
    } else {
      parts.splice(parts.length - 1, 0, `<div class="c360-grid">${cards.join('')}</div>`);
      box.innerHTML = `<div class="row wrap" style="justify-content:space-between"><b>🔭 Visão 360º</b> <button type="button" class="btn small" id="cdc360Reload">↻ Atualizar</button></div>${parts.join('')}`;
    }
    $('#cdc360Reload', box).onclick = () => load360(id, box);
    const ob = $('[data-c360-orig]', sc); // 114: marcar/corrigir a origem do cliente (public/marketing.js)
    if (ob && window.mktOriginCanMark) window.mktOriginCanMark().then((ok) => { if (!ok) return; ob.classList.remove('hidden'); ob.onclick = () => window.mktOriginForm(ob.parentElement, { subject_type: 'cliente', subject_id: String(id), tela: 'ficha', onSaved: () => load360(id, box) }); });
    $$('[data-c360-chat]', sc).forEach((a) => a.onclick = (e) => { e.preventDefault(); $('#crmDlg').close(); openChat(a.dataset.c360Chat); });
    $$('[data-c360-res]', sc).forEach((a) => a.onclick = async (e) => { e.preventDefault(); $('#crmDlg').close(); await openCom({ pane: 'comList' }); openComDetail(a.dataset.c360Res); });
    $$('[data-c360-email]', sc).forEach((a) => a.onclick = (e) => { e.preventDefault(); $('#crmDlg').close(); window.openEmailThread?.(a.dataset.c360Email, a.dataset.c360Conta); });
    $$('[data-c360-sol]', sc).forEach((a) => a.onclick = (e) => { e.preventDefault(); $('#crmDlg').close(); openPortal({ id: a.dataset.c360Sol }); });
  }

  // ===================================================================== SEGMENTOS
  const sg = { meta: null, list: [], editing: null };
  const tabs = $('#crmTabs');
  if (tabs && !$('[data-rpane="crmSeg"]', tabs)) {
    tabs.insertAdjacentHTML('beforeend', '<button data-rpane="crmSeg">🎯 Segmentos</button>');
    const pane = document.createElement('div');
    pane.id = 'crmSeg'; pane.className = 'crm-pane com-pane hidden';
    $('#crmRem').after(pane);
    tabs.addEventListener('click', (e) => { if (e.target.closest('[data-rpane="crmSeg"]')) loadSegments(); });
  }

  const sel = (name, opts, val, first = 'Qualquer') => `<select name="${name}"><option value="">${first}</option>${opts.map(([k, l]) => `<option value="${esc(k)}" ${String(val ?? '') === String(k) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const FILTER_TEXT = (f, m) => {
    const t = [];
    if (f.type) t.push(f.type === 'pj' ? 'PJ' : 'PF');
    if (f.stage) t.push(`situação ${f.stage}`);
    if (f.city) t.push(f.city);
    if (f.state) t.push(f.state);
    if (f.channel) t.push(`origem ${m?.channels?.[f.channel] || f.channel}`);
    if (f.campaign_id) t.push(`campanha ${m?.campaigns?.find((c) => c.id === f.campaign_id)?.name || `#${f.campaign_id}`}`);
    if (f.contrato_ativo) t.push(f.contrato_ativo === 'sim' ? 'com contrato ativo' : 'sem contrato ativo');
    if (f.sem_locacao_dias) t.push(`sem locar há ${f.sem_locacao_dias}+ dias`);
    if (f.faturas_atraso) t.push(f.faturas_atraso === 'sim' ? 'com fatura em atraso' : 'sem fatura em atraso');
    if (f.category_id) t.push(`já alugou ${m?.categories?.find((c) => c.id === f.category_id)?.name || 'categoria'}`);
    if (f.aceita_mensagens) t.push('aceita mensagens');
    return t.join(' · ') || 'todos os clientes';
  };

  async function loadSegments() {
    const pane = $('#crmSeg');
    try {
      sg.meta ||= await api('/api/crm/segmentos/meta');
      sg.list = (await api('/api/crm/segmentos?all=1')).list;
    } catch (err) { pane.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
    const m = sg.meta;
    pane.innerHTML = `
      <div class="rep-filters"><b>Segmentos salvos</b> ${m.allowed.salvar ? '<button type="button" class="btn primary small" id="sgNew">➕ Novo segmento</button>' : ''}
        <span class="muted small-note">Recalculados na hora. Quem respondeu SAIR nunca entra no público de um disparo.</span></div>
      <div class="table-wrap"><table class="table com-table"><thead><tr><th>Segmento</th><th>Filtros</th><th>Clientes</th><th>Último disparo</th><th></th></tr></thead><tbody>
        ${sg.list.map((s) => `<tr data-sg="${s.id}" class="${s.active ? '' : 'muted'}"><td><b>${esc(s.name)}</b>${s.active ? '' : ' <small>(arquivado)</small>'}${s.description ? `<br><small class="muted">${esc(s.description)}</small>` : ''}</td>
          <td><small>${esc(FILTER_TEXT(s.filters, m))}</small></td><td>${s.last_count ?? '—'}</td><td>${s.last_used_at ? dDate(s.last_used_at) : '—'}</td>
          <td class="nowrap"><button type="button" class="btn small" data-sg-act="ver">👥 Ver</button>${m.allowed.salvar ? ` <button type="button" class="btn small" data-sg-act="edit">✏️</button> <button type="button" class="btn small" data-sg-act="arch">${s.active ? '🗄️ Arquivar' : '♻️ Reativar'}</button>` : ''}</td></tr>`).join('')
        || '<tr><td colspan="5" class="muted">Nenhum segmento ainda. Crie um com os filtros (ex.: PJ de Cuiabá sem locar há 90 dias).</td></tr>'}
      </tbody></table></div>
      <div id="sgEditor"></div><div id="sgView"></div>`;
    $('#sgNew')?.addEventListener('click', () => editSegment(null));
    $$('#crmSeg [data-sg-act]').forEach((b) => b.onclick = async () => {
      const s = sg.list.find((x) => String(x.id) === b.closest('[data-sg]').dataset.sg);
      if (b.dataset.sgAct === 'edit') return editSegment(s);
      if (b.dataset.sgAct === 'ver') return viewSegment(s);
      if (b.dataset.sgAct === 'arch') {
        if (s.active && !(await dsConfirm({ titulo: 'Segmentos', texto: `Arquivar o segmento "${s.name}"? Ele não é apagado e pode ser reativado.` }))) return;
        try { await api(`/api/crm/segmentos/${s.id}`, { method: 'PUT', body: { active: !s.active } }); toast(s.active ? 'Segmento arquivado' : 'Segmento reativado'); loadSegments(); } catch (err) { dsToast(err.message, 'danger'); }
      }
    });
  }

  function editSegment(s) {
    const m = sg.meta; const f = s?.filters || {};
    const box = $('#sgEditor'); $('#sgView').innerHTML = '';
    box.innerHTML = `<form class="bc-box" id="sgForm" autocomplete="off"><legend>${s ? '✏️ Editar segmento' : '➕ Novo segmento'}</legend>
      <div class="com-grid3">
        <label>Nome <input name="name" required maxlength="80" value="${esc(s?.name || '')}" placeholder="Ex.: PJ de Cuiabá"></label>
        <label style="grid-column: span 2">Descrição <input name="description" maxlength="300" value="${esc(s?.description || '')}"></label>
        <label>Tipo ${sel('type', [['pf', 'Pessoa física'], ['pj', 'Empresa (PJ)']], f.type, 'PF e PJ')}</label>
        <label>Situação ${sel('stage', [['lead', 'Lead'], ['cliente', 'Cliente'], ['inativo', 'Inativo']], f.stage, 'Todas')}</label>
        <label>Cidade <input name="city" list="sgCities" maxlength="80" value="${esc(f.city || '')}"><datalist id="sgCities">${m.cities.map((c) => `<option value="${esc(c.city)}">`).join('')}</datalist></label>
        <label>UF ${sel('state', m.states.map((u) => [u, u]), f.state, 'Todas')}</label>
        ${m.channels ? `<label>Origem ${sel('channel', Object.entries(m.channels), f.channel)}</label>` : ''}
        ${m.campaigns ? `<label>Campanha ${sel('campaign_id', m.campaigns.map((c) => [c.id, c.name]), f.campaign_id, 'Qualquer')}</label>` : ''}
        ${m.allowed.contrato_ativo ? `<label>Contrato ativo ${sel('contrato_ativo', [['sim', 'Tem contrato ativo'], ['nao', 'Não tem']], f.contrato_ativo)}</label>` : ''}
        ${m.allowed.categoria ? `<label>Última locação há mais de <input name="sem_locacao_dias" type="number" min="0" max="3650" value="${esc(f.sem_locacao_dias || '')}" placeholder="dias"></label>` : ''}
        ${m.allowed.faturas_atraso ? `<label>Faturas em atraso ${sel('faturas_atraso', [['sim', 'Tem fatura vencida'], ['nao', 'Não tem']], f.faturas_atraso)}</label>` : ''}
        ${m.categories ? `<label>Já alugou a categoria ${sel('category_id', m.categories.map((c) => [c.id, c.name]), f.category_id)}</label>` : ''}
      </div>
      <label class="bc-radio"><input type="checkbox" name="aceita_mensagens" ${f.aceita_mensagens ? 'checked' : ''}> Só quem <b>aceita receber mensagens</b> (autorizou marketing no cadastro e não respondeu SAIR)</label>
      <p class="bc-count" id="sgCount"></p><p class="error" id="sgMsg"></p>
      <div class="bc-actions"><button type="button" class="btn" id="sgCancel">Cancelar</button> <button class="btn primary">💾 Salvar segmento</button></div></form>`;
    const form = $('#sgForm');
    const filters = () => {
      const fd = Object.fromEntries(new FormData(form));
      const out = {};
      for (const k of ['type', 'stage', 'city', 'state', 'channel', 'campaign_id', 'contrato_ativo', 'sem_locacao_dias', 'faturas_atraso', 'category_id']) if (fd[k]) out[k] = fd[k];
      out.aceita_mensagens = form.elements.aceita_mensagens.checked;
      return out;
    };
    let t;
    const count = () => {
      clearTimeout(t);
      t = setTimeout(async () => {
        if (!form.isConnected) return; // formulário já fechado/salvo
        try {
          const r = await api('/api/crm/segmentos/previa', { method: 'POST', body: { filters: filters() } });
          if (!form.isConnected) return;
          $('#sgCount').innerHTML = `<b>${r.total.toLocaleString('pt-BR')}</b> cliente(s) · ${r.com_whatsapp} com WhatsApp · <b>${r.alcancaveis}</b> podem receber disparo (têm conversa no WhatsApp e não saíram)${r.sairam ? ` · ${r.sairam} responderam SAIR` : ''}${r.sem_autorizacao ? ` · ${r.sem_autorizacao} sem autorização de marketing` : ''}`;
          $('#sgMsg').textContent = '';
        } catch (err) { if (form.isConnected) { $('#sgMsg').textContent = err.message; $('#sgCount').textContent = ''; } }
      }, 250);
    };
    form.addEventListener('input', count); form.addEventListener('change', count); count();
    $('#sgCancel').onclick = () => { box.innerHTML = ''; };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const body = { name: form.elements.name.value, description: form.elements.description.value, filters: filters() };
      try {
        await api(s ? `/api/crm/segmentos/${s.id}` : '/api/crm/segmentos', { method: s ? 'PUT' : 'POST', body });
        toast('Segmento salvo'); loadSegments();
      } catch (err) { $('#sgMsg').textContent = err.message; }
    };
    box.scrollIntoView({ block: 'nearest' });
  }

  async function viewSegment(s) {
    const box = $('#sgView'); $('#sgEditor').innerHTML = '';
    box.innerHTML = '<p class="muted">Calculando…</p>';
    let r;
    try { r = await api(`/api/crm/segmentos/${s.id}/clientes`); } catch (err) { box.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
    const m = sg.meta;
    box.innerHTML = `<div class="bc-box"><legend>👥 ${esc(s.name)}</legend>
      <p><b>${r.total}</b> cliente(s) · ${r.com_whatsapp} com WhatsApp · <b>${r.alcancaveis}</b> podem receber disparo (têm conversa no WhatsApp e não saíram)${r.sairam ? ` · ${r.sairam} responderam SAIR` : ''}</p>
      <div class="row wrap">${m.allowed.csv ? `<a class="btn small" href="/api/crm/segmentos/${s.id}/clientes.csv" download>⬇️ Exportar CSV</a>` : '<small class="muted">Exportar CSV exige a permissão "Relatórios".</small>'}
        ${m.allowed.disparo && s.active ? `<button type="button" class="btn small primary" id="sgBc">📣 Usar em um disparo</button>` : ''}</div>
      <div class="table-wrap"><table class="table com-table"><thead><tr><th>Cliente</th><th>Cidade</th><th>WhatsApp</th><th>Mensagens</th></tr></thead><tbody>
        ${r.list.map((x) => `<tr class="clickable" data-cid="${x.id}"><td><b>${esc(x.name)}</b>${x.type === 'pj' ? ' <small class="muted">PJ</small>' : ''}</td><td>${esc([x.city, x.state].filter(Boolean).join('/'))}</td>
          <td>${esc(fmtPhoneJs(x.whatsapp))}</td><td>${x.saiu ? '🚫 respondeu SAIR' : !x.conversa ? '— sem conversa no WhatsApp' : x.consent_marketing ? '✅ autorizou' : '⚠️ sem autorização de marketing'}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Ninguém neste segmento agora.</td></tr>'}
      </tbody></table></div>${r.total > r.list.length ? `<p class="small-note muted">Mostrando ${r.list.length} de ${r.total}. O CSV traz todos.</p>` : ''}</div>`;
    $$('#sgView [data-cid]').forEach((tr) => tr.onclick = () => openCrmDetail(tr.dataset.cid));
    $('#sgBc')?.addEventListener('click', async () => {
      // abre um disparo novo já com o segmento escolhido; o envio só começa depois de agendado e confirmado lá
      $('#crmDlg').close();
      window.crmSegPreset = s.id;
      await openBroadcasts();
      bcEdit(null);
    });
  }

  // ===================================================================== DISPAROS: escolha do segmento
  // app.js chama ao abrir o formulário do disparo (bcEdit): preenche a lista e, se veio do CRM, já marca o segmento.
  window.crmSegFill = async (current) => {
    const s = $('#bcSegment'); if (!s) return;
    let list = [];
    try { list = (await api('/api/crm/segmentos')).list; } catch { list = []; }
    const want = window.crmSegPreset || current || '';
    s.innerHTML = `<option value="">Escolha um segmento…</option>${list.map((x) => `<option value="${x.id}">${esc(x.name)}${x.last_count != null ? ` (${x.last_count})` : ''}</option>`).join('')}`;
    if (want) {
      s.value = String(want);
      if (window.crmSegPreset) { const r = $('#bcForm [name=aud][value=segment]'); if (r) r.checked = true; }
    }
    window.crmSegPreset = null;
    s.onchange = () => { const r = $('#bcForm [name=aud][value=segment]'); if (r && s.value) r.checked = true; };
    if (typeof bcUpdate === 'function') bcUpdate();
  };
  window.crmSegName = (id) => sg.list.find((x) => x.id === id)?.name || null;
})();
