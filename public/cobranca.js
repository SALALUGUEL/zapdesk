// Financeiro › Acordos, Régua de cobrança e Aging (SAL FINANCE, migração 088).
// Abas acrescentadas dentro do 💰 Financeiro (#finDlg). Usa os utilitários globais de app.js: $, $$, api, esc, toast.
// Documentação: docs/COBRANCA.md
(() => {
  const tabs = document.getElementById('finTabs');
  const dlg = document.getElementById('finDlg');
  if (!tabs || !dlg) return;
  const cb = { meta: null };
  const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const fail = (err) => dsToast(err.message, 'danger');
  // 211 (P-201b): nome comum ao lado da variável da mensagem (a variável não muda: é o que a pessoa copia para o texto)
  const NOME_VAR = { '{nome}': 'Primeiro nome do cliente', '{descricao}': 'Descrição da cobrança', '{valor}': 'Valor em aberto', '{valor_atualizado}': 'Valor com multa e juros', '{data}': 'Data de vencimento', '{dias}': 'Dias de atraso', '{pix}': 'Pix copia e cola', '{link}': 'Link de pagamento' };
  const PANES = { cbAcordos: '🤝 Acordos', cbRegua: '📏 Régua de cobrança', cbAging: '⏳ Aging' };

  for (const [id, label] of Object.entries(PANES)) {
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.fpane = id; b.textContent = label;
    tabs.appendChild(b);
    const p = document.createElement('div');
    p.id = id; p.className = 'fin-pane com-pane hidden';
    dlg.appendChild(p);
  }

  async function onPane(id) {
    if (!PANES[id]) return;
    try { if (!cb.meta) cb.meta = await api('/api/cobranca/meta'); } catch (err) { dsError($(`#${id}`), err); return; }
    if (cb.meta.restricted && id !== 'cbAging') { $(`#${id}`).innerHTML = '<p class="muted">Acordos e régua de cobrança são da empresa toda. Funcionário restrito às suas unidades vê só o Aging.</p>'; return; }
    if (id === 'cbAcordos') renderAcordos();
    if (id === 'cbRegua') renderRegua();
    if (id === 'cbAging') renderAging();
  }
  const prev = window.cxOnPane;
  window.cxOnPane = (id) => (PANES[id] ? onPane(id) : prev?.(id));

  // =================================================================== 🤝 Acordos
  async function renderAcordos() {
    const el = $('#cbAcordos');
    el.innerHTML = '<p class="muted">Carregando…</p>';
    let list;
    let r221; // 221 (P-219a)
    try { r221 = await api(`/api/cobranca/acordos?status=${encodeURIComponent(cb.agrStatus || '')}`); ({ list } = r221); } catch (err) { dsError(el, err); return; }
    const st = cb.meta.agreement_status;
    el.innerHTML = `
      <p class="muted small-note">Negociação de dívida com parcelamento: a equipe monta a <b>proposta</b>; uma pessoa com permissão de <b>negociar</b> aprova. Na aprovação as cobranças originais ficam canceladas com a marca do acordo e as parcelas viram cobranças novas (aparecem na Minha conta e entram na régua). Nada é apagado.</p>
      <div class="ds-toolbar">
        <label>Situação <select id="cbAgrStatus"><option value="">Todas</option>${Object.entries(st).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></label>
        ${cb.meta.can_edit ? '<button type="button" class="btn primary" id="cbAgrNew">➕ Nova proposta</button>' : ''}
      </div>
      <div id="cbAgrForm"></div>
      ${window.avisoTetoHtml?.(r221, 'acordos', 'Aparecem os mais recentes. Para ver os demais, escolha a situação.') || ''}
      <div class="ds-table-wrap"><table class="ds-table">
        <tr><th>Nº</th><th>Cliente</th><th class="ds-num">Total</th><th>Parcelas</th><th class="ds-num">Pago</th><th>Situação</th><th></th></tr>
        ${list.map((a) => `<tr><td><b>${esc(a.number)}</b></td><td>${esc(a.name || '')}<br><small class="muted">${esc(a.doc)}</small></td><td class="ds-num">${brl(a.total_cents)}</td>
          <td>${a.entrada_cents ? `entrada ${brl(a.entrada_cents)} + ` : ''}${a.parcelas}×</td><td class="ds-num">${brl(a.pago_cents)}</td><td>${esc(a.status_label)}${a.aviso_fatura ? `<br><small class="fr-al fr-al-soon" title="${esc(a.aviso_fatura)}">🧾 fatura emitida</small>` : ''}</td>
          <td class="row"><button class="btn small" data-agr="ver" data-id="${a.id}">📄</button>
          ${a.status === 'proposta' && cb.meta.can_negotiate ? `<button class="btn small primary" data-agr="aprovar" data-id="${a.id}">✅ Aprovar</button>` : ''}
          ${['proposta', 'ativo'].includes(a.status) && (cb.meta.can_negotiate || a.status === 'proposta') ? `<button class="btn small" data-agr="cancelar" data-id="${a.id}">✖ Cancelar</button>` : ''}
          ${a.status === 'ativo' && cb.meta.can_negotiate && a.pago_cents > 0 ? `<button class="btn small" data-agr="quebrar" data-id="${a.id}">💔 Quebra</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nenhum acordo.</td></tr>'}
      </table></div>`;
    const sel = $('#cbAgrStatus'); sel.value = cb.agrStatus || ''; sel.onchange = () => { cb.agrStatus = sel.value; renderAcordos(); };
    $('#cbAgrNew')?.addEventListener('click', () => agrForm());
    el.querySelectorAll('[data-agr]').forEach((b) => b.addEventListener('click', () => agrAction(b.dataset.agr, Number(b.dataset.id))));
  }

  async function agrAction(act, id) {
    try {
      if (act === 'ver') {
        const a = await api(`/api/cobranca/acordos/${id}`);
        $('#cbAgrForm').innerHTML = `<div class="ds-card fin-card"><pre style="white-space:pre-wrap">${esc(a.termo)}</pre>
          <p class="muted">Parcelas: ${a.installments.map((p) => `${p.n === 0 ? 'entrada' : p.n}: ${brl(p.amount_cents)} (${brDate(p.due_date)}) — ${esc(p.entry_status || 'proposta')}`).join(' · ')}</p>
          ${a.aviso_fatura ? `<p class="fr-al fr-al-soon">🧾 ${esc(a.aviso_fatura)}</p>` : ''}
          ${a.reason ? `<p class="muted">Motivo: ${esc(a.reason)}</p>` : ''}<button type="button" class="btn" id="cbCopy">📋 Copiar termo</button></div>`;
        $('#cbCopy').onclick = () => navigator.clipboard?.writeText(a.termo).then(() => dsToast('Termo copiado'));
        return;
      }
      if (act === 'aprovar') {
        let aviso = '';
        try { aviso = (await api(`/api/cobranca/acordos/${id}`)).aviso_fatura || ''; } catch { /* segue sem o aviso */ } // 125
        if (!(await dsConfirm({ titulo: 'Aprovar o acordo', texto: `As cobranças originais serão canceladas (com a marca do acordo) e as parcelas criadas.${aviso ? ` Atenção: ${aviso}` : ''}`, confirmar: 'Aprovar acordo' }))) return;
        const r = await api(`/api/cobranca/acordos/${id}/aprovar`, { method: 'POST', body: {} }); dsToast('Acordo aprovado');
        if (r.aviso_fatura) dsToast(r.aviso_fatura, 'warn');
      }
      if (act === 'cancelar' || act === 'quebrar') {
        const reason = await dsPrompt(act === 'cancelar'
          ? { titulo: 'Cancelar o acordo', texto: 'Acordo ativo sem pagamento: as cobranças originais voltam a ficar em aberto.', rotulo: 'Motivo do cancelamento', confirmar: 'Cancelar acordo', perigo: true }
          : { titulo: 'Registrar a quebra do acordo', texto: 'As parcelas em aberto são canceladas e o saldo vira uma cobrança nova.', rotulo: 'Motivo da quebra', confirmar: 'Registrar quebra', perigo: true });
        if (!reason) return;
        await api(`/api/cobranca/acordos/${id}/${act}`, { method: 'POST', body: { reason } }); dsToast(act === 'cancelar' ? 'Acordo cancelado' : 'Quebra registrada');
      }
      renderAcordos();
    } catch (err) { fail(err); }
  }

  function agrForm() {
    const box = $('#cbAgrForm');
    const d0 = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    box.innerHTML = `<form class="ds-card fin-card" id="cbAgrF">
      <div class="ds-form">
        <label>CPF/CNPJ do cliente <input name="doc" required placeholder="só números" /></label>
        <label>&nbsp;<button type="button" class="btn" id="cbAgrLoad">🔎 Buscar cobranças em aberto</button></label>
      </div>
      <div id="cbAgrEntries"></div>
      <div class="ds-form">
        <label><input type="checkbox" name="incluir_encargos" /> Incluir multa e juros (regras em Régua › Encargos)</label>
        <label>Desconto (R$) <input name="desconto" inputmode="decimal" /></label>
        <label>Entrada (R$) <input name="entrada" inputmode="decimal" /></label>
        <label>Vencimento da entrada <input type="date" name="entrada_due" /></label>
        <label>Parcelas <input type="number" name="parcelas" min="1" max="60" value="1" required /></label>
        <label>1ª parcela vence em <input type="date" name="first_due" value="${d0}" required /></label>
        <label class="ds-full">Observações internas <input name="notes" maxlength="1000" /></label>
      </div>
      <div class="ds-form-actions"><button type="button" class="btn" id="cbAgrSim">🧮 Simular</button> <button class="btn primary">📨 Enviar proposta para aprovação</button></div>
      <div id="cbAgrSimOut"></div></form>`;
    const f = $('#cbAgrF');
    const body = () => {
      const fd = new FormData(f);
      return { entry_ids: [...f.querySelectorAll('[name=e]:checked')].map((x) => Number(x.value)), incluir_encargos: fd.get('incluir_encargos') === 'on',
        desconto: fd.get('desconto'), entrada: fd.get('entrada'), entrada_due: fd.get('entrada_due') || undefined, parcelas: Number(fd.get('parcelas')), first_due: fd.get('first_due'), notes: fd.get('notes') };
    };
    $('#cbAgrLoad').onclick = async () => {
      try {
        const doc = f.doc.value.replace(/\D/g, '');
        const { list } = await api(`/api/financeiro/lancamentos?status=aberto&audience=cliente&doc=${doc}`);
        $('#cbAgrEntries').innerHTML = list.length ? `<div class="ds-table-wrap"><table class="ds-table"><tr><th></th><th>Descrição</th><th class="ds-num">Valor</th><th>Vencimento</th></tr>${list.map((e) => `<tr><td><input type="checkbox" name="e" value="${e.id}" ${['faturamento', 'acordo'].includes(e.source) ? 'disabled title="Fatura: renegocie pelo Faturamento. Parcela de acordo: registre a quebra antes."' : 'checked'} /></td><td>${esc(e.description)}${e.ref ? ` <small class="muted">${esc(e.ref)}</small>` : ''}</td><td class="ds-num">${brl(e.amount_cents)}</td><td>${brDate(e.due_date)}${e.alert ? ` <small class="muted">${esc(e.alert.text)}</small>` : ''}</td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhuma cobrança em aberto para esse CPF/CNPJ.</p>';
      } catch (err) { fail(err); }
    };
    $('#cbAgrSim').onclick = async () => {
      try {
        const s = await api('/api/cobranca/acordos/simular', { method: 'POST', body: body() });
        $('#cbAgrSimOut').innerHTML = `<p>Original ${brl(s.original_cents)}${s.encargos_cents ? ` + encargos ${brl(s.encargos_cents)}` : ''}${s.desconto_cents ? ` − desconto ${brl(s.desconto_cents)}` : ''} = <b>${brl(s.total_cents)}</b></p>
          <p class="muted">${s.installments.map((p) => `${p.n === 0 ? 'Entrada' : `${p.n}ª`}: ${brl(p.amount_cents)} em ${brDate(p.due_date)}`).join(' · ')}</p>
          ${s.incluir_encargos && !s.regras.configured ? '<p class="muted">⚠️ Encargos não configurados: nada foi acrescentado.</p>' : ''}
          ${s.aviso_fatura ? `<p class="fr-al fr-al-soon">🧾 ${esc(s.aviso_fatura)}</p>` : ''}`;
      } catch (err) { fail(err); }
    };
    f.onsubmit = async (e) => {
      e.preventDefault();
      try { const a = await api('/api/cobranca/acordos', { method: 'POST', body: body() }); dsToast(`Proposta ${a.number} enviada para aprovação`); renderAcordos(); } catch (err) { fail(err); }
    };
  }

  // =================================================================== 📏 Régua de cobrança (+ encargos e quem negocia)
  async function renderRegua() {
    const el = $('#cbRegua');
    let cfg, rules, hist;
    try { [cfg, rules, hist] = await Promise.all([api('/api/cobranca/regua'), api('/api/cobranca/encargos'), api('/api/cobranca/regua/historico')]); } catch (err) { dsError(el, err); return; }
    const can = cb.meta.can_negotiate;
    el.innerHTML = `
      <p class="muted small-note">Mensagens automáticas antes e depois do vencimento das cobranças de clientes em aberto. Cada etapa vai <b>uma vez</b> por cobrança. Ligada, a régua substitui os lembretes de cobrança de Ajustes › Avisos automáticos. No texto, use (copie o que está entre chaves, como está): ${cfg.vars.map((v) => `${esc(NOME_VAR[v] || 'Campo')} — ${esc(v)}`).join(' · ')}.</p>
      <div class="row wrap" style="gap:8px;margin-bottom:8px">
        <b>${cfg.enabled ? '🟢 Régua ligada' : '⚪ Régua desligada'}</b>
        ${can ? `<button type="button" class="btn ${cfg.enabled ? '' : 'primary'}" id="cbRgToggle">${cfg.enabled ? 'Desligar' : 'Ligar'}</button>
        <label>Envia das <input type="number" id="cbRgHs" min="6" max="21" value="${cfg.hour_start}" style="width:60px" /> às <input type="number" id="cbRgHe" min="7" max="22" value="${cfg.hour_end}" style="width:60px" /> h</label>
        <button type="button" class="btn" id="cbRgHours">Salvar horário</button>
        ${cfg.steps.length ? '' : '<button type="button" class="btn" id="cbRgSug">✨ Criar régua sugerida (D-3, D0, D+3, D+10)</button>'}
        <button type="button" class="btn" id="cbRgNew">➕ Etapa</button>` : ''}
        <button type="button" class="btn" id="cbRgPrev" title="Só mostra a lista: nenhuma mensagem é enviada">👀 Ver o que seria enviado agora</button>
      </div>
      <div id="cbRgForm"></div>
      <div class="ds-table-wrap"><table class="ds-table"><tr><th>Quando</th><th>Canal</th><th>Mensagem</th><th>Ativa</th><th></th></tr>
        ${cfg.steps.map((s) => `<tr><td><b>${esc(s.when)}</b>${s.label ? `<br><small class="muted">${esc(s.label)}</small>` : ''}</td><td>${esc(s.channel_label)}</td><td><small>${esc(s.message).slice(0, 220)}</small></td><td>${s.active ? '✅' : '—'}</td>
          <td>${can ? `<button class="btn small" data-step="${s.id}">✏️</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nenhuma etapa.</td></tr>'}</table></div>
      <h4 style="margin:14px 0 6px">⚖️ Encargos por atraso</h4>
      <p class="muted small-note">Use os percentuais do <b>contrato</b> (o sistema não tem percentual padrão). Juros simples pró-rata por dia. Para pessoa física a multa é limitada a 2% (CDC, Lei 8.078/1990, art. 52, § 1º). Usados no "valor atualizado" da régua, no aging e, se marcado, no acordo.</p>
      <form id="cbEnc" class="ds-form">
        <label>Multa (%) <input name="multa_pct" value="${rules.multa_pct ?? ''}" ${can ? '' : 'disabled'} /></label>
        <label>Juros ao mês (%) <input name="juros_mes_pct" value="${rules.juros_mes_pct ?? ''}" ${can ? '' : 'disabled'} /></label>
        <label>Carência (dias) <input type="number" name="carencia_dias" min="0" max="60" value="${rules.carencia_dias}" ${can ? '' : 'disabled'} /></label>
        <label class="ds-full">De onde vêm (contrato/cláusula) <input name="fonte" value="${esc(rules.fonte || '')}" ${can ? '' : 'disabled'} /></label>
        ${can ? '<button class="btn">Salvar encargos</button>' : ''}
      </form>
      ${rules.aviso_cdc ? `<p class="muted">⚠️ ${esc(rules.aviso_cdc)}</p>` : ''}
      <h4 style="margin:14px 0 6px">🧾 Cobrança com fatura emitida que entra em acordo</h4>
      <div id="cbAcFat"><p class="muted">Carregando…</p></div>
      ${cb.meta.is_admin ? '<h4 style="margin:14px 0 6px">👤 Quem pode negociar</h4><div id="cbNeg" class="row wrap" style="gap:6px"></div>' : ''}
      <h4 style="margin:14px 0 6px">📜 Histórico de envios</h4>
      <div class="ds-table-wrap"><table class="ds-table"><tr><th>Quando</th><th>Cobrança</th><th>Etapa</th><th>Canal</th><th>Situação</th></tr>
        ${hist.list.map((h) => `<tr><td>${dsDateTime(h.created_at * 1000)}</td><td>${esc(h.name || '')} — ${esc(h.description || '')}</td><td>D${h.offset_days >= 0 ? '+' : ''}${h.offset_days}</td><td>${esc(h.channel_label)}</td><td>${esc(h.status)}${h.error ? ` <small class="muted">${esc(h.error)}</small>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nada enviado ainda.</td></tr>'}</table></div>`;
    const save = async (body) => { try { await api('/api/cobranca/regua', { method: 'PUT', body }); renderRegua(); } catch (err) { fail(err); } };
    $('#cbRgToggle')?.addEventListener('click', () => save({ enabled: !cfg.enabled }));
    $('#cbRgHours')?.addEventListener('click', () => save({ hour_start: Number($('#cbRgHs').value), hour_end: Number($('#cbRgHe').value) }));
    $('#cbRgSug')?.addEventListener('click', async () => { try { await api('/api/cobranca/regua/sugerida', { method: 'POST', body: {} }); dsToast('Etapas criadas. Revise os textos e ligue a régua.'); renderRegua(); } catch (err) { fail(err); } });
    $('#cbRgNew')?.addEventListener('click', () => stepForm(null));
    el.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => stepForm(cfg.steps.find((s) => s.id === Number(b.dataset.step)))));
    $('#cbRgPrev').onclick = async () => {
      try {
        const { list } = await api('/api/cobranca/regua/previa');
        // 211 (P-208n): a prévia diz com todas as letras que é só conferência (nada é enviado por este botão)
        $('#cbRgForm').innerHTML = `<div class="ds-card fin-card"><p><b>Prévia — nada foi enviado.</b> ${list.length ? `${list.length} mensagem(ns) que a régua enviaria agora` : 'Nenhuma mensagem para enviar agora'}${cfg.enabled ? '. A régua está ligada: o envio é automático, dentro do horário escolhido.' : '. A régua está desligada: nada é enviado até alguém ligar.'}</p>${list.map((p) => `<p><b>${esc(p.name || '')}</b> · ${esc(p.description)} · D${p.offset_days >= 0 ? '+' : ''}${p.offset_days} · ${esc(cb.meta.channels[p.channel])}<br><small style="white-space:pre-wrap">${esc(p.body)}</small></p>`).join('')}</div>`;
      } catch (err) { fail(err); }
    };
    renderAcordoFatura(); // 125 (P-53)
    $('#cbEnc').onsubmit = async (e) => {
      e.preventDefault();
      try { await api('/api/cobranca/encargos', { method: 'PUT', body: Object.fromEntries(new FormData(e.target)) }); dsToast('Encargos salvos'); renderRegua(); } catch (err) { fail(err); }
    };
    if (cb.meta.is_admin) renderNeg();
  }

  function stepForm(s) {
    $('#cbRgForm').innerHTML = `<form class="ds-card fin-card" id="cbStepF"><div class="ds-form">
      <label>Dia em relação ao vencimento <input type="number" name="offset_days" min="-30" max="180" value="${s ? s.offset_days : -3}" required /> <small class="muted">-3 = 3 dias antes; 0 = no dia; 10 = 10 dias depois</small></label>
      <label>Canal <select name="channel">${Object.entries(cb.meta.channels).map(([k, v]) => `<option value="${k}"${s?.channel === k ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
      <label>Nome <input name="label" value="${esc(s?.label || '')}" /></label>
      <label>Assunto (e-mail) <input name="subject" value="${esc(s?.subject || '')}" /></label>
      <label class="ds-full">Mensagem <textarea name="message" rows="4" required>${esc(s?.message || '')}</textarea></label>
      <label><input type="checkbox" name="active" ${!s || s.active ? 'checked' : ''} /> Ativa</label>
    </div><div class="ds-form-actions"><button class="btn primary">Salvar etapa</button></div></form>`;
    $('#cbStepF').onsubmit = async (e) => {
      e.preventDefault();
      const b = Object.fromEntries(new FormData(e.target)); b.active = e.target.active.checked; b.offset_days = Number(b.offset_days);
      try { await api(s ? `/api/cobranca/regua/etapas/${s.id}` : '/api/cobranca/regua/etapas', { method: s ? 'PUT' : 'POST', body: b }); renderRegua(); } catch (err) { fail(err); }
    };
  }

  // 125 (P-53): regra para cobrança com fatura emitida que entra em acordo (avisar | bloquear | cancelar)
  async function renderAcordoFatura() {
    const box = $('#cbAcFat'); if (!box) return;
    try {
      const c = await api('/api/cobranca/acordo-fatura');
      box.innerHTML = `${Object.entries(c.modos).map(([k, v]) => `<label class="check"><input type="radio" name="cbAcFatModo" value="${k}" ${c.modo === k ? 'checked' : ''} ${c.can_change ? '' : 'disabled'} /> ${esc(v)}</label>`).join('<br>')}
        <p class="muted small-note">O padrão é <b>avisar</b>. A mudança fica na auditoria. Quem muda: quem pode negociar acordos.</p>`;
      box.querySelectorAll('[name=cbAcFatModo]').forEach((r) => r.addEventListener('change', async () => {
        try { await api('/api/cobranca/acordo-fatura', { method: 'PUT', body: { modo: r.value } }); dsToast('Regra salva'); } catch (err) { fail(err); renderAcordoFatura(); }
      }));
    } catch (err) { dsError(box, err); }
  }
  async function renderNeg() {
    try {
      const { list } = await api('/api/cobranca/negociadores');
      const box = $('#cbNeg');
      box.innerHTML = list.map((u) => (u.role === 'admin' ? `<span class="muted">${esc(u.name)} (sempre)</span>` : `<button type="button" class="dept-toggle ${u.negociar ? 'on' : ''}" data-neg="${u.id}">${u.negociar ? '✅' : '—'} ${esc(u.name)}</button>`)).join(' ');
      box.querySelectorAll('[data-neg]').forEach((b) => b.addEventListener('click', async () => {
        const u = list.find((x) => x.id === Number(b.dataset.neg));
        if (!u.negociar && !(await dsConfirm({ titulo: 'Dar permissão de negociação', texto: `Permitir que ${u.name} aprove, cancele e quebre acordos e configure encargos e a régua de cobrança?`, confirmar: 'Permitir' }))) return;
        try { await api(`/api/cobranca/negociadores/${u.id}`, { method: 'PUT', body: { on: !u.negociar } }); renderNeg(); } catch (err) { fail(err); }
      }));
    } catch (err) { $('#cbNeg').textContent = err.message; }
  }

  // =================================================================== ⏳ Aging
  // 224 (P-223a): CNPJ/CPF com pontuação (o formatador das outras telas); o que não tem 11 ou 14 dígitos sai como veio
  const docBr = (d) => ([11, 14].includes(String(d || '').replace(/\D/g, '').length) && typeof fmtDocJs === 'function' ? fmtDocJs(d) : String(d || ''));
  async function renderAging() {
    const el = $('#cbAging');
    const aud = $('#cbAgAud')?.value || 'cliente';
    const ref = $('#cbAgRef')?.value || '';
    let d;
    try { d = await api(`/api/cobranca/aging?audience=${aud}&ref=${ref}`); } catch (err) { dsError(el, err); return; }
    el.innerHTML = `
      <div class="ds-toolbar">
        <label>Tipo <select id="cbAgAud"><option value="cliente">A receber (clientes)</option><option value="fornecedor">A pagar (fornecedores)</option></select></label>
        <label>Data de referência <input type="date" id="cbAgRef" value="${d.ref}" /></label>
        <a class="btn" href="/api/cobranca/aging.csv?audience=${d.audience}&ref=${d.ref}">⬇️ CSV</a>
      </div>
      <div class="ds-kpis">
        <div class="ds-kpi"><span class="ds-kpi-label">Em aberto</span><strong class="ds-kpi-value ds-num">${brl(d.totals.total)}</strong><span class="ds-kpi-delta">${d.totals.qtd} lançamento(s)</span></div>
        <div class="ds-kpi ${d.vencido_cents ? 'fin-kpi-alert' : ''}"><span class="ds-kpi-label">Vencido</span><strong class="ds-kpi-value ds-num">${brl(d.vencido_cents)}</strong><span class="ds-kpi-delta">${d.pct_vencido != null ? `${String(d.pct_vencido).replace('.', ',')}% do total` : '&nbsp;'}</span></div>
        ${d.audience === 'cliente' ? `<div class="ds-kpi"><span class="ds-kpi-label">Encargos estimados</span><strong class="ds-kpi-value ds-num">${d.encargos_configurados ? brl(d.totals.encargos) : '—'}</strong><span class="ds-kpi-delta">${d.encargos_configurados ? 'multa e juros até a data' : 'não configurados'}</span></div>` : ''}
      </div>
      <div class="ds-table-wrap"><table class="ds-table"><tr><th>Quem</th>${d.faixas.map((f) => `<th class="ds-num">${esc(f.label)}</th>`).join('')}<th class="ds-num">Total</th></tr>
        ${d.list.map((g) => `<tr><td>${esc(g.name || '')}${g.em_acordo ? ' 🤝' : ''}<br><small class="muted">${esc(docBr(g.doc))}</small></td>${d.faixas.map((f) => `<td class="ds-num">${g[f.key] ? brl(g[f.key]) : ''}</td>`).join('')}<td class="ds-num"><b>${brl(g.total)}</b></td></tr>`).join('') || `<tr><td colspan="${d.faixas.length + 2}" class="muted">Nada em aberto.</td></tr>`}
        <tr><td><b>Total</b></td>${d.faixas.map((f) => `<td class="ds-num"><b>${brl(d.totals[f.key])}</b></td>`).join('')}<td class="ds-num"><b>${brl(d.totals.total)}</b></td></tr></table></div>`;
    $('#cbAgAud').value = d.audience;
    $('#cbAgAud').onchange = renderAging; $('#cbAgRef').onchange = renderAging;
  }
})();
