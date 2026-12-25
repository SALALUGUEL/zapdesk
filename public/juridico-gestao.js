// ⚖️ Jurídico — abas de gestão (migração 096): 📑 Contratos com terceiros (vigência, aviso prévio, reajuste,
// renovações/aditivos, anexos), 📨 Notificações extrajudiciais de cobrança (a partir das contas vencidas do
// Financeiro; rascunho → aprovação humana → envio) e 📊 Carteira e provisão (CPC 25, relatório para a diretoria,
// alertas diários por e-mail/WhatsApp). Usa os utilitários globais de app.js: $, $$, api, esc, toast.
// Documentação: docs/JURIDICO.md
(() => {
  // 136: diálogos do padrão (public/ds.js) no lugar de prompt()/confirm()/alert() nativos
  const TITULO_DLG = '⚖️ Jurídico'; // título dos diálogos deste módulo (dsPrompt/dsConfirm direto, 148)
  const sure = (texto, perigo = false) => dsConfirm({ titulo: TITULO_DLG, texto: String(texto), perigo });
  const g = { meta: null, ct: null };
  const brl = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const brDT = (ts) => (ts ? new Date(ts * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
  const money2 = (c) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));
  const opt = (obj, cur, empty) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + Object.entries(obj).map(([k, v]) => `<option value="${k}"${String(k) === String(cur ?? '') ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const info = (l, x) => `<div><small class="muted">${l}</small><br>${x ?? '—'}</div>`;
  const AL = { vencido: 'fr-al-late', vencendo: 'fr-al-soon', aviso: 'fr-al-late', reajuste: 'fr-al-info', rascunho: 'fr-al-soon', aprovada: 'fr-al-info', enviada: '', cancelada: '', provisionar: 'fr-al-late', divulgar: 'fr-al-soon', nada: '', ativo_contingente: 'fr-al-info', classificar: 'fr-al-soon' };
  const tag = (k, label) => `<span class="fr-al ${AL[k] || ''}">${esc(label)}</span>`;
  const el = (id) => document.getElementById(id);
  const fail = (err) => dsToast(err.message, 'danger');
  async function meta() { g.meta = await api('/api/juridico/gestao/meta'); const n = g.meta.summary.contratos_alerta; const c = el('jurCtCount'); if (c) { c.textContent = n; c.classList.toggle('hidden', !n); } return g.meta; }

  // ======================================================== 📑 contratos com terceiros
  async function renderContracts() {
    try { await meta(); } catch (err) { el('jurContratos').innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const m = g.meta; g.ct = null;
    el('jurContratos').innerHTML = `
      <div class="rep-filters ds-toolbar">
        <label>Procurar <input type="search" id="jgCtQ" placeholder="CT-00001, parte, objeto, CNPJ" /></label>
        <label>Situação <select id="jgCtSt">${opt(m.contract_status, 'vigente')}<option value="todos">Todos</option></select></label>
        <label>Tipo <select id="jgCtKind">${opt(m.contract_kinds, '', 'Todos')}</select></label>
        <label class="check"><input type="checkbox" id="jgCtAl" /> só com alerta</label>
        ${m.can_manage ? '<button type="button" class="btn primary" data-jg="ct-novo">➕ Novo contrato</button>' : ''}
      </div>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table" id="jgCtTable"></table></div>
      <p class="muted small-note">Alertas: fim em ${m.contract_alert_days} dias, último dia do aviso prévio e reajuste em ${m.notice_alert_days} dias, contrato vencido ainda vigente. Os dados vêm do contrato assinado: confira lá.</p>`;
    let tmr; el('jgCtQ').oninput = () => { clearTimeout(tmr); tmr = setTimeout(loadContracts, 300); };
    ['jgCtSt', 'jgCtKind', 'jgCtAl'].forEach((id) => { el(id).onchange = loadContracts; });
    loadContracts();
  }
  async function loadContracts() {
    const q = new URLSearchParams({ q: el('jgCtQ').value, status: el('jgCtSt').value, kind: el('jgCtKind').value, alerta: el('jgCtAl').checked ? '1' : '' });
    try {
      const resp219 = await api(`/api/juridico/contratos-terceiros?${q}`); const { list: rows } = resp219;
      window.avisoTeto?.(el('jgCtTable'), resp219, 'contratos', 'Os vigentes vêm primeiro, pelo término. Para achar os demais, escolha a situação ou o tipo, ou procure pela outra parte, objeto, CPF/CNPJ ou código — a procura olha todos.'); // 219 (P-215a)
      el('jgCtTable').innerHTML = rows.length ? `<tr><th>Contrato</th><th>Outra parte</th><th>Objeto</th><th>Vigência</th><th>Valor</th><th>Responsável</th><th>Alertas</th></tr>${rows.map((k) => `
        <tr class="fr-row" data-jg-ct="${k.id}"><td><b>${esc(k.code)}</b><br><small class="muted">${esc(k.kind_label.split(' (')[0])}</small></td>
        <td>${esc(k.counterparty)}${k.doc_fmt ? `<br><small>${esc(k.doc_fmt)}</small>` : ''}</td><td>${esc(k.object)}</td>
        <td>${brDate(k.start_date)} → ${k.end_date ? brDate(k.end_date) : 'indeterminado'}${k.auto_renew ? '<br><small class="muted">renova sozinho</small>' : ''}</td>
        <td>${k.value_cents != null ? `${brl(k.value_cents)} <small class="muted">${esc(k.value_period_label || '')}</small>` : '—'}</td><td>${esc(k.responsible_name || '—')}</td>
        <td>${k.status !== 'vigente' ? tag('', k.status_label) : k.alerts.map((a) => tag(a.level, a.text)).join('<br>') || '—'}</td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhum contrato.</td></tr>';
    } catch (err) { el('jgCtTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }
  function contractForm(k = {}) {
    const m = g.meta; const users = window.__jurUsers || [];
    el('jurContratos').innerHTML = `<form class="pt-new" id="jgCtForm">
      <h3>${k.id ? `✏️ ${esc(k.code)}` : '➕ Novo contrato com terceiro'}</h3>
      <div class="rep-filters ds-toolbar">
        <label>Tipo <select name="kind" required>${opt(m.contract_kinds, k.kind, 'Escolha')}</select></label>
        <label style="flex:1">Outra parte <input name="counterparty" maxlength="160" required value="${esc(k.counterparty || '')}" placeholder="fornecedor, locador, prestador" /></label>
        <label>CPF/CNPJ <input name="doc" maxlength="18" style="width:160px" value="${esc(k.doc_fmt || '')}" /></label>
      </div>
      <label>Objeto <input name="object" maxlength="300" required value="${esc(k.object || '')}" placeholder="ex.: locação do pátio da Av. ...; manutenção dos ar-condicionados" /></label>
      <div class="rep-filters ds-toolbar">
        <label>Início <input type="date" name="start_date" value="${k.start_date || ''}" /></label>
        <label>Fim <input type="date" name="end_date" value="${k.end_date || ''}" /> <small class="muted">vazio = indeterminado</small></label>
        <label class="check"><input type="checkbox" name="auto_renew" value="1" ${k.auto_renew ? 'checked' : ''} /> renovação automática</label>
        <label>Aviso prévio (dias) <input type="number" name="notice_days" min="0" max="730" style="width:80px" value="${k.notice_days ?? ''}" /></label>
      </div>
      <div class="rep-filters ds-toolbar">
        <label>Valor (R$) <input name="value" inputmode="decimal" style="width:130px" value="${money2(k.value_cents)}" /></label>
        <label>Período <select name="value_period">${opt(m.value_periods, k.value_period, '—')}</select></label>
        <label>Índice de reajuste <input name="readjust_index" maxlength="60" style="width:120px" value="${esc(k.readjust_index || '')}" placeholder="como no contrato" /></label>
        <label>Próxima data-base <input type="date" name="readjust_date" value="${k.readjust_date || ''}" /></label>
        <label>Responsável <select name="responsible_id"><option value="">—</option>${users.map((u) => `<option value="${u.id}"${u.id === k.responsible_id ? ' selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>
      </div>
      <label>Observações <textarea name="notes" rows="2" maxlength="3000">${esc(k.notes || '')}</textarea></label>
      <label class="check"><input type="checkbox" name="criar_tarefa" value="1" /> criar tarefa para o responsável no último dia do aviso prévio (ou no fim)</label>
      <p class="pt-new-actions"><button class="btn primary">Salvar</button> <button type="button" class="btn" data-jg="${k.id ? 'ct-voltar' : 'ct-lista'}">Voltar</button> <span class="muted" data-jg-msg></span></p>
    </form>`;
    const f = el('jgCtForm');
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      const body = Object.fromEntries(new FormData(f)); body.auto_renew = f.auto_renew.checked ? '1' : ''; body.criar_tarefa = f.criar_tarefa.checked ? '1' : '';
      try { const x = await api(k.id ? `/api/juridico/contratos-terceiros/${k.id}` : '/api/juridico/contratos-terceiros', { method: k.id ? 'PUT' : 'POST', body }); toast(k.id ? 'Contrato salvo' : `Contrato ${x.code} cadastrado`); renderContract(x); } catch (err) { $('[data-jg-msg]', f).textContent = err.message; }
    };
  }
  async function openContract(id) { try { renderContract(await api(`/api/juridico/contratos-terceiros/${id}`)); } catch (err) { fail(err); } }
  function renderContract(k) {
    g.ct = k; const full = k.can_manage;
    el('jurContratos').innerHTML = `
      <p><button type="button" class="btn small" data-jg="ct-lista">← Contratos</button></p>
      <h3>${esc(k.code)} · ${esc(k.counterparty)} ${tag(k.status === 'vigente' ? '' : 'cancelada', k.status_label)}</h3>
      <p style="margin:2px 0 8px">${esc(k.object)}</p>
      ${k.alerts.length ? `<p>${k.alerts.map((a) => tag(a.level, a.text)).join(' ')}</p>` : ''}
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:8px">
        ${info('Tipo', esc(k.kind_label))}${info('CPF/CNPJ', esc(k.doc_fmt || '—'))}${info('Empresa do grupo', esc(k.entity_name || '—'))}
        ${info('Início', brDate(k.start_date))}${info('Fim', k.end_date ? brDate(k.end_date) : 'indeterminado')}${info('Renovação automática', k.auto_renew ? 'Sim' : 'Não')}
        ${info('Aviso prévio', k.notice_days ? `${k.notice_days} dias${k.notice_last_day ? ` · último dia ${brDate(k.notice_last_day)}` : ''}` : '—')}
        ${info('Valor', k.value_cents != null ? `${brl(k.value_cents)} ${esc(k.value_period_label || '')}` : '—')}${info('Reajuste', `${esc(k.readjust_index || '—')}${k.readjust_date ? ` · ${brDate(k.readjust_date)}` : ''}`)}
        ${info('Responsável', esc(k.responsible_name || '—'))}${k.status_reason ? info('Motivo da situação', esc(k.status_reason)) : ''}
      </div>
      ${k.notes ? `<p><small class="muted">Observações</small><br>${esc(k.notes)}</p>` : ''}
      ${full ? `<p class="pt-new-actions"><button type="button" class="btn" data-jg="ct-editar">✏️ Editar</button>
        ${k.status === 'vigente' ? '<button type="button" class="btn" data-jg-ctst="encerrado">⏹️ Encerrar</button> <button type="button" class="btn" data-jg-ctst="rescindido">✂️ Rescindir</button>' : '<button type="button" class="btn" data-jg-ctst="vigente">▶️ Reativar</button>'}</p>` : ''}
      ${full && k.status === 'vigente' ? `<h4 class="dash-h">🔁 Renovação, aditivo ou reajuste</h4>
      <form class="rep-filters ds-toolbar" id="jgAmend">
        <label>O quê <select name="kind"><option value="renovacao">Renovação</option><option value="aditivo">Aditivo</option><option value="reajuste">Reajuste</option></select></label>
        <label>Data <input type="date" name="date" /></label>
        <label>Novo fim <input type="date" name="new_end_date" /></label>
        <label>Novo valor (R$) <input name="new_value" inputmode="decimal" style="width:120px" /></label>
        <label>Próxima data-base <input type="date" name="next_readjust_date" /></label>
        <label style="flex:1">Observação <input name="note" maxlength="1000" placeholder="ex.: 2º termo aditivo; reajuste pelo índice do contrato" /></label>
        <button class="btn">Registrar</button></form>` : ''}
      <h4 class="dash-h">📎 Documentos</h4>
      ${k.files.length ? `<table class="table com-table ds-table">${k.files.map((f) => `<tr><td>${esc(f.title || f.file_name)}${f.archived_at ? ' <small class="muted">(arquivado)</small>' : ''}</td><td><a href="/api/juridico/contratos-terceiros-documentos/${f.id}/arquivo?view=1" target="_blank" rel="noopener">abrir</a></td><td>${full && !f.archived_at ? `<button type="button" class="btn small" data-jg-ctarq="${f.id}">Arquivar</button>` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhum documento.</p>'}
      ${full ? `<form class="rep-filters ds-toolbar" id="jgCtFile"><label>Título <input name="title" maxlength="160" placeholder="contrato assinado, aditivo…" /></label><input type="file" name="file" accept="application/pdf,image/*" required /><button class="btn">📎 Incluir</button></form>` : ''}
      <h4 class="dash-h">🕑 Histórico</h4>
      <table class="table com-table ds-table">${k.events.map((e) => `<tr><td>${brDate(e.date)}</td><td>${esc(e.kind_label)}</td><td>${esc(e.note)}</td><td><small class="muted">${esc(e.user_name || '')} ${brDT(e.created_at)}</small></td></tr>`).join('')}</table>`;
    const am = el('jgAmend');
    if (am) am.onsubmit = (ev) => { ev.preventDefault(); act(() => api(`/api/juridico/contratos-terceiros/${k.id}/alteracao`, { method: 'POST', body: Object.fromEntries(new FormData(am)) }), 'Registrado', renderContract); };
    const ff = el('jgCtFile');
    if (ff) ff.onsubmit = (ev) => { ev.preventDefault(); act(() => api(`/api/juridico/contratos-terceiros/${k.id}/documentos`, { method: 'POST', body: new FormData(ff) }), 'Documento incluído', () => openContract(k.id)); };
  }
  async function act(fn, msg, then) { try { const r = await fn(); toast(msg); if (then) then(r); } catch (err) { fail(err); } }

  // ======================================================== 📨 notificações de cobrança
  async function renderNotices() {
    try { await meta(); } catch (err) { el('jurNotif').innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const m = g.meta;
    el('jurNotif').innerHTML = `
      <p class="muted small-note">Notificação extrajudicial de cobrança a partir das contas de clientes <b>vencidas e em aberto</b> no 💰 Financeiro. O texto vem de um modelo da aba 📝 Modelos (campos {{notificado.nome}}, {{debito.total}}, {{debito.lista}}, {{debito.prazo_pagamento}}…). Nada é enviado sem <b>aprovação de uma pessoa</b>; antes de aprovar e de enviar, o sistema confere se as contas continuam em aberto.</p>
      ${m.can_fin && m.can_manage ? `<h4 class="dash-h">Clientes com contas vencidas</h4>
      <div class="rep-filters ds-toolbar"><label>Vencidas há pelo menos <input type="number" id="jgNDias" min="1" max="3650" value="${m.min_overdue_days}" style="width:70px" /> dias</label></div>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table" id="jgCand"></table></div><div id="jgNForm"></div>` : `<p class="muted">${m.can_manage ? `Para gerar notificações é preciso também a permissão "${esc(m.perm_nomes?.financeiro_ver || 'Ver o financeiro')}" (as contas vencidas vêm do Financeiro).` : ''}</p>`}
      <h4 class="dash-h">Notificações</h4>
      <div class="rep-filters ds-toolbar"><label>Situação <select id="jgNSt">${opt(m.notice_status, '', 'Todas')}</select></label></div>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table" id="jgNList"></table></div>`;
    if (el('jgNDias')) { el('jgNDias').onchange = loadCandidates; loadCandidates(); }
    el('jgNSt').onchange = loadNotices; loadNotices();
  }
  async function loadCandidates() {
    try {
      const r222 = await api(`/api/juridico/notificacoes/candidatos?dias=${encodeURIComponent(el('jgNDias').value)}`); const rows = r222.list; // 222 (P-221a)
      el('jgCand').innerHTML = rows.length ? `<tr><th>Cliente</th><th>Contas</th><th>Total vencido</th><th>Mais antiga</th><th>Última notificação</th><th></th></tr>${rows.map((r) => `<tr><td>${esc(r.name || '—')}<br><small>${esc(r.doc_fmt)}</small></td><td>${r.qty}</td><td>${brl(r.total_cents)}</td><td>${brDate(r.oldest_due)} <small class="muted">(${r.days_overdue} dias)</small></td>
        <td>${r.last_notice ? `${esc(r.last_notice.code)} ${tag(r.last_notice.status, r.last_notice.status_label)}` : '—'}</td><td><button type="button" class="btn small" data-jg-ngerar="${esc(r.doc)}" data-nome="${esc(r.name || r.doc_fmt)}">📝 Gerar notificação</button></td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhum cliente com contas vencidas nesse prazo.</td></tr>';
      window.avisoTeto?.(el('jgCand'), r222, 'clientes', 'Vêm primeiro os de conta vencida há mais tempo. Para ver menos de cada vez, aumente o número de dias de atraso.'); // 222 (P-221a)
    } catch (err) { el('jgCand').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }
  function noticeForm(doc, name) {
    const tpls = g.meta.templates;
    el('jgNForm').innerHTML = `<form class="pt-new" id="jgNF"><h4>Notificação para ${esc(name)}</h4>
      ${tpls.length ? '' : '<p class="error">Cadastre antes um modelo na aba 📝 Modelos.</p>'}
      <div class="rep-filters ds-toolbar"><label>Modelo <select name="template_id" required><option value="">Escolha</option>${tpls.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></label>
      <label>Prazo para pagar <input type="date" name="pay_by" required /></label>
      <button class="btn primary">Gerar rascunho</button> <button type="button" class="btn" data-jg="n-fechar">Fechar</button></div>
      <p class="muted small-note">Entram todas as contas vencidas e em aberto deste CPF/CNPJ. O rascunho abre para revisão; depois alguém com "Jurídico: gerenciar" aprova.</p></form>`;
    const f = el('jgNF');
    f.onsubmit = (ev) => {
      ev.preventDefault();
      const w = window.open('about:blank', '_blank');
      act(() => api('/api/juridico/notificacoes', { method: 'POST', body: { ...Object.fromEntries(new FormData(f)), doc } }), 'Rascunho gerado', (r) => { if (w) w.location = `/api/juridico/notificacoes/${r.id}/pagina`; el('jgNForm').innerHTML = ''; loadNotices(); loadCandidates(); });
    };
  }
  async function loadNotices() {
    const m = g.meta;
    try {
      const resp219 = await api(`/api/juridico/notificacoes?status=${el('jgNSt').value}`); const { list: rows } = resp219;
      window.avisoTeto?.(el('jgNList'), resp219, 'notificações', 'Aparecem as mais recentes. Para ver as demais, escolha a situação.'); // 219 (P-215a)
      el('jgNList').innerHTML = rows.length ? `<tr><th>Notificação</th><th>Cliente</th><th>Total</th><th>Prazo</th><th>Situação</th><th>Contas hoje</th><th></th></tr>${rows.map((x) => `<tr>
        <td><b>${esc(x.code)}</b><br><small class="muted">${esc(x.template_name || '')} · ${brDT(x.created_at)}</small></td><td>${esc(x.name || '—')}<br><small>${esc(x.doc_fmt)}</small></td>
        <td>${brl(x.total_cents)}</td><td>${brDate(x.pay_by)}</td>
        <td>${tag(x.status, x.status_label)}${x.sent_channel_label ? `<br><small>${esc(x.sent_channel_label)} ${brDT(x.sent_at)}${x.tracking ? ` · ${esc(x.tracking)}` : ''}</small>` : ''}${x.send_error ? `<br><small class="error">${esc(x.send_error)}</small>` : ''}${x.cancel_reason ? `<br><small>${esc(x.cancel_reason)}</small>` : ''}</td>
        <td>${x.all_still_open ? 'em aberto' : `<small>em aberto: ${brl(x.open_now_cents)}</small>`}</td>
        <td><a class="btn small" href="/api/juridico/notificacoes/${x.id}/pagina" target="_blank" rel="noopener">Abrir</a>
          <a class="btn small" href="/api/juridico/notificacoes/${x.id}/pdf?view=1" target="_blank" rel="noopener" title="PDF gerado no servidor">📄 PDF</a>
          ${m.can_manage && x.status === 'aprovada' ? `<button type="button" class="btn small" data-jg-nwa="${x.id}">📲 WhatsApp</button>` : ''}
          ${x.sent_channel === 'whatsapp' ? `<button type="button" class="btn small" data-jg-nwa="${x.id}">Comprovante</button>` : ''}
          ${m.can_manage && x.status === 'rascunho' ? `<button type="button" class="btn small" data-jg-naprovar="${x.id}">✅ Aprovar</button>` : ''}
          ${m.can_manage && x.status === 'aprovada' ? `<button type="button" class="btn small" data-jg-nenviar="${x.id}" data-email="${esc(x.email || '')}">📨 Enviar / registrar envio</button>` : ''}
          ${m.can_manage && ['rascunho', 'aprovada'].includes(x.status) ? `<button type="button" class="btn small" data-jg-ncanc="${x.id}">Cancelar</button>` : ''}</td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhuma notificação.</td></tr>';
    } catch (err) { el('jgNList').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }
  function sendDialog(id, email) {
    const ch = g.meta.send_channels;
    el('jgNForm').innerHTML = `<form class="pt-new" id="jgSend"><h4>Envio da notificação</h4>
      <div class="rep-filters ds-toolbar"><label>Como <select name="channel" id="jgSendCh">${opt(ch, 'email')}</select></label>
      <label data-ch="email">E-mail do cliente <input name="email" type="email" value="${esc(email)}" /></label>
      <label data-ch="manual" class="hidden">Data do envio <input type="date" name="date" /></label>
      <label data-ch="manual" class="hidden">Para / endereço <input name="to" maxlength="160" /></label>
      <label data-ch="manual" class="hidden">Código de rastreio (AR) <input name="tracking" maxlength="60" /></label>
      <button class="btn primary">Confirmar</button> <button type="button" class="btn" data-jg="n-fechar">Fechar</button></div></form>`;
    const f = el('jgSend');
    const sync = () => { const e = f.channel.value === 'email'; $$('[data-ch=email]', f).forEach((x) => x.classList.toggle('hidden', !e)); $$('[data-ch=manual]', f).forEach((x) => x.classList.toggle('hidden', e)); };
    f.channel.onchange = sync; sync();
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      const body = Object.fromEntries(new FormData(f));
      if (body.channel === 'email' && !await sure(`Enviar agora a notificação para ${body.email}?`)) return;
      act(() => api(`/api/juridico/notificacoes/${id}/enviar`, { method: 'POST', body }), body.channel === 'email' ? 'Notificação enviada por e-mail' : 'Envio registrado', () => { el('jgNForm').innerHTML = ''; loadNotices(); });
    };
    f.scrollIntoView({ block: 'nearest' });
  }

  // 112: envio por WhatsApp com o PDF gerado no servidor (ato humano, com confirmação) e comprovantes
  async function waDialog(id) {
    let w;
    try { w = await api(`/api/juridico/notificacoes/${id}/whatsapp`); } catch (err) { return fail(err); }
    const ST = { enviando: '⏳ enviando', enviado: '✅ enviado', falhou: '❌ falhou' };
    el('jgNForm').innerHTML = `<form class="pt-new" id="jgWa"><h4>📲 ${esc(w.code)} por WhatsApp — ${esc(w.name || '')} (${esc(w.doc_fmt)})</h4>
      <p class="muted small-note">Vai o PDF gerado no servidor (<a href="/api/juridico/notificacoes/${id}/pdf?view=1" target="_blank" rel="noopener">conferir</a>), com o código NOT e o SHA-256 do texto. Confira o número com o cliente: o envio é seu, não do sistema. ${w.aviso ? `<b class="error">${esc(w.aviso)}</b>` : w.connected ? '' : '<b class="error">WhatsApp do ZapDesk desconectado.</b>'}</p>
      ${w.can_send ? `<div class="rep-filters ds-toolbar"><label>WhatsApp do notificado <input name="phone" value="${esc(w.phone_suggested || '')}" placeholder="DDD + número" required /></label>
        <label><input type="checkbox" name="confirmo" value="1" required /> Conferi o número e autorizo o envio</label>
        <button class="btn primary">Enviar agora</button></div>` : ''}
      <table class="table ds-table"><tr><th>Quando</th><th>Número</th><th>Situação</th><th>Id da mensagem</th><th>PDF (SHA-256)</th><th></th></tr>
        ${w.sends.map((s) => `<tr><td>${brDT(s.sent_at || s.created_at)}</td><td>${esc(fmtTel(s.phone))}</td><td>${ST[s.status] || esc(s.status)}${s.error ? `<br><small class="error">${esc(s.error)}</small>` : ''}<br><small>${esc(s.sent_by_name || '')}</small></td>
          <td><small>${esc(s.message_id || '—')}</small></td><td><small>${esc(String(s.pdf_sha256).slice(0, 16))}…</small></td>
          <td>${s.has_pdf ? `<a class="btn small" href="/api/juridico/notificacoes-envios/${s.id}/pdf?view=1" target="_blank" rel="noopener">PDF enviado</a>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nenhum envio por WhatsApp.</td></tr>'}</table>
      <button type="button" class="btn" data-jg="n-fechar">Fechar</button></form>`;
    const f = el('jgWa');
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      if (!f.phone || !await sure(`Enviar agora a notificação ${w.code} por WhatsApp para ${f.phone.value}?`)) return;
      act(() => api(`/api/juridico/notificacoes/${id}/whatsapp`, { method: 'POST', body: { phone: f.phone.value, confirmo: f.confirmo.checked ? '1' : '' } }), 'Notificação enviada por WhatsApp', () => { loadNotices(); waDialog(id); });
    };
    f.scrollIntoView({ block: 'nearest' });
  }

  // ======================================================== 📊 carteira, provisão, relatório e alertas
  async function renderPortfolio() {
    try { await meta(); } catch (err) { el('jurCarteira').innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const m = g.meta;
    el('jurCarteira').innerHTML = `<div class="pt-cards ds-kpis" id="jgPCards"></div>
      <div class="rep-filters ds-toolbar"><label>De <input type="date" id="jgRDe" /></label><label>Até <input type="date" id="jgRAte" /></label>
        <button type="button" class="btn" data-jg="relatorio">🖨️ Relatório para a diretoria</button></div>
      <div id="jgRules" class="muted small-note"></div>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table" id="jgPTable"></table></div>
      ${m.can_manage ? '<h4 class="dash-h">🔔 Alertas diários por e-mail / WhatsApp</h4><p class="muted small-note">Resumo diário (entre 7h e 19h) com os prazos de que a pessoa é responsável, as audiências dos processos em que é a advogada e os contratos dela. No máximo um por dia e por canal; só sai quando há algo. Só aparecem pessoas com permissão do Jurídico. WhatsApp vai para o telefone do usuário (Ajustes › Usuários) e precisa do WhatsApp conectado; e-mail usa o servidor configurado.</p><div class="table-wrap ds-table-wrap"><table class="table com-table ds-table" id="jgAlerts"></table></div><details><summary>Últimos envios</summary><table class="table com-table ds-table" id="jgAlertLog"></table></details>' : ''}`;
    try {
      const p = await api('/api/juridico/carteira');
      const t = p.totals;
      const card = (n, label, alertOn) => `<div class="pt-card ds-kpi ${alertOn ? 'pt-card-late' : ''}"><b>${n}</b><span>${label}</span></div>`;
      el('jgPCards').innerHTML = card(brl(t.provisao_sugerida_cents), `Provisão sugerida (${t.provisao_qtd} provável)`) + card(brl(t.passivo_contingente_cents), `Passivo contingente a divulgar (${t.passivo_contingente_qtd} possível)`)
        + card(brl(t.remoto_cents), `Remoto (${t.remoto_qtd})`) + card(brl(t.ativo_contingente_cents), `Empresa autora — não reconhecer (${t.ativo_contingente_qtd})`) + card(t.sem_classificacao_qtd, 'Sem classificação de risco', t.sem_classificacao_qtd > 0);
      el('jgRules').innerHTML = `${Object.values(p.rules).map((r) => esc(r)).join(' · ')}. Fonte: ${esc(p.source)}. A classificação é sempre da pessoa responsável (edite o processo); a contabilização é do contador, em 📒 Contabilidade.`;
      el('jgPTable').innerHTML = p.cases.length ? `<tr><th>Processo</th><th>Objeto</th><th>Polo</th><th>Risco</th><th>Base</th><th>Tratamento</th><th>Classificado por</th><th>Avisos</th></tr>${p.cases.map((c) => `<tr>
        <td><b>${esc(c.code)}</b><br><small>${esc(c.display_number || '')}</small></td><td>${esc(c.subject)}</td><td>${c.side === 'autor' ? 'Autora' : c.side === 'reu' ? 'Ré' : 'Outro'}</td>
        <td>${esc(c.risk_label || '—')}</td><td>${brl(c.basis_cents)}</td><td>${tag(c.treatment, { provisionar: 'Provisionar', divulgar: 'Divulgar', nada: 'Nada', ativo_contingente: 'Não reconhecer', classificar: 'Classificar' }[c.treatment])}</td>
        <td><small>${esc(c.risk_by_name || '—')} ${brDT(c.risk_at)}</small></td><td><small>${c.warnings.map(esc).join('<br>') || '—'}</small></td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhum processo ativo.</td></tr>';
    } catch (err) { el('jgPTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
    if (m.can_manage) loadAlerts();
  }
  async function loadAlerts() {
    try {
      const { list: rows, log } = await api('/api/juridico/alertas');
      el('jgAlerts').innerHTML = `<tr><th>Pessoa</th><th>E-mail</th><th>Por e-mail</th><th>Por WhatsApp</th><th>Antecedência</th><th></th></tr>${rows.map((r) => `<tr data-jg-sub="${r.user_id}">
        <td>${esc(r.name)}</td><td><input name="email" type="email" value="${esc(r.email || '')}" style="width:200px" /></td>
        <td><input type="checkbox" name="by_email" ${r.by_email ? 'checked' : ''} /></td>
        <td><input type="checkbox" name="by_whatsapp" ${r.by_whatsapp ? 'checked' : ''} ${r.has_phone ? '' : 'disabled title="usuário sem telefone cadastrado"'} />${r.has_phone ? '' : ' <small class="muted">sem telefone</small>'}</td>
        <td><input type="number" name="days" min="1" max="30" value="${r.days}" style="width:60px" /> dias</td><td><button type="button" class="btn small" data-jg-subsave="${r.user_id}">Salvar</button></td></tr>`).join('')}`;
      el('jgAlertLog').innerHTML = log.length ? log.map((l) => `<tr><td>${brDate(l.day)}</td><td>${esc(l.name || '')}</td><td>${esc(l.channel)}</td><td>${esc(l.status)}${l.error ? ` · ${esc(l.error)}` : ''}</td><td>${l.items ?? ''}</td></tr>`).join('') : '<tr><td class="muted">Nenhum envio ainda.</td></tr>';
    } catch (err) { el('jgAlerts').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }

  // ======================================================== eventos
  const dlg = document.getElementById('jurDlg');
  if (!dlg) return;
  dlg.addEventListener('click', async (ev) => {
    const t = ev.target;
    const row = t.closest('[data-jg-ct]'); if (row) return openContract(row.dataset.jgCt);
    const b = t.closest('[data-jg]');
    if (b) {
      const a = b.dataset.jg;
      if (a === 'ct-novo') { await loadUsers(); return contractForm({}); }
      if (a === 'ct-lista') return renderContracts();
      if (a === 'ct-voltar') return renderContract(g.ct);
      if (a === 'ct-editar') { await loadUsers(); return contractForm(g.ct); }
      if (a === 'n-fechar') { el('jgNForm').innerHTML = ''; return; }
      if (a === 'relatorio') { const q = new URLSearchParams({ de: el('jgRDe').value, ate: el('jgRAte').value }); window.open(`/api/juridico/relatorio-diretoria?${q}`, '_blank', 'noopener'); return; }
    }
    const st = t.closest('[data-jg-ctst]');
    if (st) { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo:', rotulo: 'Motivo' }); if (!reason) return; return act(() => api(`/api/juridico/contratos-terceiros/${g.ct.id}/situacao`, { method: 'POST', body: { status: st.dataset.jgCtst, reason } }), 'Situação alterada', renderContract); }
    const arq = t.closest('[data-jg-ctarq]');
    if (arq) return act(() => api(`/api/juridico/contratos-terceiros-documentos/${arq.dataset.jgCtarq}/arquivar`, { method: 'POST', body: {} }), 'Documento arquivado', () => openContract(g.ct.id));
    const ng = t.closest('[data-jg-ngerar]'); if (ng) return noticeForm(ng.dataset.jgNgerar, ng.dataset.nome);
    const ap = t.closest('[data-jg-naprovar]');
    if (ap) {
      if (!await sure('Você leu o texto da notificação (botão Abrir) e aprova o envio? A decisão é sua; o sistema só registra.')) return;
      return act(() => api(`/api/juridico/notificacoes/${ap.dataset.jgNaprovar}/aprovar`, { method: 'POST', body: { confirmo: '1' } }), 'Notificação aprovada', loadNotices);
    }
    const se = t.closest('[data-jg-nenviar]'); if (se) return sendDialog(se.dataset.jgNenviar, se.dataset.email);
    const nw = t.closest('[data-jg-nwa]'); if (nw) return waDialog(nw.dataset.jgNwa); // 112
    const nc = t.closest('[data-jg-ncanc]');
    if (nc) { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo do cancelamento:', rotulo: 'Motivo' }); if (!reason) return; return act(() => api(`/api/juridico/notificacoes/${nc.dataset.jgNcanc}/cancelar`, { method: 'POST', body: { reason } }), 'Notificação cancelada', loadNotices); }
    const ss = t.closest('[data-jg-subsave]');
    if (ss) {
      const tr = ss.closest('tr');
      const body = { user_id: ss.dataset.jgSubsave, email: $('[name=email]', tr).value, by_email: $('[name=by_email]', tr).checked ? '1' : '', by_whatsapp: $('[name=by_whatsapp]', tr).checked ? '1' : '', days: $('[name=days]', tr).value };
      return act(() => api('/api/juridico/alertas', { method: 'POST', body }), 'Alertas salvos', loadAlerts);
    }
  });
  async function loadUsers() { try { window.__jurUsers = (await api('/api/juridico/meta')).users; } catch { window.__jurUsers = []; } }
  document.getElementById('jurTabs')?.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-jurpane]'); if (!b) return;
    if (b.dataset.jurpane === 'jurContratos') renderContracts();
    if (b.dataset.jurpane === 'jurNotif') renderNotices();
    if (b.dataset.jurpane === 'jurCarteira') renderPortfolio();
  });
})();
